import type { RowGeometry } from './RowGeometry.ts';

function before(values: readonly number[], value: number): number {
    let first = 0,
        last = values.length;
    while (first < last) {
        const middle = first + Math.floor((last - first) / 2);
        if (values[middle] < value) first = middle + 1;
        else last = middle;
    }
    return first;
}

/** Sparse detail projection: only expanded parents are stored, never a flattened data list. */
export class DetailRowGeometry implements RowGeometry {
    readonly dataCount: number;
    readonly slotCount: number;
    readonly totalHeight: number;
    readonly minHeight: number;
    readonly revision: number;
    private readonly base: RowGeometry;
    private readonly parents: readonly number[];
    private readonly details: readonly number[];
    private readonly detailHeights: readonly number[];
    private readonly prefix: readonly number[];

    constructor(
        base: RowGeometry,
        expanded: readonly number[],
        detailHeight: number | readonly number[],
        revision = base.revision,
    ) {
        if (base.slotCount !== base.dataCount)
            throw new Error('Detail projection requires unexpanded body geometry');
        const heights =
            typeof detailHeight === 'number' ? expanded.map(() => detailHeight) : [...detailHeight];
        if (
            heights.length !== expanded.length ||
            heights.some((height) => !Number.isFinite(height) || height < 8)
        )
            throw new Error('Invalid detail heights');
        if (
            typeof detailHeight === 'number' &&
            (!Number.isFinite(detailHeight) || detailHeight < 8)
        )
            throw new Error('Invalid detail height');
        if (!Number.isSafeInteger(revision) || revision < 0)
            throw new Error('Invalid detail geometry revision');
        let previous = -1;
        for (const parent of expanded) {
            if (!Number.isSafeInteger(parent) || parent <= previous || parent >= base.dataCount)
                throw new Error('Expanded parents must be unique ordered data ranks');
            previous = parent;
        }
        const slotCount = base.slotCount + expanded.length;
        const prefix = [0];
        let minHeight = base.minHeight;
        for (const height of heights) {
            prefix.push(prefix[prefix.length - 1] + height);
            minHeight = Math.min(minHeight, height);
        }
        const totalHeight = base.totalHeight + prefix[prefix.length - 1];
        if (
            !Number.isSafeInteger(slotCount) ||
            !Number.isFinite(totalHeight) ||
            totalHeight > Number.MAX_SAFE_INTEGER
        )
            throw new Error('Detail extent exceeds safe precision');
        this.base = base;
        this.parents = Object.freeze([...expanded]);
        this.details = Object.freeze(expanded.map((parent, index) => parent + index + 1));
        this.detailHeights = Object.freeze(heights);
        this.prefix = Object.freeze(prefix);
        this.dataCount = base.dataCount;
        this.slotCount = slotCount;
        this.totalHeight = totalHeight;
        this.minHeight = minHeight;
        this.revision = revision;
        Object.freeze(this);
    }

    offsetOf(slot: number): number {
        const rank = this.dataRankOf(slot);
        const earlier = before(this.details, slot);
        const detail = this.details[earlier] === slot;
        return (
            this.base.offsetOf(rank) +
            this.prefix[earlier] +
            (detail ? this.base.heightOf(rank) : 0)
        );
    }

    heightOf(slot: number): number {
        const rank = this.dataRankOf(slot);
        const index = before(this.details, slot);
        return this.details[index] === slot ? this.detailHeights[index] : this.base.heightOf(rank);
    }

    dataRankOf(slot: number): number {
        if (!Number.isSafeInteger(slot) || slot < 0 || slot >= this.slotCount)
            throw new Error('Detail geometry slot is outside layout');
        const earlier = before(this.details, slot);
        return this.details[earlier] === slot ? this.parents[earlier] : slot - earlier;
    }

    slotOfDataRank(rank: number): number | undefined {
        const baseSlot = this.base.slotOfDataRank(rank);
        return baseSlot === undefined ? undefined : baseSlot + before(this.parents, rank);
    }

    detailSlotOfDataRank(rank: number): number | undefined {
        this.base.slotOfDataRank(rank);
        const index = before(this.parents, rank);
        return this.parents[index] === rank ? this.details[index] : undefined;
    }

    slotAt(offset: number): number | null {
        if (!Number.isFinite(offset) || offset < 0)
            throw new Error('Geometry offset must be finite and non-negative');
        if (offset >= this.totalHeight) return null;
        let first = 0,
            last = this.slotCount;
        while (first < last) {
            const middle = first + Math.floor((last - first) / 2);
            if (this.offsetOf(middle) <= offset) first = middle + 1;
            else last = middle;
        }
        return Math.max(0, first - 1);
    }
}
