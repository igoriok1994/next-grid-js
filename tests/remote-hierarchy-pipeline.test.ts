import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GridCommandPipeline } from '../src/grid/GridCommandPipeline.ts';
import { GridEventService } from '../src/grid/GridEventService.ts';
import { GridStateModel } from '../src/grid/GridStateModel.ts';
import { ServerSideRowModel } from '../src/model/RemoteRowModel.ts';
import { ColumnModel } from '../src/model/ColumnModel.ts';
import type { ColumnLayoutContext } from '../src/model/ColumnLayout';
import { ValueService } from '../src/model/ValueService.ts';
import type { NormalizedRowIdentity } from '../src/model/RowIdentityModel';
import { normalizeHierarchyOptions } from '../src/data/hierarchy/HierarchyNormalization.ts';
import { encodeHierarchyKey } from '../src/data/hierarchy/HierarchyKey.ts';
import type { RemoteRowsRequest, RemoteRowsResult } from '../src/data/remote/RemoteTypes';
import type { GridEventType, GridEventMap } from '../src/types';
import { resolveOverlayState } from '../src/rendering/OverlayModel.ts';
import { REMOTE_FEATURE } from './fixtures/remoteFeature.ts';
import { GROUPING_FEATURE } from './fixtures/groupingFeature.ts';
import { SPANS_FEATURE } from './fixtures/spansFeature.ts';
interface Row {
    id: string;
    region: string;
    amount: number;
}
interface Pending {
    request: Readonly<RemoteRowsRequest>;
    resolve: (result: RemoteRowsResult<Row>) => void;
}
async function flush(): Promise<void> {
    for (let i = 0; i < 10; i++) await Promise.resolve();
}
function harness(
    options: {
        generated?: boolean;
        retainHiddenSelection?: boolean;
        selectionDisabled?: boolean;
        maxBlocks?: number;
        editable?: boolean;
        validateOverlay?: boolean;
        withoutGrouping?: boolean;
    } = {},
): {
    pipeline: GridCommandPipeline<Row>;
    rows: ServerSideRowModel<Row>;
    columns: ColumnModel<Row>;
    pending: Pending[];
    events: GridEventMap[GridEventType][];
    failure: { geometry: boolean };
    destroys: () => number;
    scrollResets: () => number;
} {
    const pending: Pending[] = [];
    const events: GridEventMap[GridEventType][] = [];
    const failure = { geometry: false };
    let destroys = 0;
    let scrollResets = 0;
    const columns = new ColumnModel<Row>([
        { key: 'id' },
        { key: 'region' },
        {
            key: 'amount',
            isSortable: true,
            isEditable: options.editable === true,
            cellDataType: 'number',
        },
    ]);
    const identity: NormalizedRowIdentity<Row> = options.generated
        ? { kind: 'generated', strategy: 'index' }
        : {
              kind: 'getter',
              sourceProvided: false,
              getRowId: (row: Row): string => row.id,
          };
    const runtime = normalizeHierarchyOptions(
        {
            rowGrouping: { columns: ['region'] },
            valueColumns: [{ colId: 'amount', aggFunc: 'sum' }],
            groupTotals: true,
            grandTotal: true,
        },
        columns,
        'serverSide',
        identity,
    );
    if (runtime.mode !== 'group') throw new Error('Expected grouping');
    const rows = new ServerSideRowModel<Row>(
        {
            datasource: {
                getRows: (request): Promise<RemoteRowsResult<Row>> =>
                    new Promise((resolve) => pending.push({ request, resolve })),
                destroy: (): void => {
                    destroys++;
                },
            },
            getRowId: identity.kind === 'getter' ? identity.getRowId : undefined,
            initialRowCount: { kind: 'known', count: 2 },
            blockSize: 2,
            maxBlocks: options.maxBlocks ?? 2,
            prefetchBlocks: 0,
            retryCount: 0,
            groupTotals: true,
            grandTotal: true,
            valueCols: [{ colId: 'amount', aggFunc: 'sum' }],
        },
        { rowGroupCols: ['region'] },
    );
    const emitter = new GridEventService();
    for (const type of [
        'stateChanged',
        'rowDataChanged',
        'sortChanged',
        'filterChanged',
        'paginationChanged',
        'selectionChanged',
        'focusChanged',
        'hierarchyChanged',
        'editSessionChanged',
        'cellEditRequest',
        'pinnedRowsChanged',
    ] as const)
        emitter.addEventListener(type, (event): void => {
            events.push(event);
        });
    const pipeline = new GridCommandPipeline<Row>({
        spans: SPANS_FEATURE,
        grouping: options.withoutGrouping ? undefined : GROUPING_FEATURE,
        remote: REMOTE_FEATURE,
        rowModel: rows,
        columnModel: columns,
        valueService: new ValueService<Row>(),
        hierarchy: runtime,
        rowIdentity: identity,
        rowSelection: options.selectionDisabled
            ? false
            : { mode: 'multiple', retainHiddenSelection: options.retainHiddenSelection },
        cellSelection: options.selectionDisabled ? false : { mode: 'range' },
        stateModel: new GridStateModel(undefined, (id) => columns.hasColumn(id)),
        eventService: emitter,
        hooks: {
            resetScrollTop: (): void => {
                scrollResets++;
            },
            updatePresentation: (): void => {},
            scheduleRender: (): void => {},
            captureColumnContext: (): Readonly<ColumnLayoutContext> => ({
                availableWidth: 780,
                minCenterWidth: 80,
                isMeasurable: true,
                direction: 'ltr',
            }),
            preparePresentation: (candidate): (() => void) => {
                if (failure.geometry) throw new Error('geometry rejected');
                if (options.validateOverlay)
                    resolveOverlayState({
                        sourceRowCount: candidate.sourceRowCount,
                        totalRowCount:
                            candidate.eligibleRowCount === undefined
                                ? candidate.totalRowCount
                                : candidate.eligibleRowCount,
                        rowCount:
                            candidate.eligibleRowCount === undefined
                                ? candidate.rowCount
                                : candidate.eligibleRowCount === null
                                  ? null
                                  : Math.min(candidate.rowCount, candidate.eligibleRowCount),
                    });
                return (): void => {};
            },
            prepareHierarchyInteraction: (): { commit: () => void } => ({ commit: (): void => {} }),
            canFocus: (): boolean => true,
            ensureVisible: (): boolean => true,
        },
    });
    return {
        pipeline,
        rows,
        columns,
        pending,
        events,
        failure,
        destroys: (): number => destroys,
        scrollResets: (): number => scrollResets,
    };
}
function publish(h: ReturnType<typeof harness>): void {
    const frame = h.pipeline.prepareDatasourceFrame()?.prepare(h.columns.getLayoutSnapshot());
    frame?.commit();
    frame?.emit();
}
async function roots(h: ReturnType<typeof harness>, bind = true): Promise<void> {
    h.rows.setRange({ first: 0, last: 2 });
    h.pending[0].resolve({
        startRow: 0,
        rowCount: { kind: 'final', count: 2 },
        nodes: ['North', 'South'].map((label) => ({
            kind: 'group',
            key: encodeHierarchyKey(label),
            label,
            childCount: { kind: 'final', count: 2 },
        })),
        parentAggregate: { revision: 'r', status: 'complete', values: { amount: 100 } },
    });
    await flush();
    if (bind) publish(h);
}

