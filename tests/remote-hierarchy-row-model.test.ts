import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ServerSideRowModel, RemoteRowModel } from '../src/model/RemoteRowModel.ts';
import { isAsyncRowModel } from '../src/model/AsyncRowModel.ts';
import { RowIdentityModel } from '../src/model/RowIdentityModel.ts';
import { encodeHierarchyKey } from '../src/data/hierarchy/HierarchyKey.ts';
import type { LegacyGridState } from '../src/types.ts';
import type { RemoteRowsRequest, RemoteRowsResult } from '../src/data/remote/RemoteTypes';

interface Row {
    id: string;
    amount: number;
}
interface Pending {
    request: Readonly<RemoteRowsRequest>;
    resolve: (result: RemoteRowsResult<Row>) => void;
}
const state: LegacyGridState = {
    version: 1,
    sort: [],
    filters: {},
    quickFilter: '',
    pagination: { enabled: false, page: 0, pageSize: 2 },
};

test('remote mapping revision changes for ranks, not equal-weight discoveries or hidden metadata reclamation', async () => {
    const h = harness();
    const mapping = h.model.getMappingVersion();
    h.model.setRange({ first: 0, last: 1 });
    h.pending[0].resolve({
        startRow: 0,
        rowCount: { kind: 'final', count: 2 },
        nodes: ['north', 'south'].map((label) => ({
            kind: 'group',
            key: encodeHierarchyKey(label),
            label,
            childCount: { kind: 'final', count: 2 },
        })),
    });
    await flush();
    assert.equal(h.model.getMappingVersion(), mapping, 'unit-weight discoveries preserve ranks');
    const store = h.model.getHierarchyStore()!;
    const north = store.getAt(0)!;
    if (north.kind !== 'group') assert.fail('Expected group');
    h.model.prepareHierarchyExpansion(north.handle, true)!.commit();
    assert.equal(h.model.getMappingVersion(), mapping + 1);
    h.model.setRange({ first: 1, last: 2 });
    h.pending[1].resolve({
        startRow: 0,
        rowCount: { kind: 'final', count: 2 },
        nodes: [
            { kind: 'leaf', data: { id: 'n1', amount: 10 } },
            { kind: 'leaf', data: { id: 'n2', amount: 20 } },
        ],
    });
    await flush();
    assert.equal(h.model.getMappingVersion(), mapping + 1, 'loaded payloads fill existing ranks');
    h.model.prepareHierarchyExpansion(north.handle, false)!.commit();
    const collapsedMapping = h.model.getMappingVersion();
    assert.equal(
        h.model.setHierarchyMetadataLimit(store.getDiagnostics().metadataEntries - 1),
        true,
    );
    assert.equal(h.model.getSourceIndexById('n1'), undefined);
    assert.equal(
        h.model.getMappingVersion(),
        collapsedMapping,
        'hidden pruning changes no visible ranks',
    );
    h.model.destroy();
});

test('discarded server expansion candidates release their policy and cannot commit, including after source reset', async () => {
    const h = harness();
    await load(h);
    const before = h.model.getHierarchyStore()!.getHierarchyState();
    const change = h.model.prepareHierarchyExpansion(null, false)!;
    change.dispose();
    assert.throws(() => change.commit(), /consumed|Stale|stale/);
    assert.equal(h.model.getHierarchyStore()!.getHierarchyState(), before);
    const stale = h.model.prepareHierarchyExpansion(null, false)!;
    h.model.prepareRefresh().commit();
    assert.doesNotThrow(() => stale.dispose());
    assert.throws(() => stale.commit(), /consumed|Stale|stale/);
    assert.equal(h.destroys(), 0);
    h.model.destroy();
    assert.equal(h.destroys(), 1);
});

