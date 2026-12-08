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
import { PIVOT_FEATURE } from './fixtures/pivotFeature.ts';

interface Row {
    id: string;
    key: string;
    group: string;
    amount: number;
}
function harness(
    rowData: readonly Row[] = [
        { id: 'a', key: 'x', group: 'A', amount: 2 },
        { id: 'b', key: 'y', group: 'B', amount: 4 },
    ],
): {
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
        pivot: PIVOT_FEATURE,
        rowModel: new ClientSideRowModel(rowData),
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

test('pivot copy places overlapping selections in display order and leaves unselected cells blank', (t) => {
    const { pipeline } = harness();
    t.after(() => pipeline.destroy());
    const view = pipeline.getPivotView()!;
    const cell = (rank: number, colId: string): PivotResultCellAddress => ({
        row: view.getRowAddress(rank)!,
        column: { kind: 'pivotColumn', schemaKey: view.kernel.schema.schemaKey, colId },
    });
    const group = JSON.stringify(['pivotGroup', view.kernel.schema.schemaKey]);
    const [firstValue, secondValue] = view.kernel.schema.columns;

    assert.ok(pipeline.setPivotCellRange(cell(2, secondValue.colId), cell(1, firstValue.colId)));
    assert.ok(pipeline.setPivotCellRange(cell(1, firstValue.colId), cell(0, group), true));
    assert.equal(pipeline.getPivotClipboardText(true, 9, 1000), 'A\t2\t\r\nB\t0\t4\r\n\t2\t4');
    assert.throws(() => pipeline.getPivotClipboardText(true, 8, 1000), /clipboard cell limit/i);
    assert.throws(() => pipeline.getPivotClipboardText(true, 9, 4), /TSV text limit/i);
});

test('pivot copy resolves selected rows once for a 256-row, ten-column range', (t) => {
    const rowCount = 256;
    const columnCount = 10;
    const { pipeline } = harness(
        Array.from({ length: rowCount }, (_, index) => ({
            id: String(index),
            group: String(index).padStart(3, '0'),
            key: String(index % columnCount),
            amount: 1,
        })),
    );
    t.after(() => pipeline.destroy());
    const view = pipeline.getPivotView()!;
    const cell = (rank: number, column: number): PivotResultCellAddress => ({
        row: view.getRowAddress(rank)!,
        column: {
            kind: 'pivotColumn',
            schemaKey: view.kernel.schema.schemaKey,
            colId: view.kernel.schema.columns[column].colId,
        },
    });
    assert.ok(pipeline.setPivotCellRange(cell(0, 0), cell(rowCount - 1, columnCount - 1)));
    const readAddress = t.mock.method(view, 'getRowAddress');
    const resolveRank = t.mock.method(view, 'getDisplayIndex');

    const copiedRows = pipeline
        .getPivotClipboardText(true, rowCount * columnCount, 10_000)!
        .split('\r\n');
    assert.equal(copiedRows.length, rowCount);
    assert.ok(copiedRows.every((row) => row.split('\t').length === columnCount));
    assert.equal(resolveRank.mock.callCount(), rowCount);
    assert.ok(
        readAddress.mock.callCount() <= rowCount,
        'Each output row needs at most one address read',
    );
});
