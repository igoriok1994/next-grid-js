import type {
    CellKey,
    CellRangeState,
    CellSelectionOptions,
    RowIndexInterval,
    RowSelectionOptions,
    SelectionState,
    SelectionStateV1,
    SelectionStateV2,
    HierarchyNodeKey,
    SelectionStateV3,
    PivotResultRowAddress,
} from '../types.ts';
import {
    validateHierarchyNodeKey,
    hierarchyNodeKeysEqual,
    type HierarchyKeyContext,
} from '../data/hierarchy/HierarchyKey.ts';
import { normalizeResultSelectionState } from '../grid/GridStateV5.ts';

export interface SelectionHierarchyContext {
    readonly schemaKey: string;
    readonly keyContext: Readonly<HierarchyKeyContext>;
    readonly hasNode: (key: Readonly<HierarchyNodeKey>) => boolean;
    readonly getDisplayIndex: (key: Readonly<HierarchyNodeKey>) => number | undefined;
}

export class CellEligibilityError extends Error {
    constructor() {
        super('Full-width rows have no addressable cells');
        this.name = 'CellEligibilityError';
    }
}

export interface SelectedRowEntry {
    readonly rowId: string;
    readonly sourceIndex: number;
}

export interface SelectionChange {
    readonly previousSelection: Readonly<SelectionState>;
    readonly selection: Readonly<SelectionState>;
    readonly previousVersion: number;
}
export interface ResultSelectionChange {
    readonly previousSelection: Readonly<SelectionState | SelectionStateV3>;
    readonly selection: Readonly<SelectionState | SelectionStateV3>;
    readonly previousVersion: number;
}

interface CompiledRange {
    readonly state: Readonly<CellRangeState>;
    readonly columns: ReadonlySet<string>;
    readonly rows: ReadonlySet<string> | null;
    readonly displayRows: Readonly<RowIndexInterval> | null;
}

interface PreparedSelection {
    readonly entries: readonly Readonly<SelectedRowEntry>[];
    readonly membership: ReadonlyMap<string, number>;
    readonly baseRevision: number;
    readonly ranges: readonly CompiledRange[];
    readonly hierarchy: Readonly<SelectionHierarchyContext> | null;
}

const EMPTY_RANGES: SelectionState['ranges'] = Object.freeze([]);

/** Logical membership is source-ordered, independent of the displayed page and pooled DOM. */
export class SelectionModel {
    private resultSnapshot: Readonly<SelectionStateV3> | null = null;
    private resultCandidates = new WeakMap<
        Readonly<ResultSelectionChange>,
        {
            revision: number;
            result: Readonly<SelectionStateV3> | null;
            source?: Readonly<SelectionChange>;
        }
    >();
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
    private preparing = false;
    private hierarchy: Readonly<SelectionHierarchyContext> | null;

    constructor(
        mode: false | RowSelectionOptions['mode'],
        identity: SelectionState['rowIdentity'],
        cells: false | Readonly<CellSelectionOptions> = false,
        hierarchy: Readonly<SelectionHierarchyContext> | null = null,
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
        this.hierarchy = hierarchy;
        this.snapshot = createSnapshot(
            normalizeSelectionIdentity(identity),
            this.entries,
            EMPTY_RANGES,
            undefined,
            hierarchy !== null,
        );
    }

    getSnapshot(): Readonly<SelectionState> {
        return this.snapshot;
    }

