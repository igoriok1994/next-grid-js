import assert from 'node:assert/strict';
import { test } from 'node:test';
import { encodeHierarchyKey } from '../src/data/hierarchy/HierarchyKey.ts';
import { preparePivotAggregates } from '../src/data/pivot/PivotAggregation.ts';
import { normalizeClientPivot } from '../src/data/pivot/PivotNormalization.ts';
import { preparePivotSchema } from '../src/data/pivot/PivotSchema.ts';
import { createPivotResultIndex } from '../src/data/pivot/PivotResultIndex.ts';
import { prepareClientPivot } from '../src/data/pivot/ClientPivot.ts';
import type {
    ClientPivotInput,
    PivotResultIndex,
    PreparedPivotAggregates,
    PreparedPivotSchema,
} from '../src/data/pivot/PivotTypes';
import { prepareClientRowTransaction } from '../src/data/client/ClientRowTransactions.ts';
import { RowIdentityModel } from '../src/model/RowIdentityModel.ts';
import { UndoRedoModel } from '../src/model/UndoRedoModel.ts';
import { ColumnModel } from '../src/model/ColumnModel.ts';
import { normalizeHierarchyOptions } from '../src/data/hierarchy/HierarchyNormalization.ts';
import type {
    AggregateDefinition,
    AggregateValue,
    FilterModel,
    PivotConfig,
    PivotOptions,
} from '../src/types';
import {
    brutePivotAggregate,
    pivotInput,
    unevenPivotRows,
    type PivotRow,
} from './fixtures/pivotRows.ts';

const builtIn = ['sum', 'count', 'min', 'max', 'avg'] as const;
const groupedOptions: PivotOptions = {
    pivotColumns: ['key'],
    rowGroupColumns: ['group', 'sub'],
    measures: builtIn.map((aggFunc) => ({ measureId: aggFunc, colId: 'amount', aggFunc })),
    rowTotals: true,
    columnTotals: true,
    groupTotals: true,
};
const path = (...keys: unknown[]): string[] => keys.map(encodeHierarchyKey);
function prepared(input: ReturnType<typeof pivotInput>): {
    config: Readonly<PivotConfig>;
    schema: Readonly<PreparedPivotSchema>;
    aggregate: Readonly<PreparedPivotAggregates>;
} {
    const config = normalizeClientPivot(input);
    const schema = preparePivotSchema(input, config);
    return { config, schema, aggregate: preparePivotAggregates(input, config, schema) };
}

test('all built-ins at prefixes, subtotals and grand totals fold original leaves', () => {
    const { schema, aggregate } = prepared(
        pivotInput(unevenPivotRows, { options: groupedOptions }),
    );
    assert.equal(aggregate.groups.length, 5);
    for (const { path: groupPath } of aggregate.groups) {
        for (const kind of ['none', 'groupTotal'] as const) {
            const values = aggregate.getValues(groupPath, kind);
            for (const column of schema.columns) {
                const leaves = unevenPivotRows.filter(
                    (row) =>
                        groupPath.every(
                            (key, index) =>
                                key === encodeHierarchyKey(index === 0 ? row.group : row.sub),
                        ) &&
                        (column.key.totalKind === 'rowTotal' ||
                            column.key.pivotPath[0] === encodeHierarchyKey(row.key)),
                );
                assert.equal(
                    values[column.colId],
                    brutePivotAggregate(leaves, column.key.measureId),
                );
            }
        }
    }
    const totalColumn = schema.columns.find(
        ({ key }) => key.measureId === 'avg' && key.totalKind === 'rowTotal',
    )!;
    assert.equal(aggregate.getValues([], 'grandTotal')[totalColumn.colId], 13 / 3);
    assert.throws(() => aggregate.getValues(path('missing'), 'none'), /group|path/i);
});

