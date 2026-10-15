import type {
    CellKey,
    CellRangeState,
    CellSelectionOptions,
    RowIndexInterval,
    RowSelectionOptions,
    SelectionState,
} from '../types.ts';

export interface SelectedRowEntry {
    readonly rowId: string;
    readonly sourceIndex: number;
}

export interface SelectionChange {
    readonly previousSelection: Readonly<SelectionState>;
    readonly selection: Readonly<SelectionState>;
    readonly previousVersion: number;
}

interface CompiledRange {
    readonly state: Readonly<CellRangeState>;
    readonly columns: ReadonlySet<string>;
    readonly rows: ReadonlySet<string> | null;
}

interface PreparedSelection {
    readonly entries: readonly Readonly<SelectedRowEntry>[];
    readonly membership: ReadonlyMap<string, number>;
    readonly baseRevision: number;
    readonly ranges: readonly CompiledRange[];
}

const EMPTY_RANGES: SelectionState['ranges'] = Object.freeze([]);

/** Logical membership is source-ordered, independent of the displayed page and pooled DOM. */
export class SelectionModel {
    private readonly mode: false | RowSelectionOptions['mode'];
    private readonly cellMode: false | CellSelectionOptions['mode'];
    private readonly maxRanges: number;
    private entries: readonly Readonly<SelectedRowEntry>[] = Object.freeze([]);
    private membership: ReadonlyMap<string, number> = new Map();
    private snapshot: Readonly<SelectionState>;
    private version = 0;
    private revision = 0;
    private ranges: readonly CompiledRange[] = Object.freeze([]);
    private candidates = new WeakMap<Readonly<SelectionChange>, PreparedSelection>();
    private destroyed = false;

    constructor(
        mode: false | RowSelectionOptions['mode'],
        identity: SelectionState['rowIdentity'],
        cells: false | Readonly<CellSelectionOptions> = false,
    ) {
        if (mode !== false && mode !== 'single' && mode !== 'multiple')
            throw new Error('Invalid row selection mode');
        this.mode = mode;
        if (
            cells !== false &&
            (cells === null ||
                typeof cells !== 'object' ||
                Array.isArray(cells) ||
                (cells.mode !== 'single' && cells.mode !== 'range') ||
                Object.keys(cells).some((key) => key !== 'mode' && key !== 'maxRanges'))
        )
            throw new Error('Invalid cell selection mode');
        this.cellMode = cells === false ? false : cells.mode;
        this.maxRanges = cells === false ? 64 : (cells.maxRanges ?? 64);
        if (!Number.isSafeInteger(this.maxRanges) || this.maxRanges < 1)
            throw new Error('Cell range limit must be a positive safe integer');
        this.snapshot = createSnapshot(normalizeSelectionIdentity(identity), this.entries);
    }

    getSnapshot(): Readonly<SelectionState> {
        return this.snapshot;
    }

    getVersion(): number {
        return this.version;
    }

    getRowEntries(): readonly Readonly<SelectedRowEntry>[] {
        return this.entries;
    }

    isRowSelected(rowId: string): boolean {
        return this.membership.has(rowId);
    }

    isCellSelected(
        rowId: string | null,
        sourceIndex: number,
        dataEpoch: string,
        colId: string,
        excludedRangeId?: string,
    ): boolean {
        for (const range of this.ranges) {
            if (range.state.rangeId === excludedRangeId) continue;
            if (!range.columns.has(colId)) continue;
            if (range.rows) {
                if (rowId !== null && range.rows.has(rowId)) return true;
            } else {
                const cohort = range.state.rows;
                if (
                    cohort.kind === 'sourceIntervals' &&
                    cohort.dataEpoch === dataEpoch &&
                    includesIndex(cohort.intervals, sourceIndex)
                )
                    return true;
            }
        }
        return false;
    }