test('server hierarchy span membership accepts loaded real leaves and rejects a stable-ID alias overlap', async () => {
    const h = harness();
    try {
        h.pipeline.initialize();
        await roots(h);
        assert.equal(h.pipeline.getRowAddress(0), null);
        const node = h.pipeline.getDisplayedRowNode(0)!;
        h.pipeline.setGroupExpanded({ kind: 'node', key: node.key }, true);
        h.rows.setRange({ first: 1, last: 2 });
        h.pending[1].resolve({
            startRow: 0,
            rowCount: { kind: 'final', count: 2 },
            nodes: [1, 2].map((amount) => ({
                kind: 'leaf',
                data: { id: `n${amount}`, region: 'North', amount },
            })),
            parentAggregate: { revision: 'n', status: 'complete', values: { amount: 3 } },
        });
        await flush();
        publish(h);
        const row = h.pipeline.getRowAddress(1)!;
        assert.equal(row.kind, 'node');
        const span = {
            spanId: 'leaf',
            rows: [row],
            anchor: { row, colId: 'region' },
            colIds: ['region', 'amount'],
        };
        const alias = { rowId: 'n1' };
        assert.throws(
            () =>
                h.pipeline.setCellSpans([
                    span,
                    {
                        ...span,
                        spanId: 'alias',
                        rows: [alias],
                        anchor: { row: alias, colId: 'region' },
                    },
                ]),
            /overlap/,
        );
        h.pipeline.setCellSpans([span]);
        assert.deepEqual(h.pipeline.getCellSpanState().active, ['leaf']);
        assert.equal(h.pipeline.getSpanProjection().getSpanForCell(1, 'amount')?.spanId, 'leaf');
        assert.equal(h.pending.length, 2);
    } finally {
        h.pipeline.destroy();
    }
});

test('server hierarchy initializes through the existing command pipeline without I/O or a second authored owner', async () => {
    const h = harness();
    h.pipeline.initialize();
    assert.equal(h.pending.length, 0);
    assert.equal(h.pipeline.getGroupingState().mode, 'group');
    assert.equal(h.columns.getColumnById('__next_grid_group__')?.kind, 'hierarchy');
    await roots(h);
    const view = h.pipeline.getHierarchyView()!;
    assert.equal(view.getDisplayedRowNode(0)?.kind, 'group');
    assert.equal(view.getCounts().sourceRows, null);
    assert.equal(h.pipeline.getState().hierarchy, h.rows.getHierarchyStore()!.getHierarchyState());
    h.pipeline.destroy();
    assert.equal(h.destroys(), 1);
});

test('availability-only changes still reject a stale prepared datasource frame without claiming new source values', async () => {
    const h = harness();
    h.pipeline.initialize();
    await roots(h);
    const north = h.pipeline.getDisplayedRowNode(0)!;
    h.pipeline.setGroupExpanded({ kind: 'node', key: north.key }, true);
    publish(h);
    h.rows.setRange({ first: 1, last: 2 });
    const prepared = h.pipeline.prepareDatasourceFrame()!.prepare(h.columns.getLayoutSnapshot());
    const sourceRevision = h.rows.getDataVersion();
    const mappingRevision = h.rows.getMappingVersion();
    h.rows.setRange({ first: 4, last: 4 });
    assert.equal(h.rows.getDataVersion(), sourceRevision);
    assert.equal(h.rows.getMappingVersion(), mappingRevision);
    assert.throws(() => prepared.commit(), /stale datasource frame/i);
    assert.equal(h.pending[1].request.signal.aborted, true);
    h.pipeline.destroy();
});

test('server expansion prepares/commits the same state, columns and interaction path without eager child requests', async () => {
    const h = harness();
    h.pipeline.initialize();
    await roots(h);
    h.events.length = 0;
    const node = h.pipeline.getDisplayedRowNode(0)!;
    assert.equal(h.pipeline.setGroupExpanded({ kind: 'node', key: node.key }, true), true);
    assert.equal(h.pending.length, 1);
    assert.equal(h.pipeline.getHierarchyCounts()?.visibleNodes, 6);
    assert.equal(h.pipeline.getDisplayedRowNode(1), undefined);
    assert.equal(
        h.events.some((e) => e.type === 'sortChanged' || e.type === 'filterChanged'),
        false,
    );
    h.events.length = 0;
    h.rows.setRange({ first: 1, last: 2 });
    assert.deepEqual(h.pending[1].request.groupKeys, [encodeHierarchyKey('North')]);
    h.pending[1].resolve({
        startRow: 0,
        rowCount: { kind: 'final', count: 2 },
        nodes: [1, 2].map((n) => ({
            kind: 'leaf',
            data: { id: `n${n}`, region: 'North', amount: n },
        })),
        parentAggregate: { revision: 'n', status: 'complete', values: { amount: 3 } },
    });
    await flush();
    publish(h);
    assert.equal(
        h.events.some((e) => e.type === 'stateChanged'),
        false,
        'availability alone is not authored state',
    );
    const leaf = h.pipeline.getDisplayedRowNode(1)!;
    assert.equal(leaf.kind, 'leaf');
    if (leaf.kind !== 'leaf') assert.fail('Expected real leaf');
    assert.equal(leaf.data.id, 'n1');
    assert.equal(h.pipeline.setRowSelected({ displayIndex: 1 }, true), true);
    assert.deepEqual(h.pipeline.getSelectionState().rowIds, ['n1']);
    assert.equal(h.pipeline.collapseAllGroups(), true);
    assert.equal(h.pipeline.getHierarchyCounts()?.visibleNodes, 3);
    assert.equal(h.pending.length, 2);
    h.pipeline.destroy();
});

test('rejected server expansion geometry leaves model/state/events/requests unchanged', async () => {
    const h = harness();
    h.pipeline.initialize();
    await roots(h);
    const before = h.pipeline.getState();
    const version = h.rows.getDataVersion();
    const events = h.events.length;
    const node = h.pipeline.getDisplayedRowNode(0)!;
    h.failure.geometry = true;
    assert.throws(
        () => h.pipeline.setGroupExpanded({ kind: 'node', key: node.key }, true),
        /geometry rejected/,
    );
    assert.equal(h.pipeline.getState().hierarchy, before.hierarchy);
    assert.equal(h.rows.getDataVersion(), version);
    assert.equal(h.events.length, events);
    assert.equal(h.pending.length, 1);
    h.failure.geometry = false;
    assert.equal(h.pipeline.setGroupExpanded({ kind: 'node', key: node.key }, true), true);
    h.pipeline.destroy();
});

test('server page-only commands retain backend, accepted metadata and source identity without requests', async () => {
    const h = harness();
    h.pipeline.initialize();
    await roots(h);
    const store = h.rows.getHierarchyStore();
    const generation = h.rows.getRemoteDataState().generation;
    const identity = h.pipeline.getIdentityModel();
    h.pipeline.applyStatePatch(
        { version: 1, pagination: { enabled: true, page: 1, pageSize: 2 } },
        'api',
    );
    assert.equal(h.rows.getHierarchyStore(), store);
    assert.equal(h.rows.getRemoteDataState().generation, generation);
    assert.equal(h.pipeline.getIdentityModel(), identity);
    assert.equal(h.pipeline.getDisplayedRowNode(0)?.kind, 'aggregate');
    assert.equal(h.pipeline.getHierarchyCounts()?.pageNodes, 1);
    assert.equal(h.pending.length, 1);
    h.pipeline.destroy();
});

