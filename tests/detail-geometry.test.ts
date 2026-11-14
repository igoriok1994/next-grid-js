import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DetailRowGeometry } from '../src/rendering/DetailRowGeometry.ts';
import { UniformRowGeometry } from '../src/rendering/RowGeometry.ts';

test('WP4 unequal detail extents preserve data ranks and the page-ending master', () => {
    const heights = [60, 90];
    const geometry = new DetailRowGeometry(new UniformRowGeometry(3, 20), [0, 2], heights);
    heights[0] = 500;
    assert.equal(geometry.dataCount, 3);
    assert.equal(geometry.slotCount, 5);
    assert.equal(geometry.totalHeight, 210);
    assert.deepEqual(
        Array.from({ length: 5 }, (_, i) => geometry.offsetOf(i)),
        [0, 20, 80, 100, 120],
    );
    assert.deepEqual(
        Array.from({ length: 5 }, (_, i) => geometry.heightOf(i)),
        [20, 60, 20, 20, 90],
    );
    assert.deepEqual(
        Array.from({ length: 5 }, (_, i) => geometry.dataRankOf(i)),
        [0, 0, 1, 2, 2],
    );
    assert.equal(geometry.detailSlotOfDataRank(2), 4);
    for (let slot = 0; slot < geometry.slotCount; slot++) {
        assert.equal(geometry.slotAt(geometry.offsetOf(slot)), slot);
        assert.equal(
            geometry.slotAt(geometry.offsetOf(slot) + geometry.heightOf(slot) - 0.01),
            slot,
        );
    }
    assert.equal(geometry.slotAt(210), null);
});

test('WP4 sparse fractional detail geometry validates its extents without materializing rows', () => {
    const base = new UniformRowGeometry(1_000_000, 13.5);
    const geometry = new DetailRowGeometry(base, [0, 999_999], [200.25, 300.75]);
    assert.equal(geometry.totalHeight, 13_500_501);
    assert.equal(geometry.slotOfDataRank(999_999), 1_000_000);
    assert.equal(geometry.detailSlotOfDataRank(999_999), 1_000_001);
    assert.equal(geometry.slotAt(geometry.totalHeight - 0.25), 1_000_001);
    assert.throws(() => new DetailRowGeometry(base, [1, 2], [50]), /height|extent/i);
    assert.throws(() => new DetailRowGeometry(base, [1], [NaN]), /height/i);
    assert.throws(() => new DetailRowGeometry(base, [1], [7.5]), /height/i);
    assert.throws(
        () => new DetailRowGeometry(base, [1, 2], [Number.MAX_SAFE_INTEGER, 8]),
        /precision|extent/i,
    );
    assert.equal(new DetailRowGeometry(new UniformRowGeometry(0, 26), [], []).totalHeight, 0);
});
