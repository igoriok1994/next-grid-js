import assert from 'node:assert/strict';
import { test } from 'node:test';
import { RemoteHierarchyStore } from '../src/data/remote/RemoteHierarchyStore.ts';
import type { RemoteHierarchyStoreOptions } from '../src/data/remote/RemoteHierarchyStore';
import type { RemoteRowsRequest, RemoteRowsResult } from '../src/data/remote/RemoteTypes';
import { encodeHierarchyKey } from '../src/data/hierarchy/HierarchyKey.ts';

interface Row {
    id: string;
    amount: number;
}
interface Pending {
    request: Readonly<RemoteRowsRequest>;
    resolve: (result: RemoteRowsResult<Row>) => void;
    reject: (cause: unknown) => void;
}
async function flush(): Promise<void> {
    for (let i = 0; i < 10; i++) await Promise.resolve();
}
function harness(overrides: Partial<RemoteHierarchyStoreOptions<Row>> = {}): {
    store: RemoteHierarchyStore<Row>;
    pending: Pending[];
    identities: Row[];
    destroys: () => number;
    changes: () => number;
} {
    const pending: Pending[] = [];
    const identities: Row[] = [];
    let destroys = 0;
    let changes = 0;
    const store = new RemoteHierarchyStore<Row>({
        datasource: {
            getRows: (request): Promise<RemoteRowsResult<Row>> =>
                new Promise((resolve, reject) => pending.push({ request, resolve, reject })),
            destroy: (): void => {
                destroys++;
            },
        },
        rowGroupCols: ['region'],
        valueCols: [{ colId: 'amount', aggFunc: 'sum' }],
        initialRowCount: { kind: 'known', count: 2 },
        blockSize: 2,
        maxBlocks: 2,
        maxConcurrentRequests: 2,
        prefetchBlocks: 0,
        retryCount: 0,
        getRowId: (row): string => {
            identities.push(row);
            return row.id;
        },
        onChange: (): void => {
            changes++;
        },
        ...overrides,
    });
    return { store, pending, identities, destroys: () => destroys, changes: () => changes };
}
function groups(
    pending: Pending,
    keys: readonly string[],
    count = keys.length,
    childCount = 4,
): void {
    pending.resolve({
        startRow: pending.request.startRow,
        nodes: keys.map((key) => ({
            kind: 'group',
            key: encodeHierarchyKey(key),
            label: key,
            childCount: { kind: 'final', count: childCount },
        })),
        rowCount: { kind: 'final', count },
        parentAggregate: { revision: 'root:1', status: 'complete', values: { amount: 1000 } },
    });
}
function leaves(pending: Pending, prefix: string, count = 4): void {
    pending.resolve({
        startRow: pending.request.startRow,
        nodes: Array.from(
            {
                length: Math.max(
                    0,
                    Math.min(pending.request.endRow, count) - pending.request.startRow,
                ),
            },
            (_, i) => ({
                kind: 'leaf',
                data: { id: `${prefix}-${pending.request.startRow + i}`, amount: i + 1 },
            }),
        ),
        rowCount: { kind: 'final', count },
        parentAggregate: { revision: `${prefix}:1`, status: 'complete', values: { amount: 100 } },
    });
}
function handleAt(store: RemoteHierarchyStore<Row>, rank: number): number {
    const node = store.getAt(rank);
    if (node?.kind !== 'group') assert.fail('group expected');
    return node.handle;
}

test('pixel patches compose with expansion and standalone corrections do not notify data', async () => {
    const h = harness({ rowHeights: { estimate: 26, minHeight: 8, maxHeight: 100_000 } });
    const initial = h.store.getIndex().rowGeometrySnapshot!;
    assert.equal(initial.totalHeight, 52);
    h.store.setRange(0, 1);
    groups(h.pending[0], ['north', 'south']);
    await flush();
    const handle = handleAt(h.store, 0);
    const expansion = h.store.prepareExpansion(handle, true)!;
    const prepared = h.store.prepareRowHeights([{ handle, height: 40 }], expansion);
    assert.equal(prepared.geometry.heightOf(0), 40);
    assert.equal(expansion.projection.rowGeometrySnapshot!.heightOf(0), 40);
    assert.equal(h.store.getIndex().rowGeometrySnapshot!.heightOf(0), 26);
    h.store.commitExpansion(expansion);
    prepared.commit();
    assert.equal(h.store.getIndex().rowGeometrySnapshot!.heightOf(0), 40);
    const changes = h.changes();
    const dataVersion = h.store.getDataVersion();
    const rankVersion = h.store.getIndex().getRankVersion();
    const point = h.store.prepareRowHeights([{ handle, height: 50 }]);
    point.commit();
    assert.equal(h.store.getIndex().rowGeometrySnapshot!.heightOf(0), 50);
    assert.equal(h.changes(), changes);
    assert.equal(h.store.getDataVersion(), dataVersion);
    assert.equal(h.store.getIndex().getRankVersion(), rankVersion);
    assert.throws(point.commit, /consumed/);
    h.store.destroy();
    assert.equal(initial.totalHeight, 52);
    assert.equal(point.geometry.heightOf(0), 50);
});