test('visibility uses source and quick filters while all scope can fill excluded buckets', () => {
    const processing = {
        filters: { note: { type: 'text', operator: 'contains', value: 'yes' } },
        quickFilter: 'match',
    } as const;
    for (const aggregationScope of ['filtered', 'all'] as const) {
        const filtered = prepared(
            pivotInput(unevenPivotRows, {
                options: { ...groupedOptions, aggregationScope },
                processing,
            }),
        );
        assert.deepEqual(
            filtered.aggregate.groups.map((group) => group.path),
            [path('A'), path('A', 'x')],
        );
        const sum = filtered.schema.columns.find(
            ({ key }) => key.measureId === 'sum' && key.pivotPath[0] === encodeHierarchyKey('y'),
        )!;
        assert.equal(
            filtered.aggregate.getValues(path('A'), 'none')[sum.colId],
            aggregationScope === 'all' ? 3 : 0,
        );
        const total = filtered.schema.columns.find(
            ({ key }) => key.measureId === 'sum' && key.totalKind === 'rowTotal',
        )!;
        assert.equal(
            filtered.aggregate.getValues([], 'grandTotal')[total.colId],
            aggregationScope === 'all' ? 13 : 1,
        );
    }
    for (const rows of [[], unevenPivotRows]) {
        const { schema, aggregate } = prepared(
            pivotInput(rows, {
                options: { ...groupedOptions, rowGroupColumns: [] },
                processing: { filters: {}, quickFilter: 'no rows' },
            }),
        );
        assert.deepEqual(aggregate.groups, []);
        const total = schema.columns.find(
            ({ key }) => key.measureId === 'count' && key.totalKind === 'rowTotal',
        )!;
        assert.equal(aggregate.getValues([], 'none')[total.colId], 0);
        assert.equal(schema.pivotPaths.length, rows.length ? 2 : 0);
    }
});

test('custom buckets have isolated snapshots, source order and full immutable context including empties', () => {
    const first = { n: 1 },
        second = { n: 2 };
    const retained: Iterable<unknown>[] = [];
    const contexts: string[] = [];
    const compute: AggregateDefinition['compute'] = ({ values, node, colId, pivot }) => {
        assert.equal(node, null);
        assert.equal(colId, 'amount');
        assert.ok(
            pivot &&
                Object.isFrozen(pivot) &&
                Object.isFrozen(pivot.groupPath) &&
                Object.isFrozen(pivot.pivotPath),
        );
        contexts.push(JSON.stringify(pivot));
        retained.push(values);
        return [...values]
            .map((value) => {
                const copied = value as { n: number };
                const n = copied.n;
                copied.n = 99;
                return n;
            })
            .join(',');
    };
    const fold: AggregateDefinition = {
        compute,
        accumulator: {
            create: ({ pivot }) => ({ s: pivot!.measureId }),
            add: (state, value) => {
                assert.ok(Object.isFrozen(state));
                const copied = value as { n: number };
                const s = `${state.s}:${copied.n}`;
                copied.n = 99;
                return { s };
            },
            finish: (state) => state.s,
            remove: () => {
                throw Error('unexpected remove');
            },
        },
    };
    const { schema, aggregate } = prepared(
        pivotInput(
            [
                { key: 'x', group: 'A', amount: first },
                { key: 'y', group: 'B', amount: second },
                { key: 'x', group: 'A', amount: second },
            ],
            {
                options: {
                    ...groupedOptions,
                    rowGroupColumns: ['group'],
                    measures: [
                        { measureId: 'read', colId: 'amount', aggFunc: 'compute' },
                        { measureId: 'order', colId: 'amount', aggFunc: 'fold' },
                    ],
                },
                aggregateFunctions: { compute: { compute }, fold },
            },
        ),
    );
    const values = aggregate.getValues(path('A'), 'groupTotal');
    assert.deepEqual(
        schema.columns.map(({ colId }) => values[colId]),
        ['1,2', 'order:1:2', '', 'order', '1,2', 'order:1:2'],
    );
    assert.ok(
        contexts.some((value) => {
            const context = JSON.parse(value) as {
                resultRowKind: string;
                resultColumnKind: string;
                pivotPath: string[];
            };
            return (
                context.resultRowKind === 'groupTotal' &&
                context.resultColumnKind === 'rowTotal' &&
                !context.pivotPath.length
            );
        }),
    );
    assert.deepEqual([first.n, second.n], [1, 2]);
    assert.ok(retained.some((values) => [...values].length === 2));
});

