import { SourceRowHeights } from '../model/SourceRowHeights.ts';
import { RowHeightIndex } from '../model/RowHeightIndex.ts';
import type { SourceRowModel } from '../model/RowModel';
import type { DataRowHeightParams, RowHeightBounds, RowHeightOptions } from '../types/layout';
import type { RowGeometry } from '../rendering/RowGeometry';
import type { ViewportModel } from '../rendering/ViewportModel';
import type { PreparedRowHeights } from './GridRowHeightController';

export class RowHeightPreparationError extends Error {
    reported = false;
    readonly cause: unknown;
    constructor(cause: unknown) {
        super(cause instanceof Error ? cause.message : String(cause));
        this.cause = cause;
    }
}

export interface SourceHeightView<T extends object> {
    readonly model: SourceRowModel<T>;
    readonly read: (rank: number) => Readonly<DataRowHeightParams<T>> | undefined;
    readonly knownRanks?: () => Iterable<number>;
    readonly heightValues?: ReadonlyMap<number, number>;
}

interface Services<T extends object> {
    readonly viewport: ViewportModel;
    readonly rowHeight: number;
    readonly bounds: Readonly<Required<RowHeightBounds>>;
    readonly options: Readonly<RowHeightOptions<T>>;
    readonly getKey?: (params: Readonly<DataRowHeightParams<T>>) => unknown;
    readonly getOffsets: () => Readonly<{ scrollTop: number; scrollLeft: number }>;
    readonly writeOffsets: (left: number, top: number) => void;
}

/** Sparse demanded preparation before binding; no renderer, contacts, payload cache or scheduler. */
export class GridSourceHeightController<T extends object> {
    private services: Services<T> | null;
    private readonly cache: SourceRowHeights;
    private acceptedModel: SourceRowModel<T> | null = null;
    private anchorDebt: number | null = null;
    private failure: {
        model: SourceRowModel<T>;
        revision: number;
        cohort: number;
        count: number;
        cause: unknown;
    } | null = null;

    constructor(services: Services<T>) {
        this.services = services;
        this.cache = new SourceRowHeights(
            services.rowHeight,
            services.bounds.minHeight,
            services.bounds.maxHeight,
            4096,
        );
    }

    needsDemand(view: SourceHeightView<T>, count: number): boolean {
        if (!this.services) return false;
        if (
            !this.services.options.getHeight &&
            this.acceptedModel === view.model &&
            this.cache.geometry?.slotCount === count
        )
            return false;
        const geometry = this.preview(count);
        const range = this.range(geometry);
        return !this.cache.covers(
            view.model,
            view.model.getMappingVersion(),
            view.model.getDataVersion(),
            count,
            range.first,
            range.last,
        );
    }

    *getKnownSourceIndices(model: SourceRowModel<T>): IterableIterator<number> {
        if (!this.cache.hasContext(model, model.getMappingVersion(), model.getDataVersion()))
            return;
        for (const rank of this.cache.knownRanks()) {
            const sourceIndex = model.getSourceIndex(rank);
            if (sourceIndex !== undefined) yield sourceIndex;
        }
    }

