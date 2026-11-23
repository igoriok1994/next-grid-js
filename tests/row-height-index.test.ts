import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { RowHeightIndex } from '../src/model/RowHeightIndex.ts';

interface HeightNode {
    readonly slot: number;
    readonly depth: number;
    readonly count: number;
    readonly left: HeightNode | null;
    readonly right: HeightNode | null;
}

// Inspect the private structure only to verify the advertised balance/sharing bounds without timing tests.
function treeOf(geometry: RowHeightIndex): HeightNode | null {
    return (geometry as unknown as { readonly root: HeightNode | null }).root;
}

function checkTree(root: HeightNode | null, nodes = new Set<HeightNode>()): Set<HeightNode> {
    if (!root) return nodes;
    nodes.add(root);
    const leftDepth = root.left?.depth ?? 0;
    const rightDepth = root.right?.depth ?? 0;
    assert.ok(Math.abs(leftDepth - rightDepth) <= 1, `unbalanced slot${root.slot}`);
    assert.equal(root.depth, 1 + Math.max(leftDepth, rightDepth));
    assert.equal(root.count, 1 + (root.left?.count ?? 0) + (root.right?.count ?? 0));
    checkTree(root.left, nodes);
    checkTree(root.right, nodes);
    return nodes;
}

describe('RowHeightIndex', () => {
    test('maps half-open explicit heights without changing the retained snapshot', () => {
        const original = new RowHeightIndex(3, 20);
        const candidate = original.withHeight(0, 10).withHeight(1, 30);
        assert.deepEqual(
            [0, 1, 2].map((slot) => candidate.offsetOf(slot)),
            [0, 10, 40],
        );
        assert.deepEqual(
            [0, 1, 2].map((slot) => candidate.heightOf(slot)),
            [10, 30, 20],
        );
        assert.deepEqual(
            [0, 9.5, 10, 39.5, 40, 59.5, 60].map((offset) => candidate.slotAt(offset)),
            [0, 0, 1, 1, 2, 2, null],
        );
        assert.equal(candidate.totalHeight, 60);
        assert.equal(original.overrideCount, 0);
        assert.equal(original.offsetOf(1), 20);
        assert.equal(candidate.withHeight(1, 30), candidate);
    });

    test('extends an estimated count with implicit defaults, preserving only existing heights', () => {
        const original = new RowHeightIndex(3, 26).withHeight(0, 13.5).withHeight(2, 80);
        const candidate = original.withCount(1_000_000);
        assert.equal(candidate.slotCount, 1_000_000);
        assert.equal(candidate.dataCount, 1_000_000);
        assert.equal(candidate.overrideCount, 2);
        assert.equal(candidate.revision, original.revision + 1);
        assert.equal(candidate.heightOf(999_999), 26);
        assert.equal(candidate.offsetOf(3), 119.5);
        assert.equal(candidate.totalHeight, 26_000_041.5);
        assert.equal(candidate.slotAt(candidate.totalHeight - 0.25), 999_999);
        assert.equal(candidate.slotAt(candidate.totalHeight), null);
        assert.equal(original.slotCount, 3);
        assert.equal(original.totalHeight, 119.5);
        assert.equal(candidate.withCount(1_000_000), candidate);
        assert.equal(treeOf(candidate), treeOf(original));
    });

    test('shrinking discards suffix heights permanently without mutating prior snapshots', () => {
        const original = new RowHeightIndex(1_000_000, 26)
            .withHeight(0, 13.5)
            .withHeight(2, 80)
            .withHeight(500_000, 8)
            .withHeight(999_999, 100);
        const smaller = original.withCount(3);
        assert.equal(smaller.overrideCount, 2);
        assert.equal(smaller.totalHeight, 119.5);
        assert.equal(smaller.slotAt(119.5), null);
        assert.equal(smaller.slotOfDataRank(3), undefined);
        assert.throws(() => smaller.heightOf(3), /outside/);
        assert.equal(original.overrideCount, 4);
        const regrown = smaller.withCount(1_000_000);
        assert.equal(regrown.heightOf(500_000), 26);
        assert.equal(regrown.heightOf(999_999), 26);
        assert.equal(regrown.overrideCount, 2);
        const empty = smaller.withCount(0);
        assert.equal(empty.totalHeight, 0);
        assert.equal(empty.overrideCount, 0);
        assert.equal(empty.slotAt(0), null);
        assert.equal(empty.slotOfDataRank(0), undefined);
        assert.equal(empty.withCount(2).overrideCount, 0);
    });

    test('count changes preserve fractional boundaries through repeated AVL splits and updates', () => {
        let geometry = new RowHeightIndex(64, 26);
        const heights = Array<number>(64).fill(26);
        let seed = 17;
        for (let step = 0; step < 600; step++) {
            seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
            if (step % 3 === 0) {
                const count = seed % 97;
                const oldCount = heights.length;
                heights.length = count;
                if (count > oldCount) heights.fill(26, oldCount);
                geometry = geometry.withCount(count);
            } else if (heights.length) {
                const slot = seed % heights.length;
                const height = step % 7 === 0 ? 26 : 8 + (seed % 1024) / 4;
                heights[slot] = height;
                geometry = geometry.withHeight(slot, height);
            }
            let offset = 0;
            for (let slot = 0; slot < heights.length; slot++) {
                assert.equal(geometry.offsetOf(slot), offset, `step${step} slot${slot}`);
                assert.equal(geometry.heightOf(slot), heights[slot]);
                assert.equal(geometry.slotAt(offset), slot);
                assert.equal(geometry.slotAt(offset + heights[slot] - 0.125), slot);
                offset += heights[slot];
            }
            assert.equal(geometry.totalHeight, offset);
            assert.equal(geometry.slotAt(offset), null);
            assert.equal(geometry.overrideCount, heights.filter((height) => height !== 26).length);
            checkTree(treeOf(geometry));
        }
    });

    test('large suffix removal copies only a balanced boundary path', () => {
        let original = new RowHeightIndex(1_000_000, 26);
        for (let slot = 0; slot < 4096; slot++) original = original.withHeight(slot, 13.5);
        const originalNodes = checkTree(treeOf(original));
        assert.equal(originalNodes.size, 4096);
        for (const count of [1, 17, 513, 2049, 3073]) {
            const candidate = original.withCount(count);
            const nodes = checkTree(treeOf(candidate));
            const copied = [...nodes].filter((entry) => !originalNodes.has(entry)).length;
            assert.ok(copied <= 3 * treeOf(original)!.depth, `copied=${copied}`);
            assert.equal(candidate.overrideCount, count);
            assert.equal(candidate.totalHeight, count * 13.5);
            assert.equal(candidate.slotAt(candidate.totalHeight - 0.25), count - 1);
        }
        assert.equal(original.overrideCount, 4096);
        assert.equal(treeOf(original.withCount(2_000_000)), treeOf(original));
    });

    test('rejects invalid or unsafe count changes without touching the original tree', () => {
        const original = new RowHeightIndex(10, 26).withHeight(9, 30);
        for (const count of [-1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER]) {
            assert.throws(() => original.withCount(count), /rowCount|precision/);
        }
        assert.equal(original.totalHeight, 264);
        assert.equal(original.overrideCount, 1);
        assert.equal(original.heightOf(9), 30);
    });
});