test('aggregate revision advances only for an effective accepted snapshot, not expansion or repeated sibling values', async () => {
    const h = harness({ blockSize: 1, initialRowCount: { kind: 'known', count: 3 } });
    const revision = h.store.getAggregateVersion();
    h.store.setRange(0, 1);
    h.pending[0].resolve({
        startRow: 0,
        nodes: [
            {
                kind: 'group',
                key: encodeHierarchyKey('north'),
                label: 'North',
                childCount: { kind: 'final', count: 1 },
            },
        ],
        rowCount: { kind: 'final', count: 3 },
        parentAggregate: { revision: 'root:1', status: 'partial', values: {} },
    });
    await flush();
    assert.equal(h.store.getAggregateVersion(), revision + 1);
    groups(h.pending[1], ['south'], 3, 1);
    await flush();
    assert.equal(h.store.getAggregateVersion(), revision + 2);
    assert.equal(h.store.getAggregate(null, 'amount'), 1000);
    h.store.commitExpansion(h.store.prepareExpansion(handleAt(h.store, 0), true)!);
    assert.equal(h.store.getAggregateVersion(), revision + 2);
    h.store.setRange(3, 3);
    groups(h.pending[2], ['west'], 3, 1);
    await flush();
    assert.equal(
        h.store.getAggregateVersion(),
        revision + 2,
        'equivalent complete values reuse the accepted snapshot',
    );
    h.store.destroy();
});

test('retiring collapsed group metadata invalidates its aggregate snapshot but preserves surviving totals and ranks', async () => {
    const h = harness({ rowGroupCols: ['region', 'team'] });
    h.store.setRange(0, 1);
    groups(h.pending[0], ['north', 'south'], 2, 2);
    await flush();
    const north = handleAt(h.store, 0);
    h.store.commitExpansion(h.store.prepareExpansion(north, true)!);
    h.store.setRange(1, 2);
    h.pending[1].resolve({
        startRow: 0,
        rowCount: { kind: 'final', count: 2 },
        nodes: ['team-a', 'team-b'].map((key) => ({
            kind: 'group',
            key: encodeHierarchyKey(key),
            label: key,
            childCount: { kind: 'final', count: 1 },
            childAggregate: { revision: key, status: 'complete', values: { amount: 50 } },
        })),
        parentAggregate: { revision: 'north:1', status: 'complete', values: { amount: 100 } },
    });
    await flush();
    const team = handleAt(h.store, 1);
    assert.equal(h.store.getAggregate(team, 'amount'), 50);
    h.store.commitExpansion(h.store.prepareExpansion(north, false)!);
    const revision = h.store.getAggregateVersion();
    const ranks = h.store.getIndex().getRankVersion();
    const visible = h.store.getVisibleCount();
    h.store.setMetadataLimit(h.store.getDiagnostics().metadataEntries - 1);
    assert.equal(h.store.getAggregate(team, 'amount'), undefined);
    assert.equal(h.store.getAggregateVersion(), revision + 1);
    assert.equal(h.store.getAggregate(north, 'amount'), 100);
    assert.equal(h.store.getAggregate(null, 'amount'), 1000);
    assert.equal(h.store.getIndex().getRankVersion(), ranks);
    assert.equal(h.store.getVisibleCount(), visible);
    h.store.destroy();
});

