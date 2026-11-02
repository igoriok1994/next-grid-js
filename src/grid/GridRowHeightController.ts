import { RowHeightIndex } from '../model/RowHeightIndex.ts';
import { DetailRowGeometry } from '../rendering/DetailRowGeometry.ts';
import type { RowGeometry } from '../rendering/RowGeometry';
import type {
    DataRowHeightParams,
    RowHeightBounds,
    RowHeightOptions,
    RowHeightAddress,
} from '../types/layout';
import type { ViewportModel } from '../rendering/ViewportModel';
import type { RowHeightMeasurements, HeightMount } from '../rendering/RowHeightMeasurements';
import type { ClientHierarchy } from '../data/hierarchy/ClientHierarchy';
import { GridHierarchyHeightController } from './GridHierarchyHeightController.ts';
import { GridRemoteHierarchyHeightController } from './GridRemoteHierarchyHeightController.ts';
import type { RemoteHierarchyView } from '../data/hierarchy/RemoteHierarchyView';
import { GridSourceHeightController, type SourceHeightView } from './GridSourceHeightController.ts';

export interface PreparedRowHeights {
    readonly geometry: RowGeometry;
    readonly accept?: () => void;
    readonly getCommittedGeometry?: () => RowGeometry;
    readonly commit: (bodyHeight: number) => void;
}

interface HeightServices<T extends object> {
    readonly viewport: ViewportModel;
    readonly rowHeight: number;
    readonly bounds: Readonly<Required<RowHeightBounds>>;
    readonly options: Readonly<RowHeightOptions<T>>;
    readonly getContext?: () => string;
    readonly getFullWidth?: (params: Readonly<DataRowHeightParams<T>>) => boolean;
    readonly fullWidthHeight?: number;
    readonly getDetail?: (
        params: Readonly<DataRowHeightParams<T>>,
        key: unknown,
        expanded?: ReadonlySet<string>,
    ) => boolean;
    readonly detailHeight?: number;
    readonly isMaster?: (params: Readonly<DataRowHeightParams<T>>) => boolean;
    readonly getKey?: (params: Readonly<DataRowHeightParams<T>>) => unknown;
    readonly getOffsets: () => Readonly<{ scrollTop: number; scrollLeft: number }>;
    readonly writeOffsets: (left: number, top: number) => void;
}

interface HeightAnchor {
    readonly key: unknown;
    readonly intra: number;
    readonly detail?: boolean;
}

interface AcceptedFlatHeights {
    geometry: RowGeometry;
    base: RowHeightIndex;
    parents: readonly number[];
    keys: readonly unknown[];
    context?: string;
}

/** Prepared client geometry and anchor metadata; owns no DOM or scheduler. */
export class GridRowHeightController<T extends object> {
    private services: Readonly<HeightServices<T>> | null;
    private accepted: AcceptedFlatHeights | null = null;
    private debt: {
        anchor: HeightAnchor | null;
        fromTop: number;
        toTop: number;
        logicalTop?: number;
    } | null = null;
    private fullWidthRows: ReadonlyMap<number, Readonly<DataRowHeightParams<T>>> = new Map();
    private detailRows: ReadonlyMap<number, Readonly<DataRowHeightParams<T>>> = new Map();
    private masterRows: ReadonlyMap<number, Readonly<DataRowHeightParams<T>>> = new Map();
    private hierarchy: GridHierarchyHeightController<T> | null = null;
    private source: GridSourceHeightController<T> | null = null;
    private remoteHierarchy: GridRemoteHierarchyHeightController<T> | null = null;

    constructor(services: Readonly<HeightServices<T>>) {
        this.services = services;
    }

