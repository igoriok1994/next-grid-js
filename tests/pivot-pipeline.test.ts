import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GridCommandPipeline } from '../src/grid/GridCommandPipeline.ts';
import { GridStateModel } from '../src/grid/GridStateModel.ts';
import { GridEventService } from '../src/grid/GridEventService.ts';
import { ColumnModel } from '../src/model/ColumnModel.ts';
import { ClientSideRowModel } from '../src/model/RowModel.ts';
import { ValueService } from '../src/model/ValueService.ts';
import type { GridEventType, PivotOptions } from '../src/types';
import { normalizePivotRuntime } from '../src/grid/GridPivotState.ts';
import type { GridCommandPipelineOptions } from '../src/grid/GridCommandPipeline';
import { PIVOT_FEATURE } from './fixtures/pivotFeature.ts';
import { GROUPING_FEATURE } from './fixtures/groupingFeature.ts';

interface Row {
    id: string;
    group: string;
    key: string;
    amount: number;
}
const rows: readonly Row[] = [
    { id: 'a', group: 'A', key: 'x', amount: 2 },
    { id: 'b', group: 'A', key: 'y', amount: 4 },
    { id: 'c', group: 'B', key: 'x', amount: 8 },
];
export const config: Readonly<PivotOptions> = {
    pivotColumns: ['key'],
    rowGroupColumns: ['group'],
    measures: [{ measureId: 'sum', colId: 'amount', aggFunc: 'sum' }],
    columnTotals: true,
};
function harness(options: Partial<GridCommandPipelineOptions<Row>> = {}): {
    pipeline: GridCommandPipeline<Row>;
    columns: ColumnModel<Row>;
    events: GridEventType[];
    setFailure: (value: boolean) => void;
    resets: () => number;
} {
    const columns = new ColumnModel<Row>([
        { key: 'id' },
        { key: 'group', isFilterable: true },
        { key: 'key' },
        { key: 'amount', isEditable: true, isSortable: true },
    ]);
    const state = new GridStateModel(undefined, (id) => columns.hasColumn(id));
    const service = new GridEventService();
    const events: GridEventType[] = [];
    for (const type of [
        'pivotChanged',
        'columnStateChanged',
        'stateChanged',
        'modelUpdated',
        'rowDataChanged',
        'historyChanged',
        'cellValuesChanged',
    ] as const)
        service.addEventListener(type, () => events.push(type));
    let fail = false;
    let resets = 0;
    const pipeline = new GridCommandPipeline<Row>({
        grouping: GROUPING_FEATURE,
        pivot: PIVOT_FEATURE,
        rowModel: new ClientSideRowModel(rows),
        columnModel: columns,
        stateModel: state,
        valueService: new ValueService(),
        eventService: service,
        rowIdGetter: (row): string => row.id,
        rowSelection: { mode: 'multiple' },
        cellSelection: { mode: 'range' },
        history: {},
        ...options,
        hooks: {
            resetScrollTop: (): void => {
                resets++;
            },
            scheduleRender: (): void => {},
            updatePresentation: (): void => {},
            canFocus: (): boolean => true,
            focusDom: (): void => {},
            ensureVisible: (): boolean => true,
            captureColumnContext: (): import('../src/model/ColumnLayout').ColumnLayoutContext => ({
                availableWidth: 1000,
                minCenterWidth: 80,
                isMeasurable: true,
                direction: 'ltr',
            }),
            preparePresentation: (): (() => void) => {
                if (fail) throw new Error('late presentation preparation');
                return (): void => {};
            },
        },
    });
    pipeline.initialize();
    return {
        pipeline,
        columns,
        events,
        setFailure: (value: boolean): void => {
            fail = value;
        },
        resets: (): number => resets,
    };
}