test('source slots remain real leaf addresses while visible count extent follows accepted sparse structure', async () => {
    const h = harness();
    assert.deepEqual(h.store.getRowCount(), { count: 2, kind: 'estimated' });
    assert.equal(h.store.getSourceSlotCount(), 0);
    h.store.setRange(0, 1);
    groups(h.pending[0], ['north', 'south'], 2, 2);
    await flush();
    assert.deepEqual(h.store.getRowCount(), { count: 2, kind: 'final' });
    assert.equal(h.store.getSourceIndex(0), undefined);
    assert.equal(h.store.getSourceSlotCount(), 0, 'groups cannot allocate source rows');
    const north = handleAt(h.store, 0);
    h.store.commitExpansion(h.store.prepareExpansion(north, true)!);
    assert.deepEqual(h.store.getRowCount(), { count: 4, kind: 'estimated' });
    h.store.setRange(1, 2);
    leaves(h.pending[1], 'north', 2);
    await flush();
    assert.deepEqual(h.store.getRowCount(), { count: 4, kind: 'final' });
    const slot = h.store.getSourceIndex(1)!;
    assert.equal(h.store.getSourceSlotCount(), 2);
    assert.equal(h.store.getSourceRow(slot)?.id, 'north-0');
    assert.equal(h.store.getDisplayIndex(slot), 1);
    assert.equal(h.store.getDisplayIndex(-1), undefined);
    h.store.commitExpansion(h.store.prepareExpansion(north, false)!);
    assert.equal(
        h.store.getDisplayIndex(slot),
        undefined,
        'loaded data is not an exposed rank when collapsed',
    );
    assert.equal(h.store.getSourceRow(slot)?.id, 'north-0');
    assert.deepEqual(h.store.getRowCount(), { count: 2, kind: 'final' });
    assert.equal(h.pending.length, 2, 'count/source getters and collapse never fetch');
    h.store.destroy();
    assert.equal(h.store.getSourceSlotCount(), 0);
});

test('remote data snapshots route parent-local block diagnostics and retain source count uncertainty', async () => {
    const h = harness({ initialRowCount: { kind: 'known', count: 1 } });
    assert.equal(h.store.getSnapshot().rowCount.kind, 'estimated');
    h.store.setRange(0, 0);
    groups(h.pending[0], ['north'], 1, 2);
    await flush();
    const north = handleAt(h.store, 0);
    h.store.commitExpansion(h.store.prepareExpansion(north, true)!);
    h.store.setRange(1, 2);
    const loading = h.store.getSnapshot();
    assert.equal(loading.pendingRequests, 1);
    assert.equal(loading.loadedRows, 0);
    assert.equal(loading.blocks.length, 2);
    assert.deepEqual(
        loading.blocks.map((block) => block.groupKeys),
        [[], [encodeHierarchyKey('north')]],
    );
    leaves(h.pending[1], 'north', 2);
    await flush();
    const accepted = h.store.getSnapshot();
    assert.equal(accepted.rowCount.kind, 'final');
    assert.equal(accepted.loadedRows, 2);
    assert.equal(accepted.pendingRequests, 0);
    assert.ok(Object.isFrozen(accepted));
    assert.ok(accepted.blocks.every((block) => Object.isFrozen(block.groupKeys)));
    h.store.refresh();
    assert.equal(h.store.getSourceSlotCount(), 0);
    assert.equal(h.store.getSnapshot().rowCount.kind, 'estimated');
    h.store.destroy();
});

test('root/group stores are lazy, parent-local and share budgets without leaf calls on synthetic descriptors', async () => {
    const h = harness();
    assert.equal(h.pending.length, 0);
    h.store.setRange(0, 1);
    assert.equal(h.pending.length, 1);
    groups(h.pending[0], ['north', 'south']);
    await flush();
    assert.equal(h.identities.length, 0);
    assert.equal(h.store.getVisibleCount(), 2);
    assert.equal(h.store.getAggregate(null, 'amount'), 1000);
    const north = handleAt(h.store, 0);
    const south = handleAt(h.store, 1);
    h.store.commitExpansion(h.store.prepareExpansion(north, true)!);
    h.store.commitExpansion(h.store.prepareExpansion(south, true)!);
    assert.equal(h.pending.length, 1);
    assert.equal(h.store.getVisibleCount(), 10);
    h.store.setRange(0, 9);
    assert.equal(h.pending.length, 3);
    assert.equal(h.store.getDiagnostics().requests.active, 2);
    assert.equal(h.store.getDiagnostics().requests.queued, 2);
    assert.equal(h.store.getDiagnostics().requests.maxPendingRequests, 4);
    assert.ok(
        h.pending
            .slice(1)
            .every((entry) => entry.request.groupKeys[0] === encodeHierarchyKey('north')),
    );
    for (let i = 1; i < 5; i++) {
        const pending = h.pending[i];
        assert.ok(pending);
        leaves(
            pending,
            pending.request.groupKeys[0] === encodeHierarchyKey('north') ? 'north' : 'south',
        );
        await flush();
    }
    assert.equal(h.store.getDiagnostics().payloadRows, 8);
    assert.equal(h.store.getDiagnostics().cachedBlocks, 4);
    assert.equal(h.identities.length, 8);
    assert.equal(h.store.getRow(1)?.id, 'north-0');
    assert.equal(h.store.getRow(6)?.id, 'south-0');
    h.store.destroy();
    h.store.destroy();
    assert.equal(h.destroys(), 1);
    assert.equal(h.store.getDiagnostics().requests.active, 0);
});

