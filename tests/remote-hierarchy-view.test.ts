import assert from 'node:assert/strict';
import { test } from 'node:test';
import { RemoteHierarchyView } from '../src/data/hierarchy/RemoteHierarchyView.ts';
import { ServerSideRowModel } from '../src/model/RemoteRowModel.ts';
import { RowIdentityModel } from '../src/model/RowIdentityModel.ts';
import { encodeHierarchyKey } from '../src/data/hierarchy/HierarchyKey.ts';
import type { RemoteRowsRequest, RemoteRowsResult } from '../src/data/remote/RemoteTypes';
import type { AggregateFormatterParams } from '../src/data/hierarchy/HierarchyTypes';
interface Row {
    id: string;
    amount: number;
}
interface Pending {
    request: Readonly<RemoteRowsRequest>;
    resolve: (response: RemoteRowsResult<Row>) => void;
}
async function flush(): Promise<void> {
    for (let i = 0; i < 10; i++) await Promise.resolve();
}

test('aggregate-only empty-root response invalidates the bound view without changing source or rank revisions', async () => {
    const h = harness(2, 0);
    const before = h.view();
    const data = h.model.getDataVersion();
    const mapping = h.model.getMappingVersion();
    const indexVersion = h.model.getHierarchyStore()!.getIndex().getVersion();
    h.model.setRange({ first: 0, last: 0 });
    assert.equal(h.pending.length, 1);
    h.pending[0].resolve({
        startRow: 0,
        rowCount: { kind: 'final', count: 0 },
        nodes: [],
        parentAggregate: { revision: 'root', status: 'complete', values: { amount: 0 } },
    });
    await flush();
    assert.equal(h.model.getDataVersion(), data);
    assert.equal(h.model.getMappingVersion(), mapping);
    assert.equal(h.model.getHierarchyStore()!.getIndex().getVersion(), indexVersion);
    assert.equal(before.isCurrent(), false, 'aggregate snapshot is a separate binding participant');
    assert.equal(h.view().getHierarchyCellValue(0, 'amount', false), '$0');
    assert.equal(
        h.model.getRemoteDataState().blocks.some((block) => block.status === 'error'),
        false,
    );
    h.model.destroy();
});

