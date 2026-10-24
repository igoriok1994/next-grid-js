import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { HierarchyIndex, type InternalNode } from '../src/data/hierarchy/HierarchyIndex.ts';
import { HierarchyPathInterner, encodeHierarchyKey } from '../src/data/hierarchy/HierarchyKey.ts';
import { validateHierarchyMetadataBudget } from '../src/data/hierarchy/HierarchyMetadata.ts';
import {
    buildSequence,
    truncateSequence,
    sequenceEntries,
    sequenceEntriesFrom,
    sequenceAt,
    sequenceWeight,
    type WeightedSequence,
} from '../src/data/hierarchy/HierarchySequence.ts';

interface Row {
    id: string;
}
function group(
    handle: number,
    parentHandle: number | null,
    siblingIndex: number,
): InternalNode<Row> {
    return {
        handle,
        parentHandle,
        siblingIndex,
        segment: String(handle),
        kind: 'group',
        label: String(handle),
    };
}

describe('Sparse hierarchy rank feasibility', () => {
    test('rank revision ignores materialization, extent, payload eviction and hidden metadata', () => {
        const index = new HierarchyIndex<Row>([], { remote: true, rootCount: 2 });
        const revision = index.getRankVersion();
        index.commitPrepared(
            index.prepareChildren(
                null,
                [
                    { node: group(1, null, 0), childCount: 2 },
                    { node: group(2, null, 1), childCount: 0, childCountKind: 'estimated' },
                ],
                2,
            )!,
        );
        assert.equal(
            index.getRankVersion(),
            revision,
            'filling unit-weight holes changes no ranks',
        );
        index.commitPrepared(index.prepareExpansion(2, true)!);
        assert.equal(index.getRankVersion(), revision, 'empty expansion changes extent, not ranks');
        index.commitPrepared(
            index.prepareChildren(
                1,
                [
                    {
                        node: {
                            ...group(3, 1, 0),
                            kind: 'leaf',
                            rowId: 'a',
                            sourceIndex: 0,
                            data: { id: 'a' },
                        },
                    },
                ],
                2,
            )!,
        );
        assert.equal(index.getRankVersion(), revision, 'a collapsed branch hides child changes');
        index.commitPrepared(index.preparePayloadEviction([3])!);
        index.commitPrepared(index.preparePruneCollapsed(1)!);
        assert.equal(
            index.getRankVersion(),
            revision,
            'payload and collapsed metadata eviction preserve ranks',
        );
        index.commitPrepared(index.prepareExpansion(1, true)!);
        assert.equal(index.getRankVersion(), revision + 1);
        assert.equal(index.getRank(2), 3);
        index.commitPrepared(index.prepareChildren(1, [], 3)!);
        assert.equal(index.getRankVersion(), revision + 2);
        assert.equal(index.getRank(2), 4);
        index.destroy();
    });

    test('rank revision detects equal-total policy swaps but ignores changes below collapsed ancestors', () => {
        const index = new HierarchyIndex<Row>(
            [
                { node: group(1, null, 0), childCount: 2, expanded: true },
                { node: group(2, null, 1), childCount: 2 },
                { node: group(3, 2, 0), childCount: 2 },
            ],
            { remote: true },
        );
        const revision = index.getRankVersion();
        index.commitPrepared(index.prepareExpansion(3, true)!);
        assert.equal(index.getRankVersion(), revision);
        index.commitPrepared(index.prepareExpansion(3, false)!);
        const count = index.getVisibleCount();
        index.commitPrepared(index.prepareExpansionPolicy((node) => node.handle === 2)!);
        assert.equal(index.getVisibleCount(), count);
        assert.equal(index.getRank(2), 1);
        assert.equal(
            index.getRankVersion(),
            revision + 1,
            'equal total count does not imply equal ranks',
        );
        index.destroy();
    });

    test('extent-only toggle in 10000 siblings patches one ancestor path without changing rank count', () => {
        const index = new HierarchyIndex<Row>(
            Array.from({ length: 10000 }, (_, i) => ({
                node: group(i + 1, null, i),
                childCount: 0,
                childCountKind: i === 4999 ? ('estimated' as const) : ('final' as const),
            })),
            { remote: true },
        );
        assert.equal(index.getVisibleExtent(), 'final');
        const expanded = index.prepareExpansion(5000, true)!;
        assert.equal(expanded.visibleCount, 10000);
        assert.equal(expanded.projection.getVisibleExtent(), 'estimated');
        assert.equal(expanded.work.nodesVisited, 1);
        assert.ok(expanded.work.sequenceNodesCopied < 40);
        assert.equal(expanded.work.fullMapCopies, 0);
        assert.equal(index.getVisibleExtent(), 'final');
        index.commitPrepared(expanded);
        assert.equal(index.getVisibleExtent(), 'estimated');
        index.commitPrepared(index.prepareExpansion(5000, false)!);
        assert.equal(index.getVisibleExtent(), 'final');
        index.destroy();
    });

    test('visible extent tracks sparse descriptors and count-only refinement through unchanged ancestor weights', () => {
        const index = new HierarchyIndex<Row>(
            [
                { node: group(1, null, 0), childCount: 1, expanded: true },
                {
                    node: group(2, 1, 0),
                    childCount: 2,
                    childCountKind: 'estimated',
                    expanded: true,
                },
                {
                    node: {
                        ...group(3, 2, 0),
                        kind: 'leaf',
                        sourceIndex: 0,
                        rowId: 'c',
                        data: { id: 'c' },
                    },
                },
                { node: { ...group(4, null, 1), kind: 'leaf', sourceIndex: 1, rowId: 'root' } },
            ],
            { remote: true },
        );
        assert.equal(index.getVisibleCount(), 5);
        assert.equal(index.getVisibleExtent(), 'estimated');
        const known = index.prepareChildren(
            2,
            [
                {
                    node: {
                        ...group(5, 2, 1),
                        kind: 'leaf',
                        sourceIndex: 2,
                        rowId: 'd',
                        data: { id: 'd' },
                    },
                },
            ],
            2,
            'known',
        )!;
        assert.equal(known.projection.getVisibleCount(), 5);
        assert.equal(known.projection.getVisibleExtent(), 'known');
        assert.equal(index.getVisibleExtent(), 'estimated');
        index.commitPrepared(known);
        const final = index.prepareChildren(2, [], 2, 'final')!;
        assert.equal(final.projection.getVisibleExtent(), 'final');
        index.commitPrepared(final);
        assert.equal(index.getVisibleExtent(), 'final');
        index.commitPrepared(index.preparePayloadEviction([3, 5])!);
        assert.equal(index.getVisibleExtent(), 'final', 'payload eviction changes no ranks');
        index.destroy();
    });

    test('collapse hides descendant uncertainty, bulk restore preserves it and sparse pruning restores it on reveal', () => {
        const index = new HierarchyIndex<Row>(
            [
                { node: group(1, null, 0), childCount: 1, expanded: true },
                {
                    node: group(2, 1, 0),
                    childCount: 0,
                    childCountKind: 'estimated',
                    expanded: true,
                },
            ],
            { remote: true },
        );
        assert.equal(index.getVisibleExtent(), 'estimated');
        const collapsed = index.prepareExpansion(1, false)!;
        assert.equal(collapsed.projection.getVisibleExtent(), 'final');
        index.commitPrepared(collapsed);
        assert.equal(index.getVisibleExtent(), 'final');
        index.commitPrepared(index.prepareKnownExpansion(false)!);
        index.commitPrepared(index.prepareKnownExpansion(true)!);
        assert.equal(index.getVisibleExtent(), 'estimated');
        index.commitPrepared(index.prepareKnownExpansion(false)!);
        index.commitPrepared(index.preparePruneCollapsed(1)!);
        assert.equal(index.getVisibleExtent(), 'final');
        index.commitPrepared(index.prepareExpansion(1, true)!);
        assert.equal(index.getVisibleExtent(), 'estimated');
        assert.equal(index.getAt(1)?.kind, 'sparse');
        index.destroy();
    });

    test('unresolved root siblings are provisional even with a final advertised count and a grand total', () => {
        const index = new HierarchyIndex<Row>(
            [
                {
                    node: {
                        handle: 1,
                        parentHandle: null,
                        siblingIndex: 0,
                        segment: '',
                        kind: 'aggregate',
                        totalKind: 'grandTotal',
                    },
                },
            ],
            { remote: true, rootCount: 1000000, rootTotalHandle: 1 },
        );
        assert.equal(index.getVisibleCount(), 1000001);
        assert.equal(index.getVisibleExtent(), 'estimated');
        const empty = index.prepareChildren(null, [], 0, 'final', { truncate: true })!;
        assert.equal(empty.projection.getVisibleExtent(), 'final');
        index.commitPrepared(empty);
        assert.equal(index.getVisibleCount(), 1);
        index.destroy();
    });

    test('sparse prefix truncation keeps AVL balance/weights with logarithmic copies and no hole allocation', () => {
        const input = Array.from({ length: 4096 }, (_, i) => ({
            position: i * 17,
            handle: i + 1,
            weight: (i % 7) + 1,
        }));
        const root = buildSequence(input);
        const check = (node: WeightedSequence | null): number => {
            if (!node) return 0;
            const left = check(node.left);
            const right = check(node.right);
            assert.ok(Math.abs(left - right) <= 1);
            assert.equal(node.height, 1 + Math.max(left, right));
            return node.height;
        };
        for (const count of [0, 1, 16, 17, 18, 500, 9999, 30000, 68000, 1000000]) {
            const work = { copied: 0 };
            const next = truncateSequence(root, count, work);
            const kept = input.filter((entry) => entry.position < count);
            assert.deepEqual(
                [...sequenceEntries(next)].map(({ position, handle, weight }) => ({
                    position,
                    handle,
                    weight,
                })),
                kept,
            );
            assert.deepEqual(
                [...sequenceEntriesFrom(root, count)].map((entry) => entry.handle),
                input.filter((entry) => entry.position >= count).map((entry) => entry.handle),
            );
            assert.equal(
                sequenceWeight(next, count),
                count + kept.reduce((sum, entry) => sum + entry.weight - 1, 0),
            );
            assert.equal(sequenceAt(next, sequenceWeight(next, count), count), undefined);
            assert.ok(work.copied < 80);
            check(next);
        }
        assert.equal([...sequenceEntries(root)].length, 4096);
    });
    test('one incoming candidate stages a new branch and its group-total metadata atomically', () => {
        const index = new HierarchyIndex<Row>([], {
            remote: true,
            rootCount: 1,
            maxMetadataEntries: 5,
        });
        const total: InternalNode<Row> = {
            handle: 2,
            parentHandle: 1,
            siblingIndex: 0,
            segment: '',
            kind: 'aggregate',
            totalKind: 'groupTotal',
        };
        const candidate = index.prepareChildren(
            null,
            [{ node: group(1, null, 0), totalHandle: 2, childCount: 2, expanded: true }],
            1,
            'final',
            { totals: [total] },
        )!;
        assert.equal(index.getNode(1), undefined);
        assert.equal(index.getNode(2), undefined);
        assert.equal(candidate.projection.getVisibleCount(), 4);
        index.commitPrepared(candidate);
        assert.equal(index.getAt(3)?.kind, 'aggregate');
        assert.equal(index.getRank(2), 3);
        assert.equal(index.getMetadataCount(), 3);
        const before = index.getVersion();
        assert.throws(
            () =>
                index.prepareChildren(
                    null,
                    [{ node: group(3, null, 1), totalHandle: 4, childCount: 2 }],
                    2,
                    'final',
                    { totals: [{ ...total, handle: 4, parentHandle: 99 }] },
                ),
            /total|owner/,
        );
        assert.equal(index.getVersion(), before);
        assert.equal(index.getNode(3), undefined);
    });

    test('authoritative count shrink retires only excluded subtrees in one prepared candidate', () => {
        const index = new HierarchyIndex<Row>(
            [
                { node: group(1, null, 0), expanded: true, childCount: 20 },
                { node: group(2, 1, 1) },
                { node: group(3, 1, 10), expanded: true, childCount: 10 },
                { node: group(4, 3, 1) },
                { node: group(5, null, 1) },
            ],
            { remote: true },
        );
        const before = index.getVisibleCount();
        const next = index.prepareChildren(1, [], 5, 'final', { truncate: true })!;
        assert.equal(index.getVisibleCount(), before);
        assert.equal(index.getNode(4)?.handle, 4);
        assert.equal(next.projection.getVisibleCount(), 7);
        assert.equal(next.projection.getRank(3), undefined);
        assert.deepEqual(next.removedHandles?.slice().sort(), [3, 4]);
        index.commitPrepared(next);
        assert.equal(index.getNode(3), undefined);
        assert.equal(index.getNode(4), undefined);
        assert.equal(index.getRank(2), 2);
        assert.equal(index.getChildAt(1, 1)?.handle, 2);
        assert.equal(index.getChildAt(1, 2), undefined);
        assert.equal(index.getChildAt(null, 1)?.handle, 5);
        assert.equal(index.getRank(5), 6);
        index.commitPrepared(index.prepareChildren(1, [], 100, 'known')!);
        assert.equal(index.getVisibleCount(), 102);
        assert.equal(index.getNode(3), undefined);
        assert.equal(index.getChildExtent(1), 'known');
    });

    test('metadata limit no-op/increase/rejected shrink preserves accepted ranks and rechecks prepared work', () => {
        const index = new HierarchyIndex<Row>([{ node: group(1, null, 0), childCount: 100 }], {
            remote: true,
            maxMetadataEntries: 3,
        });
        const version = index.getVersion();
        assert.equal(index.getMetadataCount(), 2);
        assert.equal(index.setMetadataLimit(3), false);
        assert.throws(() => index.setMetadataLimit(1), /metadata.*budget/i);
        assert.equal(index.setMetadataLimit(8), true);
        const candidate = index.prepareChildren(1, [{ node: group(2, 1, 5) }], 100)!;
        assert.equal(index.setMetadataLimit(2), true);
        assert.throws(() => index.commitPrepared(candidate), /metadata.*budget/i);
        assert.equal(index.getVersion(), version);
        assert.equal(index.getNode(2), undefined);
        index.setMetadataLimit(8);
        index.commitPrepared(candidate);
        assert.equal(index.getNode(2)?.handle, 2);
        assert.throws(() => new HierarchyIndex<Row>([]).setMetadataLimit(10), /remote-only/);
    });
    test('shared interned prefixes and pending intent are budgeted before publication', () => {
        const paths = new HierarchyPathInterner();
        const branch = [encodeHierarchyKey('known')];
        const initial = paths.begin();
        const known = initial.intern(branch);
        initial.commit();
        paths.retain(known);
        const pending = paths.begin();
        const a = pending.intern([
            ...branch,
            encodeHierarchyKey('pending'),
            encodeHierarchyKey('A'),
        ]);
        const b = pending.intern([
            ...branch,
            encodeHierarchyKey('pending'),
            encodeHierarchyKey('B'),
        ]);
        assert.equal(pending.getCreatedCount(), 3);
        assert.equal(paths.getSize(), 1);
        const usage = {
            structuralAndSparse: 2,
            internedPathSegments: paths.getSize() + pending.getCreatedCount(),
            structuralPathSegments: 1,
        };
        assert.equal(validateHierarchyMetadataBudget(usage, 5), 5);
        assert.equal(
            validateHierarchyMetadataBudget({ ...usage, structuralAndSparse: 9_997 }),
            10_000,
        );
        assert.throws(
            () => validateHierarchyMetadataBudget({ ...usage, structuralAndSparse: 9_998 }),
            /metadata.*budget/i,
        );
        assert.throws(() => validateHierarchyMetadataBudget(usage, 4), /metadata.*budget/i);
        assert.equal(paths.getSize(), 1);
        pending.commit();
        paths.retain(a);
        paths.retain(b);
        assert.equal(paths.getSize(), 4);
        paths.release(a);
        paths.release(b);
        assert.equal(paths.getSize(), 1);
        assert.equal(
            validateHierarchyMetadataBudget({ ...usage, internedPathSegments: paths.getSize() }, 2),
            2,
        );
        paths.release(known);
        assert.equal(paths.getSize(), 0);
        assert.throws(
            () => validateHierarchyMetadataBudget({ ...usage, structuralPathSegments: 5 }, 100),
            /accounting/i,
        );
    });

    test('default budget accepts exactly 10000 structural entries and rejects 10001 atomically', () => {
        const nodes = Array.from({ length: 10_000 }, (_, index) => ({
            node: group(index + 1, null, index),
        }));
        const index = new HierarchyIndex<Row>(nodes, { remote: true });
        assert.equal(index.getMetadataCount(), 10_000);
        assert.throws(() => index.prepareChildren(null, [], 10_001), /metadata.*budget/i);
        assert.equal(index.getVisibleCount(), 10_000);
        assert.equal(index.getVersion(), 0);
    });

    test('known expand-all is a single snapshot command, not a policy for future discoveries', () => {
        const index = new HierarchyIndex<Row>([{ node: group(1, null, 0), childCount: 20 }], {
            remote: true,
        });
        const all = index.prepareKnownExpansion(true)!;
        assert.equal(index.getVisibleCount(), 1);
        const version = index.getVersion();
        assert.throws(
            () =>
                validateHierarchyMetadataBudget({
                    structuralAndSparse: index.getMetadataCount(),
                    internedPathSegments: 10_000,
                    structuralPathSegments: 0,
                }),
            /metadata.*budget/i,
        );
        assert.equal(index.getVersion(), version);
        assert.equal(index.isExpanded(1), false);
        index.commitPrepared(all);
        assert.equal(index.getVersion(), 1);
        assert.equal(index.getVisibleCount(), 21);
        index.commitPrepared(
            index.prepareChildren(1, [{ node: group(2, 1, 0), childCount: 20 }], 20)!,
        );
        assert.equal(index.isExpanded(2), false);
        assert.equal(index.getVisibleCount(), 21);
        assert.equal(index.getRank(2), 1);
        index.commitPrepared(index.prepareKnownExpansion(true)!);
        assert.equal(index.getVisibleCount(), 41);
        assert.equal(index.prepareKnownExpansion(true), null);
    });

    test('explicit pruning reclaims unneeded collapsed metadata and enables a rejected retry', () => {
        const index = new HierarchyIndex<Row>(
            [
                { node: group(1, null, 0), childCount: 3 },
                ...[2, 3, 4].map((handle, i) => ({ node: group(handle, 1, i) })),
                { node: group(5, null, 1), expanded: true, childCount: 10 },
            ],
            { remote: true, maxMetadataEntries: 6 },
        );
        assert.equal(index.getMetadataCount(), 6);
        const insert = (): ReturnType<typeof index.prepareChildren> =>
            index.prepareChildren(5, [{ node: group(6, 5, 4) }], 10);
        assert.throws(insert, /metadata.*budget/i);
        const before = index.getVisibleCount();
        const prune = index.preparePruneCollapsed(1)!;
        assert.equal(index.getNode(2)?.handle, 2);
        assert.equal(prune.projection.getRank(2), undefined);
        index.commitPrepared(prune);
        assert.equal(index.getNode(2), undefined);
        assert.equal(index.getVisibleCount(), before);
        assert.equal(index.getChildCount(1), 3);
        assert.equal(index.getMetadataCount(), 4);
        index.commitPrepared(insert()!);
        assert.equal(index.getMetadataCount(), 6);
        assert.equal(index.isExpanded(5), true);
        assert.equal(index.getVisibleCount(), before);
        assert.throws(() => index.preparePruneCollapsed(5), /collapsed/i);
    });

    test('pruning cannot discard expanded descendant weights hidden below a collapsed ancestor', () => {
        const index = new HierarchyIndex<Row>(
            [
                { node: group(1, null, 0), childCount: 1 },
                { node: group(2, 1, 0), expanded: true, childCount: 100 },
            ],
            { remote: true },
        );
        const metadata = index.getMetadataCount();
        assert.throws(() => index.preparePruneCollapsed(1), /expanded.*metadata/i);
        assert.equal(index.getMetadataCount(), metadata);
        assert.equal(index.isExpanded(2), true);
        index.commitPrepared(index.prepareExpansion(1, true)!);
        assert.equal(index.getVisibleCount(), 102);
    });

    test('two million advertised children need two sparse spans, not two million records', () => {
        const index = new HierarchyIndex<Row>(
            [
                { node: group(1, null, 0), expanded: true, childCount: 1_000_000 },
                { node: group(2, null, 1), expanded: true, childCount: 1_000_000 },
            ],
            { remote: true },
        );
        assert.equal(index.getVisibleCount(), 2_000_002);
        assert.equal(index.getMetadataCount(), 4);
        assert.deepEqual(index.getAt(1), {
            kind: 'sparse',
            parentHandle: 1,
            siblingIndex: 0,
            availability: 'idle',
        });
        assert.equal(index.getRank(2), 1_000_001);
        const insert = index.prepareChildren(
            1,
            [{ node: group(3, 1, 42), expanded: true, childCount: 3, childCountKind: 'estimated' }],
            1_000_000,
        )!;
        assert.equal(index.getRank(3), undefined);
        assert.equal(insert.projection.getRank(3), 43);
        index.commitPrepared(insert);
        assert.equal(index.getVisibleCount(), 2_000_005);
        assert.equal(index.getRank(2), 1_000_004);
        assert.equal(index.getChildExtent(3), 'estimated');
        assert.ok(index.getMetadataCount() <= 7);
        const loaded: InternalNode<Row> = {
            handle: 4,
            parentHandle: 3,
            siblingIndex: 0,
            segment: '4',
            kind: 'leaf',
            data: { id: '4' },
            sourceIndex: 0,
            rowId: '4',
        };
        index.commitPrepared(index.prepareChildren(3, [{ node: loaded }], 3)!);
        const rank = index.getRank(4);
        const count = index.getVisibleCount();
        const metadata = index.getMetadataCount();
        index.commitPrepared(index.preparePayloadEviction([4])!);
        assert.equal(index.getVisibleCount(), count);
        assert.equal(index.getRank(4), rank);
        assert.equal(index.getChildCount(3), 3);
        assert.equal(index.getMetadataCount(), metadata);
        const unloaded = index.getNode(4);
        if (unloaded?.kind !== 'leaf') assert.fail('Expected accepted leaf structure');
        assert.equal(unloaded.data, undefined);
        index.commitPrepared(index.prepareChildren(3, [], 5, 'known')!);
        assert.equal(index.getChildCount(3), 5);
        assert.equal(index.getChildExtent(3), 'known');
        assert.equal(index.getRank(4), rank);
        assert.equal(index.getRank(2), 1_000_006);
    });

    test('metadata budget is enforced before publication, including visible demand and count spans', () => {
        const index = new HierarchyIndex<Row>(
            [{ node: group(1, null, 0), expanded: true, childCount: 10_000 }],
            { remote: true, maxMetadataEntries: 4 },
        );
        assert.equal(index.getMetadataCount(), 2);
        const first = index.prepareChildren(1, [{ node: group(2, 1, 1) }], 10_000)!;
        index.commitPrepared(first);
        assert.equal(index.getMetadataCount(), 4);
        const version = index.getVersion();
        const count = index.getVisibleCount();
        assert.throws(
            () => index.prepareChildren(1, [{ node: group(3, 1, 3) }], 10_000),
            /metadata.*budget/i,
        );
        assert.equal(index.getVersion(), version);
        assert.equal(index.getVisibleCount(), count);
        assert.equal(index.getNode(3), undefined);
        assert.equal(index.getMetadataCount(), 4);
        assert.throws(
            () => index.prepareChildren(1, [{ node: group(9, 1, 1) }], 10_000),
            /position|identity/i,
        );
        assert.throws(() => index.prepareChildren(1, [], 1), /count|known/i);
    });
});
