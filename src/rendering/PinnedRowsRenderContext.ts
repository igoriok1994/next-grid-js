import type { PinnedRowRegion, RegionRowAddress } from '../types/layout';
import type { PinnedTotalRow, PivotPinnedTotalRow } from '../data/hierarchy/PinnedTotalsProjection';

export interface SuppliedPinnedDisplayRow<T extends object> {
    readonly kind: 'supplied';
    readonly address: Readonly<RegionRowAddress>;
    readonly data: T;
}

export type PinnedDisplayRow<T extends object> =
    | Readonly<SuppliedPinnedDisplayRow<T>>
    | Readonly<PinnedTotalRow<T>>
    | Readonly<PivotPinnedTotalRow>;
// The result namespace never supplies a hierarchy handle or application row.

/** Bounded presentation handoff. Region ranks are never source coordinates. */
export interface PinnedRowsRenderContext<T extends object> {
    readonly region: PinnedRowRegion;
    readonly rows: readonly PinnedDisplayRow<T>[];
    readonly ariaRowOffset: number;
    readonly totalValue: (
        row: Readonly<PinnedTotalRow<T> | PivotPinnedTotalRow>,
        colId: string,
        raw: boolean,
    ) => unknown;
}
