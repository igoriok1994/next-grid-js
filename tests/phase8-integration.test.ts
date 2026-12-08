import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GridCommandPipeline } from '../src/grid/GridCommandPipeline.ts';
import { GridStateModel } from '../src/grid/GridStateModel.ts';
import { GridEventService } from '../src/grid/GridEventService.ts';
import { normalizePivotRuntime } from '../src/grid/GridPivotState.ts';
import { ColumnModel } from '../src/model/ColumnModel.ts';
import { ClientSideRowModel } from '../src/model/RowModel.ts';
import { ValueService } from '../src/model/ValueService.ts';
import type { CellSpan, GridEventType } from '../src/types.ts';
import { PIVOT_FEATURE } from './fixtures/pivotFeature.ts';
import { SPANS_FEATURE } from './fixtures/spansFeature.ts';

interface Row {
    id: string;
    team: string;
    value: number;
}

function fixture(): {
    pipeline: GridCommandPipeline<Row>;
    trace: GridEventType[];
    span: CellSpan;
    fail: () => void;
    failAggregate: () => void;
} {
    const columns = new ColumnModel<Row>([
        { key: 'id', pinned: 'start' },
        { key: 'team', isFilterable: true },
        { key: 'value', isSortable: true, isEditable: true },
    ]);
    const events = new GridEventService();
    const trace: GridEventType[] = [];
    for (const type of [
        'columnStateChanged',
        'cellSpansChanged',
        'sortChanged',
        'filterChanged',
        'paginationChanged',
        'selectionChanged',
        'focusChanged',
        'stateChanged',
        'modelUpdated',
    ] as const)
        events.addEventListener(type, () => trace.push(type));
    let fail = false;
    let failAggregation = false;
    const pipeline = new GridCommandPipeline({
        spans: SPANS_FEATURE,
        pivot: PIVOT_FEATURE,
        columnModel: columns,
        rowModel: new ClientSideRowModel<Row>([
            { id: 'a', team: 'North', value: 2 },
            { id: 'b', team: 'North', value: 1 },
            { id: 'c', team: 'South', value: 3 },
        ]),
        rowIdentity: {
            kind: 'getter',
            sourceProvided: false,
            getRowId: (row: Row): string => row.id,
        },
        stateModel: new GridStateModel(undefined, (id) => columns.hasColumn(id)),
        valueService: new ValueService<Row>(),
        eventService: events,
        rowSelection: { mode: 'multiple' },
        cellSelection: { mode: 'range' },
        history: {},
        pivotRuntime: normalizePivotRuntime<Row>({
            pivotAggregateFunctions: {
                guarded: {
                    compute: (): number => {
                        if (failAggregation) throw new Error('WP11 aggregate failure');
                        return 0;
                    },
                },
            },
        }),
        hooks: {
            resetScrollTop(): void {},
            updatePresentation(): void {},
            scheduleRender(): void {},
            canFocus: (): boolean => true,
            preparePresentation: () => {
                if (fail) throw new Error('WP11 late geometry failure');
                return (): void => {};
            },
        },
    });
    pipeline.initialize();
    const span: CellSpan = {
        spanId: 'ab',
        rows: [{ rowId: 'a' }, { rowId: 'b' }],
        colIds: ['team', 'value'],
        anchor: { row: { rowId: 'a' }, colId: 'team' },
    };
    return {
        pipeline,
        trace,
        span,
        fail: (): void => {
            fail = true;
        },
        failAggregate: (): void => {
            failAggregation = true;
        },
    };
}

test('WP11 late custom aggregate failure rolls a saved pivot restore back to accepted source state', () => {
    const h = fixture();
    try {
        h.pipeline.setCellSpans([h.span]);
        h.pipeline.setPivot({
            rowGroupColumns: ['team'],
            pivotColumns: ['id'],
            measures: [{ measureId: 'guarded', colId: 'value', aggFunc: 'guarded' }],
        });
        const saved = h.pipeline.getState();
        h.pipeline.setPivot(false);
        const before = h.pipeline.getState();
        const rows = h.pipeline.getRowModel();
        const spans = h.pipeline.getSpanProjection();
        const versions = h.pipeline.getVersions();
        h.trace.length = 0;
        h.failAggregate();
        assert.throws(
            () => h.pipeline.applyStatePatch({ ...saved, quickFilter: 'North' }, 'stateRestore'),
            /WP11 aggregate failure/,
        );
        assert.deepEqual(h.pipeline.getState(), before);
        assert.strictEqual(h.pipeline.getRowModel(), rows);
        assert.strictEqual(h.pipeline.getSpanProjection(), spans);
        assert.deepEqual(h.pipeline.getVersions(), versions);
        assert.deepEqual(h.trace, []);
    } finally {
        h.pipeline.destroy();
    }
});

