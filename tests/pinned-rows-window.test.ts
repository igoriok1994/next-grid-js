import assert from 'node:assert/strict';
import { test } from 'node:test';
import { UniformRowGeometry } from '../src/rendering/RowGeometry.ts';
import { pinnedRowsWindow, isPinnedRowReachable } from '../src/rendering/PinnedRowsWindow.ts';
import { assertAdvancedPoolTotals } from '../src/rendering/LayoutCapacity.ts';

test('WP5 pinned clipping renders a bounded prefix without claiming partially clipped rows are reachable', () => {
    const geometry = new UniformRowGeometry(3, 13.5);
    assert.deepEqual(pinnedRowsWindow(geometry, 0), { first: 0, last: -1 });
    assert.deepEqual(pinnedRowsWindow(geometry, 13.5), { first: 0, last: 0 });
    assert.deepEqual(pinnedRowsWindow(geometry, 14), { first: 0, last: 1 });
    assert.equal(isPinnedRowReachable(geometry, 1, 14), false);
    assert.equal(isPinnedRowReachable(geometry, 1, 27), true);
    assert.deepEqual(pinnedRowsWindow(geometry, 1000), { first: 0, last: 2 });
    assert.equal(isPinnedRowReachable(geometry, -1, 100), false);
    assert.throws(() => pinnedRowsWindow(geometry, NaN), /clip/);
    assert.throws(() => pinnedRowsWindow(new UniformRowGeometry(101, 13.5), 14), /100/);
});

test('WP5 parent budget counts combined retained pools rather than each region independently', () => {
    assert.doesNotThrow(() => assertAdvancedPoolTotals(4096, 262144));
    assert.throws(() => assertAdvancedPoolTotals(4097, 262144), /allocation limit/);
    assert.throws(() => assertAdvancedPoolTotals(4096, 262145), /allocation limit/);
    assert.throws(() => assertAdvancedPoolTotals(1, NaN), /capacity/);
});
