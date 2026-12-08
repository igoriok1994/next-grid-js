import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GridRemotePivotController } from '../src/grid/GridRemotePivotController.ts';
import type { RemotePivotGeneration } from '../src/model/RemoteRowModel';
import { ServerSideRowModel } from '../src/model/RemoteRowModel.ts';
import { ColumnModel } from '../src/model/ColumnModel.ts';
import { ValueService } from '../src/model/ValueService.ts';
import { GridCommandPipeline } from '../src/grid/GridCommandPipeline.ts';
import { GridEventService } from '../src/grid/GridEventService.ts';
import { GridStateModel } from '../src/grid/GridStateModel.ts';
import { encodeHierarchyKey } from '../src/data/hierarchy/HierarchyKey.ts';
import { getPivotColumnId, getPivotSchemaKey } from '../src/data/pivot/PivotKey.ts';
import type { GridState, PivotOptions, RemoteRowsRequest, RemoteRowsResult } from '../src/types';
import { PIVOT_FEATURE } from './fixtures/pivotFeature.ts';
import { REMOTE_FEATURE } from './fixtures/remoteFeature.ts';
import { SPANS_FEATURE } from './fixtures/spansFeature.ts';

test('pending intents keep failure metadata, supersede retired generations and retry the same intent', () => {
    const controller = new GridRemotePivotController<string>(() => {});
    let ready = false;
    let failed = false;
    let serial = 0;
    const retired: number[] = [];
    const create = (): Readonly<RemotePivotGeneration> => {
        const generation = ++serial;
        return {
            generation,
            pivot: null,
            start(): void {},
            isReady: () => ready,
            getFailure: () => (failed ? { code: 'requestFailed', message: 'offline' } : undefined),
            prepare: (): never => {
                throw new Error('unexpected prepare');
            },
            dispose: (): void => {
                retired.push(generation);
            },
        };
    };
    controller.start('restore', false, 'whole state', create);
    assert.deepEqual(controller.getRequestState(), {
        status: 'pending',
        operation: 'restore',
        generation: 1,
        requested: false,
    });
    assert.equal(controller.getReady(), null);
    failed = true;
    assert.equal(controller.getReady(), null);
    assert.equal(controller.getRequestState().status, 'error');
    assert.deepEqual(retired, [1]);
    failed = false;
    assert.equal(controller.retry(), true);
    ready = true;
    assert.equal(controller.getReady()?.intent, 'whole state');
    controller.start('setPivot', false, 'exit', create);
    assert.deepEqual(retired, [1, 2]);
    assert.equal(controller.getReady()?.intent, 'exit');
    controller.cancel();
    assert.deepEqual(retired, [1, 2, 3]);
    assert.equal(controller.getRequestState().status, 'idle');
});

interface Row {
    id: string;
    region: string;
    period: string;
    amount: number;
}
const pivot = {
    rowGroupColumns: ['region'],
    pivotColumns: ['period'],
    measures: [{ measureId: 'sum', colId: 'amount', aggFunc: 'sum' }],
} satisfies PivotOptions;

interface Harness {
    calls: Array<{
        request: Readonly<RemoteRowsRequest>;
        respond: (result: Readonly<RemoteRowsResult<Row>>) => void;
    }>;
    columns: ColumnModel<Row>;
    pipeline: GridCommandPipeline<Row>;
    rows: ServerSideRowModel<Row>;
    frame(bound?: boolean): void;
    pivotEvents: GridState['pivot'][];
    failGeometry(value: boolean): void;
    destroys(): number;
}
function harness(
    maxBlocks = 3,
    isMeasurable = false,
    direction: 'ltr' | 'rtl' = 'ltr',
    acceptedIds = false,
): Readonly<Harness> {
    const calls: Harness['calls'] = [];
    let destroys = 0;
    let fail = false;
    const rows = new ServerSideRowModel<Row>({
        ...(acceptedIds ? { getRowId: (row: Row): string => row.id } : {}),
        blockSize: 1,
        maxBlocks,
        retryCount: 0,
        prefetchBlocks: 0,
        initialRowCount: { kind: 'estimated', count: 2 },
        datasource: {
            getRows: (request): Promise<Readonly<RemoteRowsResult<Row>>> =>
                new Promise((respond) => calls.push({ request, respond })),
            destroy: (): void => {
                destroys++;
            },
        },
    });
    const columns = new ColumnModel<Row>([
        { key: 'id' },
        { key: 'period' },
        { key: 'region' },
        { key: 'amount' },
    ]);
    const events = new GridEventService();
    const pivotEvents: GridState['pivot'][] = [];
    events.addEventListener('pivotChanged', ({ state }) => pivotEvents.push(state.pivot));
    const pipeline = new GridCommandPipeline<Row>({
        spans: SPANS_FEATURE,
        remote: REMOTE_FEATURE,
        pivot: PIVOT_FEATURE,
        rowModel: rows,
        columnModel: columns,
        stateModel: new GridStateModel(undefined, (id) => columns.hasColumn(id)),
        valueService: new ValueService(),
        eventService: events,
        rowIdGetter: (row): string => row.id,
        cellSelection: { mode: 'range' },
        hooks: {
            canFocus: (): boolean => true,
            ensureVisible: (): boolean => true,
            focusDom(): void {},
            captureColumnContext: (): import('../src/model/ColumnLayout').ColumnLayoutContext => ({
                availableWidth: isMeasurable ? 1000 : 0,
                minCenterWidth: 80,
                isMeasurable,
                direction,
            }),
            updatePresentation(): void {},
            resetScrollTop(): void {},
            scheduleRender(): void {},
            preparePresentation: (): (() => void) => {
                if (fail) throw new Error('geometry failed');
                return () => {};
            },
        },
    });
    pipeline.initialize();
    const frame = (bound = true): void => {
        const work = pipeline.prepareDatasourceFrame()?.prepare(columns.getLayoutSnapshot());
        work?.commit();
        work?.emit(bound);
    };
    return {
        calls,
        columns,
        pipeline,
        rows,
        frame,
        pivotEvents,
        failGeometry: (value: boolean): void => {
            fail = value;
        },
        destroys: (): number => destroys,
    };
}

