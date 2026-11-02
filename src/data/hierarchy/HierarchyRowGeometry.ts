import type { RowGeometry } from '../../rendering/RowGeometry';
import {
    getSequenceEntry,
    sequenceAt,
    sequenceAtPixel,
    sequencePixelPrefix,
    sequencePixels,
    sequenceWeight,
    type HierarchyPixelRecord,
    type WeightedSequence,
} from './HierarchySequence.ts';

export interface HierarchyPixelBounds {
    readonly estimate: number;
    readonly minHeight: number;
}

/** One traversal for guarded client candidates and immutable remote numeric snapshots. */
export function createHierarchyRowGeometry(
    roots: WeightedSequence | null,
    rootCount: number,
    rootTotalHandle: number | undefined,
    bounds: Readonly<HierarchyPixelBounds>,
    revision: number,
    getRecord: (handle: number) => Readonly<HierarchyPixelRecord>,
    assertCurrent: () => void,
): RowGeometry {
    const estimate = bounds.estimate;
    const rootWeight = sequenceWeight(roots, rootCount);
    const count = rootWeight + (rootTotalHandle === undefined ? 0 : 1);
    const rootPixels = sequencePixels(roots, rootCount, estimate);
    const totalHeight =
        rootPixels + (rootTotalHandle === undefined ? 0 : getRecord(rootTotalHandle).rowHeight!);
    if (
        !Number.isSafeInteger(count) ||
        !Number.isFinite(totalHeight) ||
        totalHeight > Number.MAX_SAFE_INTEGER
    )
        throw new RangeError('Hierarchy pixel height exceeds safe numeric precision');
    const assertSlot = (slot: number): void => {
        assertCurrent();
        if (!Number.isSafeInteger(slot) || slot < 0 || slot >= count)
            throw new Error('Hierarchy geometry slot is outside the layout');
    };
    const locate = (rank: number, heightOnly = false): number => {
        if (rootTotalHandle !== undefined && rank === rootWeight)
            return heightOnly ? getRecord(rootTotalHandle).rowHeight! : rootPixels;
        let siblings = roots;
        let size = rootCount;
        let offset = 0;
        let remaining = rank;
        while (true) {
            const location = sequenceAt(siblings, remaining, size)!;
            if ('position' in location)
                return heightOnly
                    ? estimate
                    : offset + sequencePixelPrefix(siblings, location.position, estimate);
            const record = getRecord(location.handle);
            if (!heightOnly)
                offset += sequencePixelPrefix(siblings, record.node.siblingIndex, estimate);
            if (location.offset === 0) return heightOnly ? record.rowHeight! : offset;
            offset += record.rowHeight!;
            remaining = location.offset - 1;
            if (
                record.totalHandle !== undefined &&
                remaining === sequenceWeight(record.children, record.childCount)
            )
                return heightOnly
                    ? getRecord(record.totalHandle).rowHeight!
                    : offset + sequencePixels(record.children, record.childCount, estimate);
            siblings = record.children;
            size = record.childCount;
        }
    };
    const rankAt = (offset: number): number => {
        if (rootTotalHandle !== undefined && offset >= rootPixels) return rootWeight;
        let siblings = roots;
        let size = rootCount;
        let rank = 0;
        let remaining = offset;
        while (true) {
            const location = sequenceAtPixel(siblings, remaining, size, estimate)!;
            rank += location.rank;
            if ('position' in location) return rank;
            const record = getRecord(location.handle);
            if (location.offset < record.rowHeight!) return rank;
            rank++;
            remaining = location.offset - record.rowHeight!;
            if (
                record.totalHandle !== undefined &&
                remaining >= sequencePixels(record.children, record.childCount, estimate)
            )
                return rank + sequenceWeight(record.children, record.childCount);
            siblings = record.children;
            size = record.childCount;
        }
    };
    return Object.freeze({
        revision,
        slotCount: count,
        dataCount: count,
        totalHeight,
        minHeight: bounds.minHeight,
        offsetOf: (slot: number): number => {
            assertSlot(slot);
            return locate(slot);
        },
        heightOf: (slot: number): number => {
            assertSlot(slot);
            return locate(slot, true);
        },
        slotAt: (offset: number): number | null => {
            assertCurrent();
            if (!Number.isFinite(offset) || offset < 0)
                throw new Error('Geometry offset must be finite and non-negative');
            if (offset >= totalHeight) return null;
            let rank = rankAt(offset);
            // Relative subtree arithmetic may differ by an ULP from absolute published offsets.
            if (rank > 0 && locate(rank) > offset) rank--;
            else if (rank + 1 < count && locate(rank + 1) <= offset) rank++;
            return rank;
        },
        dataRankOf: (slot: number): number => {
            assertSlot(slot);
            return slot;
        },
        slotOfDataRank: (rank: number): number | undefined => {
            assertCurrent();
            if (!Number.isSafeInteger(rank) || rank < 0) throw new Error('Invalid hierarchy count');
            return rank < count ? rank : undefined;
        },
    });
}

/** This closure captures only persistent numeric records and scalars, never the index. */
export function createHierarchyPixelSnapshot(
    roots: WeightedSequence | null,
    rootCount: number,
    rootTotalHandle: number | undefined,
    bounds: Readonly<HierarchyPixelBounds>,
    revision: number,
    records: WeightedSequence | null,
): RowGeometry {
    return createHierarchyRowGeometry(
        roots,
        rootCount,
        rootTotalHandle,
        bounds,
        revision,
        (handle) => {
            const record = getSequenceEntry(records, handle)?.geometryRecord;
            if (!record || record.rowHeight === undefined)
                throw new Error('Missing hierarchy pixel record');
            return record;
        },
        (): void => {},
    );
}