test('only final empty server root proves zero eligible leaves, with no unfiltered source-count claim under filtering', async () => {
    for (const filtered of [false, true]) {
        const h = harness();
        if (filtered)
            h.model
                .prepareState({
                    version: 1,
                    sort: [],
                    filters: {},
                    quickFilter: 'missing',
                    pagination: { enabled: false, page: 0, pageSize: 2 },
                })
                .commit();
        h.model.setRange({ first: 0, last: 1 });
        h.pending[0].resolve({ startRow: 0, rowCount: { kind: 'final', count: 0 }, nodes: [] });
        await flush();
        const counts = h.view().getCounts();
        assert.equal(counts.visibleNodes, 1, 'grand total does not establish nonempty source data');
        assert.equal(counts.eligibleRows, 0);
        assert.equal(counts.sourceRows, filtered ? null : 0);
        h.model.destroy();
    }
});
function harness(
    maxBlocks = 2,
    initialCount = 2,
): {
    model: ServerSideRowModel<Row>;
    pending: Pending[];
    formats: Readonly<AggregateFormatterParams>[];
    view: () => RemoteHierarchyView<Row>;
} {
    const pending: Pending[] = [];
    const formats: Readonly<AggregateFormatterParams>[] = [];
    const model = new ServerSideRowModel<Row>(
        {
            datasource: {
                getRows: (request): Promise<RemoteRowsResult<Row>> =>
                    new Promise((resolve) => pending.push({ request, resolve })),
            },
            initialRowCount: {
                kind: initialCount === 0 ? 'estimated' : 'known',
                count: initialCount,
            },
            blockSize: 2,
            maxBlocks,
            prefetchBlocks: 0,
            retryCount: 0,
            groupTotals: true,
            grandTotal: true,
            valueCols: [{ colId: 'amount', aggFunc: 'sum' }],
            getRowId: (row): string => row.id,
        },
        { rowGroupCols: ['region'] },
    );
    return {
        model,
        pending,
        formats,
        view: (): RemoteHierarchyView<Row> =>
            new RemoteHierarchyView({
                model,
                autoColumnId: '__next_grid_group__',
                aggregateFormatter: (params): string => {
                    formats.push(params);
                    return `$${params.value}`;
                },
            }),
    };
}
async function root(h: ReturnType<typeof harness>): Promise<void> {
    h.model.setRange({ first: 0, last: 2 });
    h.pending[0].resolve({
        startRow: 0,
        rowCount: { kind: 'final', count: 2 },
        nodes: ['north', 'south'].map((key) => ({
            kind: 'group',
            key: encodeHierarchyKey(key),
            label: key === 'north' ? 'North' : 'South',
            childCount: { kind: 'final', count: 2 },
            childAggregate: {
                revision: key,
                status: key === 'north' ? 'partial' : 'complete',
                values: { amount: key === 'north' ? 60 : 30 },
            },
        })),
        parentAggregate: { revision: 'root', status: 'complete', values: { amount: 1000 } },
    });
    await flush();
}
function expand(h: ReturnType<typeof harness>, rank: number): void {
    const node = h.model.getHierarchyStore()!.getAt(rank)!;
    if (node.kind !== 'group') assert.fail('Expected group');
    h.model.prepareHierarchyExpansion(node.handle, true)!.commit();
}
async function children(
    h: ReturnType<typeof harness>,
    rank: number,
    key: string,
): Promise<readonly Row[]> {
    h.model.setRange({ first: rank, last: rank + 1 });
    const data = [
        { id: `${key}-1`, amount: 10 },
        { id: `${key}-2`, amount: 20 },
    ];
    h.pending[h.pending.length - 1].resolve({
        startRow: 0,
        rowCount: { kind: 'final', count: 2 },
        nodes: data.map((row) => ({ kind: 'leaf', data: row })),
        parentAggregate: {
            revision: key,
            status: 'complete',
            values: { amount: key === 'north' ? 60 : 30 },
        },
    });
    await flush();
    return data;
}
test('remote view distinguishes unknown rows, real leaves and server-only aggregates without fetching on read', async () => {
    const h = harness();
    const initial = h.view();
    assert.equal(initial.getDisplayRow(0)?.node.kind, 'sparse');
    assert.equal(initial.getDisplayRow(0)?.availability, 'idle');
    assert.deepEqual(initial.getCounts(), {
        sourceRows: null,
        eligibleRows: null,
        loadedDataRows: 0,
        visibleNodes: 3,
        pageNodes: 3,
        displayExtent: 'estimated',
    });
    assert.equal(h.pending.length, 0);
    await root(h);
    assert.throws(() => initial.getCounts(), /stale/i);
    const collapsed = h.view();
    assert.equal(collapsed.getAutoColumnId(), '__next_grid_group__');
    assert.equal(collapsed.getDisplayRow(0)?.level, 1);
    assert.equal(collapsed.getDisplayRow(0)?.expandable, true);
    assert.equal(collapsed.getHierarchyCellValue(0, '__next_grid_group__', false), 'North');
    assert.equal(collapsed.getHierarchyCellValue(0, '__next_grid_group__', true), 'north');
    assert.equal(
        collapsed.getHierarchyCellValue(0, 'amount', false),
        undefined,
        'partial is not a complete scalar',
    );
    assert.equal(h.formats.length, 0);
    expand(h, 0);
    const unknown = h.view();
    assert.equal(unknown.getDisplayRow(1)?.node.kind, 'sparse');
    assert.equal(unknown.getDisplayRow(1)?.level, 2);
    assert.equal(unknown.getSourceIndex(1), undefined);
    assert.equal(unknown.getHierarchyCellValue(1, 'amount', false), undefined);
    assert.equal(h.pending.length, 1, 'expansion/read does not request children');
    const data = await children(h, 1, 'north');
    const view = h.view();
    assert.equal(view.getDisplayRow(1)?.node.kind, 'leaf');
    assert.equal(view.getDisplayRow(1)?.level, 2);
    assert.equal(view.getDisplayRow(1)?.availability, 'loaded');
    assert.equal(view.getDisplayRow(1)?.expandable, false);
    assert.equal(view.getSourceRow(view.getSourceIndex(1)!), data[0]);
    assert.equal(view.getSourceIndex(0), undefined);
    assert.equal(view.getSourceIndex(3), undefined);
    assert.equal(view.getDisplayRow(3)?.node.kind, 'aggregate');
    assert.equal(view.getHierarchyCellValue(3, '__next_grid_group__', false), 'North total');
    assert.equal(view.getHierarchyCellValue(3, 'amount', false), '$60');
    assert.equal(view.getHierarchyCellValue(5, 'amount', true), 1000);
    assert.equal(h.formats.length, 1, 'raw aggregate reads bypass formatter');
    assert.deepEqual(h.formats[0].node?.path, [encodeHierarchyKey('north')]);
    assert.equal(view.getCounts().loadedDataRows, 2);
    assert.equal(view.getCounts().sourceRows, null, 'slot capacity is not global source count');
    h.model.destroy();
    assert.throws(() => view.getCounts(), /stale|destroy/i);
});

