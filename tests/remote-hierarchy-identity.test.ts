import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ServerSideRowModel } from '../src/model/RemoteRowModel.ts';
import { RowIdentityModel } from '../src/model/RowIdentityModel.ts';
import { GridCommandPipeline } from '../src/grid/GridCommandPipeline.ts';
import { GridEventService } from '../src/grid/GridEventService.ts';
import { GridStateModel } from '../src/grid/GridStateModel.ts';
import { ColumnModel } from '../src/model/ColumnModel.ts';
import { ValueService } from '../src/model/ValueService.ts';
import { encodeHierarchyKey } from '../src/data/hierarchy/HierarchyKey.ts';
import { RemoteHierarchyView } from '../src/data/hierarchy/RemoteHierarchyView.ts';
import type { RemoteRowsRequest, RemoteRowsResult } from '../src/data/remote/RemoteTypes';
import { REMOTE_FEATURE } from './fixtures/remoteFeature.ts';
interface Row {
    id: string;
    amount: number;
}
interface Pending {
    request: Readonly<RemoteRowsRequest>;
    resolve: (result: RemoteRowsResult<Row>) => void;
}
async function flush(): Promise<void> {
    for (let i = 0; i < 10; i++) await Promise.resolve();
}
function harness(): { rows: ServerSideRowModel<Row>; pending: Pending[] } {
    const pending: Pending[] = [];
    return {
        pending,
        rows: new ServerSideRowModel<Row>(
            {
                datasource: {
                    getRows: (request): Promise<RemoteRowsResult<Row>> =>
                        new Promise((resolve) => pending.push({ request, resolve })),
                },
                initialRowCount: { kind: 'known', count: 2 },
                blockSize: 1,
                maxBlocks: 1,
                prefetchBlocks: 0,
                retryCount: 0,
            },
            { rowGroupCols: ['region'] },
        ),
    };
}
async function north(h: ReturnType<typeof harness>): Promise<void> {
    h.rows.setRange({ first: 0, last: 0 });
    h.pending[0].resolve({
        startRow: 0,
        rowCount: { kind: 'final', count: 2 },
        nodes: [
            {
                kind: 'group',
                key: encodeHierarchyKey('North'),
                label: 'North',
                childCount: { kind: 'final', count: 1 },
            },
        ],
    });
    await flush();
    const node = h.rows.getHierarchyStore()!.getAt(0)!;
    if (node.kind !== 'group') assert.fail('Expected North group');
    h.rows.prepareHierarchyExpansion(node.handle, true)!.commit();
    h.rows.setRange({ first: 1, last: 1 });
    h.pending[1].resolve({
        startRow: 0,
        rowCount: { kind: 'final', count: 1 },
        nodes: [{ kind: 'leaf', data: { id: 'north', amount: 10 } }],
    });
    await flush();
}
async function retireAndReuse(
    h: ReturnType<typeof harness>,
    afterEviction?: () => void,
): Promise<void> {
    h.rows.setRange({ first: 2, last: 2 });
    h.pending[2].resolve({
        startRow: 1,
        rowCount: { kind: 'final', count: 2 },
        nodes: [
            {
                kind: 'group',
                key: encodeHierarchyKey('South'),
                label: 'South',
                childCount: { kind: 'final', count: 1 },
            },
        ],
    });
    await flush();
    afterEviction?.();
    h.rows.setRange({ first: 1, last: 1 });
    h.pending[3].resolve({ startRow: 0, rowCount: { kind: 'final', count: 0 }, nodes: [] });
    await flush();
    const south = h.rows.getHierarchyStore()!.getAt(1)!;
    if (south.kind !== 'group') assert.fail('Expected South group');
    h.rows.prepareHierarchyExpansion(south.handle, true)!.commit();
    h.rows.setRange({ first: 2, last: 2 });
    h.pending[4].resolve({
        startRow: 0,
        rowCount: { kind: 'final', count: 1 },
        nodes: [{ kind: 'leaf', data: { id: 'south', amount: 20 } }],
    });
    await flush();
}

test('retired source slots change the identity revision; payload eviction does not', async () => {
    const h = harness();
    const initial = h.rows.getSourceIdentityRevision();
    await north(h);
    const slot = h.rows.getSourceIndex(1)!;
    assert.equal(h.rows.getSourceIdentityRevision(), initial);
    const identity = new RowIdentityModel(h.rows, { kind: 'generated', strategy: 'index' });
    const oldId = identity.getRowId(slot)!;
    await retireAndReuse(h, (): void => {
        assert.equal(h.rows.getSourceIdentityRevision(), initial);
        assert.equal(identity.isSourceCurrent(), true);
        assert.equal(h.rows.getSourceRow(slot), undefined);
    });
    assert.equal(h.rows.getSourceIndex(2), slot, 'bounded slot was actually reused');
    assert.equal(h.rows.getSourceRow(slot)?.id, 'south');
    assert.ok(h.rows.getSourceIdentityRevision() > initial);
    assert.equal(identity.isSourceCurrent(), false);
    assert.throws(() => identity.getSourceIndexById(oldId), /source.*stale|stale.*source/i);
    assert.throws(
        () => identity.acceptSourceRevision(),
        /stale/i,
        'accepted old identity cannot be rehabilitated',
    );
    const replacement = new RowIdentityModel(h.rows, { kind: 'generated', strategy: 'index' });
    assert.notEqual(replacement.getRowId(slot), oldId);
    identity.destroy();
    replacement.destroy();
    h.rows.destroy();
});