test('pure hierarchy expansion and page changes retain source revision while stale candidates remain guarded', async () => {
    const h = harness();
    await load(h);
    const data = h.model.getDataVersion();
    const mapping = h.model.getMappingVersion();
    const stale = h.model.prepareState({ ...state, quickFilter: 'stale' });
    h.model.prepareHierarchyExpansion(null, false)!.commit();
    assert.equal(h.model.getDataVersion(), data);
    assert.equal(h.model.getMappingVersion(), mapping + 1);
    assert.throws(() => stale.commit(), /stale/i);
    h.model.prepareHierarchyExpansion(null, true)!.commit();
    const page = { ...state, pagination: { enabled: true, page: 1, pageSize: 2 } };
    h.model.prepareState(page).commit();
    assert.equal(h.model.getDataVersion(), data);
    const pageMapping = h.model.getMappingVersion();
    h.model.consumeChanges();
    const before = h.model.getPaginationState();
    h.model.prepareState(page).commit();
    assert.equal(h.model.getDataVersion(), data);
    assert.equal(h.model.getMappingVersion(), pageMapping);
    assert.equal(h.model.getPaginationState(), before, 'equivalent page preserves its reference');
    assert.equal(h.model.consumeChanges(), false, 'equivalent commands do not publish changes');
    h.model.destroy();
});

test('request status and payload eviction do not advance source data revision, accepted leaves do', async () => {
    const h = harness(1);
    const initial = h.model.getDataVersion();
    h.model.setRange({ first: 0, last: 1 });
    assert.equal(
        h.model.getDataVersion(),
        initial,
        'request status is availability, not source data',
    );
    h.pending[0].resolve({
        startRow: 0,
        rowCount: { kind: 'final', count: 2 },
        nodes: ['north', 'south'].map((label) => ({
            kind: 'group',
            key: encodeHierarchyKey(label),
            label,
            childCount: { kind: 'final', count: 2 },
        })),
    });
    await flush();
    assert.equal(h.model.getDataVersion(), initial, 'synthetic metadata is not source T');
    h.model.prepareHierarchyExpansion(null, true)!.commit();
    h.model.setRange({ first: 1, last: 2 });
    const before = h.model.getDataVersion();
    h.pending[1].resolve({
        startRow: 0,
        rowCount: { kind: 'final', count: 2 },
        nodes: [
            { kind: 'leaf', data: { id: 'n1', amount: 10 } },
            { kind: 'leaf', data: { id: 'n2', amount: 20 } },
        ],
    });
    await flush();
    assert.equal(h.model.getDataVersion(), before + 1);
    const loaded = h.model.getDataVersion();
    const store = h.model.getHierarchyStore()!;
    const north = store.getAt(0)!;
    if (north.kind !== 'group') assert.fail('Expected group');
    h.model.setRange({ first: 4, last: 5 });
    assert.equal(h.model.getRow(1), undefined, 'old child payload evicted by shared demand');
    assert.equal(h.model.getDataVersion(), loaded);
    h.model.destroy();
});

test('hierarchy scroll anchors retain sparse sibling identity, follow rank changes, and reject another source generation', async () => {
    const h = harness();
    const sparse = h.model.captureHierarchyAnchor(1)!;
    await load(h);
    assert.equal(h.model.resolveHierarchyAnchor(sparse), 3);
    const leaf = h.model.captureHierarchyAnchor(1)!;
    const south = h.model.captureHierarchyAnchor(3)!;
    h.model.prepareHierarchyExpansion(null, false)!.commit();
    assert.equal(h.model.resolveHierarchyAnchor(south), 1);
    assert.equal(
        h.model.resolveHierarchyAnchor(leaf),
        0,
        'collapsed leaf falls back to its visible parent',
    );
    const requests = h.pending.length;
    h.model.prepareRefresh().commit();
    assert.equal(h.model.resolveHierarchyAnchor(south), undefined);
    assert.equal(h.pending.length, requests, 'anchor reads never fetch');
    h.model.destroy();
});

