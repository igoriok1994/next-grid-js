import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import * as clientModule from '../src/data/hierarchy/ClientHierarchy.ts';
import type {
    ClientHierarchyInput,
    ClientHierarchy,
} from '../src/data/hierarchy/ClientHierarchy.ts';
import { ClientSideRowModel } from '../src/model/RowModel.ts';
import { RowIdentityModel, type NormalizedRowIdentity } from '../src/model/RowIdentityModel.ts';
import { ColumnModel } from '../src/model/ColumnModel.ts';
import { ValueService } from '../src/model/ValueService.ts';
import { GridStateModel } from '../src/grid/GridStateModel.ts';
import { prepareClientRowTransaction } from '../src/data/client/ClientRowTransactions.ts';
import { normalizeHierarchyOptions } from '../src/data/hierarchy/HierarchyNormalization.ts';
import { HierarchyStateModel } from '../src/data/hierarchy/HierarchyStateModel.ts';
import { encodeHierarchyKey } from '../src/data/hierarchy/HierarchyKey.ts';
import type {
    HierarchyOptions,
    HierarchyBranchKey,
    LegacyGridStatePatch,
    RowDataTransaction,
    ColumnDef,
} from '../src/types.ts';

type ColumnCallbacks = Partial<
    Pick<
        ColumnDef<Row>,
        | 'valueGetter'
        | 'valueParser'
        | 'valueValidator'
        | 'valueSetter'
        | 'valueEquals'
        | 'isEditable'
        | 'comparator'
        | 'filterPredicate'
        | 'quickFilterTextGetter'
    >
>;

interface Row {
    id: string;
    country: string | number | null | undefined;
    team: string;
    amount: number;
    note?: string;
}
const rows: readonly Row[] = [
    { id: 'a', country: 'US', team: 'Red', amount: 30 },
    { id: 'b', country: 'DE', team: 'Blue', amount: 10 },
    { id: 'c', country: 'US', team: 'Red', amount: 20 },
    { id: 'd', country: 'US', team: 'Blue', amount: 40 },
];

function input(
    data = rows,
    options: HierarchyOptions<Row> = {
        rowGrouping: { columns: ['country', 'team'] },
        valueColumns: [{ colId: 'amount', aggFunc: 'sum' }],
        defaultExpandedDepth: 'all',
    },
    processing?: LegacyGridStatePatch,
    identityKind: 'getter' | 'key' = 'getter',
    callbacks: ColumnCallbacks = {},
): ClientHierarchyInput<Row> {
    const rowModel = new ClientSideRowModel(data);
    const columnModel = new ColumnModel<Row>([
        { key: 'id', isSortable: true, isFilterable: true },
        { key: 'country', isSortable: true, isFilterable: true },
        { key: 'team', isSortable: true, isFilterable: true },
        {
            key: 'amount',
            cellDataType: 'number',
            isSortable: true,
            isFilterable: true,
            ...callbacks,
        },
    ]);
    const config: NormalizedRowIdentity<Row> =
        identityKind === 'key'
            ? { kind: 'key', keys: ['id'] }
            : {
                  kind: 'getter',
                  getRowId: (row: Row): string => row.id,
                  sourceProvided: false,
              };
    const identity = new RowIdentityModel(rowModel, config, {
        createEpoch: (): string => 'source-one',
    });
    identity.prepareClient();
    const runtime = normalizeHierarchyOptions(options, columnModel, 'client', config);
    if (runtime.mode !== 'group') throw new Error('Expected grouping fixture');
    return {
        rowModel,
        columnModel,
        valueService: new ValueService<Row>(),
        identity,
        runtime,
        state: runtime.state,
        processing: new GridStateModel(processing, (id) =>
            columnModel.hasColumn(id),
        ).getCommittedState(),
    };
}

test('WP5 totals client projection moves before pagination and survives commit, clear and rejected disposal', () => {
    let totalHeightCallbacks = 0;
    const source = input(
        rows,
        {
            rowGrouping: { columns: ['country'] },
            valueColumns: [{ colId: 'amount', aggFunc: 'sum' }],
            defaultExpandedDepth: 'all',
            groupTotals: true,
            grandTotal: true,
        },
        { version: 1, pagination: { enabled: true, page: 0, pageSize: 2 } },
    );
    const candidate = clientModule.prepareClientHierarchy({
        ...source,
        pinnedTotals: { group: 'top', grand: 'bottom', placement: 'move' },
        rowHeights: {
            estimate: 13.5,
            minHeight: 8,
            maxHeight: 100000,
            getHeight: (params) => {
                if (params.kind === 'synthetic' && params.node.kind === 'aggregate')
                    totalHeightCallbacks++;
                return 13.5;
            },
        },
    });
    assert.equal(candidate.counts.visibleNodes, 6);
    assert.equal(candidate.counts.sourceRows, 4);
    assert.equal(candidate.hierarchy.getPinnedTotals()!.top.length, 2);
    assert.equal(candidate.hierarchy.getPinnedTotals()!.bottom.length, 1);
    let hierarchy = candidate.commit();
    assert.equal(
        hierarchy.getPinnedTotalCellValue(hierarchy.getPinnedTotals()!.bottom[0], 'amount', true),
        100,
    );
    assert.equal(hierarchy.getCounts().visibleNodes, 6);
    assert.equal(hierarchy.getRowGeometry()!.dataCount, 2);
    assert.equal(totalHeightCallbacks, 0);
    const underlying = hierarchy.getBuildContext().index;
    assert.throws(
        () =>
            clientModule.prepareClientHierarchyPinnedTotals(
                hierarchy,
                { group: 'top', placement: 'copy' },
                { top: 99, bottom: 0 },
            ),
        /100/,
    );
    assert.equal(hierarchy.getCounts().visibleNodes, 6);
    const copy = clientModule.prepareClientHierarchyPinnedTotals(hierarchy, {
        group: 'top',
        placement: 'copy',
    });
    assert.equal(copy.hierarchy.getCounts().visibleNodes, 9);
    copy.dispose();
    assert.equal(underlying.getVisibleCount(), 9);
    assert.equal(hierarchy.getCounts().visibleNodes, 6);
    hierarchy = clientModule.prepareClientHierarchyPinnedTotals(hierarchy, false).commit();
    assert.equal(hierarchy.getCounts().visibleNodes, 9);
    assert.equal(hierarchy.getPinnedTotals(), undefined);
    assert.equal(underlying.getVisibleCount(), 9);
    hierarchy.destroy();
    source.identity.destroy();
});

