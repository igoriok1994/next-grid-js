import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { GridCommandPipeline } from '../src/grid/GridCommandPipeline.ts';
import { GridEventService } from '../src/grid/GridEventService.ts';
import { GridStateModel } from '../src/grid/GridStateModel.ts';
import { ColumnModel } from '../src/model/ColumnModel.ts';
import { ClientSideRowModel, DirectRowModel } from '../src/model/RowModel.ts';
import { ValueService } from '../src/model/ValueService.ts';
import type { ColumnLayoutContext } from '../src/model/ColumnLayout.ts';
import type { GridEventType, RowSource, SelectionState } from '../src/types.ts';

interface Row {
    id: string;
    score: number;
}
const data: readonly Row[] = [
    { id: 'a', score: 3 },
    { id: 'b', score: 1 },
    { id: 'c', score: 2 },
];

function harness(
    options: {
        generated?: boolean;
        keys?: readonly string[];
        disabled?: boolean;
        source?: RowSource<Row>;
        fail?: () => boolean;
        initial?: SelectionState;
    } = {},
): {
    pipeline: GridCommandPipeline<Row>;
    events: GridEventType[];
    callbacks: { values: number; ids: number; presentationVersions: number[] };
} {
    const callbacks = { values: 0, ids: 0, presentationVersions: [] as number[] };
    const columns = new ColumnModel<Row>([
        { key: 'id', isMovable: true },
        {
            key: 'score',
            isSortable: true,
            isFilterable: true,
            isMovable: true,
            valueGetter: ({ data }): number => {
                callbacks.values++;
                return data.score;
            },
        },
    ]);
    const events: GridEventType[] = [];
    const service = new GridEventService();
    for (const type of [
        'columnStateChanged',
        'sortChanged',
        'filterChanged',
        'paginationChanged',
        'selectionChanged',
        'focusChanged',
        'stateChanged',
        'modelUpdated',
    ] as const)
        service.addEventListener(type, () => events.push(type));
    const pipeline = new GridCommandPipeline<Row>({
        rowModel: options.source
            ? new DirectRowModel(options.source)
            : new ClientSideRowModel(data),
        rowIdentity: options.generated
            ? { kind: 'generated', strategy: 'index' }
            : options.keys
              ? { kind: 'key', keys: options.keys }
              : {
                    kind: 'getter',
                    sourceProvided: false,
                    getRowId: (row): string => {
                        callbacks.ids++;
                        return row.id;
                    },
                },
        rowSelection: options.disabled ? false : { mode: 'multiple' },
        cellSelection: options.disabled ? false : { mode: 'range' },
        columnModel: columns,
        stateModel: new GridStateModel(undefined, (id) => columns.hasColumn(id)),
        valueService: new ValueService<Row>(),
        eventService: service,
        initialSelection: options.initial,
        hooks: {
            resetScrollTop: (): void => {},
            scheduleRender: (): void => {},
            updatePresentation: (): void => {},
            canFocus: (): boolean => true,
            ensureVisible: (): boolean => true,
            captureColumnContext: (): ColumnLayoutContext => ({
                availableWidth: 500,
                minCenterWidth: 80,
                isMeasurable: true,
                direction: 'ltr',
            }),
            preparePresentation: (): (() => void) => {
                if (options.fail?.()) throw new Error('Rejected final geometry');
                return (): void => {
                    callbacks.presentationVersions.push(pipeline.getVersions().transactionVersion);
                };
            },
        },
    });
    pipeline.initialize();
    callbacks.presentationVersions.length = 0;
    return { pipeline, events, callbacks };
}

