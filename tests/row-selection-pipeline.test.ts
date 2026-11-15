import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { ColumnModel } from '../src/model/ColumnModel.ts';
import { ClientSideRowModel, DirectRowModel } from '../src/model/RowModel.ts';
import { ValueService } from '../src/model/ValueService.ts';
import { GridCommandPipeline } from '../src/grid/GridCommandPipeline.ts';
import { GridEventService } from '../src/grid/GridEventService.ts';
import { GridStateModel } from '../src/grid/GridStateModel.ts';
import type {
    CellSelectionOptions,
    GridEventType,
    RowSelectionOptions,
    RowSource,
} from '../src/types.ts';

interface Row {
    id: string;
    score: number;
}
const rows: readonly Row[] = [
    { id: 'z', score: 30 },
    { id: 'a', score: 10 },
    { id: 'b', score: 20 },
];

interface CallbackCounts {
    getters: number;
    identities: number;
    schedules: number;
}

interface Harness {
    pipeline: GridCommandPipeline<Row>;
    eventService: GridEventService;
    events: GridEventType[];
    counts(): CallbackCounts;
}

function harness(
    options: {
        selection?: false | Readonly<RowSelectionOptions>;
        cells?: false | Readonly<CellSelectionOptions>;
        source?: RowSource<Row>;
        generated?: boolean;
        failPresentation?: () => boolean;
    } = {},
): Harness {
    const events: GridEventType[] = [];
    let getters = 0;
    let identities = 0;
    let schedules = 0;
    const columnModel = new ColumnModel<Row>([
        { key: 'id', isFilterable: true },
        {
            key: 'score',
            isSortable: true,
            isFilterable: true,
            valueGetter: ({ data }): number => {
                getters++;
                return data.score;
            },
        },
    ]);
    const eventService = new GridEventService();
    for (const type of [
        'selectionChanged',
        'stateChanged',
        'modelUpdated',
        'sortChanged',
        'filterChanged',
        'paginationChanged',
        'error',
    ] as const)
        eventService.addEventListener(type, () => events.push(type));
    const pipeline = new GridCommandPipeline({
        rowModel: options.source
            ? new DirectRowModel(options.source)
            : new ClientSideRowModel(rows),
        rowSelection: options.selection ?? { mode: 'multiple' },
        cellSelection: options.cells,
        rowIdentity: options.generated
            ? { kind: 'generated', strategy: 'index' }
            : {
                  kind: 'getter',
                  sourceProvided: false,
                  getRowId: (row: Row): string => {
                      identities++;
                      return row.id;
                  },
              },
        stateModel: new GridStateModel(undefined, (id) => columnModel.hasColumn(id)),
        columnModel,
        valueService: new ValueService<Row>(),
        eventService,
        hooks: {
            resetScrollTop: (): void => {},
            updatePresentation: (): void => {},
            scheduleRender: (): void => {
                schedules++;
            },
            canFocus: (): boolean => true,
            preparePresentation: (): (() => void) => {
                if (options.failPresentation?.()) throw new Error('Geometry rejected');
                return (): void => {};
            },
        },
    });
    pipeline.initialize();
    return {
        pipeline,
        eventService,
        events,
        counts: (): CallbackCounts => ({ getters, identities, schedules }),
    };
}

