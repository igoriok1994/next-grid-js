import assert from 'node:assert/strict';
import { test } from 'node:test';
import { RemoteHierarchyView } from '../src/data/hierarchy/RemoteHierarchyView.ts';
import { ServerSideRowModel } from '../src/model/RemoteRowModel.ts';
import { RowIdentityModel } from '../src/model/RowIdentityModel.ts';
import { GridRowHeightController } from '../src/grid/GridRowHeightController.ts';
import { ViewportModel } from '../src/rendering/ViewportModel.ts';
import { RowHeightMeasurements } from '../src/rendering/RowHeightMeasurements.ts';
import type { FullWidthRowDescriptor } from '../src/grid/GridRowContentController';
import { bindFullWidthMeasurements } from './fixtures/fullWidthMeasurements.ts';
import { encodeHierarchyKey } from '../src/data/hierarchy/HierarchyKey.ts';
import type { RemoteRowsRequest, RemoteRowsResult } from '../src/data/remote/RemoteTypes';
import type { AggregateFormatterParams } from '../src/data/hierarchy/HierarchyTypes';
import { GridRemoteHierarchyHeightController } from '../src/grid/GridRemoteHierarchyHeightController.ts';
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
    heightEnabled = false,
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
            ...(heightEnabled
                ? { rowHeights: { estimate: 26, minHeight: 8, maxHeight: 100_000 } }
                : {}),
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

test('WP5 totals remote view projects only complete facts without demand and preserves sparse counts', async () => {
    const h = harness(2, 2, true);
    await root(h);
    expand(h, 0);
    expand(h, 4);
    const requests = h.pending.length;
    const view = new RemoteHierarchyView({
        model: h.model,
        autoColumnId: '__next_grid_group__',
        pinnedTotals: { group: 'top', grand: 'bottom', placement: 'move' },
    });
    assert.equal(view.getCounts().visibleNodes, 7);
    assert.equal(view.getCounts().sourceRows, null);
    assert.equal(view.getPinnedTotals()!.top.length, 1);
    assert.equal(view.getPinnedTotals()!.top[0].node.values.amount, 30);
    assert.equal(view.getPinnedTotals()!.bottom[0].node.values.amount, 1000);
    assert.equal(
        view.getDisplayedRowNode(3)!.kind,
        'aggregate',
        'partial North total remains in body',
    );
    assert.equal(view.getRowGeometry()!.dataCount, 7);
    assert.equal(h.pending.length, requests);
    assert.throws(
        () =>
            new RemoteHierarchyView({
                model: h.model,
                autoColumnId: '__next_grid_group__',
                pinnedTotals: { group: 'top', placement: 'copy' },
                pinnedSuppliedCounts: { top: 100, bottom: 0 },
            }),
        /100/,
    );
    assert.equal(h.view().getCounts().visibleNodes, 9);
    assert.equal(typeof view.withPinnedTotals, 'function');
    const restored = view.withPinnedTotals(false);
    assert.equal(restored.getCounts().visibleNodes, 9);
    assert.equal(restored.getPinnedTotals(), undefined);
    assert.equal(
        view.getCounts().visibleNodes,
        7,
        'preparation does not mutate accepted source/view',
    );
    assert.equal(
        view.getPinnedTotalCellValue(view.getPinnedTotals()!.bottom[0], 'amount', true),
        1000,
    );
    assert.equal(h.pending.length, requests);
    h.model.destroy();
});

