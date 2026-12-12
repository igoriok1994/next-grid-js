import { SourceRowHeights } from '../model/SourceRowHeights.ts';
import { RowHeightIndex } from '../model/RowHeightIndex.ts';
import type { SourceRowModel } from '../model/RowModel';
import type {
    DataRowHeightParams,
    RealRowParams,
    RealRowAddress,
    RowHeightBounds,
    RowHeightOptions,
} from '../types/layout';
import type { IndexRange } from '../types';
import type { RowGeometry } from '../rendering/RowGeometry';
import type { ViewportModel } from '../rendering/ViewportModel';
import type { PreparedRowHeights } from './GridRowHeightController';
import type { SourceHeightTransition } from './GridCommandContext';
import { isViewportRowModel } from '../model/AsyncRowModel.ts';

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
    readonly fullWidthValues?: ReadonlyMap<number, boolean>;
    readonly transition?: Readonly<SourceHeightTransition>;
}

interface Services<T extends object> {
    readonly viewport: ViewportModel;
    /** The body row height in use; it changes when the grid is resized at runtime. */
    readonly getRowHeight: () => number;
    readonly bounds: Readonly<Required<RowHeightBounds>>;
    readonly options: Readonly<RowHeightOptions<T>>;
    readonly getFullWidth?: (params: Readonly<RealRowParams<T>>) => boolean;
    /** The full-width estimate: explicit, or the body row height in use. */
    readonly getFullWidthHeight?: () => number;
    readonly getKey?: (params: Readonly<DataRowHeightParams<T>>) => unknown;
    readonly getOffsets: () => Readonly<{ scrollTop: number; scrollLeft: number }>;
    readonly writeOffsets: (left: number, top: number) => void;
}

