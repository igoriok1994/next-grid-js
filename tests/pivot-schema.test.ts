import assert from 'node:assert/strict';
import { test } from 'node:test';
import { encodeHierarchyKey } from '../src/data/hierarchy/HierarchyKey.ts';
import {
    comparePivotSegments,
    getPivotColumnId,
    getPivotNodeId,
    getPivotSchemaKey,
} from '../src/data/pivot/PivotKey.ts';
import { normalizeClientPivot } from '../src/data/pivot/PivotNormalization.ts';
import type { ClientPivotInput, PreparedPivotSchema } from '../src/data/pivot/PivotTypes';
import { ColumnModel } from '../src/model/ColumnModel.ts';
import { ClientSideRowModel } from '../src/model/RowModel.ts';
import { ValueService } from '../src/model/ValueService.ts';
import { preparePivotSchema } from '../src/data/pivot/PivotSchema.ts';
import { pivotInput, type PivotRow } from './fixtures/pivotRows.ts';

const options = {
    pivotColumns: ['key'],
    rowGroupColumns: ['key'],
    measures: [
        { measureId: 'sum', colId: 'amount', aggFunc: 'sum' },
        { measureId: 'count', colId: 'amount', aggFunc: 'count' },
    ],
};
const columnModel = new ColumnModel<{ key: string; amount: number }>(
    [{ key: 'key' }, { key: 'amount' }],
    undefined,
    { pinned: 'start' },
);
const rowModel = new ClientSideRowModel<{ key: string; amount: number }>([]);
const input: ClientPivotInput<{ key: string; amount: number }> = {
    rowMode: 'client',
    treeData: false,
    options,
    columnModel,
    rowModel,
    valueService: new ValueService(),
    processing: { filters: {}, quickFilter: '' },
    base: { owner: {}, dataEpoch: 'epoch', sourceRevision: 0, contextRevision: 0 },
    runCallback() {
        throw new Error('unexpected read');
    },
    assertCurrent() {},
};

test('pivot normalization snapshots authored config and validates mode, IDs, measures, flags and budget before reads', () => {
    const config = normalizeClientPivot(input);
    assert.deepEqual(config, {
        ...options,
        aggregationScope: 'filtered',
        rowTotals: false,
        columnTotals: false,
        groupTotals: false,
    });
    assert.notEqual(config.measures[0], options.measures[0]);
    assert.ok(Object.isFrozen(config.measures[0]));
    for (const rowMode of ['direct', 'infinite', 'serverSide', 'viewport'] as const) {
        assert.throws(() => normalizeClientPivot({ ...input, rowMode }), /client/);
    }
    assert.throws(() => normalizeClientPivot({ ...input, treeData: true }), /treeData/);
    for (const pivotColumnLimit of [0, 1.5, 4097, Infinity, NaN]) {
        assert.throws(() => normalizeClientPivot({ ...input, pivotColumnLimit }), /limit/);
    }
    for (const patch of [
        { pivotColumns: [] },
        { pivotColumns: ['key', 'key'] },
        { rowGroupColumns: ['key', 'key'] },
        { pivotColumns: [' '] },
        { pivotColumns: ['missing'] },
        { measures: [] },
        { pivotColumns: [columnModel.getSelectionColumn()!.colId] },
        { pivotColumns: ['["pivotColumn",1]'] },
        { measures: [options.measures[0], options.measures[0]] },
        { measures: [{ measureId: '', colId: 'amount', aggFunc: 'sum' }] },
        { measures: [{ measureId: 'bad', colId: 'amount', aggFunc: 'constructor' }] },
        { rowTotals: 0 },
        { columnTotals: null },
        { groupTotals: 'true' },
        { aggregationScope: 'page' },
    ]) {
        const invalid = { ...options, ...patch } as typeof input.options;
        assert.throws(() => normalizeClientPivot({ ...input, options: invalid }), /[Pp]ivot/);
    }
});

test('canonical typed keys are ordered ordinally and discriminate IDs from labels and totals', () => {
    const values = [
        null,
        false,
        true,
        -2,
        0,
        1,
        10,
        new Date(0),
        new Date(9),
        '',
        ' ',
        '1',
        'Item10',
        'Item2',
        '__proto__',
        'constructor',
        'x/["y"]',
    ];
    const expected = values.map(encodeHierarchyKey);
    assert.deepEqual([...expected].reverse().sort(comparePivotSegments), expected);
    assert.equal(encodeHierarchyKey(null), encodeHierarchyKey(undefined));
    assert.equal(encodeHierarchyKey(-0), encodeHierarchyKey(0));
    const config = normalizeClientPivot(input);
    const schemaKey = getPivotSchemaKey(config);
    assert.equal(
        getPivotSchemaKey({
            ...config,
            rowTotals: true,
            groupTotals: true,
            aggregationScope: 'all',
        }),
        schemaKey,
    );
    assert.notEqual(
        getPivotSchemaKey({ ...config, measures: [...config.measures].reverse() }),
        schemaKey,
    );
    const column = { schemaKey, pivotPath: [], measureId: 'sum', totalKind: 'none' } as const;
    assert.notEqual(
        getPivotColumnId(column),
        getPivotColumnId({ ...column, totalKind: 'rowTotal' }),
    );
    const row = { schemaKey, groupPath: [], totalKind: 'none', dataEpoch: '1' } as const;
    assert.notEqual(getPivotNodeId(row), getPivotNodeId({ ...row, dataEpoch: '2' }));
    assert.notEqual(getPivotNodeId(row), getPivotNodeId({ ...row, totalKind: 'grandTotal' }));
});

const schemaFor = (input: ReturnType<typeof pivotInput>): Readonly<PreparedPivotSchema> =>
    preparePivotSchema(input, normalizeClientPivot(input));