    getActiveSnapshot(): Readonly<SelectionState | SelectionStateV3> {
        return this.resultSnapshot ?? this.snapshot;
    }
    getResultSnapshot(): Readonly<SelectionStateV3> | null {
        return this.resultSnapshot;
    }
    isResultCellSelected(row: Readonly<PivotResultRowAddress>, colId: string): boolean {
        const key = JSON.stringify(row);
        return (
            this.resultSnapshot?.ranges.some(
                (range) =>
                    range.columns.some((column) => column.colId === colId) &&
                    range.rows.some((item) => JSON.stringify(item) === key),
            ) === true
        );
    }
    prepareResultSelection(
        result: Readonly<SelectionStateV3> | null,
        source?: Readonly<SelectionChange> | null,
    ): Readonly<ResultSelectionChange> | null {
        this.assertActive();
        const next = result === null ? null : normalizeResultSelectionState(result, true);
        if (
            next &&
            ((this.cellMode === false && next.ranges.length) ||
                (this.cellMode === 'single' && next.ranges.length > 1))
        )
            throw new Error('Result cell selection is disabled or single');
        if (next && next.ranges.length > this.maxRanges)
            throw new Error('Cell range limit exceeded');
        if (source) this.assertCanCommit(source);
        const previousSelection = this.getActiveSnapshot();
        const selection = next ?? source?.selection ?? this.snapshot;
        if (
            (next !== null) === (this.resultSnapshot !== null) &&
            JSON.stringify(selection) === JSON.stringify(previousSelection) &&
            !source
        )
            return null;
        const change = Object.freeze({
            previousSelection,
            selection,
            previousVersion: this.version,
        });
        this.resultCandidates.set(change, {
            revision: this.revision,
            result: next,
            source: source ?? undefined,
        });
        return change;
    }
    assertResultCanCommit(change: Readonly<ResultSelectionChange>): void {
        this.assertActive();
        const prepared = this.resultCandidates.get(change);
        if (
            !prepared ||
            prepared.revision !== this.revision ||
            change.previousVersion !== this.version ||
            change.previousSelection !== this.getActiveSnapshot()
        )
            throw new Error('Stale or foreign result selection candidate');
        if (prepared.source) this.assertCanCommit(prepared.source);
    }
    commitResultSelection(change: Readonly<ResultSelectionChange>): void {
        this.assertResultCanCommit(change);
        const prepared = this.resultCandidates.get(change)!;
        if (prepared.source) {
            const source = this.candidates.get(prepared.source)!;
            this.entries = source.entries;
            this.membership = source.membership;
            this.ranges = source.ranges;
            this.hierarchy = source.hierarchy;
            this.snapshot = prepared.source.selection;
            this.candidates.delete(prepared.source);
        }
        this.resultSnapshot = prepared.result;
        this.resultCandidates.delete(change);
        this.revision++;
        if (JSON.stringify(change.previousSelection) !== JSON.stringify(change.selection))
            this.version++;
    }

    getVersion(): number {
        return this.version;
    }

    prepareSnapshot(
        state: Readonly<SelectionState>,
        rows: readonly Readonly<SelectedRowEntry>[],
    ): Readonly<SelectionChange> | null {
        assertSelectionStateVersion(state);
        if (
            state.rowIds.length !== rows.length ||
            state.rowIds.some((id, index) => id !== rows[index].rowId)
        )
            throw new Error('Resolved selected rows must match the selection snapshot');
        return this.prepareSelection(rows, state.ranges, state.rowIdentity);
    }

    prepareHierarchy(
        hierarchy: Readonly<SelectionHierarchyContext> | null,
        rows: readonly Readonly<SelectedRowEntry>[] = this.entries,
        identity: SelectionState['rowIdentity'] = this.snapshot.rowIdentity,
        ranges: SelectionState['ranges'] = this.snapshot.ranges,
    ): Readonly<SelectionChange> | null {
        return this.prepareChange(() => {
            const currentEpoch = (key: Readonly<CellKey>): boolean =>
                key.kind !== 'node' ||
                key.node.key.kind !== 'data' ||
                key.node.key.dataIdentity.kind !== 'source' ||
                key.node.key.dataIdentity.dataEpoch === hierarchy?.keyContext.dataEpoch;
            const retained = ranges.filter(
                (range) =>
                    range.rows.kind !== 'hierarchy' ||
                    (hierarchy?.schemaKey === range.rows.schemaKey &&
                        range.anchor.kind === 'node' &&
                        range.focus.kind === 'node' &&
                        currentEpoch(range.anchor) &&
                        currentEpoch(range.focus) &&
                        hierarchy.getDisplayIndex(range.anchor.node.key) !== undefined &&
                        hierarchy.getDisplayIndex(range.focus.node.key) !== undefined),
            );
            return this.prepareSelectionUnsafe(rows, retained, identity, hierarchy);
        });
    }

