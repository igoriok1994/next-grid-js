import assert from 'node:assert/strict';
import { test } from 'node:test';
import { RemoteBlockStore } from '../src/data/remote/RemoteBlockStore.ts';
import type { RemoteRowsResult } from '../src/data/remote/RemoteTypes';
import type { RemoteRowsRequest } from '../src/data/remote/RemoteTypes';
import { encodeHierarchyKey } from '../src/data/hierarchy/HierarchyKey.ts';
import {
    snapshotRemoteHierarchyResult,
    validateRemoteHierarchyRequest,
    getRemoteAggregateValue,
} from '../src/data/remote/RemoteHierarchyValidation.ts';
import type {
    RemoteAggregateSnapshot,
    RemoteHierarchyNode,
} from '../src/data/remote/RemoteHierarchyTypes';
import {
    snapshotRemoteQuery,
    remoteProcessingQueryKey,
} from '../src/data/remote/RemoteValidation.ts';

interface Row {
    id: string;
}

function request(path: readonly string[] = []): Readonly<RemoteRowsRequest> {
    return {
        sort: [],
        filters: {},
        quickFilter: '',
        groupKeys: path,
        rowGroupCols: ['region'],
        valueCols: [{ colId: 'amount', aggFunc: 'sum' }],
        aggregationScope: 'filtered',
        groupTotals: true,
        grandTotal: true,
        startRow: 0,
        endRow: 2,
        generation: 1,
        requestId: 1,
        signal: new AbortController().signal,
    };
}
function group(
    key: unknown = 'north',
): Readonly<Extract<RemoteHierarchyNode<Row>, { kind: 'group' }>> {
    return {
        kind: 'group',
        key: encodeHierarchyKey(key),
        label: 'North',
        childCount: { kind: 'estimated', count: 1_000_000 },
    };
}

test('hierarchy envelope snapshots typed keys/counts without converting descriptors to data', () => {
    const input = {
        startRow: 0,
        nodes: [group(1), group('1')],
        rowCount: { kind: 'final', count: 2 },
    };
    const result = snapshotRemoteHierarchyResult<Row>(input, request());
    assert.equal(result.nodes.length, 2);
    assert.notEqual(
        result.nodes[0].kind === 'group' && result.nodes[0].key,
        result.nodes[1].kind === 'group' && result.nodes[1].key,
    );
    assert.ok(Object.isFrozen(result.nodes));
    assert.ok(Object.isFrozen(result.nodes[0]));
    input.nodes.length = 0;
    assert.equal(result.nodes.length, 2);
    const data: Row = { id: 'real' };
    const leaf = snapshotRemoteHierarchyResult<Row>(
        { startRow: 0, nodes: [{ kind: 'leaf', data }], rowCount: { kind: 'final', count: 1 } },
        request([encodeHierarchyKey(1)]),
    );
    assert.equal(leaf.nodes[0].kind === 'leaf' && leaf.nodes[0].data, data);
});

test('hierarchy response rejects malformed/mixed/sparse descriptors and sibling collisions', () => {
    for (const input of [
        { startRow: 0, nodes: [group(), group()], rowCount: { kind: 'final', count: 2 } },
        { startRow: 0, nodes: [group(), undefined] },
        { startRow: 0, nodes: new Array(2) },
        { startRow: 0, nodes: [group()], rows: [] },
        { startRow: 1, nodes: [group(), group(1)] },
        { startRow: 0, nodes: [{ ...group(), key: '["number",1.0]' }, group(2)] },
        {
            startRow: 0,
            nodes: [{ ...group(), childCount: { kind: 'final', count: -1 } }, group(2)],
        },
        { startRow: 0, nodes: [{ kind: 'leaf', data: { id: 'fake group' } }, group(2)] },
        { startRow: 0, nodes: [{ ...group(), label: 1 }, group(2)] },
    ])
        assert.throws(
            () => snapshotRemoteHierarchyResult<Row>(input, request()),
            /remote|hierarchy|count/i,
        );
    assert.throws(
        () =>
            snapshotRemoteHierarchyResult(
                { startRow: 0, nodes: [group()], rowCount: { kind: 'final', count: 1 } },
                request([encodeHierarchyKey('north')]),
            ),
        /group/,
    );
});