test('custom non-scalar results and invalid accumulator states reject', () => {
    for (const value of [Infinity, undefined, { bad: true }]) {
        const compute = (): AggregateValue => value as AggregateValue;
        assert.throws(
            () =>
                prepared(
                    pivotInput([{ key: 'x' }], {
                        options: {
                            ...groupedOptions,
                            rowGroupColumns: [],
                            measures: [{ measureId: 'bad', colId: 'amount', aggFunc: 'custom' }],
                        },
                        aggregateFunctions: { custom: { compute } },
                    }),
                ),
            /scalar/,
        );
    }
    assert.throws(
        () =>
            prepared(
                pivotInput([{ key: 'x' }], {
                    options: {
                        ...groupedOptions,
                        rowGroupColumns: [],
                        measures: [{ measureId: 'bad', colId: 'amount', aggFunc: 'custom' }],
                    },
                    aggregateFunctions: {
                        custom: {
                            compute: () => 0,
                            accumulator: {
                                create: () => ({ bad: Infinity }),
                                add: () => ({ ok: 0 }),
                                finish: () => 0,
                            },
                        },
                    },
                }),
            ),
        /scalar/,
    );
});

function indexed(input: ReturnType<typeof pivotInput>): {
    schema: Readonly<PreparedPivotSchema>;
    index: Readonly<PivotResultIndex>;
} {
    const { config, schema, aggregate } = prepared(input);
    return { schema, index: createPivotResultIndex(config, schema, aggregate, input.base) };
}

test('synthetic hierarchy exposes collapsed ranks, complete child addresses and last-in-subtree subtotals', () => {
    const { schema, index } = indexed(pivotInput(unevenPivotRows, { options: groupedOptions }));
    assert.equal(index.getVisibleCount(), 3);
    const roots = index.getChildren(null);
    assert.deepEqual(
        roots.map(({ key }) => [key.groupPath, key.totalKind]),
        [
            [path('A'), 'none'],
            [path('B'), 'none'],
            [[], 'grandTotal'],
        ],
    );
    const a = index.getAt(0)!;
    assert.equal(index.getRank(a.address), 0);
    assert.equal(a.parent, null);
    assert.equal(a.expanded, false);
    assert.equal(a.availability, 'loaded');
    assert.equal(a.level, 0);
    assert.deepEqual(a.childCount, { kind: 'final', count: 3 });
    const children = index.getChildren(a.address);
    assert.deepEqual(
        children.map(({ key }) => [key.groupPath, key.totalKind]),
        [
            [path('A', 'x'), 'none'],
            [path('A', 'y'), 'none'],
            [path('A'), 'groupTotal'],
        ],
    );
    assert.equal(index.getRank(children[0]), undefined);
    assert.deepEqual(
        index.getChildren(children[0]).map(({ key }) => key.totalKind),
        ['groupTotal'],
    );
    assert.deepEqual(index.getChildren(children[2]), []);
    const total = index.getAt(2)!;
    assert.equal(total.displayIndex, 2);
    assert.equal(
        total.values[
            schema.columns.find(
                ({ key }) => key.measureId === 'avg' && key.totalKind === 'rowTotal',
            )!.colId
        ],
        13 / 3,
    );
    assert.ok(!('data' in total) && !('sourceIndex' in total) && Object.isFrozen(total.values));
    assert.equal(index.getAt(3), undefined);
    assert.equal(index.getAt(-1), undefined);
    assert.equal(index.getAt(0.5), undefined);
    assert.equal(
        index.getRank({ ...a.address, key: { ...a.address.key, dataEpoch: 'unknown' } }),
        undefined,
    );
    const noSubtotals = indexed(
        pivotInput(unevenPivotRows, { options: { ...groupedOptions, groupTotals: false } }),
    ).index;
    const prefix = noSubtotals.getAt(0)!;
    assert.equal(prefix.nodeId, a.nodeId);
    assert.deepEqual(
        noSubtotals.getChildren(prefix.address).map(({ key }) => key.totalKind),
        ['none', 'none'],
    );
    assert.deepEqual(noSubtotals.getChildren(noSubtotals.getChildren(prefix.address)[0]), []);
});

test('empty grouped and ungrouped views use only the explicit structural rows', () => {
    const root = indexed(
        pivotInput([], { options: { ...groupedOptions, rowGroupColumns: [], rowTotals: false } }),
    );
    assert.equal(root.index.getVisibleCount(), 1);
    assert.deepEqual(root.schema.columns, []);
    assert.deepEqual(Object.keys(root.index.getAt(0)!.values), []);
    assert.equal(root.index.getAt(0)!.address.key.totalKind, 'none');
    const empty = indexed(pivotInput([], { options: groupedOptions }));
    assert.equal(empty.index.getVisibleCount(), 1);
    assert.equal(empty.index.getAt(0)!.address.key.totalKind, 'grandTotal');
    assert.equal(
        indexed(
            pivotInput([], { options: { ...groupedOptions, columnTotals: false } }),
        ).index.getVisibleCount(),
        0,
    );
    const filtered = indexed(
        pivotInput(unevenPivotRows, {
            options: groupedOptions,
            processing: { filters: {}, quickFilter: 'missing' },
        }),
    );
    assert.equal(filtered.index.getVisibleCount(), 1);
    assert.equal(filtered.schema.pivotPaths.length, 2);
});

