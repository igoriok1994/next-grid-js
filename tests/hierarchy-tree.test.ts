import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { prepareTreeInput, prepareTreeTransaction } from '../src/data/hierarchy/TreeIngestion.ts';
import type { TreeIngestionOptions } from '../src/data/hierarchy/TreeIngestion.ts';
import {
    prepareClientHierarchy,
    prepareClientHierarchyExpansion,
    prepareClientHierarchyKnownExpansion,
} from '../src/data/hierarchy/ClientHierarchy.ts';
import { HierarchyStateModel } from '../src/data/hierarchy/HierarchyStateModel.ts';
import type {
    ClientHierarchy,
    ClientHierarchyInput,
} from '../src/data/hierarchy/ClientHierarchy.ts';
import { RowIdentityModel } from '../src/model/RowIdentityModel.ts';
import { ColumnModel } from '../src/model/ColumnModel.ts';
import { ValueService } from '../src/model/ValueService.ts';
import { normalizeHierarchyOptions } from '../src/data/hierarchy/HierarchyNormalization.ts';
import { GridStateModel } from '../src/grid/GridStateModel.ts';
import type { HierarchyOptions, LegacyGridStatePatch, RowDataTransaction } from '../src/types.ts';
import { GridRowHeightController } from '../src/grid/GridRowHeightController.ts';
import { RowHeightMeasurements } from '../src/rendering/RowHeightMeasurements.ts';
import { ViewportModel } from '../src/rendering/ViewportModel.ts';
import type { FullWidthRowDescriptor } from '../src/grid/GridRowContentController';
import { bindFullWidthMeasurements } from './fixtures/fullWidthMeasurements.ts';

interface Row {
    id: string;
    amount: number;
    path?: readonly string[];
    children?: readonly Row[];
}
const data: readonly Row[] = [
    { id: 'p', amount: 10, path: ['A'] },
    { id: 'high', amount: 8, path: ['A', 'high'] },
    { id: 'low', amount: 2, path: ['A', 'low'] },
    { id: 'other', amount: 5, path: ['B', 'other'] },
];
function input(
    mode: 'path' | 'nested',
    processing?: LegacyGridStatePatch,
    options?: Partial<
        Pick<HierarchyOptions<Row>, 'aggregationScope' | 'groupTotals' | 'grandTotal'>
    >,
    rowsOverride?: readonly Row[],
): ClientHierarchyInput<Row> {
    const treeData: TreeIngestionOptions<Row>['treeData'] =
        mode === 'path'
            ? { getDataPath: (row) => row.path! }
            : { getChildren: (row) => row.children, getTreeKey: (row) => row.id };
    const rows =
        mode === 'path'
            ? data
            : [
                  {
                      id: 'p',
                      amount: 10,
                      children: [
                          { id: 'high', amount: 8 },
                          { id: 'low', amount: 2 },
                      ],
                  },
                  { id: 'q', amount: 5, children: [{ id: 'other', amount: 5 }] },
              ];
    const tree = prepareTreeInput(rowsOverride ?? rows, { treeData });
    const columnModel = new ColumnModel<Row>([
        { key: 'id', isSortable: true, isFilterable: true },
        { key: 'amount', cellDataType: 'number', isSortable: true, isFilterable: true },
    ]);
    const config = {
        kind: 'getter',
        sourceProvided: false,
        getRowId: (row: Row): string => row.id,
    } as const;
    const identity = new RowIdentityModel(tree.rowModel, config);
    identity.prepareClient();
    const runtime = normalizeHierarchyOptions(
        {
            treeData,
            valueColumns: [{ colId: 'amount', aggFunc: 'sum' }],
            defaultExpandedDepth: 'all',
            ...options,
        },
        columnModel,
        'client',
        config,
    );
    if (runtime.mode !== 'tree') assert.fail('Expected tree');
    return {
        tree,
        rowModel: tree.rowModel,
        columnModel,
        identity,
        runtime,
        state: runtime.state,
        valueService: new ValueService<Row>(),
        processing: new GridStateModel(processing, (id) =>
            columnModel.hasColumn(id),
        ).getCommittedState(),
    };
}
function display(hierarchy: ClientHierarchy<Row>): string[] {
    return Array.from({ length: hierarchy.getCounts().pageNodes }, (_, index) => {
        const node = hierarchy.getDisplayedRowNode(index)!;
        return node.kind === 'tree'
            ? node.hasData
                ? node.rowId
                : 'filler'
            : node.kind === 'aggregate'
              ? node.totalKind
              : 'unexpected';
    });
}

