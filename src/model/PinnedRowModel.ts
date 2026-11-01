import type { PinnedRow, PinnedRowRegion, RowHeightBounds } from '../types/layout';
import { RowHeightIndex } from './RowHeightIndex.ts';

interface RegionState<T extends object> {
    readonly rows: readonly Readonly<PinnedRow<T>>[];
    readonly geometry: RowHeightIndex;
}

export interface PreparedPinnedRows<T extends object> {
    readonly top: Readonly<RegionState<T>>;
    readonly bottom: Readonly<RegionState<T>>;
    assertCanCommit(): void;
    commit(): void;
}

/** Supplied rows are separate from source data, order mappings, selection and history. */
export class PinnedRowModel<T extends object> {
    private regions: Record<PinnedRowRegion, Readonly<RegionState<T>>> | null;
    private revision = 0;
    private readonly minHeight: number;
    private readonly maxHeight: number;
    private readonly rowHeight: number;

    constructor(rowHeight: number, bounds: Readonly<RowHeightBounds> = {}) {
        this.rowHeight = rowHeight;
        this.minHeight = bounds.minHeight ?? 8;
        this.maxHeight = bounds.maxHeight ?? 100_000;
        this.regions = { top: this.empty(), bottom: this.empty() };
    }

    getRows(region: PinnedRowRegion): readonly Readonly<PinnedRow<T>>[] {
        return this.getRegion(region).rows;
    }

    getGeometry(region: PinnedRowRegion): RowHeightIndex {
        return this.getRegion(region).geometry;
    }

    getHeight(region: PinnedRowRegion): number {
        return this.getGeometry(region).totalHeight;
    }

    getRevision(): number {
        this.assertActive();
        return this.revision;
    }

    prepareSet(
        region: PinnedRowRegion,
        input: readonly Readonly<PinnedRow<T>>[],
        getHeight?: (
            row: Readonly<PinnedRow<T>>,
            region: PinnedRowRegion,
            index: number,
        ) => number | undefined,
    ): PreparedPinnedRows<T> | null {
        const previous = this.getRegion(region);
        if (!Array.isArray(input) || input.length > 100)
            throw new Error('Pinned rows must be an array of at most 100 records per region');
        const ids = new Set<string>();
        const rows: Readonly<PinnedRow<T>>[] = [];
        let geometry = new RowHeightIndex(
            input.length,
            this.rowHeight,
            this.minHeight,
            this.maxHeight,
        );
        let changed = input.length !== previous.rows.length;
        for (let index = 0; index < input.length; index++) {
            const value = input[index];
            if (
                !value ||
                typeof value !== 'object' ||
                Array.isArray(value) ||
                Object.keys(value).some((key) => key !== 'id' && key !== 'data')
            )
                throw new Error('Pinned rows require id and data records');
            const { id, data } = value;
            if (typeof id !== 'string' || id.length === 0)
                throw new Error('Pinned row id must be nonempty');
            if (ids.has(id)) throw new Error(`Duplicate pinned row id in ${region}: ${id}`);
            if (!data || typeof data !== 'object' || Array.isArray(data))
                throw new Error('Pinned row data must be an object');
            ids.add(id);
            const row = Object.freeze({ id, data });
            rows.push(row);
            const height = getHeight?.(row, region, index) ?? this.rowHeight;
            geometry = geometry.withHeight(index, height);
            if (
                !changed &&
                (previous.rows[index].id !== id ||
                    previous.rows[index].data !== data ||
                    previous.geometry.heightOf(index) !== height)
            )
                changed = true;
        }
        if (!changed) return null;
        const next = Object.freeze({ rows: Object.freeze(rows), geometry });
        return this.prepare({ ...this.assertActive(), [region]: next });
    }

    prepareClear(): PreparedPinnedRows<T> | null {
        const current = this.assertActive();
        if (!current.top.rows.length && !current.bottom.rows.length) return null;
        return this.prepare({ top: this.empty(), bottom: this.empty() });
    }

