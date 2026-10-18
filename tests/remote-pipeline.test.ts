import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GridCommandPipeline } from '../src/grid/GridCommandPipeline.ts';
import { GridEventService } from '../src/grid/GridEventService.ts';
import { GridStateModel } from '../src/grid/GridStateModel.ts';
import { ColumnModel } from '../src/model/ColumnModel.ts';
import { ValueService } from '../src/model/ValueService.ts';
import { InfiniteRowModel } from '../src/model/RemoteRowModel.ts';
import { ViewportRowModel } from '../src/model/ViewportRowModel.ts';
import type { ViewportConsumer, ViewportRowsRequest, ViewportSubscription } from '../src/types.ts';
import type { LegacyGridStatePatch, RemoteRowsRequest, RemoteRowsResult } from '../src/types.ts';

interface Row {
    id: string;
    value: number;
}

test('viewport query preparation is atomic and replacing its subscription releases the old owner', () => {
    let consumer: Readonly<ViewportConsumer<Row>> | undefined;
    let disconnected = 0;
    let fail = false;
    const requests: Readonly<ViewportRowsRequest>[] = [];
    const rows = new ViewportRowModel<Row>({
        initialRowCount: { kind: 'known', count: 100 },
        getRowId: (row): string => row.id,
        datasource: {
            connect: (next): ViewportSubscription => {
                consumer = next;
                return {
                    setViewport: (request): void => {
                        requests.push(request);
                        next.push({
                            generation: request.generation,
                            version: 1,
                            startRow: request.firstRow,
                            rows: Array.from(
                                { length: request.lastRow - request.firstRow + 1 },
                                (_, i) => ({ id: String(request.firstRow + i), value: i }),
                            ),
                        });
                    },
                    destroy: (): void => {
                        disconnected++;
                    },
                };
            },
        },
    });
    const columns = new ColumnModel<Row>([{ key: 'id' }, { key: 'value', isSortable: true }]);
    const pipeline = new GridCommandPipeline<Row>({
        rowModel: rows,
        rowIdentity: { kind: 'getter', sourceProvided: false, getRowId: (row): string => row.id },
        columnModel: columns,
        stateModel: new GridStateModel(undefined, (id) => columns.hasColumn(id)),
        valueService: new ValueService<Row>(),
        eventService: new GridEventService(),
        hooks: {
            resetScrollTop: (): void => {},
            updatePresentation: (): void => {},
            scheduleRender: (): void => {},
            preparePresentation: (): (() => void) => {
                if (fail) throw new Error('geometry rejected');
                return (): void => {};
            },
        },
    });
    pipeline.initialize();
    rows.setRange({ first: 0, last: 9 });
    const frame = pipeline.prepareDatasourceFrame()!.prepare(columns.getLayoutSnapshot());
    frame.commit();
    frame.emit();
    const generation = rows.getRemoteDataState().generation;
    fail = true;
    assert.throws(
        () =>
            pipeline.applyStatePatch(
                { version: 1, sort: [{ colId: 'value', direction: 'desc' }] },
                'api',
            ),
        /geometry rejected/,
    );
    assert.equal(rows.getRemoteDataState().generation, generation);
    assert.equal(rows.getRow(0)?.id, '0');
    assert.equal(requests.length, 1);
    fail = false;
    pipeline.setViewportDatasource({
        connect: (): ViewportSubscription => ({
            setViewport: (): void => {},
            destroy: (): void => {
                disconnected++;
            },
        }),
    });
    assert.equal(disconnected, 1);
    rows.setRange({ first: 0, last: 9 });
    pipeline.destroy();
    assert.equal(disconnected, 2);
    consumer!.push({ generation, version: 999, startRow: 0, rows: [{ id: 'late', value: 1 }] });
    assert.equal(rows.getRow(0), undefined);
});
function harness(
    initialState?: LegacyGridStatePatch,
    selection: boolean | 'retain' = false,
    maxBlocks = 10,
): {
    pipeline: GridCommandPipeline<Row>;
    rows: InfiniteRowModel<Row>;
    columns: ColumnModel<Row>;
    requests: Readonly<RemoteRowsRequest>[];
    resolvers: ((result: RemoteRowsResult<Row>) => void)[];
    presentationFailure: (fail: boolean) => void;
    destroyed: () => number;
} {
    const requests: Readonly<RemoteRowsRequest>[] = [];
    const resolvers: ((result: RemoteRowsResult<Row>) => void)[] = [];
    let fail = false;
    let destroyed = 0;
    const rows = new InfiniteRowModel<Row>({
        initialRowCount: { kind: 'known', count: 100 },
        blockSize: 10,
        prefetchBlocks: 0,
        maxBlocks,
        getRowId: (row): string => row.id,
        datasource: {
            getRows: (request): Promise<RemoteRowsResult<Row>> => {
                requests.push(request);
                return new Promise((resolve) => {
                    resolvers.push(resolve);
                });
            },
            destroy: (): void => {
                destroyed++;
            },
        },
    });
    const columns = new ColumnModel<Row>([
        { key: 'id' },
        {
            key: 'value',
            isSortable: true,
            isFilterable: true,
            isEditable: true,
            cellDataType: 'number',
            comparator: (): never => {
                throw new Error('local comparator called');
            },
        },
    ]);
    const stateModel = new GridStateModel(initialState, (id) => columns.hasColumn(id));
    const pipeline = new GridCommandPipeline({
        rowModel: rows,
        rowIdGetter: (row): string => row.id,
        rowSelection: selection
            ? { mode: 'multiple', retainHiddenSelection: selection === 'retain' }
            : false,
        cellSelection: selection ? { mode: 'range' } : false,
        rowIdentity: { kind: 'getter', sourceProvided: false, getRowId: (row): string => row.id },
        stateModel,
        columnModel: columns,
        valueService: new ValueService<Row>(),
        eventService: new GridEventService(),
        hooks: {
            resetScrollTop: (): void => {},
            updatePresentation: (): void => {},
            scheduleRender: (): void => {},
            canFocus: (): boolean => true,
            ensureVisible: (): boolean => true,
            preparePresentation: (): (() => void) => {
                if (fail) throw new Error('presentation rejected');
                return (): void => {};
            },
        },
    });
    pipeline.initialize();
    return {
        pipeline,
        rows,
        columns,
        requests,
        resolvers,
        presentationFailure: (value): void => {
            fail = value;
        },
        destroyed: () => destroyed,
    };
}
test('remote pipeline initializes constructor pagination without I/O or local processing', () => {
    const h = harness({ version: 1, pagination: { enabled: true, page: 2, pageSize: 10 } });
    assert.equal(h.rows.getDisplayedRowCount(), 10);
    assert.equal(h.rows.getSourceIndex(0), 20);
    assert.equal(h.requests.length, 0);
    h.pipeline.destroy();
});

