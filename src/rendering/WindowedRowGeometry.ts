import type { RowGeometry } from './RowGeometry';

/** A data-rank page over ordinary hierarchy slots, never a copied per-page height array. */
export class WindowedRowGeometry implements RowGeometry {
    readonly revision: number;
    readonly slotCount: number;
    readonly dataCount: number;
    readonly minHeight: number;
    readonly totalHeight: number;
    private readonly origin: number;
    private readonly source: RowGeometry;
    private readonly start: number;

    constructor(source: RowGeometry, start: number, length: number) {
        if (
            source.slotCount !== source.dataCount ||
            !Number.isSafeInteger(start) ||
            start < 0 ||
            !Number.isSafeInteger(length) ||
            length < 0 ||
            start > source.dataCount ||
            length > source.dataCount - start
        )
            throw new Error('Invalid ordinary-row geometry window');
        source.slotOfDataRank(start);
        this.source = source;
        this.start = start;
        this.origin = start === source.dataCount ? source.totalHeight : source.offsetOf(start);
        const end = start + length;
        this.totalHeight =
            (end === source.dataCount ? source.totalHeight : source.offsetOf(end)) - this.origin;
        this.slotCount = this.dataCount = length;
        this.revision = source.revision;
        this.minHeight = source.minHeight;
        Object.freeze(this);
    }

    offsetOf(slot: number): number {
        this.assertSlot(slot);
        return this.source.offsetOf(this.start + slot) - this.origin;
    }
    heightOf(slot: number): number {
        this.assertSlot(slot);
        return this.source.heightOf(this.start + slot);
    }
    slotAt(offset: number): number | null {
        this.source.slotOfDataRank(this.start);
        if (!Number.isFinite(offset) || offset < 0)
            throw new Error('Geometry offset must be finite and non-negative');
        if (offset >= this.totalHeight) return null;
        const sourceSlot = this.source.slotAt(this.origin + offset);
        let slot = Math.max(
            0,
            Math.min(
                this.slotCount - 1,
                (sourceSlot ?? this.start + this.slotCount - 1) - this.start,
            ),
        );
        if (slot > 0 && this.offsetOf(slot) > offset) slot--;
        else if (slot + 1 < this.slotCount && this.offsetOf(slot + 1) <= offset) slot++;
        return slot;
    }
    dataRankOf(slot: number): number {
        this.assertSlot(slot);
        return slot;
    }
    slotOfDataRank(rank: number): number | undefined {
        this.source.slotOfDataRank(this.start);
        if (!Number.isSafeInteger(rank) || rank < 0) throw new Error('Invalid page data rank');
        return rank < this.dataCount ? rank : undefined;
    }
    private assertSlot(slot: number): void {
        this.source.slotOfDataRank(this.start);
        if (!Number.isSafeInteger(slot) || slot < 0 || slot >= this.slotCount)
            throw new Error('Geometry slot is outside the page');
    }
}
