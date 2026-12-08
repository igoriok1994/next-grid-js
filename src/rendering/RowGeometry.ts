/** Logical layout geometry. Implementations own no DOM, source rows or scheduler. */
export interface RowGeometry {
    readonly revision: number;
    readonly slotCount: number;
    readonly dataCount: number;
    readonly minHeight: number;
    readonly totalHeight: number;
    offsetOf(slot: number): number;
    heightOf(slot: number): number;
    slotAt(offset: number): number | null;
    dataRankOf(slot: number): number;
    slotOfDataRank(rank: number): number | undefined;
    /** The detail slot of a master row; only a geometry with detail rows has it. */
    detailSlotOfDataRank?(rank: number): number | undefined;
}

/** Reads the current geometry, never declaration-time or measured merged content. */
export function spanRowBounds(
    span: Readonly<{ displayIndex: number; lastDisplayIndex: number }>,
    geometry: RowGeometry,
): Readonly<{ start: number; size: number }> {
    const first = geometry.slotOfDataRank(span.displayIndex);
    const last = geometry.slotOfDataRank(span.lastDisplayIndex);
    if (first === undefined || last === undefined || last < first)
        throw new Error('Span members are outside the current row geometry');
    const start = geometry.offsetOf(first);
    const size = geometry.offsetOf(last) + geometry.heightOf(last) - start;
    if (
        !Number.isFinite(start) ||
        !Number.isFinite(size) ||
        size <= 0 ||
        start < 0 ||
        start + size > Number.MAX_SAFE_INTEGER
    )
        throw new Error('Span geometry exceeds safe finite pixel bounds');
    return { start, size };
}

/** The disabled-feature path stays arithmetic, even for million-row sources. */
export class UniformRowGeometry implements RowGeometry {
    readonly revision: number;
    readonly slotCount: number;
    readonly dataCount: number;
    readonly minHeight: number;
    readonly totalHeight: number;

    constructor(slotCount: number, height: number, revision = 0) {
        if (!Number.isSafeInteger(slotCount) || slotCount < 0)
            throw new Error('rowCount must be a non-negative safe integer');
        if (!Number.isFinite(height) || height <= 0)
            throw new Error('rowHeight must be a positive number');
        if (!Number.isSafeInteger(revision) || revision < 0)
            throw new Error('Geometry revision must be a non-negative safe integer');
        const totalHeight = slotCount * height;
        if (!Number.isFinite(totalHeight) || totalHeight > Number.MAX_SAFE_INTEGER)
            throw new Error('Logical grid height exceeds safe numeric precision');
        this.slotCount = slotCount;
        this.dataCount = slotCount;
        this.minHeight = height;
        this.totalHeight = totalHeight;
        this.revision = revision;
        Object.freeze(this);
    }

    offsetOf(slot: number): number {
        this.assertSlot(slot);
        return slot * this.minHeight;
    }

    heightOf(slot: number): number {
        this.assertSlot(slot);
        return this.minHeight;
    }

    slotAt(offset: number): number | null {
        if (!Number.isFinite(offset) || offset < 0)
            throw new Error('Geometry offset must be finite and non-negative');
        if (offset >= this.totalHeight) return null;
        let slot = Math.min(this.slotCount - 1, Math.floor(offset / this.minHeight));
        // Division can round across a fractional boundary; compare actual offsets.
        if (slot > 0 && slot * this.minHeight > offset) slot--;
        else if (slot + 1 < this.slotCount && (slot + 1) * this.minHeight <= offset) slot++;
        return slot;
    }

    dataRankOf(slot: number): number {
        this.assertSlot(slot);
        return slot;
    }

    slotOfDataRank(rank: number): number | undefined {
        if (!Number.isSafeInteger(rank) || rank < 0)
            throw new Error('Data rank must be a non-negative safe integer');
        return rank < this.slotCount ? rank : undefined;
    }

    private assertSlot(slot: number): void {
        if (!Number.isSafeInteger(slot) || slot < 0 || slot >= this.slotCount)
            throw new Error('Geometry slot is outside the layout');
    }
}
