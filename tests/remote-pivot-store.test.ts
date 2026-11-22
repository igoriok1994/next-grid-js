import assert from 'node:assert/strict';
import { test } from 'node:test';
import { RemoteCacheBudget } from '../src/data/remote/RemoteCacheBudget.ts';
import { RemoteRequestBudget } from '../src/data/remote/RemoteRequestBudget.ts';
import { RemotePivotStore } from '../src/data/remote/RemotePivotStore.ts';
import { encodeHierarchyKey } from '../src/data/hierarchy/HierarchyKey.ts';
import { getPivotSchemaKey } from '../src/data/pivot/PivotKey.ts';
import type { PivotConfig, RemotePivotResult, RemoteRowsRequest } from '../src/types';

test('one cache ledger protects visible accepted blocks, releases idempotently and shares metadata', () => {
    const budget = new RemoteCacheBudget(1, 4);
    const accepted = budget.reserveBlock(() => false);
    assert.ok(accepted);
    assert.equal(
        budget.reserveBlock(() => false),
        undefined,
    );
    assert.equal(budget.getSnapshot().blocks, 1);
    const metadata = budget.createMetadataReservation();
    const staged = budget.createMetadataReservation();
    metadata.resize(3);
    assert.throws(() => staged.resize(2), /metadata.*budget/i);
    assert.equal(budget.getSnapshot().metadata, 3);
    accepted.release();
    accepted.release();
    assert.ok(budget.reserveBlock(() => false));
    staged.resize(1);
    metadata.release();
    assert.equal(budget.getSnapshot().metadata, 1);
});

const pivot: PivotConfig = {
    pivotColumns: ['period'],
    rowGroupColumns: ['region', 'area'],
    measures: [{ measureId: 'sum', colId: 'amount', aggFunc: 'sum' }],
    aggregationScope: 'filtered',
    rowTotals: false,
    columnTotals: true,
    groupTotals: false,
};
const west = encodeHierarchyKey('West');
const inland = encodeHierarchyKey('Inland');
const result: RemotePivotResult = {
    kind: 'pivot',
    schemaKey: getPivotSchemaKey(pivot),
    schemaRevision: 'schema-1',
    aggregateRevision: 'values-1',
    groupPath: [],
    startRow: 0,
    rowCount: { kind: 'estimated', count: 1_000_000 },
    schema: [],
    nodes: [
        {
            groupPath: [west],
            childCount: { kind: 'final', count: 1 },
            status: 'complete',
            values: {},
        },
    ],
    totals: [{ groupPath: [], totalKind: 'grandTotal', status: 'complete', values: {} }],
};

function transport(): {
    calls: Array<{ request: Readonly<RemoteRowsRequest>; resolve(value: unknown): void }>;
    rows(request: Readonly<RemoteRowsRequest>): Promise<unknown>;
} {
    const calls: ReturnType<typeof transport>['calls'] = [];
    return {
        calls,
        rows: (request) => new Promise((resolve) => calls.push({ request, resolve })),
    };
}

async function flushed(): Promise<void> {
    for (let pass = 0; pass < 5; pass++) await Promise.resolve();
}