    getRowEntries(base?: Readonly<SelectionChange>): readonly Readonly<SelectedRowEntry>[] {
        return base ? this.getPrepared(base).entries : this.entries;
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

    isDisplayCellSelected(displayIndex: number, colId: string, excludedRangeId?: string): boolean {
        if (!Number.isSafeInteger(displayIndex) || displayIndex < 0) return false;
        return this.ranges.some(
            (range) =>
                range.state.rangeId !== excludedRangeId &&
                range.columns.has(colId) &&
                range.displayRows !== null &&
                displayIndex >= range.displayRows.first &&
                displayIndex <= range.displayRows.last,
        );
    }

    /** Recomputed per logical row; output borrows column sets only until painting finishes. */
    collectCellSelectionColumns(
        output: ReadonlySet<string>[],
        rowId: string | null,
        sourceIndex: number,
        dataEpoch: string,
        displayIndex: number,
        hasData: boolean,
        hasHierarchy: boolean,
        excludedRangeId?: string,
    ): void {
        output.length = 0;
        const hasDisplay = hasHierarchy && Number.isSafeInteger(displayIndex) && displayIndex >= 0;
        for (const range of this.ranges) {
            if (range.state.rangeId === excludedRangeId) continue;
            const displaySelected =
                hasDisplay &&
                range.displayRows !== null &&
                displayIndex >= range.displayRows.first &&
                displayIndex <= range.displayRows.last;
            const cohort = range.state.rows;
            const dataSelected =
                hasData &&
                (range.rows
                    ? rowId !== null && range.rows.has(rowId)
                    : cohort.kind === 'sourceIntervals' &&
                      cohort.dataEpoch === dataEpoch &&
                      includesIndex(cohort.intervals, sourceIndex));
            if (displaySelected || dataSelected) output.push(range.columns);
        }
    }

    prepareRows(
        rows: readonly Readonly<SelectedRowEntry>[],
        identity?: SelectionState['rowIdentity'],
        base?: Readonly<SelectionChange>,
    ): Readonly<SelectionChange> | null {
        const prepared = base ? this.getPrepared(base) : undefined;
        const snapshot = base?.selection ?? this.snapshot;
        const descriptor = identity ?? snapshot.rowIdentity;
        return this.prepareSelection(
            rows,
            sameIdentity(descriptor, snapshot.rowIdentity) ? snapshot.ranges : EMPTY_RANGES,
            descriptor,
            prepared ? prepared.hierarchy : this.hierarchy,
        );
    }

    prepareRanges(
        ranges: SelectionState['ranges'],
        base?: Readonly<SelectionChange>,
    ): Readonly<SelectionChange> | null {
        const prepared = base ? this.getPrepared(base) : undefined;
        return this.prepareSelection(
            prepared?.entries ?? this.entries,
            ranges,
            base?.selection.rowIdentity ?? this.snapshot.rowIdentity,
            prepared ? prepared.hierarchy : this.hierarchy,
        );
    }

    prepareSelection(
        rows: readonly Readonly<SelectedRowEntry>[],
        ranges: SelectionState['ranges'],
        identity: SelectionState['rowIdentity'] = this.snapshot.rowIdentity,
        hierarchy: Readonly<SelectionHierarchyContext> | null = this.hierarchy,
    ): Readonly<SelectionChange> | null {
        return this.prepareChange(() =>
            this.prepareSelectionUnsafe(rows, ranges, identity, hierarchy),
        );
    }

    private prepareChange(
        work: () => Readonly<SelectionChange> | null,
    ): Readonly<SelectionChange> | null {
        this.assertActive();
        this.preparing = true;
        try {
            return work();
        } finally {
            this.preparing = false;
        }
    }

    private prepareSelectionUnsafe(
        rows: readonly Readonly<SelectedRowEntry>[],
        ranges: SelectionState['ranges'],
        identity: SelectionState['rowIdentity'],
        hierarchy: Readonly<SelectionHierarchyContext> | null,
    ): Readonly<SelectionChange> | null {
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
        if (ranges !== this.snapshot.ranges || hierarchy !== this.hierarchy) {
            const ids = new Set<string>();
            const prepared = ranges.map((range) => {
                const result = normalizeRange(range, this.cellMode, hierarchy);
                if (ids.has(result.state.rangeId)) throw new Error('Duplicate range identity');
                ids.add(result.state.rangeId);
                return result;
            });
            if (!sameRanges(prepared, this.ranges)) {
                compiled = Object.freeze(prepared);
                nextRanges = Object.freeze(prepared.map((range) => range.state));
            } else if (hierarchy !== this.hierarchy)
                compiled = Object.freeze(
                    prepared.map((range, index) =>
                        Object.freeze({ ...range, state: this.ranges[index].state }),
                    ),
                );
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
            this.snapshot.version === (hierarchy ? 2 : 1) &&
            sameIdentity(descriptor, this.snapshot.rowIdentity) &&
            sameRows &&
            nextRanges === this.snapshot.ranges;
        if (
            sameSnapshot &&
            hierarchy === this.hierarchy &&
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
                      hierarchy !== null,
                  ),
            previousVersion: this.version,
        });
        this.candidates.set(change, {
            entries: frozen,
            membership,
            ranges: compiled,
            baseRevision: this.revision,
            hierarchy,
        });
        return change;
    }