describe('Shared client hierarchy tree projection', () => {
    for (const mode of ['path', 'nested'] as const)
        test(`${mode} measured real parent and child share a single height-only candidate`, () => {
            let calls = 0;
            const source = input(mode);
            const view = prepareClientHierarchy({
                ...source,
                rowHeights: {
                    estimate: 26,
                    minHeight: 8,
                    maxHeight: 100_000,
                    fullWidthHeight: 26,
                    getFullWidth: (): boolean => {
                        calls++;
                        return true;
                    },
                },
            }).commit();
            const viewport = new ViewportModel(26);
            viewport.update({ width: 400, height: 100, scrollTop: 0, scrollLeft: 0 });
            const measurements = new RowHeightMeasurements(8, 100_000);
            let rows: ReadonlyMap<number, Readonly<FullWidthRowDescriptor<Row>>> = new Map();
            const heights = new GridRowHeightController<Row>({
                viewport,
                getRowHeight: (): number => 26,
                bounds: { minHeight: 8, maxHeight: 100_000 },
                options: {},
                getHierarchy: (): ClientHierarchy<Row> => view,
                getContentRows: (): typeof rows => rows,
                getContentContext: (): string => 'accepted:1',
                getOffsets: (): { scrollTop: number; scrollLeft: number } => ({
                    scrollTop: 0,
                    scrollLeft: 0,
                }),
                writeOffsets: (): void => {},
            });
            try {
                const initial = heights.prepareHierarchy(view);
                initial.accept!();
                viewport.setRowGeometry(initial.getCommittedGeometry!());
                initial.commit(100);
                const bindings = bindFullWidthMeasurements(
                    heights.getFullWidthRows({ first: 0, last: 5 }, view),
                    view.getRowGeometry()!,
                    measurements,
                    new Map([
                        [0, 40],
                        [1, 50],
                    ]),
                );
                rows = bindings.rows;
                const before = calls;
                const batch = heights.prepareMeasuredHeights(measurements, bindings.inputs)!;
                batch.assertCanCommit!();
                batch.accept!();
                viewport.setRowGeometry(batch.getCommittedGeometry!());
                batch.commit(100);
                assert.equal(view.getRowGeometry()!.heightOf(0), 40);
                assert.equal(view.getRowGeometry()!.heightOf(1), 50);
                assert.equal(calls, before);
            } finally {
                heights.destroy();
                measurements.destroy();
                view.destroy();
            }
        });
    for (const mode of ['path', 'nested'] as const)
        test(`${mode} full-width classification includes real parents but never fillers or totals`, () => {
            const source = input(mode, undefined, { groupTotals: true, grandTotal: true });
            const seen: string[] = [];
            const candidate = prepareClientHierarchy({
                ...source,
                rowHeights: {
                    estimate: 26,
                    minHeight: 8,
                    maxHeight: 100_000,
                    fullWidthHeight: 120,
                    getFullWidth: (params) => {
                        assert.equal(params.kind, 'data');
                        seen.push(params.data.id);
                        return params.data.id === 'p';
                    },
                },
            });
            assert.deepEqual(
                seen,
                mode === 'path'
                    ? ['p', 'high', 'low', 'other']
                    : ['p', 'high', 'low', 'q', 'other'],
            );
            assert.equal(candidate.hierarchy.getRowGeometry()!.heightOf(0), 120);
            const view = candidate.commit();
            const handle = view.getDisplayRow(0)!.node.handle!;
            assert.equal(view.getIndex().isFullWidth(handle), true);
            assert.equal(view.getRowGeometry()!.heightOf(1), 26);
            view.destroy();
        });
    for (const mode of ['path', 'nested'] as const)
        test(`${mode} tree totals belong only to parents before and after collapse-all/expand-all`, () => {
            const initial = input(mode, undefined, { groupTotals: true, grandTotal: true });
            const state = new HierarchyStateModel(initial.state);
            const snapshot = state.getSnapshot();
            if (snapshot.mode === 'flat') assert.fail('Expected tree state');
            let hierarchy = prepareClientHierarchy({ ...initial, state: snapshot }).commit();
            const expanded = [
                'p',
                'high',
                'low',
                'groupTotal',
                mode === 'path' ? 'filler' : 'q',
                'other',
                'groupTotal',
                'grandTotal',
            ];
            assert.deepEqual(display(hierarchy), expanded);
            const aggregates = hierarchy.getAggregates();
            initial.valueService.getValue = (): never => {
                throw new Error('Expansion must reuse accepted aggregates');
            };
            for (let cycle = 0; cycle < 2; cycle++) {
                for (const open of [false, true]) {
                    const previous = hierarchy;
                    hierarchy = prepareClientHierarchyKnownExpansion(
                        hierarchy,
                        state,
                        open,
                    )!.commit();
                    previous.destroy();
                    assert.deepEqual(
                        display(hierarchy),
                        open ? expanded : ['p', mode === 'path' ? 'filler' : 'q', 'grandTotal'],
                    );
                    assert.equal(hierarchy.getAggregates(), aggregates);
                }
            }
            hierarchy.destroy();
            state.destroy();
        });

    for (const mode of ['path', 'nested'] as const)
        test(`${mode} tree removes a parent total when its last children are removed and restores it for new children`, () => {
            const source = input(mode, undefined, { groupTotals: true, grandTotal: true });
            const hierarchy = prepareClientHierarchy(source).commit();
            const removal = prepareTreeTransaction(
                source.tree!,
                { remove: ['high', 'low'] },
                source.identity,
            );
            const terminal = prepareClientHierarchy(
                { ...source, tree: removal.inventory },
                hierarchy,
                removal.source,
            ).commit();
            assert.deepEqual(display(terminal), [
                'p',
                mode === 'path' ? 'filler' : 'q',
                'other',
                'groupTotal',
                'grandTotal',
            ]);
            const current = terminal.getBuildContext().input;
            const child: Row = { id: 'new', amount: 3, path: ['A', 'new'] };
            const addition = prepareTreeTransaction(
                current.tree!,
                mode === 'path'
                    ? { add: [child] }
                    : {
                          update: [
                              {
                                  rowId: 'p',
                                  data: { id: 'p', amount: 10, children: [child] },
                              },
                          ],
                      },
                current.identity,
            );
            const restored = prepareClientHierarchy(
                { ...current, tree: addition.inventory },
                terminal,
                addition.source,
            ).commit();
            assert.deepEqual(display(restored), [
                'p',
                'new',
                'groupTotal',
                mode === 'path' ? 'filler' : 'q',
                'other',
                'groupTotal',
                'grandTotal',
            ]);
            hierarchy.destroy();
            terminal.destroy();
            restored.destroy();
        });

    test('incremental tree candidates match fresh sidecar/path oracles across structural transactions and both scopes', () => {
        for (const mode of ['path', 'nested'] as const)
            for (const scope of ['filtered', 'all'] as const) {
                const processing: LegacyGridStatePatch = {
                    version: 1,
                    sort: [{ colId: 'amount', direction: 'desc' }],
                    filters: { amount: { type: 'number', operator: 'greaterThan', value: 3 } },
                };
                let hierarchy = prepareClientHierarchy(
                    input(mode, processing, {
                        aggregationScope: scope,
                        grandTotal: true,
                        groupTotals: true,
                    }),
                ).commit();
                for (let step = 0; step < 7; step++) {
                    const current = hierarchy.getBuildContext().input;
                    const get = (id: string): Row =>
                        current.rowModel.getSourceRow(current.identity.getSourceIndexById(id)!)!;
                    const rchild: Row = { id: 'rchild', amount: 12, path: ['R', 'rchild'] };
                    const root: Row = { id: 'r', amount: 4, path: ['R'], children: [rchild] };
                    const command: RowDataTransaction<Row> =
                        step === 0
                            ? { remove: ['high'] }
                            : step === 1
                              ? { update: [{ rowId: 'p', data: { ...get('p'), amount: 11 } }] }
                              : step === 2
                                ? { add: mode === 'nested' ? [root] : [root, rchild], addIndex: 1 }
                                : step === 3
                                  ? {
                                        update: [
                                            {
                                                rowId: 'low',
                                                data: {
                                                    ...get('low'),
                                                    amount: 15,
                                                    path: ['R', 'low'],
                                                },
                                            },
                                        ],
                                    }
                                  : step === 4
                                    ? { remove: ['p'] }
                                    : step === 5
                                      ? { remove: ['r'] }
                                      : { add: [{ id: 'p', amount: 1, path: ['A'] }] };
                    const transaction = prepareTreeTransaction(
                        current.tree!,
                        command,
                        current.identity,
                    );
                    const previous = hierarchy;
                    hierarchy = prepareClientHierarchy(
                        { ...current, tree: transaction.inventory },
                        previous,
                        transaction.source,
                    ).commit();
                    const owned = transaction.inventory;
                    let roots: readonly Row[] = owned.sourceRows;
                    if (mode === 'nested') {
                        const rebuilt = new Map<number, Row>();
                        for (const node of [...owned.nodes.values()].reverse())
                            rebuilt.set(node.handle, {
                                ...owned.sourceRows[node.sourceIndex!],
                                children: node.children.map((handle) => rebuilt.get(handle)!),
                            });
                        roots = owned.roots.map((handle) => rebuilt.get(handle)!);
                    }
                    const oracle = prepareClientHierarchy(
                        input(
                            mode,
                            processing,
                            { aggregationScope: scope, grandTotal: true, groupTotals: true },
                            roots,
                        ),
                    ).commit();
                    const label = `${mode}/${scope}/${step}`;
                    assert.deepEqual(display(hierarchy), display(oracle), label);
                    assert.deepEqual(hierarchy.getCounts(), oracle.getCounts(), label);
                    const expected = new Map(
                        [...oracle.getBuildContext().groups.values()].map((node) => [
                            JSON.stringify(oracle.getNodeKey(node.handle)),
                            oracle.getAggregates().getValues(node.handle),
                        ]),
                    );
                    for (const node of hierarchy.getBuildContext().groups.values())
                        assert.deepEqual(
                            hierarchy.getAggregates().getValues(node.handle),
                            expected.get(JSON.stringify(hierarchy.getNodeKey(node.handle))),
                            label,
                        );
                    previous.destroy();
                    oracle.destroy();
                }
                hierarchy.destroy();
            }
    });

    test('a depth10000 source shares the index/aggregate path and supports iterative cascade removal', () => {
        let root: Row = { id: '9999', amount: 1 };
        for (let index = 9998; index >= 0; index--)
            root = { id: String(index), amount: 1, children: [root] };
        const source = input('nested', undefined, undefined, [root]);
        const hierarchy = prepareClientHierarchy(source).commit();
        assert.equal(hierarchy.getCounts().sourceRows, 10000);
        assert.equal(hierarchy.getCounts().visibleNodes, 10000);
        assert.equal(hierarchy.getAggregates().getValues(0)?.amount, 10000);
        const last = hierarchy.getDisplayedRowNode(9999)!;
        assert.equal(last.level, 10000);
        assert.equal(last.key.path.length, 10000);
        assert.equal(hierarchy.getSourceDisplayIndex(9999), 9999);
        const removed = prepareTreeTransaction(source.tree!, { remove: ['0'] }, source.identity);
        assert.equal(removed.source.removed.length, 10000);
        assert.equal(removed.inventory.nodes.size, 0);
        assert.equal(removed.inverseEdges.length, 10000);
        const empty = prepareClientHierarchy(
            { ...source, tree: removed.inventory },
            hierarchy,
            removed.source,
        ).commit();
        assert.equal(empty.getCounts().sourceRows, 0);
        assert.equal(empty.getCounts().visibleNodes, 0);
        assert.equal(empty.getDisplayedRowNode(0), undefined);
        hierarchy.destroy();
        empty.destroy();
    });

    test('tree expansion and page-only views reuse aggregates without reading source rows or callbacks', () => {
        const initial = input('nested');
        const state = new HierarchyStateModel(initial.state);
        const snapshot = state.getSnapshot();
        if (snapshot.mode === 'flat') assert.fail('Expected tree state');
        const source = { ...initial, state: snapshot };
        const hierarchy = prepareClientHierarchy(source).commit();
        const parent = [...hierarchy.getBuildContext().groups.values()].find(
            (group) => group.sourceIndex === 0,
        )!;
        const aggregate = hierarchy.getAggregates();
        source.valueService.getValue = (): never => {
            throw new Error('Unexpected getter');
        };
        source.rowModel.getSourceRow = (): never => {
            throw new Error('Unexpected source read');
        };
        const candidate = prepareClientHierarchyExpansion(hierarchy, state, parent.handle, false)!;
        assert.deepEqual(display(candidate.hierarchy), ['p', 'q', 'other']);
        const closed = candidate.commit();
        assert.equal(closed.getAggregates(), aggregate);
        const page = prepareClientHierarchy(
            {
                ...closed.getBuildContext().input,
                processing: {
                    ...source.processing,
                    pagination: { enabled: true, page: 1, pageSize: 2 },
                },
            },
            closed,
        ).commit();
        assert.deepEqual(display(page), ['other']);
        assert.equal(page.getAggregates(), aggregate);
        hierarchy.destroy();
        closed.destroy();
        page.destroy();
        state.destroy();
    });

    test('new tree nodes cannot collide with previously allocated total handles', () => {
        const source = input('path', undefined, { groupTotals: true, grandTotal: true });
        const hierarchy = prepareClientHierarchy(source).commit();
        const oldGrand = hierarchy.getBuildContext().grandTotal;
        const transaction = prepareTreeTransaction(
            source.tree!,
            { add: [{ id: 'new', amount: 7, path: ['C', 'new'] }] },
            source.identity,
        );
        const changed = prepareClientHierarchy(
            { ...source, tree: transaction.inventory },
            hierarchy,
            transaction.source,
        ).commit();
        assert.equal(changed.getBuildContext().grandTotal, oldGrand);
        assert.equal(changed.getAggregates().getValues(0)?.amount, 32);
        const nodes = Array.from(
            { length: changed.getCounts().pageNodes },
            (_, index) => changed.getDisplayedRowNode(index)!,
        );
        assert.equal(new Set(nodes.map((node) => node.nodeId)).size, nodes.length);
        assert.equal(nodes.filter((node) => node.kind === 'tree' && node.hasData).length, 5);
        assert.equal(nodes[nodes.length - 1].kind, 'aggregate');
        assert.equal(
            nodes.some((node) => node.kind === 'tree' && node.hasData && node.rowId === 'new'),
            true,
        );
        hierarchy.destroy();
        changed.destroy();
    });

    test('filler branches never invoke getters/custom comparators with fabricated row objects', () => {
        const source = input('path', {
            version: 1,
            sort: [{ colId: 'amount', direction: 'desc' }],
        });
        const get = source.valueService.getValue.bind(source.valueService);
        let reads = 0;
        source.valueService.getValue = (column, row, index): unknown => {
            reads++;
            assert.equal(row, source.tree!.sourceRows[index]);
            return get(column, row, index);
        };
        const hierarchy = prepareClientHierarchy(source).commit();
        assert.deepEqual(display(hierarchy), ['p', 'high', 'low', 'filler', 'other']);
        assert.equal(reads, 8, 'four prepared sort keys and four aggregate contributions');
        hierarchy.destroy();
    });

    test('both adapters retain ancestors, sort siblings and aggregate real parents exactly once', () => {
        for (const mode of ['path', 'nested'] as const) {
            const source = input(
                mode,
                {
                    version: 1,
                    sort: [{ colId: 'amount', direction: 'asc' }],
                    filters: { amount: { type: 'number', operator: 'greaterThan', value: 4 } },
                },
                { grandTotal: true },
            );
            const hierarchy = prepareClientHierarchy(source).commit();
            assert.deepEqual(
                display(hierarchy),
                mode === 'path'
                    ? ['p', 'high', 'filler', 'other', 'grandTotal']
                    : ['q', 'other', 'p', 'high', 'grandTotal'],
            );
            assert.equal(hierarchy.getCounts().eligibleRows, mode === 'path' ? 3 : 4);
            assert.equal(hierarchy.getAggregates().getValues(0)?.amount, mode === 'path' ? 23 : 28);
            const parent = [...hierarchy.getBuildContext().groups.values()].find(
                (group) => group.sourceIndex === 0,
            )!;
            assert.equal(hierarchy.getAggregates().getValues(parent.handle)?.amount, 18);
            assert.equal(hierarchy.getNodeKey(parent.handle)?.kind, 'branch');
            assert.equal(hierarchy.getNodeKey(parent.handle)?.mode, 'tree');
            const parentRank = hierarchy.getIndex().getRank(parent.handle)!;
            const node = hierarchy.getDisplayedRowNode(parentRank)!;
            assert.equal(node.kind, 'tree');
            if (node.kind !== 'tree' || !node.hasData) assert.fail('Expected real tree parent');
            assert.equal(node.data, source.tree!.sourceRows[0]);
            assert.equal(hierarchy.getSourceIndex(parentRank), 0);
            assert.equal(hierarchy.getSourceDisplayIndex(0), parentRank);
            hierarchy.destroy();
        }
    });

    test('a matching parent never bypasses its descendant filters and all scope keeps prefilter values', () => {
        const source = input(
            'path',
            {
                version: 1,
                filters: { amount: { type: 'number', operator: 'greaterThan', value: 9 } },
            },
            { aggregationScope: 'all', grandTotal: true },
        );
        const hierarchy = prepareClientHierarchy(source).commit();
        assert.deepEqual(display(hierarchy), ['p', 'grandTotal']);
        assert.equal(hierarchy.getCounts().eligibleRows, 1);
        assert.equal(hierarchy.getAggregates().getValues(0)?.amount, 25);
        assert.equal(hierarchy.getCounts().sourceRows, 4);
        hierarchy.destroy();
    });

    test('owned sidecar transactions project without reading stale children or publishing the source early', () => {
        const source = input('nested');
        const hierarchy = prepareClientHierarchy(source).commit();
        const transaction = prepareTreeTransaction(
            source.tree!,
            { remove: ['high'] },
            source.identity,
        );
        const candidate = prepareClientHierarchy(
            { ...source, tree: transaction.inventory },
            hierarchy,
            transaction.source,
        );
        assert.equal(source.rowModel.getSourceRowCount(), 5);
        const changed = candidate.commit();
        assert.deepEqual(display(changed), ['p', 'low', 'q', 'other']);
        assert.equal(changed.getCounts().sourceRows, 4);
        assert.equal(changed.getAggregates().getValues(0)?.amount, 22);
        hierarchy.destroy();
        changed.destroy();
    });
});
