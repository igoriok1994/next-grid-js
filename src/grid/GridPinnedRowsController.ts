import type {
    PinnedRow,
    PinnedRowRegion,
    PinnedRowsMetadata,
    PinnedTotalsOptions,
    RowHeightBounds,
    RowHeightCallback,
} from '../types/layout';
import { PinnedRowModel } from '../model/PinnedRowModel.ts';
import { RowHeightIndex } from '../model/RowHeightIndex.ts';
import {
    normalizePinnedTotals,
    type PinnedTotalsProjection,
    type PinnedTotalRow,
    type PivotPinnedTotalRow,
} from '../data/hierarchy/PinnedTotalsProjection.ts';
import type { PinnedDisplayRow } from '../rendering/PinnedRowsRenderContext';

export interface PinnedRegionSnapshot<T extends object> {
    readonly supplied: readonly Readonly<PinnedRow<T>>[];
    readonly rows: readonly PinnedDisplayRow<T>[];
    readonly geometry: RowHeightIndex;
    readonly dataVersion: number;
}

export interface PinnedRowsSnapshot<T extends object> {
    readonly top: Readonly<PinnedRegionSnapshot<T>>;
    readonly bottom: Readonly<PinnedRegionSnapshot<T>>;
    readonly totals: false | Readonly<PinnedTotalsOptions>;
    readonly projection: Readonly<
        PinnedTotalsProjection<T, PinnedTotalRow<T> | PivotPinnedTotalRow>
    >;
    readonly metadata: Readonly<PinnedRowsMetadata>;
}

export interface PinnedRowsCandidateInput<T extends object> {
    readonly suspendSupplied?: boolean;
    readonly top: readonly Readonly<PinnedRow<T>>[];
    readonly bottom: readonly Readonly<PinnedRow<T>>[];
    readonly totals: false | Readonly<PinnedTotalsOptions>;
    readonly projection: Readonly<
        PinnedTotalsProjection<T, PinnedTotalRow<T> | PivotPinnedTotalRow>
    >;
    readonly getHeight?: RowHeightCallback<T>;
    readonly forceData?: boolean;
}

export interface PreparedPinnedRowsCommit<T extends object> {
    readonly previous: Readonly<PinnedRowsSnapshot<T>>;
    readonly snapshot: Readonly<PinnedRowsSnapshot<T>>;
    readonly dataChanged: boolean;
    assertCanCommit(): void;
    accept(): void;
}

const EMPTY_PROJECTION = Object.freeze({
    top: Object.freeze([]),
    bottom: Object.freeze([]),
    excludedRanks: Object.freeze([]),
});

/** Bounded immutable pin state participant; source, geometry admission and events stay command-owned. */
export class GridPinnedRowsController<T extends object> {
    private readonly supplied: PinnedRowModel<T>;
    private snapshot: Readonly<PinnedRowsSnapshot<T>> | null;
    private guard = 0;
    private rowHeight: number;
    private readonly minHeight: number;
    private readonly maxHeight: number;

    constructor(rowHeight: number, bounds: Readonly<RowHeightBounds> = {}) {
        this.rowHeight = rowHeight;
        this.minHeight = bounds.minHeight ?? 8;
        this.maxHeight = bounds.maxHeight ?? 100_000;
        this.supplied = new PinnedRowModel(rowHeight, bounds);
        const empty = (region: PinnedRowRegion): Readonly<PinnedRegionSnapshot<T>> =>
            Object.freeze({
                supplied: this.supplied.getRows(region),
                rows: Object.freeze([]),
                geometry: this.supplied.getGeometry(region),
                dataVersion: 0,
            });
        this.snapshot = Object.freeze({
            top: empty('top'),
            bottom: empty('bottom'),
            totals: false,
            projection: EMPTY_PROJECTION,
            metadata: Object.freeze({
                top: Object.freeze([]),
                bottom: Object.freeze([]),
                pinnedTotals: false,
                revision: 0,
            }),
        });
    }

    /**
     * Takes a new body row height for rows without their own height. The accepted snapshot keeps
     * its geometry until the next prepared candidate, which rebuilds it with this height.
     */
    setRowHeight(height: number): void {
        this.getSnapshot(); // Assert the controller is still active.
        this.rowHeight = height;
        this.supplied.setRowHeight(height);
    }

    getSnapshot(): Readonly<PinnedRowsSnapshot<T>> {
        if (!this.snapshot) throw new Error('Pinned rows controller is destroyed');
        return this.snapshot;
    }

    prepareRetained(): PreparedPinnedRowsCommit<T> {
        const snapshot = this.getSnapshot();
        const guard = this.guard;
        let accepted = false;
        const assertCanCommit = (): void => {
            this.getSnapshot();
            if (!accepted && (this.guard !== guard || this.snapshot !== snapshot))
                throw new Error('Stale retained pinned rows candidate');
        };
        return Object.freeze({
            previous: snapshot,
            snapshot,
            dataChanged: false,
            assertCanCommit,
            accept: (): void => {
                assertCanCommit();
                accepted = true;
            },
        });
    }