    prepareRows(
        rows: readonly Readonly<SelectedRowEntry>[],
        identity: SelectionState['rowIdentity'] = this.snapshot.rowIdentity,
    ): Readonly<SelectionChange> | null {
        return this.prepareSelection(
            rows,
            sameIdentity(identity, this.snapshot.rowIdentity) ? this.snapshot.ranges : EMPTY_RANGES,
            identity,
        );
    }

    prepareRanges(ranges: SelectionState['ranges']): Readonly<SelectionChange> | null {
        return this.prepareSelection(this.entries, ranges);
    }

    prepareSelection(
        rows: readonly Readonly<SelectedRowEntry>[],
        ranges: SelectionState['ranges'],
        identity: SelectionState['rowIdentity'] = this.snapshot.rowIdentity,
    ): Readonly<SelectionChange> | null {
        this.assertActive();
        const descriptor = normalizeSelectionIdentity(identity);
        if (!Array.isArray(rows)) throw new Error('Selected rows must be an array');
        if (this.mode === false && rows.length !== 0) throw new Error('Row selection is disabled');
        if (this.mode === 'single' && rows.length > 1)
            throw new Error('Single row selection accepts at most one row');
        const nextMembership = new Map<string, number>();
        const membership = rows === this.entries ? this.membership : nextMembership;
        const sourceIndices = new Set<number>();
        const entries =
            rows === this.entries
                ? this.entries
                : rows
                      .map((row) => {
                          const entry = normalizeEntry(row);
                          if (membership.has(entry.rowId))
                              throw new Error('Duplicate selected row identity');
                          if (sourceIndices.has(entry.sourceIndex))
                              throw new Error('Duplicate selected source index');
                          nextMembership.set(entry.rowId, entry.sourceIndex);
                          sourceIndices.add(entry.sourceIndex);
                          return entry;
                      })
                      .sort((a, b) => a.sourceIndex - b.sourceIndex);
        if (!Array.isArray(ranges)) throw new Error('Cell ranges must be an array');
        if (this.cellMode === false && ranges.length !== 0)
            throw new Error('Cell selection is disabled');
        if (this.cellMode === 'single' && ranges.length > 1)
            throw new Error('Single cell selection accepts at most one range');
        if (ranges.length > this.maxRanges) throw new Error('Cell range limit exceeded');
        let compiled = this.ranges;
        let nextRanges = this.snapshot.ranges;
        if (ranges !== this.snapshot.ranges) {
            const ids = new Set<string>();
            const prepared = ranges.map((range) => {
                const result = normalizeRange(range, this.cellMode);
                if (ids.has(result.state.rangeId)) throw new Error('Duplicate range identity');
                ids.add(result.state.rangeId);
                return result;
            });
            if (!sameRanges(prepared, this.ranges)) {
                compiled = Object.freeze(prepared);
                nextRanges = Object.freeze(prepared.map((range) => range.state));
            }
        }
        if (descriptor.kind === 'generated') {
            for (const range of compiled) {
                const cohort = range.state.rows;
                if (cohort.kind === 'sourceIntervals' && cohort.dataEpoch !== descriptor.dataEpoch)
                    throw new Error('Cell interval epoch does not match selection identity');
            }
        }
        const sameRows =
            entries.length === this.snapshot.rowIds.length &&
            entries.every((entry, index) => entry.rowId === this.snapshot.rowIds[index]);
        const sameSnapshot =
            sameIdentity(descriptor, this.snapshot.rowIdentity) &&
            sameRows &&
            nextRanges === this.snapshot.ranges;
        if (
            sameSnapshot &&
            entries.length === this.entries.length &&
            entries.every((entry, index) => {
                const previous = this.entries[index];
                return entry.rowId === previous.rowId && entry.sourceIndex === previous.sourceIndex;
            })
        )
            return null;
        const frozen = Object.freeze(entries);
        const change = Object.freeze({
            previousSelection: this.snapshot,
            selection: sameSnapshot
                ? this.snapshot
                : createSnapshot(
                      descriptor,
                      frozen,
                      nextRanges,
                      sameRows ? this.snapshot.rowIds : undefined,
                  ),
            previousVersion: this.version,
        });
        this.candidates.set(change, {
            entries: frozen,
            membership,
            ranges: compiled,
            baseRevision: this.revision,
        });
        return change;
    }