test('an unmaterialized later child anchors within its own sibling sequence, not the root sequence', async () => {
    const h = harness();
    h.model.setRange({ first: 0, last: 1 });
    h.pending[0].resolve({
        startRow: 0,
        rowCount: { kind: 'final', count: 2 },
        nodes: ['north', 'south'].map((label) => ({
            kind: 'group',
            key: encodeHierarchyKey(label),
            label,
            childCount: { kind: 'final', count: 2 },
        })),
    });
    await flush();
    const north = h.model.getHierarchyStore()!.getAt(0)!;
    if (north.kind !== 'group') assert.fail('Expected group');
    h.model.prepareHierarchyExpansion(north.handle, true)!.commit();
    const anchor = h.model.captureHierarchyAnchor(2)!;
    assert.equal(h.model.resolveHierarchyAnchor(anchor), 2);
    h.model.destroy();
});
async function flush(): Promise<void> {
    for (let i = 0; i < 10; i++) await Promise.resolve();
}
function harness(maxBlocks = 2): {
    model: ServerSideRowModel<Row>;
    pending: Pending[];
    destroys: () => number;
} {
    const pending: Pending[] = [];
    let destroys = 0;
    const model = new ServerSideRowModel<Row>(
        {
            datasource: {
                getRows: (request): Promise<RemoteRowsResult<Row>> =>
                    new Promise<RemoteRowsResult<Row>>((resolve) =>
                        pending.push({ request, resolve }),
                    ),
                destroy: (): void => {
                    destroys++;
                },
            },
            initialRowCount: { kind: 'known', count: 2 },
            blockSize: 2,
            maxBlocks,
            prefetchBlocks: 0,
            retryCount: 0,
            getRowId: (row): string => row.id,
            valueCols: [{ colId: 'amount', aggFunc: 'sum' }],
        },
        { rowGroupCols: ['region'] },
    );
    return { model, pending, destroys: () => destroys };
}
async function load(h: ReturnType<typeof harness>): Promise<void> {
    h.model.setRange({ first: 0, last: 1 });
    h.pending[0].resolve({
        startRow: 0,
        nodes: ['north', 'south'].map((label) => ({
            kind: 'group',
            key: encodeHierarchyKey(label),
            label,
            childCount: { kind: 'final', count: 2 },
        })),
        rowCount: { kind: 'final', count: 2 },
    });
    await flush();
    const store = h.model.getHierarchyStore()!;
    const north = store.getAt(0)!;
    if (north.kind !== 'group') assert.fail('Expected accepted group');
    store.commitExpansion(store.prepareExpansion(north.handle, true)!);
    h.model.setRange({ first: 1, last: 2 });
    h.pending[1].resolve({
        startRow: 0,
        nodes: [
            { kind: 'leaf', data: { id: 'n1', amount: 10 } },
            { kind: 'leaf', data: { id: 'n2', amount: 20 } },
        ],
        rowCount: { kind: 'final', count: 2 },
    });
    await flush();
}

test('ServerSideRowModel owns one hierarchy backend and remains an existing async/source strategy', async () => {
    const h = harness();
    assert.ok(h.model instanceof RemoteRowModel);
    assert.equal(isAsyncRowModel(h.model), true);
    assert.equal(h.pending.length, 0);
    assert.equal(h.model.getRowCountState().kind, 'estimated');
    await load(h);
    assert.equal(h.model.getDisplayedRowCount(), 4);
    assert.equal(h.model.getTotalRowCount(), 4);
    assert.equal(
        h.model.getSourceRowCount(),
        2,
        'internal addresses contain only accepted source slots',
    );
    assert.equal(h.model.getSourceIndex(0), undefined);
    assert.equal(h.model.getRowNode(0), undefined);
    assert.equal(h.model.getRow(1)?.id, 'n1');
    const slot = h.model.getSourceIndex(1)!;
    assert.equal(h.model.getSourceRow(slot)?.id, 'n1');
    assert.equal(h.model.getDisplayIndex(slot), 1);
    assert.equal(h.model.getRowNode(1)?.id, 'n1');
    assert.equal(h.model.getRowCountState().kind, 'final');
    assert.deepEqual([...h.model.getLoadedSourceIndices()], [0, 1]);
    const identity = new RowIdentityModel(h.model, {
        kind: 'getter',
        sourceProvided: false,
        getRowId: (row: Row): string => row.id,
    });
    assert.equal(identity.getSourceIndexById('n1'), slot);
    assert.equal(identity.getDisplayIndexById('n1'), 1);
    assert.equal(h.pending.length, 2, 'source reads never request groups or leaves');
    h.model.destroy();
    h.model.destroy();
    assert.equal(h.destroys(), 1);
});

