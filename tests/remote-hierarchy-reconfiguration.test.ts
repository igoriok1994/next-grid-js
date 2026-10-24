import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ServerSideRowModel, InfiniteRowModel } from '../src/model/RemoteRowModel.ts';
import { RemoteHierarchyView } from '../src/data/hierarchy/RemoteHierarchyView.ts';
import { encodeHierarchyKey } from '../src/data/hierarchy/HierarchyKey.ts';
import type {
    RemoteRowsRequest,
    RemoteRowsResult,
    RemoteDatasource,
} from '../src/data/remote/RemoteTypes';
import type { LegacyGridState } from '../src/types';

interface Row {
    id: string;
    amount: number;
}
interface Pending {
    readonly request: Readonly<RemoteRowsRequest>;
    readonly resolve: (result: RemoteRowsResult<Row>) => void;
    readonly reject: (reason: Error) => void;
}
const state: Readonly<LegacyGridState> = {
    version: 1,
    sort: [],
    filters: {},
    quickFilter: '',
    pagination: { enabled: false, page: 0, pageSize: 2 },
};
async function flush(): Promise<void> {
    for (let i = 0; i < 10; i++) await Promise.resolve();
}
function source(): {
    datasource: RemoteDatasource<Row>;
    pending: Pending[];
    destroys: () => number;
} {
    const pending: Pending[] = [];
    let destroys = 0;
    return {
        datasource: {
            getRows: (request): Promise<RemoteRowsResult<Row>> =>
                new Promise((resolve, reject) => pending.push({ request, resolve, reject })),
            destroy: (): void => {
                destroys++;
            },
        },
        pending,
        destroys: (): number => destroys,
    };
}
function modelFor(s: ReturnType<typeof source>): ServerSideRowModel<Row> {
    return new ServerSideRowModel({
        datasource: s.datasource,
        initialRowCount: { kind: 'known', count: 4 },
        blockSize: 2,
        maxBlocks: 2,
        prefetchBlocks: 0,
        retryCount: 0,
        getRowId: (data): string => data.id,
    });
}

test('prepared flat/group transitions transfer one source without fetching, aborting or destroying during preparation', async () => {
    const s = source();
    const model = modelFor(s);
    model.setRange({ first: 0, last: 1 });
    const before = model.getRemoteDataState();
    const candidate = model.prepareHierarchyConfiguration({ rowGroupCols: ['region'] });
    assert.ok(candidate);
    assert.equal(model.getHierarchyStore(), null);
    assert.equal(s.pending[0].request.signal.aborted, false);
    assert.deepEqual(model.getRemoteDataState(), before);
    assert.equal(s.pending.length, 1);
    assert.equal(s.destroys(), 0);
    candidate.commit();
    assert.ok(model.getHierarchyStore());
    assert.equal(model.getRemoteDataState().pendingRequests, 0);
    assert.equal(s.pending[0].request.signal.aborted, true);
    assert.equal(s.destroys(), 0);
    assert.throws(() => candidate.commit(), /stale|consumed/i);
    model.setRange({ first: 0, last: 1 });
    assert.ok(s.pending[1].request.generation > s.pending[0].request.generation);
    assert.deepEqual(s.pending[1].request.rowGroupCols, ['region']);
    s.pending[0].resolve({
        startRow: 0,
        rows: [{ id: 'retired', amount: 1 }],
        rowCount: { kind: 'final', count: 1 },
    });
    await flush();
    assert.equal(model.getSourceIndexById('retired'), undefined);
    s.pending[1].resolve({
        startRow: 0,
        nodes: [
            {
                kind: 'group',
                key: encodeHierarchyKey('North'),
                label: 'North',
                childCount: { kind: 'final', count: 2 },
            },
        ],
        rowCount: { kind: 'final', count: 1 },
    });
    await flush();
    const store = model.getHierarchyStore()!;
    const north = store.getAt(0)!;
    if (north.kind !== 'group') assert.fail('Expected group');
    model.prepareHierarchyExpansion(north.handle, true)!.commit();
    model.setRange({ first: 1, last: 2 });
    const view = new RemoteHierarchyView({ model, autoColumnId: 'group' });
    model.prepareHierarchyConfiguration(null)!.commit();
    assert.equal(model.getHierarchyStore(), null);
    assert.equal(s.pending[2].request.signal.aborted, true);
    assert.throws(() => view.getCounts(), /stale/i);
    assert.equal(s.destroys(), 0);
    s.pending[2].resolve({
        startRow: 0,
        nodes: [{ kind: 'leaf', data: { id: 'old-child', amount: 4 } }],
        rowCount: { kind: 'final', count: 1 },
    });
    await flush();
    assert.equal(model.getSourceIndexById('old-child'), undefined);
    model.setRange({ first: 0, last: 1 });
    assert.ok(s.pending[3].request.generation > s.pending[2].request.generation);
    assert.deepEqual(s.pending[3].request.rowGroupCols, []);
    s.pending[3].resolve({
        startRow: 0,
        rows: [{ id: 'flat', amount: 2 }],
        rowCount: { kind: 'final', count: 1 },
    });
    await flush();
    assert.equal(model.getRow(0)?.id, 'flat');
    model.destroy();
    model.destroy();
    assert.equal(s.destroys(), 1);
});