test('datasource identity callbacks reuse an active processing guard but cannot mutate the grid', () => {
    const h = harness();
    const callback = (): number => {
        assert.throws(
            () => h.pipeline.setDatasourceContext('nested'),
            /processing|reentrant|mutat/i,
        );
        return 7;
    };
    assert.equal(h.pipeline.runDatasourceCallback(callback), 7);
    assert.equal(
        h.pipeline.runValueProcessing(() => h.pipeline.runDatasourceCallback(callback)),
        7,
    );
    h.pipeline.destroy();
});

test('remote query commits reject nested mutation from abort listeners without splitting state', () => {
    const h = harness();
    h.rows.setRange({ first: 0, last: 9 });
    let nestedError: unknown;
    h.requests[0].signal.addEventListener('abort', (): void => {
        try {
            h.pipeline.applyStatePatch({ version: 1, quickFilter: 'inner' }, 'api');
        } catch (error) {
            nestedError = error;
        }
    });
    assert.doesNotThrow(() =>
        h.pipeline.applyStatePatch(
            { version: 1, sort: [{ colId: 'value', direction: 'desc' }] },
            'api',
        ),
    );
    assert.ok(nestedError instanceof Error);
    assert.equal(h.pipeline.getState().quickFilter, '');
    h.rows.setRange({ first: 0, last: 9 });
    assert.equal(h.requests.at(-1)!.quickFilter, '');
    assert.deepEqual(h.requests.at(-1)!.sort, h.pipeline.getState().sort);
    h.pipeline.destroy();
});