function reply(
    request: Readonly<RemoteRowsRequest>,
    amount: number,
    revision = 'schema-1',
): RemoteRowsResult<Row> {
    if (!request.pivot)
        return {
            startRow: request.startRow,
            rowCount: { kind: 'final', count: 1 },
            rows: [{ id: 'source', region: 'West', period: 'Q1', amount }],
        };
    const schemaKey = getPivotSchemaKey(request.pivot);
    const key = {
        schemaKey,
        measureId: 'sum',
        pivotPath: [encodeHierarchyKey('Q1')],
        totalKind: 'none' as const,
    };
    const colId = getPivotColumnId(key);
    return {
        kind: 'pivot',
        schemaKey,
        schemaRevision: revision,
        aggregateRevision: 'facts-1',
        groupPath: [],
        startRow: request.startRow,
        rowCount: { kind: 'final', count: 1 },
        schema: [{ key, colId, name: 'Q1' }],
        nodes: [
            {
                groupPath: [encodeHierarchyKey('West')],
                childCount: { kind: 'final', count: 0 },
                status: 'complete',
                values: { [colId]: amount },
            },
        ],
    };
}

async function flush(): Promise<void> {
    for (let attempt = 0; attempt < 6; attempt++) await Promise.resolve();
}

test('server pivot exit resumes proven stable span members and retires positional keys', async () => {
    const h = harness(3, true, 'ltr', true);
    try {
        h.rows.setRange({ first: 0, last: 0 });
        const source = h.calls.at(-1)!;
        source.respond(reply(source.request, 4));
        await flush();
        h.frame();
        const row = h.pipeline.getRowAddress(0)!;
        assert.deepEqual(row, { rowId: 'source' });
        const position = {
            kind: 'source' as const,
            sourceIndex: 0,
            dataEpoch: h.pipeline.getIdentityModel().getDataEpoch(),
        };
        h.pipeline.setCellSpans([
            {
                spanId: 'stable',
                rows: [row],
                anchor: { row, colId: 'region' },
                colIds: ['region', 'amount'],
            },
            {
                spanId: 'positional',
                rows: [position],
                anchor: { row: position, colId: 'id' },
                colIds: ['id'],
            },
        ]);
        h.pipeline.setPivot(pivot);
        const entry = h.calls.at(-1)!;
        entry.respond(reply(entry.request, 5));
        await flush();
        h.frame();
        assert.deepEqual(h.pipeline.getCellSpanState().suppressed, [
            { spanId: 'positional', reason: 'synthetic' },
            { spanId: 'stable', reason: 'synthetic' },
        ]);
        h.pipeline.setPivot(false);
        const exit = h.calls.at(-1)!;
        exit.respond(reply(exit.request, 6));
        await flush();
        h.frame();
        assert.deepEqual(h.pipeline.getCellSpanState(), { active: ['stable'], suppressed: [] });
        assert.equal(h.pipeline.getSpanProjection().getSpanForCell(0, 'amount')?.spanId, 'stable');
    } finally {
        h.pipeline.destroy();
    }
});

