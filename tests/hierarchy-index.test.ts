import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import * as indexModule from '../src/data/hierarchy/HierarchyIndex.ts';
import type { InternalNode, HierarchyIndex } from '../src/data/hierarchy/HierarchyIndex.ts';
import { createHierarchyRankInventory } from './fixtures/hierarchyRows.ts';

interface Row {
    id: string;
}
function node(
    handle: number,
    parentHandle: number | null,
    siblingIndex: number,
    kind: 'group' | 'leaf' | 'aggregate' = 'group',
): InternalNode<Row> {
    const base = { handle, parentHandle, siblingIndex, segment: String(handle) };
    if (kind === 'leaf')
        return {
            ...base,
            kind,
            data: { id: String(handle) },
            sourceIndex: handle,
            rowId: String(handle),
        };
    if (kind === 'aggregate') return { ...base, kind, totalKind: 'groupTotal' };
    return { ...base, kind, label: String(handle) };
}
function create(): HierarchyIndex<Row> {
    return new indexModule.HierarchyIndex<Row>([
        { node: node(1, null, 0), expanded: true, childCount: 2, totalHandle: 4 },
        { node: node(2, 1, 0, 'leaf') },
        { node: node(3, 1, 1, 'leaf') },
        { node: node(4, 1, 2, 'aggregate') },
        { node: node(5, null, 1), childCount: 0 },
    ]);
}
function sequence(index: HierarchyIndex<Row>): number[] {
    return Array.from({ length: index.getVisibleCount() }, (_, rank) => index.getAt(rank)!.handle!);
}