test('schema observes complete tuples across all source rows and expands measures in authored order', () => {
    const source = pivotInput(
        [
            { key: '1', sub: 'a' },
            { key: 10, sub: 'b' },
            { key: 2, sub: new Date(2) },
            { key: 2, sub: new Date(1) },
            { key: 2, sub: new Date(1) },
        ],
        { options: { ...options, pivotColumns: ['key', 'sub'], rowTotals: true } },
    );
    const schema = schemaFor(source);
    assert.deepEqual(
        schema.pivotPaths,
        [
            [2, new Date(1)],
            [2, new Date(2)],
            [10, 'b'],
            ['1', 'a'],
        ].map((tuple) => tuple.map(encodeHierarchyKey)),
    );
    assert.deepEqual(
        schema.columns.map((column) => column.key.measureId),
        Array.from({ length: 5 }, () => ['sum', 'count']).flat(),
    );
    assert.ok(schema.columns.slice(-2).every((column) => column.key.totalKind === 'rowTotal'));
    assert.ok(Object.isFrozen(schema.columns[0].key.pivotPath));
    assert.equal(
        schemaFor({ ...source, processing: { filters: {}, quickFilter: 'no rows' } })
            .schemaRevision,
        schema.schemaRevision,
    );
    const added = schemaFor({
        ...source,
        rowModel: new ClientSideRowModel<PivotRow>([
            { key: 0, sub: 0 },
            { key: 2, sub: new Date(1) },
        ]),
    });
    assert.equal(added.schemaKey, schema.schemaKey);
    assert.notEqual(added.schemaRevision, schema.schemaRevision);
    assert.equal(added.columns[2].colId, schema.columns[0].colId);
    const reordered = new ColumnModel<PivotRow>([
        {
            key: 'key',
            formatter: (): never => {
                throw Error('labels cannot read the source formatter');
            },
        },
        { key: 'sub' },
        { key: 'amount' },
    ]);
    const patch = reordered.prepareColumnState({
        version: 1,
        applyOrder: true,
        columns: [{ colId: 'sub' }],
    });
    assert.ok(patch);
    reordered.commitPrepared(patch);
    assert.deepEqual(schemaFor({ ...source, columnModel: reordered }).columns, schema.columns);
});

test('schema stops key work at overflow and reserves budget for totals even on empty input', () => {
    let reads = 0;
    const source = pivotInput(
        Array.from({ length: 4097 }, (_, key) => ({ key })),
        {
            pivotKeyGetter: ({ value }) => {
                reads++;
                return Number(value);
            },
        },
    );
    assert.throws(() => schemaFor(source), /limit.*256/);
    assert.equal(reads, 257);
    reads = 0;
    assert.throws(
        () => schemaFor({ ...source, options: { ...source.options, rowTotals: true } }),
        /limit.*256/,
    );
    assert.equal(reads, 256);
    assert.equal(
        schemaFor({
            ...source,
            rowModel: new ClientSideRowModel<PivotRow>(
                Array.from({ length: 256 }, (_, key) => ({ key })),
            ),
        }).columns.length,
        256,
    );
    assert.equal(
        schemaFor({
            ...source,
            pivotColumnLimit: 4096,
            rowModel: new ClientSideRowModel<PivotRow>(
                Array.from({ length: 4096 }, (_, key) => ({ key })),
            ),
        }).columns.length,
        4096,
    );
    reads = 0;
    assert.throws(() => schemaFor({ ...source, pivotColumnLimit: 4096 }), /limit.*4096/);
    assert.equal(reads, 4097);
    const empty = pivotInput([]);
    assert.deepEqual(schemaFor(empty).columns, []);
    assert.equal(
        schemaFor({ ...empty, options: { ...empty.options, rowTotals: true } }).columns.length,
        1,
    );
    assert.throws(
        () =>
            schemaFor({ ...empty, pivotColumnLimit: 1, options: { ...options, rowTotals: true } }),
        /limit.*1/,
    );
});

test('generated hierarchy and result descriptors cannot substitute for definition columns', () => {
    const source = pivotInput([{ key: 'x' }]);
    const generated = source.columnModel.prepareHierarchyColumn({
        colId: 'synthetic-group',
        name: 'Group',
        width: 100,
        minWidth: 25,
        flex: null,
        pinned: null,
        isMovable: true,
        isResizable: true,
    });
    assert.ok(generated);
    source.columnModel.commitPrepared(generated);
    const resultColumn = schemaFor(source).columns[0];
    for (const colId of ['synthetic-group', resultColumn.colId, 'missing']) {
        assert.throws(
            () =>
                normalizeClientPivot({
                    ...source,
                    options: {
                        ...source.options,
                        measures: [{ measureId: 'invalid', colId, aggFunc: 'sum' }],
                    },
                }),
            /real source column/,
        );
    }
});

test('invalid raw keys report their source position and the independent pivot adapter can resolve them', () => {
    for (const key of [{ name: 'adapter' }, Infinity, new Date(NaN)]) {
        assert.throws(() => schemaFor(pivotInput([{ key }])), /key.*source row 0/i);
    }
    const schema = schemaFor(
        pivotInput([{ key: { name: 'adapter' } }], {
            pivotKeyGetter: ({ axis, colId, sourceIndex, value }) => {
                assert.equal(axis, 'pivot');
                assert.equal(colId, 'key');
                assert.equal(sourceIndex, 0);
                assert.deepEqual(value, { name: 'adapter' });
                return 'adapter';
            },
        }),
    );
    assert.deepEqual(schema.pivotPaths, [[encodeHierarchyKey('adapter')]]);
});