test('server query and hierarchy scope restore prepare empty future state and publish one coherent generation', async () => {
    const h = harness();
    h.pipeline.initialize();
    await roots(h);
    const before = h.pipeline.getState();
    if (before.hierarchy.mode === 'flat') assert.fail('Expected grouping');
    h.failure.geometry = true;
    assert.throws(
        () => h.pipeline.applyStatePatch({ version: 1, quickFilter: 'North' }, 'api'),
        /geometry rejected/,
    );
    assert.equal(h.pipeline.getState().hierarchy, before.hierarchy);
    assert.equal(h.rows.getRemoteDataState().generation, h.pending[0].request.generation);
    h.failure.geometry = false;
    h.pipeline.applyStatePatch(
        {
            version: 4,
            hierarchy: { ...before.hierarchy, aggregationScope: 'all' },
            sort: [{ colId: 'amount', direction: 'desc' }],
            quickFilter: 'North',
            pagination: { enabled: true, page: 0, pageSize: 2 },
        },
        'stateRestore',
    );
    assert.equal(h.pipeline.getGroupingState().mode, 'group');
    assert.equal(h.pipeline.getHierarchyCounts()?.pageNodes, 2);
    assert.equal(
        h.pipeline.getDisplayedRowNode(0),
        undefined,
        'old accepted groups do not leak into reset query',
    );
    assert.equal(h.pending.length, 1, 'restore does not fetch before frame demand');
    h.rows.setRange({ first: 0, last: 1 });
    assert.equal(h.pending[1].request.quickFilter, 'North');
    assert.equal(h.pending[1].request.aggregationScope, 'all');
    assert.deepEqual(h.pending[1].request.sort, [{ colId: 'amount', direction: 'desc' }]);
    assert.ok(h.pending[1].request.generation > h.pending[0].request.generation);
    assert.equal(h.destroys(), 0);
    h.pipeline.destroy();
});

test('server hierarchy runtime changes preserve source ownership and rejected configuration does not retire live rows', async () => {
    const h = harness();
    h.pipeline.initialize();
    await roots(h);
    const before = h.pipeline.getState();
    h.failure.geometry = true;
    assert.throws(
        () =>
            h.pipeline.setHierarchyOptions({
                rowGrouping: { columns: ['region'] },
                valueColumns: [{ colId: 'amount', aggFunc: 'sum' }],
                aggregationScope: 'all',
                grandTotal: true,
            }),
        /geometry rejected/,
    );
    assert.equal(h.pipeline.getState().hierarchy, before.hierarchy);
    assert.equal(h.pipeline.getDisplayedRowNode(0)?.kind, 'group');
    h.failure.geometry = false;
    h.pipeline.setHierarchyOptions({
        rowGrouping: { columns: ['region'] },
        valueColumns: [{ colId: 'amount', aggFunc: 'sum' }],
        aggregationScope: 'all',
        grandTotal: true,
    });
    const state = h.pipeline.getGroupingState();
    if (state.mode === 'flat') assert.fail('Expected grouping');
    assert.equal(state.aggregationScope, 'all');
    assert.equal(h.pipeline.getDisplayedRowNode(0), undefined);
    assert.equal(h.pending.length, 1);
    assert.equal(h.destroys(), 0);
    h.pipeline.destroy();
    assert.equal(h.destroys(), 1);
});

test('server hierarchy disable is atomic with processing and can be enabled again without replacing datasource', async () => {
    const h = harness();
    h.pipeline.initialize();
    await roots(h);
    const before = h.pipeline.getState();
    h.failure.geometry = true;
    assert.throws(() => h.pipeline.setHierarchyOptions(false), /geometry rejected/);
    assert.equal(h.pipeline.getState().hierarchy, before.hierarchy);
    assert.equal(h.pipeline.getDisplayedRowNode(0)?.kind, 'group');
    h.failure.geometry = false;
    h.pipeline.applyStatePatch(
        { version: 4, hierarchy: { mode: 'flat' }, quickFilter: 'South' },
        'stateRestore',
    );
    assert.equal(h.rows.getHierarchyStore(), null);
    assert.equal(h.pipeline.getHierarchyView(), null);
    assert.equal(h.pipeline.getGroupingState().mode, 'flat');
    assert.equal(h.columns.getColumnById('__next_grid_group__'), undefined);
    assert.equal(h.pending.length, 1);
    h.rows.setRange({ first: 0, last: 1 });
    assert.deepEqual(h.pending[1].request.rowGroupCols, []);
    assert.equal(h.pending[1].request.quickFilter, 'South');
    h.pipeline.setHierarchyOptions({ rowGrouping: { columns: ['region'] } });
    assert.equal(h.pipeline.getGroupingState().mode, 'group');
    assert.equal(h.pipeline.getHierarchyView()?.getDisplayedRowNode(0), undefined);
    assert.equal(h.pending.length, 2);
    assert.equal(h.destroys(), 0);
    h.pipeline.destroy();
    assert.equal(h.destroys(), 1);
});

test('server formatter-only configuration invalidates content without resetting accepted cache or source identity', async () => {
    const h = harness();
    h.pipeline.initialize();
    await roots(h);
    const store = h.rows.getHierarchyStore();
    const identity = h.pipeline.getIdentityModel();
    const versions = [h.rows.getDataVersion(), h.rows.getMappingVersion()];
    h.pipeline.setHierarchyOptions({
        rowGrouping: { columns: ['region'] },
        valueColumns: [{ colId: 'amount', aggFunc: 'sum' }],
        groupTotals: true,
        grandTotal: true,
        aggregateFormatter: ({ value }) => `Value ${value}`,
    });
    assert.equal(h.rows.getHierarchyStore(), store);
    assert.equal(h.pipeline.getIdentityModel(), identity);
    assert.equal(h.pipeline.getDisplayedRowNode(0)?.kind, 'group');
    assert.equal(h.pending.length, 1);
    assert.deepEqual([h.rows.getDataVersion(), h.rows.getMappingVersion()], versions);
    h.pipeline.destroy();
});

test('server query restore cannot resolve selected IDs against the old query cache', async () => {
    const h = harness();
    h.pipeline.initialize();
    await roots(h);
    const before = h.pipeline.getState();
    assert.throws(
        () =>
            h.pipeline.applyStatePatch(
                {
                    version: 4,
                    quickFilter: 'changed',
                    selection: { ...h.pipeline.getSelectionState(), rowIds: ['n1'] },
                },
                'stateRestore',
            ),
        /Cannot restore unloaded selection while changing a remote query/,
    );
    assert.equal(h.pipeline.getState().hierarchy, before.hierarchy);
    assert.equal(h.pipeline.getState().quickFilter, before.quickFilter);
    assert.equal(h.pipeline.getDisplayedRowNode(0)?.kind, 'group');
    h.pipeline.destroy();
});

test('server configuration guards reentrant commands from synchronous datasource abort callbacks', async () => {
    const h = harness();
    h.pipeline.initialize();
    await roots(h);
    const node = h.pipeline.getDisplayedRowNode(0)!;
    h.pipeline.setGroupExpanded({ kind: 'node', key: node.key }, true);
    h.rows.setRange({ first: 1, last: 2 });
    let rejection: unknown;
    h.pending[1].request.signal.addEventListener('abort', () => {
        try {
            h.pipeline.applyStatePatch({ version: 1, quickFilter: 'reentrant' }, 'api');
        } catch (error) {
            rejection = error;
        }
    });
    h.pipeline.applyStatePatch({ version: 1, quickFilter: 'accepted' }, 'api');
    assert.ok(rejection instanceof Error);
    assert.match(rejection.message, /Cannot mutate grid during value processing/);
    assert.equal(h.pipeline.getState().quickFilter, 'accepted');
    assert.equal(h.pipeline.getHierarchyView()?.getDisplayedRowNode(0), undefined);
    h.pipeline.destroy();
});