test('WP5 moved totals remain excluded through direct client height patches', () => {
    const source = input(rows, {
        rowGrouping: { columns: ['country'] },
        valueColumns: [{ colId: 'amount', aggFunc: 'sum' }],
        defaultExpandedDepth: 'all',
        groupTotals: true,
        grandTotal: true,
    });
    const hierarchy = clientModule
        .prepareClientHierarchy({
            ...source,
            pinnedTotals: { group: 'top', grand: 'bottom', placement: 'move' },
            rowHeights: { estimate: 13.5, minHeight: 8, maxHeight: 100000 },
        })
        .commit();
    const node = hierarchy.getDisplayedRowNode(4)!;
    const handle = hierarchy.getBuildContext().view.getAt(4)!.handle;
    assert.ok(handle !== undefined);
    const pins = hierarchy.getPinnedTotals();
    const patch = hierarchy.prepareHeightPatch([{ handle, height: 47.5 }]);
    assert.equal(patch.geometry.dataCount, 6);
    assert.equal(patch.geometry.heightOf(4), 47.5);
    patch.commit();
    assert.equal(patch.getCommittedGeometry().dataCount, 6);
    assert.equal(patch.getCommittedGeometry().heightOf(4), 47.5);
    assert.deepEqual(hierarchy.getDisplayedRowNode(4)!.key, node.key);
    assert.equal(hierarchy.getPinnedTotals(), pins);
});

test('WP5 totals client filtering and collapse retain aggregate scope and pre-projection eligibility', () => {
    for (const aggregationScope of ['filtered', 'all'] as const) {
        const source = input(
            rows,
            {
                rowGrouping: { columns: ['country'] },
                valueColumns: [{ colId: 'amount', aggFunc: 'sum' }],
                defaultExpandedDepth: 'all',
                groupTotals: true,
                grandTotal: true,
                aggregationScope,
            },
            { version: 1, filters: { country: { type: 'text', operator: 'equals', value: 'US' } } },
        );
        const owner = new HierarchyStateModel(source.state);
        const state = owner.getSnapshot();
        assert.notEqual(state.mode, 'flat');
        if (state.mode === 'flat') throw new Error('Expected grouped state');
        let hierarchy = clientModule
            .prepareClientHierarchy({
                ...source,
                state,
                pinnedTotals: { group: 'top', grand: 'bottom', placement: 'move' },
            })
            .commit();
        assert.equal(hierarchy.getCounts().visibleNodes, 4);
        assert.equal(hierarchy.getCounts().eligibleRows, 3);
        assert.equal(hierarchy.getPinnedTotals()!.top.length, 1);
        assert.equal(
            hierarchy.getPinnedTotals()!.bottom[0].node.values.amount,
            aggregationScope === 'all' ? 100 : 90,
        );
        const node = hierarchy.getDisplayedRowNode(0)!;
        if (node.key.mode !== 'group' || node.key.kind !== 'branch')
            throw new Error('Expected group branch');
        const branch = { ...node.key, kind: 'branch' as const };
        const old = hierarchy;
        hierarchy = clientModule
            .prepareClientHierarchyExpansion(
                hierarchy,
                owner,
                hierarchy.getBranchHandle(branch)!,
                false,
            )!
            .commit();
        assert.equal(hierarchy.getCounts().visibleNodes, 1);
        assert.equal(hierarchy.getPinnedTotals()!.top.length, 0);
        assert.equal(hierarchy.getPinnedTotals()!.bottom.length, 1);
        old.destroy();
        hierarchy.destroy();
        source.identity.destroy();
    }
});

function display(hierarchy: ClientHierarchy<Row>): string[] {
    return Array.from({ length: hierarchy.getCounts().pageNodes }, (_, index) => {
        const node = hierarchy.getDisplayedRowNode(index)!;
        return node.kind === 'group'
            ? node.label
            : node.kind === 'leaf'
              ? node.rowId
              : node.kind === 'aggregate'
                ? node.totalKind
                : 'tree';
    });
}
function prepare(source: ClientHierarchyInput<Row>): ClientHierarchy<Row> {
    return clientModule.prepareClientHierarchy(source).commit();
}