    prepareRow(
        row: Readonly<SelectedRowEntry>,
        selected: boolean,
        replace = false,
    ): Readonly<SelectionChange> | null {
        this.assertActive();
        const entry = normalizeEntry(row);
        if (typeof selected !== 'boolean' || typeof replace !== 'boolean')
            throw new Error('Row selection flags must be boolean');
        const previousIndex = this.membership.get(entry.rowId);
        if (previousIndex !== undefined && previousIndex !== entry.sourceIndex)
            throw new Error(
                'Selected row identity cannot change its source index in a row gesture',
            );
        if (selected && (replace || this.mode === 'single')) return this.prepareRows([entry]);
        if (selected) {
            if (this.membership.get(entry.rowId) === entry.sourceIndex) return null;
            return this.prepareRows([
                ...this.entries.filter((previous) => previous.rowId !== entry.rowId),
                entry,
            ]);
        }
        if (!this.membership.has(entry.rowId)) return null;
        return this.prepareRows(this.entries.filter((previous) => previous.rowId !== entry.rowId));
    }

    commitPrepared(change: Readonly<SelectionChange>): void {
        this.assertActive();
        const prepared = this.candidates.get(change);
        if (!prepared) throw new Error('Invalid or foreign selection candidate');
        if (
            prepared.baseRevision !== this.revision ||
            change.previousVersion !== this.version ||
            change.previousSelection !== this.snapshot
        )
            throw new Error('Prepared selection candidate is stale');
        this.candidates.delete(change);
        this.entries = prepared.entries;
        this.membership = prepared.membership;
        this.ranges = prepared.ranges;
        this.snapshot = change.selection;
        // Source-position metadata can change without changing exported membership. It must
        // invalidate prepared candidates, but not emit a public selection change.
        this.revision++;
        if (change.selection !== change.previousSelection) this.version++;
    }

    destroy(): void {
        this.destroyed = true;
        this.entries = Object.freeze([]);
        this.membership = new Map();
        this.ranges = Object.freeze([]);
        this.snapshot = createSnapshot(this.snapshot.rowIdentity, this.entries);
        this.candidates = new WeakMap();
    }

    private assertActive(): void {
        if (this.destroyed) throw new Error('Cannot use a destroyed selection model');
    }
}

function normalizeEntry(value: Readonly<SelectedRowEntry>): Readonly<SelectedRowEntry> {
    if (
        value === null ||
        typeof value !== 'object' ||
        Array.isArray(value) ||
        Object.keys(value).some((key) => key !== 'rowId' && key !== 'sourceIndex') ||
        typeof value.rowId !== 'string' ||
        value.rowId.trim().length === 0 ||
        !Number.isSafeInteger(value.sourceIndex) ||
        value.sourceIndex < 0
    )
        throw new Error('Selected row requires a nonempty ID and non-negative safe source index');
    return Object.freeze({ rowId: value.rowId, sourceIndex: value.sourceIndex });
}

