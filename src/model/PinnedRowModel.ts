import type {
    PinnedRow,
    PinnedRowRegion,
    RegionRowAddress,
    RowHeightBounds,
} from '../types/layout';
import { RowHeightIndex } from './RowHeightIndex.ts';

export function snapshotPinnedRowAddress(value: unknown): Readonly<RegionRowAddress> {
    const fail = (): never => {
        throw new Error('Invalid pinned row address');
    };
    if (!value || typeof value !== 'object' || Array.isArray(value)) return fail();
    const prototype: unknown = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) return fail();
    const descriptors = Object.getOwnPropertyDescriptors(value);
    const keys = Reflect.ownKeys(descriptors);
    if (
        keys.length !== 3 ||
        keys.some(
            (key) =>
                typeof key !== 'string' ||
                !['kind', 'region', 'id'].includes(key) ||
                !('value' in descriptors[key]) ||
                !descriptors[key].enumerable,
        )
    )
        return fail();
    const kind: unknown = descriptors.kind?.value;
    const region: unknown = descriptors.region?.value;
    const id: unknown = descriptors.id?.value;
    if (
        kind !== 'pinned' ||
        (region !== 'top' && region !== 'bottom') ||
        typeof id !== 'string' ||
        !id
    )
        return fail();
    return Object.freeze({ kind, region, id });
}

export function pinnedRowAddressKey(value: Readonly<RegionRowAddress>): string {
    const row = snapshotPinnedRowAddress(value);
    return JSON.stringify([row.kind, row.region, row.id]);
}

interface RegionState<T extends object> {
    readonly rows: readonly Readonly<PinnedRow<T>>[];
    readonly geometry: RowHeightIndex;
    readonly dataVersion: number;
}

type HeightGetter<T extends object> = (
    row: Readonly<PinnedRow<T>>,
    region: PinnedRowRegion,
    index: number,
) => number | undefined;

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
    private rowHeight: number;

    constructor(rowHeight: number, bounds: Readonly<RowHeightBounds> = {}) {
        this.rowHeight = rowHeight;
        this.minHeight = bounds.minHeight ?? 8;
        this.maxHeight = bounds.maxHeight ?? 100_000;
        this.regions = { top: this.empty(), bottom: this.empty() };
    }

    /** The height of rows without their own; regions prepared later use it. */
    setRowHeight(height: number): void {
        this.assertActive();
        this.rowHeight = height;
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

    getDataVersion(region: PinnedRowRegion): number {
        return this.getRegion(region).dataVersion;
    }

    prepareSnapshot(
        top: readonly Readonly<PinnedRow<T>>[],
        bottom: readonly Readonly<PinnedRow<T>>[],
        getHeight?: HeightGetter<T>,
    ): PreparedPinnedRows<T> | null {
        const previous = this.assertActive();
        const revision = this.revision;
        const topRows = this.snapshotRows('top', top);
        const bottomRows = this.snapshotRows('bottom', bottom);
        const next = {
            top: this.prepareRegion('top', topRows, previous.top, getHeight),
            bottom: this.prepareRegion('bottom', bottomRows, previous.bottom, getHeight),
        };
        if (this.revision !== revision || !this.regions)
            throw new Error('Pinned row preparation was invalidated');
        return next.top === previous.top && next.bottom === previous.bottom
            ? null
            : this.prepare(next, revision);
    }

    prepareSet(
        region: PinnedRowRegion,
        input: readonly Readonly<PinnedRow<T>>[],
        getHeight?: HeightGetter<T>,
    ): PreparedPinnedRows<T> | null {
        const previous = this.getRegion(region);
        const revision = this.revision;
        const next = this.prepareRegion(
            region,
            this.snapshotRows(region, input),
            previous,
            getHeight,
        );
        if (this.revision !== revision || !this.regions)
            throw new Error('Pinned row preparation was invalidated');
        return next === previous
            ? null
            : this.prepare({ ...this.assertActive(), [region]: next }, revision);
    }

    private snapshotRows(
        region: PinnedRowRegion,
        input: readonly Readonly<PinnedRow<T>>[],
    ): readonly Readonly<PinnedRow<T>>[] {
        if (!Array.isArray(input) || input.length > 100)
            throw new Error('Pinned rows must be an array of at most 100 records per region');
        const ids = new Set<string>();
        const rows: Readonly<PinnedRow<T>>[] = [];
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
        }
        return Object.freeze(rows);
    }

    private prepareRegion(
        region: PinnedRowRegion,
        rows: readonly Readonly<PinnedRow<T>>[],
        previous: Readonly<RegionState<T>>,
        getHeight?: HeightGetter<T>,
    ): Readonly<RegionState<T>> {
        let geometry = new RowHeightIndex(
            rows.length,
            this.rowHeight,
            this.minHeight,
            this.maxHeight,
        );
        let dataChanged = rows.length !== previous.rows.length;
        let heightChanged = dataChanged;
        for (let index = 0; index < rows.length; index++) {
            if (
                !dataChanged &&
                (previous.rows[index].id !== rows[index].id ||
                    previous.rows[index].data !== rows[index].data)
            )
                dataChanged = true;
            const height = getHeight?.(rows[index], region, index) ?? this.rowHeight;
            geometry = geometry.withHeight(index, height);
            if (!heightChanged && previous.geometry.heightOf(index) !== height)
                heightChanged = true;
        }
        if (!dataChanged && !heightChanged) return previous;
        return Object.freeze({
            rows: dataChanged ? rows : previous.rows,
            geometry: heightChanged ? geometry : previous.geometry,
            dataVersion: previous.dataVersion + (dataChanged ? 1 : 0),
        });
    }

    prepareClear(): PreparedPinnedRows<T> | null {
        return this.prepareSnapshot([], []);
    }

    private prepare(
        regions: Record<PinnedRowRegion, Readonly<RegionState<T>>>,
        revision: number,
    ): PreparedPinnedRows<T> {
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
            dataVersion: 0,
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
    readonly recoveryAvailable?: boolean;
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
        (input.recoveryAvailable !== undefined && typeof input.recoveryAvailable !== 'boolean') ||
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
        recoveryVisible: input.availableLane > 0 && (input.recoveryAvailable ?? recoveryHeight > 0),
        pinBudgetExceeded: true,
    });
}