    private prepare(
        regions: Record<PinnedRowRegion, Readonly<RegionState<T>>>,
    ): PreparedPinnedRows<T> {
        const revision = this.revision;
        let committed = false;
        const assertCanCommit = (): void => {
            if (!this.regions) throw new Error('Retired pinned row candidate');
            if (!committed && this.revision !== revision)
                throw new Error('Stale pinned row candidate');
        };
        return Object.freeze({
            ...regions,
            assertCanCommit,
            commit: (): void => {
                assertCanCommit();
                if (committed) return;
                this.regions = regions;
                this.revision++;
                committed = true;
            },
        });
    }

    private empty(): Readonly<RegionState<T>> {
        return Object.freeze({
            rows: Object.freeze([]),
            geometry: new RowHeightIndex(0, this.rowHeight, this.minHeight, this.maxHeight),
        });
    }

    private getRegion(region: PinnedRowRegion): Readonly<RegionState<T>> {
        const regions = this.assertActive();
        if (region !== 'top' && region !== 'bottom')
            throw new Error('Pinned region must be top or bottom');
        return regions[region];
    }

    private assertActive(): Record<PinnedRowRegion, Readonly<RegionState<T>>> {
        if (!this.regions) throw new Error('Cannot use destroyed pinned rows');
        return this.regions;
    }

    destroy(): void {
        this.regions = null;
        this.revision++;
    }
}

interface PinnedBudgetInput {
    readonly availableLane: number;
    readonly topHeight: number;
    readonly bottomHeight: number;
    readonly minBodyHeight: number;
    readonly recoveryHeight: number;
    readonly measurable: boolean;
    readonly intent: 'command' | 'external';
    readonly previousTotal?: number;
}

export interface PinnedRowBudget {
    readonly topClip: number;
    readonly bottomClip: number;
    readonly bodyHeight: number;
    readonly recoveryHeight: number;
    readonly recoveryVisible: boolean;
    readonly pinBudgetExceeded: boolean;
}

/** availableLane excludes the future header/footer/horizontal scrollbar, not recovery. */
export function resolvePinnedRowBudget(
    input: Readonly<PinnedBudgetInput>,
): Readonly<PinnedRowBudget> {
    for (const value of [
        input.availableLane,
        input.topHeight,
        input.bottomHeight,
        input.recoveryHeight,
        input.previousTotal ?? 0,
    ])
        if (!Number.isFinite(value) || value < 0)
            throw new Error('Pinned row budget must be finite and nonnegative');
    if (!Number.isFinite(input.minBodyHeight) || input.minBodyHeight <= 0)
        throw new Error('minBodyHeight must be positive and finite');
    if (
        typeof input.measurable !== 'boolean' ||
        (input.intent !== 'command' && input.intent !== 'external')
    )
        throw new Error('Pinned row budget requires measurement and intent');
    const total = input.topHeight + input.bottomHeight;
    if (!Number.isFinite(total) || total > Number.MAX_SAFE_INTEGER)
        throw new Error('Pinned row extent exceeds its numeric budget');
    if (!input.measurable)
        return Object.freeze({
            topClip: 0,
            bottomClip: 0,
            bodyHeight: 0,
            recoveryHeight: 0,
            recoveryVisible: false,
            pinBudgetExceeded: false,
        });
    const budget = input.availableLane - Math.min(input.minBodyHeight, input.availableLane);
    if (total <= budget)
        return Object.freeze({
            topClip: input.topHeight,
            bottomClip: input.bottomHeight,
            bodyHeight: input.availableLane - total,
            recoveryHeight: 0,
            recoveryVisible: false,
            pinBudgetExceeded: false,
        });
    if (
        input.intent === 'command' &&
        (input.previousTotal === undefined || total >= input.previousTotal)
    )
        throw new Error('Pinned rows exceed the available vertical budget');
    const recoveryHeight = Math.min(input.availableLane, input.recoveryHeight);
    const lane = input.availableLane - recoveryHeight;
    const bodyHeight = Math.min(input.minBodyHeight, lane);
    const clips = lane - bodyHeight;
    const topClip = total === 0 ? 0 : clips * (input.topHeight / total);
    return Object.freeze({
        topClip,
        bottomClip: clips - topClip,
        bodyHeight,
        recoveryHeight,
        recoveryVisible: recoveryHeight > 0,
        pinBudgetExceeded: true,
    });
}