test('hierarchy page-only preparation keeps ranks distinct from source slots and does not fetch', async () => {
    const h = harness();
    await load(h);
    const generation = h.model.getRemoteDataState().generation;
    const version = h.model.getDataVersion();
    const page = h.model.prepareState({
        ...state,
        pagination: { enabled: true, page: 1, pageSize: 2 },
    });
    assert.equal(h.model.getDisplayedRowCount(), 4);
    assert.equal(page.rowCount, 2);
    assert.equal(page.queryChanged, false);
    page.commit();
    assert.equal(h.model.getRow(0)?.id, 'n2');
    assert.equal(h.model.getRow(1), undefined, 'group has no source T');
    assert.equal(h.model.getSourceIndex(0), 1);
    assert.equal(h.model.getDisplayIndex(0), undefined);
    assert.equal(h.model.getDisplayIndex(1), 0);
    h.model.setRange({ first: 0, last: 1 });
    assert.equal(h.pending.length, 2);
    assert.equal(h.model.getRemoteDataState().generation, generation);
    assert.equal(h.model.getDataVersion(), version);
    h.model.destroy();
});

test('hierarchical query reset preserves prepare purity, invalidates accepted slots and ignores late completions', async () => {
    const h = harness();
    await load(h);
    const old = h.model.getRemoteDataState();
    const candidate = h.model.prepareState({ ...state, quickFilter: 'fresh' });
    assert.equal(h.model.getRemoteDataState().generation, old.generation);
    assert.equal(h.model.getRow(1)?.id, 'n1');
    candidate.commit();
    assert.equal(h.model.getSourceRowCount(), 0);
    assert.equal(h.model.getSourceIndexById('n1'), undefined);
    assert.equal(h.model.getDisplayedRowCount(), 2);
    h.model.setRange({ first: 0, last: 1 });
    assert.equal(h.pending[2].request.quickFilter, 'fresh');
    assert.deepEqual(h.pending[2].request.rowGroupCols, ['region']);
    const stale = h.model.prepareState({ ...state, quickFilter: 'stale' });
    h.model.prepareState({ ...state, quickFilter: 'latest' }).commit();
    assert.throws(() => stale.commit(), /stale/i);
    h.pending[2].resolve({ startRow: 0, nodes: [], rowCount: { kind: 'final', count: 0 } });
    await flush();
    assert.equal(h.model.getDisplayedRowCount(), 2);
    h.model.prepareRefresh(undefined, { value: { scope: 'next' } }).commit();
    h.model.setRange({ first: 0, last: 1 });
    const root = h.pending[h.pending.length - 1];
    assert.deepEqual(root.request.context, { scope: 'next' });
    assert.equal(root.request.quickFilter, 'latest');
    root.resolve({
        startRow: 0,
        nodes: [
            {
                kind: 'group',
                key: encodeHierarchyKey('north'),
                label: 'North',
                childCount: { kind: 'final', count: 1 },
            },
        ],
        rowCount: { kind: 'final', count: 1 },
    });
    await flush();
    h.model.setRange({ first: 1, last: 1 });
    const child = h.pending[h.pending.length - 1];
    assert.deepEqual(child.request.groupKeys, [encodeHierarchyKey('north')]);
    assert.deepEqual(child.request.context, { scope: 'next' });
    assert.equal(child.request.quickFilter, 'latest');
    h.model.destroy();
});