test('remote select-all and cell extents enumerate only loaded rows and prune eviction', async () => {
    const h = harness(undefined, true);
    h.rows.setRange({ first: 0, last: 9 });
    h.resolvers[0]({
        startRow: 0,
        rows: Array.from({ length: 10 }, (_, i) => ({ id: String(i), value: i })),
    });
    await Promise.resolve();
    await Promise.resolve();
    const accept = (): void => {
        const frame = h.pipeline.prepareDatasourceFrame()?.prepare(h.columns.getLayoutSnapshot());
        frame?.commit();
        frame?.emit();
    };
    accept();
    h.pipeline.selectAllRows();
    assert.equal(h.pipeline.getSelectionState().rowIds.length, 10);
    assert.equal(h.pipeline.getRowSelectionSummary().checked, true);
    h.pipeline.toggleFilteredRowSelection();
    assert.equal(h.pipeline.getSelectionState().rowIds.length, 0);
    h.pipeline.selectAllCells();
    const range = h.pipeline.getSelectionState().ranges[0];
    assert.equal(range.rows.kind, 'ids');
    if (range.rows.kind === 'ids') assert.equal(range.rows.rowIds.length, 10);
    h.pipeline.setDatasourceContext({ tenant: 2 });
    assert.equal(h.pipeline.getSelectionState().ranges.length, 0);
    h.pipeline.destroy();
});
test('real remote eviction prunes selection, ranges, reverse IDs and stale focus identity', async () => {
    const h = harness(undefined, true, 1);
    h.rows.setRange({ first: 0, last: 9 });
    h.resolvers[0]({
        startRow: 0,
        rows: Array.from({ length: 10 }, (_, i) => ({ id: String(i), value: i })),
    });
    await Promise.resolve();
    await Promise.resolve();
    const accept = (): void => {
        const frame = h.pipeline.prepareDatasourceFrame()?.prepare(h.columns.getLayoutSnapshot());
        frame?.commit();
        frame?.emit();
    };
    accept();
    h.pipeline.selectAllRows();
    h.pipeline.selectAllCells();
    h.pipeline.setFocusedCell({ row: { displayIndex: 0 }, colId: 'value' });
    h.rows.setRange({ first: 90, last: 99 });
    accept();
    assert.equal(h.rows.getRemoteDataState().loadedRows, 0);
    assert.equal(h.pipeline.getSelectionState().rowIds.length, 0);
    assert.equal(h.pipeline.getSelectionState().ranges.length, 0);
    assert.equal(h.pipeline.getIdentityModel().getSourceIndexById('0'), undefined);
    const focus = h.pipeline.getFocusPosition();
    assert.ok(focus?.kind === 'cell');
    assert.equal(focus.rowId, null);
    h.pipeline.destroy();
});

test('remote pagination removes hidden row membership by default and can retain cached IDs', async () => {
    for (const retain of [false, true]) {
        const h = harness(
            { version: 1, pagination: { enabled: true, page: 0, pageSize: 10 } },
            retain ? 'retain' : true,
        );
        h.rows.setRange({ first: 0, last: 9 });
        h.resolvers[0]({
            startRow: 0,
            rows: Array.from({ length: 10 }, (_, i) => ({ id: String(i), value: i })),
        });
        await Promise.resolve();
        await Promise.resolve();
        h.pipeline.selectAllRows();
        h.pipeline.applyStatePatch(
            { version: 1, pagination: { enabled: true, page: 1, pageSize: 10 } },
            'api',
        );
        assert.equal(h.pipeline.getSelectionState().rowIds.length, retain ? 10 : 0);
        h.pipeline.destroy();
    }
});

test('unloaded remote edit and paste targets return unavailable without starting requests', () => {
    const h = harness();
    assert.equal(h.pipeline.startEditing({ row: { displayIndex: 50 }, colId: 'value' }), false);
    const result = h.pipeline.applyCellChanges(
        [{ cell: { row: { displayIndex: 50 }, colId: 'value' }, newValue: 7 }],
        { origin: 'paste' },
    );
    assert.equal(result.status, 'unavailable');
    assert.equal(h.requests.length, 0);
    h.pipeline.destroy();
});

