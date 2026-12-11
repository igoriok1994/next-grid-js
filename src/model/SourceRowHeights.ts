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
    readonly fresh?: boolean;
}

export interface SourceHeightContext {
    readonly cohort: number;
    readonly revision: number;
}

/** Epoch-local sparse source pixels. Only the admitted demand batch may read rows.
 * Entries retain scalar heights, never payloads. A failed/stale batch publishes nothing.
 */
export class SourceRowHeights {
    private readonly getEstimate: () => number;
    /** The estimate the accepted geometry was built with. */
    private acceptedEstimate = 0;
    private readonly min: number;
    private readonly max: number;
    private readonly capacity: number;
    private owner: object | null = null;
    private cohort = -1;
    private revision = -1;
    private version = 0;
    private entries = new Map<number, number>();
    private reserves = new Map<number, number>();
    private accepted: RowHeightIndex | null = null;
    private destroyed = false;
    private first = 0;
    private last = -1;

    /** `estimate` may be a getter: unknown rows take the body row height in use. */
    constructor(estimate: number | (() => number), min: number, max: number, capacity = 2048) {
        if (!Number.isSafeInteger(capacity) || capacity < 1)
            throw new Error('Invalid source height capacity');
        const getEstimate = typeof estimate === 'number' ? (): number => estimate : estimate;
        new RowHeightIndex(0, getEstimate(), min, max);
        this.getEstimate = getEstimate;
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
    get reserveSize(): number {
        return this.reserves.size;
    }

    hasRank(rank: number): boolean {
        return this.entries.has(rank) || this.reserves.has(rank);
    }
    *knownRanks(): IterableIterator<number> {
        yield* this.entries.keys();
        for (const rank of this.reserves.keys()) if (!this.entries.has(rank)) yield rank;
    }

    hasContext(owner: object, cohort: number, revision: number): boolean {
        return this.owner === owner && this.cohort === cohort && this.revision === revision;
    }

    hasCohort(owner: object, cohort: number): boolean {
        return this.owner === owner && this.cohort === cohort;
    }

    retire(): void {
        this.version++;
        this.owner = null;
        this.cohort = -1;
        this.revision = -1;
        this.accepted = null;
        this.entries.clear();
        this.reserves.clear();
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
        readonly hasRank: (rank: number) => boolean;
        readonly assertCanCommit: () => void;
        readonly commit: (context?: Readonly<SourceHeightContext>) => void;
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
        const estimate = this.getEstimate();
        // A changed estimate rebuilds the geometry: rows not read again take the new estimate.
        const reusable =
            !demand.fresh &&
            this.acceptedEstimate === estimate &&
            this.owner === demand.owner &&
            this.cohort === demand.cohort &&
            this.revision === demand.revision &&
            this.accepted !== null;
        let geometry = reusable
            ? this.accepted!.withCount(count)
            : new RowHeightIndex(count, estimate, this.min, this.max);
        const entries = reusable ? new Map(this.entries) : new Map<number, number>();
        const reserves = reusable ? new Map(this.reserves) : new Map<number, number>();
        for (const rank of entries.keys()) if (rank >= count) entries.delete(rank);
        for (const rank of reserves.keys()) if (rank >= count) reserves.delete(rank);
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
                const reset = demand.reset === true || (demand.reset && demand.reset.has(rank));
                if (reset) reserves.delete(rank);
                const height = reserves.get(rank) ?? demand.read(rank);
                if (height === undefined) {
                    entries.delete(rank);
                    geometry = geometry.withHeight(rank, estimate);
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
            if (!reserves.has(oldest)) geometry = geometry.withHeight(oldest, estimate);
        }
        demand.assertCurrent();
        let consumed = false;
        const assertCanCommit = (): void => {
            if (consumed || this.destroyed || version !== this.version)
                throw new Error('Stale source height candidate');
            demand.assertCurrent();
        };
        return {
            geometry,
            hasRank: (rank): boolean => entries.has(rank) || reserves.has(rank),
            assertCanCommit,
            commit: (context): void => {
                if (
                    context &&
                    (!demand.fresh ||
                        !Number.isSafeInteger(context.cohort) ||
                        context.cohort < 0 ||
                        !Number.isSafeInteger(context.revision) ||
                        context.revision < 0)
                )
                    throw new Error('Invalid source height publication context');
                assertCanCommit();
                consumed = true;
                this.version++;
                this.owner = demand.owner;
                this.cohort = context?.cohort ?? demand.cohort;
                this.revision = context?.revision ?? demand.revision;
                this.entries = entries;
                this.reserves = reserves;
                this.accepted = geometry;
                this.acceptedEstimate = estimate;
                this.first = first;
                this.last = last;
            },
        };
    }

    /** Scalar reserve in this same index; ordinary demand cannot reset a quota-frozen measurement. */
    prepareCorrections(
        values: ReadonlyMap<number, number>,
        capacity = 2048,
        releaseReserves = false,
    ): {
        readonly geometry: RowHeightIndex;
        readonly hasRank: (rank: number) => boolean;
        readonly assertCanCommit: () => void;
        readonly commit: () => void;
    } {
        if (
            this.destroyed ||
            !this.accepted ||
            !Number.isSafeInteger(capacity) ||
            capacity < 1 ||
            capacity > 4096
        )
            throw new Error('Invalid source measurement owner/capacity');
        const version = this.version;
        const reserves = releaseReserves ? new Map<number, number>() : new Map(this.reserves);
        const entries = new Map(this.entries);
        let geometry = this.accepted;
        for (const [rank, height] of values) {
            if (!entries.has(rank) && !this.reserves.has(rank))
                throw new Error('Unknown measured source row');
            geometry = geometry.withHeight(rank, height);
            if (!releaseReserves) reserves.set(rank, height);
            if (entries.has(rank)) entries.set(rank, height);
        }
        if (reserves.size > capacity)
            throw new Error('Source measurement reserve capacity exceeded');
        let consumed = false;
        const assertCanCommit = (): void => {
            if (consumed || this.destroyed || this.version !== version)
                throw new Error('Stale source height correction');
        };
        return {
            geometry,
            hasRank: (rank): boolean => entries.has(rank) || reserves.has(rank),
            assertCanCommit,
            commit: (): void => {
                assertCanCommit();
                consumed = true;
                this.version++;
                this.entries = entries;
                this.reserves = reserves;
                this.accepted = geometry;
            },
        };
    }

    getReservedRanks(): IterableIterator<number> {
        return this.reserves.keys();
    }

    destroy(): void {
        this.destroyed = true;
        this.owner = null;
        this.entries.clear();
        this.reserves.clear();
        this.accepted = null;
    }
}