function normalizeRange(
    value: Readonly<CellRangeState>,
    mode: false | CellSelectionOptions['mode'],
): CompiledRange {
    assertObject(value, ['rangeId', 'rows', 'colIds', 'anchor', 'focus']);
    assertId(value.rangeId);
    const columns = normalizeIds(value.colIds);
    const rows = value.rows;
    assertObject(rows, ['kind', 'rowIds', 'dataEpoch', 'intervals']);
    let cohort: CellRangeState['rows'];
    let membership: ReadonlySet<string> | null;
    if (rows.kind === 'ids') {
        assertObject(rows, ['kind', 'rowIds']);
        membership = normalizeIds(rows.rowIds);
        cohort = Object.freeze({ kind: 'ids', rowIds: Object.freeze([...membership]) });
    } else if (rows.kind === 'sourceIntervals') {
        assertObject(rows, ['kind', 'dataEpoch', 'intervals']);
        assertId(rows.dataEpoch);
        if (!Array.isArray(rows.intervals) || rows.intervals.length === 0)
            throw new Error('Cell range requires nonempty source intervals');
        let previous = -1;
        const intervals = rows.intervals.map((interval: Readonly<RowIndexInterval>) => {
            assertObject(interval, ['first', 'last']);
            if (
                !Number.isSafeInteger(interval.first) ||
                !Number.isSafeInteger(interval.last) ||
                interval.first <= previous ||
                interval.last < interval.first
            )
                throw new Error('Cell intervals must be sorted nonoverlapping safe indices');
            previous = interval.last;
            return Object.freeze({ first: interval.first, last: interval.last });
        });
        membership = null;
        cohort = Object.freeze({
            kind: 'sourceIntervals',
            dataEpoch: rows.dataEpoch,
            intervals: Object.freeze(intervals),
        });
    } else throw new Error('Invalid cell row cohort');
    const anchor = normalizeCellKey(value.anchor, columns, membership, cohort);
    const focus = normalizeCellKey(value.focus, columns, membership, cohort);
    if (mode === 'single') {
        const oneRow =
            cohort.kind === 'ids'
                ? cohort.rowIds.length === 1
                : cohort.intervals.length === 1 &&
                  cohort.intervals[0].first === cohort.intervals[0].last;
        if (!oneRow || columns.size !== 1)
            throw new Error('Single cell selection requires one row and one column');
    }
    return {
        state: Object.freeze({
            rangeId: value.rangeId,
            rows: cohort,
            colIds: Object.freeze([...columns]),
            anchor,
            focus,
        }),
        rows: membership,
        columns,
    };
}

function normalizeCellKey(
    key: Readonly<CellKey>,
    columns: ReadonlySet<string>,
    rows: ReadonlySet<string> | null,
    cohort: CellRangeState['rows'],
): Readonly<CellKey> {
    assertObject(key, ['kind', 'rowId', 'sourceIndex', 'dataEpoch', 'colId']);
    assertId(key.colId);
    if (!columns.has(key.colId)) throw new Error('Cell key is outside its column cohort');
    if (key.kind === 'id') {
        assertObject(key, ['kind', 'rowId', 'colId']);
        assertId(key.rowId);
        if (!rows?.has(key.rowId)) throw new Error('Cell key is outside its row identity cohort');
        return Object.freeze({ kind: 'id', rowId: key.rowId, colId: key.colId });
    }
    if (key.kind === 'sourceIndex') {
        assertObject(key, ['kind', 'sourceIndex', 'dataEpoch', 'colId']);
        if (
            cohort.kind !== 'sourceIntervals' ||
            key.dataEpoch !== cohort.dataEpoch ||
            !includesIndex(cohort.intervals, key.sourceIndex)
        )
            throw new Error('Cell key is outside its source interval cohort or epoch');
        return Object.freeze({
            kind: 'sourceIndex',
            sourceIndex: key.sourceIndex,
            dataEpoch: key.dataEpoch,
            colId: key.colId,
        });
    }
    throw new Error('Invalid cell key');
}

function assertObject(value: unknown, keys: readonly string[]): asserts value is object {
    if (
        value === null ||
        typeof value !== 'object' ||
        Array.isArray(value) ||
        Object.keys(value).some((key) => !keys.includes(key))
    )
        throw new Error('Invalid cell selection object');
}

function assertId(value: unknown): asserts value is string {
    if (typeof value !== 'string' || value.trim().length === 0)
        throw new Error('Cell selection identity must be a nonempty string');
}

