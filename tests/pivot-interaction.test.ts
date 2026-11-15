import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GridCommandPipeline } from '../src/grid/GridCommandPipeline.ts';
import { GridStateModel } from '../src/grid/GridStateModel.ts';
import { GridEventService } from '../src/grid/GridEventService.ts';
import { ColumnModel } from '../src/model/ColumnModel.ts';
import { ClientSideRowModel } from '../src/model/RowModel.ts';
import { ValueService } from '../src/model/ValueService.ts';
import { normalizePivotRuntime } from '../src/grid/GridPivotState.ts';
import type { PivotResultCellAddress } from '../src/types';

interface Row {
    id: string;
    key: string;
    group: string;
    amount: number;
}
function harness(): {
    pipeline: GridCommandPipeline<Row>;
    columns: ColumnModel<Row>;
    formats: () => number;
} {
    let formats = 0;
    const columns = new ColumnModel<Row>([
        { key: 'key' },
        { key: 'group' },
        {
            key: 'amount',
            isEditable: true,
            formatter: (): never => {
                formats++;
                throw new Error('source formatter');
            },
        },
    ]);
    const pipeline = new GridCommandPipeline<Row>({
        rowModel: new ClientSideRowModel([
            { id: 'a', key: 'x', group: 'A', amount: 2 },
            { id: 'b', key: 'y', group: 'B', amount: 4 },
        ]),
        rowIdGetter: (row): string => row.id,
        columnModel: columns,
        stateModel: new GridStateModel(undefined, (id) => columns.hasColumn(id)),
        valueService: new ValueService(),
        eventService: new GridEventService(),
        cellSelection: { mode: 'range', maxRanges: 2 },
        pivotRuntime: normalizePivotRuntime<Row>({
            pivotValueFormatter: ({ value }: { value: unknown }): string => `$${String(value)}`,
        }),
        hooks: {
            captureColumnContext: (): import('../src/model/ColumnLayout').ColumnLayoutContext => ({
                availableWidth: 800,
                minCenterWidth: 80,
                isMeasurable: true,
                direction: 'ltr',
            }),
            scheduleRender: (): void => {},
            resetScrollTop: (): void => {},
            updatePresentation: (): void => {},
            canFocus: (): boolean => true,
            focusDom: (): void => {},
            ensureVisible: (): boolean => true,
        },
    });
    pipeline.initialize();
    pipeline.setPivot({
        pivotColumns: ['key'],
        rowGroupColumns: ['group'],
        measures: [{ measureId: 'sum', colId: 'amount', aggFunc: 'sum' }],
        groupTotals: true,
        columnTotals: true,
    });
    return { pipeline, columns, formats: (): number => formats };
}

test('pivot focus/ranges use result addresses, expansion reconciles focus and source mutation addresses remain distinct', () => {
    const h = harness();
    const view = h.pipeline.getPivotView()!;
    const column = {
        kind: 'pivotColumn',
        schemaKey: view.kernel.schema.schemaKey,
        colId: JSON.stringify(['pivotGroup', view.kernel.schema.schemaKey]),
    } as const;
    const first = { row: view.getRowAddress(0)!, column };
    const last = {
        row: view.getRowAddress(2)!,
        column: { ...column, colId: view.kernel.schema.columns[1].colId },
    };
    assert.equal(h.pipeline.setFocusedPivotCell(first), true);
    assert.deepEqual(h.pipeline.getFocusPosition(), { kind: 'pivotResult', cell: first });
    assert.equal(h.pipeline.setPivotCellRange(first, last), true);
    assert.equal(h.pipeline.getActiveSelectionState().version, 3);
    const state = h.pipeline.getActiveSelectionState();
    assert.ok(state.version === 3);
    assert.equal(state.ranges[0].rows.length, 3);
    assert.equal(state.ranges[0].columns.length, 3);
    assert.equal(
        h.pipeline.getPivotClipboardText(true, 100, 1000),
        'A\t2\t0\r\nB\t0\t4\r\nGrand total\t2\t4',
    );
    assert.equal(
        h.pipeline.getPivotClipboardText(false, 100, 1000),
        'A\t$2\t$0\r\nB\t$0\t$4\r\nGrand total\t$2\t$4',
    );
    assert.equal(h.formats(), 0);
    assert.equal(h.pipeline.startEditing({ row: { displayIndex: 0 }, colId: 'amount' }), false);
    assert.equal(h.pipeline.setFocusedCell({ row: { rowId: 'a' }, colId: 'amount' }), false);
    assert.equal(h.pipeline.setRowSelected({ rowId: 'a' }, true), false);
    assert.equal(h.pipeline.setPivotGroupExpanded(first.row, true), true);
    assert.equal(h.pipeline.getActiveSelectionState().ranges.length, 1);
    h.pipeline.clearSelection();
    assert.equal(h.pipeline.getActiveSelectionState().ranges.length, 0);
    h.pipeline.destroy();
});

test('result selection enforces range bounds and prunes removed columns or off-page rows without resurrection', () => {
    const h = harness();
    const view = h.pipeline.getPivotView()!;
    const cell = (row: number, col: number): PivotResultCellAddress => ({
        row: view.getRowAddress(row)!,
        column: {
            kind: 'pivotColumn' as const,
            schemaKey: view.kernel.schema.schemaKey,
            colId: view.kernel.schema.columns[col].colId,
        },
    });
    assert.equal(h.pipeline.setPivotCellRange(cell(0, 0), cell(0, 0)), true);
    assert.equal(h.pipeline.setPivotCellRange(cell(1, 1), cell(1, 1), true), true);
    assert.throws(() => h.pipeline.setPivotCellRange(cell(2, 0), cell(2, 0), true), /range limit/i);
    h.pipeline.applyStatePatch(
        { version: 1, pagination: { enabled: true, page: 2, pageSize: 1 } },
        'api',
    );
    assert.equal(h.pipeline.getActiveSelectionState().ranges.length, 0);
    h.pipeline.applyStatePatch(
        { version: 1, pagination: { enabled: false, page: 0, pageSize: 1 } },
        'api',
    );
    assert.equal(h.pipeline.getActiveSelectionState().ranges.length, 0);
    h.pipeline.destroy();
});