test('request status alone does not expire the structural projection used by the same render frame', () => {
    const h = harness();
    const view = h.view();
    h.model.setRange({ first: 0, last: 1 });
    assert.equal(view.getDisplayRow(0)?.availability, 'loading');
    assert.equal(view.getCounts().visibleNodes, 3);
    h.model.destroy();
});

test('prepared remote view uses candidate rank/page state and rejects use after publication', async () => {
    const h = harness();
    await root(h);
    expand(h, 0);
    await children(h, 1, 'north');
    h.model
        .prepareState({
            version: 1,
            sort: [],
            filters: {},
            quickFilter: '',
            pagination: { enabled: true, page: 2, pageSize: 2 },
        })
        .commit();
    const store = h.model.getHierarchyStore()!;
    const north = store.getAt(0)!;
    if (north.kind !== 'group') assert.fail('Expected group');
    const change = h.model.prepareHierarchyExpansion(north.handle, false)!;
    const view = new RemoteHierarchyView({
        model: h.model,
        autoColumnId: '__next_grid_group__',
        change,
    });
    assert.equal(h.model.getTotalRowCount(), 6);
    assert.equal(view.getCounts().visibleNodes, 3);
    assert.equal(view.getCounts().pageNodes, 1);
    assert.equal(view.getDisplayRow(0)?.node.kind, 'aggregate');
    assert.equal(view.getHierarchyCellValue(0, '__next_grid_group__', false), 'Grand total');
    assert.equal(h.pending.length, 2);
    change.commit();
    assert.throws(() => view.getCounts(), /stale/i);
    assert.equal(h.view().getCounts().pageNodes, 1);
    h.model.destroy();
});

test('evicted leaves retain data metadata and no source T, rather than impersonating synthetic totals', async () => {
    const h = harness(1);
    await root(h);
    expand(h, 0);
    await children(h, 1, 'north');
    expand(h, 4);
    await children(h, 5, 'south');
    const view = h.view();
    assert.equal(view.getDisplayRow(1)?.node.kind, 'leaf');
    assert.equal(view.getDisplayRow(1)?.availability, 'idle');
    assert.equal(view.getSourceIndex(1), undefined);
    assert.equal(view.getSourceRow(0), undefined);
    assert.equal(view.getHierarchyCellValue(1, 'amount', false), undefined);
    assert.equal(h.formats.length, 0);
    assert.equal(view.getHierarchyCellValue(3, 'amount', true), 60);
    assert.equal(view.getCounts().visibleNodes, 9);
    assert.equal(view.getCounts().loadedDataRows, 2);
    h.model.setRange({ first: 1, last: 2 });
    assert.equal(h.view().getDisplayRow(1)?.availability, 'loading');
    h.model.destroy();
});

test('estimated-zero branches remain expandable and fetch only from visible frame demand', async () => {
    const h = harness();
    h.model.setRange({ first: 0, last: 1 });
    h.pending[0].resolve({
        startRow: 0,
        rowCount: { kind: 'final', count: 1 },
        nodes: [
            {
                kind: 'group',
                key: encodeHierarchyKey('zero'),
                label: 'Unknown',
                childCount: { kind: 'estimated', count: 0 },
            },
        ],
    });
    await flush();
    assert.equal(h.view().getDisplayRow(0)?.expandable, true);
    expand(h, 0);
    assert.equal(h.pending.length, 1);
    h.model.setRange({ first: 0, last: 0 });
    assert.equal(h.pending.length, 2);
    assert.deepEqual(h.pending[1].request.groupKeys, [encodeHierarchyKey('zero')]);
    h.pending[1].resolve({ startRow: 0, rowCount: { kind: 'final', count: 0 }, nodes: [] });
    await flush();
    assert.equal(h.view().getDisplayRow(0)?.expandable, false);
    h.model.setRange({ first: 0, last: 0 });
    assert.equal(h.pending.length, 2, 'authoritatively empty branches do not refetch');
    h.model.destroy();
});

test('remote view cannot be created from a destroyed hierarchy owner', () => {
    const h = harness();
    h.model.destroy();
    assert.throws(() => h.view(), /destroy/i);
});

test('prepared remote views reject expansion candidates from another hierarchy owner', async () => {
    const left = harness();
    const right = harness();
    await root(left);
    await root(right);
    const north = right.model.getHierarchyStore()!.getAt(0)!;
    if (north.kind !== 'group') assert.fail('Expected group');
    const change = right.model.prepareHierarchyExpansion(north.handle, true)!;
    assert.throws(
        () =>
            new RemoteHierarchyView({
                model: left.model,
                autoColumnId: '__next_grid_group__',
                change,
            }),
        /candidate|stale|owner|expansion/i,
    );
    assert.equal(left.model.getTotalRowCount(), 3);
    assert.equal(right.model.getTotalRowCount(), 3);
    left.model.destroy();
    right.model.destroy();
});

