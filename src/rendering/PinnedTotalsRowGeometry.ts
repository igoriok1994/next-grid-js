import type { RowGeometry } from './RowGeometry';

function upper(values: readonly number[], value: number, inclusive: boolean): number {
    let low = 0,
        high = values.length;
    while (low < high) {
        const mid = (low + high) >>> 1;
        if (values[mid] < value || (inclusive && values[mid] === value)) low = mid + 1;
        else high = mid;
    }
    return low;
}

/** At most200 excluded total ranks, never a dataset-sized display mapping. */
export class PinnedTotalsRanks {
    readonly sourceCount: number;
    readonly count: number;
    readonly excluded: readonly number[];
    private readonly positions: readonly number[];

    constructor(sourceCount: number, ranks: readonly number[]) {
        if (!Number.isSafeInteger(sourceCount) || sourceCount < 0 || ranks.length > 200)
            throw new Error('Invalid pinned total rank capacity');
        const copy = [...ranks];
        let previous = -1;
        for (const rank of copy) {
            if (!Number.isSafeInteger(rank) || rank <= previous || rank >= sourceCount)
                throw new Error('Pinned total ranks must be ordered, unique and in range');
            previous = rank;
        }
        this.sourceCount = sourceCount;
        this.count = sourceCount - copy.length;
        this.excluded = Object.freeze(copy);
        this.positions = Object.freeze(copy.map((rank, index) => rank - index));
    }

    toSource(rank: number): number {
        if (!Number.isSafeInteger(rank) || rank < 0 || rank >= this.count)
            throw new Error('Pinned total projection rank is outside the body');
        return rank + upper(this.positions, rank, true);
    }

    fromSource(rank: number): number | undefined {
        if (!Number.isSafeInteger(rank) || rank < 0 || rank >= this.sourceCount) return undefined;
        const before = upper(this.excluded, rank, false);
        return this.excluded[before] === rank ? undefined : rank - before;
    }

    before(rank: number): number {
        return upper(this.excluded, rank, false);
    }
}

/** Numeric-only pre-detail geometry over the original hierarchy pixel owner. */
export class PinnedTotalsRowGeometry implements RowGeometry {
    readonly revision: number;
    readonly slotCount: number;
    readonly dataCount: number;
    readonly minHeight: number;
    readonly totalHeight: number;
    private readonly base: RowGeometry;
    private readonly ranks: PinnedTotalsRanks;
    private readonly prefixes: readonly number[];
    private readonly positions: readonly number[];

    constructor(base: RowGeometry, ranks: PinnedTotalsRanks, revision = base.revision) {
        if (base.slotCount !== base.dataCount || base.dataCount !== ranks.sourceCount)
            throw new Error('Pinned totals must project before detail slots');
        if (!Number.isSafeInteger(revision) || revision < 0)
            throw new Error('Invalid pinned total geometry revision');
        this.base = base;
        this.ranks = ranks;
        this.revision = revision;
        this.slotCount = this.dataCount = ranks.count;
        this.minHeight = base.minHeight;
        const prefixes = [0],
            positions: number[] = [];
        for (const rank of ranks.excluded) {
            positions.push(base.offsetOf(rank) - prefixes[prefixes.length - 1]);
            prefixes.push(prefixes[prefixes.length - 1] + base.heightOf(rank));
        }
        this.prefixes = Object.freeze(prefixes);
        this.positions = Object.freeze(positions);
        this.totalHeight = Math.max(0, base.totalHeight - prefixes[prefixes.length - 1]);
    }

    offsetOf(slot: number): number {
        const source = this.ranks.toSource(slot);
        return this.base.offsetOf(source) - this.prefixes[this.ranks.before(source)];
    }
    heightOf(slot: number): number {
        return this.base.heightOf(this.ranks.toSource(slot));
    }
    slotAt(offset: number): number | null {
        if (!Number.isFinite(offset) || offset < 0)
            throw new Error('Invalid pinned total pixel offset');
        if (offset >= this.totalHeight) return null;
        const source = this.base.slotAt(
            offset + this.prefixes[upper(this.positions, offset, true)],
        );
        return source === null ? null : (this.ranks.fromSource(source) ?? null);
    }
    dataRankOf(slot: number): number {
        this.ranks.toSource(slot);
        return slot;
    }
    slotOfDataRank(rank: number): number | undefined {
        if (!Number.isSafeInteger(rank) || rank < 0) throw new Error('Invalid body data rank');
        return rank < this.dataCount ? rank : undefined;
    }
}
