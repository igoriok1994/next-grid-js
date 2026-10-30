import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ViewportDataStore } from '../src/data/remote/ViewportDataStore.ts';
import { ViewportRowModel } from '../src/model/ViewportRowModel.ts';
import type {
    ViewportConsumer,
    ViewportRowsRequest,
    ViewportSubscription,
} from '../src/data/remote/RemoteTypes.ts';

interface Row {
    id: string;
    value: number;
}
test('coalesced pending revision advances before flush and ignores stale row deliveries', () => {
    const h = harness();
    h.store.setRange(0, 9);
    const generation = h.store.getGeneration();
    const baseline = h.store.getRevision();
    h.consumer().push({ generation, version: 1, startRow: 0, rows: [{ id: 'a', value: 1 }] });
    const first = h.store.getRevision();
    h.consumer().push({ generation, version: 2, startRow: 0, rows: [{ id: 'a', value: 2 }] });
    const second = h.store.getRevision();
    assert.ok(first > baseline && second > first);
    assert.equal(h.store.getRow(0), undefined);
    h.store.flush();
    assert.equal(h.store.getRevision(), second);
    assert.equal(h.store.getRow(0)?.value, 2);
    h.consumer().push({ generation, version: 1, startRow: 0, rows: [{ id: 'a', value: 1 }] });
    assert.equal(h.store.getRevision(), second);
    h.store.refresh();
    assert.ok(h.store.getRevision() > second);
    h.store.destroy();
});

test('viewport acknowledgement retains newer unflushed pushes and rejects retired generations', () => {
    let consumer: Readonly<ViewportConsumer<Row>> | undefined;
    let generation = 0;
    const model = new ViewportRowModel<Row>({
        initialRowCount: { kind: 'known', count: 100 },
        getRowId: (row): string => row.id,
        datasource: {
            connect: (next): ViewportSubscription => {
                consumer = next;
                return {
                    setViewport: (request): void => {
                        generation = request.generation;
                    },
                    destroy: (): void => {},
                };
            },
        },
    });
    model.setRange({ first: 0, last: 9 });
    model.consumeChanges();
    assert.equal(model.getPendingDatasourceRevision(), null);
    const owner = model.getDatasourceOwner();
    consumer!.push({ generation, version: 1, startRow: 0, rows: [{ id: 'a', value: 1 }] });
    const first = model.getPendingDatasourceRevision()!;
    model.flushPendingDatasourceChanges();
    assert.equal(model.getRow(0)?.value, 1);
    consumer!.push({ generation, version: 2, startRow: 0, rows: [{ id: 'a', value: 2 }] });
    const second = model.getPendingDatasourceRevision()!;
    assert.ok(second > first);
    assert.equal(model.getRow(0)?.value, 1);
    assert.equal(model.acknowledgeDatasourceRevision(first, owner, generation), true);
    assert.equal(model.getPendingDatasourceRevision(), second);
    model.flushPendingDatasourceChanges();
    assert.equal(model.getRow(0)?.value, 2);
    assert.equal(model.getPendingDatasourceRevision(), second);
    assert.equal(model.acknowledgeDatasourceRevision(second, owner, generation), true);
    assert.equal(model.getPendingDatasourceRevision(), null);
    model.invalidate();
    const reset = model.getPendingDatasourceRevision();
    assert.ok(reset !== null && reset > second);
    assert.equal(model.acknowledgeDatasourceRevision(second, owner, generation), false);
    assert.equal(model.getPendingDatasourceRevision(), reset);
    model.destroy();
    assert.equal(model.acknowledgeDatasourceRevision(second, owner, generation), false);
});

