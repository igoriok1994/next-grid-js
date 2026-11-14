import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HierarchyIndex, type HierarchyIndexEntry } from '../src/data/hierarchy/HierarchyIndex.ts';
import { encodeHierarchyKey } from '../src/data/hierarchy/HierarchyKey.ts';
import {
    preparePinnedTotals,
    excludePinnedTotals,
    normalizePinnedTotals,
    type PinnedTotalNode,
    type PinnedTotalsInput,
} from '../src/data/hierarchy/PinnedTotalsProjection.ts';
import { createPaginationProjection } from '../src/data/client/ClientSidePagination.ts';
import {
    PinnedTotalsRanks,
    PinnedTotalsRowGeometry,
} from '../src/rendering/PinnedTotalsRowGeometry.ts';
import { RowHeightIndex } from '../src/model/RowHeightIndex.ts';

function fixture(): {
    index: HierarchyIndex<object>;
    readTotal: PinnedTotalsInput<object>['readTotal'];
} {
    const entries: HierarchyIndexEntry<object>[] = [
        {
            node: {
                kind: 'group',
                handle: 1,
                parentHandle: null,
                siblingIndex: 0,
                segment: 'a',
                label: 'A',
            },
            expanded: true,
            childCount: 2,
            totalHandle: 4,
        },
        {
            node: {
                kind: 'leaf',
                handle: 2,
                parentHandle: 1,
                siblingIndex: 0,
                segment: '2',
                sourceIndex: 0,
                rowId: '2',
                data: {},
            },
        },
        {
            node: {
                kind: 'leaf',
                handle: 3,
                parentHandle: 1,
                siblingIndex: 1,
                segment: '3',
                sourceIndex: 1,
                rowId: '3',
                data: {},
            },
        },
        {
            node: {
                kind: 'aggregate',
                totalKind: 'groupTotal',
                handle: 4,
                parentHandle: 1,
                siblingIndex: 2,
                segment: 'total-a',
            },
        },
        {
            node: {
                kind: 'group',
                handle: 5,
                parentHandle: null,
                siblingIndex: 1,
                segment: 'b',
                label: 'B',
            },
            expanded: true,
            childCount: 1,
            totalHandle: 7,
        },
        {
            node: {
                kind: 'leaf',
                handle: 6,
                parentHandle: 5,
                siblingIndex: 0,
                segment: '6',
                sourceIndex: 2,
                rowId: '6',
                data: {},
            },
        },
        {
            node: {
                kind: 'aggregate',
                totalKind: 'groupTotal',
                handle: 7,
                parentHandle: 5,
                siblingIndex: 1,
                segment: 'total-b',
            },
        },
        {
            node: {
                kind: 'aggregate',
                totalKind: 'grandTotal',
                handle: 9,
                parentHandle: null,
                siblingIndex: 0,
                segment: 'grand',
            },
        },
    ];
    const index = new HierarchyIndex(entries, {
        remote: true,
        rootTotalHandle: 9,
        rowHeights: { estimate: 13.5, minHeight: 8, maxHeight: 100000 },
    });
    const readTotal: PinnedTotalsInput<object>['readTotal'] = ({ node, rank }) => ({
        complete: true,
        node: {
            kind: 'aggregate',
            totalKind: node.totalKind,
            nodeId: String(node.handle),
            revision: index.getVersion(),
            displayIndex: rank,
            level: 1,
            availability: 'loaded',
            parent: null,
            values: { sum: node.handle },
            key: {
                mode: 'group',
                kind: node.totalKind,
                columns: ['g'],
                path:
                    node.totalKind === 'grandTotal'
                        ? []
                        : [encodeHierarchyKey(node.handle === 4 ? 'a' : 'b')],
            },
        },
    });
    return { index, readTotal };
}

test('WP5 totals eligibility precedes paging and sparse move preserves rank and pixels', () => {
    const { index, readTotal } = fixture();
    const projection = preparePinnedTotals({
        source: index,
        readTotal,
        options: { group: 'top', grand: 'bottom', placement: 'move' },
    });
    assert.equal(projection.top.length, 2);
    assert.equal(projection.bottom.length, 1);
    assert.deepEqual(projection.excludedRanks, [3, 6, 7]);
    const body = excludePinnedTotals(index, projection.excludedRanks);
    assert.equal(body.getVisibleCount(), 5);
    assert.deepEqual(
        Array.from({ length: 5 }, (_, rank) => body.getAt(rank)!.handle),
        [1, 2, 3, 5, 6],
    );
    assert.equal(body.getRank(4), undefined);
    assert.equal(body.getRank(5), 3);
    const geometry = body.rowGeometry!;
    assert.equal(geometry.dataCount, 5);
    assert.equal(geometry.totalHeight, 67.5);
    for (let slot = 0; slot < 5; slot++) {
        assert.equal(geometry.offsetOf(slot), slot * 13.5);
        assert.equal(geometry.slotAt(slot * 13.5), slot);
    }
    assert.equal(geometry.slotAt(geometry.totalHeight), null);
    assert.equal(
        createPaginationProjection(body.getVisibleCount(), { enabled: true, page: 2, pageSize: 2 })
            .windowLength,
        1,
    );
    assert.equal(index.getVisibleCount(), 8);
    const copy = preparePinnedTotals({
        source: index,
        readTotal,
        options: { group: 'top', placement: 'copy' },
    });
    assert.deepEqual(copy.excludedRanks, []);
    assert.equal(excludePinnedTotals(index, copy.excludedRanks), index);
    const collapse = index.prepareExpansion(1, false)!;
    const next = preparePinnedTotals({
        source: collapse.projection,
        readTotal,
        options: { group: 'top', placement: 'move' },
    });
    assert.equal(next.top.length, 1);
    assert.equal(next.top[0].handle, 7);
    index.commitPrepared(collapse);
    assert.throws(() => body.getAt(0), /stale/i);
    index.destroy();
});

