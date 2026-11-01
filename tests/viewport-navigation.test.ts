import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { ViewportModel } from '../src/rendering/ViewportModel.ts';
import { DetailRowGeometry } from '../src/rendering/DetailRowGeometry.ts';
import {
    resolveRowVisibility,
    resolveColumnVisibility,
    alignVisibleOffset,
    resolveRowRenderOffset,
} from '../src/rendering/ViewportNavigation.ts';
import { ColumnModel } from '../src/model/ColumnModel.ts';

describe('Scaled visibility and inverse scrolling', () => {
    test('ensure-visible addresses data rows across detail extents', () => {
        const geometry = new DetailRowGeometry(new ViewportModel(20).getRowGeometry(3), [0], 100);
        assert.equal(resolveRowVisibility(1, 3, geometry, 0, 40, 'start'), 120);
        assert.equal(resolveRowVisibility(2, 3, geometry, 0, 40, 'end'), 120);
        assert.equal(resolveRowVisibility(0, 3, geometry, 60, 40, 'nearest'), 0);
    });
    test('visibility consumes the same geometry instance as the viewport', () => {
        const viewport = new ViewportModel(13.5);
        const geometry = viewport.getRowGeometry(3);
        assert.equal(resolveRowVisibility(2, 3, geometry, 0, 20, 'end'), 20.5);
        assert.equal(resolveRowVisibility(1, 3, geometry, 0, 20, 'start'), 13.5);
        assert.equal(resolveRowVisibility(3, 3, geometry, 0, 20), null);
        assert.throws(() => resolveRowVisibility(1, 4, geometry, 0, 20), /count/);
    });

    test('render compensation snaps to physical pixels without changing spacing or logical scroll', () => {
        const viewport = new ViewportModel(26);
        viewport.update({ scrollTop: 100, scrollLeft: 0, width: 900, height: 468 });
        const scroll = viewport.getVerticalScrollState(1_000_000);
        const before = { ...scroll };
        for (const ratio of [1, 1.25, 1.5, 2, 3]) {
            const offset = resolveRowRenderOffset(scroll, ratio);
            assert.ok(Math.abs(offset * ratio - Math.round(offset * ratio)) < 1e-8);
            assert.ok(
                Math.abs(offset - (scroll.physicalScrollTop - scroll.logicalScrollTop)) <=
                    0.5 / ratio,
            );
            assert.ok(Math.abs(23 * 26 + offset - (22 * 26 + offset) - 26) < 1e-10);
            const renderedTop = scroll.physicalScrollTop - offset;
            const boundary = 23 * 26 - renderedTop;
            assert.equal(Math.floor((renderedTop + boundary - 0.01) / 26), 22);
            assert.equal(Math.floor((renderedTop + boundary + 0.01) / 26), 23);
        }
        assert.deepEqual(scroll, before);
        assert.deepEqual(viewport.getVerticalScrollState(1_000_000), before);
        assert.equal(
            resolveRowRenderOffset({ logicalScrollTop: 100.25, physicalScrollTop: 100.25 }, 1.25),
            0,
        );
        assert.equal(
            resolveRowRenderOffset(
                { logicalScrollTop: 26_000_000 - 468, physicalScrollTop: 16_000_000 - 468 },
                1.25,
            ),
            -10_000_000,
        );
        for (const ratio of [0, -1, NaN, Infinity])
            assert.throws(() => resolveRowRenderOffset(scroll, ratio), /pixel ratio/);
    });

    test('logical-to-physical conversion inverts the accepted canvas/body scaling', () => {
        const viewport = new ViewportModel(57, 8, 2, 16_000_000);
        viewport.update({ scrollTop: 0, scrollLeft: 0, width: 500, height: 405 });
        const logicalMax = 57_000_000 - 405;
        const physicalMax = 16_000_000 - 405;
        for (const logical of [0, 0.5, 123456.75, logicalMax / 2, logicalMax]) {
            const physical = viewport.getPhysicalScrollTop(logical, 1_000_000);
            assert.ok(Math.abs(physical - (logical / logicalMax) * physicalMax) < 1e-8);
            viewport.update({ scrollTop: physical, scrollLeft: 0, width: 500, height: 405 });
            assert.ok(
                Math.abs(viewport.getVerticalScrollState(1_000_000).logicalScrollTop - logical) <
                    1e-7,
            );
        }
        assert.equal(viewport.getPhysicalScrollTop(logicalMax + 100, 1_000_000), physicalMax);
        assert.equal(viewport.getPhysicalScrollTop(-100, 1_000_000), 0);
    });

    test('first/last millionth row are reachable and native rounding remains bounded', () => {
        const viewport = new ViewportModel(57);
        viewport.update({ scrollTop: 0, scrollLeft: 0, width: 500, height: 405 });
        const logical = resolveRowVisibility(999999, 1_000_000, 57, 0, 405, 'nearest');
        assert.equal(logical, 57_000_000 - 405);
        const physical = viewport.getPhysicalScrollTop(logical!, 1_000_000);
        viewport.update({
            scrollTop: Math.round(physical),
            scrollLeft: 0,
            width: 500,
            height: 405,
        });
        assert.equal(viewport.getRowRange(1_000_000).last, 999999);
        assert.equal(resolveRowVisibility(0, 1_000_000, 57, logical!, 405, 'nearest'), 0);
    });

    test('short/empty canvases, fractional row heights and zero body height stay finite', () => {
        const viewport = new ViewportModel(30.5);
        viewport.update({ scrollTop: 0, scrollLeft: 0, width: 500, height: 200 });
        assert.equal(viewport.getPhysicalCanvasHeight(3), 91.5);
        assert.equal(viewport.getPhysicalScrollTop(100, 3), 0);
        assert.equal(resolveRowVisibility(2, 3, 30.5, 0, 200, 'end'), 0);
        assert.equal(resolveRowVisibility(0, 0, 30.5, 0, 200), null);
        assert.equal(resolveRowVisibility(0, 3, 30.5, 0, 0), null);
    });

    test('all alignments clamp and nearest is idempotent with oversized targets', () => {
        assert.equal(alignVisibleOffset(200, 30, 0, 100, 1000, 'start'), 200);
        assert.equal(alignVisibleOffset(200, 30, 0, 100, 1000, 'center'), 165);
        assert.equal(alignVisibleOffset(200, 30, 0, 100, 1000, 'end'), 130);
        assert.equal(alignVisibleOffset(200, 30, 0, 100, 1000, 'nearest'), 130);
        assert.equal(alignVisibleOffset(20, 30, 10, 100, 1000, 'nearest'), 10);
        assert.equal(alignVisibleOffset(50, 400, 0, 100, 1000, 'nearest'), 50);
        assert.equal(alignVisibleOffset(50, 400, 50, 100, 1000, 'nearest'), 50);
        assert.equal(alignVisibleOffset(50, 400, 200, 100, 1000, 'nearest'), 200);
        assert.equal(alignVisibleOffset(50, 400, 500, 100, 1000, 'nearest'), 350);
        assert.equal(alignVisibleOffset(950, 50, 0, 100, 1000, 'start'), 900);
    });

    test('oversized row uses the same nearest policy as columns', () => {
        assert.equal(resolveRowVisibility(2, 10, 300, 0, 100, 'nearest'), 600);
        assert.equal(resolveRowVisibility(2, 10, 300, 650, 100, 'nearest'), 650);
        assert.equal(resolveRowVisibility(2, 10, 300, 1000, 100, 'nearest'), 800);
    });

    test('center leaves align in logical coordinates in LTR and RTL with no browser sign convention', () => {
        for (const direction of ['ltr', 'rtl'] as const) {
            const model = new ColumnModel<Record<string, unknown>>([
                { key: 'start', pinned: 'start', width: 80 },
                { key: 'a', width: 100 },
                { key: 'b', width: 100 },
                { key: 'c', width: 200 },
                { key: 'end', pinned: 'end', width: 80 },
            ]);
            model.commitPrepared(
                model.prepareReflow({
                    availableWidth: 260,
                    minCenterWidth: 80,
                    isMeasurable: true,
                    direction,
                })!,
            );
            const layout = model.getLayoutSnapshot();
            assert.equal(resolveColumnVisibility(layout, 'b', 0, 'nearest'), 100);
            assert.equal(resolveColumnVisibility(layout, 'c', 0, 'start'), 200);
            assert.equal(resolveColumnVisibility(layout, 'c', 0, 'end'), 300);
            assert.equal(resolveColumnVisibility(layout, 'start', 50), 50);
            assert.equal(resolveColumnVisibility(layout, 'end', 50), 50);
        }
    });

    test('provisional hosts, fully clipped pins and zero center do not manufacture reachability', () => {
        const model = new ColumnModel<Record<string, unknown>>([
            { key: 's1', pinned: 'start', width: 80 },
            { key: 's2', pinned: 'start', width: 80 },
            { key: 'a', width: 200 },
            { key: 'hidden', isVisible: false },
            { key: 'e1', pinned: 'end', width: 80 },
            { key: 'e2', pinned: 'end', width: 80 },
        ]);
        assert.equal(resolveColumnVisibility(model.getLayoutSnapshot(), 'a', 0), null);
        model.commitPrepared(
            model.prepareReflow({
                availableWidth: 100,
                minCenterWidth: 80,
                isMeasurable: true,
                direction: 'ltr',
            })!,
        );
        const layout = model.getLayoutSnapshot();
        assert.equal(resolveColumnVisibility(layout, 'a', 0), null);
        assert.equal(resolveColumnVisibility(layout, 's2', 0), null);
        assert.equal(resolveColumnVisibility(layout, 'e1', 0), null);
        assert.equal(resolveColumnVisibility(layout, 's1', 0), 0);
        assert.equal(resolveColumnVisibility(layout, 'e2', 0), 0);
        assert.throws(() => resolveColumnVisibility(layout, 'hidden', 0), /hidden|unknown/i);
    });

    test('invalid shapes/alignments/precision reject without a NaN request', () => {
        const viewport = new ViewportModel(57);
        assert.throws(() => viewport.getPhysicalScrollTop(NaN, 10), /finite/i);
        assert.throws(
            () => viewport.getPhysicalScrollTop(0, Number.MAX_SAFE_INTEGER),
            /precision/i,
        );
        assert.throws(() => resolveRowVisibility(-1, 10, 30, 0, 100), /index/i);
        assert.throws(() => resolveRowVisibility(0.5, 10, 30, 0, 100), /index/i);
        assert.equal(resolveRowVisibility(10, 10, 30, 0, 100), null);
        assert.throws(
            () => alignVisibleOffset(0, 10, 0, 100, 1000, 'bad' as 'nearest'),
            /alignment/i,
        );
    });
});