describe('batch construction', () => {
    const heights = (count: number): number[] =>
        Array.from({ length: count }, (_, i) => (i % 5 === 0 ? 26 : 8 + 8 * (i % 4)));

    test('fromHeights matches one-by-one insertion and stays balanced', () => {
        const values = heights(1000);
        let expected = new RowHeightIndex(values.length, 26);
        values.forEach((height, slot) => (expected = expected.withHeight(slot, height)));
        const built = RowHeightIndex.fromHeights(values, 26);
        checkTree(treeOf(built));
        assert.equal(built.totalHeight, expected.totalHeight);
        assert.equal(built.overrideCount, expected.overrideCount);
        for (let slot = 0; slot < values.length; slot += 7) {
            assert.equal(built.heightOf(slot), expected.heightOf(slot));
            assert.equal(built.offsetOf(slot), expected.offsetOf(slot));
        }
        assert.equal(
            built.slotAt(built.offsetOf(499) + 1),
            expected.slotAt(expected.offsetOf(499) + 1),
        );
        assert.throws(() => RowHeightIndex.fromHeights([26, 4], 26), /outside configured bounds/);
    });

    test('withHeights applies many updates once and returns this when unchanged', () => {
        const base = RowHeightIndex.fromHeights(heights(500), 26);
        assert.equal(
            base.withHeights(new Map(Array.from({ length: 40 }, (_, i) => [i, base.heightOf(i)]))),
            base,
        );
        const updates = new Map(Array.from({ length: 60 }, (_, i) => [i * 8, i % 2 ? 26 : 40]));
        let expected = base;
        for (const [slot, height] of updates) expected = expected.withHeight(slot, height);
        const next = base.withHeights(updates);
        checkTree(treeOf(next));
        assert.equal(next.totalHeight, expected.totalHeight);
        assert.equal(next.overrideCount, expected.overrideCount);
        for (let slot = 0; slot < 500; slot++)
            assert.equal(next.heightOf(slot), expected.heightOf(slot));
        assert.equal(next.revision, base.revision + 1);
        assert.throws(() => base.withHeights(new Map([[500, 30], ...updates])), /./);
    });

    test('withHeights shares untouched branches for sparse batches above 16 ranks', () => {
        const estimate = 26;
        const originalHeights = heights(10_000);
        const base = RowHeightIndex.fromHeights(originalHeights, estimate);
        const expected = [...originalHeights];
        const updates = new Map<number, number>();
        for (let index = 63; index >= 0; index--) {
            const slot = 101 * index;
            const height = index % 2 ? estimate : 40;
            updates.set(slot, height);
            expected[slot] = height;
        }

        const candidate = base.withHeights(updates);
        const baseNodes = checkTree(treeOf(base));
        const candidateNodes = checkTree(treeOf(candidate));
        const copied = [...candidateNodes].filter((entry) => !baseNodes.has(entry)).length;
        assert.ok(copied <= updates.size * treeOf(base)!.depth, `copied=${copied}`);
        assert.equal(candidate.revision, base.revision + 1);
        assert.equal(candidate.withHeights(updates), candidate);

        let offset = 0;
        for (const [slot, height] of expected.entries()) {
            assert.equal(base.heightOf(slot), originalHeights[slot]);
            assert.equal(candidate.heightOf(slot), height);
            assert.equal(candidate.offsetOf(slot), offset);
            assert.equal(candidate.slotAt(offset), slot);
            offset += height;
        }
        assert.equal(candidate.totalHeight, offset);
    });

    describe('complete height vectors', () => {
        const estimate = 26;
        const count = 40;
        const initial = Array.from({ length: count }, (_, index) =>
            index % 3 === 0 ? estimate : 8 + (index % 4) * 8,
        );
        const base = RowHeightIndex.fromHeights(initial, estimate);
        const complete = (vector: readonly number[], reverse = false): Map<number, number> => {
            const entries = vector.map((height, rank): [number, number] => [rank, height]);
            return new Map(reverse ? entries.reverse() : entries);
        };
        const verify = (candidate: RowHeightIndex, expected: readonly number[]): void => {
            checkTree(treeOf(candidate));
            let offset = 0;
            for (const [slot, height] of expected.entries()) {
                assert.equal(candidate.heightOf(slot), height);
                assert.equal(candidate.offsetOf(slot), offset);
                assert.equal(candidate.slotAt(offset), slot);
                offset += height;
            }
            assert.equal(candidate.totalHeight, offset);
            assert.equal(
                candidate.overrideCount,
                expected.filter((height) => height !== estimate).length,
            );
        };

        test('unsorted full batches publish once and keep the retained snapshot', () => {
            const expected = [...initial];
            expected[5] = 64;
            expected[count - 1] = 8;
            const candidate = base.withHeights(complete(expected, true));
            assert.notEqual(candidate, base);
            assert.equal(candidate.revision, base.revision + 1);
            verify(candidate, expected);
            verify(base, initial);
        });

        test('an unchanged full batch returns the same instance in any order', () => {
            assert.equal(base.withHeights(complete(initial)), base);
            assert.equal(base.withHeights(complete(initial, true)), base);
        });

        test('a change on the last rank is detected', () => {
            const expected = [...initial];
            expected[count - 1] = expected[count - 1] === 40 ? 48 : 40;
            const candidate = base.withHeights(complete(expected));
            assert.notEqual(candidate, base);
            assert.equal(candidate.revision, base.revision + 1);
            verify(candidate, expected);
        });

        test('moving an override keeps the same total height but is still a change', () => {
            const from = initial.findIndex((height) => height !== estimate);
            const to = initial.findIndex((height, rank) => rank > from && height === estimate);
            const expected = [...initial];
            expected[to] = initial[from];
            expected[from] = estimate;
            const candidate = base.withHeights(complete(expected));
            assert.equal(candidate.totalHeight, base.totalHeight);
            assert.equal(candidate.overrideCount, base.overrideCount);
            assert.notEqual(candidate, base);
            assert.equal(candidate.revision, base.revision + 1);
            verify(candidate, expected);
            verify(base, initial);
        });

        test('overrides that become the estimate are removed', () => {
            const expected = initial.map(() => estimate);
            const candidate = base.withHeights(complete(expected));
            assert.equal(candidate.overrideCount, 0);
            verify(candidate, expected);
        });

        test('invalid ranks and heights are rejected without touching the snapshot', () => {
            const shifted = complete(initial);
            shifted.delete(0);
            shifted.set(count, 20);
            assert.throws(() => base.withHeights(shifted), /./);
            const negative = complete(initial);
            negative.delete(0);
            negative.set(-1, 20);
            assert.throws(() => base.withHeights(negative), /./);
            const fractional = complete(initial);
            fractional.delete(0);
            fractional.set(0.5, 20);
            assert.throws(() => base.withHeights(fractional), /./);
            for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, 7, 100_001]) {
                const updates = complete(initial);
                updates.set(count - 1, bad);
                assert.throws(() => base.withHeights(updates), /outside configured bounds/);
            }
            verify(base, initial);
        });

        test('a full batch is read in one pass over the updates', () => {
            let iterations = 0;
            class CountingMap extends Map<number, number> {
                override [Symbol.iterator](): MapIterator<[number, number]> {
                    iterations++;
                    return super[Symbol.iterator]();
                }
            }
            const expected = [...initial];
            expected[1] = 80;
            const updates = new CountingMap(complete(expected, true));
            verify(base.withHeights(updates), expected);
            assert.equal(iterations, 1);
        });
    });
});