describe('Atomic interaction restore and reconciliation', () => {
    test('direct generated-index live selection restores without lookup only in its original epoch', () => {
        let reads = 0;
        const source: RowSource<Row> = {
            getRowCount: () => 1_000_000,
            getRow: (index) => {
                reads++;
                return { id: String(index), score: index };
            },
        };
        const h = harness({ generated: true, source });
        h.pipeline.setRowSelected({ displayIndex: 3 }, true);
        h.pipeline.setCellRange(
            { row: { displayIndex: 1 }, colId: 'id' },
            { row: { displayIndex: 4 }, colId: 'score' },
        );
        const live = h.pipeline.getSelectionState();
        h.pipeline.clearSelection();
        h.events.length = 0;
        h.pipeline.applySelectionState(live);
        assert.deepEqual(h.pipeline.getSelectionState(), live);
        assert.deepEqual(h.events, ['selectionChanged', 'stateChanged']);
        assert.equal(h.callbacks.ids, 0);
        assert.equal(h.callbacks.values, 0);
        assert.ok(reads < 20, `Expected bounded direct reads, received ${reads}`);
        assert.throws(
            () => h.pipeline.applyStatePatch({ version: 4, selection: live }, 'stateRestore'),
            /generated/i,
        );
        h.pipeline.refreshRows();
        const reset = h.pipeline.getSelectionState();
        const versions = h.pipeline.getVersions();
        h.events.length = 0;
        assert.throws(() => h.pipeline.applySelectionState(live), /epoch/i);
        assert.equal(h.pipeline.getSelectionState(), reset);
        assert.deepEqual(h.pipeline.getVersions(), versions);
        assert.deepEqual(h.events, []);
        h.pipeline.setRowSelected({ displayIndex: 2 }, true);
        const refreshed = h.pipeline.getSelectionState();
        h.pipeline.setRowSource({ ...source });
        const replaced = h.pipeline.getSelectionState();
        h.events.length = 0;
        assert.throws(() => h.pipeline.applySelectionState(refreshed), /epoch/i);
        assert.equal(h.pipeline.getSelectionState(), replaced);
        assert.deepEqual(h.events, []);
        assert.throws(
            () => harness({ generated: true, source }).pipeline.applySelectionState(live),
            /epoch/i,
        );
    });

    test('single/composite rowKey restores across grids and reordered sources without changing cohort identity', () => {
        for (const keys of [['id'], ['id', 'score']] as const) {
            const first = harness({ keys });
            first.pipeline.selectCellFromUi(0, 'id', 'replace', true);
            first.pipeline.selectCellFromUi(2, 'score', 'extend');
            const saved = first.pipeline.getState();
            const second = harness({ keys });
            second.pipeline.setRowData([data[2], data[0], data[1]]);
            second.pipeline.applyStatePatch(saved, 'stateRestore');
            const restored = second.pipeline.getSelectionState();
            assert.deepEqual(restored.rowIds, saved.selection.rowIds);
            assert.deepEqual(
                new Set(
                    restored.ranges[0].rows.kind === 'ids' ? restored.ranges[0].rows.rowIds : [],
                ),
                new Set(
                    saved.selection.ranges[0].rows.kind === 'ids'
                        ? saved.selection.ranges[0].rows.rowIds
                        : [],
                ),
            );
            assert.equal(restored.ranges[0].rangeId, saved.selection.ranges[0].rangeId);
            assert.deepEqual(restored.ranges[0].anchor, saved.selection.ranges[0].anchor);
            assert.equal(second.callbacks.ids, 0);
            assert.equal(second.pipeline.getFocusPosition(), null);
        }
    });

    test('direct stable-ID restore without lookup fails atomically and performs no fallback scan', () => {
        const client = harness();
        client.pipeline.selectCellFromUi(0, 'id', 'replace', true);
        let reads = 0;
        const direct = harness({
            source: {
                getRowCount: (): number => 1_000_000,
                getRow: (): Row => {
                    reads++;
                    return data[0];
                },
            },
        });
        const before = {
            state: direct.pipeline.getState(),
            focus: direct.pipeline.getFocusPosition(),
            versions: direct.pipeline.getVersions(),
            reads,
        };
        assert.throws(
            () => direct.pipeline.applyStatePatch(client.pipeline.getState(), 'stateRestore'),
            /authoritative row lookup/,
        );
        assert.deepEqual(direct.pipeline.getState(), before.state);
        assert.deepEqual(direct.pipeline.getVersions(), before.versions);
        assert.equal(direct.pipeline.getFocusPosition(), before.focus);
        assert.equal(reads, before.reads);
        assert.deepEqual(direct.events, []);
    });

    test('bad interval bounds, unknown selection fields and unknown data columns preserve every participant', () => {
        const h = harness({
            source: {
                getRowCount: (): number => 100,
                getRow: (index): Row => ({ id: String(index), score: index }),
            },
        });
        h.pipeline.selectAllCells();
        const selection = h.pipeline.getSelectionState();
        assert.equal(selection.version, 1);
        if (selection.version !== 1) throw new Error('Expected flat selection fixture');
        const range = selection.ranges[0];
        assert.equal(range.rows.kind, 'sourceIntervals');
        if (range.rows.kind !== 'sourceIntervals') throw new Error('Expected interval fixture');
        const before = {
            state: h.pipeline.getState(),
            versions: h.pipeline.getVersions(),
            focus: h.pipeline.getFocusPosition(),
            events: [...h.events],
        };
        for (const bad of [
            { ...selection, unknownField: true },
            { ...selection, ranges: [{ ...range, colIds: ['missing'] }] },
            {
                ...selection,
                ranges: [
                    { ...range, rows: { ...range.rows, intervals: [{ first: 0, last: 100 }] } },
                ],
            },
        ]) {
            assert.throws(() => h.pipeline.applySelectionState(bad));
            assert.deepEqual(h.pipeline.getState(), before.state);
            assert.deepEqual(h.pipeline.getVersions(), before.versions);
            assert.deepEqual(h.pipeline.getFocusPosition(), before.focus);
            assert.deepEqual(h.events, before.events);
        }
    });
    test('layout-only focus reconciliation does not prepare a full optional identity index', () => {
        const h = harness({ disabled: true });
        h.pipeline.setFocusedCell(
            { row: { displayIndex: 1 }, colId: 'score' },
            { ensureVisible: false },
        );
        const ids = h.callbacks.ids;
        h.pipeline.setColumnWidth('score', 180, 'api');
        assert.equal(h.callbacks.ids, ids);
        assert.deepEqual(h.pipeline.getFocusPosition(), {
            kind: 'cell',
            displayIndex: 1,
            rowId: 'b',
            colId: 'score',
        });
    });
    test('restored range creation IDs cannot collide with a later additive gesture', () => {
        const first = harness();
        first.pipeline.selectCellFromUi(0, 'id', 'replace');
        first.pipeline.selectCellFromUi(1, 'score', 'add');
        const next = harness();
        next.pipeline.applySelectionState(first.pipeline.getSelectionState());
        next.pipeline.selectCellFromUi(2, 'score', 'add');
        const ranges = next.pipeline.getSelectionState().ranges;
        assert.equal(ranges.length, 3);
        assert.equal(new Set(ranges.map((range) => range.rangeId)).size, 3);
    });

    test('authoritative direct ID cohorts reconcile on refresh without becoming coordinate intervals', () => {
        let order = [...data];
        let reads = 0;
        const h = harness({
            source: {
                getRowCount: (): number => order.length,
                getRow: (index): Row => {
                    reads++;
                    return order[index];
                },
                getRowIndexById: (id): number | undefined => {
                    const index = order.findIndex((row) => row.id === id);
                    return index < 0 ? undefined : index;
                },
            },
        });
        h.pipeline.applySelectionState({
            version: 1,
            rowIdentity: { kind: 'stable' },
            rowIds: [],
            ranges: [
                {
                    rangeId: 'ids',
                    rows: { kind: 'ids', rowIds: ['a', 'b'] },
                    colIds: ['score'],
                    anchor: { kind: 'id', rowId: 'a', colId: 'score' },
                    focus: { kind: 'id', rowId: 'b', colId: 'score' },
                },
            ],
        });
        order = [data[1], data[0], data[2]];
        h.pipeline.refreshRows();
        assert.deepEqual(h.pipeline.getSelectionState().ranges[0].rows, {
            kind: 'ids',
            rowIds: ['b', 'a'],
        });
        assert.ok(reads < 20);
    });

    test('malformed empty identity and disabled selections reject before any publication', () => {
        const h = harness();
        const before = h.pipeline.getState();
        const versions = h.pipeline.getVersions();
        assert.throws(() =>
            h.pipeline.applySelectionState({
                ...h.pipeline.getSelectionState(),
                rowIdentity: { kind: 'unknown' },
            } as unknown as SelectionState),
        );
        assert.deepEqual(h.pipeline.getState(), before);
        assert.deepEqual(h.pipeline.getVersions(), versions);
        assert.deepEqual(h.events, []);
        const disabled = harness({ disabled: true });
        const ids = disabled.callbacks.ids;
        assert.throws(
            () =>
                disabled.pipeline.applySelectionState({
                    ...h.pipeline.getSelectionState(),
                    rowIds: ['a'],
                }),
            /disabled/,
        );
        assert.equal(disabled.callbacks.ids, ids);
        assert.deepEqual(disabled.events, []);
    });

    test('cached no-op restore emits nothing; pagination-only focus reuses identity and value preparation', () => {
        const h = harness();
        h.pipeline.setFocusedCell({ row: { rowId: 'b' }, colId: 'score' });
        h.pipeline.setRowSelected({ rowId: 'b' }, true);
        const state = h.pipeline.getState();
        const versions = h.pipeline.getVersions();
        h.events.length = 0;
        h.pipeline.applyStatePatch(state, 'stateRestore');
        assert.deepEqual(h.pipeline.getVersions(), versions);
        assert.deepEqual(h.events, []);
        const ids = h.callbacks.ids;
        const values = h.callbacks.values;
        h.pipeline.applyStatePatch(
            { version: 3, pagination: { enabled: true, page: 1, pageSize: 1 } },
            'api',
        );
        assert.equal(h.callbacks.ids, ids);
        assert.equal(h.callbacks.values, values);
        assert.deepEqual(h.pipeline.getFocusPosition(), {
            kind: 'cell',
            displayIndex: 0,
            rowId: 'b',
            colId: 'score',
        });
        assert.deepEqual(h.pipeline.getSelectionState().rowIds, ['b']);
    });

    test('v4 round trip replaces selection; legacy omission preserves; explicit empty clears', () => {
        const h = harness();
        h.pipeline.setRowSelected({ rowId: 'b' }, true);
        h.pipeline.setCellRange(
            { row: { rowId: 'a' }, colId: 'id' },
            { row: { rowId: 'b' }, colId: 'score' },
        );
        const saved = h.pipeline.getState();
        assert.equal(saved.version, 4);
        h.pipeline.clearSelection();
        h.pipeline.applyStatePatch(saved, 'stateRestore');
        assert.deepEqual(h.pipeline.getSelectionState(), saved.selection);
        const selected = h.pipeline.getSelectionState();
        h.pipeline.applyStatePatch({ version: 1, quickFilter: '' }, 'stateRestore');
        h.pipeline.applyStatePatch({ version: 2, columns: saved.columns }, 'stateRestore');
        assert.equal(h.pipeline.getSelectionState(), selected);
        h.pipeline.applyStatePatch(
            { version: 4, selection: { ...selected, rowIds: [], ranges: [] } },
            'stateRestore',
        );
        assert.deepEqual(h.pipeline.getSelectionState().rowIds, []);
        assert.deepEqual(h.pipeline.getSelectionState().ranges, []);
    });

    test('explicit mixed restore wins final-page pruning and prepares focus with one final batch', () => {
        const h = harness();
        h.pipeline.setRowSelected({ rowId: 'c' }, true);
        const selection = h.pipeline.getSelectionState();
        h.pipeline.setFocusedCell({ row: { rowId: 'a' }, colId: 'id' });
        h.events.length = 0;
        const before = h.pipeline.getVersions();
        h.pipeline.applyStatePatch(
            {
                version: 4,
                sort: [{ colId: 'score', direction: 'asc' }],
                pagination: { enabled: true, page: 0, pageSize: 1 },
                selection,
            },
            'stateRestore',
        );
        assert.deepEqual(h.pipeline.getSelectionState().rowIds, ['c']);
        assert.deepEqual(h.pipeline.getFocusPosition(), {
            kind: 'cell',
            displayIndex: 0,
            rowId: 'b',
            colId: 'id',
        });
        assert.deepEqual(h.events, [
            'sortChanged',
            'paginationChanged',
            'focusChanged',
            'stateChanged',
            'modelUpdated',
        ]);
        assert.equal(h.pipeline.getVersions().transactionVersion, before.transactionVersion + 1);
        assert.equal(h.callbacks.presentationVersions.at(-1), before.transactionVersion + 1);
        h.pipeline.applyStatePatch(
            { version: 3, pagination: { enabled: true, page: 2, pageSize: 1 } },
            'api',
        );
        assert.deepEqual(h.pipeline.getSelectionState().rowIds, []);
    });

    test('bad selection or late geometry leaves every participant and event unchanged', () => {
        let failing = false;
        const h = harness({ fail: (): boolean => failing });
        h.pipeline.selectCellFromUi(1, 'score', 'replace', true);
        const state = h.pipeline.getState();
        const focus = h.pipeline.getFocusPosition();
        const versions = h.pipeline.getVersions();
        h.events.length = 0;
        const flatSelection = h.pipeline.getSelectionState();
        if (flatSelection.version !== 1) throw new Error('Expected flat selection fixture');
        for (const invalid of [
            { ...flatSelection, rowIds: ['unknown'] },
            {
                ...flatSelection,
                ranges: flatSelection.ranges.map((range) => ({ ...range, colIds: ['missing'] })),
            },
        ]) {
            assert.throws(() =>
                h.pipeline.applyStatePatch(
                    { version: 4, quickFilter: '1', selection: invalid },
                    'stateRestore',
                ),
            );
            assert.deepEqual(h.pipeline.getState(), state);
            assert.equal(h.pipeline.getFocusPosition(), focus);
            assert.deepEqual(h.pipeline.getVersions(), versions);
            assert.deepEqual(h.events, []);
        }
        failing = true;
        assert.throws(
            () =>
                h.pipeline.applyStatePatch(
                    {
                        version: 4,
                        sort: [{ colId: 'score', direction: 'asc' }],
                        selection: state.selection,
                    },
                    'stateRestore',
                ),
            /geometry/,
        );
        assert.deepEqual(h.pipeline.getState(), state);
        assert.equal(h.pipeline.getFocusPosition(), focus);
        assert.deepEqual(h.pipeline.getVersions(), versions);
        assert.deepEqual(h.events, []);
    });

    test('replacement preserves stable focus by ID, removal falls back and generated focus resets', () => {
        const h = harness();
        h.pipeline.setFocusedCell({ row: { rowId: 'b' }, colId: 'score' });
        h.pipeline.setRowData([data[2], data[0], data[1]]);
        assert.deepEqual(h.pipeline.getFocusPosition(), {
            kind: 'cell',
            rowId: 'b',
            displayIndex: 2,
            colId: 'score',
        });
        assert.equal(h.pipeline.isFocusProjectionCurrent(), true);
        h.pipeline.setRowData([data[0]]);
        assert.deepEqual(h.pipeline.getFocusPosition(), {
            kind: 'cell',
            rowId: 'a',
            displayIndex: 0,
            colId: 'score',
        });
        h.pipeline.setColumnVisibility('score', false, 'api');
        assert.equal(h.pipeline.getFocusPosition()?.colId, 'id');
        const generated = harness({ generated: true });
        generated.pipeline.selectCellFromUi(0, 'id', 'replace', true);
        generated.pipeline.refreshRows();
        assert.equal(generated.pipeline.getFocusPosition(), null);
    });

    test('generated saved state is empty but live same-epoch restore works', () => {
        const h = harness({ generated: true });
        h.pipeline.selectCellFromUi(0, 'id', 'replace', true);
        const live = h.pipeline.getSelectionState();
        const saved = h.pipeline.getState();
        assert.deepEqual(saved.selection.rowIds, []);
        assert.deepEqual(saved.selection.ranges, []);
        h.pipeline.clearSelection();
        h.pipeline.applySelectionState(live);
        assert.deepEqual(h.pipeline.getSelectionState(), live);
        assert.throws(
            () => h.pipeline.applyStatePatch({ version: 4, selection: live }, 'stateRestore'),
            /generated/i,
        );
        assert.throws(
            () => harness({ generated: true }).pipeline.applySelectionState(live),
            /epoch/i,
        );
    });

    test('constructor selection and cross-grid stable restore validate source order', () => {
        const h = harness();
        h.pipeline.setRowSelected({ rowId: 'b' }, true);
        const selected = h.pipeline.getSelectionState();
        assert.deepEqual(harness({ initial: selected }).pipeline.getSelectionState(), selected);
        const other = harness();
        other.pipeline.setRowData([data[1], data[0], data[2]]);
        other.pipeline.applySelectionState(selected);
        assert.deepEqual(other.pipeline.getSelectionState().rowIds, ['b']);
    });

    test('direct intervals restore in the same epoch without loading rows; refresh rejects the old epoch', () => {
        let reads = 0;
        const h = harness({
            source: {
                getRowCount: (): number => 1_000_000,
                getRow: (): undefined => {
                    reads++;
                    return undefined;
                },
            },
        });
        h.pipeline.selectAllCells();
        const live = h.pipeline.getSelectionState();
        h.pipeline.clearSelection();
        const before = reads;
        h.pipeline.applySelectionState(live);
        assert.equal(reads, before);
        assert.deepEqual(h.pipeline.getSelectionState(), live);
        h.pipeline.refreshRows();
        assert.throws(() => h.pipeline.applySelectionState(live), /epoch/i);
    });
});