test('WP5 totals share supplied capacity, reject duplicates and do not move incomplete server facts', () => {
    const { index, readTotal } = fixture();
    const options = { group: 'top' as const, grand: 'bottom' as const, placement: 'move' as const };
    assert.throws(
        () =>
            preparePinnedTotals({
                source: index,
                readTotal,
                options,
                suppliedCounts: { top: 99, bottom: 0 },
            }),
        /100/,
    );
    const partial: PinnedTotalsInput<object>['readTotal'] = (entry) => ({
        ...readTotal(entry)!,
        complete: entry.node.handle !== 7,
    });
    const result = preparePinnedTotals({
        source: index,
        readTotal: partial,
        options,
        suppliedCounts: { top: 99, bottom: 0 },
    });
    assert.equal(result.top.length, 1);
    assert.deepEqual(result.excludedRanks, [3, 7]);
    assert.equal(excludePinnedTotals(index, result.excludedRanks).getRank(7), 5);
    const first = readTotal({
        node: index.getNode(4)! as Extract<
            NonNullable<ReturnType<typeof index.getNode>>,
            { kind: 'aggregate' }
        >,
        rank: 3,
    })!;
    assert.throws(
        () =>
            preparePinnedTotals({
                source: index,
                options,
                readTotal: (entry) => ({
                    ...readTotal(entry)!,
                    node: { ...first.node, displayIndex: entry.rank } as PinnedTotalNode<object>,
                }),
            }),
        /duplicate/i,
    );
    index.destroy();
});

test('WP5 totals disabled path reads no hierarchy and settings reject getters', () => {
    const { index, readTotal } = fixture();
    const source = new Proxy(index, {
        get(): never {
            throw new Error('Unexpected disabled source read');
        },
    });
    const empty = preparePinnedTotals({ source, readTotal, options: false });
    assert.deepEqual(empty.excludedRanks, []);
    assert.equal(preparePinnedTotals({ source, readTotal, options: false }), empty);
    let reads = 0;
    const accessor = {
        get placement(): string {
            reads++;
            return 'copy';
        },
    };
    for (const value of [
        accessor,
        null,
        { placement: 'bad' },
        { placement: 'copy', group: 'body' },
        { placement: 'copy', extra: true },
    ])
        assert.throws(() => normalizePinnedTotals(value), /pinned totals/i);
    assert.equal(reads, 0);
    index.destroy();
});

test('WP5 totals prepare snapshots values and rejects changed source and late invalid aggregate', () => {
    const { index, readTotal } = fixture();
    const values = { sum: 42 };
    const options = { group: 'top' as const, placement: 'copy' as const };
    const result = preparePinnedTotals({
        source: index,
        options,
        readTotal: (entry) => ({
            ...readTotal(entry)!,
            node: { ...readTotal(entry)!.node, values },
        }),
    });
    values.sum = 99;
    assert.equal(result.top[0].node.values.sum, 42);
    assert.equal(Object.isFrozen(result.top[0].node.values), true);
    assert.throws(
        () =>
            preparePinnedTotals({
                source: index,
                options,
                readTotal: (entry) => ({
                    ...readTotal(entry)!,
                    node: {
                        ...readTotal(entry)!.node,
                        values: { sum: entry.node.handle === 7 ? NaN : 1 },
                    },
                }),
            }),
        /aggregate value/,
    );
    assert.equal(index.getVisibleCount(), 8);
    assert.throws(
        () =>
            preparePinnedTotals({
                source: index,
                options,
                readTotal: (entry) => {
                    const fact = readTotal(entry);
                    index.commitPrepared(index.prepareExpansion(1, false)!);
                    return fact;
                },
            }),
        /stale/i,
    );
    index.destroy();
});

test('WP5 totals numeric projection retains unequal fractional offsets and consecutive removals', () => {
    let base = new RowHeightIndex(6, 13.5, 8, 1000);
    for (const [rank, height] of [8, 40, 13.5, 100, 47.5, 26].entries())
        base = base.withHeight(rank, height);
    const ranks = new PinnedTotalsRanks(6, [1, 3, 5]);
    const geometry = new PinnedTotalsRowGeometry(base, ranks);
    assert.equal(geometry.totalHeight, 69);
    assert.deepEqual(
        [0, 1, 2].map((slot) => geometry.offsetOf(slot)),
        [0, 8, 21.5],
    );
    assert.deepEqual(
        [0, 7.99, 8, 21.5, 68.99, 69].map((offset) => geometry.slotAt(offset)),
        [0, 0, 1, 2, 2, null],
    );
    assert.equal(ranks.toSource(2), 4);
    assert.equal(ranks.fromSource(4), 2);
    assert.equal(ranks.fromSource(3), undefined);
    const empty = new PinnedTotalsRowGeometry(base, new PinnedTotalsRanks(6, [0, 1, 2, 3, 4, 5]));
    assert.equal(empty.totalHeight, 0);
    assert.equal(empty.slotAt(0), null);
    assert.throws(() => geometry.offsetOf(3));
    for (const invalid of [[2, 1], [1, 1], [-1], [6]])
        assert.throws(() => new PinnedTotalsRanks(6, invalid));
});