test('payload eviction/revisit preserves accepted sibling counts, structural handles and later ranks', async () => {
    const h = harness({
        maxBlocks: 1,
        blockSize: 1,
        initialRowCount: { kind: 'known', count: 1000 },
    });
    h.store.setRange(0, 0);
    groups(h.pending[0], ['north'], 2, 4);
    await flush();
    const north = handleAt(h.store, 0);
    h.store.commitExpansion(h.store.prepareExpansion(north, true)!);
    h.store.setRange(1, 1);
    leaves(h.pending[1], 'north');
    await flush();
    const node = h.store.getAt(1)!;
    const metadata = h.store.getDiagnostics().metadataEntries;
    h.store.setRange(2, 2);
    leaves(h.pending[2], 'north');
    await flush();
    assert.equal(h.store.getVisibleCount(), 6);
    assert.equal(h.store.getRow(1), undefined);
    assert.equal(h.store.getAt(1)?.kind, 'leaf');
    assert.equal(
        h.store.getAt(1)?.kind !== 'sparse' && h.store.getAt(1)?.handle,
        node.kind !== 'sparse' && node.handle,
    );
    h.store.setRange(1, 1);
    leaves(h.pending[3], 'north');
    await flush();
    assert.equal(h.store.getRow(1)?.id, 'north-0');
    assert.equal(h.store.getVisibleCount(), 6);
    assert.ok(h.store.getDiagnostics().cachedBlocks <= 1);
    assert.ok(h.store.getDiagnostics().metadataEntries <= metadata + 2);
    h.store.setRange(5, 5);
    h.pending[4].resolve({
        startRow: 1,
        nodes: [
            {
                kind: 'group',
                key: encodeHierarchyKey('south'),
                label: 'south',
                childCount: { kind: 'final', count: 4 },
            },
        ],
    });
    await flush();
    assert.equal(h.store.getVisibleCount(), 6);
    h.store.destroy();
});

test('duplicate typed sibling key from another block rejects the entire block', async () => {
    const h = harness({ blockSize: 1 });
    h.store.setRange(0, 1);
    groups(h.pending[0], ['north'], 2);
    await flush();
    groups(h.pending[1], ['north'], 2);
    await flush();
    assert.equal(h.store.getAt(1)?.kind, 'sparse');
    assert.equal(h.store.getRowStatus(1), 'error');
    h.store.destroy();
});

test('metadata overflow rejects rows/weights atomically and recovers after a budget increase', async () => {
    const h = harness({ maxHierarchyMetadataEntries: 2 });
    h.store.setRange(0, 1);
    groups(h.pending[0], ['north', 'south']);
    await flush();
    assert.equal(h.store.getAt(0)?.kind, 'sparse');
    assert.equal(h.store.getRowStatus(0), 'error');
    assert.equal(h.store.getDiagnostics().metadataEntries, 1);
    assert.equal(h.store.getAggregate(null, 'amount'), undefined);
    h.store.setMetadataLimit(8);
    h.store.retryFailed();
    groups(h.pending[1], ['north', 'south']);
    await flush();
    assert.equal(h.store.getAt(0)?.kind, 'group');
    assert.equal(h.store.getAggregate(null, 'amount'), 1000);
    const before = h.store.getDiagnostics();
    assert.throws(() => h.store.setMetadataLimit(1), /metadata.*budget/i);
    assert.equal(h.store.getDiagnostics().visibleCount, before.visibleCount);
    assert.equal(h.store.setMetadataLimit(8), false);
    h.store.destroy();
});

test('metadata pressure reclaims only collapsed descendants in the same accepted response, preserving visible ranks and source epochs', async () => {
    const h = harness({ maxHierarchyMetadataEntries: 5 });
    h.store.setRange(0, 1);
    groups(h.pending[0], ['north', 'south'], 2, 2);
    await flush();
    const north = handleAt(h.store, 0);
    const south = handleAt(h.store, 1);
    h.store.commitExpansion(h.store.prepareExpansion(north, true)!);
    h.store.setRange(1, 2);
    leaves(h.pending[1], 'north', 2);
    await flush();
    const identityRevision = h.store.getSourceIdentityRevision();
    assert.equal(h.store.getDiagnostics().metadataEntries, 5);
    h.store.commitExpansion(h.store.prepareExpansion(north, false)!);
    h.store.commitExpansion(h.store.prepareExpansion(south, true)!);
    h.store.setRange(2, 3);
    leaves(h.pending[2], 'south', 2);
    await flush();
    assert.equal(h.store.getAt(0)?.handle, north);
    assert.equal(h.store.getAt(1)?.handle, south);
    assert.equal(h.store.getRow(2)?.id, 'south-0');
    assert.equal(h.store.getRow(3)?.id, 'south-1');
    assert.equal(h.store.getVisibleCount(), 4);
    assert.equal(h.store.getDiagnostics().metadataEntries, 5);
    assert.ok(h.store.getSourceIdentityRevision() > identityRevision);
    assert.equal(h.store.getSourceIndexById('north-0'), undefined);
    h.store.commitExpansion(h.store.prepareExpansion(south, false)!);
    h.store.commitExpansion(h.store.prepareExpansion(north, true)!);
    h.store.setRange(1, 2);
    leaves(h.pending[3], 'north', 2);
    await flush();
    assert.equal(h.store.getRow(1)?.id, 'north-0');
    assert.equal(h.store.getDiagnostics().metadataEntries, 5);
    h.store.destroy();
});