    prepare(
        view: SourceHeightView<T>,
        count: number,
        demand: boolean,
        reset?: ReadonlySet<number> | true,
    ): PreparedRowHeights {
        const services = this.services;
        if (!services) throw new Error('Cannot prepare destroyed source heights');
        const model = view.model;
        const revision = model.getDataVersion();
        const cohort = model.getMappingVersion();
        const previous = this.cache.geometry;
        if (!demand) {
            const geometry =
                previous && this.cache.covers(model, cohort, revision, count, 0, -1)
                    ? previous
                    : new RowHeightIndex(
                          count,
                          services.rowHeight,
                          services.bounds.minHeight,
                          services.bounds.maxHeight,
                      );
            return {
                geometry,
                accept: (): void => {
                    if (this.acceptedModel !== model) this.cache.retire();
                    if (
                        !this.cache.hasContext(
                            model,
                            model.getMappingVersion(),
                            model.getDataVersion(),
                        )
                    ) {
                        this.failure = null;
                        this.anchorDebt = null;
                    }
                    this.acceptedModel = model;
                },
                commit: (): void => {},
            };
        }
        if (
            previous &&
            this.anchorDebt !== null &&
            this.cache.covers(model, cohort, revision, count, 0, -1) &&
            !reset
        ) {
            const target = this.anchorDebt;
            const captured = services.getOffsets();
            return {
                geometry: previous,
                commit: (bodyHeight): void => {
                    if (!this.services) return;
                    const current = services.getOffsets();
                    if (current.scrollTop !== captured.scrollTop) {
                        this.anchorDebt = null;
                        return;
                    }
                    services.viewport.update({
                        ...services.viewport.getSnapshot(),
                        height: bodyHeight,
                        scrollTop: current.scrollTop,
                    });
                    services.writeOffsets(
                        current.scrollLeft,
                        services.viewport.getPhysicalScrollTop(target, count),
                    );
                    this.anchorDebt = null;
                },
            };
        }
        const range = services.options.getHeight
            ? this.range(this.preview(count))
            : { first: 0, last: -1 };
        const offsets = services.getOffsets();
        const height = services.viewport.getSnapshot().height;
        let target: number | null = this.anchorDebt;
        let anchor: { rank: number; intra: number } | null = null;
        if (
            target === null &&
            this.acceptedModel === model &&
            previous?.slotCount &&
            offsets.scrollTop > 0
        ) {
            const logical = this.logicalTop(previous, height, offsets.scrollTop);
            const rank = previous.slotAt(logical) ?? previous.slotCount - 1;
            anchor = { rank: Math.min(count - 1, rank), intra: logical - previous.offsetOf(rank) };
        }
        if (reset) this.failure = null;
        if (
            this.failure?.model === model &&
            this.failure.revision === revision &&
            this.failure.cohort === cohort &&
            this.failure.count === count
        )
            throw this.failure.cause;
        let change: ReturnType<SourceRowHeights['prepare']>;
        try {
            change = this.cache.prepare({
                owner: model,
                cohort,
                revision,
                count,
                ...range,
                reset,
                additional: !services.options.getHeight
                    ? undefined
                    : reset === true
                      ? (view.knownRanks?.() ??
                        (this.cache.hasContext(model, cohort, revision)
                            ? this.cache.knownRanks()
                            : undefined))
                      : reset || undefined,
                read: (rank): number | undefined => {
                    const prepared = view.heightValues?.get(rank);
                    if (prepared !== undefined) return prepared;
                    const params = view.read(rank);
                    if (!params) return undefined;
                    const key = services.getKey
                        ? services.getKey(params)
                        : model.getProvidedRowId(params.data, params.sourceIndex);
                    const address =
                        typeof key === 'string'
                            ? Object.freeze({ rowId: key })
                            : Object.freeze({ displayIndex: rank });
                    return (
                        services.options.getHeight?.(Object.freeze({ ...params, address })) ??
                        services.rowHeight
                    );
                },
                assertCurrent: (): void => {
                    if (
                        revision !== model.getDataVersion() ||
                        cohort !== model.getMappingVersion() ||
                        model.getDisplayedRowCount() !== count
                    )
                        throw new Error('Stale source row height context');
                },
            });
            this.failure = null;
        } catch (cause) {
            const error =
                cause instanceof RowHeightPreparationError
                    ? cause
                    : new RowHeightPreparationError(cause);
            this.failure = { model, revision, cohort, count, cause: error };
            throw error;
        }
        const geometry = change.geometry;
        if (anchor && anchor.rank >= 0) {
            const start = geometry.offsetOf(anchor.rank);
            const end = start + geometry.heightOf(anchor.rank);
            target = Math.min(start + anchor.intra, Math.max(start, end - end * Number.EPSILON));
        } else if (count === 0) target = 0;
        let accepted = false;
        const accept = (): void => {
            if (accepted || !this.services) return;
            change.commit();
            this.acceptedModel = model;
            this.anchorDebt = target;
            accepted = true;
        };
        return {
            geometry,
            accept,
            commit: (bodyHeight): void => {
                accept();
                if (!this.services || target === null) return;
                const current = services.getOffsets();
                if (current.scrollTop !== offsets.scrollTop) {
                    this.anchorDebt = null;
                    return;
                }
                services.viewport.update({
                    ...services.viewport.getSnapshot(),
                    height: bodyHeight,
                    scrollTop: current.scrollTop,
                });
                this.anchorDebt = target;
                const physical = services.viewport.getPhysicalScrollTop(target, count);
                services.writeOffsets(current.scrollLeft, physical);
                this.anchorDebt = null;
            },
        };
    }

    cancelAnchor(): void {
        this.anchorDebt = null;
    }

    destroy(): void {
        this.cache.destroy();
        this.services = null;
        this.acceptedModel = null;
        this.anchorDebt = null;
        this.failure = null;
    }

    private preview(count: number): RowHeightIndex {
        const services = this.services!;
        return (
            this.cache.geometry?.withCount(count) ??
            new RowHeightIndex(
                count,
                services.rowHeight,
                services.bounds.minHeight,
                services.bounds.maxHeight,
            )
        );
    }

    private logicalTop(geometry: RowGeometry, height: number, top: number): number {
        const physical = this.services!.viewport.getPhysicalCanvasHeight(
            geometry.dataCount,
            geometry,
        );
        const max = Math.max(0, physical - height);
        return max === 0 ? 0 : Math.min(1, top / max) * Math.max(0, geometry.totalHeight - height);
    }

    private range(geometry: RowGeometry): { first: number; last: number } {
        const services = this.services!;
        const snapshot = services.viewport.getSnapshot();
        if (!geometry.slotCount || !snapshot.height) return { first: 0, last: -1 };
        const logical = this.logicalTop(geometry, snapshot.height, services.getOffsets().scrollTop);
        const first = geometry.slotAt(logical) ?? geometry.slotCount - 1;
        const capacity = Math.min(
            4096,
            services.viewport.getRequiredRowCapacityFor(snapshot.height, geometry),
        );
        // One admitted pool-sized batch, including the existing overscan in both directions.
        const overscan = services.viewport.getRowOverscan();
        const start = Math.max(0, first - overscan);
        return { first: start, last: Math.min(geometry.slotCount - 1, start + capacity - 1) };
    }
}