test('fresh identity can seal a prepared query revision but accepted identity cannot silently rebind', () => {
    const h = harness();
    const accepted = new RowIdentityModel(h.rows, { kind: 'generated', strategy: 'index' });
    const candidate = new RowIdentityModel(
        h.rows,
        { kind: 'generated', strategy: 'index' },
        { deferSourceRevision: true },
    );
    const epoch = candidate.getDataEpoch();
    h.rows.prepareRefresh().commit();
    assert.equal(accepted.isSourceCurrent(), false);
    candidate.acceptSourceRevision();
    assert.equal(candidate.isSourceCurrent(), true);
    assert.equal(candidate.getDataEpoch(), epoch);
    h.rows.prepareHierarchyConfiguration(null)!.commit();
    assert.equal(candidate.isSourceCurrent(), false);
    assert.throws(() => candidate.acceptSourceRevision(), /stale/i);
    accepted.destroy();
    candidate.destroy();
    h.rows.destroy();
});

test('existing async frame replaces generated identity and clears old selection/ranges/focus before slot reuse can alias', async () => {
    const h = harness();
    const columns = new ColumnModel<Row>([{ key: 'id' }, { key: 'amount' }]);
    let epochs = 0;
    const pipeline = new GridCommandPipeline({
        remote: REMOTE_FEATURE,
        rowModel: h.rows,
        columnModel: columns,
        valueService: new ValueService<Row>(),
        stateModel: new GridStateModel(undefined, (id) => columns.hasColumn(id)),
        eventService: new GridEventService(),
        rowIdentity: { kind: 'generated', strategy: 'index' },
        rowSelection: { mode: 'multiple' },
        cellSelection: { mode: 'range' },
        hooks: {
            resetScrollTop: (): void => {},
            updatePresentation: (): void => {},
            scheduleRender: (): void => {},
            canFocus: (): boolean => true,
            ensureVisible: (): boolean => true,
            onDataEpochChanged: (): void => {
                epochs++;
            },
        },
    });
    pipeline.initialize();
    const publish = (): void => {
        const frame = pipeline.prepareDatasourceFrame()?.prepare(columns.getLayoutSnapshot());
        frame?.commit();
        frame?.emit();
    };
    await north(h);
    publish();
    const identity = pipeline.getIdentityModel();
    const epoch = identity.getDataEpoch();
    const id = identity.getRowId(h.rows.getSourceIndex(1)!)!;
    pipeline.setRowSelected({ displayIndex: 1 }, true);
    pipeline.setFocusedCell({ row: { displayIndex: 1 }, colId: 'amount' });
    pipeline.setCellRange(
        { row: { displayIndex: 1 }, colId: 'amount' },
        { row: { displayIndex: 1 }, colId: 'amount' },
    );
    assert.deepEqual(pipeline.getSelectionState().rowIds, [id]);
    assert.equal(pipeline.getSelectionState().ranges.length, 1);
    const before = epochs;
    await retireAndReuse(h);
    const transaction = pipeline.prepareDatasourceFrame()!.prepare(columns.getLayoutSnapshot());
    assert.equal(pipeline.getIdentityModel(), identity, 'preparation must not publish replacement');
    assert.deepEqual(pipeline.getSelectionState().rowIds, [id]);
    transaction.commit();
    transaction.emit();
    assert.notEqual(pipeline.getIdentityModel().getDataEpoch(), epoch);
    assert.deepEqual(pipeline.getSelectionState().rowIds, []);
    assert.deepEqual(pipeline.getSelectionState().ranges, []);
    assert.equal(pipeline.getFocusPosition(), null);
    assert.equal(epochs, before + 1);
    assert.notEqual(pipeline.getIdentityModel().getRowId(h.rows.getSourceIndex(2)!), id);
    pipeline.destroy();
});

test('generated structural data keys reject retired epochs and cannot impersonate accepted stable IDs', async () => {
    const h = harness();
    await north(h);
    const identity = new RowIdentityModel(h.rows, { kind: 'generated', strategy: 'index' });
    const before = new RemoteHierarchyView({ model: h.rows, identity, autoColumnId: 'group' });
    const key = before.getDisplayNodeKey(1)!;
    const branch = before.getDisplayNodeKey(0)!;
    if (key.mode !== 'group' || key.kind !== 'data') assert.fail('Expected data key');
    assert.equal(key.dataIdentity.kind, 'source');
    await retireAndReuse(h);
    const staleOwner = new RemoteHierarchyView({ model: h.rows, identity, autoColumnId: 'group' });
    assert.throws(() => staleOwner.getNodeDisplayIndex(key), /source.*stale|stale.*source/i);
    assert.equal(
        staleOwner.getNodeDisplayIndex(branch),
        0,
        'branch keys are independent of data epoch',
    );
    const nextIdentity = new RowIdentityModel(h.rows, { kind: 'generated', strategy: 'index' });
    const current = new RemoteHierarchyView({
        model: h.rows,
        identity: nextIdentity,
        autoColumnId: 'group',
    });
    assert.throws(() => current.getNodeDisplayIndex(key), /epoch/i);
    const next = current.getDisplayNodeKey(2)!;
    if (
        next.mode !== 'group' ||
        next.kind !== 'data' ||
        next.dataIdentity.kind !== 'source' ||
        key.dataIdentity.kind !== 'source'
    )
        assert.fail('Expected generated keys');
    assert.equal(next.dataIdentity.sourceIndex, key.dataIdentity.sourceIndex);
    assert.notEqual(next.dataIdentity.dataEpoch, key.dataIdentity.dataEpoch);
    const metadata = current.getDisplayRow(2)!.node;
    if (metadata.kind !== 'leaf') assert.fail('Expected leaf metadata');
    assert.equal(
        current.hasNode({ ...next, dataIdentity: { kind: 'stable', rowId: metadata.rowId } }),
        false,
    );
    identity.destroy();
    nextIdentity.destroy();
    h.rows.destroy();
});