test('an incoming response that still cannot fit after reclamation leaves collapsed metadata and source epoch unchanged', async () => {
    const h = harness({ maxHierarchyMetadataEntries: 7, blockSize: 5 });
    h.store.setRange(0, 1);
    groups(h.pending[0], ['north', 'south'], 2, 5);
    await flush();
    const north = handleAt(h.store, 0);
    const south = handleAt(h.store, 1);
    h.store.commitExpansion(h.store.prepareExpansion(north, true)!);
    h.store.setRange(1, 4);
    leaves(h.pending[1], 'north', 4);
    await flush();
    h.store.commitExpansion(h.store.prepareExpansion(north, false)!);
    h.store.commitExpansion(h.store.prepareExpansion(south, true)!);
    h.store.setRange(2, 6);
    const before = h.store.getIndex().getVersion();
    const identityRevision = h.store.getSourceIdentityRevision();
    leaves(h.pending[2], 'south', 5);
    await flush();
    assert.equal(h.store.getRowStatus(2), 'error');
    assert.equal(h.store.getIndex().getVersion(), before);
    assert.equal(h.store.getSourceIdentityRevision(), identityRevision);
    assert.equal(h.store.getIndex().getChildAt(north, 3)?.kind, 'leaf');
    assert.equal(h.store.getDiagnostics().metadataEntries, 7);
    h.store.destroy();
});

test('lowering a metadata budget can atomically reclaim collapsed children but not retained expanded intent', async () => {
    const h = harness({ maxHierarchyMetadataEntries: 10 });
    h.store.setRange(0, 1);
    groups(h.pending[0], ['north', 'south'], 2, 2);
    await flush();
    const north = handleAt(h.store, 0);
    h.store.commitExpansion(h.store.prepareExpansion(north, true)!);
    h.store.setRange(1, 2);
    leaves(h.pending[1], 'north', 2);
    await flush();
    assert.throws(() => h.store.setMetadataLimit(4), /metadata.*budget/i);
    assert.equal(h.store.getIndex().getChildAt(north, 0)?.kind, 'leaf');
    h.store.commitExpansion(h.store.prepareExpansion(north, false)!);
    assert.equal(h.store.setMetadataLimit(4), true);
    assert.equal(h.store.getDiagnostics().metadataEntries, 4);
    assert.equal(h.store.getIndex().getChildAt(north, 0), undefined);
    assert.equal(h.store.getVisibleCount(), 2);
    h.store.destroy();
});

test('a demanded child refetch shrinks and grows its own count without stale payloads or incorrect sibling ranks', async () => {
    const h = harness({ maxBlocks: 1 });
    h.store.setRange(0, 1);
    groups(h.pending[0], ['north', 'south'], 2, 2);
    await flush();
    const north = handleAt(h.store, 0);
    const south = handleAt(h.store, 1);
    h.store.commitExpansion(h.store.prepareKnownExpansion(true)!);
    h.store.setRange(1, 2);
    leaves(h.pending[1], 'north', 2);
    await flush();
    assert.equal(h.store.getVisibleCount(), 6);
    assert.equal(h.store.getIndex().getRank(south), 3);
    h.store.setRange(4, 5);
    leaves(h.pending[2], 'south', 2);
    await flush();
    h.store.setRange(1, 2);
    leaves(h.pending[3], 'north', 1);
    await flush();
    assert.equal(h.store.getIndex().getChildCount(north), 1);
    assert.equal(h.store.getVisibleCount(), 5);
    assert.equal(h.store.getIndex().getRank(south), 2);
    assert.equal(h.store.getSourceIndexById('north-1'), undefined);
    h.store.setRange(3, 4);
    leaves(h.pending[4], 'south', 2);
    await flush();
    h.store.setRange(1, 1);
    assert.equal(h.pending[5].request.endRow, 1, 'request reflects the accepted short count');
    leaves(h.pending[5], 'north', 3);
    await flush();
    assert.equal(h.store.getIndex().getChildCount(north), 3);
    assert.equal(h.store.getVisibleCount(), 7);
    assert.equal(h.store.getIndex().getRank(south), 4);
    assert.equal(h.pending[6].request.startRow, 0);
    assert.equal(h.pending[6].request.endRow, 2, 'grown count refills the formerly terminal block');
    leaves(h.pending[6], 'north', 3);
    await flush();
    assert.equal(h.store.getRow(1)?.id, 'north-0');
    assert.equal(h.store.getRow(2)?.id, 'north-1');
    assert.equal(h.store.getRowStatus(3), 'idle', 'new tail is not a fabricated loaded row');
    h.store.setRange(3, 3);
    leaves(h.pending[7], 'north', 3);
    await flush();
    assert.equal(h.store.getRow(3)?.id, 'north-2');
    assert.equal(h.store.getIndex().getRank(south), 4);
    assert.ok(h.store.getDiagnostics().payloadRows <= 2);
    h.store.destroy();
});