test('sparse pivot uses parent-local demand, retained identity and one request budget', async () => {
    const cache = new RemoteCacheBudget(2, 30);
    const requests = new RemoteRequestBudget({ maxConcurrentRequests: 1, maxPendingRequests: 2 });
    const wire = transport();
    const store = new RemotePivotStore({
        query: { sort: [], filters: {}, quickFilter: '', pivot },
        generation: 8,
        dataEpoch: 'local:8',
        transport: wire.rows,
        requests,
        cache,
        blockSize: 1,
        retryCount: 0,
        expansion: { defaultExpandedDepth: 0, overrides: [] },
        onChange(): void {},
    });
    store.start();
    wire.calls[0].resolve(result);
    await flushed();
    store.activate();
    assert.equal(store.projection.getVisibleCount(), 1_000_001);
    assert.ok(cache.getSnapshot().metadata < 10);
    assert.equal(store.projection.getAt(1), undefined);
    const root = store.projection.getAt(0)!;
    assert.equal(root.address.key.dataEpoch, 'local:8');
    assert.equal(root.expanded, false);
    assert.equal(root.level, 0, 'root groups use the zero-based client pivot level');
    assert.ok(Object.isFrozen(root.childCount), 'published child extent must be immutable');
    const expand = store.prepareExpansion({ defaultExpandedDepth: 1, overrides: [] });
    assert.equal(expand.projection.getVisibleCount(), 1_000_002);
    expand.commit();
    store.setRange(0, 1);
    assert.deepEqual(wire.calls[1].request.groupKeys, [west]);
    assert.equal(wire.calls[1].request.pivotSchemaRevision, 'schema-1');
    assert.equal(requests.getSnapshot().active, 1);
    wire.calls[1].resolve({
        ...result,
        groupPath: [west],
        schema: undefined,
        totals: [],
        rowCount: { kind: 'final', count: 1 },
        nodes: [
            {
                ...result.nodes[0],
                groupPath: [west, inland],
                childCount: { kind: 'final', count: 0 },
            },
        ],
    });
    await flushed();
    assert.deepEqual(store.projection.getAt(1)?.address.key.groupPath, [west, inland]);
    assert.equal(store.projection.getAt(1)?.level, 1);
    assert.equal(cache.getSnapshot().blocks, 2);
    store.setRange(2, 2);
    assert.equal(wire.calls[2].request.startRow, 1);
    assert.equal(cache.getSnapshot().blocks, 2);
    store.destroy();
    assert.equal(cache.getSnapshot().blocks, 0);
    assert.equal(cache.getSnapshot().metadata, 0);
    assert.equal(wire.calls[2].request.signal.aborted, true);
    wire.calls[2].resolve(result);
    await flushed();
    assert.equal(requests.getSnapshot().active, 0);
    assert.equal(store.getSchema(), undefined);
});

test('staging failure or conflicting revision leaves the accepted block and topology intact', async () => {
    const wire = transport();
    const cache = new RemoteCacheBudget(1, 30);
    const requests = new RemoteRequestBudget({ maxConcurrentRequests: 1, maxPendingRequests: 1 });
    const make = (generation: number): RemotePivotStore =>
        new RemotePivotStore({
            query: { sort: [], filters: {}, quickFilter: '', pivot },
            generation,
            dataEpoch: String(generation),
            requests,
            cache,
            transport: wire.rows,
            blockSize: 1,
            retryCount: 0,
            expansion: { defaultExpandedDepth: 0, overrides: [] },
            onChange(): void {},
        });
    const accepted = make(1);
    accepted.start();
    wire.calls[0].resolve(result);
    await flushed();
    accepted.activate();
    accepted.setPaused(true);
    const staged = make(2);
    staged.start();
    assert.equal(staged.getFailure()?.code, 'cacheBudget');
    assert.equal(wire.calls.length, 1);
    assert.equal(accepted.projection.getAt(0)?.address.key.dataEpoch, '1');
    staged.destroy();
    accepted.setPaused(false);
    accepted.setRange(1, 1);
    const revision = accepted.getRevision();
    wire.calls[1].resolve({ ...result, startRow: 1, aggregateRevision: 'values-2' });
    await flushed();
    assert.equal(accepted.getFailure()?.code, 'revisionConflict');
    assert.equal(accepted.getRevision(), revision);
    assert.equal(accepted.getSchema()?.aggregateRevision, 'values-1');
    assert.equal(accepted.projection.getVisibleCount(), 1_000_001);
    assert.equal(accepted.projection.getStatus(1), 'error');
    assert.equal([...accepted.projection.getTotals()].length, 1);
    accepted.destroy();
    assert.equal(cache.getSnapshot().metadata, 0);
});