test('aggregate snapshots are authoritative, incomplete/missing values unavailable and conflicts rejected', () => {
    const aggregate = { revision: 'opaque:1', status: 'complete', values: { amount: 100 } };
    const envelope = { startRow: 0, nodes: [group(), group(1)], parentAggregate: aggregate };
    const accepted = snapshotRemoteHierarchyResult(envelope, request()).parentAggregate!;
    aggregate.values.amount = 200;
    assert.equal(getRemoteAggregateValue(accepted, 'amount'), 100);
    assert.equal(getRemoteAggregateValue(accepted, 'missing'), undefined);
    assert.equal(getRemoteAggregateValue({ ...accepted, status: 'partial' }, 'amount'), undefined);
    assert.equal(getRemoteAggregateValue(undefined, 'amount'), undefined);
    assert.throws(
        () => snapshotRemoteHierarchyResult(envelope, request(), accepted),
        /Conflicting.*refresh/,
    );
    assert.throws(
        () =>
            snapshotRemoteHierarchyResult(
                { ...envelope, parentAggregate: { ...aggregate, revision: 'opaque:2' } },
                request(),
                accepted,
            ),
        /Conflicting/,
    );
    for (const invalid of [
        { ...aggregate, revision: '' },
        { ...aggregate, status: 'unknown' },
        { ...aggregate, values: { unrequested: 1 } },
        { ...aggregate, values: { amount: Infinity } },
        { ...aggregate, values: { amount: {} } },
    ])
        assert.throws(
            () =>
                snapshotRemoteHierarchyResult({ ...envelope, parentAggregate: invalid }, request()),
            /aggregate/i,
        );
    const missing = snapshotRemoteHierarchyResult(
        { startRow: 0, nodes: [group(), group(1)] },
        request(),
        accepted,
    );
    assert.equal(missing.parentAggregate, undefined);
});

test('hierarchical query snapshots include scope/totals and validate canonical routes and names', () => {
    const original = request();
    validateRemoteHierarchyRequest(original);
    assert.equal(snapshotRemoteQuery(original).aggregationScope, 'filtered');
    for (const changed of [
        { aggregationScope: 'all' as const },
        { groupTotals: false },
        { grandTotal: false },
    ])
        assert.notEqual(
            remoteProcessingQueryKey(original),
            remoteProcessingQueryKey({ ...original, ...changed }),
        );
    assert.throws(
        () => validateRemoteHierarchyRequest({ ...original, groupKeys: ['north'] }),
        /encoding/,
    );
    const custom = { ...original, valueCols: [{ colId: 'amount', aggFunc: 'weighted' }] };
    assert.throws(() => validateRemoteHierarchyRequest(custom), /Unknown remote aggregate/);
    validateRemoteHierarchyRequest(custom, new Set(['weighted']));
    assert.throws(
        () => snapshotRemoteQuery({ ...original, aggregationScope: 'bogus' as never }),
        /Scope/,
    );
    assert.throws(() => snapshotRemoteQuery({ ...original, grandTotal: 1 as never }), /grandTotal/);
});

test('same-revision aggregate completeness may improve but a late partial block never downgrades complete totals', () => {
    const partial: RemoteAggregateSnapshot = {
        revision: 'r1',
        status: 'partial',
        values: { amount: 7 },
    };
    const complete = snapshotRemoteHierarchyResult(
        {
            startRow: 0,
            nodes: [group(), group(1)],
            parentAggregate: { revision: 'r1', status: 'complete', values: { amount: 100 } },
        },
        request(),
        partial,
    ).parentAggregate!;
    assert.equal(getRemoteAggregateValue(complete, 'amount'), 100);
    const later = snapshotRemoteHierarchyResult(
        { startRow: 0, nodes: [group(), group(1)], parentAggregate: partial },
        request(),
        complete,
    );
    assert.equal(later.parentAggregate, complete);
});