test('complete aggregate callbacks use the guard, reject invalid values and detect reentrant publication', async () => {
    const h = harness();
    await root(h);
    let guards = 0;
    const guarded = new RemoteHierarchyView({
        model: h.model,
        autoColumnId: '__next_grid_group__',
        runCallback: <R>(work: () => R): R => {
            guards++;
            return work();
        },
        aggregateFormatter: ({ value }): string => `sum:${value}`,
    });
    assert.equal(guarded.getHierarchyCellValue(1, 'amount', false), 'sum:30');
    assert.equal(guards, 1);
    assert.equal(guarded.getHierarchyCellValue(1, 'amount', true), 30);
    assert.equal(guarded.getHierarchyCellValue(0, 'amount', false), undefined);
    assert.equal(guards, 1, 'raw/partial reads never invoke formatter or guard');
    const invalid = new RemoteHierarchyView({
        model: h.model,
        autoColumnId: '__next_grid_group__',
        aggregateFormatter: (): string => 42 as unknown as string,
    });
    assert.throws(() => invalid.getHierarchyCellValue(1, 'amount', false), /return a string/);
    const reentrant = new RemoteHierarchyView({
        model: h.model,
        autoColumnId: '__next_grid_group__',
        aggregateFormatter: (): string => {
            h.model.prepareRefresh().commit();
            return 'retired';
        },
    });
    assert.throws(() => reentrant.getHierarchyCellValue(1, 'amount', false), /stale/i);
    h.model.destroy();
});

test('server structural reads expose immutable typed branch/data/total addresses with actual source identity', async (t) => {
    const h = harness();
    const identity = new RowIdentityModel(h.model, {
        kind: 'getter',
        sourceProvided: false,
        getRowId: (row: Row): string => row.id,
    });
    t.after((): void => {
        identity.destroy();
        h.model.destroy();
    });
    await root(h);
    expand(h, 0);
    const data = await children(h, 1, 'north');
    const view = new RemoteHierarchyView({ model: h.model, identity, autoColumnId: 'group' });
    const group = view.getDisplayedRowNode(0)!;
    const leaf = view.getDisplayedRowNode(1)!;
    const total = view.getDisplayedRowNode(3)!;
    const grand = view.getDisplayedRowNode(5)!;
    assert.equal(group.kind, 'group');
    assert.equal(leaf.kind, 'leaf');
    if (leaf.kind !== 'leaf') assert.fail('Expected actual leaf');
    assert.equal(leaf.data, data[0]);
    assert.equal(leaf.rowId, 'north-1');
    assert.deepEqual(leaf.key, {
        mode: 'group',
        columns: ['region'],
        path: [encodeHierarchyKey('north')],
        kind: 'data',
        dataIdentity: { kind: 'stable', rowId: 'north-1' },
    });
    assert.deepEqual(leaf.parent?.key, group.key);
    assert.equal(leaf.level, 2);
    assert.equal(view.getSourceDisplayIndex(leaf.sourceIndex), 1);
    assert.deepEqual(view.getSourceNodeKey(leaf.sourceIndex), leaf.key);
    assert.deepEqual(view.getDisplayNodeKey(1), leaf.key);
    assert.equal(view.getNodeDisplayIndex(leaf.key), 1);
    assert.equal(view.hasNode(leaf.key), true);
    assert.equal(
        view.getBranchHandle({
            mode: 'group',
            columns: ['region'],
            path: group.key.path,
            kind: 'branch',
        }),
        view.getDisplayRow(0)!.node.handle,
    );
    assert.equal(total.kind, 'aggregate');
    assert.equal(grand.kind, 'aggregate');
    if (total.kind !== 'aggregate' || grand.kind !== 'aggregate') assert.fail('Expected totals');
    assert.equal(total.key.kind, 'groupTotal');
    assert.deepEqual(total.values, { amount: 60 });
    assert.deepEqual(grand.values, { amount: 1000 });
    assert.equal(grand.key.kind, 'grandTotal');
    assert.equal(grand.parent, null);
    assert.equal(Object.isFrozen(leaf), true);
    assert.equal(Object.isFrozen(leaf.key), true);
    assert.equal(Object.isFrozen(leaf.key.path), true);
    assert.equal(Object.isFrozen(total.values), true);
    assert.equal(h.pending.length, 2, 'structural API reads do not fetch');
});