test('identity revision ignores initial/payload loads but advances on replacement and reset', () => {
    const h = harness();
    h.store.setRange(0, 9);
    const generation = h.store.getGeneration();
    const revision = h.store.getSourceIdentityRevision();
    for (const version of [1, 2]) {
        h.consumer().push({
            generation,
            version,
            startRow: 0,
            rows: [{ id: 'a', value: version }],
        });
        assert.equal(h.store.flush(), true);
        assert.equal(h.store.getRow(0)?.value, version);
        assert.equal(h.store.getSourceIdentityRevision(), revision);
    }
    h.consumer().push({ generation, version: 3, startRow: 0, rows: [{ id: 'b', value: 3 }] });
    h.store.flush();
    assert.equal(h.store.getSourceIdentityRevision(), revision + 1);
    assert.equal(h.store.getSourceIndexById('a'), undefined);
    assert.equal(h.store.getSourceIndexById('b'), 0);
    h.store.refresh();
    assert.equal(h.store.getSourceIdentityRevision(), revision + 2);
    h.store.destroy();
});

test('viewport payload versions preserve mapping while row count changes advance it', () => {
    let consumer: Readonly<ViewportConsumer<Row>> | undefined;
    let generation = 0;
    const model = new ViewportRowModel<Row>({
        initialRowCount: { kind: 'known', count: 100 },
        getRowId: (row): string => row.id,
        datasource: {
            connect: (next): ViewportSubscription => {
                consumer = next;
                return {
                    setViewport: (request): void => {
                        generation = request.generation;
                    },
                    destroy: (): void => {},
                };
            },
        },
    });
    model.setRange({ first: 0, last: 9 });
    model.consumeChanges();
    const mapping = model.getMappingVersion();
    let data = model.getDataVersion();
    for (const version of [1, 2]) {
        consumer!.push({ generation, version, startRow: 0, rows: [{ id: 'a', value: version }] });
        assert.equal(model.consumeChanges(), true);
        assert.equal(model.getMappingVersion(), mapping);
        assert.ok(model.getDataVersion() > data);
        data = model.getDataVersion();
        assert.equal(model.getRow(0)?.value, version);
    }
    consumer!.push({
        generation,
        version: 3,
        startRow: 0,
        rows: [],
        rowCount: { kind: 'final', count: 5 },
    });
    model.consumeChanges();
    assert.equal(model.getMappingVersion(), mapping + 1);
    assert.equal(model.getDisplayedRowCount(), 5);
    model.destroy();
});

