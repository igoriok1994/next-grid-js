import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { ColumnModel } from '../src/model/ColumnModel.ts';
import { normalizeGridOptions } from '../src/grid/GridOptionsModel.ts';
import type { GridOptions } from '../src/types.ts';
import type { NormalizedRowIdentity } from '../src/model/RowIdentityModel.ts';
import {
    normalizeHierarchyOptions,
    normalizeHierarchyState,
} from '../src/data/hierarchy/HierarchyNormalization.ts';
import { encodeHierarchyKey } from '../src/data/hierarchy/HierarchyKey.ts';
import type {
    AggregateDefinition,
    HierarchyOptions,
} from '../src/data/hierarchy/HierarchyTypes.ts';

interface Data {
    id: string;
    dept: string;
    amount: number;
    children?: readonly Data[];
}
const columns = new ColumnModel<Data>([{ key: 'id' }, { key: 'dept' }, { key: 'amount' }]);
const identity: NormalizedRowIdentity<Data> = { kind: 'key', keys: ['id'] };
const options: HierarchyOptions<Data> = {
    rowGrouping: { columns: ['dept'] },
    valueColumns: [{ colId: 'amount', aggFunc: 'sum' }],
};

describe('Serializable hierarchy state restoration', () => {
    const key = {
        mode: 'group' as const,
        columns: ['dept'],
        path: [encodeHierarchyKey('Engineering')],
        kind: 'branch' as const,
    };
    const state = {
        mode: 'group',
        columns: ['dept'],
        valueColumns: [{ colId: 'amount', aggFunc: 'sum' }],
        aggregationScope: 'filtered',
        groupTotals: false,
        grandTotal: false,
        expansion: { defaultExpandedDepth: 0, overrides: [{ key, expanded: true }] },
    };
    const environment = {
        columns,
        rowMode: 'client' as const,
        identity,
        getBranchStatus: (): 'present' => 'present',
    };

    test('restores immutable data-only state and resolves registered aggregate names', () => {
        const input = {
            ...state,
            columns: ['dept'],
            valueColumns: [{ colId: 'amount', aggFunc: 'custom' }],
        };
        const runtime = normalizeHierarchyOptions(
            { ...options, aggregateFunctions: { custom: { compute: () => 1 } } },
            columns,
            'client',
            identity,
        );
        const saved = normalizeHierarchyState(input, { ...environment, runtime });
        input.columns.push('id');
        input.valueColumns[0].aggFunc = 'avg';
        if (saved.mode === 'flat') assert.fail('Expected grouping state');
        assert.deepEqual(saved.columns, ['dept']);
        assert.equal(saved.valueColumns[0].aggFunc, 'custom');
        assert.ok(Object.isFrozen(saved.expansion.overrides[0].key.path));
        assert.equal(JSON.stringify(saved).includes('compute'), false);
        assert.throws(
            () =>
                normalizeHierarchyState(
                    { ...state, valueColumns: [{ colId: 'amount', aggFunc: 'custom' }] },
                    environment,
                ),
            /aggregate/i,
        );
    });

    test('filtered-out client branches survive restore; truly absent branches are pruned', () => {
        const kept = normalizeHierarchyState(state, environment);
        const removed = normalizeHierarchyState(state, {
            ...environment,
            getBranchStatus: () => 'absent',
        });
        if (kept.mode === 'flat' || removed.mode === 'flat') assert.fail('Expected hierarchy');
        assert.equal(kept.expansion.overrides.length, 1);
        assert.equal(removed.expansion.overrides.length, 0);
        assert.throws(
            () =>
                normalizeHierarchyState(state, {
                    ...environment,
                    getBranchStatus: () => 'unknown',
                }),
            /client.*structur|structur.*client/i,
        );
    });

    test('well-formed unloaded server paths remain intent without invoking a datasource', () => {
        const restored = normalizeHierarchyState(state, {
            ...environment,
            rowMode: 'serverSide',
            getBranchStatus: () => 'unknown',
        });
        if (restored.mode === 'flat') assert.fail('Expected hierarchy');
        assert.equal(restored.expansion.overrides.length, 1);
    });

    test('tree restore requires its runtime adapter but never serializes or invokes it', () => {
        const tree = {
            ...state,
            mode: 'tree',
            columns: [],
            expansion: { defaultExpandedDepth: 0, overrides: [] },
        };
        assert.throws(() => normalizeHierarchyState(tree, environment), /tree.*adapter/i);
        const runtime = normalizeHierarchyOptions(
            {
                treeData: {
                    getDataPath: () => {
                        throw new Error('Do not invoke');
                    },
                },
            },
            columns,
            'client',
            null,
        );
        const restored = normalizeHierarchyState(tree, { ...environment, runtime });
        assert.equal(restored.mode, 'tree');
        assert.equal(JSON.stringify(restored).includes('getDataPath'), false);
    });

    test('rejects malformed, cross-schema, duplicated and non-branch expansion input', () => {
        const invalid = [
            { ...state, surprise: true },
            { ...state, expansion: null },
            { ...state, getDataPath: (): readonly string[] => ['x'] },
            {
                ...state,
                expansion: {
                    ...state.expansion,
                    overrides: [...state.expansion.overrides, ...state.expansion.overrides],
                },
            },
            {
                ...state,
                expansion: {
                    ...state.expansion,
                    overrides: [{ key: { ...key, columns: ['amount'] }, expanded: true }],
                },
            },
            { ...state, expansion: { ...state.expansion, overrides: [{ key, expanded: 1 }] } },
            {
                ...state,
                expansion: {
                    ...state.expansion,
                    overrides: [{ key: { ...key, kind: 'groupTotal' }, expanded: true }],
                },
            },
        ];
        for (const input of invalid)
            assert.throws(
                () => normalizeHierarchyState(input, environment),
                /hierarchy|expansion|schema/i,
            );
        assert.deepEqual(normalizeHierarchyState({ mode: 'flat' }, environment), { mode: 'flat' });
        assert.throws(
            () => normalizeHierarchyState({ mode: 'flat', columns: [] }, environment),
            /hierarchy/i,
        );
    });
});