async function flush(): Promise<void> {
    await Promise.resolve();
    await Promise.resolve();
}

test('flat stores reject mixed rows/nodes before invoking leaf identity', async () => {
    let identities = 0;
    const mixed = {
        startRow: 0,
        rows: [{ id: '1' }],
        nodes: [],
        rowCount: { kind: 'final' as const, count: 1 },
    };
    const store = new RemoteBlockStore<Row>({
        datasource: {
            getRows: async (): Promise<RemoteRowsResult<Row>> =>
                mixed as unknown as RemoteRowsResult<Row>,
        },
        initialRowCount: { kind: 'known', count: 10 },
        blockSize: 1,
        prefetchBlocks: 0,
        retryCount: 0,
        getRowId: (row): string => {
            identities++;
            return row.id;
        },
    });
    store.setRange(0, 0);
    await flush();
    assert.equal(identities, 0);
    assert.equal(store.getRow(0), undefined);
    assert.equal(store.getRowCount().count, 10);
    assert.equal(store.getRowStatus(0), 'error');
    store.destroy();
});

test('staged structural validation fails before publishing payload/count/IDs', async () => {
    let prepared = 0;
    const options = {
        datasource: {
            getRows: async (): Promise<RemoteRowsResult<Row>> => ({
                startRow: 0,
                rows: [{ id: '1' }],
                rowCount: { kind: 'final', count: 1 },
            }),
        },
        initialRowCount: { kind: 'known' as const, count: 10 },
        blockSize: 1,
        prefetchBlocks: 0,
        retryCount: 0,
        getRowId: (row: Row): string => row.id,
        prepareAcceptance: (): (() => void) => {
            prepared++;
            throw new Error('metadata limit');
        },
    };
    const store = new RemoteBlockStore<Row>(options);
    store.setRange(0, 0);
    await flush();
    assert.equal(prepared, 1);
    assert.equal(store.getSnapshot().loadedRows, 0);
    assert.equal(store.getRowCount().count, 10);
    assert.equal(store.getSourceIndexById('1'), undefined);
    assert.match(store.getSnapshot().blocks[0].error ?? '', /metadata limit/);
    store.destroy();
});

test('staging follows identity validation and reentrant generation changes discard its commit', async () => {
    let commits = 0;
    let identities = 0;
    const store = new RemoteBlockStore<Row>({
        datasource: {
            getRows: async (): Promise<RemoteRowsResult<Row>> => ({
                startRow: 0,
                rows: [{ id: '1' }],
            }),
        },
        initialRowCount: { kind: 'known', count: 1 },
        blockSize: 1,
        prefetchBlocks: 0,
        retryCount: 0,
        getRowId: (row): string => {
            identities++;
            return row.id;
        },
        prepareAcceptance: (_result, _request, count): (() => void) => {
            assert.equal(identities, 1);
            assert.equal(count.count, 1);
            assert.equal(store.getSnapshot().loadedRows, 0);
            store.refresh();
            return (): void => {
                commits++;
            };
        },
    });
    store.setRange(0, 0);
    await flush();
    assert.equal(commits, 0);
    assert.equal(store.getSnapshot().loadedRows, 0);
    store.destroy();
});