test('an estimated zero-count hierarchy bootstraps from the existing empty-frame demand without getter requests', async () => {
    const pending: Pending[] = [];
    const model = new ServerSideRowModel<Row>(
        {
            datasource: {
                getRows: (request): Promise<RemoteRowsResult<Row>> =>
                    new Promise<RemoteRowsResult<Row>>((resolve) =>
                        pending.push({ request, resolve }),
                    ),
            },
            initialRowCount: { kind: 'estimated', count: 0 },
            prefetchBlocks: 0,
        },
        { rowGroupCols: ['region'] },
    );
    assert.equal(model.getDisplayedRowCount(), 0);
    assert.equal(model.getRow(0), undefined);
    assert.equal(pending.length, 0);
    model.setRange({ first: 0, last: -1 });
    assert.equal(pending.length, 1);
    pending[0].resolve({ startRow: 0, nodes: [], rowCount: { kind: 'final', count: 0 } });
    await flush();
    assert.deepEqual(model.getRowCountState(), { kind: 'final', count: 0 });
    model.setRange({ first: 0, last: -1 });
    assert.equal(pending.length, 1, 'final empty input does not loop requests');
    model.destroy();
});

test('prepared hierarchy expansion composes the accepted page clamp and source projection without requests', async () => {
    const h = harness();
    await load(h);
    h.model
        .prepareState({ ...state, pagination: { enabled: true, page: 1, pageSize: 2 } })
        .commit();
    const store = h.model.getHierarchyStore()!;
    const node = store.getAt(0)!;
    if (node.kind !== 'group') assert.fail('Expected group');
    const old = store.getHierarchyState();
    const generation = h.model.getRemoteDataState().generation;
    const candidate = h.model.prepareHierarchyExpansion(node.handle, false)!;
    assert.equal(candidate.totalRowCount, 2);
    assert.equal(candidate.pagination.page, 0);
    assert.equal(h.model.getPaginationState().page, 1);
    assert.equal(h.model.getRow(0)?.id, 'n2');
    assert.equal(store.getHierarchyState(), old);
    assert.equal(h.pending.length, 2);
    candidate.assertCanCommit();
    candidate.commit();
    assert.equal(h.model.getPaginationState().page, 0);
    assert.equal(h.model.getDisplayedRowCount(), 2);
    assert.equal(h.model.getSourceIndex(0), undefined);
    assert.equal(h.model.getSourceRow(0)?.id, 'n1');
    assert.equal(h.model.getRemoteDataState().generation, generation);
    assert.equal(h.pending.length, 2);
    assert.throws(() => candidate.commit(), /stale/i);
    const restored = h.model.prepareHierarchyExpansionState(
        old.mode === 'flat' ? { defaultExpandedDepth: 0, overrides: [] } : old.expansion,
    )!;
    restored.commit();
    assert.equal(h.model.getDisplayedRowCount(), 2);
    assert.equal(h.model.getTotalRowCount(), 4);
    assert.equal(h.model.getRow(1)?.id, 'n1');
    h.model.destroy();
});

test('hierarchy candidates reject page/query invalidation before publishing their index or authored state', async () => {
    const h = harness();
    await load(h);
    const store = h.model.getHierarchyStore()!;
    const stateBefore = store.getHierarchyState();
    const revision = store.getIndex().getVersion();
    const stale = h.model.prepareHierarchyExpansion(null, false)!;
    h.model
        .prepareState({ ...state, pagination: { enabled: true, page: 1, pageSize: 2 } })
        .commit();
    assert.throws(() => stale.assertCanCommit(), /stale/i);
    assert.throws(() => stale.commit(), /stale/i);
    assert.equal(store.getIndex().getVersion(), revision);
    assert.equal(store.getHierarchyState(), stateBefore);
    h.model.destroy();
});