test('server context, refresh and datasource replacement publish a fresh hierarchy through the same command', async () => {
    const h = harness();
    h.pipeline.initialize();
    await roots(h);
    const node = h.pipeline.getDisplayedRowNode(0)!;
    h.pipeline.setGroupExpanded({ kind: 'node', key: node.key }, true);
    h.rows.setRange({ first: 1, last: 2 });
    const before = h.pipeline.getState();
    h.failure.geometry = true;
    assert.throws(() => h.pipeline.setDatasourceContext({ tenant: 'new' }), /geometry rejected/);
    assert.equal(h.pipeline.getState().hierarchy, before.hierarchy);
    assert.equal(h.pending[1].request.signal.aborted, false);
    h.failure.geometry = false;
    h.pipeline.setDatasourceContext({ tenant: 'new' });
    assert.equal(h.pending[1].request.signal.aborted, true);
    assert.equal(h.pipeline.getDisplayedRowNode(0), undefined);
    assert.equal(h.pipeline.getHierarchyCounts()?.sourceRows, null);
    h.rows.setRange({ first: 0, last: 1 });
    assert.deepEqual(h.pending[2].request.context, { tenant: 'new' });
    const generation = h.rows.getRemoteDataState().generation;
    h.pipeline.refreshRows();
    assert.ok(h.rows.getRemoteDataState().generation > generation);
    assert.equal(h.pipeline.getDisplayedRowNode(0), undefined);
    let replacementsDestroyed = 0;
    h.pipeline.setRemoteDatasource({
        getRows: () => new Promise(() => {}),
        destroy: () => {
            replacementsDestroyed++;
        },
    });
    assert.equal(h.destroys(), 1);
    assert.equal(h.pipeline.getDisplayedRowNode(0), undefined);
    h.pipeline.destroy();
    assert.equal(h.destroys(), 1);
    assert.equal(replacementsDestroyed, 1);
});

test('accepted server metadata can be read and expanded before its scheduled Grid frame without early events', async () => {
    const h = harness();
    h.pipeline.initialize();
    h.rows.setRange({ first: 0, last: 1 });
    h.pending[0].resolve({
        startRow: 0,
        rowCount: { kind: 'final', count: 1 },
        nodes: [
            {
                kind: 'group',
                key: encodeHierarchyKey('North'),
                label: 'North',
                childCount: { kind: 'final', count: 2 },
            },
        ],
    });
    await flush();
    const before = h.events.length;
    assert.equal(h.pipeline.getHierarchyCounts()?.visibleNodes, 2);
    const node = h.pipeline.getDisplayedRowNode(0)!;
    assert.equal(node.kind, 'group');
    assert.equal(h.events.length, before, 'read projection does not publish events');
    assert.equal(h.pipeline.setGroupExpanded({ kind: 'node', key: node.key }, true), true);
    assert.equal(h.pipeline.getHierarchyCounts()?.visibleNodes, 5);
    publish(h);
    h.pipeline.destroy();
});

test('server refresh preserves authored hierarchy semantics and emits no synthetic state change for a new owner', async () => {
    const h = harness();
    h.pipeline.initialize();
    await roots(h);
    const node = h.pipeline.getDisplayedRowNode(0)!;
    h.pipeline.setGroupExpanded({ kind: 'node', key: node.key }, true);
    const before = h.pipeline.getGroupingState();
    h.events.length = 0;
    h.pipeline.setDatasourceContext({ tenant: 'new' });
    assert.deepEqual(h.pipeline.getGroupingState(), before);
    assert.deepEqual(
        h.events.filter(
            (event) => event.type === 'hierarchyChanged' || event.type === 'stateChanged',
        ),
        [],
    );
    h.pipeline.refreshRows();
    assert.deepEqual(
        h.events.filter(
            (event) => event.type === 'hierarchyChanged' || event.type === 'stateChanged',
        ),
        [],
    );
    h.pipeline.setHierarchyOptions({
        rowGrouping: { columns: ['region'] },
        aggregationScope: 'all',
    });
    assert.equal(h.events.filter((event) => event.type === 'hierarchyChanged').length, 1);
    assert.equal(h.events.filter((event) => event.type === 'stateChanged').length, 1);
    h.pipeline.destroy();
});

test('server metadata limit is an actual runtime budget and survives query replacement without authored events', async () => {
    const h = harness();
    h.pipeline.initialize();
    await roots(h);
    h.events.length = 0;
    assert.equal(h.pipeline.setHierarchyMetadataLimit(20), true);
    assert.equal(h.pipeline.setHierarchyMetadataLimit(20), false);
    assert.throws(() => h.pipeline.setHierarchyMetadataLimit(1), /metadata.*budget/i);
    assert.equal(h.events.length, 0, 'budget-only changes are not authored state');
    h.pipeline.applyStatePatch({ version: 1, quickFilter: 'changed' }, 'api');
    const next = h.rows.prepareHierarchyConfiguration(
        { rowGroupCols: ['region'] },
        { context: 'next' },
    )!;
    assert.equal(next.hierarchyStore!.getMetadataLimit(), 20);
    h.pipeline.setHierarchyMetadataLimit(30);
    assert.throws(() => next.commit(), /stale/i);
    next.dispose();
    h.pipeline.destroy();
});

test('pre-frame server display, clipboard, focus and mixed restore resolve the shared current projection', async () => {
    const h = harness();
    h.pipeline.initialize();
    await roots(h, false);
    const node = h.pipeline.getDisplayedRowNode(0)!;
    assert.equal(h.pipeline.getHierarchyCellValue(0, '__next_grid_group__', false), 'North');
    assert.equal(h.pipeline.getClipboardContext().rowCount, 3);
    assert.equal(
        h.pipeline.setFocusedDisplayCell(
            { row: { kind: 'node', key: node.key }, colId: '__next_grid_group__' },
            { ensureVisible: false, focusDom: false },
        ),
        true,
    );
    const before = h.pipeline.getGroupingState();
    if (before.mode === 'flat' || node.key.kind !== 'branch') assert.fail('Expected grouping');
    h.pipeline.applyStatePatch(
        {
            version: 4,
            hierarchy: {
                ...before,
                expansion: {
                    defaultExpandedDepth: 0,
                    overrides: [{ key: { ...node.key, kind: 'branch' }, expanded: true }],
                },
            },
        },
        'stateRestore',
    );
    assert.equal(h.pipeline.getDisplayedRowNode(0)?.kind, 'group');
    assert.equal(h.pipeline.getHierarchyCounts()?.visibleNodes, 6);
    h.pipeline.destroy();
});

test('pre-frame structural visibility and cell ranges read accepted metadata without requiring a bind', async () => {
    const h = harness();
    h.pipeline.initialize();
    await roots(h, false);
    const node = h.pipeline.getDisplayedRowNode(0)!;
    assert.equal(h.pipeline.ensureDisplayNodeVisible({ kind: 'node', key: node.key }), true);
    assert.equal(
        h.pipeline.setCellRange(
            { row: { kind: 'node', key: node.key }, colId: '__next_grid_group__' },
            { row: { displayIndex: 1 }, colId: 'amount' },
        ),
        true,
    );
    assert.equal(h.pipeline.getSelectionState().ranges[0].rows.kind, 'hierarchy');
    assert.equal(h.pending.length, 1, 'visibility/ranges never demand child payloads');
    publish(h);
    assert.equal(h.pipeline.getSelectionState().ranges.length, 1);
    h.pipeline.destroy();
});