    /** Numerical consumer only. WP3/WP4 own intrinsic DOM measurement and causal mount tokens. */
    prepareMeasuredHeight(
        measurements: RowHeightMeasurements,
        mount: HeightMount,
        rank: number,
        measured: number,
        revision: number,
        binding: Readonly<{ key: unknown; context?: string }>,
    ): PreparedRowHeights | null {
        const previous = this.accepted;
        const services = this.services;
        if (
            !services ||
            !previous ||
            previous.geometry.revision !== revision ||
            previous.keys[rank] !== binding.key ||
            previous.context !== binding.context ||
            !Number.isSafeInteger(rank) ||
            rank < 0 ||
            rank >= previous.base.slotCount ||
            (services.getContext && previous.context !== services.getContext())
        )
            return null;
        const correction = measurements.prepare(
            mount,
            measured,
            previous.base.heightOf(rank),
            revision,
        );
        if (!correction) return null;
        const prepared = this.prepare(
            previous.base.slotCount,
            (): never => {
                throw new Error('Measured geometry must not reread source data');
            },
            undefined,
            new Set([rank]),
            new Map([[rank, correction.height]]),
        );
        let accepted = false;
        const accept = (): void => {
            if (accepted) return;
            if (
                this.accepted !== previous ||
                !this.services ||
                (services.getContext && previous.context !== services.getContext())
            )
                throw new Error('Stale measured geometry');
            correction.assertCanCommit();
            prepared.accept?.();
            correction.commit();
            accepted = true;
        };
        return {
            ...prepared,
            accept,
            commit: (height): void => {
                accept();
                prepared.commit(height);
            },
        };
    }

    prepareKnownReset(
        indices: Iterable<number>,
        read: (index: number) => Readonly<DataRowHeightParams<T>> | undefined,
        resolve: (index: number) => number | undefined,
        fallback: (index: number, rank: number | undefined, data: T) => Readonly<RowHeightAddress>,
    ): ReadonlyMap<number, number> {
        const services = this.services;
        if (!services) throw new Error('Cannot prepare destroyed row heights');
        const values = new Map<number, number>();
        if (!services.options.getHeight && !services.getFullWidth) return values;
        for (const sourceIndex of indices) {
            const params = read(sourceIndex);
            if (!params) continue;
            const rank = resolve(sourceIndex);
            const fullWidth =
                rank === undefined
                    ? (services.getFullWidth?.(params) ?? false)
                    : this.fullWidthRows.has(rank);
            if (typeof fullWidth !== 'boolean')
                throw new Error('getFullWidth must return a boolean');
            let value: number | undefined;
            if (fullWidth) value = services.fullWidthHeight;
            else {
                const key = services.getKey?.(params);
                const address =
                    typeof key === 'string'
                        ? Object.freeze({ rowId: key })
                        : fallback(sourceIndex, rank, params.data);
                value = services.options.getHeight?.(Object.freeze({ ...params, address }));
            }
            const height = value === undefined ? services.rowHeight : value;
            if (
                !Number.isFinite(height) ||
                height < services.bounds.minHeight ||
                height > services.bounds.maxHeight
            )
                throw new Error('Row height is outside configured bounds');
            if (rank !== undefined) values.set(rank, height);
        }
        return values;
    }

    prepareRepair(count: number): PreparedRowHeights | null {
        const services = this.services;
        const accepted = this.accepted;
        if (
            !services ||
            !accepted ||
            accepted.base.slotCount !== count ||
            (services.getContext && accepted.context !== services.getContext())
        )
            return null;
        const captured = services.getOffsets();
        const debt = this.debt;
        const target =
            debt && (captured.scrollTop === debt.fromTop || captured.scrollTop === debt.toTop)
                ? debt.logicalTop
                : undefined;
        return {
            geometry: accepted.geometry,
            commit: (bodyHeight): void => {
                if (!this.services || target === undefined) return;
                const current = services.getOffsets();
                if (current.scrollTop !== captured.scrollTop) {
                    this.debt = null;
                    return;
                }
                services.viewport.update({
                    ...services.viewport.getSnapshot(),
                    height: bodyHeight,
                    scrollTop: current.scrollTop,
                });
                const physical = services.viewport.getPhysicalScrollTop(target, count);
                if (this.debt) this.debt.toTop = physical;
                services.writeOffsets(current.scrollLeft, physical);
                this.debt = null;
            },
        };
    }