test('collapse and source replacement detach ignored-abort results and destroy each source once', async () => {
    const h = harness();
    h.store.setRange(0, 1);
    groups(h.pending[0], ['north', 'south']);
    await flush();
    const north = handleAt(h.store, 0);
    h.store.commitExpansion(h.store.prepareExpansion(north, true)!);
    h.store.setRange(1, 1);
    const stale = h.pending[1];
    h.store.commitExpansion(h.store.prepareExpansion(north, false)!);
    assert.equal(stale.request.signal.aborted, true);
    leaves(stale, 'stale');
    await flush();
    assert.equal(h.store.getDiagnostics().payloadRows, 0);
    let replacements = 0;
    h.store.setDatasource({
        getRows: (): Promise<never> => new Promise(() => {}),
        destroy: (): void => {
            replacements++;
        },
    });
    assert.equal(h.destroys(), 1);
    h.store.destroy();
    h.store.destroy();
    assert.equal(replacements, 1);
});

test('remote group/grand totals belong to the same index and do not enter leaf identity', async () => {
    const h = harness({ groupTotals: true, grandTotal: true });
    assert.equal(h.store.getVisibleCount(), 3);
    assert.equal(h.store.getAt(2)?.kind, 'aggregate');
    h.store.setRange(0, 2);
    groups(h.pending[0], ['north', 'south'], 2, 1);
    await flush();
    const north = handleAt(h.store, 0);
    h.store.commitExpansion(h.store.prepareExpansion(north, true)!);
    assert.equal(h.store.getVisibleCount(), 5);
    assert.equal(h.store.getAt(2)?.kind, 'aggregate');
    assert.equal(h.store.getAt(4)?.kind, 'aggregate');
    const grand = h.store.getAt(4)!;
    assert.equal(grand.kind === 'aggregate' && grand.totalKind, 'grandTotal');
    assert.equal(grand.kind !== 'sparse' && h.store.getIndex().getRank(grand.handle), 4);
    h.store.setRange(0, 4);
    leaves(h.pending[1], 'north', 1);
    await flush();
    assert.equal(h.identities.length, 1);
    assert.equal(h.store.getAggregate(north, 'amount'), 100);
    h.store.commitExpansion(h.store.prepareExpansion(north, false)!);
    assert.equal(h.store.getVisibleCount(), 3);
    assert.equal(grand.kind !== 'sparse' && h.store.getIndex().getRank(grand.handle), 2);
    h.store.destroy();
});

test('scope/totals/context changes reset generations without eager requests and old delivery cannot publish', async () => {
    const h = harness();
    h.store.setRange(0, 1);
    const stale = h.pending[0];
    const query = {
        sort: [],
        filters: {},
        quickFilter: '',
        groupKeys: [],
        rowGroupCols: ['region'],
        valueCols: [{ colId: 'amount', aggFunc: 'sum' }],
        aggregationScope: 'all' as const,
        groupTotals: true,
        grandTotal: true,
    };
    h.store.setQuery(query);
    assert.equal(stale.request.signal.aborted, true);
    const generation = h.store.getGeneration();
    h.store.setQuery(query);
    assert.equal(h.store.getGeneration(), generation);
    assert.equal(h.pending.length, 1);
    groups(stale, ['late', 'stale']);
    await flush();
    assert.equal(h.store.getAt(0)?.kind, 'sparse');
    assert.equal(h.store.getAggregate(null, 'amount'), undefined);
    h.store.setRange(0, 1);
    assert.equal(h.pending[1].request.aggregationScope, 'all');
    assert.equal(h.pending[1].request.grandTotal, true);
    assert.equal(h.pending[1].request.generation, generation);
    h.store.destroy();
});