test('WP5 totals remote height patch excludes moved pixels before page geometry', async () => {
    const h = harness(2, 2, true);
    await root(h);
    expand(h, 0);
    expand(h, 4);
    await children(h, 1, 'north');
    const view = new RemoteHierarchyView({
        model: h.model,
        autoColumnId: '__next_grid_group__',
        pinnedTotals: { group: 'top', grand: 'bottom', placement: 'move' },
    });
    assert.equal(view.getCounts().visibleNodes, 6);
    const south = h.model.getHierarchyStore()!.getAt(4)!;
    const patch = view.prepareHeightPatch([{ handle: south.handle!, height: 55 }]);
    assert.equal(patch.geometry.dataCount, 6);
    assert.equal(patch.geometry.heightOf(3), 55);
    patch.commit();
    assert.equal(patch.getCommittedGeometry().heightOf(3), 55);
    h.model.destroy();
});
test('full-width server leaves share the index height candidate without classifying groups or fetching', async () => {
    const h = harness(2, 2, true);
    await root(h);
    expand(h, 0);
    await children(h, 1, 'north');
    const make = (): RemoteHierarchyView<Row> =>
        new RemoteHierarchyView({
            model: h.model,
            autoColumnId: 'group',
            identity: new RowIdentityModel(h.model, null),
        });
    const viewport = new ViewportModel(26);
    viewport.update({ width: 400, height: 400, scrollTop: 0, scrollLeft: 0 });
    const seen: string[] = [];
    let fail = false;
    const controller = new GridRowHeightController<Row>(
        {
            viewport,
            getRowHeight: (): number => 26,
            bounds: { minHeight: 8, maxHeight: 100_000 },
            options: {},
            getFullWidthHeight: (): number => 120,
            getFullWidth: (params): boolean => {
                seen.push(params.data.id);
                if (fail) throw new Error('remote classification failed');
                return params.data.id === 'north-1';
            },
            getOffsets: (): { scrollTop: number; scrollLeft: number } => ({
                scrollTop: 0,
                scrollLeft: 0,
            }),
            writeOffsets: (): void => {},
        },
        GridRemoteHierarchyHeightController,
    );
    try {
        const requests = h.pending.length;
        const before = make();
        const candidate = controller.prepareRemoteHierarchy(before);
        assert.deepEqual(seen, ['north-1', 'north-2']);
        assert.deepEqual([...(candidate.fullWidth?.ranks ?? [])], [1]);
        assert.equal(candidate.fullWidth?.has(1), true);
        assert.equal(candidate.fullWidth?.has(0), false);
        assert.equal(candidate.geometry.heightOf(1), 120);
        assert.equal(controller.getFullWidthRows({ first: 0, last: 5 }, before).size, 0);
        candidate.accept!();
        const current = make();
        const rows = controller.getFullWidthRows({ first: 0, last: 5 }, current);
        assert.equal(rows.size, 1);
        assert.equal(rows.get(1)?.data.id, 'north-1');
        assert.equal(h.pending.length, requests);
        fail = true;
        assert.throws(
            () => controller.prepareRemoteHierarchy(current, false, true),
            /remote classification failed/,
        );
        assert.equal(controller.getFullWidthRows({ first: 0, last: 5 }, current).size, 1);
    } finally {
        controller.destroy();
        h.model.destroy();
    }
});