test('one guarded preparation snapshots inputs, separates both key axes and counts only observed work', () => {
    let inGuard = false;
    const axes: string[] = [];
    const authored = {
        pivotColumns: ['key'],
        rowGroupColumns: ['key'],
        measures: [{ measureId: 'sum', colId: 'amount', aggFunc: 'sum' }],
    };
    const rows = Object.freeze([
        Object.freeze({
            get key() {
                assert.ok(inGuard);
                return 'source';
            },
            get amount() {
                assert.ok(inGuard);
                return 8;
            },
        }),
    ]);
    const input = pivotInput(rows, {
        options: authored,
        runCallback: (work) => {
            assert.equal(inGuard, false);
            inGuard = true;
            try {
                return work();
            } finally {
                inGuard = false;
            }
        },
        pivotKeyGetter: ({ axis }) => {
            assert.ok(inGuard);
            axes.push(axis);
            authored.rowGroupColumns.length = 0;
            authored.measures[0].aggFunc = 'min';
            return axis;
        },
    });
    const candidate = prepareClientPivot(input);
    assert.deepEqual(axes, ['pivot', 'rowGroup']);
    assert.deepEqual(candidate.index.getAt(0)!.address.key.groupPath, path('rowGroup'));
    assert.deepEqual(candidate.schema.pivotPaths, [path('pivot')]);
    assert.equal(candidate.config.measures[0].aggFunc, 'sum');
    assert.deepEqual(candidate.work, { keyReads: 2, valueReads: 1, bucketContributions: 1 });
    const plainInput = pivotInput([{ key: 'source' }], {
        options: { ...groupedOptions, rowGroupColumns: ['key'], groupTotals: undefined },
    });
    const hierarchy = normalizeHierarchyOptions(
        {
            rowGrouping: {
                columns: ['key'],
                keyGetter: () => {
                    throw Error('ordinary hierarchy adapter must stay unused');
                },
            },
            groupTotals: true,
        },
        plainInput.columnModel,
        'client',
        null,
    );
    const plain = prepareClientPivot({ ...plainInput, ...{ hierarchy } });
    assert.deepEqual(plain.index.getAt(0)!.address.key.groupPath, path('source'));
    assert.equal(plain.index.getChildren(plain.index.getAt(0)!.address).length, 0);
});

test('authored config is snapshotted before registry and processing accessors', () => {
    for (const stage of ['registry', 'processing'] as const) {
        const authored = {
            pivotColumns: ['key'],
            rowGroupColumns: [],
            measures: [{ measureId: 'sum', colId: 'amount', aggFunc: 'sum' }],
            rowTotals: false,
        };
        const mutate = (): void => {
            authored.measures[0].aggFunc = 'count';
            authored.rowTotals = true;
        };
        const input = {
            ...pivotInput(
                [
                    { key: 'x', amount: 2 },
                    { key: 'x', amount: 4 },
                ],
                {
                    options: authored,
                },
            ),
            get aggregateFunctions(): Readonly<Record<string, Readonly<AggregateDefinition>>> {
                if (stage === 'registry') mutate();
                return {};
            },
            processing: {
                get filters(): FilterModel {
                    if (stage === 'processing') mutate();
                    return {};
                },
                quickFilter: '',
            },
        };
        const candidate = prepareClientPivot(input);
        try {
            assert.equal(authored.measures[0].aggFunc, 'count');
            assert.equal(candidate.config.measures[0].aggFunc, 'sum', stage);
            assert.equal(candidate.config.rowTotals, false, stage);
            assert.equal(candidate.schema.columns.length, 1, stage);
            assert.equal(
                candidate.index.getAt(0)!.values[candidate.schema.columns[0].colId],
                6,
                stage,
            );
        } finally {
            candidate.dispose();
        }
    }
});