describe('Hierarchy weighted rank index', () => {
    test('WP5 supplied total enumeration skips sparse leaves and follows prepared expansion', () => {
        const index = create();
        assert.equal(typeof index.getVisibleTotals, 'function');
        assert.deepEqual(
            [...index.getVisibleTotals!()].map(({ node, rank }) => [node.handle, rank]),
            [[4, 3]],
        );
        const collapse = index.prepareExpansion(1, false)!;
        assert.deepEqual([...collapse.projection.getVisibleTotals!()], []);
        assert.equal([...index.getVisibleTotals!()].length, 1);
        index.commitPrepared(collapse);
        assert.throws(() => [...collapse.projection.getVisibleTotals!()], /stale/i);
        const expand = index.prepareExpansion(1, true)!;
        assert.deepEqual(
            [...expand.projection.getVisibleTotals!()].map(({ node, rank }) => [node.handle, rank]),
            [[4, 3]],
        );
        index.commitPrepared(expand);
        index.destroy();
    });

    test('WP5 supplied total enumeration does not visit an advertised billion leaf slots', () => {
        const index = new indexModule.HierarchyIndex<Row>(
            [
                {
                    node: node(1, null, 0),
                    expanded: true,
                    childCount: 1_000_000_000,
                    totalHandle: 4,
                },
                { node: node(2, 1, 0, 'leaf') },
                { node: node(4, 1, 1_000_000_000, 'aggregate') },
            ],
            { remote: true },
        );
        assert.equal(typeof index.getVisibleTotals, 'function');
        assert.deepEqual(
            [...index.getVisibleTotals!()].map(({ node, rank }) => [node.handle, rank]),
            [[4, 1_000_000_001]],
        );
        index.destroy();
    });

    test('WP5 supplied total enumeration includes appended client grand totals without leaf scans', () => {
        const index = new indexModule.HierarchyIndex<Row>([
            { node: node(1, null, 0), expanded: true, childCount: 1, totalHandle: 3 },
            { node: node(2, 1, 0, 'leaf') },
            { node: node(3, 1, 1, 'aggregate') },
            {
                node: {
                    kind: 'aggregate',
                    totalKind: 'grandTotal',
                    handle: 4,
                    parentHandle: null,
                    siblingIndex: 1,
                    segment: 'grand',
                },
            },
        ]);
        assert.deepEqual(
            [...index.getVisibleTotals()].map(({ node, rank }) => [node.handle, rank]),
            [
                [3, 2],
                [4, 3],
            ],
        );
        index.destroy();
    });

    test('constructing leaf-heavy inventories does not filter empty sibling lists per data node', () => {
        const entries = [
            { node: node(1, null, 0), expanded: true, childCount: 1000 },
            ...Array.from({ length: 1000 }, (_, index) => ({
                node: node(index + 2, 1, index, 'leaf'),
            })),
        ];
        const descriptor = Object.getOwnPropertyDescriptor(Array.prototype, 'filter')!;
        const original = Array.prototype.filter;
        let emptyFilters = 0;
        let index: HierarchyIndex<Row>;
        Object.defineProperty(Array.prototype, 'filter', {
            ...descriptor,
            value: function (this: unknown[], ...args: unknown[]): unknown[] {
                if (this.length === 0) emptyFilters++;
                return Reflect.apply(original, this, args) as unknown[];
            },
        });
        try {
            index = new indexModule.HierarchyIndex<Row>(entries);
        } finally {
            Object.defineProperty(Array.prototype, 'filter', descriptor);
        }
        assert.equal(emptyFilters, 0);
        assert.equal(index.getVisibleCount(), 1001);
        assert.equal(index.getAt(1000)?.handle, 1001);
        assert.equal(index.getRank(1001), 1000);
        index.destroy();
    });

    test('client payload patches prepare new data without changing ranks or accepted records', () => {
        const index = create();
        const before = sequence(index);
        const rankVersion = index.getRankVersion();
        const version = index.getVersion();
        const accepted = index.getNode(2)!;
        assert.equal(accepted.kind, 'leaf');
        const data = { id: '2' };
        const input = [{ handle: 2, data }];
        const change = index.prepareClientPayloadUpdates(input)!;
        assert.equal(index.getNode(2), accepted);
        assert.equal(change.visibleCount, index.getVisibleCount());
        assert.equal(change.metadataCount, index.getMetadataCount());
        assert.deepEqual(change.work, {
            nodesVisited: 1,
            recordsPatched: 1,
            sequenceNodesCopied: 0,
            fullMapCopies: 0,
        });
        const prepared = change.projection.getAt(1);
        assert.ok(prepared?.kind === 'leaf');
        assert.equal(prepared.data, data);
        input[0] = { handle: 3, data: { id: 'changed-input' } };
        index.commitPrepared(change);
        const current = index.getNode(2);
        assert.ok(current?.kind === 'leaf');
        assert.equal(current.data, data);
        assert.equal(current.rowId, '2');
        assert.equal(current.sourceIndex, 2);
        assert.deepEqual(sequence(index), before);
        assert.equal(index.getRankVersion(), rankVersion);
        assert.equal(index.getVersion(), version + 1);
        assert.equal(index.prepareClientPayloadUpdates([{ handle: 2, data }]), null);
        assert.equal(index.prepareClientPayloadUpdates([]), null);
        assert.throws(() => index.commitPrepared(change), /foreign|stale|consumed/i);
    });

    test('hidden client payload patches visit only their explicit cohort and retain shared index guards', () => {
        const entries = [
            { node: node(1, null, 0), expanded: false, childCount: 999 },
            ...Array.from({ length: 999 }, (_, index) => ({
                node: node(index + 2, 1, index, 'leaf'),
            })),
        ];
        const index = new indexModule.HierarchyIndex<Row>(entries);
        const first = { id: '500' };
        const last = { id: '999' };
        const change = index.prepareClientPayloadUpdates([
            { handle: 500, data: first },
            { handle: 999, data: last },
        ])!;
        assert.equal(change.projection.getVisibleCount(), 1);
        assert.equal(change.projection.getRank(500), undefined);
        assert.deepEqual(change.work, {
            nodesVisited: 2,
            recordsPatched: 2,
            sequenceNodesCopied: 0,
            fullMapCopies: 0,
        });
        assert.throws(() => create().commitPrepared(change), /foreign/i);
        index.commitPrepared(change);
        const accepted = index.getNode(500);
        assert.ok(accepted?.kind === 'leaf');
        assert.equal(accepted.data, first);
        const stale = index.prepareClientPayloadUpdates([{ handle: 500, data: { id: 'next' } }])!;
        index.commitPrepared(index.prepareExpansion(1, true)!);
        assert.throws(() => index.commitPrepared(stale), /stale/i);
        assert.equal(index.getNode(500), accepted);
        assert.equal(index.getVisibleCount(), 1000);
        index.destroy();
        assert.throws(() => index.prepareClientPayloadUpdates([]), /destroy/i);
    });

    test('invalid client payload cohorts reject without publishing and cannot add remote payload ownership', () => {
        const index = create();
        assert.equal(typeof index.prepareClientPayloadUpdates, 'function');
        const accepted = index.getNode(2);
        for (const invalid of [
            [
                { handle: 2, data: { id: 'a' } },
                { handle: 2, data: { id: 'b' } },
            ],
            [
                { handle: 2, data: { id: 'a' } },
                { handle: 999, data: { id: 'b' } },
            ],
            [{ handle: 1, data: { id: 'group' } }],
            [{ handle: 4, data: { id: 'total' } }],
        ])
            assert.throws(() => index.prepareClientPayloadUpdates(invalid));
        assert.equal(index.getNode(2), accepted);
        assert.equal(index.getVersion(), 0);
        const remote = new indexModule.HierarchyIndex<Row>([{ node: node(1, null, 0, 'leaf') }], {
            remote: true,
            rootCount: 1,
        });
        assert.throws(
            () => remote.prepareClientPayloadUpdates([{ handle: 1, data: { id: 'new' } }]),
            /client/i,
        );
    });

    test('bulk expansion prepares a deep inventory bottom-up, without quadratic ancestor walks', () => {
        const depth = 256;
        const input = createHierarchyRankInventory(depth, true).map((entry) => ({
            ...entry,
            expanded: false,
        }));
        const index = new indexModule.HierarchyIndex<Row>(input);
        const all = index.prepareKnownExpansion(true)!;
        assert.equal(all.visibleCount, depth);
        assert.equal(all.work.nodesVisited, depth);
        assert.ok(all.work.sequenceNodesCopied <= depth * 2, JSON.stringify(all.work));
        index.commitPrepared(all);
        assert.equal(index.getRank(depth), depth - 1);
        const collapsed = index.prepareKnownExpansion(false)!;
        assert.ok(collapsed.work.sequenceNodesCopied <= depth * 2, JSON.stringify(collapsed.work));
        index.commitPrepared(collapsed);
        assert.equal(index.getVisibleCount(), 1);
    });

    test('mixed nested toggles agree with an independent explicit traversal after every command', () => {
        const entries = Array.from({ length: 60 }, (_, index) => ({
            node: node(
                index + 1,
                index < 6 ? null : Math.floor((index - 6) / 3) + 1,
                index < 6 ? index : (index - 6) % 3,
            ),
            expanded: false,
        }));
        const index = new indexModule.HierarchyIndex<Row>(entries);
        const expanded = new Set<number>();
        let seed = 91231;
        for (let turn = 0; turn < 180; turn++) {
            seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
            const handle = (seed % entries.length) + 1;
            const next = !expanded.has(handle);
            if (next) expanded.add(handle);
            else expanded.delete(handle);
            index.commitPrepared(index.prepareExpansion(handle, next)!);
            const visible: number[] = [];
            const stack = entries
                .filter((entry) => entry.node.parentHandle === null)
                .map((entry) => entry.node.handle)
                .reverse();
            while (stack.length) {
                const current = stack.pop()!;
                visible.push(current);
                if (expanded.has(current))
                    stack.push(
                        ...entries
                            .filter((entry) => entry.node.parentHandle === current)
                            .map((entry) => entry.node.handle)
                            .reverse(),
                    );
            }
            assert.deepEqual(sequence(index), visible, `turn ${turn}`);
            for (const entry of entries) {
                const expected = visible.indexOf(entry.node.handle);
                assert.equal(index.getRank(entry.node.handle), expected < 0 ? undefined : expected);
            }
        }
    });

    test('malformed inventory, synthetic payloads and nonfinite/overflowing geometry reject before acceptance', () => {
        const invalid = [
            [{ node: { ...node(1, null, 0), kind: 'invalid' } }],
            [{ node: { ...node(1, null, 0), data: { id: 'fake' } } }],
            [{ node: node(1, null, 0), childCountKind: 'invalid' }],
            [{ node: node(1, null, 0, 'aggregate') }],
            [{ node: node(1, 2, 0) }, { node: node(2, 1, 0) }],
            [{ node: node(1, null, 0) }, { node: node(2, null, 0) }],
        ];
        for (const entries of invalid)
            assert.throws(
                () =>
                    new indexModule.HierarchyIndex<Row>(
                        entries as unknown as ConstructorParameters<
                            typeof indexModule.HierarchyIndex<Row>
                        >[0],
                    ),
            );
        const index = new indexModule.HierarchyIndex<Row>([
            { node: node(1, null, 0), childCount: Number.MAX_SAFE_INTEGER },
        ]);
        assert.throws(() => index.prepareExpansion(1, true), /safe|capacity|weight/i);
        assert.equal(index.getVisibleCount(), 1);
        assert.equal(index.getVersion(), 0);
    });

    test('forward/reverse ranks include trailing group totals, candidates are isolated and collapse hides descendants', () => {
        const index = create();
        assert.deepEqual(sequence(index), [1, 2, 3, 4, 5]);
        for (let rank = 0; rank < 5; rank++) assert.equal(index.getRank(rank + 1), rank);
        assert.equal(index.getParent(2), 1);
        assert.equal(index.getAt(-1), undefined);
        assert.equal(index.getAt(5), undefined);
        const collapse = index.prepareExpansion(1, false)!;
        assert.equal(index.getVisibleCount(), 5);
        assert.equal(collapse.projection.getVisibleCount(), 2);
        assert.equal(collapse.projection.getRank(2), undefined);
        assert.equal(collapse.projection.getAt(1)?.handle, 5);
        index.commitPrepared(collapse);
        assert.deepEqual(sequence(index), [1, 5]);
        assert.equal(index.getRank(4), undefined);
        assert.equal(index.prepareExpansion(1, false), null);
        index.commitPrepared(index.prepareExpansion(1, true)!);
        assert.deepEqual(sequence(index), [1, 2, 3, 4, 5]);
    });

    test('foreign/stale/replayed candidates and nonbranch commands cannot mutate the index', () => {
        const index = create();
        const candidate = index.prepareExpansion(1, false)!;
        assert.throws(() => create().commitPrepared(candidate), /foreign/i);
        assert.throws(() => index.prepareExpansion(2, true), /branch/i);
        index.commitPrepared(index.prepareExpansion(5, true)!);
        assert.throws(() => index.commitPrepared(candidate), /stale/i);
        assert.throws(() => candidate.projection.getAt(0), /stale/i);
        const next = index.prepareExpansion(1, false)!;
        index.commitPrepared(next);
        assert.throws(() => index.commitPrepared(next), /stale|foreign|consumed/i);
        assert.deepEqual(sequence(index), [1, 5]);
    });

    test('100k sibling toggle patches logarithmic paths without visiting data or cloning the node map', () => {
        const size = 100_000;
        const input = createHierarchyRankInventory(size);
        const index = new indexModule.HierarchyIndex<Row>(input);
        const candidate = index.prepareExpansion(50_000, true)!;
        assert.equal(candidate.work.nodesVisited, 1);
        assert.equal(candidate.work.recordsPatched, 1);
        assert.equal(candidate.work.fullMapCopies, 0);
        assert.ok(candidate.work.sequenceNodesCopied <= 32, JSON.stringify(candidate.work));
        index.commitPrepared(candidate);
        assert.equal(index.getAt(99_999)?.handle, 100_000);
        assert.equal(index.getRank(100_000), 99_999);
    });

    test('expanding 100k real leaves never visits source values; grand total remains the final root', () => {
        let reads = 0;
        const entries = [
            { node: node(1, null, 0), childCount: 100_000 },
            ...Array.from({ length: 100_000 }, (_, index) => ({
                node: {
                    ...node(index + 2, 1, index, 'leaf'),
                    kind: 'leaf' as const,
                    sourceIndex: index,
                    rowId: String(index),
                    data: {
                        get id(): string {
                            reads++;
                            throw new Error(
                                'Source values must not participate in rank operations',
                            );
                        },
                    },
                },
            })),
            {
                node: {
                    ...node(100_002, null, 1, 'aggregate'),
                    kind: 'aggregate' as const,
                    totalKind: 'grandTotal' as const,
                },
            },
        ];
        const index = new indexModule.HierarchyIndex<Row>(entries);
        assert.equal(index.getRank(100_002), 1);
        const expanded = index.prepareExpansion(1, true)!;
        assert.equal(expanded.work.nodesVisited, 1);
        assert.equal(expanded.work.recordsPatched, 1);
        assert.equal(expanded.work.fullMapCopies, 0);
        assert.equal(expanded.projection.getRank(100_002), 100_001);
        index.commitPrepared(expanded);
        assert.equal(index.getAt(100_001)?.handle, 100_002);
        assert.equal(index.getAt(100_000)?.handle, 100_001);
        index.commitPrepared(index.prepareExpansion(1, false)!);
        assert.equal(reads, 0);
        assert.equal(index.getRank(100_001), undefined);
        assert.equal(index.getRank(100_002), 1);
    });

    test('10k deep branch inventory, ranks and ancestor updates do not recurse through the hierarchy', () => {
        const depth = 10_000;
        const input = createHierarchyRankInventory(depth, true);
        const index = new indexModule.HierarchyIndex<Row>(input);
        assert.equal(index.getVisibleCount(), depth);
        assert.equal(index.getRank(depth), depth - 1);
        assert.equal(index.getAt(depth - 1)?.handle, depth);
        const collapse = index.prepareExpansion(depth - 1, false)!;
        assert.equal(collapse.projection.getVisibleCount(), depth - 1);
        assert.equal(collapse.work.recordsPatched, depth - 1);
        index.commitPrepared(collapse);
        assert.equal(index.getRank(depth), undefined);
        index.destroy();
        index.destroy();
        assert.equal(index.getVisibleCount(), 0);
        assert.throws(() => index.prepareExpansion(1, true), /destroy/i);
    });
});