    prepareRow(
        row: Readonly<SelectedRowEntry>,
        selected: boolean,
        replace = false,
        base?: Readonly<SelectionChange>,
    ): Readonly<SelectionChange> | null {
        this.assertActive();
        const prepared = base ? this.getPrepared(base) : undefined;
        const membership = prepared?.membership ?? this.membership;
        const entries = prepared?.entries ?? this.entries;
        const entry = normalizeEntry(row);
        if (typeof selected !== 'boolean' || typeof replace !== 'boolean')
            throw new Error('Row selection flags must be boolean');
        const previousIndex = membership.get(entry.rowId);
        if (previousIndex !== undefined && previousIndex !== entry.sourceIndex)
            throw new Error(
                'Selected row identity cannot change its source index in a row gesture',
            );
        if (selected && (replace || this.mode === 'single'))
            return this.prepareRows([entry], undefined, base);
        if (selected) {
            if (membership.get(entry.rowId) === entry.sourceIndex) return base ?? null;
            return this.prepareRows(
                [...entries.filter((previous) => previous.rowId !== entry.rowId), entry],
                undefined,
                base,
            );
        }
        if (!membership.has(entry.rowId)) return base ?? null;
        return this.prepareRows(
            entries.filter((previous) => previous.rowId !== entry.rowId),
            undefined,
            base,
        );
    }

    private getPrepared(change: Readonly<SelectionChange>): PreparedSelection {
        this.assertCanCommit(change);
        return this.candidates.get(change)!;
    }

    assertCanCommit(change: Readonly<SelectionChange>): void {
        this.assertActive();
        const prepared = this.candidates.get(change);
        if (!prepared) throw new Error('Invalid or foreign selection candidate');
        if (
            prepared.baseRevision !== this.revision ||
            change.previousVersion !== this.version ||
            change.previousSelection !== this.snapshot
        )
            throw new Error('Prepared selection candidate is stale');
    }

    commitPrepared(change: Readonly<SelectionChange>): void {
        this.assertCanCommit(change);
        const prepared = this.candidates.get(change)!;
        this.candidates.delete(change);
        this.entries = prepared.entries;
        this.membership = prepared.membership;
        this.ranges = prepared.ranges;
        this.hierarchy = prepared.hierarchy;
        this.snapshot = change.selection;
        // Source-position metadata can change without changing exported membership. It must
        // invalidate prepared candidates, but not emit a public selection change.
        this.revision++;
        if (change.selection !== change.previousSelection) this.version++;
    }

    destroy(): void {
        if (this.preparing) throw new Error('Cannot destroy selection during preparation');
        this.destroyed = true;
        this.entries = Object.freeze([]);
        this.membership = new Map();
        this.ranges = Object.freeze([]);
        this.hierarchy = null;
        this.snapshot = createSnapshot(this.snapshot.rowIdentity, this.entries);
        this.candidates = new WeakMap();
        this.resultCandidates = new WeakMap();
        this.resultSnapshot = null;
    }

    private assertActive(): void {
        if (this.destroyed) throw new Error('Cannot use a destroyed selection model');
        if (this.preparing) throw new Error('Cannot reenter selection preparation');
    }
}