    needsSourceDemand(view: SourceHeightView<T>, count: number): boolean {
        return this.source?.needsDemand(view, count) ?? true;
    }
    needsRemoteHierarchyDemand(view: RemoteHierarchyView<T>): boolean {
        return this.remoteHierarchy?.needsDemand(view) ?? true;
    }
    prepareRemoteHierarchy(
        view: RemoteHierarchyView<T>,
        repair = false,
        reset?: ReadonlySet<number> | true,
    ): PreparedRowHeights {
        if (!this.services) throw new Error('Cannot prepare destroyed row heights');
        this.remoteHierarchy ??= new GridRemoteHierarchyHeightController(this.services);
        const prepared = this.remoteHierarchy.prepare(view, repair, reset);
        return {
            ...prepared,
            accept: (): void => {
                prepared.accept?.();
                this.source?.destroy();
                this.source = null;
                this.hierarchy?.destroy();
                this.hierarchy = null;
                this.accepted = null;
                this.debt = null;
            },
        };
    }

    getKnownSourceIndices(model: import('../model/RowModel').SourceRowModel<T>): Iterable<number> {
        return this.source?.getKnownSourceIndices(model) ?? [];
    }

    prepareSource(
        view: SourceHeightView<T>,
        count: number,
        demand: boolean,
        reset?: ReadonlySet<number> | true,
    ): PreparedRowHeights {
        if (!this.services) throw new Error('Cannot prepare destroyed row heights');
        this.source ??= new GridSourceHeightController(this.services);
        const prepared = this.source.prepare(view, count, demand, reset);
        return {
            ...prepared,
            accept: (): void => {
                prepared.accept?.();
                this.remoteHierarchy?.destroy();
                this.remoteHierarchy = null;
                this.hierarchy?.destroy();
                this.hierarchy = null;
                this.accepted = null;
                this.debt = null;
            },
        };
    }
    prepareHierarchy(next: ClientHierarchy<T>): PreparedRowHeights {
        if (!this.services) throw new Error('Cannot prepare destroyed row heights');
        this.hierarchy ??= new GridHierarchyHeightController<T>(this.services);
        const prepared = this.hierarchy.prepare(next);
        let accepted = false;
        const accept = (): void => {
            if (accepted || !this.services) return;
            accepted = true;
            prepared.accept?.();
            this.remoteHierarchy?.destroy();
            this.remoteHierarchy = null;
            this.source?.destroy();
            this.source = null;
            this.accepted = null;
            if (this.fullWidthRows.size) this.fullWidthRows = new Map();
            if (this.detailRows.size) this.detailRows = new Map();
            if (this.masterRows.size) this.masterRows = new Map();
        };
        return {
            ...prepared,
            accept,
            commit: (height): void => {
                accept();
                prepared.commit(height);
            },
        };
    }