test('disposed, rejected and superseded mode candidates leave accepted cache and datasource untouched', async () => {
    const s = source();
    const model = modelFor(s);
    model.setRange({ first: 0, last: 1 });
    s.pending[0].resolve({
        startRow: 0,
        rows: [
            { id: 'kept', amount: 2 },
            { id: 'second', amount: 3 },
        ],
    });
    await flush();
    const row = model.getRow(0);
    const before = model.getRemoteDataState();
    const discarded = model.prepareHierarchyConfiguration({ rowGroupCols: ['region'] })!;
    discarded.dispose();
    assert.throws(() => discarded.commit(), /stale|consumed/i);
    assert.equal(model.getRow(0), row);
    assert.deepEqual(model.getRemoteDataState(), before);
    assert.throws(() => model.prepareHierarchyConfiguration({ rowGroupCols: [] }), /group|column/i);
    assert.equal(model.getRow(0), row);
    const stale = model.prepareHierarchyConfiguration({ rowGroupCols: ['region'] })!;
    model.prepareState({ ...state, pagination: { enabled: true, page: 0, pageSize: 2 } }).commit();
    assert.throws(() => stale.commit(), /stale/i);
    stale.dispose();
    assert.equal(model.getHierarchyStore(), null);
    assert.equal(model.getRow(0), row);
    assert.equal(s.pending.length, 1);
    assert.equal(s.destroys(), 0);
    const abandoned = model.prepareHierarchyConfiguration({ rowGroupCols: ['region'] })!;
    model.destroy();
    abandoned.dispose();
    assert.throws(() => abandoned.commit(), /destroy|stale|consumed/i);
    assert.equal(s.destroys(), 1);
});

test('backend switches preserve processing/context and clamp candidate pages without notifications in preparation', async () => {
    const s = source();
    const context = { tenant: 'A' };
    let notifications = 0;
    const model = new ServerSideRowModel<Row>({
        datasource: s.datasource,
        context,
        initialRowCount: { kind: 'known', count: 5 },
        blockSize: 2,
        prefetchBlocks: 0,
        onChange: (): void => {
            notifications++;
        },
    });
    const processing = {
        ...state,
        sort: [{ colId: 'amount', direction: 'desc' as const }],
        quickFilter: 'north',
        pagination: { enabled: true, page: 2, pageSize: 2 },
    };
    model.prepareState(processing).commit();
    const before = notifications;
    const candidate = model.prepareHierarchyConfiguration(
        { rowGroupCols: ['region'] },
        { groupTotals: true, grandTotal: true, valueCols: [{ colId: 'amount', aggFunc: 'sum' }] },
    )!;
    assert.equal(notifications, before);
    assert.equal(candidate.totalRowCount, 6);
    assert.equal(candidate.pagination.page, 2);
    candidate.commit();
    assert.equal(notifications, before + 1);
    model.setRange({ first: 0, last: 1 });
    assert.equal(s.pending.length, 1);
    assert.deepEqual(s.pending[0].request.sort, processing.sort);
    assert.equal(s.pending[0].request.quickFilter, 'north');
    assert.equal(s.pending[0].request.context, context);
    assert.equal(s.pending[0].request.grandTotal, true);
    const generation = s.pending[0].request.generation;
    model.prepareHierarchyConfiguration(null)!.commit();
    assert.equal(model.getTotalRowCount(), 5);
    assert.equal(model.getPaginationState().page, 2);
    model.setRange({ first: 0, last: 0 });
    assert.ok(s.pending[1].request.generation > generation);
    assert.deepEqual(s.pending[1].request.sort, processing.sort);
    assert.equal(s.pending[1].request.context, context);
    assert.equal(s.pending[1].request.grandTotal, false);
    model.destroy();
});