test('remote pivot datasource replacement retires suspended spans even when the row ID reappears', async () => {
    const h = harness(3, true, 'ltr', true);
    try {
        h.rows.setRange({ first: 0, last: 0 });
        const source = h.calls.at(-1)!;
        source.respond(reply(source.request, 4));
        await flush();
        h.frame();
        const row = h.pipeline.getRowAddress(0)!;
        h.pipeline.setCellSpans([
            {
                spanId: 'stable',
                rows: [row],
                anchor: { row, colId: 'region' },
                colIds: ['region', 'amount'],
            },
        ]);
        h.pipeline.setPivot(pivot);
        const entry = h.calls.at(-1)!;
        entry.respond(reply(entry.request, 5));
        await flush();
        h.frame();
        h.pipeline.setRemoteDatasource({
            getRows: async (request): Promise<RemoteRowsResult<Row>> => reply(request, 9),
        });
        await flush();
        h.frame();
        assert.deepEqual(h.pipeline.getCellSpanState(), { active: [], suppressed: [] });
        h.pipeline.setPivot(false);
        await flush();
        h.frame();
        assert.deepEqual(h.pipeline.getRowAddress(0), row);
        assert.deepEqual(h.pipeline.getCellSpanState(), { active: [], suppressed: [] });
    } finally {
        h.pipeline.destroy();
    }
});

test('server pivot exit honors explicit null focus and restores omitted focus', async () => {
    for (const [clear, activeFocus] of [
        [true, 'result'],
        [true, 'header'],
        [true, 'none'],
        [false, 'result'],
    ] as const) {
        const h = harness(3, true);
        try {
            assert.equal(h.pipeline.setFocusedHeader('amount'), true);
            h.pipeline.setPivot(pivot);
            h.calls[0].respond(reply(h.calls[0].request, 5));
            await flush();
            h.frame();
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
            h.calls[1].respond(reply(h.calls[1].request, 5));
            await flush();
            h.frame();
            assert.equal(h.pipeline.getPivotState().enabled, false);
            assert.deepEqual(
                h.pipeline.getFocusPosition(),
                clear ? null : { kind: 'header', colId: 'amount' },
            );
        } finally {
            h.pipeline.destroy();
        }
    }
});

test('keyboard expands and collapses estimated-zero pivot groups in LTR and RTL', async () => {
    for (const direction of ['ltr', 'rtl'] as const) {
        const h = harness(3, true, direction);
        try {
            h.pipeline.setPivot({ ...pivot, rowGroupColumns: ['region', 'id'] });
            const response = reply(h.calls[0].request, 5);
            assert.equal(response.kind, 'pivot');
            if (response.kind !== 'pivot') throw new Error('Expected pivot fixture response');
            h.calls[0].respond({
                ...response,
                nodes: response.nodes.map((node) => ({
                    ...node,
                    childCount: { kind: 'estimated', count: 0 },
                })),
            });
            await flush();
            h.frame();
            const view = h.pipeline.getPivotView()!;
            const row = view.getDisplayedRowNode(0)!;
            assert.equal(
                h.pipeline.setFocusedPivotCell({
                    row: row.address,
                    column: {
                        kind: 'pivotColumn',
                        schemaKey: view.kernel.schema.schemaKey,
                        colId: JSON.stringify(['pivotGroup', view.kernel.schema.schemaKey]),
                    },
                }),
                true,
            );
            const forward = direction === 'rtl' ? 'ArrowLeft' : 'ArrowRight';
            const backward = direction === 'rtl' ? 'ArrowRight' : 'ArrowLeft';
            for (const key of ['Enter', ' ', forward]) {
                assert.equal(h.pipeline.handleHierarchyKey(key), true, `${direction}: ${key}`);
                assert.equal(h.pipeline.getDisplayedPivotNode(0)!.expanded, true);
                assert.equal(h.pipeline.handleHierarchyKey(backward), true);
                assert.equal(h.pipeline.getDisplayedPivotNode(0)!.expanded, false);
            }
            assert.equal(h.pipeline.setPivotGroupExpanded(row.address, true), true);
            assert.equal(h.pipeline.handleHierarchyKey('Enter'), true);
            assert.equal(h.pipeline.getDisplayedPivotNode(0)!.expanded, false);
        } finally {
            h.pipeline.destroy();
        }
    }
});