    prepare(
        count: number,
        read: (index: number) => Readonly<DataRowHeightParams<T>>,
        expanded?: ReadonlySet<string>,
        heightIndices?: ReadonlySet<number>,
        heightValues?: ReadonlyMap<number, number>,
    ): PreparedRowHeights {
        const services = this.services;
        if (!services) throw new Error('Cannot prepare destroyed row heights');
        let geometry = new RowHeightIndex(
            count,
            services.rowHeight,
            services.bounds.minHeight,
            services.bounds.maxHeight,
        );
        const keys: unknown[] = [];
        const indices = new Map<unknown, number | null>();
        const previous = this.accepted;
        const precomputed = heightValues !== undefined && previous?.base.slotCount === count;
        const fullWidthRows = new Map<number, Readonly<DataRowHeightParams<T>>>(
            precomputed ? this.fullWidthRows : undefined,
        );
        const detailRows = new Map<number, Readonly<DataRowHeightParams<T>>>(
            precomputed ? this.detailRows : undefined,
        );
        const masterRows = new Map<number, Readonly<DataRowHeightParams<T>>>(
            precomputed ? this.masterRows : undefined,
        );
        const parents: number[] = precomputed ? [...previous!.parents] : [];
        const pointReset =
            heightIndices &&
            previous?.base.slotCount === count &&
            !services.getFullWidth &&
            !services.getDetail &&
            !services.isMaster;
        if (pointReset || precomputed) geometry = previous!.base;
        let geometryChanged = !previous || previous.base.slotCount !== count;
        for (let index = 0; index < count; index++) {
            if (precomputed) {
                const key = previous!.keys[index];
                keys.push(key);
                indices.set(key, indices.has(key) ? null : index);
                const height = heightValues.get(index);
                if (height !== undefined && height !== previous!.base.heightOf(index)) {
                    geometryChanged = true;
                    geometry = geometry.withHeight(index, height);
                }
                continue;
            }
            if (pointReset && !heightIndices.has(index)) {
                const key = previous!.keys[index];
                keys.push(key);
                indices.set(key, indices.has(key) ? null : index);
                continue;
            }
            const params = read(index);
            const key = services.getKey ? services.getKey(params) : params.data;
            const fullWidth = services.getFullWidth ? services.getFullWidth(params) : false;
            if (typeof fullWidth !== 'boolean')
                throw new Error('getFullWidth must return a boolean');
            if (fullWidth) fullWidthRows.set(index, params);
            const value =
                heightIndices && !heightIndices.has(index) && previous?.base.slotCount === count
                    ? previous.base.heightOf(index)
                    : fullWidth
                      ? services.fullWidthHeight
                      : services.options.getHeight?.(
                            Object.freeze({
                                ...params,
                                address:
                                    typeof key === 'string'
                                        ? Object.freeze({ rowId: key })
                                        : Object.freeze({ displayIndex: index }),
                            }),
                        );
            const height = value === undefined ? services.rowHeight : value;
            if (!geometryChanged && previous!.base.heightOf(index) !== height)
                geometryChanged = true;
            geometry = geometry.withHeight(index, height);
            keys.push(key);
            indices.set(key, indices.has(key) ? null : index);
            const master = services.isMaster?.(params) ?? false;
            if (master) masterRows.set(index, params);
            if ((!services.isMaster || master) && services.getDetail?.(params, key, expanded)) {
                parents.push(index);
                detailRows.set(index, params);
            }
        }
        const base = geometryChanged ? geometry : previous!.base;
        const detailsChanged =
            !previous ||
            previous.parents.length !== parents.length ||
            previous.parents.some((rank, index) => rank !== parents[index]);
        const revision = (previous?.geometry.revision ?? 0) + 1;
        const projection: RowGeometry =
            !geometryChanged && !detailsChanged
                ? previous!.geometry
                : parents.length
                  ? new DetailRowGeometry(base, parents, services.detailHeight ?? 200, revision)
                  : base.withRevision(revision);
        const captured = services.getOffsets();
        let target: number | null = null;
        let anchor: HeightAnchor | null = null;
        if (
            this.debt &&
            (captured.scrollTop === this.debt.fromTop || captured.scrollTop === this.debt.toTop)
        ) {
            anchor = this.debt.anchor;
            if (!anchor && count === 0) target = 0;
        } else if (previous && captured.scrollTop > 0 && previous.geometry.slotCount > 0) {
            const height = services.viewport.getSnapshot().height;
            const physicalHeight = services.viewport.getPhysicalCanvasHeight(
                previous.geometry.dataCount,
                previous.geometry,
            );
            const max = Math.max(0, physicalHeight - height);
            const logical =
                max === 0
                    ? 0
                    : (Math.min(max, captured.scrollTop) / max) *
                      Math.max(0, previous.geometry.totalHeight - height);
            const slot = previous.geometry.slotAt(logical);
            if (slot !== null) {
                const rank = previous.geometry.dataRankOf(slot);
                anchor = {
                    key: previous.keys[rank],
                    intra: logical - previous.geometry.offsetOf(slot),
                    detail: previous.geometry.slotOfDataRank(rank) !== slot,
                };
                if (indices.get(anchor.key) == null) {
                    anchor = null;
                    // Resolve removal against the old logical cohort, not new positional occupants.
                    for (let index = rank + 1; index < previous.keys.length; index++) {
                        if (indices.get(previous.keys[index]) != null) {
                            anchor = { key: previous.keys[index], intra: 0 };
                            break;
                        }
                    }
                    if (!anchor)
                        for (let index = rank - 1; index >= 0; index--) {
                            if (indices.get(previous.keys[index]) != null) {
                                anchor = { key: previous.keys[index], intra: 0 };
                                break;
                            }
                        }
                    if (!anchor) target = 0;
                }
            }
        }
        if (anchor) {
            const nextRank = indices.get(anchor.key);
            if (nextRank != null) {
                const detailSlot =
                    anchor.detail && projection instanceof DetailRowGeometry
                        ? projection.detailSlotOfDataRank(nextRank)
                        : undefined;
                const nextSlot = detailSlot ?? projection.slotOfDataRank(nextRank)!;
                const start = projection.offsetOf(nextSlot);
                const end =
                    nextSlot + 1 < projection.slotCount
                        ? projection.offsetOf(nextSlot + 1)
                        : projection.totalHeight;
                // Clamp in absolute coordinates: adding a large prefix can round height-epsilon to end.
                const lastOffset = Math.max(start, end - end * (Number.EPSILON / 2));
                const intra = anchor.detail && detailSlot === undefined ? 0 : anchor.intra;
                target = Math.min(start + intra, lastOffset);
            } else {
                target = 0;
                anchor = null;
            }
        }
        const next: AcceptedFlatHeights = {
            geometry: projection,
            base,
            parents: Object.freeze(parents),
            keys: Object.freeze(keys),
        };
        let applied = false;
        let accepted = false;
        const accept = (): void => {
            if (accepted || !this.services) return;
            accepted = true;
            this.source?.destroy();
            this.source = null;
            this.hierarchy?.destroy();
            this.hierarchy = null;
            this.accepted = next;
            this.remoteHierarchy?.destroy();
            this.remoteHierarchy = null;
            // Source participants have now published; repair must match that accepted cohort.
            next.context = services.getContext?.();
            this.debt =
                target === null
                    ? null
                    : {
                          anchor,
                          fromTop: captured.scrollTop,
                          toTop: captured.scrollTop,
                          logicalTop: target,
                      };
            this.fullWidthRows = fullWidthRows;
            this.detailRows = detailRows;
            this.masterRows = masterRows;
        };
        return {
            geometry: projection,
            accept,
            commit: (bodyHeight): void => {
                if (applied || !this.services) return;
                applied = true;
                accept();
                const current = services.getOffsets();
                // A command reset or newer user scroll wins over the captured anchor.
                if (target === null || current.scrollTop !== captured.scrollTop) {
                    this.debt = null;
                    return;
                }
                const snapshot = services.viewport.getSnapshot();
                services.viewport.update({
                    ...snapshot,
                    height: bodyHeight,
                    scrollTop: current.scrollTop,
                });
                const physical = services.viewport.getPhysicalScrollTop(target, count);
                this.debt = {
                    anchor,
                    fromTop: current.scrollTop,
                    toTop: physical,
                    logicalTop: target,
                };
                services.writeOffsets(current.scrollLeft, physical);
                this.debt = null;
            },
        };
    }

    cancelAnchor(): void {
        this.remoteHierarchy?.cancelAnchor();
        this.source?.cancelAnchor();
        this.hierarchy?.cancelAnchor();
        this.debt = null;
    }

    getFullWidthRows(): ReadonlyMap<number, Readonly<DataRowHeightParams<T>>> {
        return this.fullWidthRows;
    }

    getDetailRows(): ReadonlyMap<number, Readonly<DataRowHeightParams<T>>> {
        return this.detailRows;
    }

    getMasterRows(): ReadonlyMap<number, Readonly<DataRowHeightParams<T>>> {
        return this.masterRows;
    }

    destroy(): void {
        this.remoteHierarchy?.destroy();
        this.remoteHierarchy = null;
        this.source?.destroy();
        this.source = null;
        this.hierarchy?.destroy();
        this.hierarchy = null;
        this.debt = null;
        this.fullWidthRows = new Map();
        this.detailRows = new Map();
        this.masterRows = new Map();
        this.accepted = null;
        this.services = null;
    }
}