    prepare(input: Readonly<PinnedRowsCandidateInput<T>>): PreparedPinnedRowsCommit<T> {
        const previous = this.getSnapshot();
        const guard = this.guard;
        const totals = normalizePinnedTotals(input.totals);
        const projection = totals === false ? EMPTY_PROJECTION : input.projection;
        // Snapshot and validate both collections before invoking any application height callback.
        const initial = this.supplied.prepareSnapshot(input.top, input.bottom);
        const top = initial?.top.rows ?? previous.top.supplied;
        const bottom = initial?.bottom.rows ?? previous.bottom.supplied;
        if (
            (input.suspendSupplied ? 0 : top.length) + projection.top.length > 100 ||
            (input.suspendSupplied ? 0 : bottom.length) + projection.bottom.length > 100
        )
            throw new Error('Pinned rows exceed 100 entries per region');
        const prepareRegion = (
            region: PinnedRowRegion,
            rows: readonly Readonly<PinnedRow<T>>[],
        ): Readonly<PinnedRegionSnapshot<T>> => {
            const before = previous[region];
            const entries: readonly PinnedDisplayRow<T>[] = Object.freeze([
                ...(input.suspendSupplied ? [] : rows).map((row) =>
                    Object.freeze({
                        kind: 'supplied' as const,
                        address: Object.freeze({ kind: 'pinned' as const, region, id: row.id }),
                        data: row.data,
                    }),
                ),
                ...projection[region],
            ]);
            const dataChanged =
                (input.forceData === true && entries.length > 0) || !sameRows(before.rows, entries);
            const dataVersion = before.dataVersion + Number(dataChanged);
            const retainedRows = dataChanged ? entries : before.rows;
            let geometry = new RowHeightIndex(
                entries.length,
                this.rowHeight,
                this.minHeight,
                this.maxHeight,
            );
            for (let index = 0; index < retainedRows.length; index++) {
                const row = retainedRows[index];
                let height: number | undefined;
                if (row.kind === 'supplied')
                    height = input.getHeight?.(
                        Object.freeze({
                            kind: 'pinned',
                            address: row.address,
                            data: row.data,
                            dataVersion,
                        }),
                    );
                else if (row.kind === 'pivotTotal') {
                    height = input.getHeight?.(
                        Object.freeze({
                            kind: 'synthetic',
                            address: row.node.address,
                            node: row.node,
                            region: row.address,
                        }),
                    );
                } else {
                    if (row.address.owner.kind !== 'node')
                        throw new Error('Hierarchy total owner must be structural');
                    height = input.getHeight?.(
                        Object.freeze({
                            kind: 'synthetic',
                            address: row.address.owner,
                            node: row.node,
                            region: row.address,
                        }),
                    );
                }
                if (height !== undefined) geometry = geometry.withHeight(index, height);
            }
            if (sameHeights(before.geometry, geometry)) geometry = before.geometry;
            return !dataChanged && geometry === before.geometry && rows === before.supplied
                ? before
                : Object.freeze({
                      supplied: rows,
                      rows: retainedRows,
                      geometry,
                      dataVersion,
                  });
        };
        const regions = { top: prepareRegion('top', top), bottom: prepareRegion('bottom', bottom) };
        const settingsChanged = JSON.stringify(totals) !== JSON.stringify(previous.totals);
        const dataChanged =
            settingsChanged ||
            regions.top.dataVersion !== previous.top.dataVersion ||
            regions.bottom.dataVersion !== previous.bottom.dataVersion;
        const metadata = dataChanged
            ? Object.freeze({
                  top: Object.freeze(regions.top.rows.map((row) => row.address)),
                  bottom: Object.freeze(regions.bottom.rows.map((row) => row.address)),
                  pinnedTotals: totals,
                  revision: previous.metadata.revision + 1,
              })
            : previous.metadata;
        const snapshot =
            regions.top === previous.top &&
            regions.bottom === previous.bottom &&
            !settingsChanged &&
            projection === previous.projection
                ? previous
                : Object.freeze({ ...regions, totals, projection, metadata });
        let accepted = false;
        const assertCanCommit = (): void => {
            this.getSnapshot();
            if (accepted) return;
            if (this.guard !== guard || this.snapshot !== previous)
                throw new Error('Stale pinned rows candidate');
            initial?.assertCanCommit();
        };
        assertCanCommit();
        return Object.freeze({
            previous,
            snapshot,
            dataChanged,
            assertCanCommit,
            accept: (): void => {
                assertCanCommit();
                if (accepted) return;
                initial?.commit();
                this.snapshot = snapshot;
                if (snapshot !== previous) this.guard++;
                accepted = true;
            },
        });
    }

    destroy(): void {
        this.supplied.destroy();
        this.snapshot = null;
        this.guard++;
    }
}

function sameRows<T extends object>(
    left: readonly PinnedDisplayRow<T>[],
    right: readonly PinnedDisplayRow<T>[],
): boolean {
    return (
        left.length === right.length &&
        left.every((row, index) => {
            const other = right[index];
            if (
                row.kind !== other.kind ||
                JSON.stringify(row.address) !== JSON.stringify(other.address)
            )
                return false;
            return row.kind === 'supplied' && other.kind === 'supplied'
                ? row.data === other.data
                : row.kind !== 'supplied' &&
                      other.kind !== 'supplied' &&
                      row.node.revision === other.node.revision &&
                      row.node.values === other.node.values;
        })
    );
}

function sameHeights(left: RowHeightIndex, right: RowHeightIndex): boolean {
    if (left.slotCount !== right.slotCount || left.totalHeight !== right.totalHeight) return false;
    for (let rank = 0; rank < left.slotCount; rank++)
        if (left.heightOf(rank) !== right.heightOf(rank)) return false;
    return true;
}