test('stale processing snapshot stops before registry access', () => {
    const base = { owner: {}, dataEpoch: 'source', sourceRevision: 0, contextRevision: 0 };
    let registryReads = 0;
    const input = {
        ...pivotInput([{ key: 'x', amount: 2 }], { base }),
        processing: {
            get filters(): FilterModel {
                base.contextRevision++;
                return {};
            },
            quickFilter: '',
        },
        get aggregateFunctions(): Readonly<Record<string, Readonly<AggregateDefinition>>> {
            registryReads++;
            return {};
        },
    };
    assert.throws(() => prepareClientPivot(input), /stale/i);
    assert.equal(registryReads, 0);
});

test('impossible measure budget rejects before registry, filters and source reads', () => {
    let valueReads = 0;
    let filterReads = 0;
    let registryReads = 0;
    const input = {
        ...pivotInput(
            Array.from({ length: 10 }, () => ({
                key: 'x',
                get amount(): number {
                    valueReads++;
                    return 1;
                },
            })),
            {
                pivotColumnLimit: 1,
                options: {
                    pivotColumns: ['key'],
                    rowGroupColumns: [],
                    measures: [
                        { measureId: 'sum', colId: 'amount', aggFunc: 'sum' },
                        { measureId: 'count', colId: 'amount', aggFunc: 'count' },
                    ],
                },
            },
        ),
        get aggregateFunctions(): Readonly<Record<string, Readonly<AggregateDefinition>>> {
            registryReads++;
            return {};
        },
        processing: {
            get filters(): FilterModel {
                filterReads++;
                return { amount: { type: 'number' as const, operator: 'notBlank' as const } };
            },
            quickFilter: '',
        },
    };
    assert.throws(() => prepareClientPivot(input), /limit.*1/);
    assert.deepEqual(
        { registryReads, filterReads, valueReads },
        {
            registryReads: 0,
            filterReads: 0,
            valueReads: 0,
        },
    );
});

test('stale and reentrant key/read paths abort before further application work', () => {
    const owner = {};
    const base = { owner, dataEpoch: 'epoch', sourceRevision: 0, contextRevision: 0 };
    const rows = [{ key: 'x' }, { key: 'y' }];
    const input = pivotInput(rows, { base });
    for (const field of ['owner', 'dataEpoch', 'sourceRevision', 'contextRevision'] as const) {
        let calls = 0;
        const mutable = { ...base };
        assert.throws(
            () =>
                prepareClientPivot({
                    ...input,
                    base: mutable,
                    pivotKeyGetter: ({ value }) => {
                        calls++;
                        Object.assign(mutable, {
                            [field]: field === 'owner' ? {} : field === 'dataEpoch' ? 'other' : 1,
                        });
                        return String(value);
                    },
                }),
            /stale/i,
        );
        assert.equal(calls, 1);
    }
    assert.throws(
        () =>
            prepareClientPivot({
                ...input,
                pivotKeyGetter: () => {
                    prepareClientPivot(input);
                    return 'unreachable';
                },
            }),
        /reentrant/i,
    );
    const old = prepareClientPivot(input);
    assert.throws(
        () =>
            prepareClientPivot(
                {
                    ...input,
                    pivotKeyGetter: () => {
                        input.rowModel.invalidate();
                        return 'unreachable';
                    },
                },
                old,
            ),
        /stale/i,
    );
    assert.throws(() => old.assertCanCommit(), /stale/i);
    assert.equal(old.index.getVisibleCount(), 1);
});

test('stale quick-filter value/formatter and accumulator create fail before later hooks', () => {
    for (const mutateAt of ['value', 'formatter'] as const) {
        const calls: string[] = [];
        let current = true;
        const columnModel = new ColumnModel<PivotRow>([
            {
                key: 'key',
                isFilterable: true,
                valueGetter: (): string => {
                    calls.push('value');
                    current = mutateAt !== 'value';
                    return 'x';
                },
                formatter: (): string => {
                    calls.push('formatter');
                    current = false;
                    return 'x';
                },
                quickFilterTextGetter: (): string => {
                    calls.push('quick');
                    return 'x';
                },
            },
            { key: 'amount' },
        ]);
        assert.throws(
            () =>
                prepareClientPivot(
                    pivotInput([{ key: 'x' }], {
                        columnModel,
                        processing: { filters: {}, quickFilter: 'x' },
                        assertCurrent: () => {
                            if (!current) throw Error('stale context');
                        },
                    }),
                ),
            /stale context/,
        );
        assert.deepEqual(calls, mutateAt === 'value' ? ['value'] : ['value', 'formatter']);
    }
    let readState = false;
    let active = true;
    const input = pivotInput([{ key: 'x', amount: 1 }], {
        options: {
            ...groupedOptions,
            rowGroupColumns: [],
            measures: [{ measureId: 'fold', colId: 'amount', aggFunc: 'custom' }],
        },
        aggregateFunctions: {
            custom: {
                compute: () => 0,
                accumulator: {
                    create: () => {
                        active = false;
                        return {
                            get sum(): number {
                                readState = true;
                                return 0;
                            },
                        };
                    },
                    add: () => ({ sum: 1 }),
                    finish: () => 1,
                },
            },
        },
        assertCurrent: () => {
            if (!active) throw Error('stale context');
        },
    });
    assert.throws(() => prepareClientPivot(input), /stale context/);
    assert.equal(readState, false);
});