test('client pivot exit honors explicit null focus and restores omitted focus', () => {
    for (const [clear, activeFocus] of [
        [true, 'result'],
        [true, 'header'],
        [true, 'none'],
        [false, 'result'],
    ] as const) {
        const h = harness();
        try {
            assert.equal(h.pipeline.setFocusedHeader('amount'), true);
            h.pipeline.setPivot(config);
            const view = h.pipeline.getPivotView()!;
            assert.equal(
                h.pipeline.setFocusedPivotCell({
                    row: view.getDisplayedRowNode(0)!.address,
                    column: {
                        kind: 'pivotColumn',
                        schemaKey: view.kernel.schema.schemaKey,
                        colId: view.kernel.schema.columns[0].colId,
                    },
                }),
                true,
            );
            if (activeFocus === 'header')
                h.pipeline.setFocusedHeader(view.kernel.schema.columns[0].colId);
            else if (activeFocus === 'none') h.pipeline.setFocusedPivotCell(null);
            if (clear)
                h.pipeline.applyStatePatch(
                    { version: 5, pivot: { enabled: false }, focus: null },
                    'stateRestore',
                );
            else h.pipeline.setPivot(false);
            assert.deepEqual(
                h.pipeline.getFocusPosition(),
                clear ? null : { kind: 'header', colId: 'amount' },
            );
        } finally {
            h.pipeline.destroy();
        }
    }
});

test('result expansion and sorting preserve scroll while authored page changes still reset it', () => {
    const h = harness();
    h.pipeline.setPivot({ ...config, groupTotals: true });
    const before = h.resets();
    h.pipeline.expandAllGroups();
    h.pipeline.applyStatePatch(
        {
            version: 1,
            sort: [
                {
                    colId: h.pipeline.getPivotView()!.kernel.schema.columns[0].colId,
                    direction: 'desc',
                },
            ],
        },
        'api',
    );
    assert.equal(h.resets(), before);
    h.pipeline.applyStatePatch(
        { version: 1, pagination: { enabled: true, page: 1, pageSize: 1 } },
        'api',
    );
    assert.equal(h.resets(), before + 1);
    h.pipeline.setPivot(false);
    assert.equal(h.resets(), before + 2);
    h.pipeline.destroy();
});

test('actual pivot command captures source once, publishes one event sequence and exits to retained source layout/sort', () => {
    const h = harness();
    h.pipeline.setColumnWidth('amount', 210, 'api');
    h.pipeline.applyStatePatch(
        { version: 1, sort: [{ colId: 'amount', direction: 'desc' }] },
        'api',
    );
    h.pipeline.setRowSelected({ rowId: 'a' }, true);
    const before = h.pipeline.getState();
    h.events.length = 0;
    h.pipeline.setPivot(config);
    assert.equal(h.pipeline.getPivotCounts()!.pageRows, 3);
    assert.equal(h.pipeline.getDisplayedRowNode(0), undefined);
    assert.ok(h.pipeline.getDisplayedPivotNode(0));
    assert.deepEqual(h.events, [
        'columnStateChanged',
        'pivotChanged',
        'stateChanged',
        'modelUpdated',
    ]);
    const suspended = h.pipeline.getState().suspended;
    assert.deepEqual(suspended!.columns, before.columns);
    assert.deepEqual(suspended!.sort, before.sort);
    h.pipeline.setPivot({ ...config, rowTotals: true });
    assert.equal(h.pipeline.getState().suspended, suspended);
    h.pipeline.setPivot(false);
    assert.equal(h.pipeline.getPivotCounts(), null);
    assert.deepEqual(h.pipeline.getState().columns, before.columns);
    assert.deepEqual(h.pipeline.getState().sort, before.sort);
    assert.deepEqual(h.pipeline.getSelectionState().rowIds, ['a']);
    h.pipeline.destroy();
});