test('pre-frame real leaf row selection and visibility use current structural-to-source addresses', async () => {
    const h = harness();
    h.pipeline.initialize();
    await roots(h);
    const north = h.pipeline.getDisplayedRowNode(0)!;
    h.pipeline.setGroupExpanded({ kind: 'node', key: north.key }, true);
    h.rows.setRange({ first: 1, last: 2 });
    h.pending[1].resolve({
        startRow: 0,
        rowCount: { kind: 'final', count: 2 },
        nodes: [1, 2].map((id) => ({
            kind: 'leaf',
            data: { id: `n${id}`, region: 'North', amount: id },
        })),
    });
    await flush();
    assert.equal(h.pipeline.setRowSelected({ displayIndex: 1 }, true), true);
    assert.equal(h.pipeline.isRowSelected({ rowId: 'n1' }), true);
    assert.equal(h.pipeline.resolveRowId('n1'), 1);
    assert.equal(h.pipeline.ensureRowVisible({ displayIndex: 1 }), true);
    assert.equal(h.pipeline.selectRowFromUi(2, 'amount', 'extend', false), true);
    assert.equal(h.pipeline.selectCellFromUi(1, 'amount', 'replace', false), true);
    assert.equal(h.pending.length, 2);
    publish(h);
    assert.equal(h.pipeline.getSelectionState().ranges.length, 1);
    h.pipeline.destroy();
});

async function reuseGeneratedSourceSlot(h: ReturnType<typeof harness>): Promise<{
    oldId: string;
    oldSourceIndex: number;
}> {
    h.pipeline.initialize();
    await roots(h);
    const north = h.pipeline.getDisplayedRowNode(0)!;
    const south = h.pipeline.getDisplayedRowNode(1)!;
    h.pipeline.setGroupExpanded({ kind: 'node', key: north.key }, true);
    h.rows.setRange({ first: 1, last: 2 });
    h.pending[1].resolve({
        startRow: 0,
        rowCount: { kind: 'final', count: 2 },
        nodes: [1, 2].map((id) => ({
            kind: 'leaf',
            data: { id: `n${id}`, region: 'North', amount: id },
        })),
    });
    await flush();
    publish(h);
    const leaf = h.pipeline.getDisplayedRowNode(1)!;
    if (leaf.kind !== 'leaf') assert.fail('Expected loaded leaf');
    h.pipeline.setRowSelected({ displayIndex: 1 }, true);
    h.pipeline.setGroupExpanded({ kind: 'node', key: south.key }, true);
    h.pipeline.setGroupExpanded({ kind: 'node', key: north.key }, false);
    assert.deepEqual(h.pipeline.getSelectionState().rowIds, [leaf.rowId]);
    h.rows.setRange({ first: 2, last: 3 });
    const store = h.rows.getHierarchyStore()!;
    const limit = store.getMetadataLimit();
    h.pipeline.setHierarchyMetadataLimit(store.getDiagnostics().metadataEntries - 1);
    assert.equal(h.pipeline.getIdentityModel().isSourceCurrent(), false);
    h.pipeline.setHierarchyMetadataLimit(limit);
    h.pending[2].resolve({
        startRow: 0,
        rowCount: { kind: 'final', count: 2 },
        nodes: [1, 2].map((id) => ({
            kind: 'leaf',
            data: { id: `s${id}`, region: 'South', amount: id + 10 },
        })),
    });
    await flush();
    assert.equal(
        h.rows.getSourceRow(leaf.sourceIndex)?.region,
        'South',
        'retired slot really belongs to new data',
    );
    return { oldId: leaf.rowId, oldSourceIndex: leaf.sourceIndex };
}

for (const command of [
    'row',
    'toggle',
    'range',
    'ui-row',
    'ui-cell',
    'select-all',
    'clear-row',
    'clear-ranges',
    'clear-all',
    'focus',
] as const) {
    test(`pre-frame generated ${command} selection atomically adopts the current source incarnation`, async () => {
        const h = harness({ generated: true, retainHiddenSelection: true });
        const retired = await reuseGeneratedSourceSlot(h);
        const previousIdentity = h.pipeline.getIdentityModel();
        const previousEpoch = previousIdentity.getDataEpoch();
        const node = h.pipeline.getDisplayedRowNode(2)!;
        if (node.kind !== 'leaf') assert.fail('Expected current South leaf');
        const expectedId = node.rowId;
        assert.notEqual(expectedId, retired.oldId);
        assert.equal(
            h.pipeline.getIdentityModel(),
            previousIdentity,
            'read does not publish identity',
        );
        assert.deepEqual(h.pipeline.getSelectionState().rowIds, [retired.oldId]);
        h.events.length = 0;
        const before = h.pipeline.getVersions().transactionVersion;
        if (command === 'row')
            assert.equal(h.pipeline.setRowSelected({ displayIndex: 2 }, true), true);
        else if (command === 'toggle')
            assert.equal(h.pipeline.toggleRowSelected({ displayIndex: 2 }), true);
        else if (command === 'ui-row')
            assert.equal(h.pipeline.selectRowFromUi(2, 'amount', 'replace', false), true);
        else if (command === 'ui-cell')
            assert.equal(h.pipeline.selectCellFromUi(2, 'amount', 'replace', true), true);
        else if (command === 'select-all') h.pipeline.selectAllRows('page');
        else if (command === 'clear-row') h.pipeline.clearRowSelection();
        else if (command === 'clear-ranges') h.pipeline.clearCellSelection();
        else if (command === 'clear-all') h.pipeline.clearSelection();
        else if (command === 'focus')
            assert.equal(
                h.pipeline.setFocusedCell(
                    { row: { rowId: expectedId }, colId: 'amount' },
                    { focusDom: false, ensureVisible: false },
                ),
                true,
            );
        else
            assert.equal(
                h.pipeline.setCellRange(
                    { row: { kind: 'node', key: node.key }, colId: 'id' },
                    { row: { displayIndex: 3 }, colId: 'amount' },
                ),
                true,
            );
        assert.notEqual(h.pipeline.getIdentityModel().getDataEpoch(), previousEpoch);
        assert.equal(h.pipeline.getVersions().transactionVersion, before + 1);
        const expectedRows =
            command === 'select-all'
                ? [...h.rows.getLoadedSourceIndices()]
                      .sort((a, b) => a - b)
                      .map((index) => h.pipeline.getIdentityModel().getRowId(index)!)
                : ['row', 'toggle', 'ui-row', 'ui-cell'].includes(command)
                  ? [expectedId]
                  : [];
        assert.deepEqual(h.pipeline.getSelectionState().rowIds, expectedRows);
        assert.equal(
            h.pipeline.getSelectionState().ranges.length,
            command === 'range' || command === 'ui-cell' ? 1 : 0,
        );
        assert.equal(h.events.filter((event) => event.type === 'selectionChanged').length, 1);
        assert.equal(h.events.filter((event) => event.type === 'hierarchyChanged').length, 0);
        const accepted = h.pipeline.getIdentityModel();
        publish(h);
        assert.equal(
            h.pipeline.getIdentityModel(),
            accepted,
            'scheduled frame does not replace the adopted identity again',
        );
        assert.deepEqual(h.pipeline.getSelectionState().rowIds, expectedRows);
        if (command === 'focus') {
            const focus = h.pipeline.getFocusPosition();
            assert.ok(
                focus?.kind === 'cell' && focus.rowId === expectedId && focus.displayIndex === 2,
            );
        }
        h.pipeline.destroy();
    });
}

test('rejected selection command cannot publish a pending generated identity or discard accepted selection', async () => {
    const h = harness({ generated: true, retainHiddenSelection: true });
    const retired = await reuseGeneratedSourceSlot(h);
    const previous = h.pipeline.getIdentityModel();
    const state = h.pipeline.getSelectionState();
    const versions = h.pipeline.getVersions();
    h.events.length = 0;
    assert.throws(
        () =>
            h.pipeline.setCellRange(
                { row: { displayIndex: 2 }, colId: 'missing' },
                { row: { displayIndex: 3 }, colId: 'amount' },
            ),
        /Unknown|hidden/,
    );
    assert.equal(h.pipeline.getIdentityModel(), previous);
    assert.equal(h.pipeline.getSelectionState(), state);
    assert.deepEqual(state.rowIds, [retired.oldId]);
    assert.deepEqual(h.pipeline.getVersions(), versions);
    assert.deepEqual(h.events, []);
    publish(h);
    assert.notEqual(h.pipeline.getIdentityModel(), previous);
    assert.deepEqual(h.pipeline.getSelectionState().rowIds, []);
    h.pipeline.destroy();
});