describe('Cell cohort command transactions', () => {
    test('direct gesture callbacks are guarded and all count reads precede interaction commits', () => {
        let initialized = false;
        const h = harness({
            cells: { mode: 'range' },
            source: {
                getRowCount: (): number => {
                    if (initialized) {
                        if (
                            h.pipeline.getSelectionState().ranges.length > 0 &&
                            h.events.length === 0
                        )
                            throw new Error('Source count read after interaction commit');
                        assert.throws(() => h.pipeline.clearSelection(), /value processing/);
                    }
                    return 10;
                },
                getRow: (index): Row => ({ id: String(index), score: index }),
            },
        });
        initialized = true;
        assert.equal(h.pipeline.selectCellFromUi(1, 'score', 'replace', true), true);
        assert.deepEqual(h.events, ['selectionChanged', 'stateChanged']);
    });
    test('client whole-view and column scopes reuse callbacks without nested processing', () => {
        const h = harness({ cells: { mode: 'range' } });
        const counts = h.counts();
        h.pipeline.selectColumnCells('score');
        assert.deepEqual(h.pipeline.getSelectionState().ranges[0].colIds, ['score']);
        h.pipeline.selectAllCells();
        assert.deepEqual(h.pipeline.getSelectionState().ranges[0].colIds, ['id', 'score']);
        assert.deepEqual(h.pipeline.getSelectionState().ranges[0].rows, {
            kind: 'ids',
            rowIds: ['z', 'a', 'b'],
        });
        assert.equal(h.counts().getters, counts.getters);
        assert.equal(h.counts().identities, counts.identities);
    });
    test('body click commits rows, cells and focus in one transaction with final listener snapshots', () => {
        const h = harness({ cells: { mode: 'range' } });
        const before = h.pipeline.getVersions();
        const counts = h.counts();
        h.eventService.addEventListener('selectionChanged', () => {
            const focus = h.pipeline.getFocusPosition();
            assert.ok(focus && focus.kind !== 'fullWidth' && focus.kind !== 'pivotResult');
            assert.equal(focus.colId, 'score');
            assert.deepEqual(h.pipeline.getSelectionState().rowIds, ['a']);
            assert.equal(h.pipeline.getSelectionState().ranges.length, 1);
        });
        h.eventService.addEventListener('focusChanged', () => h.events.push('focusChanged'));
        assert.equal(h.pipeline.selectCellFromUi(1, 'score', 'replace', true), true);
        assert.deepEqual(h.events, ['selectionChanged', 'focusChanged', 'stateChanged']);
        const after = h.pipeline.getVersions();
        assert.equal(after.transactionVersion, before.transactionVersion + 1);
        assert.equal(after.selectionVersion, before.selectionVersion + 1);
        assert.equal(after.focusVersion, before.focusVersion + 1);
        assert.equal(after.processingVersion, before.processingVersion);
        assert.equal(h.counts().getters, counts.getters);
        assert.equal(h.counts().identities, counts.identities);
    });

    test('cell-only and row-click opt-out keep independent rows; Shift replaces active range, not append', () => {
        const h = harness({ cells: { mode: 'range' } });
        h.pipeline.setRowSelected({ rowId: 'z' }, true);
        h.pipeline.selectCellFromUi(1, 'id', 'replace', false);
        const id = h.pipeline.getSelectionState().ranges[0].rangeId;
        h.pipeline.selectCellFromUi(2, 'score', 'extend', true);
        let state = h.pipeline.getSelectionState();
        assert.deepEqual(state.rowIds, ['z']);
        assert.equal(state.ranges.length, 1);
        assert.equal(state.ranges[0].rangeId, id);
        assert.deepEqual(state.ranges[0].rows, { kind: 'ids', rowIds: ['a', 'b'] });
        h.pipeline.selectCellFromUi(0, 'score', 'add', false);
        const activeId = h.pipeline.getSelectionState().ranges[1].rangeId;
        h.pipeline.selectCellFromUi(1, 'id', 'extend', false);
        state = h.pipeline.getSelectionState();
        assert.equal(state.ranges.length, 2);
        assert.equal(state.ranges[0].rangeId, id);
        assert.equal(state.ranges[1].rangeId, activeId);
        const onlyCells = harness({ selection: false, cells: { mode: 'range' } });
        assert.equal(onlyCells.pipeline.selectCellFromUi(0, 'id', 'replace', true), true);
        assert.deepEqual(onlyCells.pipeline.getSelectionState().rowIds, []);
    });

    test('overflow in a combined click preserves focus, row membership, range anchor and events', () => {
        const h = harness({ cells: { mode: 'range', maxRanges: 1 } });
        h.pipeline.selectCellFromUi(0, 'id', 'replace', true);
        const selection = h.pipeline.getSelectionState();
        const focus = h.pipeline.getFocusPosition();
        const versions = h.pipeline.getVersions();
        h.events.length = 0;
        assert.throws(() => h.pipeline.selectCellFromUi(2, 'score', 'add', true), /limit/i);
        assert.equal(h.pipeline.getSelectionState(), selection);
        assert.equal(h.pipeline.getFocusPosition(), focus);
        assert.deepEqual(h.pipeline.getVersions(), versions);
        assert.deepEqual(h.events, []);
        h.pipeline.selectCellFromUi(1, 'id', 'extend', false);
        assert.deepEqual(
            h.pipeline.getSelectionState().ranges[0].anchor,
            selection.ranges[0].anchor,
        );
    });

    test('plain navigation resets transient anchor; filtering an anchor starts a new gesture', () => {
        const h = harness({ cells: { mode: 'range' } });
        h.pipeline.selectCellFromUi(0, 'id', 'replace', false);
        h.pipeline.setFocusedCell(
            { row: { displayIndex: 1 }, colId: 'score' },
            { ensureVisible: false },
        );
        h.pipeline.selectCellFromUi(2, 'score', 'extend', false);
        assert.deepEqual(h.pipeline.getSelectionState().ranges[0].anchor, {
            kind: 'id',
            rowId: 'a',
            colId: 'score',
        });
        h.pipeline.applyStatePatch({ version: 2, quickFilter: '30' }, 'api');
        h.pipeline.selectCellFromUi(0, 'id', 'extend', false);
        assert.deepEqual(h.pipeline.getSelectionState().ranges[0].rows, {
            kind: 'ids',
            rowIds: ['z'],
        });
    });

    test('single-cell UI modified gestures replace; additive API rejects; unavailable endpoints stay atomic', () => {
        const h = harness({ cells: { mode: 'single' } });
        h.pipeline.selectCellFromUi(0, 'id', 'replace', false);
        h.pipeline.selectCellFromUi(1, 'score', 'add', false);
        const selection = h.pipeline.getSelectionState();
        assert.equal(selection.ranges.length, 1);
        assert.deepEqual(selection.ranges[0].rows, { kind: 'ids', rowIds: ['a'] });
        const endpoint = { row: { displayIndex: 2 }, colId: 'score' };
        assert.throws(() => h.pipeline.setCellRange(endpoint, endpoint, true), /single/i);
        assert.equal(h.pipeline.getSelectionState(), selection);
        const direct = harness({
            source: { getRowCount: (): number => 10, getRow: (): undefined => undefined },
            cells: { mode: 'range' },
        });
        const empty = direct.pipeline.getSelectionState();
        assert.equal(direct.pipeline.selectCellFromUi(1, 'score', 'replace', true), false);
        assert.equal(direct.pipeline.getSelectionState(), empty);
    });

    test('cell-only rectangle commits one cached snapshot without processing or focus mutation', () => {
        const h = harness({ selection: false, cells: { mode: 'range' } });
        const before = h.pipeline.getVersions();
        const counts = h.counts();
        const anchor = { row: { displayIndex: 2 }, colId: 'score' };
        const focus = { row: { displayIndex: 0 }, colId: 'id' };
        assert.equal(h.pipeline.setCellRange(anchor, focus), true);
        const state = h.pipeline.getSelectionState();
        assert.deepEqual(state.ranges[0].rows, { kind: 'ids', rowIds: ['z', 'a', 'b'] });
        assert.deepEqual(state.ranges[0].colIds, ['id', 'score']);
        assert.deepEqual(state.ranges[0].anchor, { kind: 'id', rowId: 'b', colId: 'score' });
        assert.deepEqual(h.events, ['selectionChanged', 'stateChanged']);
        assert.equal(h.pipeline.getFocusPosition(), null);
        assert.equal(h.pipeline.getVersions().selectionVersion, before.selectionVersion + 1);
        assert.equal(h.pipeline.getVersions().processingVersion, before.processingVersion);
        assert.equal(h.counts().getters, counts.getters);
        assert.equal(h.counts().identities, counts.identities);
        const versions = h.pipeline.getVersions();
        assert.equal(h.pipeline.setCellRange(anchor, focus), true);
        assert.equal(h.pipeline.getSelectionState(), state);
        assert.deepEqual(h.pipeline.getVersions(), versions);
    });

    test('rows and ranges clear independently; invalid range overflow never partly commits', () => {
        const h = harness({ cells: { mode: 'range', maxRanges: 2 } });
        h.pipeline.setRowSelected({ rowId: 'a' }, true);
        const cell = { row: { rowId: 'a' }, colId: 'score' };
        h.pipeline.setCellRange(cell, cell);
        h.pipeline.setCellRange(cell, cell, true);
        const snapshot = h.pipeline.getSelectionState();
        const versions = h.pipeline.getVersions();
        const events = h.events.length;
        assert.throws(() => h.pipeline.setCellRange(cell, cell, true), /limit/i);
        assert.equal(h.pipeline.getSelectionState(), snapshot);
        assert.deepEqual(h.pipeline.getVersions(), versions);
        assert.equal(h.events.length, events);
        h.pipeline.clearCellSelection();
        assert.deepEqual(h.pipeline.getSelectionState().rowIds, ['a']);
        h.pipeline.setCellRange(cell, cell);
        h.pipeline.clearRowSelection();
        assert.equal(h.pipeline.getSelectionState().ranges.length, 1);
        h.pipeline.setRowSelected({ rowId: 'a' }, true);
        h.pipeline.clearSelection();
        assert.deepEqual(h.pipeline.getSelectionState().rowIds, []);
        assert.deepEqual(h.pipeline.getSelectionState().ranges, []);
    });

    test('range identities survive processing and column visibility, but new rows are not added', () => {
        const h = harness({ cells: { mode: 'range' } });
        h.pipeline.setCellRange(
            { row: { displayIndex: 0 }, colId: 'id' },
            { row: { displayIndex: 1 }, colId: 'score' },
        );
        const ranges = h.pipeline.getSelectionState().ranges;
        h.pipeline.applyStatePatch(
            { version: 1, sort: [{ colId: 'score', direction: 'asc' }] },
            'api',
        );
        h.pipeline.applyStatePatch({ version: 1, quickFilter: '30' }, 'api');
        h.pipeline.setColumnVisibility('id', false, 'api');
        assert.equal(h.pipeline.getSelectionState().ranges, ranges);
        h.pipeline.applyStatePatch({ version: 1, quickFilter: '' }, 'api');
        h.pipeline.setColumnVisibility('id', true, 'api');
        assert.equal(h.pipeline.getSelectionState().ranges, ranges);
        h.pipeline.setRowData([{ id: 'new', score: 5 }, ...rows]);
        assert.deepEqual(h.pipeline.getSelectionState().ranges[0].rows, {
            kind: 'ids',
            rowIds: ['z', 'a'],
        });
    });

    test('direct coordinate select-all makes no eager reads, unavailable endpoints return false, refresh resets', () => {
        let reads = 0;
        const h = harness({
            selection: false,
            cells: { mode: 'range' },
            source: {
                getRowCount: () => 1_000_000,
                getRow: () => {
                    reads++;
                    return undefined;
                },
            },
        });
        const before = reads;
        h.pipeline.selectAllCells();
        assert.equal(reads, before);
        const range = h.pipeline.getSelectionState().ranges[0];
        assert.equal(range.rows.kind, 'sourceIntervals');
        assert.ok(JSON.stringify(range).length < 600);
        const state = h.pipeline.getSelectionState();
        assert.equal(
            h.pipeline.setCellRange(
                { row: { displayIndex: 0 }, colId: 'id' },
                { row: { displayIndex: 999_999 }, colId: 'score' },
            ),
            false,
        );
        assert.equal(h.pipeline.getSelectionState(), state);
        h.pipeline.refreshRows();
        assert.deepEqual(h.pipeline.getSelectionState().ranges, []);
    });

    test('removed stable anchors reconcile to surviving cohort; generated refresh clears ranges', () => {
        const h = harness({ cells: { mode: 'range' } });
        h.pipeline.setCellRange(
            { row: { displayIndex: 0 }, colId: 'id' },
            { row: { displayIndex: 2 }, colId: 'score' },
        );
        h.pipeline.setRowData(rows.slice(1));
        assert.deepEqual(h.pipeline.getSelectionState().ranges[0].rows, {
            kind: 'ids',
            rowIds: ['a', 'b'],
        });
        assert.equal(h.pipeline.getSelectionState().ranges[0].anchor.kind, 'id');
        const generated = harness({ generated: true, cells: { mode: 'range' } });
        generated.pipeline.setCellRange(
            { row: { displayIndex: 0 }, colId: 'id' },
            { row: { displayIndex: 2 }, colId: 'score' },
        );
        generated.pipeline.refreshRows();
        assert.deepEqual(generated.pipeline.getSelectionState().ranges, []);
    });
});