test('duplicate push diagnostics are bounded and deduplicated in one delivery generation', (context) => {
    const warn = context.mock.method(console, 'warn', (): void => {});
    const h = harness();
    h.store.setRange(0, 1);
    for (const version of [1, 2, 3]) {
        h.consumer().push({
            generation: h.store.getGeneration(),
            version,
            startRow: 0,
            rows: [
                { id: 'dup', value: 1 },
                { id: 'dup', value: 2 },
            ],
        });
        h.store.flush();
    }
    assert.equal(warn.mock.callCount(), 1);
    assert.equal(h.store.getSnapshot().loadedRows, 0);
    h.store.destroy();
});
test('reentrant newer live pushes keep their row and count versions', () => {
    let nested = false;
    const store: ViewportDataStore<Row> = new ViewportDataStore<Row>({
        initialRowCount: { kind: 'known', count: 100 },
        datasource: {
            connect: (): ViewportSubscription => ({
                setViewport: (): void => {},
                destroy: (): void => {},
            }),
        },
        getRowId: (row): string => {
            if (!nested) {
                nested = true;
                store.push({
                    generation: store.getGeneration(),
                    version: 20,
                    startRow: 0,
                    rows: [{ id: row.id, value: 20 }],
                    rowCount: { kind: 'final', count: 5 },
                });
            }
            return row.id;
        },
    });
    store.setRange(0, 4);
    store.push({
        generation: store.getGeneration(),
        version: 1,
        startRow: 0,
        rows: [{ id: 'a', value: 1 }],
        rowCount: { kind: 'known', count: 100 },
    });
    store.flush();
    assert.equal(store.getRowCount().count, 5);
    assert.equal(store.getRow(0)?.value, 20);
    store.destroy();
});
test('a subscription returned after reentrant destruction is immediately released', () => {
    let destroyed = 0;
    const store: ViewportDataStore<Row> = new ViewportDataStore<Row>({
        datasource: {
            connect: (): ViewportSubscription => {
                store.destroy();
                return {
                    setViewport: (): never => {
                        throw new Error('retired subscription used');
                    },
                    destroy: (): void => {
                        destroyed++;
                    },
                };
            },
        },
    });
    store.setRange(0, 3);
    assert.equal(destroyed, 1);
    assert.equal(store.getSnapshot().connected, false);
});
test('identity callback reset cannot queue an old live generation', () => {
    let consumer: Readonly<ViewportConsumer<Row>> | undefined;
    const store: ViewportDataStore<Row> = new ViewportDataStore<Row>({
        initialRowCount: { kind: 'known', count: 10 },
        getRowId: (row): string => {
            store.refresh();
            return row.id;
        },
        datasource: {
            connect: (next): ViewportSubscription => {
                consumer = next;
                return { setViewport: (): void => {}, destroy: (): void => {} };
            },
        },
    });
    store.setRange(0, 9);
    consumer!.push({
        generation: store.getGeneration(),
        version: 1,
        startRow: 0,
        rows: [{ id: 'old', value: 1 }],
    });
    assert.equal(store.getSnapshot().pendingRows, 0);
    assert.equal(store.flush(), false);
    assert.equal(store.getRow(0), undefined);
    store.destroy();
});
function harness(): {
    store: ViewportDataStore<Row>;
    consumer: () => Readonly<ViewportConsumer<Row>>;
    requests: Readonly<ViewportRowsRequest>[];
    notifications: () => number;
    destroyed: () => number;
} {
    let consumer: Readonly<ViewportConsumer<Row>> | undefined;
    let notifications = 0;
    let destroyed = 0;
    const requests: Readonly<ViewportRowsRequest>[] = [];
    const store = new ViewportDataStore<Row>({
        datasource: {
            connect: (next): ViewportSubscription => {
                consumer = next;
                return {
                    setViewport: (request): void => {
                        requests.push(request);
                    },
                    destroy: (): void => {
                        destroyed++;
                    },
                };
            },
        },
        initialRowCount: { kind: 'known', count: 1000 },
        getRowId: (row): string => row.id,
        onChange: (): void => {
            notifications++;
        },
    });
    return {
        store,
        consumer: () => consumer!,
        requests,
        notifications: () => notifications,
        destroyed: () => destroyed,
    };
}

test('explicit viewport refresh disconnects and lazily reconnects a failed transport', () => {
    const h = harness();
    h.store.setRange(0, 4);
    h.consumer().error(h.store.getGeneration(), 'closed');
    h.store.flush();
    h.store.refresh();
    assert.equal(h.destroyed(), 1);
    h.store.setRange(0, 4);
    assert.equal(h.requests.length, 2);
    h.store.destroy();
    assert.equal(h.destroyed(), 2);
});