describe('Hierarchy option normalization', () => {
    test('null is not an omitted scalar option', () => {
        for (const field of [
            'aggregationScope',
            'groupTotals',
            'grandTotal',
            'defaultExpandedDepth',
        ])
            assert.throws(
                () =>
                    normalizeHierarchyOptions(
                        { ...options, [field]: null } as unknown as HierarchyOptions<Data>,
                        columns,
                        'client',
                        null,
                    ),
                /hierarchy/i,
            );
    });

    test('production options admit client and serverSide hierarchy while direct, infinite and viewport remain excluded', () => {
        class Element {}
        const container = new Element();
        Object.defineProperty(container, 'ownerDocument', {
            value: { defaultView: { HTMLElement: Element } },
        });
        const base = {
            container: container as HTMLElement,
            columnDefs: [{ key: 'dept' as const }],
        };
        assert.ok(
            normalizeGridOptions({
                ...base,
                rowGrouping: { columns: ['dept'] },
            } as unknown as GridOptions<Data>).hierarchy,
        );
        assert.ok(
            normalizeGridOptions({
                ...base,
                treeData: { getDataPath: () => ['a'] },
            } as unknown as GridOptions<Data>).hierarchy,
        );
        assert.throws(
            () =>
                normalizeGridOptions({
                    ...base,
                    rowGrouping: { columns: ['dept'] },
                    rowSource: { getRowCount: () => 0, getRow: () => undefined },
                } as unknown as GridOptions<Data>),
            /hierarchy requires owned client or serverSide rows/i,
        );
        assert.equal(
            normalizeGridOptions({
                ...base,
                rowGrouping: { columns: ['dept'] },
                rowModelType: 'serverSide',
                datasource: {
                    getRows: async () => ({ rows: [], rowCount: { kind: 'final', count: 0 } }),
                },
            } as unknown as GridOptions<Data>).rowMode,
            'serverSide',
        );
        for (const rowModelType of ['infinite', 'viewport'] as const)
            assert.throws(
                () =>
                    normalizeGridOptions({
                        ...base,
                        rowGrouping: { columns: ['dept'] },
                        rowModelType,
                        ...(rowModelType === 'viewport'
                            ? { viewportDatasource: { setViewportRange: (): void => {} } }
                            : {
                                  datasource: {
                                      getRows: (): Promise<never> => new Promise(() => {}),
                                  },
                              }),
                    } as unknown as GridOptions<Data>),
                /Hierarchy requires owned|viewport/i,
            );
        assert.equal(normalizeGridOptions<Data>(base).rowMode, 'client');
    });
    test('disabled hierarchy is one immutable flat snapshot without callbacks', () => {
        const flat = normalizeHierarchyOptions(undefined, columns, 'client', null);
        assert.deepEqual(flat, { mode: 'flat' });
        assert.equal(normalizeHierarchyOptions(false, columns, 'serverSide', null), flat);
        assert.ok(Object.isFrozen(flat));
    });

    test('group defaults and serializable state are separated from runtime callbacks', () => {
        let calls = 0;
        const normalized = normalizeHierarchyOptions(
            {
                ...options,
                rowGrouping: {
                    columns: ['dept'],
                    keyGetter: ({ value }) => {
                        calls++;
                        return String(value);
                    },
                },
            },
            columns,
            'client',
            null,
        );
        assert.equal(normalized.mode, 'group');
        assert.deepEqual(normalized.state, {
            mode: 'group',
            columns: ['dept'],
            valueColumns: [{ colId: 'amount', aggFunc: 'sum' }],
            aggregationScope: 'filtered',
            groupTotals: false,
            grandTotal: false,
            expansion: { defaultExpandedDepth: 0, overrides: [] },
        });
        assert.deepEqual(normalized.autoColumn, {
            colId: '__next_grid_group__',
            name: 'Group',
            width: 220,
            minWidth: 40,
            flex: null,
            pinned: null,
            isMovable: true,
            isResizable: true,
        });
        assert.equal(calls, 0);
        assert.equal(JSON.stringify(normalized.state).includes('keyGetter'), false);
    });

    test('path and nested runtime adapters are snapshotted without invoking getters', () => {
        const getDataPath = (): readonly string[] => {
            throw new Error('Not during normalization');
        };
        const path = normalizeHierarchyOptions(
            { treeData: { getDataPath } },
            columns,
            'client',
            null,
        );
        assert.equal(path.mode, 'tree');
        if (path.mode !== 'tree') return;
        assert.equal(path.treeData.getDataPath, getDataPath);
        assert.deepEqual(path.state.columns, []);
        assert.equal(JSON.stringify(path.state).includes('getDataPath'), false);
        const getChildren = (row: Data): readonly Data[] | undefined => row.children;
        const nested = normalizeHierarchyOptions(
            { treeData: { getChildren } },
            columns,
            'client',
            identity,
        );
        assert.equal(nested.mode, 'tree');
        const explicit = normalizeHierarchyOptions(
            { treeData: { getChildren, getTreeKey: (row) => row.id } },
            columns,
            'client',
            null,
        );
        assert.equal(explicit.mode, 'tree');
        assert.throws(
            () => normalizeHierarchyOptions({ treeData: { getChildren } }, columns, 'client', null),
            /stable.*key|key.*stable/i,
        );
        assert.throws(
            () =>
                normalizeHierarchyOptions({ treeData: { getChildren } }, columns, 'client', {
                    kind: 'generated',
                    strategy: 'uuid',
                }),
            /stable/i,
        );
    });

    test('copies mutable author collections and registry records, retaining only callback identities', () => {
        const grouping = ['dept'];
        const valueColumns = [{ colId: 'amount', aggFunc: 'custom' }];
        const custom: AggregateDefinition = { compute: () => 8 };
        const registry = { custom };
        const normalized = normalizeHierarchyOptions(
            { rowGrouping: { columns: grouping }, valueColumns, aggregateFunctions: registry },
            columns,
            'client',
            null,
        );
        if (normalized.mode === 'flat') assert.fail('Expected hierarchy');
        grouping.push('id');
        valueColumns[0].aggFunc = 'count';
        registry.custom = { compute: (): number => 999 };
        assert.deepEqual(normalized.state.columns, ['dept']);
        assert.equal(normalized.state.valueColumns[0].aggFunc, 'custom');
        assert.equal(normalized.aggregateFunctions.custom.compute, custom.compute);
        assert.ok(
            Object.isFrozen(normalized.aggregateFunctions) &&
                Object.isFrozen(normalized.aggregateFunctions.custom),
        );
        assert.ok(Object.isFrozen(normalized.state.valueColumns[0]));
    });

    test('unsupported models and ambiguous adapters fail before any callback', () => {
        for (const mode of ['direct', 'infinite', 'viewport'] as const)
            assert.throws(
                () => normalizeHierarchyOptions(options, columns, mode, identity),
                /row model|unsupported/i,
            );
        const ambiguous = {
            ...options,
            treeData: {
                getDataPath: (): readonly string[] => {
                    throw new Error('Callback ran');
                },
            },
        };
        assert.throws(
            () =>
                normalizeHierarchyOptions(
                    ambiguous as unknown as HierarchyOptions<Data>,
                    columns,
                    'client',
                    identity,
                ),
            /exclusive|both/i,
        );
        assert.throws(
            () =>
                normalizeHierarchyOptions(
                    {
                        treeData: { getDataPath: () => ['a'], getChildren: () => [] },
                    } as unknown as HierarchyOptions<Data>,
                    columns,
                    'client',
                    identity,
                ),
            /exactly one|both/i,
        );
    });

    test('bad columns, duplicate values, unknown aggregates and malformed options reject contextually', () => {
        const invalid: unknown[] = [
            {},
            { rowGrouping: { columns: [] } },
            { rowGrouping: { columns: ['missing'] } },
            { rowGrouping: { columns: ['dept', 'dept'] } },
            { ...options, valueColumns: [{ colId: 'amount', aggFunc: 'unknown' }] },
            {
                ...options,
                valueColumns: [
                    { colId: 'amount', aggFunc: 'sum' },
                    { colId: 'amount', aggFunc: 'avg' },
                ],
            },
            { ...options, aggregationScope: 'sometimes' },
            { ...options, groupTotals: 1 },
            { ...options, grandTotal: 'yes' },
            { ...options, defaultExpandedDepth: -1 },
            { ...options, defaultExpandedDepth: 0.5 },
            { ...options, aggregateFunctions: { sum: { compute: () => 1 } } },
            { ...options, aggregateFunctions: { custom: {} } },
            { ...options, surprise: true },
            { ...options, rowGrouping: { columns: ['dept'], keyGetter: 'not a function' } },
            { treeData: { getChildren: true } },
        ];
        for (const input of invalid)
            assert.throws(
                () =>
                    normalizeHierarchyOptions(
                        input as HierarchyOptions<Data>,
                        columns,
                        'client',
                        identity,
                    ),
                /hierarchy|group|tree|aggregate|column/i,
            );
    });

    test('auto group layout uses column constraints and rejects a generated ID collision', () => {
        const normalized = normalizeHierarchyOptions(
            {
                rowGrouping: {
                    columns: ['dept'],
                    autoColumn: { width: 260, minWidth: 60, maxWidth: 300, pinned: 'end' },
                },
            },
            columns,
            'client',
            null,
        );
        if (normalized.mode === 'flat') assert.fail('Expected hierarchy');
        assert.equal(normalized.autoColumn.width, 260);
        assert.equal(normalized.autoColumn.pinned, 'end');
        assert.throws(
            () =>
                normalizeHierarchyOptions(
                    { rowGrouping: { columns: ['dept'], autoColumn: { width: 25 } } },
                    columns,
                    'client',
                    null,
                ),
            /width/i,
        );
        assert.throws(
            () =>
                normalizeHierarchyOptions(
                    {
                        rowGrouping: { columns: ['dept'], autoColumn: { isVisible: false } },
                    } as unknown as HierarchyOptions<Data>,
                    columns,
                    'client',
                    null,
                ),
            /column/i,
        );
        const collision = new ColumnModel<Data>([
            { key: 'dept' },
            { colId: '__next_grid_group__', valueGetter: (): string => 'reserved' },
        ]);
        assert.throws(
            () => normalizeHierarchyOptions(options, collision, 'client', null),
            /collision|already|reserved/i,
        );
    });
});