test('reentrant leaf identity refresh discards the entire response and all its provisional IDs', async () => {
    const h = harness({
        getRowId: (row): string => {
            store.refresh();
            return row.id;
        },
    });
    const store = h.store;
    store.setRange(0, 1);
    groups(h.pending[0], ['north', 'south']);
    await flush();
    const north = handleAt(store, 0);
    store.commitExpansion(store.prepareExpansion(north, true)!);
    store.setRange(1, 2);
    leaves(h.pending[1], 'north');
    await flush();
    assert.equal(store.getDiagnostics().payloadRows, 0);
    assert.equal(store.getSourceIndexById('north-0'), undefined);
    assert.equal(store.getAt(0)?.kind, 'sparse');
    store.destroy();
});

test('older estimated blocks cannot downgrade an accepted exact child count after eviction/revisit', async () => {
    const h = harness({ blockSize: 1, maxBlocks: 2 });
    h.store.setRange(0, 1);
    groups(h.pending[0], ['north'], 2);
    groups(h.pending[1], ['south'], 2);
    await flush();
    const north = handleAt(h.store, 0);
    h.store.commitExpansion(h.store.prepareExpansion(north, true)!);
    h.store.setRange(1, 2);
    leaves(h.pending[3], 'north', 2);
    await flush();
    h.pending[2].resolve({
        startRow: 0,
        nodes: [{ kind: 'leaf', data: { id: 'north-0', amount: 1 } }],
        rowCount: { kind: 'estimated', count: 1_000_000 },
    });
    await flush();
    assert.equal(h.store.getIndex().getChildCount(north), 2);
    assert.equal(h.store.getIndex().getChildExtent(north), 'final');
    assert.equal(h.store.getVisibleCount(), 4);
    h.store.setRange(0, -1);
    h.store.setRange(1, 1);
    await flush();
    assert.equal(h.store.getIndex().getChildCount(north), 2);
    h.store.destroy();
});

test('remote expansion restore retains pending typed paths without fetching and shares their metadata prefixes', async () => {
    const h = harness({ rowGroupCols: ['region', 'team'], maxHierarchyMetadataEntries: 8 });
    const expansion = {
        defaultExpandedDepth: 0,
        overrides: [
            {
                key: {
                    mode: 'group' as const,
                    columns: ['region', 'team'],
                    kind: 'branch' as const,
                    path: ['north', 'A'].map(encodeHierarchyKey),
                },
                expanded: true,
            },
            {
                key: {
                    mode: 'group' as const,
                    columns: ['region', 'team'],
                    kind: 'branch' as const,
                    path: ['north', 'B'].map(encodeHierarchyKey),
                },
                expanded: true,
            },
        ],
    };
    const change = h.store.prepareExpansionState(expansion)!;
    assert.equal(h.pending.length, 0);
    h.store.commitExpansion(change);
    assert.equal(h.store.getDiagnostics().metadataEntries, 4);
    assert.equal(h.store.getHierarchyState().mode, 'group');
    h.store.setRange(0, 1);
    groups(h.pending[0], ['north', 'south'], 2, 2);
    await flush();
    assert.equal(h.store.getDiagnostics().metadataEntries, 6);
    const north = handleAt(h.store, 0);
    h.store.commitExpansion(h.store.prepareExpansion(north, true)!);
    h.store.setRange(1, 2);
    groups(h.pending[1], ['A', 'B'], 2, 1000);
    await flush();
    const a = handleAt(h.store, 1);
    const b = handleAt(h.store, 1002);
    assert.equal(h.store.getIndex().isExpanded(a), true);
    assert.equal(h.store.getIndex().isExpanded(b), true);
    assert.equal(h.store.getVisibleCount(), 2004);
    assert.equal(h.pending.length, 2);
    assert.equal(h.store.getDiagnostics().metadataEntries, 7);
    h.store.destroy();
});

