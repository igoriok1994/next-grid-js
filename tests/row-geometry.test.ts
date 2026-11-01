import assert from 'node:assert/strict';
import { test } from 'node:test';
import { UniformRowGeometry } from '../src/rendering/RowGeometry.ts';
import { ViewportModel } from '../src/rendering/ViewportModel.ts';
import {
    resolveRowRenderOffset,
    resolveRowVisibility,
} from '../src/rendering/ViewportNavigation.ts';

test('uniform geometry preserves fractional/exclusive boundaries without a per-row index', () => {
    for (const height of [0.1, 0.25, 1, 13.5, 26, 41])
        for (const count of [0, 1, 100, 1_000_000]) {
            const geometry = new UniformRowGeometry(count, height);
            assert.equal(geometry.dataCount, count);
            assert.equal(geometry.slotCount, count);
            assert.equal(geometry.totalHeight, count * height);
            assert.equal(geometry.slotAt(geometry.totalHeight), null);
            assert.equal(geometry.slotOfDataRank(count), undefined);
            assert.ok(Object.isFrozen(geometry));
            assert.ok(Object.values(geometry).every((value) => typeof value === 'number'));
            for (const rank of new Set([0, Math.floor(count / 2), count - 1])) {
                if (rank < 0 || rank >= count) continue;
                const offset = rank * height;
                assert.equal(geometry.offsetOf(rank), offset);
                assert.equal(geometry.heightOf(rank), height);
                assert.equal(geometry.slotAt(offset), rank);
                assert.equal(geometry.dataRankOf(rank), rank);
                assert.equal(geometry.slotOfDataRank(rank), rank);
                if (rank > 0) assert.equal(geometry.slotAt(offset - height / 4), rank - 1);
            }
        }
});

test('uniform viewport retains arithmetic ranges/capacity and first/final endpoints', () => {
    const count = 1_000_000;
    for (const height of [0.25, 13.5, 26, 41]) {
        const body = 201.5;
        const viewport = new ViewportModel(height, 3);
        const geometry = viewport.getRowGeometry(count);
        viewport.update({ width: 640, height: body, scrollTop: 0, scrollLeft: 0 });
        assert.equal(viewport.getRowGeometry(count), geometry);
        assert.equal(viewport.getPhysicalCanvasHeight(count), Math.min(count * height, 16_000_000));
        assert.equal(viewport.getRequiredRowCapacity(), Math.ceil(body / height) + 7);
        assert.deepEqual(viewport.getRowRange(count), {
            first: 0,
            last: Math.ceil(body / height) - 1 + 3,
        });
        const lastTop = resolveRowVisibility(count - 1, count, geometry, 0, body, 'end')!;
        viewport.update({
            width: 640,
            height: body,
            scrollTop: viewport.getPhysicalScrollTop(lastTop, count),
            scrollLeft: 0,
        });
        assert.equal(viewport.getRowRange(count).last, count - 1);
        const lastScroll = viewport.getVerticalScrollState(count);
        assert.ok(Math.abs(lastScroll.logicalScrollTop - (geometry.totalHeight - body)) < 1e-7);
        viewport.update({ width: 640, height: 0, scrollTop: 0, scrollLeft: 0 });
        assert.deepEqual(viewport.getRowRange(count), { first: 0, last: -1 });
        assert.equal(viewport.getRequiredRowCapacity(), 0);
    }
});

test('scaled uniform geometry shares DPR compensation without changing fractional row spacing', () => {
    for (const height of [13.5, 26, 41]) {
        const viewport = new ViewportModel(height);
        viewport.update({ width: 640, height: 233.5, scrollLeft: 0, scrollTop: 123456.25 });
        const geometry = viewport.getRowGeometry(2_000_000);
        const scroll = viewport.getVerticalScrollState(geometry.dataCount);
        for (const dpr of [1, 1.25, 1.5, 2]) {
            const compensation = resolveRowRenderOffset(scroll, dpr);
            assert.ok(Math.abs(compensation * dpr - Math.round(compensation * dpr)) < 1e-7);
            assert.ok(
                Math.abs(compensation - (scroll.physicalScrollTop - scroll.logicalScrollTop)) <=
                    0.5 / dpr + 1e-8,
            );
            const slot = geometry.slotAt(scroll.logicalScrollTop)!;
            const first = geometry.offsetOf(slot) + compensation;
            const next = geometry.offsetOf(slot + 1) + compensation;
            assert.ok(Math.abs(next - first - height) < 1e-7);
        }
    }
});

test('uniform geometry rejects invalid dimensions/revisions and unsafe extents before use', () => {
    for (const count of [-1, 0.5, NaN, Infinity])
        assert.throws(() => new UniformRowGeometry(count, 26));
    for (const height of [0, -1, NaN, Infinity])
        assert.throws(() => new UniformRowGeometry(10, height));
    for (const revision of [-1, 0.5, NaN, Infinity])
        assert.throws(() => new UniformRowGeometry(10, 26, revision));
    assert.throws(() => new UniformRowGeometry(Number.MAX_SAFE_INTEGER, 26), /precision/);
    const geometry = new UniformRowGeometry(2, 13.5);
    assert.throws(() => geometry.offsetOf(2));
    assert.throws(() => geometry.heightOf(-1));
    assert.throws(() => geometry.slotAt(-1));
    assert.throws(() => geometry.slotAt(NaN));
});