test('remote pipeline commits sort/filter generation but rejects failed mixed geometry atomically', () => {
    const h = harness();
    h.rows.setRange({ first: 0, last: 9 });
    const before = h.pipeline.getState();
    const generation = h.rows.getRemoteDataState().generation;
    h.presentationFailure(true);
    assert.throws(
        () =>
            h.pipeline.applyStatePatch(
                { version: 1, sort: [{ colId: 'value', direction: 'desc' }] },
                'api',
            ),
        /presentation rejected/,
    );
    assert.deepEqual(h.pipeline.getState(), before);
    assert.equal(h.rows.getRemoteDataState().generation, generation);
    assert.equal(h.requests[0].signal.aborted, false);
    h.presentationFailure(false);
    h.pipeline.applyStatePatch(
        {
            version: 1,
            sort: [{ colId: 'value', direction: 'desc' }],
            filters: { value: { type: 'number', operator: 'greaterThan', value: 5 } },
        },
        'api',
    );
    assert.equal(h.requests[0].signal.aborted, true);
    h.rows.setRange({ first: 0, last: 9 });
    assert.deepEqual(h.requests[1].sort, [{ colId: 'value', direction: 'desc' }]);
    assert.deepEqual(h.requests[1].filters, {
        value: { type: 'number', operator: 'greaterThan', value: 5 },
    });
    h.pipeline.destroy();
});
test('remote pipeline retains controlled editing and never mutates the datasource cache', async () => {
    const h = harness();
    h.rows.setRange({ first: 0, last: 9 });
    h.resolvers[0]({
        startRow: 0,
        rows: Array.from({ length: 10 }, (_, i) => ({ id: String(i), value: i })),
    });
    await Promise.resolve();
    await Promise.resolve();
    const result = h.pipeline.applyCellChanges([
        { cell: { row: { displayIndex: 0 }, colId: 'value' }, newValue: 77 },
    ]);
    assert.equal(result.status, 'requested');
    assert.equal(h.rows.getRow(0)?.value, 0);
    h.pipeline.destroy();
});
test('replacing a remote model with client rows cancels requests and destroys the old datasource', () => {
    const h = harness();
    h.rows.setRange({ first: 0, last: 9 });
    h.pipeline.setRowData([{ id: 'local', value: 1 }]);
    assert.equal(h.requests[0].signal.aborted, true);
    assert.equal(h.destroyed(), 1);
    h.pipeline.destroy();
    assert.equal(h.destroyed(), 1);
});

test('datasource frame normalizes shrinking pagination and publishes only after its one commit', async () => {
    const h = harness({ version: 1, pagination: { enabled: true, page: 9, pageSize: 10 } });
    h.rows.setRange({ first: 0, last: 9 });
    h.resolvers[0]({ startRow: 90, rows: [], rowCount: { kind: 'final', count: 13 } });
    await Promise.resolve();
    await Promise.resolve();
    const frame = h.pipeline.prepareDatasourceFrame();
    assert.ok(frame);
    assert.equal(frame.state.pagination.page, 1);
    assert.equal(h.pipeline.getState().pagination.page, 9);
    const transaction = frame.prepare(h.columns.getLayoutSnapshot());
    assert.throws(() => transaction.emit(), /not committed/);
    transaction.commit();
    transaction.emit();
    assert.equal(h.pipeline.getState().pagination.page, 1);
    assert.equal(h.rows.getDisplayedRowCount(), 3);
    assert.throws(() => transaction.commit(), /committed|stale/i);
    h.pipeline.destroy();
});
test('unchanged asynchronous frame demand does not cause a perpetual render loop', () => {
    const h = harness();
    h.rows.setRange({ first: 0, last: 9 });
    const first = h.pipeline.prepareDatasourceFrame()!.prepare(h.columns.getLayoutSnapshot());
    first.commit();
    first.emit();
    assert.throws(() => first.commit(), /committed|stale/i);
    for (let frame = 0; frame < 100; frame++) {
        h.rows.setRange({ first: 0, last: 9 });
        assert.equal(h.pipeline.prepareDatasourceFrame(), null);
    }
    h.pipeline.destroy();
});

test('remote refresh/context/source reset prepare geometry before cancelling accepted work', () => {
    const h = harness();
    h.rows.setRange({ first: 0, last: 9 });
    const generation = h.rows.getRemoteDataState().generation;
    h.presentationFailure(true);
    assert.throws(
        () => h.pipeline.setDatasourceContext({ tenant: 'other' }),
        /presentation rejected/,
    );
    assert.equal(h.rows.getRemoteDataState().generation, generation);
    assert.equal(h.requests[0].signal.aborted, false);
    h.presentationFailure(false);
    h.pipeline.setDatasourceContext({ tenant: 'other' });
    assert.equal(h.requests[0].signal.aborted, true);
    h.rows.setRange({ first: 0, last: 9 });
    assert.deepEqual(h.requests.at(-1)!.context, { tenant: 'other' });
    const beforeRefresh = h.rows.getRemoteDataState().generation;
    h.pipeline.refreshRows();
    assert.ok(h.rows.getRemoteDataState().generation > beforeRefresh);
    h.pipeline.setRemoteDatasource({
        getRows: (): Promise<RemoteRowsResult<Row>> => new Promise(() => {}),
    });
    assert.equal(h.destroyed(), 1);
    h.pipeline.destroy();
});
