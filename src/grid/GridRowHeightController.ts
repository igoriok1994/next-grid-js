import { RowHeightIndex } from '../model/RowHeightIndex.ts';
import { DetailRowGeometry } from '../rendering/DetailRowGeometry.ts';
import type { RowGeometry } from '../rendering/RowGeometry';
import type { DataRowHeightParams, RowHeightBounds, RowHeightOptions } from '../types/layout';
import type { ViewportModel } from '../rendering/ViewportModel';

export interface PreparedRowHeights {
    readonly geometry: RowGeometry;
    readonly commit: (bodyHeight: number) => void;
}

interface HeightServices<T extends object> {
    readonly viewport: ViewportModel;
    readonly rowHeight: number;
    readonly bounds: Readonly<Required<RowHeightBounds>>;
    readonly options: Readonly<RowHeightOptions<T>>;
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

/** Prepared client geometry and anchor metadata; owns no DOM or scheduler. */
export class GridRowHeightController<T extends object> {
    private services: Readonly<HeightServices<T>> | null;
    private accepted: {
        geometry: RowGeometry;
        base: RowHeightIndex;
        parents: readonly number[];
        keys: readonly unknown[];
    } | null = null;
    private debt: { anchor: HeightAnchor | null; fromTop: number; toTop: number } | null = null;
    private fullWidthRows: ReadonlyMap<number, Readonly<DataRowHeightParams<T>>> = new Map();
    private detailRows: ReadonlyMap<number, Readonly<DataRowHeightParams<T>>> = new Map();
    private masterRows: ReadonlyMap<number, Readonly<DataRowHeightParams<T>>> = new Map();

    constructor(services: Readonly<HeightServices<T>>) {
        this.services = services;
    }

    prepare(
        count: number,
        read: (index: number) => Readonly<DataRowHeightParams<T>>,
        expanded?: ReadonlySet<string>,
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
        const fullWidthRows = new Map<number, Readonly<DataRowHeightParams<T>>>();
        const detailRows = new Map<number, Readonly<DataRowHeightParams<T>>>();
        const masterRows = new Map<number, Readonly<DataRowHeightParams<T>>>();
        const parents: number[] = [];
        const previous = this.accepted;
        let geometryChanged = !previous || previous.base.slotCount !== count;
        for (let index = 0; index < count; index++) {
            const params = read(index);
            const fullWidth = services.getFullWidth ? services.getFullWidth(params) : false;
            if (typeof fullWidth !== 'boolean')
                throw new Error('getFullWidth must return a boolean');
            if (fullWidth) fullWidthRows.set(index, params);
            const value = fullWidth
                ? services.fullWidthHeight
                : services.options.getHeight?.(params);
            const height = value === undefined ? services.rowHeight : value;
            if (!geometryChanged && previous!.base.heightOf(index) !== height)
                geometryChanged = true;
            geometry = geometry.withHeight(index, height);
            const key = services.getKey ? services.getKey(params) : params.data;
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
                const height = projection.heightOf(nextSlot);
                target =
                    projection.offsetOf(nextSlot) +
                    Math.min(
                        anchor.detail && detailSlot === undefined ? 0 : anchor.intra,
                        Math.max(0, height - Number.EPSILON * Math.max(1, height)),
                    );
            } else {
                target = 0;
                anchor = null;
            }
        }
        const next = {
            geometry: projection,
            base,
            parents: Object.freeze(parents),
            keys: Object.freeze(keys),
        };
        let applied = false;
        return {
            geometry: projection,
            commit: (bodyHeight): void => {
                if (applied || !this.services) return;
                applied = true;
                this.accepted = next;
                this.fullWidthRows = fullWidthRows;
                this.detailRows = detailRows;
                this.masterRows = masterRows;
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
                this.debt = { anchor, fromTop: current.scrollTop, toTop: physical };
                services.writeOffsets(current.scrollLeft, physical);
                this.debt = null;
            },
        };
    }

    cancelAnchor(): void {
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
        this.debt = null;
        this.fullWidthRows = new Map();
        this.detailRows = new Map();
        this.masterRows = new Map();
        this.accepted = null;
        this.services = null;
    }
}