export function assertSelectionStateVersion(state: Readonly<SelectionState>, legacy = false): void {
    assertObject(state, ['version', 'rowIdentity', 'rowIds', 'ranges']);
    if ((state.version !== 1 && state.version !== 2) || (legacy && state.version !== 1))
        throw new Error(
            'Legacy grid selection must use version 1; current selection supports versions 1 and 2',
        );
    if (!Array.isArray(state.rowIds) || !Array.isArray(state.ranges))
        throw new Error('Invalid selection snapshot');
    if (
        state.version === 1 &&
        state.ranges.some(
            (range: Readonly<CellRangeState>) =>
                range?.rows?.kind === 'hierarchy' ||
                range?.anchor?.kind === 'node' ||
                range?.focus?.kind === 'node',
        )
    )
        throw new Error('Legacy selection v1 cannot contain hierarchy addresses');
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
    hierarchy: Readonly<SelectionHierarchyContext> | null,
): CompiledRange {
    assertObject(value, ['rangeId', 'rows', 'colIds', 'anchor', 'focus']);
    assertId(value.rangeId);
    const columns = normalizeIds(value.colIds);
    const rows = value.rows;
    assertObject(rows, ['kind', 'rowIds', 'dataEpoch', 'intervals', 'schemaKey']);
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
    } else if (rows.kind === 'hierarchy') {
        assertObject(rows, ['kind', 'schemaKey']);
        if (!hierarchy) throw new Error('Hierarchy ranges require an active hierarchy');
        assertId(rows.schemaKey);
        if (rows.schemaKey !== hierarchy.schemaKey)
            throw new Error('Hierarchy range schema does not match');
        cohort = Object.freeze({ kind: 'hierarchy', schemaKey: rows.schemaKey });
        membership = null;
    } else throw new Error('Invalid cell row cohort');
    const anchor = normalizeCellKey(value.anchor, columns, membership, cohort, hierarchy);
    const focus = normalizeCellKey(value.focus, columns, membership, cohort, hierarchy);
    let displayRows: Readonly<RowIndexInterval> | null = null;
    if (cohort.kind === 'hierarchy') {
        if (anchor.kind !== 'node' || focus.kind !== 'node' || !hierarchy)
            throw new Error('Hierarchy range requires structural endpoints');
        const first = hierarchy.getDisplayIndex(anchor.node.key);
        const last = hierarchy.getDisplayIndex(focus.node.key);
        if (
            first === undefined ||
            last === undefined ||
            !Number.isSafeInteger(first) ||
            !Number.isSafeInteger(last) ||
            first < 0 ||
            last < 0
        )
            throw new Error('Hierarchy range endpoints must be on the displayed page');
        displayRows = Object.freeze({ first: Math.min(first, last), last: Math.max(first, last) });
    }
    if (mode === 'single') {
        const oneRow =
            cohort.kind === 'ids'
                ? cohort.rowIds.length === 1
                : cohort.kind === 'hierarchy'
                  ? sameCellKey(anchor, focus)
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
        displayRows,
    };
}

function normalizeCellKey(
    key: Readonly<CellKey>,
    columns: ReadonlySet<string>,
    rows: ReadonlySet<string> | null,
    cohort: CellRangeState['rows'],
    hierarchy: Readonly<SelectionHierarchyContext> | null,
): Readonly<CellKey> {
    assertObject(key, ['kind', 'rowId', 'sourceIndex', 'dataEpoch', 'colId', 'node']);
    assertId(key.colId);
    if (!columns.has(key.colId)) throw new Error('Cell key is outside its column cohort');
    if (key.kind === 'node') {
        assertObject(key, ['kind', 'node', 'colId']);
        assertObject(key.node, ['kind', 'key']);
        if (cohort.kind !== 'hierarchy' || !hierarchy || key.node.kind !== 'node')
            throw new Error('Structural cell requires a hierarchy cohort');
        const nodeKey = validateHierarchyNodeKey(key.node.key, hierarchy.keyContext);
        if (!hierarchy.hasNode(nodeKey)) throw new Error('Hierarchy cell node is not a member');
        return Object.freeze({
            kind: 'node',
            node: Object.freeze({ kind: 'node', key: nodeKey }),
            colId: key.colId,
        });
    }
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
            if (left.rows.kind === 'hierarchy')
                return (
                    right.rows.kind === 'hierarchy' && left.rows.schemaKey === right.rows.schemaKey
                );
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
            : a.kind === 'node'
              ? b.kind === 'node' && hierarchyNodeKeysEqual(a.node.key, b.node.key)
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
    hierarchy = false,
): Readonly<SelectionState> {
    const snapshot = {
        rowIdentity,
        rowIds: rowIds ?? Object.freeze(entries.map((row) => row.rowId)),
        ranges,
    };
    if (hierarchy)
        return Object.freeze({ version: 2, ...snapshot }) satisfies Readonly<SelectionStateV2>;
    if (
        ranges.some(
            (range) =>
                range.rows.kind === 'hierarchy' ||
                range.anchor.kind === 'node' ||
                range.focus.kind === 'node',
        )
    )
        throw new Error('Flat selection cannot contain hierarchy ranges');
    return Object.freeze({ version: 1, ...snapshot, ranges: ranges as SelectionStateV1['ranges'] });
}