test('a throwing viewport connect detaches every retained consumer owner', () => {
    const connections: { owner: unknown }[] = [];
    const store: ViewportDataStore<Row> = new ViewportDataStore<Row>({
        datasource: {
            connect: (): ViewportSubscription => {
                connections.push(Reflect.get(store, 'connection') as { owner: unknown });
                if (connections.length === 1) throw new Error('failed connect');
                return { setViewport: (): void => {}, destroy: (): void => {} };
            },
        },
    });
    store.setRange(0, 4);
    store.setRange(5, 9);
    store.destroy();
    assert.equal(connections.length, 2);
    assert.ok(connections.every((connection) => connection.owner === null));
});
test('viewport connects lazily, reports ranges, reuses one subscription and deduplicates frame demand', () => {
    const h = harness();
    assert.equal(h.requests.length, 0);
    assert.equal(h.store.getRow(1), undefined);
    h.store.setRange(10, 19);
    assert.equal(h.requests.length, 1);
    h.store.setRange(10, 19);
    assert.equal(h.requests.length, 1);
    assert.equal(h.requests[0].firstRow, 10);
    assert.equal(h.requests[0].lastRow, 19);
    h.store.setRange(20, 29);
    assert.equal(h.requests.length, 2);
    assert.ok(h.requests[1].generation > h.requests[0].generation);
    h.store.destroy();
    h.store.destroy();
    assert.equal(h.destroyed(), 1);
});
test('viewport coalesces high-frequency pushes until one explicit grid-frame flush', () => {
    const h = harness();
    h.store.setRange(0, 9);
    const generation = h.requests[0].generation;
    const before = h.notifications();
    for (let version = 1; version <= 1000; version++)
        h.consumer().push({
            generation,
            version,
            startRow: 0,
            rows: [{ id: '0', value: version }],
        });
    assert.equal(h.store.getRow(0), undefined);
    assert.equal(h.store.getSnapshot().pendingRows, 1);
    assert.equal(h.notifications(), before + 1);
    assert.equal(h.store.flush(), true);
    assert.equal(h.store.getRow(0)?.value, 1000);
    assert.equal(h.store.flush(), false);
    h.store.destroy();
});
test('viewport applies per-row versions, accepts disjoint out-of-order data and rejects stale overlap', () => {
    const h = harness();
    h.store.setRange(0, 9);
    const generation = h.requests[0].generation;
    h.consumer().push({ generation, version: 5, startRow: 1, rows: [{ id: '1', value: 5 }] });
    h.consumer().push({ generation, version: 2, startRow: 0, rows: [{ id: '0', value: 2 }] });
    h.consumer().push({ generation, version: 1, startRow: 1, rows: [{ id: '1', value: 1 }] });
    h.store.flush();
    assert.equal(h.store.getRow(1)?.value, 5);
    assert.equal(h.store.getRow(0)?.value, 2);
    h.consumer().push({ generation, version: 4, startRow: 1, rows: [{ id: '1', value: 4 }] });
    assert.equal(h.store.flush(), false);
    h.store.destroy();
});
test('viewport range/query changes bound cache and invalidate late updates, including revisits', () => {
    const h = harness();
    h.store.setRange(0, 9);
    const old = h.requests[0].generation;
    h.consumer().push({ generation: old, version: 2, startRow: 0, rows: [{ id: '0', value: 2 }] });
    h.store.flush();
    h.store.setRange(900, 909);
    h.consumer().push({
        generation: old,
        version: 100,
        startRow: 0,
        rows: [{ id: '0', value: 100 }],
    });
    assert.equal(h.store.getSnapshot().loadedRows, 0);
    assert.equal(h.store.flush(), false);
    h.store.setRange(0, 9);
    h.consumer().push({
        generation: old,
        version: 101,
        startRow: 0,
        rows: [{ id: '0', value: 101 }],
    });
    assert.equal(h.store.flush(), false);
    h.store.setQuery({ sort: [], filters: {}, quickFilter: 'changed' });
    h.store.setRange(0, 9);
    assert.equal(h.requests.at(-1)!.quickFilter, 'changed');
    h.store.destroy();
});
test('viewport count changes have independent versions and preserve atomic row/count publication', () => {
    const h = harness();
    h.store.setRange(0, 9);
    const generation = h.requests[0].generation;
    h.consumer().push({
        generation,
        version: 8,
        startRow: 0,
        rows: [],
        rowCount: { kind: 'final', count: 3 },
    });
    h.consumer().push({
        generation,
        version: 2,
        startRow: 0,
        rows: [{ id: '0', value: 2 }],
        rowCount: { kind: 'known', count: 1000 },
    });
    assert.equal(h.store.getRowCount().count, 1000);
    h.store.flush();
    assert.deepEqual(h.store.getRowCount(), { kind: 'final', count: 3 });
    assert.equal(h.store.getRow(0)?.value, 2);
    h.store.destroy();
});
test('viewport malformed/duplicate-ID batches fail atomically without replacing prior accepted data', () => {
    const h = harness();
    h.store.setRange(0, 9);
    const generation = h.requests[0].generation;
    h.consumer().push({
        generation,
        version: 1,
        startRow: 0,
        rows: [
            { id: '0', value: 1 },
            { id: '1', value: 1 },
        ],
    });
    h.store.flush();
    h.consumer().push({
        generation,
        version: 2,
        startRow: 0,
        rows: [
            { id: 'bad', value: 2 },
            { id: 'bad', value: 2 },
        ],
    });
    h.store.flush();
    assert.equal(h.store.getRow(0)?.id, '0');
    assert.equal(h.store.getRow(1)?.id, '1');
    assert.match(h.store.getSnapshot().error!, /duplicate/i);
    h.consumer().push({
        generation,
        version: 3,
        startRow: 0,
        rows: [
            { id: '1', value: 3 },
            { id: '0', value: 3 },
        ],
    });
    h.store.flush();
    assert.equal(h.store.getRow(0)?.id, '1');
    assert.equal(h.store.getRow(1)?.id, '0');
    assert.equal(h.store.getSnapshot().error, undefined);
    h.store.destroy();
});
test('viewport disconnect severs consumer references and ignores reentrant/late pushes', () => {
    const h = harness();
    h.store.setRange(0, 9);
    const consumer = h.consumer();
    const generation = h.requests[0].generation;
    h.store.destroy();
    consumer.push({ generation, version: 1, startRow: 0, rows: [{ id: '0', value: 1 }] });
    consumer.error(generation, 'late error');
    assert.equal(h.store.getSnapshot().loadedRows, 0);
    assert.equal(h.store.flush(), false);
    assert.equal(h.destroyed(), 1);
});

