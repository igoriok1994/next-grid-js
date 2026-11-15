import assert from 'node:assert/strict';
import { test } from 'node:test';
import { encodeHierarchyKey } from '../src/data/hierarchy/HierarchyKey.ts';
import { getPivotColumnId, getPivotSchemaKey } from '../src/data/pivot/PivotKey.ts';
import * as pivotNormalization from '../src/data/pivot/PivotNormalization.ts';
import {
    remoteProcessingQueryKey,
    snapshotRemoteQuery,
} from '../src/data/remote/RemoteValidation.ts';
import { ColumnModel } from '../src/model/ColumnModel.ts';
import type { PivotConfig, RemotePivotResult, PivotResultColumn } from '../src/types';
import {
    snapshotRemotePivotResult,
    type RemotePivotValidationContext,
} from '../src/data/remote/RemotePivotValidation.ts';

const base = { sort: [], filters: {}, quickFilter: '' };
const config = {
    pivotColumns: ['period'],
    rowGroupColumns: ['region'],
    measures: [
        { measureId: 'sum', colId: 'amount', aggFunc: 'sum' },
        { measureId: 'adjusted', colId: 'amount', aggFunc: 'serverWeighted' },
    ],
    aggregationScope: 'all',
    rowTotals: false,
    columnTotals: false,
    groupTotals: false,
} as const;

test('server pivot snapshots the authored query and uses one measure authority', () => {
    const model = new ColumnModel<{ region: string; period: string; amount: number }>(
        [{ key: 'region' }, { key: 'period' }, { key: 'amount' }],
        undefined,
        { pinned: 'start' },
    );
    const pivot = pivotNormalization.normalizeServerPivot(config, model);
    const query = snapshotRemoteQuery({ ...base, pivot, pivotSchemaRevision: 'rev-1' });
    assert.deepEqual(query.pivot, config);
    assert.ok(Object.isFrozen(query.pivot?.measures[1]));
    assert.deepEqual(query.rowGroupCols, ['region']);
    assert.deepEqual(query.valueCols, []);
    assert.equal(query.pivotSchemaRevision, 'rev-1');

    const legacy = {
        ...base,
        rowGroupCols: ['region'],
        valueCols: [{ colId: 'amount', aggFunc: 'sum' }],
    };
    const hierarchy = snapshotRemoteQuery(legacy);
    assert.deepEqual(hierarchy.valueCols, legacy.valueCols);
    assert.equal('pivot' in hierarchy, false);
    assert.throws(() => snapshotRemoteQuery({ ...legacy, pivot }), /valueCols/);
    assert.throws(
        () => snapshotRemoteQuery({ ...base, pivot, rowGroupCols: ['period'] }),
        /rowGroupCols/,
    );
    assert.throws(() => snapshotRemoteQuery({ ...base, pivot, groupKeys: ['Europe'] }), /encoding/);
    assert.throws(() => snapshotRemoteQuery({ ...base, pivotSchemaRevision: 'rev-1' }), /pivot/);
    assert.throws(
        () =>
            pivotNormalization.normalizeServerPivot(
                { ...config, pivotColumns: ['missing'] },
                model,
            ),
        /source column/,
    );
});

test('processing identity uses authored pivot inputs and excludes parent/hint', () => {
    const key = (query: Parameters<typeof snapshotRemoteQuery>[0]): string =>
        remoteProcessingQueryKey(snapshotRemoteQuery(query));
    const root = { ...base, pivot: config };
    const parent = [encodeHierarchyKey('Europe')];
    const colId = getPivotColumnId({
        schemaKey: getPivotSchemaKey(config),
        measureId: 'sum',
        pivotPath: [encodeHierarchyKey(2026)],
        totalKind: 'none',
    });
    assert.equal(key(root), key({ ...root, groupKeys: parent, pivotSchemaRevision: 'new' }));
    assert.notEqual(key(root), key({ ...root, pivot: { ...config, rowTotals: true } }));
    assert.notEqual(key(root), key({ ...root, quickFilter: 'Europe' }));
    assert.notEqual(key(root), key({ ...root, sort: [{ colId, direction: 'desc' }] }));
    assert.throws(
        () => key({ ...root, sort: [{ colId: 'amount', direction: 'asc' }] }),
        /result column/,
    );
    assert.notEqual(key(base), key({ ...base, groupKeys: parent }));
});

function column(pivot: PivotConfig, measureId: string, period?: unknown): PivotResultColumn {
    const key = {
        schemaKey: getPivotSchemaKey(pivot),
        measureId,
        pivotPath: period === undefined ? [] : [encodeHierarchyKey(period)],
        totalKind: period === undefined ? ('rowTotal' as const) : ('none' as const),
    };
    return { key, colId: getPivotColumnId(key), name: String(period ?? 'Total') };
}

const region = encodeHierarchyKey('Europe');
const fixtureConfig = { ...config, rowTotals: true, columnTotals: true };
const columns = config.measures.flatMap(({ measureId }) => [
    column(fixtureConfig, measureId, new Date('2026-01-01')),
    column(fixtureConfig, measureId),
]);
const block: RemotePivotResult = {
    kind: 'pivot',
    schemaKey: getPivotSchemaKey(fixtureConfig),
    schemaRevision: 'schema-1',
    aggregateRevision: 'values-1',
    schema: columns,
    startRow: 0,
    groupPath: [],
    rowCount: { kind: 'final', count: 1 },
    nodes: [
        {
            groupPath: [region],
            childCount: { kind: 'final', count: 0 },
            status: 'complete',
            values: { [columns[0].colId]: 0, [columns[1].colId]: null },
        },
    ],
    totals: [{ groupPath: [], totalKind: 'grandTotal', values: {}, status: 'partial' }],
};