test('remote pending restore overflow and stale candidate leave index/state/request owners untouched', () => {
    const h = harness({ rowGroupCols: ['region', 'team'], maxHierarchyMetadataEntries: 2 });
    const before = h.store.getDiagnostics();
    const expansion = {
        defaultExpandedDepth: 0,
        overrides: [
            {
                key: {
                    mode: 'group' as const,
                    columns: ['region', 'team'],
                    kind: 'branch' as const,
                    path: ['north', 'A'].map(encodeHierarchyKey),
                },
                expanded: true,
            },
        ],
    };
    assert.throws(() => h.store.prepareExpansionState(expansion), /metadata.*budget/i);
    assert.equal(h.pending.length, 0);
    assert.deepEqual(h.store.getDiagnostics(), before);
    h.store.setMetadataLimit(8);
    const change = h.store.prepareExpansionState(expansion)!;
    h.store.refresh();
    assert.throws(() => h.store.commitExpansion(change), /stale|candidate/i);
    assert.equal(h.store.getDiagnostics().metadataEntries, 1);
    h.store.destroy();
});

test('pending intent is pruned only after authoritative complete sibling metadata proves absence', async () => {
    const h = harness({
        rowGroupCols: ['region', 'team'],
        blockSize: 1,
        maxHierarchyMetadataEntries: 12,
    });
    h.store.commitExpansion(
        h.store.prepareExpansionState({
            defaultExpandedDepth: 0,
            overrides: [
                {
                    key: {
                        mode: 'group',
                        columns: ['region', 'team'],
                        kind: 'branch',
                        path: ['missing', 'A'].map(encodeHierarchyKey),
                    },
                    expanded: true,
                },
            ],
        })!,
    );
    h.store.setRange(0, 1);
    groups(h.pending[0], ['north'], 2);
    await flush();
    let state = h.store.getHierarchyState();
    if (state.mode === 'flat') assert.fail();
    assert.equal(state.expansion.overrides.length, 1);
    groups(h.pending[1], ['south'], 2);
    await flush();
    state = h.store.getHierarchyState();
    if (state.mode === 'flat') assert.fail();
    assert.equal(state.expansion.overrides.length, 0);
    assert.equal(h.store.getDiagnostics().metadataEntries, 4);
    h.store.destroy();
});

test('server expand-all changes only accepted known branches and does not fetch future children', async () => {
    const h = harness({ rowGroupCols: ['region', 'team'], blockSize: 1 });
    h.store.setRange(0, 0);
    groups(h.pending[0], ['north'], 2, 2);
    await flush();
    h.store.commitExpansion(h.store.prepareKnownExpansion(true)!);
    assert.equal(h.pending.length, 1);
    const north = handleAt(h.store, 0);
    assert.equal(h.store.getIndex().isExpanded(north), true);
    h.store.setRange(1, 1);
    groups(h.pending[1], ['A'], 2, 1);
    await flush();
    assert.equal(h.store.getIndex().isExpanded(handleAt(h.store, 1)), false);
    h.store.destroy();
});

test('duplicate real leaf IDs reject a whole child block and warn once across demanded retries', async (context) => {
    const warn = context.mock.method(console, 'warn', (): void => {});
    const h = harness({ getRowId: (): string => 'duplicate' });
    h.store.setRange(0, 1);
    groups(h.pending[0], ['north', 'south']);
    await flush();
    const north = handleAt(h.store, 0);
    h.store.commitExpansion(h.store.prepareExpansion(north, true)!);
    h.store.setRange(1, 2);
    leaves(h.pending[1], 'north');
    await flush();
    assert.equal(h.store.getRowStatus(1), 'error');
    assert.equal(h.store.getDiagnostics().payloadRows, 0);
    assert.equal(warn.mock.callCount(), 1);
    h.store.retryFailed();
    leaves(h.pending[2], 'north');
    await flush();
    assert.equal(warn.mock.callCount(), 1);
    assert.equal(h.store.getSourceIndexById('duplicate'), undefined);
    h.store.destroy();
});

test('million-per-parent sparse jumps request one parent-local block without allocating skipped descriptors', async () => {
    const h = harness({ blockSize: 1 });
    h.store.setRange(0, 1);
    groups(h.pending[0], ['north'], 2, 1_000_000);
    groups(h.pending[1], ['south'], 2, 1_000_000);
    await flush();
    const north = handleAt(h.store, 0);
    const south = handleAt(h.store, 1);
    h.store.commitExpansion(h.store.prepareExpansion(north, true)!);
    h.store.commitExpansion(h.store.prepareExpansion(south, true)!);
    assert.equal(h.store.getVisibleCount(), 2_000_002);
    h.store.setRange(1_000_000, 1_000_000);
    assert.equal(h.pending.length, 3);
    assert.equal(h.pending[2].request.startRow, 999_999);
    leaves(h.pending[2], 'north', 1_000_000);
    await flush();
    assert.equal(h.store.getRow(1_000_000)?.id, 'north-999999');
    assert.ok(h.store.getDiagnostics().metadataEntries <= 6);
    assert.equal(h.store.getDiagnostics().payloadRows, 1);
    h.store.destroy();
});