test('pre-frame selection summary and generated row-ID reads do not adopt identity or alias retired membership', async () => {
    const h = harness({ generated: true, retainHiddenSelection: true });
    const retired = await reuseGeneratedSourceSlot(h);
    const previous = h.pipeline.getIdentityModel();
    const node = h.pipeline.getDisplayedRowNode(2)!;
    if (node.kind !== 'leaf') assert.fail('Expected current leaf');
    h.events.length = 0;
    assert.deepEqual(h.pipeline.getRowSelectionSummary(), {
        loadedOnly: true,
        disabled: false,
        checked: false,
        mixed: false,
    });
    assert.equal(h.pipeline.resolveRowId(node.rowId), 2);
    assert.equal(h.pipeline.ensureRowVisible({ rowId: node.rowId }), true);
    assert.equal(h.pipeline.isRowSelected({ rowId: node.rowId }), false);
    assert.equal(h.pipeline.isRowSelected({ rowId: retired.oldId }), false);
    assert.equal(h.pipeline.getIdentityModel(), previous);
    assert.deepEqual(h.pipeline.getSelectionState().rowIds, [retired.oldId]);
    assert.deepEqual(h.events, []);
    h.pipeline.toggleFilteredRowSelection();
    assert.equal(h.pipeline.getSelectionState().rowIds.length, 2);
    assert.equal(h.pipeline.getRowSelectionSummary().checked, true);
    h.pipeline.destroy();
});

test('standalone selection restore validates and commits against the current pending identity', async () => {
    const h = harness({ generated: true, retainHiddenSelection: true });
    await reuseGeneratedSourceSlot(h);
    const view = h.pipeline.getHierarchyView()!;
    const node = view.getDisplayedRowNode(2)!;
    if (node.kind !== 'leaf') assert.fail('Expected current leaf');
    const previous = h.pipeline.getIdentityModel();
    const old = h.pipeline.getSelectionState();
    assert.throws(() => h.pipeline.applySelectionState(old), /epoch|generated/i);
    assert.equal(h.pipeline.getIdentityModel(), previous);
    h.pipeline.applySelectionState({
        version: 2,
        rowIdentity: view.getIdentity().getSelectionIdentity(),
        rowIds: [node.rowId],
        ranges: [],
    });
    assert.equal(h.pipeline.getIdentityModel(), view.getIdentity());
    assert.deepEqual(h.pipeline.getSelectionState().rowIds, [node.rowId]);
    publish(h);
    assert.deepEqual(h.pipeline.getSelectionState().rowIds, [node.rowId]);
    h.pipeline.destroy();
});

test('disabled selection accepts an empty standalone snapshot while a new remote source identity waits for its frame', async () => {
    const h = harness({ generated: true, selectionDisabled: true });
    h.pipeline.initialize();
    await roots(h);
    const empty = h.pipeline.getSelectionState();
    h.rows.prepareRefresh().commit();
    assert.doesNotThrow(() => h.pipeline.applySelectionState(empty));
    assert.equal(h.pipeline.getSelectionModel(), null);
    publish(h);
    assert.equal(h.pipeline.getSelectionModel(), null);
    h.pipeline.destroy();
});

test('an unpublished read identity is already bound to its source revision and cannot cross a second async reset', async () => {
    const h = harness({ generated: true, retainHiddenSelection: true });
    await reuseGeneratedSourceSlot(h);
    const read = h.pipeline.getHierarchyView()!;
    const identity = read.getIdentity();
    const owner = h.pipeline.getIdentityModel();
    const epoch = identity.getDataEpoch();
    assert.notEqual(identity, owner);
    assert.equal(identity.isSourceCurrent(), true);
    h.rows.prepareRefresh().commit();
    assert.equal(
        identity.isSourceCurrent(),
        false,
        'unpublished does not mean unbound to accepted source',
    );
    const next = h.pipeline.getHierarchyView()!.getIdentity();
    assert.notEqual(next.getDataEpoch(), epoch);
    assert.equal(h.pipeline.getIdentityModel(), owner, 'neither read publishes an identity');
    publish(h);
    assert.equal(h.pipeline.getIdentityModel(), next);
    h.pipeline.destroy();
});

test('async child shrink moves a deleted stable focused leaf to its surviving parent, not a stale rank or first group', async () => {
    const h = harness({ maxBlocks: 1 });
    h.pipeline.initialize();
    await roots(h);
    const north = h.pipeline.getDisplayedRowNode(0)!;
    const south = h.pipeline.getDisplayedRowNode(1)!;
    const resolve = (requestIndex: number, prefix: string, count: number): void => {
        h.pending[requestIndex].resolve({
            startRow: 0,
            nodes: Array.from({ length: count }, (_, index) => ({
                kind: 'leaf' as const,
                data: { id: `${prefix}${index + 1}`, region: prefix, amount: index + 1 },
            })),
            rowCount: { kind: 'final', count },
        });
    };
    h.pipeline.setGroupExpanded({ kind: 'node', key: north.key }, true);
    h.rows.setRange({ first: 1, last: 2 });
    resolve(1, 'n', 2);
    await flush();
    publish(h);
    h.pipeline.setGroupExpanded({ kind: 'node', key: south.key }, true);
    h.rows.setRange({ first: 5, last: 6 });
    resolve(2, 's', 2);
    await flush();
    publish(h);
    h.pipeline.setFocusedCell(
        { row: { rowId: 's2' }, colId: 'amount' },
        { focusDom: false, ensureVisible: false },
    );
    h.pipeline.setRowSelected({ rowId: 's2' }, true);
    h.rows.setRange({ first: 1, last: 2 });
    h.events.length = 0;
    publish(h);
    const unavailableFocus = h.pipeline.getFocusPosition();
    assert.ok(
        unavailableFocus?.kind === 'cell' && unavailableFocus.rowId === 's2',
        'payload eviction is not structural node deletion',
    );
    assert.equal(unavailableFocus.displayIndex, 6);
    assert.equal(unavailableFocus.colId, 'amount');
    assert.equal(h.events.filter((event) => event.type === 'focusChanged').length, 0);
    h.rows.setRange({ first: 5, last: 6 });
    assert.equal(h.pending[3].request.signal.aborted, true);
    resolve(4, 's', 1);
    await flush();
    h.events.length = 0;
    assert.doesNotThrow(() => publish(h));
    const focus = h.pipeline.getFocusPosition();
    assert.ok(focus?.kind === 'cell' && focus.node);
    assert.deepEqual(focus.node.key, south.key);
    assert.equal(focus.displayIndex, 4);
    assert.equal(focus.colId, '__next_grid_group__');
    assert.deepEqual(h.pipeline.getSelectionState().rowIds, []);
    assert.equal(h.events.filter((event) => event.type === 'focusChanged').length, 1);
    assert.equal(
        h.events.filter((event) => event.type === 'selectionChanged').length,
        0,
        'unavailable row selection was already cleared at eviction',
    );
    h.pipeline.destroy();
});

test('pre-frame column geometry adopts current source identity and clears retired generated selection atomically', async () => {
    const h = harness({ generated: true, retainHiddenSelection: true });
    await reuseGeneratedSourceSlot(h);
    const identity = h.pipeline.getIdentityModel();
    const before = h.pipeline.getVersions().transactionVersion;
    h.events.length = 0;
    h.pipeline.setColumnWidth('amount', 240, 'api');
    assert.notEqual(h.pipeline.getIdentityModel(), identity);
    assert.deepEqual(h.pipeline.getSelectionState().rowIds, []);
    assert.equal(h.columns.getColumnById('amount')?.width, 240);
    assert.equal(h.events.filter((event) => event.type === 'selectionChanged').length, 1);
    assert.ok(h.events.every((event) => event.transactionVersion === before + 1));
    publish(h);
    assert.deepEqual(h.pipeline.getSelectionState().rowIds, []);
    assert.notEqual(h.pipeline.getIdentityModel(), identity);
    h.pipeline.destroy();
});