function context(pivot: PivotConfig = fixtureConfig): RemotePivotValidationContext {
    return {
        request: {
            ...snapshotRemoteQuery({ ...base, pivot, pivotSchemaRevision: 'previous' }),
            startRow: 0,
            endRow: 2,
            requestId: 1,
            generation: 3,
            signal: new AbortController().signal,
        },
        config: pivot,
        dataEpoch: 'local:3',
    };
}

test('pivot snapshots canonical schema and scalar facts without cross-generation hints', () => {
    const source = structuredClone(block);
    const snapshot = snapshotRemotePivotResult(source, context());
    assert.deepEqual(snapshot.schema, columns);
    assert.notEqual(snapshot.schema[0], source.schema?.[0]);
    assert.ok(Object.isFrozen(snapshot.nodes[0].groupPath));
    assert.equal(snapshot.nodes[0].values[columns[0].colId], 0);
    assert.equal(snapshot.nodes[0].values[columns[1].colId], null);
    assert.equal(snapshot.nodes[0].values[columns[2].colId], undefined);
    const partial = snapshotRemotePivotResult(
        {
            ...block,
            nodes: [{ ...block.nodes[0], status: 'partial' }],
        },
        context(),
    );
    assert.equal(partial.nodes[0].values[columns[0].colId], undefined);
    const empty = snapshotRemotePivotResult(
        {
            ...block,
            rowCount: { kind: 'final', count: 0 },
            nodes: [],
        },
        context(),
    );
    assert.equal(empty.schema.length, columns.length);
    assert.equal(empty.rowCount.count, 0);
    assert.deepEqual(source, block);
});

test('pivot rejects malformed envelopes and conflicting pinned revisions without mutation', () => {
    const accepted = snapshotRemotePivotResult(block, context());
    const pinned = { ...context(), pinned: accepted };
    assert.equal(
        snapshotRemotePivotResult({ ...block, schema: undefined }, pinned).schema,
        accepted.schema,
    );
    assert.deepEqual(snapshotRemotePivotResult(block, pinned).schema, accepted.schema);
    const invalid = [
        { schema: undefined },
        { schemaKey: 'forged' },
        { schemaRevision: ' ' },
        { aggregateRevision: '' },
        { startRow: 1 },
        { groupPath: [region] },
        { rowCount: { kind: 'final', count: -1 } },
        { rowCount: { kind: 'known', count: 2 } },
        { rows: [] },
        { nodes: [{ ...block.nodes[0], data: {} }] },
        { nodes: [{ ...block.nodes[0], groupPath: [] }] },
        { nodes: [{ ...block.nodes[0], groupPath: ['["date","invalid"]'] }] },
        { nodes: [{ ...block.nodes[0], values: { forged: 2 } }] },
        { nodes: [{ ...block.nodes[0], values: { [columns[0].colId]: NaN } }] },
        { nodes: [block.nodes[0], block.nodes[0]], rowCount: { kind: 'final', count: 2 } },
        { schema: [...columns, columns[0]] },
        { schema: [{ ...columns[0], colId: 'forged' }, ...columns.slice(1)] },
        { totals: [block.totals![0], block.totals![0]] },
        { totals: [{ ...block.totals![0], totalKind: 'groupTotal' }] },
    ];
    for (const patch of invalid)
        assert.throws(() => snapshotRemotePivotResult({ ...block, ...patch }, context()));
    for (const patch of [
        { schemaRevision: 'schema-2' },
        { aggregateRevision: 'values-2' },
        { schema: [{ ...columns[0], name: 'different' }, ...columns.slice(1)] },
    ])
        assert.throws(() => snapshotRemotePivotResult({ ...block, ...patch }, pinned), /refresh/i);
    assert.deepEqual(accepted.schema, columns);
    assert.equal(accepted.nodes[0].values[columns[0].colId], 0);
});

test('schema limits reject the whole candidate and permit valid retry at a higher limit', () => {
    const pivot = { ...config, measures: [config.measures[0]] };
    const schema = Array.from({ length: 4097 }, (_, period) => column(pivot, 'sum', period));
    const result = {
        ...block,
        schemaKey: getPivotSchemaKey(pivot),
        rowCount: { kind: 'final', count: 0 },
        nodes: [],
        totals: [],
    };
    assert.equal(
        snapshotRemotePivotResult({ ...result, schema: schema.slice(0, 256) }, context(pivot))
            .schema.length,
        256,
    );
    assert.throws(
        () =>
            snapshotRemotePivotResult({ ...result, schema: schema.slice(0, 257) }, context(pivot)),
        /limit 256/,
    );
    assert.equal(
        snapshotRemotePivotResult(
            { ...result, schema: schema.slice(0, 257) },
            { ...context(pivot), columnLimit: 257 },
        ).schema.length,
        257,
    );
    assert.throws(
        () =>
            snapshotRemotePivotResult(
                { ...result, schema },
                { ...context(pivot), columnLimit: 4096 },
            ),
        /limit 4096/,
    );
});