test('source replacement invalidates a staged backend without transferring or destroying the replacement', () => {
    const s = source();
    const replacement = source();
    const model = modelFor(s);
    const staged = model.prepareHierarchyConfiguration({ rowGroupCols: ['region'] })!;
    model.setRemoteDatasource(replacement.datasource);
    assert.equal(s.destroys(), 1);
    assert.equal(replacement.destroys(), 0);
    assert.throws(() => staged.commit(), /stale/i);
    staged.dispose();
    assert.equal(s.destroys(), 1);
    assert.equal(replacement.destroys(), 0);
    model.prepareHierarchyConfiguration({ rowGroupCols: ['team'] })!.commit();
    model.setRange({ first: 0, last: 1 });
    assert.deepEqual(replacement.pending[0].request.rowGroupCols, ['team']);
    model.destroy();
    assert.equal(replacement.destroys(), 1);
});

test('no-op flat configuration reuses accepted payloads and infinite strategy still rejects hierarchy', async () => {
    const s = source();
    const model = modelFor(s);
    model.setRange({ first: 0, last: 1 });
    s.pending[0].resolve({
        startRow: 0,
        rows: [{ id: 'kept', amount: 3 }],
        rowCount: { kind: 'final', count: 1 },
    });
    await flush();
    const version = model.getDataVersion();
    assert.equal(model.prepareHierarchyConfiguration(null), null);
    assert.equal(model.getDataVersion(), version);
    assert.equal(model.getRow(0)?.id, 'kept');
    model.destroy();
    const another = source();
    const infinite = new InfiniteRowModel<Row>({ datasource: another.datasource });
    assert.throws(
        () => infinite.prepareHierarchyConfiguration({ rowGroupCols: ['region'] }),
        /serverSide/i,
    );
    infinite.destroy();
});

test('equivalent grouping configuration retains expansion overrides and accepted metadata', async () => {
    const s = source();
    const model = modelFor(s);
    model.prepareHierarchyConfiguration({ rowGroupCols: ['region'] })!.commit();
    model.setRange({ first: 0, last: 1 });
    s.pending[0].resolve({
        startRow: 0,
        nodes: [
            {
                kind: 'group',
                key: encodeHierarchyKey('North'),
                label: 'North',
                childCount: { kind: 'final', count: 2 },
            },
        ],
        rowCount: { kind: 'final', count: 1 },
    });
    await flush();
    const store = model.getHierarchyStore()!;
    const north = store.getAt(0)!;
    if (north.kind !== 'group') assert.fail('Expected group');
    model.prepareHierarchyExpansion(north.handle, true)!.commit();
    const before = model.getDataVersion();
    const policy = store.getHierarchyState();
    assert.equal(model.prepareHierarchyConfiguration({ rowGroupCols: ['region'] }), null);
    assert.equal(model.getDataVersion(), before);
    assert.equal(model.getHierarchyStore(), store);
    assert.equal(store.getHierarchyState(), policy);
    assert.equal(store.getIndex().isExpanded(north.handle), true);
    assert.equal(s.pending.length, 1);
    model.destroy();
});

test('cache switch clears retry timers and retired timer callbacks cannot request a new generation', async () => {
    const s = source();
    const timers = new Set<() => void>();
    const cleared: unknown[] = [];
    const model = new ServerSideRowModel<Row>({
        datasource: s.datasource,
        initialRowCount: { kind: 'known', count: 2 },
        blockSize: 2,
        prefetchBlocks: 0,
        retryCount: 1,
        setTimer: (callback): unknown => {
            timers.add(callback);
            return callback;
        },
        clearTimer: (timer): void => {
            cleared.push(timer);
            timers.delete(timer as () => void);
        },
    });
    model.setRange({ first: 0, last: 1 });
    s.pending[0].reject(new Error('Retry me'));
    await flush();
    assert.equal(timers.size, 1);
    const callback = [...timers][0];
    const staged = model.prepareHierarchyConfiguration({ rowGroupCols: ['region'] })!;
    assert.equal(timers.size, 1);
    staged.commit();
    assert.equal(timers.size, 0);
    assert.deepEqual(cleared, [callback]);
    callback();
    await flush();
    assert.equal(s.pending.length, 1);
    model.destroy();
    assert.equal(s.destroys(), 1);
});

test('destruction during an old request abort wins over installation and disposes the source once', () => {
    const s = source();
    const model = modelFor(s);
    model.setRange({ first: 0, last: 1 });
    s.pending[0].request.signal.addEventListener('abort', (): void => model.destroy());
    const staged = model.prepareHierarchyConfiguration({ rowGroupCols: ['region'] })!;
    staged.commit();
    assert.equal(s.destroys(), 1);
    assert.equal(model.getRemoteDataState().pendingRequests, 0);
    assert.throws(() => model.setRange({ first: 0, last: 1 }), /destroy/i);
    assert.throws(() => staged.commit(), /destroy|consumed|stale/i);
    model.destroy();
    assert.equal(s.destroys(), 1);
});