/** Sparse demanded preparation before binding; no renderer, contacts, payload cache or scheduler. */
export class GridSourceHeightController<T extends object> {
    private services: Services<T> | null;
    private readonly cache: SourceRowHeights;
    private acceptedModel: SourceRowModel<T> | null = null;
    private fullWidthRows: ReadonlyMap<number, string> | null = null;
    private fullWidthRead: SourceHeightView<T>['read'] | null = null;
    private fullWidthVersion = 0;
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
            services.getRowHeight,
            services.bounds.minHeight,
            services.bounds.maxHeight,
            4096,
        );
    }

    needsDemand(view: SourceHeightView<T>, count: number): boolean {
        if (!this.services) return false;
        if (
            !this.services.options.getHeight &&
            !this.services.getFullWidth &&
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
        numericValues?: ReadonlyMap<number, number>,
        reserveCapacity = 2048,
        releaseReserves = false,
    ): PreparedRowHeights {
        const services = this.services;
        if (!services) throw new Error('Cannot prepare destroyed source heights');
        if (view.transition) {
            try {
                return this.prepareTransition(view, count, view.transition);
            } catch (cause) {
                throw cause instanceof RowHeightPreparationError
                    ? cause
                    : new RowHeightPreparationError(cause);
            }
        }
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
                          services.getRowHeight(),
                          services.bounds.minHeight,
                          services.bounds.maxHeight,
                      );
            return {
                geometry,
                fullWidth: services.getFullWidth
                    ? this.kinds(
                          this.cache.hasContext(model, cohort, revision)
                              ? this.fullWidthRows
                              : null,
                      )
                    : undefined,
                accept: (): void => {
                    if (
                        this.acceptedModel !== model ||
                        !this.cache.hasContext(model, cohort, revision)
                    ) {
                        this.fullWidthRows = null;
                        this.fullWidthRead = null;
                        if (services.getFullWidth) this.fullWidthVersion++;
                    }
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
            !reset &&
            !numericValues
        ) {
            const target = this.anchorDebt;
            const captured = services.getOffsets();
            return {
                geometry: previous,
                fullWidth: services.getFullWidth ? this.kinds(this.fullWidthRows) : undefined,
                commit: (bodyHeight, preserveAnchor = true): void => {
                    if (!preserveAnchor) {
                        this.anchorDebt = null;
                        return;
                    }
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
        const range =
            services.options.getHeight || services.getFullWidth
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
        const fullWidthRows =
            services.getFullWidth && !numericValues
                ? new Map(
                      this.cache.hasContext(model, cohort, revision)
                          ? (this.fullWidthRows ?? undefined)
                          : undefined,
                  )
                : null;
        try {
            change = numericValues
                ? this.cache.prepareCorrections(numericValues, reserveCapacity, releaseReserves)
                : this.cache.prepare({
                      owner: model,
                      cohort,
                      revision,
                      count,
                      ...range,
                      reset,
                      additional:
                          !services.options.getHeight && !services.getFullWidth
                              ? undefined
                              : reset === true
                                ? (view.knownRanks?.() ??
                                  (this.cache.hasContext(model, cohort, revision)
                                      ? this.cache.knownRanks()
                                      : undefined))
                                : reset || undefined,
                      read: (rank): number | undefined => {
                          return this.readHeight(
                              view,
                              rank,
                              fullWidthRows,
                              isViewportRowModel(model) &&
                                  !reset &&
                                  this.cache.hasCohort(model, cohort),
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
            if (fullWidthRows) {
                for (const rank of fullWidthRows.keys())
                    if (!change.hasRank(rank)) fullWidthRows.delete(rank);
                if (new Set(fullWidthRows.values()).size !== fullWidthRows.size)
                    throw new Error('Duplicate full-width source identity');
            }
            this.failure = null;
        } catch (cause) {
            const error =
                cause instanceof RowHeightPreparationError
                    ? cause
                    : new RowHeightPreparationError(cause);
            if (!numericValues) this.failure = { model, revision, cohort, count, cause: error };
            throw error;
        }
        const geometry = change.geometry;
        if (anchor && anchor.rank >= 0) {
            const start = geometry.offsetOf(anchor.rank);
            const end = start + geometry.heightOf(anchor.rank);
            target = Math.min(start + anchor.intra, Math.max(start, end - end * Number.EPSILON));
        } else if (count === 0) target = 0;
        let accepted = false;
        const assertCanCommit = (): void => {
            if (
                !this.services ||
                model.getDataVersion() !== revision ||
                model.getMappingVersion() !== cohort ||
                model.getDisplayedRowCount() !== count
            )
                throw new Error('Stale source measurement owner');
            change.assertCanCommit();
        };
        const accept = (): void => {
            if (accepted || !this.services) return;
            assertCanCommit();
            change.commit();
            if (fullWidthRows && !numericValues) {
                this.fullWidthRows = fullWidthRows;
                this.fullWidthRead = view.read;
                this.fullWidthVersion++;
            }
            this.acceptedModel = model;
            this.anchorDebt = target;
            accepted = true;
        };
        return {
            geometry,
            fullWidth: services.getFullWidth
                ? this.kinds(fullWidthRows ?? this.fullWidthRows)
                : undefined,
            assertCanCommit,
            accept,
            commit: (bodyHeight, preserveAnchor = true): void => {
                accept();
                if (!preserveAnchor) {
                    this.anchorDebt = null;
                    return;
                }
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

    private readHeight(
        view: SourceHeightView<T>,
        rank: number,
        kinds: Map<number, string> | null,
        retainEstimate = false,
    ): number | undefined {
        const services = this.services!;
        const prepared = view.heightValues?.get(rank);
        if (prepared !== undefined && !view.fullWidthValues) return prepared;
        const params = view.read(rank);
        if (!params) {
            kinds?.delete(rank);
            return undefined;
        }
        const key = services.getKey
            ? services.getKey(params)
            : view.model.getProvidedRowId(params.data, params.sourceIndex);
        const address =
            typeof key === 'string'
                ? Object.freeze({ rowId: key })
                : Object.freeze({ displayIndex: rank });
        const context = Object.freeze({ ...params, address });
        const fullWidth = view.fullWidthValues?.has(rank)
            ? view.fullWidthValues.get(rank)!
            : services.getFullWidth
              ? services.getFullWidth(context)
              : false;
        if (typeof fullWidth !== 'boolean') throw new Error('getFullWidth must return a boolean');
        if (fullWidth) {
            if (typeof key !== 'string' || !key.length)
                throw new Error('Full-width source rows require stable IDs');
            kinds?.set(rank, key);
        } else kinds?.delete(rank);
        // A retained viewport master keeps its last pixels as an estimate until
        // its new payload is measured; query/owner/reset changes never carry it.
        const previous = this.cache.geometry;
        const estimate =
            fullWidth &&
            retainEstimate &&
            this.fullWidthRows?.get(rank) === key &&
            previous &&
            rank < previous.dataCount
                ? previous.heightOf(rank)
                : undefined;
        return (
            prepared ??
            (fullWidth
                ? (estimate ?? services.getFullWidthHeight?.())
                : (services.options.getHeight?.(context) ?? services.getRowHeight()))
        );
    }

    private prepareTransition(
        view: SourceHeightView<T>,
        count: number,
        transition: Readonly<SourceHeightTransition>,
    ): PreparedRowHeights {
        const services = this.services!;
        const model = view.model;
        const cohort = model.getMappingVersion(),
            revision = model.getDataVersion();
        const oldCount = model.getDisplayedRowCount();
        const base = new RowHeightIndex(
            count,
            services.getRowHeight(),
            services.bounds.minHeight,
            services.bounds.maxHeight,
        );
        const capacity = Math.min(
            4096,
            services.viewport.getRequiredRowCapacityFor(
                services.viewport.getSnapshot().height,
                base,
            ),
        );
        const kinds = services.getFullWidth ? new Map<number, string>() : null;
        const assertCurrent = (): void => {
            const published = transition.getCommittedContext();
            if (
                !this.services ||
                model.getMappingVersion() !== (published?.cohort ?? cohort) ||
                model.getDataVersion() !== (published?.revision ?? revision) ||
                model.getDisplayedRowCount() !== (published ? count : oldCount)
            )
                throw new Error('Stale source height transition');
        };
        const change = this.cache.prepare({
            owner: model,
            cohort,
            revision,
            count,
            fresh: true,
            first: 0,
            last: transition.kind === 'empty' ? -1 : Math.min(count, capacity) - 1,
            read: (rank): number | undefined => this.readHeight(view, rank, kinds),
            assertCurrent,
        });
        if (kinds && new Set(kinds.values()).size !== kinds.size)
            throw new Error('Duplicate full-width source identity');
        let accepted = false;
        const accept = (): void => {
            if (accepted) return;
            const context = transition.getCommittedContext();
            if (!context) throw new Error('Source geometry requires published projection');
            change.commit(context);
            this.acceptedModel = model;
            this.fullWidthRows = kinds;
            this.fullWidthRead = services.getFullWidth ? view.read : null;
            if (services.getFullWidth) this.fullWidthVersion++;
            this.anchorDebt = null;
            this.failure = null;
            accepted = true;
        };
        return {
            geometry: change.geometry,
            assertCanCommit: change.assertCanCommit,
            fullWidth: kinds
                ? {
                      ranks: {
                          *[Symbol.iterator](): IterableIterator<number> {
                              yield* kinds.keys();
                          },
                      },
                      has: (rank): boolean => {
                          if (change.hasRank(rank)) return kinds.has(rank);
                          if (
                              transition.kind === 'empty' ||
                              !Number.isSafeInteger(rank) ||
                              rank < 0 ||
                              rank >= count
                          )
                              return false;
                          const params = view.read(rank);
                          if (!params) return false;
                          const key = services.getKey
                              ? services.getKey(params)
                              : model.getProvidedRowId(params.data, params.sourceIndex);
                          if (typeof key !== 'string' || !key.length)
                              throw new Error('Full-width source rows require stable IDs');
                          const value = services.getFullWidth!(
                              Object.freeze({ ...params, address: Object.freeze({ rowId: key }) }),
                          );
                          if (typeof value !== 'boolean')
                              throw new Error('getFullWidth must return a boolean');
                          return value;
                      },
                  }
                : undefined,
            accept,
            commit: (): void => {
                accept();
            },
        };
    }

    cancelAnchor(): void {
        this.anchorDebt = null;
    }

    private kinds(
        rows: ReadonlyMap<number, string> | null,
    ): NonNullable<PreparedRowHeights['fullWidth']> {
        return {
            has: (rank): boolean => rows?.has(rank) ?? false,
            ranks: {
                *[Symbol.iterator](): IterableIterator<number> {
                    if (rows) yield* rows.keys();
                },
            },
        };
    }

    getMeasurementGeometry(): RowGeometry | null {
        const model = this.acceptedModel;
        return model &&
            this.cache.hasContext(model, model.getMappingVersion(), model.getDataVersion()) &&
            this.cache.geometry?.slotCount === model.getDisplayedRowCount()
            ? this.cache.geometry
            : null;
    }

    ownsMeasuredRow(address: Readonly<RealRowAddress>, rank: number, sourceIndex: number): boolean {
        return Boolean(
            this.getMeasurementGeometry() &&
            'rowId' in address &&
            address.rowId === this.fullWidthRows?.get(rank) &&
            this.acceptedModel?.getSourceIndex(rank) === sourceIndex,
        );
    }

    prepareMeasuredValues(
        values: ReadonlyMap<number, number>,
        capacity: number,
    ): PreparedRowHeights {
        const model = this.acceptedModel;
        if (!model || !this.getMeasurementGeometry())
            throw new Error('Stale measured source owner');
        return this.prepare(
            {
                model,
                read: (): never => {
                    throw new Error('Numeric correction must not read source data');
                },
            },
            model.getDisplayedRowCount(),
            true,
            undefined,
            values,
            capacity,
        );
    }

    prepareFullWidthMeasurementReset(): PreparedRowHeights {
        const model = this.acceptedModel;
        const services = this.services;
        if (!services || !model || !this.getMeasurementGeometry())
            throw new Error('Stale full-width source reset owner');
        const values = new Map<number, number>();
        for (const rank of this.cache.getReservedRanks())
            values.set(rank, services.getFullWidthHeight?.() ?? services.getRowHeight());
        return this.prepare(
            {
                model,
                read: (): never => {
                    throw new Error('Source metric reset must not read rows');
                },
            },
            model.getDisplayedRowCount(),
            true,
            undefined,
            values,
            2048,
            true,
        );
    }

    getNumericCounts(): Readonly<{ ordinary: number; reserved: number }> {
        return { ordinary: this.cache.size, reserved: this.cache.reserveSize };
    }

    getFullWidthRows(range: Readonly<IndexRange>): ReadonlyMap<number, Readonly<RealRowParams<T>>> {
        const rows = new Map<number, Readonly<RealRowParams<T>>>();
        const model = this.acceptedModel;
        if (
            !model ||
            !this.fullWidthRead ||
            !this.fullWidthRows ||
            !this.cache.hasContext(model, model.getMappingVersion(), model.getDataVersion())
        )
            return rows;
        if (
            !Number.isSafeInteger(range.first) ||
            range.first < 0 ||
            !Number.isSafeInteger(range.last) ||
            range.last - range.first + 1 > 4096
        )
            throw new Error('Invalid full-width source demand');
        for (let rank = range.first; rank <= range.last; rank++)
            if (this.fullWidthRows.has(rank)) {
                const params = this.fullWidthRead(rank);
                if (params)
                    rows.set(
                        rank,
                        Object.freeze({
                            ...params,
                            address: Object.freeze({ rowId: this.fullWidthRows.get(rank)! }),
                        }),
                    );
            }
        return rows;
    }

    getFullWidthKey(rank: number): string | undefined {
        return this.fullWidthRows?.get(rank);
    }

    /** Explicit commands classify loaded operands without requesting another source range. */
    getCommandFullWidthRow(
        rank: number,
        requireLoaded = false,
    ): Readonly<RealRowParams<T>> | undefined {
        const model = this.acceptedModel;
        const services = this.services;
        if (!model || !services || !this.fullWidthRead || !this.getMeasurementGeometry()) {
            if (requireLoaded) throw new Error('Cell operand row is unavailable');
            return undefined;
        }
        if (this.cache.hasRank(rank))
            return this.getFullWidthRows({ first: rank, last: rank }).get(rank);
        const params = this.fullWidthRead(rank);
        if (!params) {
            if (requireLoaded) throw new Error('Cell operand row is unavailable');
            return undefined;
        }
        const key = services.getKey
            ? services.getKey(params)
            : model.getProvidedRowId(params.data, params.sourceIndex);
        if (typeof key !== 'string' || !key.length)
            throw new Error('Full-width source rows require stable IDs');
        const row = Object.freeze({ ...params, address: Object.freeze({ rowId: key }) });
        const fullWidth = services.getFullWidth ? services.getFullWidth(row) : false;
        if (typeof fullWidth !== 'boolean') throw new Error('getFullWidth must return a boolean');
        return fullWidth ? row : undefined;
    }

    hasFullWidthRows(first: number, last: number): boolean {
        if (!this.getMeasurementGeometry()) throw new Error('Cell operand row is unavailable');
        for (const rank of this.fullWidthRows?.keys() ?? [])
            if (rank >= first && rank <= last) return true;
        for (let rank = first; rank <= last; rank++)
            if (!this.cache.hasRank(rank) && this.getCommandFullWidthRow(rank, true)) return true;
        return false;
    }

    getFullWidthVersion(): number {
        return this.fullWidthVersion;
    }

    destroy(): void {
        this.fullWidthRead = null;
        this.fullWidthRows = null;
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
                services.getRowHeight(),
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