test('conflicting aggregate from another block cannot replace accepted totals, payload or count', async () => {
    let accepted: Readonly<RemoteAggregateSnapshot> | undefined;
    const responses: {
        request: Readonly<RemoteRowsRequest>;
        resolve: (result: RemoteRowsResult<RemoteHierarchyNode<Row>>) => void;
    }[] = [];
    const aggregates = new Map<number, object>();
    let leafIdentities = 0;
    const store = new RemoteBlockStore<RemoteHierarchyNode<Row>>({
        datasource: {
            getRows: (input): Promise<RemoteRowsResult<RemoteHierarchyNode<Row>>> =>
                new Promise((resolve) => responses.push({ request: input, resolve })),
        },
        rowGroupCols: ['region'],
        valueCols: [{ colId: 'amount', aggFunc: 'sum' }],
        initialRowCount: { kind: 'known', count: 20 },
        blockSize: 1,
        maxBlocks: 2,
        prefetchBlocks: 0,
        retryCount: 0,
        prepareAcceptance: (result, input): (() => void) => {
            const candidate = snapshotRemoteHierarchyResult<Row>(
                {
                    startRow: result.startRow,
                    nodes: result.rows,
                    rowCount: result.rowCount,
                    parentAggregate: aggregates.get(input.startRow),
                },
                input,
                accepted,
            );
            return (): void => {
                accepted = candidate.parentAggregate;
            };
        },
        getRowId: (node, index): string => {
            if (node.kind === 'group') return `branch:${node.key}`;
            leafIdentities++;
            return `${index}:${node.data.id}`;
        },
    });
    store.setRange(0, 1);
    aggregates.set(0, { revision: 'r1', status: 'complete', values: { amount: 100 } });
    responses[0].resolve({ startRow: 0, rows: [group()], rowCount: { kind: 'known', count: 20 } });
    await flush();
    assert.equal(getRemoteAggregateValue(accepted, 'amount'), 100);
    aggregates.set(1, { revision: 'r2', status: 'complete', values: { amount: 200 } });
    responses[1].resolve({ startRow: 1, rows: [group(1)], rowCount: { kind: 'final', count: 2 } });
    await flush();
    assert.equal(store.getSnapshot().loadedRows, 1);
    assert.equal(store.getRowCount().count, 20);
    assert.equal(store.getRow(0)?.kind, 'group');
    assert.equal(store.getRow(1), undefined);
    assert.equal(getRemoteAggregateValue(accepted, 'amount'), 100);
    assert.match(
        store.getSnapshot().blocks.find((block) => block.startRow === 1)?.error ?? '',
        /Conflicting/,
    );
    store.destroy();
    assert.equal(leafIdentities, 0);
    assert.equal(responses.length, 2);
});

test('descriptor projection executes only on current delivery and before leaf preparation', async () => {
    const pending: ((value: RemoteRowsResult<Row>) => void)[] = [];
    let projected = 0;
    let ids = 0;
    const options = {
        datasource: {
            getRows: (): Promise<RemoteRowsResult<Row>> =>
                new Promise((resolve) => pending.push(resolve)),
        },
        initialRowCount: { kind: 'known' as const, count: 1 },
        blockSize: 1,
        prefetchBlocks: 0,
        retryCount: 0,
        getRowId: (row: Row): string => {
            ids++;
            return row.id;
        },
        projectResponse: (
            value: unknown,
            input: Readonly<RemoteRowsRequest>,
        ): { startRow: number; rows: Row[] } => {
            projected++;
            const decoded = snapshotRemoteHierarchyResult<Row>(value, {
                ...input,
                rowGroupCols: ['region'],
                groupKeys: [encodeHierarchyKey('north')],
            });
            return {
                startRow: decoded.startRow,
                rows: decoded.nodes.map((node) => {
                    if (node.kind !== 'leaf') throw new Error('leaf expected');
                    return node.data;
                }),
            };
        },
    };
    const store = new RemoteBlockStore<Row>(options);
    store.setRange(0, 0);
    store.refresh();
    const result: RemoteRowsResult<Row> = {
        startRow: 0,
        nodes: [{ kind: 'leaf', data: { id: 'real' } }],
    };
    pending[0](result);
    await flush();
    assert.equal(projected, 0);
    store.setRange(0, 0);
    pending[1](result);
    await flush();
    assert.equal(projected, 1);
    assert.equal(ids, 1);
    assert.equal(store.getRow(0)?.id, 'real');
    assert.throws(() => store.releaseCachedBlock(0), /demanded/);
    store.setRanges([]);
    assert.equal(store.releaseCachedBlock(0), true);
    assert.equal(store.getSourceIndexById('real'), undefined);
    assert.equal(store.getRowCount().count, 1);
    assert.equal(store.releaseCachedBlock(0), false);
    store.destroy();
});