test('viewport identity callbacks are evaluated in preparation, never in frame publication', () => {
    let calls = 0;
    let consumer: Readonly<ViewportConsumer<Row>> | undefined;
    const store = new ViewportDataStore<Row>({
        datasource: {
            connect: (next): ViewportSubscription => {
                consumer = next;
                return { setViewport: (): void => {}, destroy: (): void => {} };
            },
        },
        getRowId: (row): string => {
            calls++;
            if (calls > 1) throw new Error('late identity');
            return row.id;
        },
    });
    store.setRange(0, 9);
    consumer!.push({
        generation: store.getSnapshot().generation,
        version: 1,
        startRow: 0,
        rows: [{ id: '0', value: 1 }],
    });
    assert.equal(calls, 1);
    assert.equal(store.flush(), true);
    assert.equal(calls, 1);
    assert.equal(store.getSourceIndexById('0'), 0);
    store.destroy();
});

test('viewport model translates pages, flushes live data once and delegates normalized processing state', () => {
    let consumer: Readonly<ViewportConsumer<Row>> | undefined;
    const requests: Readonly<ViewportRowsRequest>[] = [];
    const model = new ViewportRowModel<Row>({
        datasource: {
            connect: (next): ViewportSubscription => {
                consumer = next;
                return {
                    setViewport: (request): void => {
                        requests.push(request);
                    },
                    destroy: (): void => {},
                };
            },
        },
        initialRowCount: { kind: 'known', count: 100 },
        getRowId: (row): string => row.id,
    });
    const state = {
        version: 1 as const,
        sort: [{ colId: 'value', direction: 'desc' as const }],
        filters: {},
        quickFilter: 'live',
        pagination: { enabled: true, page: 1, pageSize: 10 },
    };
    const candidate = model.prepareState(state);
    assert.equal(requests.length, 0);
    assert.equal(model.getDisplayedRowCount(), 100);
    candidate.commit();
    model.setRange({ first: 0, last: 9 });
    assert.equal(requests[0].firstRow, 10);
    assert.equal(requests[0].lastRow, 19);
    assert.deepEqual(requests[0].sort, state.sort);
    assert.equal(requests[0].quickFilter, 'live');
    consumer!.push({
        generation: requests[0].generation,
        version: 1,
        startRow: 10,
        rows: [{ id: '10', value: 42 }],
    });
    assert.equal(model.getRow(0), undefined);
    assert.equal(model.consumeChanges(), true);
    assert.equal(model.getRow(0)?.value, 42);
    assert.equal(model.getSourceIndex(0), 10);
    assert.equal(model.getDisplayIndex(10), 0);
    assert.equal(model.consumeChanges(), false);
    model.destroy();
});