test('unavailable server leaves retain structural keys but never produce public fake T or synthetic node snapshots', async (t) => {
    const h = harness(1);
    const identity = new RowIdentityModel(h.model, {
        kind: 'getter',
        sourceProvided: false,
        getRowId: (row: Row): string => row.id,
    });
    t.after((): void => {
        identity.destroy();
        h.model.destroy();
    });
    await root(h);
    expand(h, 0);
    let view = new RemoteHierarchyView({ model: h.model, identity, autoColumnId: 'group' });
    assert.equal(
        view.getDisplayedRowNode(1),
        undefined,
        'sparse sibling has no invented public descriptor',
    );
    assert.equal(view.getDisplayNodeKey(1), undefined);
    await children(h, 1, 'north');
    view = new RemoteHierarchyView({ model: h.model, identity, autoColumnId: 'group' });
    const leaf = view.getDisplayedRowNode(1)!;
    if (leaf.kind !== 'leaf') assert.fail('Expected leaf');
    expand(h, 4);
    await children(h, 5, 'south');
    view = new RemoteHierarchyView({ model: h.model, identity, autoColumnId: 'group' });
    assert.equal(view.getDisplayRow(1)?.node.kind, 'leaf');
    assert.equal(view.getDisplayRow(1)?.availability, 'idle');
    assert.equal(view.getDisplayedRowNode(1), undefined);
    assert.equal(
        view.getNodeDisplayIndex(leaf.key),
        1,
        'accepted metadata still locates unavailable data',
    );
    assert.equal(view.hasNode(leaf.key), true);
    assert.equal(
        view.getSourceDisplayIndex(leaf.sourceIndex),
        undefined,
        'real source access remains availability filtered',
    );
    assert.deepEqual(view.getDisplayNodeKey(1), leaf.key);
    assert.equal(view.isSourceEligible(leaf.sourceIndex), false);
    assert.deepEqual([...view.getEligibleSourceIndices()], [2, 3]);
    assert.equal(h.pending.length, 3);
});

test('candidate structural ranks and nearest ancestors use the candidate page, not accepted display positions', async (t) => {
    const h = harness();
    const identity = new RowIdentityModel(h.model, {
        kind: 'getter',
        sourceProvided: false,
        getRowId: (row: Row): string => row.id,
    });
    t.after((): void => {
        identity.destroy();
        h.model.destroy();
    });
    await root(h);
    expand(h, 0);
    await children(h, 1, 'north');
    const accepted = new RemoteHierarchyView({ model: h.model, identity, autoColumnId: 'group' });
    const leaf = accepted.getDisplayNodeKey(1)!;
    const north = h.model.getHierarchyStore()!.getAt(0)!;
    if (north.kind !== 'group') assert.fail('Expected branch');
    const change = h.model.prepareHierarchyExpansion(north.handle, false)!;
    const candidate = new RemoteHierarchyView({
        model: h.model,
        identity,
        autoColumnId: 'group',
        change,
    });
    assert.equal(candidate.getNodeDisplayIndex(leaf), undefined);
    assert.equal(candidate.hasNode(leaf), true);
    assert.equal(candidate.getNearestVisibleAncestorIndex(leaf), 0);
    assert.equal(candidate.getDisplayedRowNode(1)?.kind, 'group');
    assert.equal(accepted.getNodeDisplayIndex(leaf), 1);
    assert.throws(
        () =>
            candidate.getBranchHandle({
                mode: 'group',
                kind: 'branch',
                columns: ['other'],
                path: [encodeHierarchyKey('north')],
            }),
        /schema/i,
    );
    assert.equal(
        candidate.getNodeDisplayIndex({ ...leaf, path: [encodeHierarchyKey('south')] }),
        undefined,
    );
    change.commit();
    assert.throws(() => candidate.getDisplayedRowNode(0), /stale|consumed/i);
});

test('hierarchy runtime node IDs are owner-scoped while structural branch keys are portable', async (t) => {
    const left = harness();
    const right = harness();
    const make = (h: ReturnType<typeof harness>): RemoteHierarchyView<Row> =>
        new RemoteHierarchyView({
            model: h.model,
            identity: new RowIdentityModel(h.model, null),
            autoColumnId: 'group',
        });
    t.after((): void => {
        left.model.destroy();
        right.model.destroy();
    });
    await root(left);
    await root(right);
    const first = make(left).getDisplayedRowNode(0)!;
    const second = make(right).getDisplayedRowNode(0)!;
    assert.notEqual(first.nodeId, second.nodeId);
    assert.deepEqual(first.key, second.key);
});