test('server measured batch keeps exact source revisions, anchor repair and one quota per row', async () => {
    const h = harness(2, 2, true);
    await root(h);
    expand(h, 0);
    await children(h, 1, 'north');
    const identity = new RowIdentityModel(h.model, {
        kind: 'getter',
        getRowId: (row: Row): string => row.id,
        sourceProvided: false,
    });
    const make = (): RemoteHierarchyView<Row> =>
        new RemoteHierarchyView({ model: h.model, autoColumnId: 'group', identity });
    let current = make();
    let descriptors: ReadonlyMap<number, Readonly<FullWidthRowDescriptor<Row>>> = new Map();
    let top = 0,
        calls = 0,
        failWrite = false;
    const viewport = new ViewportModel(26);
    viewport.update({ width: 400, height: 200, scrollTop: 0, scrollLeft: 0 });
    const measurements = new RowHeightMeasurements(8, 100_000);
    const heights = new GridRowHeightController<Row>(
        {
            viewport,
            getRowHeight: (): number => 26,
            bounds: { minHeight: 8, maxHeight: 100_000 },
            options: {},
            getFullWidth: (): boolean => {
                calls++;
                return true;
            },
            getFullWidthHeight: (): number => 26,
            getHierarchy: (): RemoteHierarchyView<Row> => current,
            getContentRows: (): typeof descriptors => descriptors,
            getContentContext: (): string => 'accepted:1',
            getOffsets: (): { scrollTop: number; scrollLeft: number } => ({
                scrollTop: top,
                scrollLeft: 0,
            }),
            writeOffsets: (_left, next): void => {
                if (failWrite) {
                    failWrite = false;
                    throw new Error('native write');
                }
                top = next;
            },
        },
        GridRemoteHierarchyHeightController,
    );
    try {
        const initial = heights.prepareRemoteHierarchy(current);
        initial.accept!();
        viewport.setRowGeometry(initial.getCommittedGeometry!());
        initial.commit(200);
        current = make();
        top = 70;
        viewport.update({ width: 400, height: 10, scrollTop: top, scrollLeft: 0 });
        const bindings = bindFullWidthMeasurements(
            heights.getFullWidthRows({ first: 0, last: 5 }, current),
            current.getRowGeometry()!,
            measurements,
            new Map([
                [1, 40],
                [2, 50],
            ]),
        );
        descriptors = bindings.rows;
        const before = [
            h.model.getDataVersion(),
            h.model.getMappingVersion(),
            h.model.getPendingDatasourceRevision(),
            h.pending.length,
            calls,
        ];
        const batch = heights.prepareMeasuredHeights(measurements, bindings.inputs)!;
        batch.assertCanCommit!();
        batch.accept!();
        current = make();
        viewport.setRowGeometry(batch.getCommittedGeometry!());
        failWrite = true;
        assert.throws(() => batch.commit(10), /native write/);
        const repair = heights.prepareRemoteHierarchy(current, true);
        repair.accept!();
        viewport.setRowGeometry(repair.getCommittedGeometry!());
        repair.commit(10);
        assert.equal(top, 84);
        assert.deepEqual(
            [
                h.model.getDataVersion(),
                h.model.getMappingVersion(),
                h.model.getPendingDatasourceRevision(),
                h.pending.length,
                calls,
            ],
            before,
        );
        for (let step = 0; step < 2; step++) {
            const inputs = bindings.inputs.map((input) => ({
                ...input,
                geometryRevision: current.getRowGeometry()!.revision,
                measured: input.measured + 10 * (step + 1),
            }));
            const correction = heights.prepareMeasuredHeights(measurements, inputs)!;
            correction.accept!();
            current = make();
            viewport.setRowGeometry(correction.getCommittedGeometry!());
            correction.commit(10);
        }
        assert.equal(
            heights.prepareMeasuredHeights(
                measurements,
                bindings.inputs.map((input) => ({
                    ...input,
                    geometryRevision: current.getRowGeometry()!.revision,
                    measured: 100,
                })),
            ),
            null,
        );
        assert.equal(measurements.takeDiagnostics().length, 2);
        heights.getFullWidthRows({ first: 0, last: 5 }, current);
        const branch = h.model.getHierarchyStore()!.getAt(0)!;
        if (branch.kind !== 'group') assert.fail('Expected group');
        const collapse = h.model.prepareHierarchyExpansion(branch.handle, false)!;
        const collapsed = new RemoteHierarchyView({
            model: h.model,
            identity,
            autoColumnId: 'group',
            change: collapse,
        });
        const presentation = heights.prepareRemoteHierarchy(collapsed);
        collapse.commit();
        presentation.accept!();
        viewport.setRowGeometry(presentation.getCommittedGeometry!());
        presentation.commit(10);
        assert.equal(
            top,
            0,
            'the bound post-measurement view remains the structural anchor baseline',
        );
        const expandAgain = h.model.prepareHierarchyExpansion(branch.handle, true)!;
        const expanded = new RemoteHierarchyView({
            model: h.model,
            identity,
            autoColumnId: 'group',
            change: expandAgain,
        });
        const expandedPixels = heights.prepareRemoteHierarchy(expanded);
        expandAgain.commit();
        expandedPixels.accept!();
        current = make();
        viewport.setRowGeometry(expandedPixels.getCommittedGeometry!());
        expandedPixels.commit(10);
        assert.equal(current.getRowGeometry()!.heightOf(1), 60);
        assert.equal(current.getRowGeometry()!.heightOf(2), 70);
        heights.getFullWidthRows({ first: 0, last: 5 }, current);
        const hide = h.model.prepareHierarchyExpansion(branch.handle, false)!;
        const hidden = new RemoteHierarchyView({
            model: h.model,
            identity,
            autoColumnId: 'group',
            change: hide,
        });
        const hiddenPixels = heights.prepareRemoteHierarchy(hidden);
        hide.commit();
        hiddenPixels.accept!();
        current = make();
        viewport.setRowGeometry(hiddenPixels.getCommittedGeometry!());
        hiddenPixels.commit(10);
        const callsBeforeReset = calls;
        const read = h.model.getSourceRow;
        h.model.getSourceRow = (): never => {
            throw new Error('Metric reset must not read source payloads');
        };
        try {
            const reset = heights.prepareFullWidthMeasurementReset([
                { sourceIndex: 999, rowId: 'north-1', sourceEpoch: 'old' },
                { sourceIndex: 998, rowId: 'north-2', sourceEpoch: 'old' },
            ]);
            reset.assertCanCommit?.();
            reset.accept?.();
            current = make();
            viewport.setRowGeometry(reset.getCommittedGeometry!());
            reset.commit(10);
            for (const id of ['north-1', 'north-2'])
                assert.equal(
                    current.getIndex().getRowHeight(current.getHeightHandleByRowId(id)!),
                    26,
                );
            assert.equal(calls, callsBeforeReset);
            assert.equal(h.pending.length, before[3]);
        } finally {
            h.model.getSourceRow = read;
        }
    } finally {
        heights.destroy();
        measurements.destroy();
        identity.destroy();
        h.model.destroy();
    }
});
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