function normalizeIds(values: readonly string[]): ReadonlySet<string> {
    if (!Array.isArray(values) || values.length === 0)
        throw new Error('Cell cohort must be a nonempty array');
    const result = new Set<string>();
    for (const value of values) {
        assertId(value);
        if (result.has(value)) throw new Error('Duplicate cell cohort identity');
        result.add(value);
    }
    return result;
}

function includesIndex(intervals: readonly Readonly<RowIndexInterval>[], index: number): boolean {
    if (!Number.isSafeInteger(index) || index < 0) return false;
    let first = 0;
    let last = intervals.length - 1;
    while (first <= last) {
        const middle = Math.floor((first + last) / 2);
        const interval = intervals[middle];
        if (index < interval.first) last = middle - 1;
        else if (index > interval.last) first = middle + 1;
        else return true;
    }
    return false;
}

function sameRanges(a: readonly CompiledRange[], b: readonly CompiledRange[]): boolean {
    return (
        a.length === b.length &&
        a.every((range, index) => {
            const left = range.state;
            const right = b[index].state;
            if (
                left.rangeId !== right.rangeId ||
                !sameList(left.colIds, right.colIds) ||
                !sameCellKey(left.anchor, right.anchor) ||
                !sameCellKey(left.focus, right.focus)
            )
                return false;
            if (left.rows.kind === 'ids')
                return right.rows.kind === 'ids' && sameList(left.rows.rowIds, right.rows.rowIds);
            const other = right.rows;
            return (
                other.kind === 'sourceIntervals' &&
                left.rows.dataEpoch === other.dataEpoch &&
                left.rows.intervals.length === other.intervals.length &&
                left.rows.intervals.every(
                    (interval, i) =>
                        interval.first === other.intervals[i].first &&
                        interval.last === other.intervals[i].last,
                )
            );
        })
    );
}

function sameList(a: readonly string[], b: readonly string[]): boolean {
    return a.length === b.length && a.every((value, index) => value === b[index]);
}

function sameCellKey(a: Readonly<CellKey>, b: Readonly<CellKey>): boolean {
    return (
        a.colId === b.colId &&
        (a.kind === 'id'
            ? b.kind === 'id' && a.rowId === b.rowId
            : b.kind === 'sourceIndex' &&
              a.sourceIndex === b.sourceIndex &&
              a.dataEpoch === b.dataEpoch)
    );
}

export function normalizeSelectionIdentity(
    value: SelectionState['rowIdentity'],
): SelectionState['rowIdentity'] {
    if (value === null || typeof value !== 'object' || Array.isArray(value))
        throw new Error('Invalid selection identity descriptor');
    if (value.kind === 'stable' && Object.keys(value).every((key) => key === 'kind'))
        return Object.freeze({ kind: 'stable' });
    if (
        value.kind === 'generated' &&
        (value.strategy === 'uuid' || value.strategy === 'index') &&
        typeof value.dataEpoch === 'string' &&
        value.dataEpoch.length > 0 &&
        Object.keys(value).every(
            (key) => key === 'kind' || key === 'strategy' || key === 'dataEpoch',
        )
    )
        return Object.freeze({
            kind: 'generated',
            strategy: value.strategy,
            dataEpoch: value.dataEpoch,
        });
    throw new Error('Invalid selection identity descriptor');
}

function sameIdentity(a: SelectionState['rowIdentity'], b: SelectionState['rowIdentity']): boolean {
    return a.kind === 'stable'
        ? b.kind === 'stable'
        : b.kind === 'generated' && a.strategy === b.strategy && a.dataEpoch === b.dataEpoch;
}

function createSnapshot(
    rowIdentity: SelectionState['rowIdentity'],
    entries: readonly Readonly<SelectedRowEntry>[],
    ranges: SelectionState['ranges'] = EMPTY_RANGES,
    rowIds?: readonly string[],
): Readonly<SelectionState> {
    return Object.freeze({
        version: 1,
        rowIdentity,
        rowIds: rowIds ?? Object.freeze(entries.map((row) => row.rowId)),
        ranges,
    });
}
