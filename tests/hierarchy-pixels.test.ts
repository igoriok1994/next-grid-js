import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
    HierarchyIndex,
    type HierarchyIndexEntry,
    type InternalNode,
} from '../src/data/hierarchy/HierarchyIndex.ts';
import { ViewportModel } from '../src/rendering/ViewportModel.ts';

interface Row {
    readonly id: string;
}
const bounds = { estimate: 26, minHeight: 8, maxHeight: 100_000 } as const;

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
            rowId: String(handle),
            sourceIndex: handle,
            data: { id: String(handle) },
        };
    if (kind === 'aggregate')
        return { ...base, kind, totalKind: parentHandle === null ? 'grandTotal' : 'groupTotal' };
    return { ...base, kind, label: String(handle) };
}

function create(): HierarchyIndex<Row> {
    return new HierarchyIndex<Row>(
        [
            { node: node(1, null, 0), expanded: true, totalHandle: 4, height: 20 },
            { node: node(2, 1, 0, 'leaf'), height: 10 },
            { node: node(3, 1, 1, 'leaf'), height: 30 },
            { node: node(4, 1, 2, 'aggregate'), height: 13.5 },
            { node: node(5, null, 1) },
        ],
        { rowHeights: bounds },
    );
}

describe('Hierarchy structural pixel geometry', () => {
    test('remote numeric inventory path-copies scalars only and disabled indexes have no inventory', () => {
        const entries = Array.from({ length: 1024 }, (_, index) => ({
            node: node(index + 1, null, index, 'leaf'),
        }));
        const disabled = new HierarchyIndex(entries, { remote: true });
        disabled.commitPrepared(disabled.preparePayloadEviction([1])!);
        assert.equal(disabled.rowGeometrySnapshot, undefined);
        assert.equal(Object.prototype.hasOwnProperty.call(disabled, 'pixelRecords'), false);
        assert.equal(Object.prototype.hasOwnProperty.call(disabled, 'pixelSnapshot'), false);
        disabled.destroy();
        const index = new HierarchyIndex(entries, { remote: true, rowHeights: bounds });
        const old = index.rowGeometrySnapshot!;
        const change = index.prepareRowHeights([{ handle: 501, height: 50 }])!;
        assert.ok(change.work.pixelRecordNodesCopied! < 40);
        index.commitPrepared(change);
        const records = (
            index as unknown as {
                pixelRecords: import('../src/data/hierarchy/HierarchySequence').WeightedSequence;
            }
        ).pixelRecords;
        const queue = [records];
        while (queue.length) {
            const entry = queue.pop()!;
            const record = entry.geometryRecord!;
            assert.deepEqual(Object.keys(record).sort(), [
                'childCount',
                'children',
                'node',
                'rowHeight',
                'totalHandle',
            ]);
            assert.deepEqual(Object.keys(record.node), ['siblingIndex']);
            if (entry.left) queue.push(entry.left);
            if (entry.right) queue.push(entry.right);
        }
        assert.equal(old.heightOf(500), 26);
        assert.equal(index.rowGeometrySnapshot!.heightOf(500), 50);
        index.commitPrepared(index.prepareChildren(null, [], 64, 'final', { truncate: true })!);
        assert.equal(index.rowGeometrySnapshot!.dataCount, 64);
        assert.equal(index.rowGeometrySnapshot!.totalHeight, 64 * 26);
        assert.equal(old.dataCount, 1024);
        index.destroy();
    });
    test('remote numeric snapshots survive publication and destruction without relaxing candidate guards', () => {
        const index = new HierarchyIndex<Row>(
            [{ node: node(1, null, 0), expanded: true, childCount: 1_000_000, height: 20 }],
            { remote: true, rowHeights: bounds },
        );
        const before = index.rowGeometrySnapshot!;
        assert.equal(before.totalHeight, 26_000_020);
        const change = index.prepareChildren(
            1,
            [{ node: node(2, 1, 0, 'leaf'), height: 40 }],
            1_000_000,
        )!;
        const candidate = change.projection.rowGeometrySnapshot!;
        assert.equal(candidate.heightOf(1), 40);
        assert.equal(before.heightOf(1), 26);
        index.commitPrepared(change);
        assert.throws(() => change.projection.rowGeometry!.offsetOf(0), /stale/);
        assert.equal(before.totalHeight, 26_000_020);
        assert.equal(candidate.totalHeight, 26_000_034);
        const changed = index.prepareRowHeights([{ handle: 2, height: 50 }])!;
        assert.ok(changed.work.pixelRecordNodesCopied! > 0);
        assert.equal(changed.work.fullMapCopies, 0);
        index.commitPrepared(changed);
        const accepted = index.rowGeometrySnapshot!;
        assert.equal(accepted.heightOf(1), 50);
        index.commitPrepared(index.prepareChildren(1, [], 0, 'final', { truncate: true })!);
        assert.equal(index.rowGeometrySnapshot!.totalHeight, 20);
        index.destroy();
        assert.equal(accepted.heightOf(1), 50);
        assert.equal(candidate.heightOf(1), 40);
        assert.equal(before.offsetOf(1_000_000), 25_999_994);
        assert.throws(() => index.commitPrepared(changed), /destroyed/);
    });

    test('pixel bounds retain only scalars, not source-owned callback configuration', () => {
        const options = { ...bounds, getHeight: (): number => 26 };
        const index = new HierarchyIndex<Row>([], { rowHeights: options });
        const stored = (index as unknown as { rowHeights: object }).rowHeights;
        assert.deepEqual(Object.keys(stored).sort(), ['estimate', 'maxHeight', 'minHeight']);
        assert.ok(Object.isFrozen(stored));
        index.destroy();
    });
    test('height patches compose atomically with an unpublished expansion', () => {
        const index = create();
        const expansion = index.prepareExpansion(1, false)!;
        const combined = index.prepareRowHeights([{ handle: 1, height: 40 }], expansion)!;
        assert.equal(combined.visibleCount, 2);
        assert.equal(combined.projection.rowGeometry!.totalHeight, 66);
        assert.equal(index.rowGeometry!.totalHeight, 99.5);
        index.commitPrepared(combined);
        assert.equal(index.isExpanded(1), false);
        assert.equal(index.rowGeometry!.totalHeight, 66);
        assert.throws(() => index.commitPrepared(expansion), /stale/);
        index.destroy();
    });

    test('composed no-op retains its prepared owner and rejects foreign or removed handles', () => {
        const index = create();
        const expansion = index.prepareExpansion(1, false)!;
        assert.equal(index.prepareRowHeights([{ handle: 1, height: 20 }], expansion), expansion);
        const other = create();
        assert.throws(
            () => other.prepareRowHeights([{ handle: 1, height: 40 }], expansion),
            /foreign/,
        );
        index.destroy();
        other.destroy();
    });

    test('composed truncation retains an empty sibling root and cannot revive removed records', () => {
        const index = new HierarchyIndex<Row>(
            [{ node: node(1, null, 0, 'leaf') }, { node: node(2, null, 1, 'aggregate') }],
            { remote: true, rootCount: 1, rootTotalHandle: 2, rowHeights: bounds },
        );
        const truncate = index.prepareChildren(null, [], 0, 'final', { truncate: true })!;
        assert.throws(
            () => index.prepareRowHeights([{ handle: 1, height: 40 }], truncate),
            /handle/,
        );
        const combined = index.prepareRowHeights([{ handle: 2, height: 80 }], truncate)!;
        index.commitPrepared(combined);
        assert.equal(index.rowGeometry!.totalHeight, 80);
        index.commitPrepared(index.prepareChildren(null, [], 1)!);
        assert.equal(index.getAt(0)?.kind, 'sparse');
        assert.equal(index.rowGeometry!.totalHeight, 106);
        index.destroy();
    });
    test('shares count and pixel preparation without publishing collapse candidates', () => {
        const index = create();
        const accepted = index.rowGeometry!;
        assert.equal(index.rowGeometry, accepted);
        assert.equal(accepted.dataCount, 5);
        assert.equal(accepted.totalHeight, 99.5);
        assert.deepEqual(
            [0, 1, 2, 3, 4].map((rank) => accepted.offsetOf(rank)),
            [0, 20, 30, 60, 73.5],
        );
        assert.deepEqual(
            [0, 1, 2, 3, 4].map((rank) => accepted.heightOf(rank)),
            [20, 10, 30, 13.5, 26],
        );
        for (const rank of [0, 1, 2, 3, 4])
            assert.equal(accepted.slotAt(accepted.offsetOf(rank)), rank);
        assert.equal(accepted.slotAt(99.5), null);
        const change = index.prepareExpansion(1, false)!;
        const candidate = change.projection.rowGeometry!;
        assert.equal(candidate.dataCount, 2);
        assert.equal(candidate.totalHeight, 46);
        assert.equal(candidate.offsetOf(1), 20);
        assert.equal(accepted.totalHeight, 99.5);
        assert.equal(accepted.offsetOf(4), 73.5);
        index.commitPrepared(change);
        assert.throws(() => candidate.offsetOf(0), /stale/);
        assert.throws(() => accepted.offsetOf(0), /stale/);
        assert.equal(index.rowGeometry!.totalHeight, 46);
        index.commitPrepared(index.prepareExpansion(1, true)!);
        assert.equal(index.rowGeometry!.totalHeight, 99.5);
        index.destroy();
    });

    test('height patches follow stable handles, including hidden leaves and detached totals', () => {
        const index = create();
        const rankVersion = index.getRankVersion();
        const total = index.prepareRowHeights([{ handle: 4, height: 40 }])!;
        assert.equal(total.projection.rowGeometry!.totalHeight, 126);
        assert.equal(total.projection.rowGeometry!.heightOf(3), 40);
        assert.equal(total.projection.getChildCount(1), 2);
        index.commitPrepared(total);
        assert.equal(index.getRankVersion(), rankVersion);
        index.commitPrepared(index.prepareExpansion(1, false)!);
        index.commitPrepared(index.prepareRowHeights([{ handle: 2, height: 80 }])!);
        assert.equal(index.rowGeometry!.totalHeight, 46);
        index.commitPrepared(index.prepareExpansion(1, true)!);
        assert.equal(index.rowGeometry!.totalHeight, 196);
        assert.equal(index.rowGeometry!.heightOf(1), 80);
        assert.equal(index.rowGeometry!.heightOf(3), 40);
        assert.equal(index.prepareRowHeights([{ handle: 2, height: 80 }]), null);
        assert.equal(index.prepareRowHeights([]), null);
        index.destroy();
    });

    test('unsafe, foreign and stale pixel candidates never publish partial heights', () => {
        const index = create();
        const accepted = index.rowGeometry!;
        for (const height of [0, 7, NaN, Infinity, 100_001])
            assert.throws(() => index.prepareRowHeights([{ handle: 2, height }]), /height/i);
        assert.throws(() => index.prepareRowHeights([{ handle: 999, height: 20 }]), /node|handle/i);
        assert.throws(
            () =>
                index.prepareRowHeights([
                    { handle: 2, height: 20 },
                    { handle: 2, height: 30 },
                ]),
            /Duplicate/i,
        );
        assert.equal(index.rowGeometry, accepted);
        const abandoned = index.prepareRowHeights([{ handle: 2, height: 50 }])!;
        const foreign = create();
        assert.throws(() => foreign.commitPrepared(abandoned), /foreign/i);
        index.commitPrepared(index.prepareRowHeights([{ handle: 3, height: 40 }])!);
        assert.throws(() => index.commitPrepared(abandoned), /stale/i);
        assert.throws(() => abandoned.projection.rowGeometry!.slotAt(1), /stale/i);
        assert.equal(index.rowGeometry!.heightOf(1), 10);
        index.destroy();
        foreign.destroy();
    });

    test('million remote holes retain sparse geometry through load, eviction and final-count truncation', () => {
        const index = new HierarchyIndex<Row>([], {
            remote: true,
            rootCount: 1_000_000,
            rowHeights: bounds,
        });
        assert.equal(index.getMetadataCount(), 1);
        assert.equal(index.rowGeometry!.totalHeight, 26_000_000);
        index.commitPrepared(
            index.prepareChildren(
                null,
                [
                    { node: node(1, null, 3, 'leaf'), height: 10 },
                    { node: node(2, null, 999_999, 'leaf'), height: 100 },
                ],
                1_000_000,
            )!,
        );
        assert.equal(index.rowGeometry!.totalHeight, 26_000_058);
        assert.equal(index.rowGeometry!.offsetOf(999_999), 25_999_958);
        assert.equal(index.rowGeometry!.slotAt(26_000_057), 999_999);
        assert.ok(index.getMetadataCount() < 10);
        index.commitPrepared(index.preparePayloadEviction([2])!);
        assert.equal(index.rowGeometry!.heightOf(999_999), 26);
        assert.equal(index.rowGeometry!.totalHeight, 25_999_984);
        index.commitPrepared(index.prepareChildren(null, [], 4, 'final', { truncate: true })!);
        assert.equal(index.rowGeometry!.dataCount, 4);
        assert.equal(index.rowGeometry!.totalHeight, 88);
        assert.equal(index.rowGeometry!.slotAt(88), null);
        assert.equal(index.rowGeometry!.slotOfDataRank(4), undefined);
        index.destroy();
    });

    test('a new estimate moves unloaded and default rows, keeps own heights and returns exactly', () => {
        const index = new HierarchyIndex<Row>(
            [
                { node: node(1, null, 0), expanded: true, childCount: 10, totalHandle: 4 },
                { node: node(2, 1, 0, 'leaf'), height: 60 },
                { node: node(3, 1, 4, 'leaf') },
                { node: node(4, 1, 10, 'aggregate') },
                { node: node(5, null, 1), height: 30 },
            ],
            { remote: true, rootCount: 100, rowHeights: bounds },
        );
        // Group 1 (26), ten children (one 60), its total (26), group 5 (30) and 98 unloaded roots.
        assert.equal(index.rowGeometry!.totalHeight, 26 + 9 * 26 + 60 + 26 + 30 + 98 * 26);
        const loaded = index.rowGeometrySnapshot!;
        const version = index.getVersion();
        const stale = index.prepareRowHeights([{ handle: 3, height: 50 }])!;

        index.setRowHeightEstimate(40);
        assert.equal(index.getVersion(), version + 1);
        assert.equal(index.getRowHeight(3), 40);
        assert.equal(index.getRowHeight(2), 60);
        assert.equal(index.getRowHeight(5), 30);
        for (const geometry of [index.rowGeometry!, index.rowGeometrySnapshot!]) {
            assert.equal(geometry.totalHeight, 40 + 9 * 40 + 60 + 40 + 30 + 98 * 40);
            assert.equal(geometry.offsetOf(2), 100);
            assert.equal(geometry.heightOf(1), 60);
            assert.equal(geometry.offsetOf(13), 40 + 9 * 40 + 60 + 40 + 30);
        }
        assert.equal(loaded.totalHeight, 26 + 9 * 26 + 60 + 26 + 30 + 98 * 26);
        assert.throws(() => index.commitPrepared(stale), /candidate/);
        // New rows and evicted payloads take the estimate in use.
        index.commitPrepared(
            index.prepareChildren(null, [{ node: node(6, null, 50, 'leaf') }], 100)!,
        );
        assert.equal(index.getRowHeight(6), 40);
        index.commitPrepared(index.preparePayloadEviction([2])!);
        assert.equal(index.getRowHeight(2), 40);
        assert.throws(() => index.setRowHeightEstimate(7), /bounds/);
        assert.equal(index.getRowHeight(3), 40);

        // Going back with nothing published in between returns the replaced inventory as it was.
        const exact = new HierarchyIndex<Row>(
            [
                { node: node(1, null, 0, 'leaf'), height: 40 },
                { node: node(2, null, 1, 'leaf'), height: 60 },
            ],
            { remote: true, rootCount: 3, rowHeights: bounds },
        );
        exact.setRowHeightEstimate(40);
        exact.setRowHeightEstimate(26);
        assert.equal(exact.getRowHeight(1), 40);
        assert.equal(exact.getRowHeight(2), 60);
        assert.equal(exact.rowGeometry!.totalHeight, 40 + 60 + 26);
        index.destroy();
        exact.destroy();
    });

    test('only rows without a height of their own follow a new estimate, whatever the values', () => {
        const index = new HierarchyIndex<Row>(
            [
                // An own height equal to the estimate in use must not follow it.
                { node: node(1, null, 0, 'leaf'), height: 26 },
                { node: node(2, null, 1, 'leaf') },
                { node: node(3, null, 2, 'leaf') },
            ],
            { remote: true, rootCount: 4, rowHeights: bounds },
        );
        index.setRowHeightEstimate(40);
        assert.deepEqual(
            [1, 2, 3].map((handle) => index.getRowHeight(handle)),
            [26, 40, 40],
        );
        // A height published between two changes, equal to the new estimate, is the row's own.
        index.commitPrepared(
            index.prepareRowHeights([
                { handle: 2, height: 40 },
                { handle: 3, estimate: true },
            ])!,
        );
        index.setRowHeightEstimate(26);
        assert.deepEqual(
            [1, 2, 3].map((handle) => index.getRowHeight(handle)),
            [26, 40, 26],
        );
        assert.equal(index.rowGeometry!.totalHeight, 26 + 40 + 26 + 26);
        // An estimate update returns the row to the estimate; eviction does the same.
        index.commitPrepared(index.prepareRowHeights([{ handle: 2, estimate: true }])!);
        index.commitPrepared(index.preparePayloadEviction([1])!);
        index.setRowHeightEstimate(40);
        assert.deepEqual(
            [1, 2, 3].map((handle) => index.getRowHeight(handle)),
            [40, 40, 40],
        );
        assert.equal(index.rowGeometry!.totalHeight, 160);
        index.destroy();
    });

    test('remote root-total height changes never insert a duplicate sibling', () => {
        const index = new HierarchyIndex<Row>(
            [
                { node: node(1, null, 0, 'leaf'), height: 10 },
                { node: node(2, null, 1, 'aggregate'), height: 40 },
            ],
            { remote: true, rootCount: 3, rootTotalHandle: 2, rowHeights: bounds },
        );
        const accepted = index.rowGeometry!;
        assert.equal(accepted.totalHeight, 102);
        assert.equal(accepted.offsetOf(3), 62);
        const change = index.prepareRowHeights([{ handle: 2, height: 80 }])!;
        assert.equal(change.visibleCount, 4);
        assert.equal(change.projection.rowGeometry!.totalHeight, 142);
        assert.equal(change.projection.rowGeometry!.heightOf(3), 80);
        assert.equal(change.projection.rowGeometry!.slotAt(62), 3);
        index.commitPrepared(change);
        assert.equal(index.getVisibleCount(), 4);
        assert.equal(index.getRank(2), 3);
        assert.equal(index.rowGeometry!.offsetOf(3), 62);
        index.destroy();
    });

    test('explicit malformed heights reject instead of being treated as missing', () => {
        const index = create();
        for (const height of [null, undefined])
            assert.throws(
                () => index.prepareRowHeights([{ handle: 2, height: height as unknown as number }]),
                /height/i,
            );
        assert.equal(index.rowGeometry!.heightOf(1), 10);
        index.destroy();
    });

    test('one batch preserves ancestor, child and total changes in either input order', () => {
        for (const updates of [
            [
                { handle: 1, height: 40 },
                { handle: 2, height: 30 },
                { handle: 4, height: 50 },
            ],
            [
                { handle: 4, height: 50 },
                { handle: 2, height: 30 },
                { handle: 1, height: 40 },
            ],
        ]) {
            const index = create();
            const change = index.prepareRowHeights(updates)!;
            assert.equal(change.projection.rowGeometry!.totalHeight, 176);
            index.commitPrepared(change);
            const geometry = index.rowGeometry!;
            assert.deepEqual(
                [0, 1, 2, 3, 4].map((rank) => geometry.offsetOf(rank)),
                [0, 40, 70, 100, 150],
            );
            assert.equal(geometry.totalHeight, 176);
            index.destroy();
        }
    });

    test('fractional patches and global expansion preserve half-open inverse boundaries', () => {
        const index = create();
        const heights = new Map([
            [1, 20],
            [2, 10],
            [3, 30],
            [4, 13.5],
            [5, 26],
        ]);
        let expanded = true;
        let seed = 31;
        for (let step = 0; step < 180; step++) {
            seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
            if (step % 5 === 0) {
                expanded = !expanded;
                const change =
                    step % 10 === 0
                        ? index.prepareKnownExpansion(expanded)
                        : index.prepareExpansion(1, expanded);
                if (change) index.commitPrepared(change);
            } else {
                const handle = (seed % 5) + 1;
                const height = 8 + (seed % 500) / 10;
                const change = index.prepareRowHeights([{ handle, height }]);
                if (change) index.commitPrepared(change);
                heights.set(handle, height);
            }
            const visible: readonly number[] = expanded ? [1, 2, 3, 4, 5] : [1, 5];
            const geometry = index.rowGeometry!;
            let expectedOffset = 0;
            for (let rank = 0; rank < visible.length; rank++) {
                const offset = geometry.offsetOf(rank);
                assert.ok(Math.abs(offset - expectedOffset) < 1e-8);
                assert.equal(geometry.slotAt(offset), rank, `step${step} rank${rank}`);
                if (rank > 0) assert.equal(geometry.slotAt(offset - 0.000001), rank - 1);
                assert.equal(geometry.heightOf(rank), heights.get(visible[rank]));
                expectedOffset += heights.get(visible[rank])!;
            }
            assert.ok(Math.abs(geometry.totalHeight - expectedOffset) < 1e-8);
            assert.equal(geometry.slotAt(geometry.totalHeight), null);
        }
        index.destroy();
    });

    test('a ten-thousand-deep toggle updates counts and pixels iteratively without reading payloads', () => {
        const entries: HierarchyIndexEntry<Row>[] = [];
        let sourceReads = 0;
        const payload = new Proxy(
            { id: 'leaf' },
            {
                get: (): never => {
                    sourceReads++;
                    throw new Error('source read');
                },
            },
        );
        for (let handle = 1; handle <= 10_001; handle++) {
            const base = node(
                handle,
                handle === 1 ? null : handle - 1,
                0,
                handle === 10_001 ? 'leaf' : 'group',
            );
            entries.push({
                node: base.kind === 'leaf' ? { ...base, data: payload } : base,
                expanded: handle !== 10_001,
                height: 13.5,
            });
        }
        const index = new HierarchyIndex(entries, { rowHeights: bounds });
        const change = index.prepareExpansion(10_000, false)!;
        assert.equal(change.visibleCount, 10_000);
        assert.equal(change.projection.rowGeometry!.totalHeight, 135_000);
        assert.equal(change.work.nodesVisited, 10_000);
        assert.equal(change.work.fullMapCopies, 0);
        assert.ok(change.work.sequenceNodesCopied <= 30_000);
        index.commitPrepared(change);
        assert.equal(index.rowGeometry!.offsetOf(9999), 9999 * 13.5);
        assert.equal(index.rowGeometry!.slotAt(135_000 - 0.25), 9999);
        index.commitPrepared(index.prepareExpansion(10_000, true)!);
        assert.equal(index.rowGeometry!.totalHeight, 135_013.5);
        assert.equal(sourceReads, 0);
        index.destroy();
    });

    test('count-only indexes allocate no pixel facade or per-record height fields', () => {
        const index = new HierarchyIndex<Row>([{ node: node(1, null, 0) }]);
        assert.equal(index.rowGeometry, undefined);
        assert.throws(
            () => index.prepareRowHeights([{ handle: 1, height: 30 }]),
            /enabled|configured/i,
        );
        assert.throws(
            () => new HierarchyIndex<Row>([{ node: node(1, null, 0), height: 30 }]),
            /height/i,
        );
        const records = (index as unknown as { records: ReadonlyMap<number, object> }).records;
        assert.ok(!Object.prototype.hasOwnProperty.call(records.get(1)!, 'rowHeight'));
        assert.ok(!Object.prototype.hasOwnProperty.call(records.get(1)!, 'pixelDelta'));
        const roots = (index as unknown as { roots: object }).roots;
        assert.ok(!Object.prototype.hasOwnProperty.call(roots, 'pixelDelta'));
        assert.ok(!Object.prototype.hasOwnProperty.call(roots, 'pixelDeltaSum'));
        index.destroy();
    });

    test('the shared viewport consumes accepted hierarchy pixels across collapse and scaled endpoints', () => {
        const index = create();
        const viewport = new ViewportModel(26, 0);
        viewport.setRowGeometry(index.rowGeometry!);
        viewport.update({ width: 100, height: 20, scrollTop: 20, scrollLeft: 0 });
        assert.deepEqual(viewport.getRowRange(5), { first: 1, last: 2 });
        index.commitPrepared(index.prepareExpansion(1, false)!);
        viewport.setRowGeometry(index.rowGeometry!);
        assert.deepEqual(viewport.getRowRange(2), { first: 1, last: 1 });
        index.destroy();

        const remote = new HierarchyIndex<Row>([], {
            remote: true,
            rootCount: 2_000_000,
            rowHeights: { ...bounds, estimate: 13.5 },
        });
        viewport.setRowGeometry(remote.rowGeometry!);
        assert.equal(viewport.getPhysicalCanvasHeight(2_000_000), 16_000_000);
        const physical = viewport.getPhysicalScrollTop(27_000_000, 2_000_000);
        viewport.update({ width: 100, height: 20, scrollTop: physical, scrollLeft: 0 });
        assert.equal(viewport.getVerticalScrollState(2_000_000).logicalScrollTop, 26_999_980);
        assert.equal(viewport.getRowRange(2_000_000).last, 1_999_999);
        remote.destroy();
    });

    test('empty and destroyed pixel views retain the ordinary geometry validation contract', () => {
        const index = new HierarchyIndex<Row>([], { rowHeights: bounds });
        const geometry = index.rowGeometry!;
        assert.ok(Object.isFrozen(geometry));
        assert.equal(geometry.totalHeight, 0);
        assert.equal(geometry.slotAt(0), null);
        assert.equal(geometry.slotOfDataRank(0), undefined);
        for (const offset of [-1, NaN, Infinity])
            assert.throws(() => geometry.slotAt(offset), /offset/);
        for (const rank of [-1, 0, NaN]) {
            assert.throws(() => geometry.offsetOf(rank), /slot/);
            assert.throws(() => geometry.heightOf(rank), /slot/);
            assert.throws(() => geometry.dataRankOf(rank), /slot/);
        }
        index.destroy();
        assert.throws(() => geometry.slotAt(0), /destroyed/);
        assert.throws(() => index.rowGeometry, /destroyed/);
    });

    test('invalid bounds and unsafe expanded extents reject before publication', () => {
        for (const rowHeights of [
            { ...bounds, estimate: NaN },
            { ...bounds, estimate: 7 },
            { ...bounds, minHeight: 0 },
            { ...bounds, maxHeight: Infinity },
        ])
            assert.throws(() => new HierarchyIndex<Row>([], { rowHeights }), /height/i);
        const index = new HierarchyIndex<Row>(
            [{ node: node(1, null, 0), childCount: Number.MAX_SAFE_INTEGER - 2 }],
            { remote: true, rowHeights: bounds },
        );
        assert.equal(index.rowGeometry!.totalHeight, 26);
        assert.throws(() => index.prepareExpansion(1, true), /precision|height/i);
        assert.equal(index.isExpanded(1), false);
        assert.equal(index.rowGeometry!.totalHeight, 26);
        index.destroy();
    });
});
