import { RowHeightIndex } from './RowHeightIndex.ts';

interface HeightDemand {
    readonly owner: object;
    readonly cohort: number;
    readonly revision: number;
    readonly count: number;
    readonly first: number;
    readonly last: number;
    readonly read: (rank: number) => number | undefined;
    readonly assertCurrent: () => void;
    readonly reset?: ReadonlySet<number> | true;
    readonly additional?: Iterable<number>;
}

/** Epoch-local sparse source pixels. Only the admitted demand batch may read rows.
 * Entries retain scalar heights, never payloads. A failed/stale batch publishes nothing.
 */
export class SourceRowHeights {
    private readonly estimate: number;
    private readonly min: number;
    private readonly max: number;
    private readonly capacity: number;
    private owner: object | null = null;
    private cohort = -1;
    private revision = -1;
    private version = 0;
    private entries = new Map<number, number>();
    private accepted: RowHeightIndex | null = null;
    private destroyed = false;
    private first = 0;
    private last = -1;

    constructor(estimate: number, min: number, max: number, capacity = 2048) {
        if (!Number.isSafeInteger(capacity) || capacity < 1)
            throw new Error('Invalid source height capacity');
        new RowHeightIndex(0, estimate, min, max);
        this.estimate = estimate;
        this.min = min;
        this.max = max;
        this.capacity = capacity;
    }

    get geometry(): RowHeightIndex | null {
        return this.accepted;
    }
    get size(): number {
        return this.entries.size;
    }

    knownRanks(): IterableIterator<number> {
        return this.entries.keys();
    }

    hasContext(owner: object, cohort: number, revision: number): boolean {
        return this.owner === owner && this.cohort === cohort && this.revision === revision;
    }

    retire(): void {
        this.version++;
        this.owner = null;
        this.cohort = -1;
        this.revision = -1;
        this.accepted = null;
        this.entries.clear();
        this.first = 0;
        this.last = -1;
    }

    covers(
        owner: object,
        cohort: number,
        revision: number,
        count: number,
        first: number,
        last: number,
    ): boolean {
        return (
            this.owner === owner &&
            this.cohort === cohort &&
            this.revision === revision &&
            this.accepted?.slotCount === count &&
            (last < first || (first >= this.first && last <= this.last))
        );
    }

    prepare(demand: HeightDemand): {
        readonly geometry: RowHeightIndex;
        readonly commit: () => void;
    } {
        if (this.destroyed) throw new Error('Cannot prepare destroyed source heights');
        const { count, first, last } = demand;
        if (
            !Number.isSafeInteger(count) ||
            count < 0 ||
            !Number.isSafeInteger(first) ||
            first < 0 ||
            first > count ||
            !Number.isSafeInteger(last) ||
            last < -1 ||
            last >= count ||
            last - first + 1 > this.capacity
        )
            throw new Error('Invalid source height demand/capacity');
        demand.assertCurrent();
        const version = this.version;
        const reusable =
            this.owner === demand.owner &&
            this.cohort === demand.cohort &&
            this.revision === demand.revision &&
            this.accepted !== null;
        let geometry = reusable
            ? this.accepted!.withCount(count)
            : new RowHeightIndex(count, this.estimate, this.min, this.max);
        const entries = reusable ? new Map(this.entries) : new Map<number, number>();
        for (const rank of entries.keys()) if (rank >= count) entries.delete(rank);
        const ranks = function* (): IterableIterator<number> {
            if (demand.additional)
                for (const rank of demand.additional) if (rank < first || rank > last) yield rank;
            for (let rank = first; rank <= last; rank++) yield rank;
        };
        for (const rank of ranks()) {
            if (demand.reset === true && rank >= count) continue;
            if (!Number.isSafeInteger(rank) || rank < 0 || rank >= count)
                throw new Error('Invalid source height reset address');
            if (
                !entries.has(rank) ||
                demand.reset === true ||
                (demand.reset && demand.reset.has(rank))
            ) {
                const height = demand.read(rank);
                if (height === undefined) {
                    entries.delete(rank);
                    geometry = geometry.withHeight(rank, this.estimate);
                    continue;
                }
                geometry = geometry.withHeight(rank, height);
                entries.delete(rank);
                entries.set(rank, height);
            } else {
                const height = entries.get(rank)!;
                entries.delete(rank);
                entries.set(rank, height);
            }
        }
        while (entries.size > this.capacity) {
            const oldest = entries.keys().next().value!;
            entries.delete(oldest);
            geometry = geometry.withHeight(oldest, this.estimate);
        }
        demand.assertCurrent();
        let consumed = false;
        return {
            geometry,
            commit: (): void => {
                if (consumed || this.destroyed || version !== this.version)
                    throw new Error('Stale source height candidate');
                demand.assertCurrent();
                consumed = true;
                this.version++;
                this.owner = demand.owner;
                this.cohort = demand.cohort;
                this.revision = demand.revision;
                this.entries = entries;
                this.accepted = geometry;
                this.first = first;
                this.last = last;
            },
        };
    }

    destroy(): void {
        this.destroyed = true;
        this.owner = null;
        this.entries.clear();
        this.accepted = null;
    }
}
