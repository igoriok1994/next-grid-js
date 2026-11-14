import type { IndexRange } from '../types/diagnostics';
import type { RowGeometry } from './RowGeometry';

/** Prefix clipping only: regions never own a hidden vertical scroll position. */
export function pinnedRowsWindow(geometry: RowGeometry, clipHeight: number): Readonly<IndexRange> {
    if (!Number.isFinite(clipHeight) || clipHeight < 0)
        throw new Error('Pinned row clip must be finite and nonnegative');
    if (geometry.slotCount !== geometry.dataCount || geometry.dataCount > 100)
        throw new Error('Pinned row geometry must contain at most 100 ordinary slots');
    if (clipHeight === 0 || geometry.totalHeight === 0) return { first: 0, last: -1 };
    const boundary = geometry.slotAt(Math.min(clipHeight, geometry.totalHeight));
    const last =
        boundary === null
            ? geometry.slotCount - 1
            : geometry.offsetOf(boundary) === clipHeight
              ? boundary - 1
              : boundary;
    return { first: 0, last };
}

export function isPinnedRowReachable(
    geometry: RowGeometry,
    rank: number,
    clipHeight: number,
): boolean {
    if (!Number.isSafeInteger(rank) || rank < 0 || rank >= geometry.dataCount) return false;
    const slot = geometry.slotOfDataRank(rank);
    return slot !== undefined && geometry.offsetOf(slot) + geometry.heightOf(slot) <= clipHeight;
}