describe('Row selection command transactions', () => {
    test('header scoped toggle preserves unrelated hidden rows and caches callback-free summary', () => {
        const { pipeline, counts } = harness({
            selection: { mode: 'multiple', retainHiddenSelection: true },
        });
        pipeline.setRowSelected({ rowId: 'z' }, true);
        pipeline.applyStatePatch({ version: 1, quickFilter: 'a' }, 'api');
        const before = counts();
        const summary = pipeline.getRowSelectionSummary();
        assert.deepEqual(summary, { disabled: false, checked: false, mixed: false });
        assert.equal(pipeline.getRowSelectionSummary(), summary);
        assert.deepEqual(counts(), before);
        pipeline.toggleFilteredRowSelection();
        assert.deepEqual(pipeline.getSelectionState().rowIds, ['z', 'a']);
        assert.deepEqual(pipeline.getRowSelectionSummary(), {
            disabled: false,
            checked: true,
            mixed: false,
        });
        pipeline.toggleFilteredRowSelection();
        assert.deepEqual(pipeline.getSelectionState().rowIds, ['z']);
        assert.equal(counts().getters, before.getters);
    });

    test('header summary is mixed across filtered pages and bulk control is disabled for single/direct/empty', () => {
        const { pipeline } = harness();
        pipeline.applyStatePatch(
            {
                version: 1,
                pagination: { enabled: true, page: 0, pageSize: 1 },
            },
            'api',
        );
        pipeline.setRowSelected({ displayIndex: 0 }, true);
        assert.deepEqual(pipeline.getRowSelectionSummary(), {
            disabled: false,
            checked: false,
            mixed: true,
        });
        pipeline.toggleFilteredRowSelection();
        assert.deepEqual(pipeline.getSelectionState().rowIds, ['z', 'a', 'b']);
        assert.deepEqual(pipeline.getRowSelectionSummary(), {
            disabled: false,
            checked: true,
            mixed: false,
        });
        const single = harness({ selection: { mode: 'single' } }).pipeline;
        assert.equal(single.getRowSelectionSummary().disabled, true);
        assert.throws(() => single.toggleFilteredRowSelection(), /unsupported/i);
        const direct = harness({
            source: { getRowCount: (): number => 3, getRow: (index): Row => rows[index] },
        }).pipeline;
        assert.equal(direct.getRowSelectionSummary().disabled, true);
        assert.throws(() => direct.toggleFilteredRowSelection(), /unsupported/i);
        pipeline.applyStatePatch({ version: 1, quickFilter: 'absent' }, 'api');
        assert.equal(pipeline.getRowSelectionSummary().disabled, true);
    });

    test('UI click commits focus and selection once in the agreed event order', () => {
        const { pipeline, events, eventService } = harness();
        const before = pipeline.getVersions();
        eventService.addEventListener('selectionChanged', () => {
            assert.deepEqual(pipeline.getFocusPosition(), {
                kind: 'cell',
                displayIndex: 1,
                rowId: 'a',
                colId: 'id',
            });
        });
        assert.equal(pipeline.selectRowFromUi(1, 'id', 'replace'), true);
        assert.deepEqual(pipeline.getVersions(), {
            ...before,
            transactionVersion: 1,
            selectionVersion: 1,
            focusVersion: 1,
        });
        assert.deepEqual(events, ['selectionChanged', 'stateChanged']);
        // This harness's event recorder omits focusChanged; the typed listener still observes the committed batch.
        const sequence: string[] = [];
        for (const type of ['selectionChanged', 'focusChanged', 'stateChanged'] as const)
            eventService.addEventListener(type, () => sequence.push(type));
        pipeline.selectRowFromUi(1, 'id', 'toggle');
        assert.deepEqual(sequence, ['selectionChanged', 'stateChanged']);
        assert.deepEqual(pipeline.getSelectionState().rowIds, []);
    });

    test('UI row interval resolves in displayed order and keeps the original anchor', () => {
        const { pipeline } = harness();
        pipeline.applyStatePatch(
            { version: 1, sort: [{ colId: 'score', direction: 'asc' }] },
            'api',
        );
        pipeline.selectRowFromUi(0, 'id', 'replace');
        pipeline.selectRowFromUi(2, 'id', 'extend');
        assert.deepEqual(pipeline.getSelectionState().rowIds, ['z', 'a', 'b']);
        pipeline.selectRowFromUi(1, 'id', 'extend');
        assert.deepEqual(pipeline.getSelectionState().rowIds, ['a', 'b']);
    });
    test('row commands use source-ordered snapshots and interaction-only versions/events', () => {
        const { pipeline, events, counts, eventService } = harness();
        const before = counts();
        const versions = pipeline.getVersions();
        eventService.addEventListener('selectionChanged', (event) => {
            assert.equal(event.selection, pipeline.getSelectionState());
            assert.equal(
                pipeline.isRowSelected({ rowId: event.selection.rowIds[0] ?? 'missing' }),
                event.selection.rowIds.length > 0,
            );
            assert.equal(event.selectionVersion, pipeline.getVersions().selectionVersion);
            assert.equal(event.focusVersion, pipeline.getVersions().focusVersion);
            assert.throws(() => pipeline.clearRowSelection(), /event dispatch/);
        });
        assert.equal(pipeline.setRowSelected({ displayIndex: 2 }, true), true);
        assert.equal(pipeline.setRowSelected({ rowId: 'z' }, true), true);
        assert.deepEqual(pipeline.getSelectionState().rowIds, ['z', 'b']);
        assert.equal(pipeline.isRowSelected({ rowId: 'z' }), true);
        assert.equal(pipeline.isRowSelected({ rowId: 'missing' }), false);
        assert.deepEqual(events, [
            'selectionChanged',
            'stateChanged',
            'selectionChanged',
            'stateChanged',
        ]);
        assert.deepEqual(counts(), { ...before, schedules: before.schedules + 2 });
        assert.deepEqual(pipeline.getVersions(), {
            ...versions,
            transactionVersion: versions.transactionVersion + 2,
            selectionVersion: 2,
        });
        const snapshot = pipeline.getSelectionState();
        const after = pipeline.getVersions();
        const hooks = counts();
        events.length = 0;
        pipeline.setRowSelected({ rowId: 'z' }, true);
        assert.equal(pipeline.getSelectionState(), snapshot);
        assert.deepEqual(pipeline.getVersions(), after);
        assert.deepEqual(counts(), hooks);
        assert.deepEqual(events, []);
        pipeline.clearRowSelection();
        assert.deepEqual(pipeline.getSelectionState().rowIds, []);
        events.length = 0;
        pipeline.clearRowSelection();
        assert.deepEqual(events, []);
    });

    test('single replaces and select-all with more than one row rejects atomically', () => {
        const { pipeline, events } = harness({ selection: { mode: 'single' } });
        pipeline.setRowSelected({ displayIndex: 0 }, true);
        pipeline.setRowSelected({ displayIndex: 1 }, true);
        assert.deepEqual(pipeline.getSelectionState().rowIds, ['a']);
        const snapshot = pipeline.getSelectionState();
        const versions = pipeline.getVersions();
        events.length = 0;
        assert.throws(() => pipeline.selectAllRows(), /single/i);
        assert.equal(pipeline.getSelectionState(), snapshot);
        assert.deepEqual(pipeline.getVersions(), versions);
        assert.deepEqual(events, []);
    });

    test('client filtered/page/all scopes are one-time source-ordered sets across pages', () => {
        const { pipeline } = harness({
            selection: { mode: 'multiple', retainHiddenSelection: true },
        });
        pipeline.applyStatePatch(
            {
                version: 1,
                filters: { score: { type: 'number', operator: 'greaterThan', value: 10 } },
                sort: [{ colId: 'score', direction: 'asc' }],
                pagination: { enabled: true, page: 0, pageSize: 1 },
            },
            'api',
        );
        pipeline.selectAllRows();
        assert.deepEqual(pipeline.getSelectionState().rowIds, ['z', 'b']);
        pipeline.selectAllRows('page');
        assert.deepEqual(pipeline.getSelectionState().rowIds, ['b']);
        pipeline.selectAllRows('all');
        assert.deepEqual(pipeline.getSelectionState().rowIds, ['z', 'a', 'b']);
        pipeline.setRowData([...rows, { id: 'new', score: 40 }]);
        assert.deepEqual(pipeline.getSelectionState().rowIds, ['z', 'a', 'b']);
    });

    for (const retain of [false, true]) {
        test(`filter/page/quick-filter prune in the committing batch, retainHidden=${retain}`, () => {
            const { pipeline, events, eventService } = harness({
                selection: { mode: 'multiple', retainHiddenSelection: retain },
            });
            pipeline.selectAllRows();
            events.length = 0;
            eventService.addEventListener('paginationChanged', () => {
                assert.deepEqual(
                    pipeline.getSelectionState().rowIds,
                    retain ? ['z', 'a', 'b'] : ['z'],
                );
            });
            pipeline.applyStatePatch(
                { version: 1, pagination: { enabled: true, page: 0, pageSize: 1 } },
                'ui',
            );
            assert.deepEqual(
                events,
                retain
                    ? ['paginationChanged', 'stateChanged', 'modelUpdated']
                    : ['paginationChanged', 'selectionChanged', 'stateChanged', 'modelUpdated'],
            );
            const other = harness({
                selection: { mode: 'multiple', retainHiddenSelection: retain },
            });
            other.pipeline.selectAllRows();
            other.pipeline.applyStatePatch({ version: 1, quickFilter: 'a' }, 'api');
            assert.deepEqual(
                other.pipeline.getSelectionState().rowIds,
                retain ? ['z', 'a', 'b'] : ['a'],
            );
            const filtered = harness({
                selection: { mode: 'multiple', retainHiddenSelection: retain },
            });
            filtered.pipeline.selectAllRows();
            filtered.pipeline.applyStatePatch(
                {
                    version: 1,
                    filters: { score: { type: 'number', operator: 'lessThan', value: 20 } },
                },
                'api',
            );
            assert.deepEqual(
                filtered.pipeline.getSelectionState().rowIds,
                retain ? ['z', 'a', 'b'] : ['a'],
            );
        });
    }

    test('sort-induced page change prunes; column-only changes do not', () => {
        const { pipeline } = harness();
        pipeline.applyStatePatch(
            { version: 1, pagination: { enabled: true, page: 0, pageSize: 1 } },
            'api',
        );
        pipeline.setRowSelected({ displayIndex: 0 }, true);
        pipeline.setColumnVisibility('score', false, 'api');
        assert.deepEqual(pipeline.getSelectionState().rowIds, ['z']);
        pipeline.setColumnVisibility('score', true, 'api');
        pipeline.applyStatePatch(
            { version: 1, sort: [{ colId: 'score', direction: 'asc' }] },
            'api',
        );
        assert.deepEqual(pipeline.getSelectionState().rowIds, []);
    });

    test('presentation failure leaves rows, selection, versions and events untouched', () => {
        let fail = false;
        const { pipeline, events, counts } = harness({ failPresentation: () => fail });
        pipeline.selectAllRows();
        const snapshot = pipeline.getSelectionState();
        const versions = pipeline.getVersions();
        const model = pipeline.getRowModel();
        const hooks = counts();
        events.length = 0;
        fail = true;
        assert.throws(
            () =>
                pipeline.applyStatePatch(
                    { version: 1, pagination: { enabled: true, page: 0, pageSize: 1 } },
                    'api',
                ),
            /Geometry rejected/,
        );
        assert.equal(pipeline.getSelectionState(), snapshot);
        assert.deepEqual(pipeline.getVersions(), versions);
        assert.equal(pipeline.getRowModel(), model);
        assert.equal(model.getDisplayedRowCount(), 3);
        assert.deepEqual(counts(), hooks);
        assert.deepEqual(events, []);
    });

    test('replacement remaps stable IDs to source order and prunes removed IDs', () => {
        const { pipeline } = harness({
            selection: { mode: 'multiple', retainHiddenSelection: true },
        });
        pipeline.selectAllRows();
        pipeline.setRowData([rows[2], rows[0]]);
        assert.deepEqual(pipeline.getSelectionState().rowIds, ['b', 'z']);
        pipeline.refreshRows();
        assert.deepEqual(pipeline.getSelectionState().rowIds, ['b', 'z']);
    });

    test('moving one selected stable ID in replacement does not emit a selection change', () => {
        const { pipeline, events } = harness();
        pipeline.setRowSelected({ rowId: 'z' }, true);
        const snapshot = pipeline.getSelectionState();
        const before = pipeline.getVersions().selectionVersion;
        events.length = 0;
        pipeline.setRowData([{ id: 'new', score: 40 }, ...rows]);
        assert.equal(pipeline.getSelectionState(), snapshot);
        assert.equal(pipeline.getVersions().selectionVersion, before);
        assert.deepEqual(events, ['modelUpdated']);
        assert.equal(pipeline.isRowSelected({ displayIndex: 1 }), true);
        pipeline.setRowSelected({ displayIndex: 1 }, false);
        assert.deepEqual(pipeline.getSelectionState().rowIds, []);
    });

    test('generated ID membership resets on refresh/replacement and changes epoch', () => {
        const { pipeline } = harness({ generated: true });
        pipeline.selectAllRows();
        const previous = pipeline.getSelectionState();
        pipeline.refreshRows();
        assert.deepEqual(pipeline.getSelectionState().rowIds, []);
        assert.notDeepEqual(pipeline.getSelectionState().rowIdentity, previous.rowIdentity);
        pipeline.selectAllRows();
        pipeline.setRowData(rows);
        assert.deepEqual(pipeline.getSelectionState().rowIds, []);
    });

    test('available direct rows are bounded, unavailable rows return false and bulk is unsupported', () => {
        let reads = 0;
        const source: RowSource<Row> = {
            getRowCount: () => 1_000_000,
            getRow: (index) => {
                reads++;
                return index < rows.length ? rows[index] : undefined;
            },
        };
        const { pipeline, events } = harness({ source });
        assert.equal(pipeline.setRowSelected({ displayIndex: 1 }, true), true);
        assert.equal(pipeline.setRowSelected({ displayIndex: 999 }, true), false);
        assert.equal(pipeline.isRowSelected({ displayIndex: 999 }), false);
        assert.deepEqual(pipeline.getSelectionState().rowIds, ['a']);
        const before = reads;
        events.length = 0;
        assert.throws(() => pipeline.selectAllRows(), /direct|unsupported/i);
        assert.equal(reads, before);
        assert.deepEqual(events, []);
        pipeline.refreshRows();
        assert.deepEqual(pipeline.getSelectionState().rowIds, []);
        assert.ok(reads < 10);
    });

    test('disabled selection has no eager identity work and does not schedule changes', () => {
        const { pipeline, counts, events } = harness({ selection: false });
        assert.equal(counts().identities, 0);
        assert.deepEqual(pipeline.getSelectionState().rowIds, []);
        assert.equal(pipeline.isRowSelected({ displayIndex: 1 }), false);
        pipeline.clearRowSelection();
        assert.throws(() => pipeline.setRowSelected({ displayIndex: 0 }, true), /disabled/i);
        assert.throws(() => pipeline.selectAllRows(), /disabled/i);
        assert.deepEqual(counts(), { getters: 0, identities: 0, schedules: 0 });
        assert.deepEqual(events, []);
    });

    test('invalid input and guarded nested commands cannot publish or schedule', () => {
        const { pipeline, events } = harness();
        const state = pipeline.getSelectionState();
        const versions = pipeline.getVersions();
        assert.throws(
            () => pipeline.setRowSelected({ displayIndex: 0 }, 'yes' as unknown as boolean),
            /boolean/i,
        );
        assert.throws(() => pipeline.selectAllRows('bad' as 'page'), /scope/i);
        assert.throws(() => pipeline.setRowSelected({ displayIndex: -1 }, true));
        pipeline.runValueProcessing(() =>
            assert.throws(() => pipeline.clearRowSelection(), /value processing/),
        );
        pipeline.runMenuProvider(() =>
            assert.throws(() => pipeline.selectAllRows(), /menu provider/),
        );
        assert.equal(pipeline.getSelectionState(), state);
        assert.deepEqual(pipeline.getVersions(), versions);
        assert.deepEqual(events, []);
    });

    test('all listeners see committed selection even when an earlier listener fails', () => {
        const { pipeline, eventService, events } = harness();
        eventService.addEventListener('selectionChanged', () => {
            throw new Error('Listener failed');
        });
        eventService.addEventListener('stateChanged', () =>
            assert.deepEqual(pipeline.getSelectionState().rowIds, ['z']),
        );
        assert.throws(() => pipeline.setRowSelected({ displayIndex: 0 }, true), AggregateError);
        assert.deepEqual(events, ['selectionChanged', 'stateChanged']);
        assert.deepEqual(pipeline.getSelectionState().rowIds, ['z']);
        pipeline.destroy();
        assert.deepEqual(pipeline.getSelectionState().rowIds, []);
        assert.throws(() => pipeline.clearRowSelection(), /destroyed/i);
    });
});