test('external non-ownership survives backend switches and source replacement', () => {
    const s = source();
    const replacement = source();
    const model = new ServerSideRowModel<Row>({ datasource: s.datasource, ownsDatasource: false });
    model.prepareHierarchyConfiguration({ rowGroupCols: ['region'] })!.commit();
    model.prepareHierarchyConfiguration(null)!.commit();
    model.setRemoteDatasource(replacement.datasource);
    model.destroy();
    assert.equal(s.destroys(), 0);
    assert.equal(replacement.destroys(), 0);
    s.datasource.destroy!();
    replacement.datasource.destroy!();
});

test('datasource cleanup failures are contained and do not lose the replacement owner', () => {
    const s = source();
    const replacement = source();
    const original = s.datasource.destroy!;
    s.datasource.destroy = (): void => {
        original();
        throw new Error('Cleanup failure');
    };
    const model = modelFor(s);
    model.prepareHierarchyConfiguration({ rowGroupCols: ['region'] })!.commit();
    assert.doesNotThrow(() => model.setRemoteDatasource(replacement.datasource));
    assert.equal(s.destroys(), 1);
    assert.match(model.getRemoteDataState().callbackError!, /Cleanup failure/);
    model.destroy();
    assert.equal(s.destroys(), 1);
    assert.equal(replacement.destroys(), 1);
});

test('prepared configuration exposes one guarded render-read projection without publishing or fetching', () => {
    const s = source();
    const model = modelFor(s);
    const candidate = model.prepareHierarchyConfiguration(
        { rowGroupCols: ['region'] },
        { grandTotal: true },
    )!;
    const view = new RemoteHierarchyView({
        model,
        autoColumnId: 'group',
        configuration: candidate,
    });
    assert.equal(model.getHierarchyStore(), null);
    assert.equal(model.getTotalRowCount(), 4);
    assert.equal(view.getCounts().visibleNodes, 5);
    assert.equal(view.getDisplayRow(0)?.node.kind, 'sparse');
    assert.equal(view.getHierarchyCellValue(4, 'group', false), 'Grand total');
    assert.equal(view.getHierarchyCellValue(4, 'amount', false), undefined);
    assert.equal(s.pending.length, 0);
    candidate.commit();
    assert.throws(() => view.getCounts(), /stale|consumed/i);
    const accepted = new RemoteHierarchyView({ model, autoColumnId: 'group' });
    assert.equal(accepted.getCounts().visibleNodes, 5);
    model.destroy();
    assert.equal(s.destroys(), 1);
});

test('render-read configuration rejects another model owner and becomes stale on dispose', () => {
    const leftSource = source();
    const rightSource = source();
    const left = modelFor(leftSource);
    const right = modelFor(rightSource);
    const candidate = right.prepareHierarchyConfiguration({ rowGroupCols: ['region'] })!;
    assert.throws(
        () =>
            new RemoteHierarchyView({
                model: left,
                autoColumnId: 'group',
                configuration: candidate,
            }),
        /owner|candidate/i,
    );
    const view = new RemoteHierarchyView({
        model: right,
        autoColumnId: 'group',
        configuration: candidate,
    });
    candidate.dispose();
    assert.throws(() => view.getCounts(), /stale|consumed/i);
    assert.equal(right.getHierarchyStore(), null);
    left.destroy();
    right.destroy();
    assert.equal(leftSource.destroys(), 1);
    assert.equal(rightSource.destroys(), 1);
});

for (const hierarchical of [false, true]) {
    test(`destruction inside source-replacement abort cannot resurrect ${hierarchical ? 'hierarchy' : 'flat'} cache or permits`, () => {
        const s = source();
        const replacement = source();
        const model = modelFor(s);
        if (hierarchical)
            model.prepareHierarchyConfiguration({ rowGroupCols: ['region'] })!.commit();
        model.setRange({ first: 0, last: 1 });
        s.pending[0].request.signal.addEventListener('abort', (): void => model.destroy());
        assert.doesNotThrow(() => model.setRemoteDatasource(replacement.datasource));
        assert.equal(model.getRemoteDataState().pendingRequests, 0);
        assert.equal(model.getRemoteDataState().blocks.length, 0);
        assert.equal(s.destroys(), 1);
        assert.equal(replacement.destroys(), 1);
        model.destroy();
        assert.equal(s.destroys(), 1);
        assert.equal(replacement.destroys(), 1);
    });
}