describe('Prepared client grouping projection', () => {
    test('opaque column callbacks keep the full builder rather than infer dependencies', () => {
        const cases: readonly ColumnCallbacks[] = [
            { valueGetter: () => 1 },
            { valueParser: () => 1 },
            { valueValidator: () => null },
            { valueSetter: () => rows[0] },
            { valueEquals: () => false },
            { isEditable: () => true },
            { comparator: () => 0 },
            { filterPredicate: () => true },
            { quickFilterTextGetter: () => '' },
        ];
        for (const callbacks of cases) {
            const source = input(rows, undefined, undefined, 'key', callbacks);
            const accepted = prepare(source);
            const oldIndex = accepted.getBuildContext().index;
            const changes = prepareClientRowTransaction(source.rowModel, source.identity, {
                update: [
                    { rowId: source.identity.getRowId(0)!, data: { ...rows[0], note: 'payload' } },
                ],
            });
            const candidate = clientModule.prepareClientHierarchy(source, accepted, changes);
            assert.notEqual(candidate.hierarchy.getBuildContext().index, oldIndex);
            assert.equal(oldIndex.getVersion(), 0);
            candidate.dispose();
            changes.identity.destroy();
            source.identity.destroy();
            accepted.destroy();
        }
    });

    test('query, membership, identity, structural and custom aggregate changes retain full preparation', () => {
        for (const mode of [
            'sort',
            'quick',
            'group-key',
            'row-id',
            'structural',
            'identity-callback',
            'group-callback',
            'custom-aggregate',
        ]) {
            const options: HierarchyOptions<Row> | undefined =
                mode === 'group-callback'
                    ? {
                          rowGrouping: {
                              columns: ['country', 'team'],
                              keyGetter: ({ value }) => String(value),
                          },
                      }
                    : mode === 'custom-aggregate'
                      ? {
                            rowGrouping: { columns: ['country', 'team'] },
                            valueColumns: [{ colId: 'amount', aggFunc: 'custom' }],
                            aggregateFunctions: { custom: { compute: () => 1 } },
                        }
                      : undefined;
            const processing: LegacyGridStatePatch | undefined =
                mode === 'sort'
                    ? { version: 1, sort: [{ colId: 'amount', direction: 'asc' }] }
                    : mode === 'quick'
                      ? { version: 1, quickFilter: 'US' }
                      : undefined;
            const source = input(
                rows,
                options,
                processing,
                mode === 'identity-callback' ? 'getter' : 'key',
            );
            const accepted = prepare(source);
            const oldIndex = accepted.getBuildContext().index;
            const data =
                mode === 'group-key'
                    ? { ...rows[0], country: 'FR' }
                    : mode === 'row-id'
                      ? { ...rows[0], id: 'changed' }
                      : { ...rows[0], note: 'payload' };
            const changes = prepareClientRowTransaction(
                source.rowModel,
                source.identity,
                mode === 'structural'
                    ? {
                          add: [{ id: 'new', country: 'FR', team: 'New', amount: 1 }],
                      }
                    : { update: [{ rowId: source.identity.getRowId(0)!, data }] },
            );
            const candidate = clientModule.prepareClientHierarchy(source, accepted, changes);
            assert.notEqual(candidate.hierarchy.getBuildContext().index, oldIndex, mode);
            assert.equal(oldIndex.getVersion(), 0, mode);
            candidate.dispose();
            changes.identity.destroy();
            source.identity.destroy();
            accepted.destroy();
        }
    });

    for (const aggFunc of ['sum', 'count', 'avg', 'min', 'max'])
        test(`row-key payload/aggregate updates share ranks and equal the full builder (${aggFunc})`, () => {
            const source = input(
                rows,
                {
                    rowGrouping: { columns: ['country', 'team'] },
                    valueColumns: [{ colId: 'amount', aggFunc }],
                    groupTotals: true,
                    grandTotal: true,
                    defaultExpandedDepth: 'all',
                },
                undefined,
                'key',
            );
            let accepted = prepare(source);
            const snapshot = (view: ClientHierarchy<Row>): unknown => ({
                counts: view.getCounts(),
                state: view.getState(),
                pagination: view.getPagination(),
                nodes: Array.from({ length: view.getCounts().pageNodes }, (_, index) =>
                    view.getDisplayedRowNode(index),
                ),
            });
            for (const sourceIndex of [0, 1]) {
                const context = accepted.getBuildContext();
                const oldIndex = context.index;
                const oldRankVersion = oldIndex.getRankVersion();
                const before = snapshot(accepted);
                const previousData = context.input.rowModel.getSourceRow(sourceIndex)!;
                const data =
                    sourceIndex === 0
                        ? { ...previousData, note: 'updated payload' }
                        : { ...previousData, amount: 41 };
                const changes = prepareClientRowTransaction(
                    context.input.rowModel,
                    context.input.identity,
                    {
                        update: [{ rowId: context.input.identity.getRowId(sourceIndex)!, data }],
                    },
                );
                // An equivalent new runtime forces the original full builder, not this fast path.
                const full = clientModule.prepareClientHierarchy(
                    {
                        ...context.input,
                        runtime: Object.freeze({ ...context.input.runtime }),
                    },
                    accepted,
                    changes,
                );
                const patch = clientModule.prepareClientHierarchy(context.input, accepted, changes);
                assert.notEqual(full.hierarchy.getBuildContext().index, oldIndex);
                assert.equal(patch.hierarchy.getBuildContext().index, oldIndex);
                assert.deepEqual(snapshot(patch.hierarchy), snapshot(full.hierarchy));
                assert.deepEqual(snapshot(accepted), before);
                assert.equal(patch.aggregates.work.valueReads, 1);
                // This counter includes the leaf record and root as well as grouping levels.
                assert.equal(
                    patch.aggregates.work.groupsComputed,
                    context.state.columns.length + 2,
                );
                full.dispose();
                const oldIdentity = accepted.getIdentity();
                accepted = patch.commit();
                oldIdentity.destroy();
                assert.equal(oldIndex.getRankVersion(), oldRankVersion);
                assert.equal(accepted.getSourceRow(sourceIndex), data);
                assert.equal(
                    accepted
                        .getBuildContext()
                        .leaves.get(accepted.getBuildContext().sourceLeaves[sourceIndex])?.data,
                    data,
                );
            }
            accepted.getIdentity().destroy();
            accepted.destroy();
        });

    test('payload batches reject overflow atomically and abandoned candidates do not damage shared owners', () => {
        const source = input(rows, undefined, undefined, 'key');
        const accepted = prepare(source);
        const context = accepted.getBuildContext();
        const snapshot = (): unknown => ({
            nodes: Array.from({ length: accepted.getCounts().pageNodes }, (_, index) =>
                accepted.getDisplayedRowNode(index),
            ),
            aggregates: accepted.getAggregates(),
            counts: accepted.getCounts(),
            version: context.index.getVersion(),
        });
        const before = snapshot();
        const overflow = prepareClientRowTransaction(source.rowModel, source.identity, {
            update: [0, 2].map((index) => ({
                rowId: source.identity.getRowId(index)!,
                data: { ...rows[index], amount: Number.MAX_VALUE },
            })),
        });
        assert.throws(
            () => clientModule.prepareClientHierarchy(source, accepted, overflow),
            /overflow/i,
        );
        assert.deepEqual(snapshot(), before);
        overflow.identity.destroy();

        const changes = prepareClientRowTransaction(source.rowModel, source.identity, {
            update: [0, 1].map((index) => ({
                rowId: source.identity.getRowId(index)!,
                data: { ...rows[index], amount: 7, note: 'batch' },
            })),
        });
        const abandoned = clientModule.prepareClientHierarchy(source, accepted, changes);
        assert.equal(abandoned.hierarchy.getBuildContext().index, context.index);
        abandoned.dispose();
        assert.deepEqual(snapshot(), before);
        const candidate = clientModule.prepareClientHierarchy(source, accepted, changes);
        const competing = clientModule.prepareClientHierarchy(source, accepted, changes);
        const current = candidate.commit();
        assert.throws(() => competing.commit(), /stale|superseded/i);
        competing.dispose();
        accepted.destroy();
        source.identity.destroy();
        assert.equal(current.getBuildContext().index, context.index);
        assert.equal(current.getAggregates().getValues(0)?.amount, 74);
        assert.equal(current.getSourceRow(0), changes.updated[0].data);
        assert.equal(current.getSourceRow(1), changes.updated[1].data);
        assert.equal(current.getSourceRow(2), rows[2]);
        changes.identity.destroy();
        current.destroy();
    });

    test('structural rank lookup and ancestor fallback use the shared index without reading source rows', () => {
        const source = input(rows, {
            rowGrouping: { columns: ['country', 'team'] },
            valueColumns: [{ colId: 'amount', aggFunc: 'sum' }],
            groupTotals: true,
            grandTotal: true,
            defaultExpandedDepth: 'all',
        });
        const state = new HierarchyStateModel(source.state);
        const authored = state.getSnapshot();
        if (authored.mode === 'flat') assert.fail('Expected grouping');
        const accepted = prepare({ ...source, state: authored });
        const nodes = Array.from(
            { length: accepted.getCounts().pageNodes },
            (_, index) => accepted.getDisplayedRowNode(index)!,
        );
        source.rowModel.getSourceRow = (): never => {
            throw new Error('Structural lookup source read');
        };
        for (const node of nodes)
            assert.equal(accepted.getNodeDisplayIndex(node.key), node.displayIndex);
        const root = nodes[0];
        if (root.key.kind !== 'branch') assert.fail('Expected branch');
        const leaf = nodes.find((node) => node.kind === 'leaf')!;
        const changed = clientModule
            .prepareClientHierarchyExpansion(
                accepted,
                state,
                accepted.getBranchHandle({ ...root.key, kind: 'branch' })!,
                false,
            )!
            .commit();
        assert.equal(changed.getNodeDisplayIndex(leaf.key), undefined);
        assert.equal(changed.getNearestVisibleAncestorIndex(leaf.key), 0);
        assert.equal(
            changed.getNearestVisibleAncestorIndex({
                ...root.key,
                kind: 'branch',
                path: [root.key.path[0], encodeHierarchyKey('missing')],
            }),
            0,
        );
        const paged = clientModule
            .prepareClientHierarchy(
                {
                    ...changed.getBuildContext().input,
                    processing: {
                        ...source.processing,
                        pagination: { enabled: true, page: 1, pageSize: 2 },
                    },
                },
                changed,
            )
            .commit();
        assert.equal(paged.getNearestVisibleAncestorIndex(leaf.key), undefined);
        assert.equal(paged.getNodeDisplayIndex(root.key), undefined);
        accepted.destroy();
        changed.destroy();
        paged.destroy();
        state.destroy();
    });

    test('empty/no-match counts stay based on eligible source rows rather than an enabled grand total', () => {
        const options: HierarchyOptions<Row> = {
            rowGrouping: { columns: ['country'] },
            valueColumns: [{ colId: 'amount', aggFunc: 'sum' }],
            grandTotal: true,
            groupTotals: true,
            defaultExpandedDepth: 'all',
        };
        const noMatch = prepare(
            input(rows, options, {
                version: 1,
                filters: { amount: { type: 'number', operator: 'greaterThan', value: 999 } },
            }),
        );
        assert.equal(noMatch.getCounts().eligibleRows, 0);
        assert.equal(noMatch.getCounts().sourceRows, 4);
        assert.equal(noMatch.getCounts().visibleNodes, 1);
        assert.deepEqual(display(noMatch), ['grandTotal']);
        assert.equal(noMatch.getAggregates().getValues(0)?.amount, 0);
        const empty = prepare(input([], options));
        assert.equal(empty.getCounts().sourceRows, 0);
        assert.equal(empty.getCounts().eligibleRows, 0);
        assert.deepEqual(display(empty), ['grandTotal']);
        assert.equal(empty.getAggregates().getValues(0)?.amount, 0);
        noMatch.destroy();
        empty.destroy();
    });

    test('restore validates full source membership before filtering and prunes only absent keys', () => {
        const initial = input(
            rows,
            { rowGrouping: { columns: ['country'] } },
            {
                version: 1,
                filters: { amount: { type: 'number', operator: 'greaterThan', value: 25 } },
            },
        );
        const key = (label: string): Readonly<HierarchyBranchKey> => ({
            mode: 'group',
            columns: ['country'],
            path: [encodeHierarchyKey(label)],
            kind: 'branch',
        });
        const restored = prepare({
            ...initial,
            state: {
                ...initial.state,
                expansion: {
                    defaultExpandedDepth: 0,
                    overrides: [
                        { key: key('DE'), expanded: true },
                        { key: key('missing'), expanded: true },
                    ],
                },
            },
        });
        assert.equal(restored.getState().expansion.overrides.length, 1);
        assert.deepEqual(restored.getState().expansion.overrides[0].key, key('DE'));
        assert.deepEqual(display(restored), ['US']);
        restored.destroy();
    });

    test('a late custom aggregate failure leaves accepted source, ranks and aggregate snapshots intact', () => {
        let failing = false;
        let reenter: (() => void) | undefined;
        const initial = input(rows, {
            rowGrouping: { columns: ['country'] },
            defaultExpandedDepth: 'all',
            valueColumns: [{ colId: 'amount', aggFunc: 'custom' }],
            aggregateFunctions: {
                custom: {
                    compute: ({ values }): number => {
                        reenter?.();
                        if (failing) throw new Error('late aggregate failure');
                        return Array.from(values).reduce<number>(
                            (sum, value) => sum + Number(value),
                            0,
                        );
                    },
                },
            },
        });
        const accepted = prepare(initial);
        const counts = accepted.getCounts();
        const aggregates = accepted.getAggregates();
        const index = accepted.getIndex();
        const transaction = prepareClientRowTransaction(initial.rowModel, initial.identity, {
            update: [{ rowId: 'a', data: { ...rows[0], amount: 50 } }],
        });
        failing = true;
        assert.throws(
            () => clientModule.prepareClientHierarchy(initial, accepted, transaction),
            /amount.*custom.*late aggregate failure/,
        );
        failing = false;
        reenter = (): void => {
            accepted.destroy();
        };
        assert.throws(
            () => clientModule.prepareClientHierarchy(initial, accepted, transaction),
            /during preparation/,
        );
        reenter = undefined;
        assert.equal(initial.rowModel.getSourceRow(0), rows[0]);
        assert.equal(accepted.getCounts(), counts);
        assert.equal(accepted.getIndex(), index);
        assert.equal(accepted.getAggregates(), aggregates);
        assert.equal(aggregates.getValues(0)?.amount, 100);
        assert.deepEqual(display(accepted), ['US', 'a', 'c', 'd', 'DE', 'b']);
        const retry = clientModule.prepareClientHierarchy(initial, accepted, transaction).commit();
        assert.equal(retry.getAggregates().getValues(0)?.amount, 120);
        accepted.destroy();
        retry.destroy();
    });

    test('known-client expand/collapse-all changes policy and shared indexed weights without processing data', () => {
        const initial = input(rows, {
            rowGrouping: { columns: ['country', 'team'] },
            defaultExpandedDepth: 0,
            groupTotals: true,
            grandTotal: true,
        });
        const state = new HierarchyStateModel(initial.state);
        const snapshot = state.getSnapshot();
        if (snapshot.mode !== 'group') assert.fail('Expected grouping state');
        const closed = prepare({ ...initial, state: snapshot });
        const index = closed.getIndex();
        initial.valueService.getValue = (): never => {
            throw new Error('Unexpected processing');
        };
        const candidate = clientModule.prepareClientHierarchyKnownExpansion(closed, state, true)!;
        assert.equal(candidate.counts.visibleNodes, 15);
        assert.deepEqual(display(closed), ['US', 'DE', 'grandTotal']);
        assert.equal(candidate.hierarchy.getDisplayedRowNode(0)?.kind, 'group');
        const opened = candidate.commit();
        assert.equal(opened.getIndex(), index);
        assert.equal(opened.getCounts().visibleNodes, 15);
        assert.equal(clientModule.prepareClientHierarchyKnownExpansion(opened, state, true), null);
        const close = clientModule.prepareClientHierarchyKnownExpansion(opened, state, false)!;
        assert.deepEqual(display(close.hierarchy), ['US', 'DE', 'grandTotal']);
        const collapsed = close.commit();
        assert.equal(collapsed.getCounts().visibleNodes, 3);
        assert.equal(collapsed.getState(), state.getSnapshot());
        closed.destroy();
        opened.destroy();
        collapsed.destroy();
        state.destroy();
    });

    test('a filtered but known group accepts expansion intent without changing visible ranks or aggregates', () => {
        const initial = input(
            rows,
            { rowGrouping: { columns: ['country'] }, defaultExpandedDepth: 0 },
            {
                version: 1,
                filters: { amount: { type: 'number', operator: 'greaterThan', value: 25 } },
            },
        );
        const state = new HierarchyStateModel(initial.state);
        const snapshot = state.getSnapshot();
        if (snapshot.mode !== 'group') assert.fail('Expected grouping state');
        const accepted = prepare({ ...initial, state: snapshot });
        const group = [...accepted.getBuildContext().groups.values()].find(
            (group) => group.label === 'DE',
        )!;
        const index = accepted.getIndex();
        const aggregate = accepted.getAggregates();
        const candidate = clientModule.prepareClientHierarchyExpansion(
            accepted,
            state,
            group.handle,
            true,
        )!;
        assert.equal(candidate.index, index);
        assert.equal(candidate.counts.visibleNodes, 1);
        const changed = candidate.commit();
        assert.equal(changed.getIndex().getVersion(), 0);
        assert.equal(changed.getAggregates(), aggregate);
        const restored = clientModule
            .prepareClientHierarchy(
                {
                    ...changed.getBuildContext().input,
                    processing: { ...initial.processing, filters: {} },
                },
                changed,
            )
            .commit();
        assert.deepEqual(display(restored), ['US', 'DE', 'b']);
        accepted.destroy();
        changed.destroy();
        restored.destroy();
        state.destroy();
    });

    test('prepared collapse composes authored state and indexed ranks without callbacks and clamps the page', () => {
        const initial = input(
            rows,
            {
                rowGrouping: { columns: ['country'] },
                valueColumns: [{ colId: 'amount', aggFunc: 'sum' }],
                defaultExpandedDepth: 'all',
                groupTotals: true,
                grandTotal: true,
            },
            { version: 1, pagination: { enabled: true, page: 2, pageSize: 3 } },
        );
        const state = new HierarchyStateModel(initial.state);
        const snapshot = state.getSnapshot();
        if (snapshot.mode !== 'group') assert.fail('Expected grouping state');
        const source = { ...initial, state: snapshot };
        const accepted = prepare(source);
        const group = [...accepted.getBuildContext().groups.values()].find(
            (group) => group.label === 'US',
        )!;
        const index = accepted.getBuildContext().index;
        const version = index.getVersion();
        const aggregate = accepted.getAggregates();
        const authored = state.getSnapshot();
        source.valueService.getValue = (): never => {
            throw new Error('Unexpected processing callback');
        };
        source.rowModel.getSourceRow = (): never => {
            throw new Error('Unexpected source read');
        };
        const candidate = clientModule.prepareClientHierarchyExpansion(
            accepted,
            state,
            group.handle,
            false,
        )!;
        assert.equal(index.getVersion(), version);
        assert.equal(state.getSnapshot(), authored);
        assert.equal(candidate.aggregates, aggregate);
        assert.equal(candidate.counts.visibleNodes, 5);
        assert.equal(candidate.pagination.page, 1);
        assert.deepEqual(display(candidate.hierarchy), ['groupTotal', 'grandTotal']);
        const committed = candidate.commit();
        assert.equal(committed.getIndex(), index);
        assert.equal(index.getVersion(), version + 1);
        assert.equal(committed.getState(), state.getSnapshot());
        assert.equal(committed.getAggregates(), aggregate);
        assert.deepEqual(display(committed), ['groupTotal', 'grandTotal']);
        assert.equal(
            clientModule.prepareClientHierarchyExpansion(committed, state, group.handle, false),
            null,
        );
        const open = clientModule.prepareClientHierarchyExpansion(
            committed,
            state,
            group.handle,
            true,
        )!;
        assert.equal(open.hierarchy.getIndex().getRank(group.handle), 0);
        const opened = open.commit();
        assert.equal(
            opened.getPagination().page,
            1,
            'reopening must not resurrect a previously clamped page',
        );
        const paged = clientModule
            .prepareClientHierarchy(
                {
                    ...opened.getBuildContext().input,
                    processing: {
                        ...source.processing,
                        pagination: { enabled: false, page: 0, pageSize: 3 },
                    },
                },
                opened,
            )
            .commit();
        const branch = paged.getDisplayedRowNode(0)!;
        assert.equal(branch.kind, 'group');
        if (branch.kind === 'group') assert.equal(branch.expanded, true);
        assert.deepEqual(display(paged), [
            'US',
            'a',
            'c',
            'd',
            'groupTotal',
            'DE',
            'b',
            'groupTotal',
            'grandTotal',
        ]);
        accepted.destroy();
        committed.destroy();
        opened.destroy();
        paged.destroy();
        state.destroy();
    });

    test('discarded and stale authored expansion candidates cannot change the accepted index or policy', () => {
        const initial = input(rows, {
            rowGrouping: { columns: ['country'] },
            defaultExpandedDepth: 'all',
        });
        const state = new HierarchyStateModel(initial.state);
        const snapshot = state.getSnapshot();
        if (snapshot.mode !== 'group') assert.fail('Expected grouping state');
        const accepted = prepare({ ...initial, state: snapshot });
        const group = [...accepted.getBuildContext().groups.values()].find(
            (group) => group.label === 'US',
        )!;
        const originalIndex = accepted.getBuildContext().index;
        const abandoned = clientModule.prepareClientHierarchyExpansion(
            accepted,
            state,
            group.handle,
            false,
        )!;
        const pending = abandoned.hierarchy.getDisplayedRowNode(0)!;
        assert.equal(pending.kind, 'group');
        if (pending.kind === 'group') assert.equal(pending.expanded, false);
        abandoned.dispose();
        assert.equal(originalIndex.isExpanded(group.handle), true);
        assert.equal(state.getVersion(), 0);
        const stale = clientModule.prepareClientHierarchyExpansion(
            accepted,
            state,
            group.handle,
            false,
        )!;
        const otherKey = accepted.getNodeKey(
            [...accepted.getBuildContext().groups.values()].find((group) => group.label === 'DE')!
                .handle,
        )!;
        if (otherKey.kind !== 'branch') assert.fail('Expected branch');
        state.commitPrepared(state.prepareExpansion({ ...otherKey, kind: 'branch' }, false)!);
        assert.throws(() => stale.commit(), /stale/i);
        assert.equal(originalIndex.getVersion(), 0);
        assert.equal(originalIndex.isExpanded(group.handle), true);
        stale.dispose();
        accepted.destroy();
        state.destroy();
    });

    test('incremental grouping matches fresh rebuilds across moves, inserts, removal, empty source and both scopes', () => {
        const actions: readonly RowDataTransaction<Row>[] = [
            { update: [{ rowId: 'a', data: { ...rows[0], country: 'FR', amount: 35 } }] },
            { add: [{ id: 'e', country: 'US', team: 'Red', amount: 5 }], addIndex: 1 },
            {
                update: [
                    { rowId: 'b', data: { ...rows[1], country: 'US', team: 'Blue', amount: 12 } },
                ],
            },
            { remove: ['c'] },
            { remove: ['a', 'b', 'd', 'e'] },
            {
                add: [
                    { id: 'f', country: 'DE', team: 'Blue', amount: 10 },
                    { id: 'g', country: 'US', team: 'Red', amount: 20 },
                ],
            },
            {
                update: [
                    { rowId: 'f', data: { id: 'f', country: 'DE', team: 'Blue', amount: -5 } },
                ],
            },
            { remove: ['g'] },
            { add: [{ id: 'h', country: 'DE', team: 'Blue', amount: 55 }] },
            {
                update: [
                    { rowId: 'h', data: { id: 'h', country: 'CA', team: 'Green', amount: 7 } },
                ],
            },
        ];
        for (const scope of ['filtered', 'all'] as const)
            for (const name of ['sum', 'count', 'min', 'max', 'avg', 'custom']) {
                const finite = (value: unknown): number =>
                    typeof value === 'number' && Number.isFinite(value) ? value : 0;
                const options: HierarchyOptions<Row> = {
                    rowGrouping: { columns: ['country', 'team'] },
                    defaultExpandedDepth: 'all',
                    groupTotals: true,
                    grandTotal: true,
                    aggregationScope: scope,
                    valueColumns: [{ colId: 'amount', aggFunc: name }],
                    aggregateFunctions: {
                        custom: {
                            compute: ({ values }): number =>
                                Array.from(values).reduce<number>(
                                    (sum, value) => sum + finite(value),
                                    0,
                                ),
                            accumulator: {
                                create: (): Record<string, number> => ({ total: 0 }),
                                add: (state, value): Record<string, number> => ({
                                    total: Number(state.total) + finite(value),
                                }),
                                remove: (state, value): Record<string, number> => ({
                                    total: Number(state.total) - finite(value),
                                }),
                                finish: (state): number => Number(state.total),
                            },
                        },
                    },
                };
                const processing: LegacyGridStatePatch = {
                    version: 1,
                    sort: [
                        { colId: 'country', direction: 'desc' },
                        { colId: 'amount', direction: 'asc' },
                    ],
                    filters: { amount: { type: 'number', operator: 'greaterThan', value: 15 } },
                };
                let hierarchy = prepare(input(rows, options, processing));
                for (const [index, action] of actions.entries()) {
                    const current = hierarchy.getBuildContext().input;
                    const transaction = prepareClientRowTransaction(
                        current.rowModel,
                        current.identity,
                        action,
                    );
                    const previous = hierarchy;
                    hierarchy = clientModule
                        .prepareClientHierarchy(current, previous, transaction)
                        .commit();
                    const data = Array.from(
                        { length: transaction.rowModel.getSourceRowCount() },
                        (_, sourceIndex) => transaction.rowModel.getSourceRow(sourceIndex)!,
                    );
                    const oracle = prepare(input(data, options, processing));
                    const label = `${scope}/${name}/${index}`;
                    assert.deepEqual(display(hierarchy), display(oracle), label);
                    assert.deepEqual(hierarchy.getCounts(), oracle.getCounts(), label);
                    assert.deepEqual(
                        hierarchy.getAggregates().getValues(0),
                        oracle.getAggregates().getValues(0),
                        label,
                    );
                    const expected = new Map(
                        [...oracle.getBuildContext().groups.values()].map((group) => [
                            JSON.stringify(oracle.getNodeKey(group.handle)),
                            oracle.getAggregates().getValues(group.handle),
                        ]),
                    );
                    for (const group of hierarchy.getBuildContext().groups.values())
                        assert.deepEqual(
                            hierarchy.getAggregates().getValues(group.handle),
                            expected.get(JSON.stringify(hierarchy.getNodeKey(group.handle))),
                            label,
                        );
                    previous.destroy();
                    oracle.destroy();
                }
                hierarchy.destroy();
            }
    });

    test('a source revision invalidated before a row transaction refreshes every external aggregate dependency', () => {
        let factor = 1;
        const source = input(rows, {
            rowGrouping: { columns: ['country'] },
            valueColumns: [{ colId: 'amount', aggFunc: 'sum' }],
            defaultExpandedDepth: 'all',
            grandTotal: true,
        });
        const get = source.valueService.getValue.bind(source.valueService);
        source.valueService.getValue = (column, data, index): unknown => {
            const value = get(column, data, index);
            return column.colId === 'amount' && typeof value === 'number' ? value * factor : value;
        };
        const accepted = prepare(source);
        assert.equal(accepted.getAggregates().getValues(0)?.amount, 100);
        factor = 2;
        source.rowModel.invalidate();
        const transaction = prepareClientRowTransaction(source.rowModel, source.identity, {
            update: [{ rowId: 'a', data: { ...rows[0], amount: 31 } }],
        });
        const candidate = clientModule.prepareClientHierarchy(source, accepted, transaction);
        assert.equal(candidate.aggregates.getValues(0)?.amount, 202);
        assert.equal(candidate.aggregates.work.valueReads, 4);
        assert.equal(accepted.getAggregates().getValues(0)?.amount, 100);
    });

    test('source edits, group moves and removal preserve untouched custom aggregates and resolve only changed values', () => {
        const calls: string[] = [];
        const source = input(rows, {
            rowGrouping: { columns: ['country', 'team'] },
            defaultExpandedDepth: 'all',
            grandTotal: true,
            valueColumns: [{ colId: 'amount', aggFunc: 'custom' }],
            aggregateFunctions: {
                custom: {
                    compute: ({ node, values }): number => {
                        calls.push(node?.path.join('/') ?? 'root');
                        return Array.from(values).reduce<number>(
                            (sum, value) => sum + Number(value),
                            0,
                        );
                    },
                },
            },
        });
        const accepted = prepare(source);
        const de = [...accepted.getBuildContext().groups.values()].find(
            (group) => group.label === 'DE',
        )!.handle;
        const oldDe = accepted.getAggregates().getValues(de);
        calls.length = 0;
        const first = prepareClientRowTransaction(source.rowModel, source.identity, {
            update: [{ rowId: 'a', data: { ...rows[0], amount: 31 } }],
        });
        const edited = clientModule.prepareClientHierarchy(source, accepted, first).commit();
        assert.equal(edited.getAggregates().getValues(de), oldDe);
        assert.equal(edited.getAggregates().work.valueReads, 1);
        assert.equal(calls.length, 3);
        assert.equal(
            calls.some((path) => path.includes('DE')),
            false,
        );
        calls.length = 0;
        const current = edited.getBuildContext().input;
        const move = prepareClientRowTransaction(current.rowModel, current.identity, {
            update: [{ rowId: 'a', data: { ...rows[0], country: 'FR', amount: 35 } }],
        });
        const moved = clientModule.prepareClientHierarchy(current, edited, move).commit();
        assert.equal(moved.getAggregates().getValues(de), oldDe);
        assert.equal(moved.getAggregates().work.valueReads, 1);
        assert.equal(
            calls.some((path) => path.includes('DE')),
            false,
        );
        assert.equal(moved.getAggregates().getValues(0)?.amount, 105);
        calls.length = 0;
        const movedSource = moved.getBuildContext().input;
        const removal = prepareClientRowTransaction(movedSource.rowModel, movedSource.identity, {
            remove: ['b'],
        });
        const removed = clientModule.prepareClientHierarchy(movedSource, moved, removal).commit();
        assert.equal(removed.getAggregates().work.valueReads, 0);
        assert.equal(removed.getAggregates().getValues(0)?.amount, 95);
        assert.equal(removed.getAggregates().getValues(de), undefined);
        assert.deepEqual(calls, ['root']);
    });

    test('aggregate key readers survive owner cleanup without retaining the complete old group dictionary', () => {
        const hierarchy = prepare(input());
        const context = hierarchy.getBuildContext();
        const us = [...context.groups.values()].find((group) => group.label === 'US')!;
        const reader = context.aggregateTopology.get(us.handle)!.getKey;
        const key = reader();
        hierarchy.destroy();
        (context.groups as Map<number, unknown>).clear();
        assert.deepEqual(reader(), key);
    });

    test('cached grouping paths reuse unchanged rows but explicit refresh reevaluates external dependencies', () => {
        let calls = 0;
        let suffix = '';
        const source = input(rows, {
            rowGrouping: {
                columns: ['country', 'team'],
                keyGetter: ({ value }): string => {
                    calls++;
                    return `${String(value)}${suffix}`;
                },
            },
            valueColumns: [{ colId: 'amount', aggFunc: 'sum' }],
            defaultExpandedDepth: 'all',
        });
        const accepted = prepare(source);
        assert.equal(calls, 8);
        const filtered = clientModule
            .prepareClientHierarchy(
                {
                    ...source,
                    processing: {
                        ...source.processing,
                        filters: { amount: { type: 'number', operator: 'greaterThan', value: 25 } },
                    },
                },
                accepted,
            )
            .commit();
        assert.equal(calls, 8);
        assert.deepEqual(display(filtered), ['US', 'Red', 'a', 'Blue', 'd']);
        const changed: Row = { ...rows[0], amount: 99 };
        const transaction = prepareClientRowTransaction(source.rowModel, source.identity, {
            update: [{ rowId: 'a', data: changed }],
        });
        const edited = clientModule
            .prepareClientHierarchy(
                { ...source, processing: filtered.getBuildContext().input.processing },
                filtered,
                transaction,
            )
            .commit();
        assert.equal(calls, 10);
        assert.deepEqual(display(edited), ['US', 'Red', 'a', 'Blue', 'd']);
        suffix = '-new';
        const current = edited.getBuildContext().input;
        current.rowModel.invalidate();
        const refreshed = clientModule.prepareClientHierarchy(current, edited).commit();
        assert.equal(calls, 18);
        assert.deepEqual(display(refreshed), ['US-new', 'Red-new', 'a', 'Blue-new', 'd']);
    });

    test('a supplied source transaction candidate is projected without publishing source rows early', () => {
        const source = input();
        const accepted = prepare(source);
        const updated: Row = { ...rows[0], country: 'FR', amount: 99 };
        const transaction = prepareClientRowTransaction(source.rowModel, source.identity, {
            update: [{ rowId: 'a', data: updated }],
        });
        const candidate = clientModule.prepareClientHierarchy(source, accepted, transaction);
        assert.deepEqual(display(accepted), [
            'US',
            'Red',
            'a',
            'c',
            'Blue',
            'd',
            'DE',
            'Blue',
            'b',
        ]);
        assert.equal(source.rowModel.getSourceRow(0), rows[0]);
        const next = candidate.commit();
        assert.deepEqual(display(next), [
            'FR',
            'Red',
            'a',
            'DE',
            'Blue',
            'b',
            'US',
            'Red',
            'c',
            'Blue',
            'd',
        ]);
        const leaf = next.getDisplayedRowNode(2)!;
        if (leaf.kind !== 'leaf') assert.fail('Expected real updated data');
        assert.equal(leaf.data, updated);
        assert.equal(source.rowModel.getSourceRow(0), rows[0]);
    });

    test('disposing or destroying an unpublished page candidate cannot destroy the accepted shared index', () => {
        const source = input();
        const accepted = prepare(source);
        const candidate = clientModule.prepareClientHierarchy(
            {
                ...source,
                processing: {
                    ...source.processing,
                    pagination: { enabled: true, page: 1, pageSize: 2 },
                },
            },
            accepted,
        );
        candidate.hierarchy.destroy();
        assert.throws(() => candidate.commit(), /destroy/i);
        assert.deepEqual(display(accepted), [
            'US',
            'Red',
            'a',
            'c',
            'Blue',
            'd',
            'DE',
            'Blue',
            'b',
        ]);
        const discarded = clientModule.prepareClientHierarchy(source, accepted);
        discarded.dispose();
        assert.deepEqual(display(accepted), [
            'US',
            'Red',
            'a',
            'c',
            'Blue',
            'd',
            'DE',
            'Blue',
            'b',
        ]);
    });

    test('two-level groups preserve source encounter order and original row references', () => {
        const source = input();
        const candidate = clientModule.prepareClientHierarchy(source);
        assert.equal(source.rowModel.getMappingVersion(), 0);
        const hierarchy = candidate.commit();
        assert.deepEqual(display(hierarchy), [
            'US',
            'Red',
            'a',
            'c',
            'Blue',
            'd',
            'DE',
            'Blue',
            'b',
        ]);
        const leaf = hierarchy.getDisplayedRowNode(2)!;
        assert.equal(leaf.kind, 'leaf');
        if (leaf.kind !== 'leaf') assert.fail('Expected source row');
        assert.equal(leaf.data, rows[0]);
        assert.equal(leaf.sourceIndex, 0);
        assert.equal(hierarchy.getCounts().sourceRows, 4);
        assert.equal(hierarchy.getCounts().eligibleRows, 4);
        assert.equal(hierarchy.getCounts().visibleNodes, 9);
        assert.equal(hierarchy.getDisplayedRowNode(9), undefined);
        assert.equal(hierarchy.getSourceIndex(0), undefined);
        assert.equal(hierarchy.getSourceIndex(2), 0);
        assert.equal(hierarchy.getSourceDisplayIndex(0), 2);
        assert.equal(hierarchy.getSourceDisplayIndex(1), 8);
        assert.throws(() => candidate.commit(), /stale|consum/i);
    });

    test('leaf sort stays within siblings; explicit grouped-column sort orders key siblings', () => {
        const source = input(rows, undefined, {
            version: 1,
            sort: [{ colId: 'amount', direction: 'asc' }],
        });
        const hierarchy = prepare(source);
        assert.deepEqual(display(hierarchy), [
            'US',
            'Red',
            'c',
            'a',
            'Blue',
            'd',
            'DE',
            'Blue',
            'b',
        ]);
        const grouped = prepare({
            ...source,
            processing: {
                ...source.processing,
                sort: [
                    { colId: 'country', direction: 'asc' },
                    { colId: 'team', direction: 'asc' },
                    { colId: 'amount', direction: 'desc' },
                ],
            },
        });
        assert.deepEqual(display(grouped), ['DE', 'Blue', 'b', 'US', 'Blue', 'd', 'Red', 'a', 'c']);
    });

    test('typed and blank keys preserve structural identities without delimiter or label collisions', () => {
        const data: Row[] = [1, '1', null, undefined].map((country, index) => ({
            id: String(index),
            country,
            team: 'one',
            amount: index,
        }));
        const hierarchy = prepare(
            input(data, { rowGrouping: { columns: ['country'] }, defaultExpandedDepth: 'all' }),
        );
        assert.equal(hierarchy.getCounts().visibleNodes, 7);
        const number = hierarchy.getDisplayedRowNode(0)!;
        const text = hierarchy.getDisplayedRowNode(2)!;
        assert.notDeepEqual(number.key, text.key);
        assert.notDeepEqual(
            hierarchy.getDisplayedRowNode(5)!.key,
            hierarchy.getDisplayedRowNode(6)!.key,
        );
        assert.equal(number.key.path[0], '["number",1]');
        assert.equal(text.key.path[0], '["string","1"]');
    });

    test('filters hide unmatched groups while all scope retains unfiltered aggregates in visible groups/totals', () => {
        const options: HierarchyOptions<Row> = {
            rowGrouping: { columns: ['country'] },
            valueColumns: [{ colId: 'amount', aggFunc: 'sum' }],
            defaultExpandedDepth: 'all',
            grandTotal: true,
            groupTotals: true,
        };
        const source = input(rows, options, {
            version: 1,
            filters: { amount: { type: 'number', operator: 'greaterThan', value: 25 } },
        });
        const filtered = prepare(source);
        assert.deepEqual(display(filtered), ['US', 'a', 'd', 'groupTotal', 'grandTotal']);
        const total = filtered.getDisplayedRowNode(3)!;
        assert.equal(total.kind, 'aggregate');
        if (total.kind !== 'aggregate') assert.fail('Expected total');
        assert.equal(total.values.amount, 70);
        const all = prepare({ ...source, state: { ...source.state, aggregationScope: 'all' } });
        assert.deepEqual(display(all), display(filtered));
        const allTotal = all.getDisplayedRowNode(3)!;
        assert.equal(allTotal.kind, 'aggregate');
        if (allTotal.kind !== 'aggregate') assert.fail('Expected total');
        assert.equal(allTotal.values.amount, 90);
        const grand = all.getDisplayedRowNode(4)!;
        assert.equal(grand.kind, 'aggregate');
        if (grand.kind !== 'aggregate') assert.fail('Expected grand total');
        assert.equal(grand.values.amount, 100);
        assert.equal(all.getCounts().eligibleRows, 2);
    });

    test('page-only preparation reuses accepted index and aggregates without calling data/getter/key callbacks', () => {
        let calls = 0;
        const source = input(rows, {
            rowGrouping: {
                columns: ['country'],
                keyGetter: ({ value }): string => {
                    calls++;
                    return String(value);
                },
            },
            valueColumns: [{ colId: 'amount', aggFunc: 'sum' }],
            defaultExpandedDepth: 'all',
        });
        const accepted = prepare(source);
        const before = calls;
        const candidate = clientModule.prepareClientHierarchy(
            {
                ...source,
                state: accepted.getState(),
                processing: {
                    ...source.processing,
                    pagination: { enabled: true, page: 1, pageSize: 2 },
                },
            },
            accepted,
        );
        assert.equal(calls, before);
        assert.equal(candidate.index, accepted.getIndex());
        assert.equal(candidate.aggregates, accepted.getAggregates());
        const paged = candidate.commit();
        assert.equal(paged.getCounts().pageNodes, 2);
        assert.equal(paged.getCounts().visibleNodes, 6);
        assert.deepEqual(display(paged), ['c', 'd']);
        assert.equal(paged.getSourceIndex(0), 2);
        assert.equal(paged.getSourceIndex(1), 3);
        assert.equal(paged.getSourceDisplayIndex(0), undefined);
        assert.equal(paged.getSourceDisplayIndex(2), 0);
    });

    test('failed key preparation leaves the previous hierarchy, counts and aggregate revision unchanged', () => {
        let fail = false;
        const source = input(rows, {
            rowGrouping: {
                columns: ['country'],
                keyGetter: ({ data, value }): string => {
                    if (fail && data.id === 'd') throw new Error('bad key');
                    return String(value);
                },
            },
            valueColumns: [{ colId: 'amount', aggFunc: 'sum' }],
            defaultExpandedDepth: 'all',
        });
        const accepted = prepare(source);
        const counts = accepted.getCounts();
        const values = accepted.getAggregates();
        fail = true;
        source.rowModel.invalidate();
        assert.throws(
            () => clientModule.prepareClientHierarchy(source, accepted),
            /country.*3.*bad key/i,
        );
        assert.equal(accepted.getCounts(), counts);
        assert.equal(accepted.getAggregates(), values);
        assert.deepEqual(display(accepted), ['US', 'a', 'c', 'd', 'DE', 'b']);
    });
});