test('server pivot publishes once and acknowledges its exact accepted generation only after binding', async () => {
    const h = harness();
    h.rows.setRange({ first: 0, last: 0 });
    h.calls[0].respond(reply(h.calls[0].request, 3));
    await flush();
    h.frame();
    const source = h.pipeline.getState();
    h.pipeline.setPivot(pivot);
    assert.equal(h.pipeline.getPivotRequestState().status, 'pending');
    assert.deepEqual(h.pipeline.getState(), source);
    h.calls[1].respond(reply(h.calls[1].request, 9));
    await flush();
    assert.deepEqual(h.pipeline.getState(), source);
    h.frame(false);
    assert.equal(h.pipeline.getPivotRequestState().status, 'idle');
    assert.equal(h.pipeline.getPivotCounts(), null);
    assert.equal(h.pipeline.getServerPivotCounts()?.rootRows.count, 1);
    assert.equal(h.pipeline.getServerPivotCounts()?.sourceRows, null);
    assert.equal(h.pivotEvents.length, 1);
    assert.notEqual(h.rows.getPendingDatasourceRevision(), null);
    h.pipeline.completeDatasourcePresentation();
    assert.equal(h.rows.getPendingDatasourceRevision(), null);
    assert.equal(h.pivotEvents.length, 1);

    const colId = h.pipeline.getPivotView()!.kernel.schema.columns[0].colId;
    h.pipeline.applyStatePatch({ version: 1, sort: [{ colId, direction: 'desc' }] }, 'api');
    assert.equal(h.pipeline.getPivotView()?.getCellValue(0, colId, true), 9);
    assert.deepEqual(h.calls[2].request.sort, [{ colId, direction: 'desc' }]);
    h.calls[2].respond(reply(h.calls[2].request, 11));
    await flush();
    h.frame();
    assert.equal(h.pipeline.getPivotView()?.getCellValue(0, colId, true), 11);
    h.pipeline.setPivot(false);
    assert.equal(h.pipeline.getPivotState().enabled, true);
    assert.equal(h.calls[3].request.pivot, undefined);
    h.calls[3].respond(reply(h.calls[3].request, 12));
    await flush();
    h.frame();
    assert.equal(h.pipeline.getPivotState().enabled, false);
    assert.equal(h.rows.getRow(0)?.amount, 12);
    assert.equal(h.destroys(), 0);
    h.pipeline.destroy();
    assert.equal(h.destroys(), 1);
});

test('staged restore rejects geometry and an intervening authored command cancels the whole restore', async () => {
    const h = harness();
    const before = h.pipeline.getState();
    h.pipeline.setPivot(pivot);
    h.calls[0].respond(reply(h.calls[0].request, 9));
    await flush();
    h.failGeometry(true);
    h.frame();
    assert.deepEqual(h.pipeline.getState(), before);
    assert.equal(h.pipeline.getPivotRequestState().status, 'error');
    h.failGeometry(false);
    h.pipeline.retryFailedRows();
    assert.equal(h.calls[1].request.generation, h.calls[0].request.generation);
    assert.ok(h.calls[1].request.requestId > h.calls[0].request.requestId);
    h.calls[1].respond(reply(h.calls[1].request, 12));
    await flush();
    h.frame();
    const original = h.pipeline.getState();
    const restore = { ...original, quickFilter: 'saved' };
    h.pipeline.applyStatePatch(restore, 'stateRestore');
    assert.equal(h.pipeline.getState().quickFilter, original.quickFilter);
    h.pipeline.setColumnWidth(
        h.pipeline.getPivotView()!.kernel.schema.columns[0].colId,
        200,
        'api',
    );
    assert.equal(h.calls[2].request.signal.aborted, true);
    h.calls[2].respond(reply(h.calls[2].request, 99));
    await flush();
    h.frame();
    assert.equal(h.pipeline.getState().quickFilter, original.quickFilter);
    assert.equal(h.pipeline.getPivotRequestState().status, 'idle');
    h.pipeline.destroy();
});

test('presentation repair acknowledges its bound revision and leaves newer demand pending', async () => {
    const h = harness();
    h.pipeline.setPivot(pivot);
    h.calls[0].respond(reply(h.calls[0].request, 5));
    await flush();
    h.frame(false);
    const bound = h.rows.getPendingDatasourceRevision();
    assert.notEqual(bound, null);
    h.rows.getPivotStore()!.setRange(0, -1);
    const newer = h.rows.getPendingDatasourceRevision();
    assert.ok(newer !== null && newer > bound!);
    h.pipeline.completeDatasourcePresentation();
    assert.equal(h.rows.getPendingDatasourceRevision(), newer);
    h.frame();
    assert.equal(h.rows.getPendingDatasourceRevision(), null);
    assert.equal(h.pivotEvents.length, 1);
    h.pipeline.destroy();
});

test('an authored page change cancels a staged operation before its older page can publish', async () => {
    const h = harness();
    h.pipeline.setPivot(pivot);
    h.calls[0].respond(reply(h.calls[0].request, 5));
    await flush();
    h.frame();
    h.pipeline.refreshRows();
    const pending = h.calls[1];
    h.pipeline.applyStatePatch(
        {
            version: 1,
            pagination: { enabled: true, page: 0, pageSize: 1 },
        },
        'api',
    );
    assert.equal(pending.request.signal.aborted, true);
    pending.respond(reply(pending.request, 8));
    await flush();
    h.frame();
    assert.equal(h.pipeline.getState().pagination.enabled, true);
    assert.equal(h.pipeline.getPivotRequestState().status, 'idle');
    h.pipeline.destroy();
});