test('WP11 late mixed v5 rejection preserves source, spans, selection, versions and events', () => {
    const h = fixture();
    try {
        h.pipeline.setCellSpans([h.span]);
        h.pipeline.setCellRange(
            { row: { rowId: 'b' }, colId: 'value' },
            { row: { rowId: 'b' }, colId: 'value' },
        );
        const before = h.pipeline.getState();
        const source = h.pipeline.getRowModel();
        const spans = h.pipeline.getSpanProjection();
        const selection = h.pipeline.getSelectionState();
        const versions = h.pipeline.getVersions();
        h.trace.length = 0;
        h.fail();
        assert.throws(
            () =>
                h.pipeline.applyStatePatch(
                    {
                        ...before,
                        columns: {
                            ...before.columns,
                            columns: before.columns.columns.map((c) => ({ ...c, width: 180 })),
                        },
                        sort: [{ colId: 'value', direction: 'asc' }],
                        pagination: { enabled: true, page: 0, pageSize: 1 },
                    },
                    'stateRestore',
                ),
            /WP11 late geometry failure/,
        );
        assert.strictEqual(h.pipeline.getRowModel(), source);
        assert.strictEqual(h.pipeline.getSpanProjection(), spans);
        assert.strictEqual(h.pipeline.getSelectionState(), selection);
        assert.deepEqual(h.pipeline.getState(), before);
        assert.deepEqual(h.pipeline.getVersions(), versions);
        assert.deepEqual(h.trace, []);
    } finally {
        h.pipeline.destroy();
    }
});

test('WP11 mixed columns, sorting and pagination emit one ordered logical batch and no-op stays silent', () => {
    const h = fixture();
    try {
        const state = h.pipeline.getState();
        const patch = {
            version: 5 as const,
            columns: {
                ...state.columns,
                columns: state.columns.columns.map((c) => ({ ...c, width: 180 })),
            },
            sort: [{ colId: 'value', direction: 'asc' as const }],
            pagination: { enabled: true, page: 0, pageSize: 2 },
        };
        h.pipeline.applyStatePatch(patch, 'stateRestore');
        assert.deepEqual(h.trace, [
            'columnStateChanged',
            'sortChanged',
            'paginationChanged',
            'stateChanged',
            'modelUpdated',
        ]);
        const versions = h.pipeline.getVersions();
        const source = h.pipeline.getRowModel();
        h.trace.length = 0;
        h.pipeline.applyStatePatch(patch, 'stateRestore');
        assert.deepEqual(h.trace, []);
        assert.deepEqual(h.pipeline.getVersions(), versions);
        assert.strictEqual(h.pipeline.getRowModel(), source);
    } finally {
        h.pipeline.destroy();
    }
});

test('WP11 sort, filter and page suppression restore only the authored rectangular members', () => {
    const h = fixture();
    try {
        h.pipeline.setCellSpans([h.span]);
        for (const patch of [
            { version: 5 as const, sort: [{ colId: 'value', direction: 'asc' as const }] },
            {
                version: 5 as const,
                filters: {
                    team: { type: 'text' as const, operator: 'equals' as const, value: 'South' },
                },
            },
            { version: 5 as const, pagination: { enabled: true, page: 0, pageSize: 1 } },
        ]) {
            h.pipeline.applyStatePatch(patch, 'api');
            assert.deepEqual(h.pipeline.getCellSpanState().active, []);
            h.pipeline.applyStatePatch(
                {
                    version: 5,
                    sort: [],
                    filters: {},
                    pagination: { enabled: false, page: 0, pageSize: 100 },
                },
                'api',
            );
            assert.deepEqual(h.pipeline.getCellSpanState().active, ['ab']);
            assert.deepEqual(h.pipeline.getSpanProjection().spans[0].rows, h.span.rows);
            assert.deepEqual(h.pipeline.getRowAddress(0), { rowId: 'a' });
        }
    } finally {
        h.pipeline.destroy();
    }
});