test('source filters remain live and page-only/result sort commands reuse the accepted aggregate kernel', () => {
    let keys = 0;
    const h = harness({
        pivotRuntime: normalizePivotRuntime<Row>({
            pivotKeyGetter: ({ value }: { value: unknown }) => {
                keys++;
                return typeof value === 'string' ? value : null;
            },
        }),
    });
    h.pipeline.setPivot(config);
    const kernel = h.pipeline.getPivotView()!.kernel;
    const before = keys;
    h.pipeline.applyStatePatch(
        { version: 1, pagination: { enabled: true, page: 1, pageSize: 1 } },
        'api',
    );
    assert.equal(h.pipeline.getPivotView()!.kernel, kernel);
    h.pipeline.applyStatePatch(
        { version: 1, sort: [{ colId: kernel.schema.columns[0].colId, direction: 'desc' }] },
        'api',
    );
    assert.equal(h.pipeline.getPivotView()!.kernel, kernel);
    assert.equal(keys, before);
    h.pipeline.applyStatePatch(
        { version: 1, filters: { group: { type: 'text', operator: 'equals', value: 'B' } } },
        'api',
    );
    assert.notEqual(h.pipeline.getPivotView()!.kernel, kernel);
    assert.equal(h.pipeline.getPivotCounts()!.matchingRows, 1);
    assert.equal(h.pipeline.getPivotCounts()!.resultColumns, 2);
    h.pipeline.setPivot(false);
    assert.equal(h.pipeline.getRowModel().getTotalRowCount(), 1);
    h.pipeline.destroy();
});

test('pivot synthetic heights are prepared with honest result nodes and reject invalid heights atomically', () => {
    let invalid = false;
    const seen: string[] = [];
    const h = harness({
        rowHeights: {
            estimate: 26,
            minHeight: 8,
            maxHeight: 100,
            getHeight: (params) => {
                if (params.kind !== 'synthetic' || params.node.kind !== 'pivotResult')
                    return undefined;
                assert.equal('data' in params, false);
                assert.equal('sourceIndex' in params, false);
                seen.push(params.node.nodeId);
                return invalid
                    ? 0
                    : params.node.address.key.totalKind === 'grandTotal'
                      ? 37.5
                      : 29.25;
            },
        },
    });
    h.pipeline.setPivot(config);
    assert.equal(seen.length, 3);
    assert.equal(h.pipeline.getPivotView()!.getRowGeometry().totalHeight, 96);
    const before = h.pipeline.getState();
    invalid = true;
    assert.throws(() => h.pipeline.setPivot({ ...config, rowTotals: true }), /height/i);
    assert.deepEqual(h.pipeline.getState(), before);
    h.pipeline.destroy();
});

test('supplied pins suspend and restore while explicit pivot totals move before pagination without fake hierarchy handles', () => {
    const h = harness({
        pinnedRows: { top: [{ id: 'supplied', data: rows[0] }] },
        pinnedTotals: { grand: 'bottom', placement: 'move' },
    });
    h.pipeline.setPivot(config);
    assert.equal(h.pipeline.getPinnedRowsSnapshot()!.top.rows.length, 0);
    assert.equal(h.pipeline.getPinnedRows('top').length, 1);
    const total = h.pipeline.getPinnedRowsSnapshot()!.bottom.rows[0];
    assert.equal(total.kind, 'pivotTotal');
    assert.equal('handle' in total, false);
    assert.equal(h.pipeline.getPivotCounts()!.visibleResultRows, 3);
    assert.equal(h.pipeline.getPivotCounts()!.bodyRows, 2);
    h.pipeline.setPivot(false);
    assert.equal(h.pipeline.getPinnedRowsSnapshot()!.top.rows.length, 1);
    h.pipeline.setPivot(config);
    h.pipeline.clearPinnedRows();
    assert.equal(h.pipeline.getPivotCounts()!.bodyRows, 3);
    h.pipeline.setPivot(false);
    assert.equal(h.pipeline.getPinnedRows('top').length, 0);
    h.pipeline.destroy();
});