test('late value, key, compute, add and finish faults leave source and earlier results intact', () => {
    const rows = Object.freeze([
        Object.freeze({ key: 'x', amount: 1 }),
        Object.freeze({ key: 'y', amount: 2 }),
    ]);
    const input = pivotInput(rows);
    const accepted = prepareClientPivot(input);
    const descriptor = accepted.index.getAt(0)!;
    const mapping = input.rowModel.getMappingVersion();
    const version = input.rowModel.getDataVersion();
    for (const fault of ['value', 'key', 'compute', 'add', 'finish'] as const) {
        const fail = (): never => {
            throw Error(`late ${fault}`);
        };
        const compute: AggregateDefinition['compute'] = ({ pivot }) =>
            pivot?.pivotPath[0] === path('y')[0] && fault === 'compute' ? fail() : 0;
        const custom: AggregateDefinition = {
            compute,
            ...(fault === 'add' || fault === 'finish'
                ? {
                      accumulator: {
                          create: () => ({ n: 0 }),
                          add: (_, value, context) =>
                              fault === 'add' && value === 2 && context.node === null
                                  ? fail()
                                  : { n: Number(value) },
                          finish: (state) =>
                              fault === 'finish' && state.n === 2 ? fail() : state.n,
                      },
                  }
                : {}),
        };
        const columnModel = new ColumnModel<PivotRow>([
            { key: 'key' },
            {
                key: 'amount',
                valueGetter: ({ data }): unknown =>
                    fault === 'value' && data.key === 'y' ? fail() : data.amount,
            },
        ]);
        assert.throws(
            () =>
                prepareClientPivot(
                    {
                        ...input,
                        columnModel,
                        pivotKeyGetter: ({ value }) =>
                            fault === 'key' && value === 'y' ? fail() : String(value),
                        options: {
                            ...input.options,
                            measures: [{ measureId: 'custom', colId: 'amount', aggFunc: 'custom' }],
                        },
                        aggregateFunctions: { custom },
                    },
                    accepted,
                ),
            new RegExp(`late ${fault}`),
        );
        assert.deepEqual(accepted.index.getAt(0), descriptor);
        accepted.assertCanCommit();
        assert.equal(input.rowModel.getMappingVersion(), mapping);
        assert.equal(input.rowModel.getDataVersion(), version);
        assert.equal(input.rowModel.getSourceRow(1), rows[1]);
    }
});