test('column geometry with a stale remote focus projection resolves the same surviving group without stale reads', async () => {
    const h = harness();
    h.pipeline.initialize();
    await roots(h);
    const north = h.pipeline.getDisplayedRowNode(0)!;
    h.pipeline.setFocusedDisplayCell(
        { row: { kind: 'node', key: north.key }, colId: '__next_grid_group__' },
        { focusDom: false, ensureVisible: false },
    );
    h.rows.setRange({ first: 0, last: 1 });
    const branch = h.rows.getHierarchyStore()!.getAt(0)!;
    if (branch.kind !== 'group') assert.fail('Expected North branch');
    h.rows.prepareHierarchyExpansion(branch.handle, true)?.commit();
    assert.doesNotThrow(() => h.pipeline.setColumnWidth('amount', 240, 'api'));
    const focus = h.pipeline.getFocusPosition();
    assert.ok(focus && focus.kind !== 'fullWidth' && focus.kind !== 'pivotResult');
    assert.equal(focus.colId, '__next_grid_group__');
    h.pipeline.destroy();
});

test('disabling a pending server hierarchy prepares future flat counts instead of current loaded leaf counts', async () => {
    const h = harness({ validateOverlay: true });
    h.pipeline.initialize();
    await roots(h);
    h.pipeline.setDatasourceContext({ tenant: 'other' });
    h.rows.setRange({ first: 0, last: 1 });
    assert.doesNotThrow(() => h.pipeline.setHierarchyOptions(false));
    assert.equal(h.pipeline.getHierarchyView(), null);
    assert.equal(h.columns.hasColumn('__next_grid_group__'), false);
    assert.equal(h.pending.at(-1)?.request.signal.aborted, true);
    h.pipeline.destroy();
});

test('pre-frame controlled writes adopt current IDs atomically and reject stale epochs without publishing', async () => {
    const h = harness({ generated: true, retainHiddenSelection: true, editable: true });
    await reuseGeneratedSourceSlot(h);
    const identity = h.pipeline.getIdentityModel();
    const before = h.pipeline.getVersions().transactionVersion;
    const leaf = h.pipeline.getDisplayedRowNode(2)!;
    if (leaf.kind !== 'leaf') assert.fail('Expected current South leaf');
    const epoch = h.pipeline.getClipboardContext().dataEpoch;
    const changes = [{ cell: { row: { displayIndex: 2 }, colId: 'amount' }, newValue: 77 }];
    h.events.length = 0;
    assert.equal(
        h.pipeline.applyCellChanges(changes, { dataEpoch: identity.getDataEpoch() }).status,
        'stale',
    );
    assert.equal(h.pipeline.getIdentityModel(), identity);
    assert.equal(h.events.length, 0);
    const result = h.pipeline.applyCellChanges(changes, { dataEpoch: epoch });
    assert.equal(result.status, 'requested');
    assert.notEqual(h.pipeline.getIdentityModel(), identity);
    assert.deepEqual(h.pipeline.getSelectionState().rowIds, []);
    const request = h.events.find((event) => event.type === 'cellEditRequest');
    assert.ok(request?.type === 'cellEditRequest');
    assert.equal(request.dataEpoch, epoch);
    assert.equal(request.changes[0].rowId, leaf.rowId);
    assert.equal(request.changes[0].sourceIndex, leaf.sourceIndex);
    assert.equal(h.rows.getSourceRow(leaf.sourceIndex)?.amount, 11);
    assert.equal(h.events.filter((event) => event.type === 'selectionChanged').length, 1);
    assert.ok(h.events.every((event) => event.transactionVersion === before + 1));
    publish(h);
    assert.equal(h.pipeline.getIdentityModel().getDataEpoch(), epoch);
    h.pipeline.destroy();
});

test('non-editable pre-frame target does not accept a pending identity or discard selection', async () => {
    const h = harness({ generated: true, retainHiddenSelection: true });
    await reuseGeneratedSourceSlot(h);
    const identity = h.pipeline.getIdentityModel();
    const before = h.pipeline.getVersions().transactionVersion;
    const selected = h.pipeline.getSelectionState();
    h.events.length = 0;
    assert.equal(h.pipeline.startEditing({ row: { displayIndex: 2 }, colId: 'amount' }), false);
    assert.equal(h.pipeline.getIdentityModel(), identity);
    assert.deepEqual(h.pipeline.getSelectionState(), selected);
    assert.equal(h.pipeline.getVersions().transactionVersion, before);
    assert.equal(h.events.length, 0);
    h.pipeline.destroy();
});

test('pre-frame editor accepts the current remote identity and keeps inherited datasource cancellation', async () => {
    const h = harness({ generated: true, retainHiddenSelection: true, editable: true });
    await reuseGeneratedSourceSlot(h);
    const identity = h.pipeline.getIdentityModel();
    const leaf = h.pipeline.getDisplayedRowNode(2)!;
    if (leaf.kind !== 'leaf') assert.fail('Expected current South leaf');
    const before = h.pipeline.getVersions().transactionVersion;
    h.events.length = 0;
    assert.equal(
        h.pipeline.startEditing({ row: { displayIndex: 2 }, colId: 'amount' }, 'api', true),
        true,
    );
    assert.notEqual(h.pipeline.getIdentityModel(), identity);
    assert.deepEqual(h.pipeline.getSelectionState().rowIds, []);
    const session = h.pipeline.getEditSession();
    assert.ok(session);
    assert.equal(session.rowId, leaf.rowId);
    assert.equal(session.initialValue, 11);
    assert.equal(session.dataEpoch, h.pipeline.getIdentityModel().getDataEpoch());
    assert.equal(h.pipeline.getVersions().transactionVersion, before + 1);
    const events = h.events.slice();
    assert.equal(events.filter((event) => event.type === 'editSessionChanged').length, 1);
    assert.equal(events.filter((event) => event.type === 'selectionChanged').length, 1);
    assert.ok(events.every((event) => event.transactionVersion === before + 1));
    const result = h.pipeline.commitEditing(77);
    assert.equal(result?.status, 'requested');
    const request = h.events.find((event) => event.type === 'cellEditRequest');
    assert.ok(request?.type === 'cellEditRequest');
    assert.equal(request.changes[0].rowId, leaf.rowId);
    assert.equal(request.changes[0].newValue, 77);
    assert.equal(
        h.rows.getSourceRow(leaf.sourceIndex)?.amount,
        11,
        'controlled editor does not mutate backend payload',
    );
    assert.equal(h.pipeline.startEditing({ row: { displayIndex: 2 }, colId: 'amount' }), true);
    publish(h);
    assert.equal(
        h.pipeline.getEditSession(),
        null,
        'accepted datasource publication keeps inherited edit cancellation',
    );
    const cancelled = h.events.filter((event) => event.type === 'editSessionChanged').at(-1);
    assert.ok(cancelled?.type === 'editSessionChanged' && cancelled.reason === 'dataChange');
    h.pipeline.destroy();
});