test('pivot source transactions and history rebuild atomically and late failure preserves source/history/view/versions/events', () => {
    const h = harness();
    h.pipeline.setPivot(config);
    h.events.length = 0;
    const source = h.pipeline.getRowModel();
    const state = h.pipeline.getState();
    const versions = h.pipeline.getVersions();
    const history = h.pipeline.getHistoryState();
    h.setFailure(true);
    assert.throws(
        () =>
            h.pipeline.applyRowTransaction({
                update: [{ rowId: 'a', data: { ...rows[0], key: 'z' } }],
            }),
        /late presentation/,
    );
    assert.equal(h.pipeline.getRowModel(), source);
    assert.deepEqual(h.pipeline.getState(), state);
    assert.deepEqual(h.pipeline.getVersions(), versions);
    assert.deepEqual(h.pipeline.getHistoryState(), history);
    assert.deepEqual(h.events, []);
    h.setFailure(false);
    h.pipeline.applyRowTransaction({ update: [{ rowId: 'a', data: { ...rows[0], key: 'z' } }] });
    assert.equal(h.pipeline.getPivotCounts()!.resultColumns, 3);
    assert.equal(h.pipeline.undo().status, 'applied');
    assert.equal(h.pipeline.getPivotCounts()!.resultColumns, 2);
    assert.equal(h.pipeline.redo().status, 'applied');
    assert.equal(h.pipeline.getPivotCounts()!.resultColumns, 3);
    h.pipeline.setPivot(false);
    assert.equal(h.pipeline.getRowModel().getSourceRow(0)!.key, 'z');
    h.pipeline.destroy();
});

test('same config and limit no-ops, limits reject accepted overflow and source replacement changes result epoch', () => {
    const h = harness();
    h.pipeline.setPivot(config);
    const before = h.pipeline.getVersions();
    h.events.length = 0;
    h.pipeline.setPivot(config);
    assert.deepEqual(h.pipeline.getVersions(), before);
    assert.equal(h.pipeline.setPivotColumnLimit(256), false);
    assert.throws(() => h.pipeline.setPivotColumnLimit(1), /limit/);
    assert.equal(h.pipeline.setPivotColumnLimit(512), true);
    assert.deepEqual(h.events, []);
    const address = h.pipeline.getDisplayedPivotNode(0)!.address;
    h.pipeline.setRowData(rows.slice(0, 1));
    assert.notEqual(
        h.pipeline.getDisplayedPivotNode(0)!.address.key.dataEpoch,
        address.key.dataEpoch,
    );
    assert.throws(() => h.pipeline.setRowGrouping({ columns: ['group'] }), /pivot/i);
    h.pipeline.destroy();
});

test('v5 JSON restore admits the full pivot snapshot atomically and rejects a late incompatible source suspension', () => {
    const h = harness();
    h.pipeline.setPivot({ ...config, groupTotals: true });
    h.pipeline.expandAllGroups();
    const id = h.pipeline.getPivotView()!.kernel.schema.columns[0].colId;
    h.pipeline.setColumnWidth(id, 230, 'api');
    const saved = JSON.parse(JSON.stringify(h.pipeline.getState())) as ReturnType<
        typeof h.pipeline.getState
    >;
    h.pipeline.setPivot(false);
    h.pipeline.applyStatePatch(saved, 'stateRestore');
    assert.deepEqual(h.pipeline.getState(), saved);
    assert.equal(JSON.stringify(saved).includes('pivotColumnLimit'), false);
    const before = h.pipeline.getState();
    const versions = h.pipeline.getVersions();
    h.events.length = 0;
    const invalid = {
        ...saved,
        suspended: { ...saved.suspended!, columns: { version: 1 as const, columns: [] } },
    };
    assert.throws(() => h.pipeline.applyStatePatch(invalid, 'stateRestore'), /column/i);
    assert.deepEqual(h.pipeline.getState(), before);
    assert.deepEqual(h.pipeline.getVersions(), versions);
    assert.deepEqual(h.events, []);
    h.pipeline.destroy();
});