test('source transaction and undo/redo snapshots rebuild without accepting either view or history', () => {
    const x = Object.freeze({ key: 'x', amount: 1 });
    const y = Object.freeze({ key: 'y', amount: 2 });
    const z = Object.freeze({ key: 'z', amount: 7 });
    const input = pivotInput(Object.freeze([x, y]));
    const identity = new RowIdentityModel(input.rowModel, {
        kind: 'getter',
        sourceProvided: false,
        getRowId: (row): string => String(row.key),
    });
    identity.prepareClient();
    input.rowModel.commitDisplayView(
        { mapping: Uint32Array.of(1, 0), totalRowCount: 2, windowStart: 0, windowLength: 1 },
        1,
    );
    const original = prepareClientPivot(input);
    assert.deepEqual(original.schema.pivotPaths, [path('x'), path('y')]);
    assert.equal(original.counts.matched, 2);
    const edit = prepareClientRowTransaction(input.rowModel, identity, { remove: ['y'], add: [z] });
    const history = new UndoRedoModel<{ before: PivotRow; after: PivotRow }>();
    history.push({ before: y, after: z }, { rows: 2, cells: 0 });
    const forModel = (rowModel: typeof input.rowModel): ClientPivotInput<PivotRow> => ({
        ...input,
        rowModel,
        base: { ...input.base, sourceRevision: rowModel.getDataVersion() },
    });
    const changed = prepareClientPivot(forModel(edit.rowModel), original);
    assert.deepEqual(changed.schema.pivotPaths, [path('x'), path('z')]);
    assert.equal(changed.schema.columns[0].colId, original.schema.columns[0].colId);
    assert.equal(changed.index.getAt(0)!.nodeId, original.index.getAt(0)!.nodeId);
    assert.equal(changed.index.getAt(0)!.values[changed.schema.columns[1].colId], 7);
    const undo = history.prepare('undo')!;
    const undoSource = prepareClientRowTransaction(edit.rowModel, edit.identity, {
        remove: ['z'],
        add: [undo.record.value.before],
    });
    const undone = prepareClientPivot(forModel(undoSource.rowModel), changed);
    assert.equal(undone.schema.schemaRevision, original.schema.schemaRevision);
    assert.deepEqual(undone.index.getAt(0)!.values, original.index.getAt(0)!.values);
    assert.equal(history.getState().undoCount, 1);
    history.accept(undo);
    const redo = history.prepare('redo')!;
    const redoSource = prepareClientRowTransaction(undoSource.rowModel, undoSource.identity, {
        remove: ['y'],
        add: [redo.record.value.after],
    });
    const redone = prepareClientPivot(forModel(redoSource.rowModel), undone);
    assert.deepEqual(redone.index.getAt(0)!.values, changed.index.getAt(0)!.values);
    assert.equal(history.getState().redoCount, 1);
    assert.equal(input.rowModel.getRow(0), y);
});

test('candidate tokens reject foreign, older and disposed bases while independent descriptors survive disposal', () => {
    const input = pivotInput([{ key: 'x', amount: 2 }]);
    const original = prepareClientPivot(input);
    const before = original.index.getAt(0)!;
    assert.throws(() => prepareClientPivot(pivotInput([]), original), /foreign/i);
    assert.throws(() => prepareClientPivot(input, { ...original }), /foreign/i);
    input.rowModel.invalidate();
    const updated = { ...input, base: { ...input.base, sourceRevision: 1, contextRevision: 1 } };
    const next = prepareClientPivot(updated, original);
    assert.throws(
        () =>
            prepareClientPivot({ ...updated, base: { ...updated.base, contextRevision: 0 } }, next),
        /stale/i,
    );
    const replacement = prepareClientPivot(
        { ...updated, base: { ...updated.base, dataEpoch: 'replacement' } },
        next,
    );
    assert.equal(replacement.schema.columns[0].colId, original.schema.columns[0].colId);
    assert.notEqual(replacement.index.getAt(0)!.nodeId, before.nodeId);
    original.dispose();
    original.dispose();
    assert.throws(() => original.assertCanCommit(), /disposed/);
    assert.throws(() => original.index.getVisibleCount(), /disposed/);
    assert.throws(() => original.index.getAt(0), /disposed/);
    assert.throws(() => original.index.getRank(before.address), /disposed/);
    assert.throws(() => original.index.getChildren(null), /disposed/);
    assert.throws(() => prepareClientPivot(updated, original), /disposed/);
    assert.ok(Object.isFrozen(before.address.key) && Object.isFrozen(before.values));
    assert.equal(before.values[original.schema.columns[0].colId], 2);
    next.assertCanCommit();
    assert.equal(next.index.getVisibleCount(), 1);
});

test('100k rows use observed buckets and reuse each source measure read', () => {
    const source = pivotInput(
        Array.from({ length: 100_000 }, (_, i) => ({ key: i % 2, group: i % 5, amount: 1 })),
        {
            options: { ...groupedOptions, rowGroupColumns: ['group'] },
        },
    );
    const result = prepareClientPivot(source);
    assert.deepEqual(result.counts, { source: 100_000, matched: 100_000, resultNodes: 11 });
    assert.deepEqual(result.work, {
        keyReads: 200_000,
        valueReads: 100_000,
        bucketContributions: 2_000_000,
    });
    assert.equal(result.schema.columns.length, 15);
    assert.equal(result.index.getVisibleCount(), 6);
});