test('pre-frame focus also accepts a pending source identity with selection disabled', async () => {
    const h = harness({ generated: true, selectionDisabled: true });
    h.pipeline.initialize();
    await roots(h);
    const identity = h.pipeline.getIdentityModel();
    h.rows.prepareRefresh().commit();
    h.rows.setRange({ first: 0, last: 2 });
    h.pending[1].resolve({
        startRow: 0,
        rowCount: { kind: 'final', count: 2 },
        nodes: ['North', 'South'].map((label) => ({
            kind: 'group',
            key: encodeHierarchyKey(label),
            label,
            childCount: { kind: 'final', count: 2 },
        })),
    });
    await flush();
    const branch = h.rows.getHierarchyStore()!.getAt(0)!;
    if (branch.kind !== 'group') assert.fail('Expected accepted group');
    h.rows.prepareHierarchyExpansion(branch.handle, true)!.commit();
    h.rows.setRange({ first: 1, last: 2 });
    h.pending[2].resolve({
        startRow: 0,
        rowCount: { kind: 'final', count: 2 },
        nodes: [1, 2].map((id) => ({
            kind: 'leaf',
            data: { id: `next${id}`, region: 'North', amount: id },
        })),
    });
    await flush();
    const leaf = h.pipeline.getDisplayedRowNode(1)!;
    if (leaf.kind !== 'leaf') assert.fail('Expected current leaf');
    assert.equal(
        h.pipeline.setFocusedDisplayCell(
            { row: { kind: 'node', key: leaf.key }, colId: 'amount' },
            { focusDom: false, ensureVisible: false },
        ),
        true,
    );
    assert.notEqual(h.pipeline.getIdentityModel(), identity);
    assert.equal(h.pipeline.getSelectionModel(), null);
    publish(h);
    const focus = h.pipeline.getFocusPosition();
    assert.ok(focus?.kind === 'cell' && focus.rowId === leaf.rowId);
    assert.equal(h.pipeline.getSelectionModel(), null);
    h.pipeline.destroy();
});

test('setRowData converts active server grouping to an owned client hierarchy only after all participants accept', async () => {
    const h = harness();
    h.pipeline.initialize();
    await roots(h);
    const before = h.pipeline.getState();
    const data: Row[] = [{ id: 'local', region: 'Local', amount: 12 }];
    h.failure.geometry = true;
    assert.throws(() => h.pipeline.setRowData(data), /geometry rejected/);
    assert.equal(h.pipeline.getRowModel(), h.rows);
    assert.equal(h.pipeline.getState().hierarchy, before.hierarchy);
    assert.equal(h.destroys(), 0);
    h.failure.geometry = false;
    h.pipeline.setRowData(data);
    assert.notEqual(h.pipeline.getRowModel(), h.rows);
    assert.equal(h.pipeline.getDatasourceState(), null);
    assert.equal(h.pipeline.getGroupingState().mode, 'group');
    const group = h.pipeline.getDisplayedRowNode(0)!;
    assert.equal(group.kind, 'group');
    h.pipeline.setGroupExpanded({ kind: 'node', key: group.key }, true);
    const leaf = h.pipeline.getDisplayedRowNode(1)!;
    if (leaf.kind !== 'leaf') assert.fail('Expected real local leaf');
    assert.equal(leaf.data, data[0]);
    assert.equal(h.destroys(), 1);
    h.pipeline.destroy();
    assert.equal(h.destroys(), 1);
});

test('server grouping runs without the grouping module, which owned rows then require', async () => {
    const h = harness({ withoutGrouping: true });
    h.pipeline.initialize();
    await roots(h);
    const before = h.pipeline.getState();
    const node = h.pipeline.getDisplayedRowNode(0)!;
    assert.equal(node.kind, 'group');
    h.pipeline.setGroupExpanded({ kind: 'node', key: node.key }, true);
    const expanded = h.pipeline.getState();
    assert.notEqual(expanded.hierarchy, before.hierarchy);
    assert.throws(
        () => h.pipeline.setRowData([{ id: 'local', region: 'Local', amount: 12 }]),
        /Client grouping and tree require GroupingModule/,
    );
    assert.equal(h.pipeline.getRowModel(), h.rows);
    assert.equal(h.pipeline.getState().hierarchy, expanded.hierarchy);
    assert.equal(h.destroys(), 0);
    h.pipeline.destroy();
});

test('hierarchy processing keeps inherited sort/filter scroll resets while expansion and no-op do not reset', async () => {
    const h = harness();
    h.pipeline.initialize();
    await roots(h);
    const node = h.pipeline.getDisplayedRowNode(0)!;
    h.pipeline.setGroupExpanded({ kind: 'node', key: node.key }, true);
    assert.equal(h.scrollResets(), 0);
    h.pipeline.applyStatePatch(
        { version: 1, sort: [{ colId: 'amount', direction: 'desc' }] },
        'api',
    );
    assert.equal(h.scrollResets(), 1);
    h.pipeline.applyStatePatch({ version: 1, quickFilter: 'North' }, 'api');
    assert.equal(h.scrollResets(), 2);
    h.pipeline.applyStatePatch({ version: 1, quickFilter: 'North' }, 'api');
    assert.equal(h.scrollResets(), 2);
    h.pipeline.destroy();
});

test('WP5 over-budget aggregate arrival stays unacknowledged and clear recovers the same source revision', async () => {
    const h = harness();
    try {
        h.pipeline.initialize();
        await roots(h);
        h.pipeline.setPinnedRows(
            'top',
            Array.from({ length: 100 }, (_, index) => ({
                id: `summary-${index}`,
                data: { id: `summary-${index}`, region: 'Summary', amount: index },
            })),
        );
        assert.equal(h.pipeline.getPinnedRows('top').length, 100);
        h.pipeline.setPinnedTotals({ group: 'top', placement: 'copy' });
        const north = h.pipeline.getDisplayedRowNode(0)!;
        h.pipeline.setGroupExpanded({ kind: 'node', key: north.key }, true);
        publish(h);
        h.rows.setRange({ first: 1, last: 2 });
        h.pending[1].resolve({
            startRow: 0,
            rowCount: { kind: 'final', count: 2 },
            nodes: [
                { kind: 'leaf', data: { id: 'a', region: 'North', amount: 10 } },
                { kind: 'leaf', data: { id: 'b', region: 'North', amount: 20 } },
            ],
            parentAggregate: {
                revision: 'north-complete',
                status: 'complete',
                values: { amount: 30 },
            },
        });
        await flush();
        const pins = h.pipeline.getPinnedRowsSnapshot();
        const versions = h.pipeline.getVersions();
        const pending = h.rows.getPendingDatasourceRevision();
        assert.notEqual(pending, null);
        h.events.length = 0;
        const invalidationKey = (): string =>
            String(h.pipeline.getPinnedRowsSnapshot()?.metadata.revision ?? 0);
        assert.throws(() => h.pipeline.prepareDatasourceFrame(invalidationKey), /100/);
        assert.equal(h.pipeline.getPinnedRowsSnapshot(), pins);
        assert.deepEqual(h.pipeline.getVersions(), versions);
        assert.equal(h.rows.getPendingDatasourceRevision(), pending);
        assert.equal(h.events.length, 0);
        h.pipeline.clearPinnedRows();
        assert.equal(h.pipeline.getPinnedRowsSnapshot()!.top.rows.length, 0);
        assert.equal(h.pipeline.getPinnedRowsSnapshot()!.totals, false);
        assert.equal(h.events.filter((event) => event.type === 'pinnedRowsChanged').length, 1);
        const retry = h.pipeline
            .prepareDatasourceFrame(invalidationKey)!
            .prepare(h.columns.getLayoutSnapshot());
        retry.commit();
        assert.equal(h.rows.getPendingDatasourceRevision(), pending);
        retry.emit();
        retry.emit();
        assert.equal(h.rows.getPendingDatasourceRevision(), null);
    } finally {
        h.pipeline.destroy();
    }
});