test('source removal during pivot prunes the once-suspended interaction instead of blocking exit', () => {
    const h = harness();
    h.pipeline.setRowSelected({ rowId: 'a' }, true);
    h.pipeline.setFocusedCell({ row: { rowId: 'a' }, colId: 'amount' });
    h.pipeline.setPivot(config);
    const suspended = h.pipeline.getState().suspended;
    h.pipeline.applyRowTransaction({ remove: ['a'] });
    assert.equal(h.pipeline.getState().suspended?.columns, suspended?.columns);
    assert.deepEqual(h.pipeline.getState().suspended?.selection.rowIds, []);
    h.pipeline.setPivot(false);
    assert.deepEqual(h.pipeline.getSelectionState().rowIds, []);
    assert.equal(h.pipeline.getFocusPosition(), null);
    assert.equal(h.pipeline.getRowModel().getSourceRowCount(), 2);
    h.pipeline.destroy();
});

test('a full pivot restore prepares retained source hierarchy separately from result grouping', () => {
    const h = harness();
    h.pipeline.setRowGrouping({ columns: ['group'] });
    h.pipeline.setPivot(config);
    const saved = h.pipeline.getState();
    if (saved.hierarchy.mode === 'flat') assert.fail('Expected retained grouping');
    const restored = { ...saved, hierarchy: { ...saved.hierarchy, columns: ['key'] } };
    h.pipeline.applyStatePatch(restored, 'stateRestore');
    const active = h.pipeline.getState();
    assert.ok(active.hierarchy.mode === 'group');
    assert.deepEqual(active.hierarchy.columns, ['key']);
    assert.ok(active.pivot.enabled);
    assert.deepEqual(active.pivot.rowGroupColumns, ['group']);
    h.pipeline.setPivot(false);
    assert.deepEqual(h.pipeline.getGroupingState(), restored.hierarchy);
    assert.ok(h.pipeline.getDisplayedRowNode(0));
    h.pipeline.destroy();
});

test('a full pivot restore can remove retained hierarchy columns without publishing a source view', () => {
    const h = harness();
    const sourceColumns = h.pipeline.getState().columns;
    h.pipeline.setRowGrouping({ columns: ['group'] });
    h.pipeline.setPivot(config);
    const saved = h.pipeline.getState();
    h.pipeline.applyStatePatch(
        {
            ...saved,
            hierarchy: { mode: 'flat' },
            suspended: { ...saved.suspended!, columns: sourceColumns },
        },
        'stateRestore',
    );
    assert.equal(h.pipeline.getGroupingState().mode, 'flat');
    assert.ok(h.pipeline.getPivotState().enabled);
    h.pipeline.setPivot(false);
    assert.deepEqual(h.pipeline.getState().columns, sourceColumns);
    assert.equal(h.pipeline.getDisplayedRowNode(0), undefined);
    assert.equal(h.pipeline.getRowModel().getDisplayedRowCount(), rows.length);
    h.pipeline.destroy();
});

test('removed source IDs cannot resurrect suspended selection when re-added during pivot', () => {
    const h = harness();
    h.pipeline.setRowSelected({ rowId: 'a' }, true);
    h.pipeline.setFocusedCell({ row: { rowId: 'a' }, colId: 'amount' });
    h.pipeline.setPivot(config);
    h.pipeline.applyRowTransaction({ remove: ['a'] });
    h.pipeline.applyRowTransaction({ add: [{ id: 'a', group: 'A', key: 'x', amount: 99 }] });
    h.pipeline.setPivot(false);
    assert.deepEqual(h.pipeline.getSelectionState().rowIds, []);
    assert.equal(h.pipeline.getFocusPosition(), null);
    h.pipeline.destroy();
});
