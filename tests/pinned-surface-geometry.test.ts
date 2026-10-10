import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    resolvePinnedSurfaceGeometry,
    toLogicalCenterOffset,
    toNativeCenterOffset,
} from '../src/model/PinnedSurfaceGeometry.ts';
import type { PinnedSurfaceGeometryInput } from '../src/model/PinnedSurfaceGeometry.ts';

const base: PinnedSurfaceGeometryInput = {
    nativeWidth: 883,
    nativeHeight: 427,
    nativeGutter: 15,
    overlayGuard: 16,
    startClipWidth: 80,
    endClipWidth: 160,
    centerContentWidth: 1000,
    direction: 'ltr',
};

test('classic gutter is not subtracted twice from native client width', () => {
    const result = resolvePinnedSurfaceGeometry(base);
    assert.equal(result.usableWidth, 883);
    assert.equal(result.centerWidth, 643);
    assert.equal(result.nativeCanvasWidth, 1240);
    assert.equal(result.maxScrollX, 357);
    assert.equal(result.protectedRightLane, 15);
    assert.ok(Object.isFrozen(result));
});

test('reserved gutter scroll inset extends native canvas without changing logical travel', () => {
    const result = resolvePinnedSurfaceGeometry({ ...base, nativeScrollInset: 15 });
    assert.equal(result.centerWidth, 643);
    assert.equal(result.nativeCanvasWidth, 1255);
    assert.equal(result.maxScrollX, 357);
    for (const nativeScrollInset of [-1, 16, Infinity, NaN]) {
        assert.throws(
            () => resolvePinnedSurfaceGeometry({ ...base, nativeScrollInset }),
            /nativeScrollInset/,
        );
    }
    const empty = resolvePinnedSurfaceGeometry({
        ...base,
        centerContentWidth: 0,
        nativeScrollInset: 15,
    });
    assert.equal(empty.nativeCanvasWidth, 883);
    assert.equal(empty.maxScrollX, 0);
});

test('zero gutter reserves an explicit stable overlay guard', () => {
    const result = resolvePinnedSurfaceGeometry({ ...base, nativeWidth: 898, nativeGutter: 0 });
    assert.equal(result.usableWidth, 882);
    assert.equal(result.centerWidth, 642);
    assert.equal(result.nativeCanvasWidth, 1256);
    assert.equal(result.maxScrollX, 358);
    assert.equal(result.protectedRightLane, 16);
});

test('RTL swaps physical pins and round-trips logical offsets', () => {
    const result = resolvePinnedSurfaceGeometry({ ...base, direction: 'rtl' });
    assert.equal(result.physicalLeftWidth, 160);
    assert.equal(result.physicalRightWidth, 80);
    assert.equal(toNativeCenterOffset(0, 357, 'rtl'), 357);
    assert.equal(toNativeCenterOffset(357, 357, 'rtl'), 0);
    for (const direction of ['ltr', 'rtl'] as const) {
        for (const logical of [0, 1.5, 200, 357]) {
            assert.equal(
                toLogicalCenterOffset(
                    toNativeCenterOffset(logical, 357, direction),
                    357,
                    direction,
                ),
                logical,
            );
        }
        assert.equal(
            toLogicalCenterOffset(toNativeCenterOffset(400, 100, direction), 100, direction),
            100,
        );
    }
});

test('no pins and either pin side produce exactly center overflow', () => {
    for (const [startClipWidth, endClipWidth] of [
        [0, 0],
        [80, 0],
        [0, 160],
        [80, 160],
    ]) {
        const result = resolvePinnedSurfaceGeometry({ ...base, startClipWidth, endClipWidth });
        assert.equal(result.centerWidth, 883 - startClipWidth - endClipWidth);
        assert.equal(result.maxScrollX, 1000 - result.centerWidth);
        assert.equal(result.nativeCanvasWidth - 883, result.maxScrollX);
    }
});

test('short and empty center content do not create horizontal travel', () => {
    for (const centerContentWidth of [0, 100, 643]) {
        const result = resolvePinnedSurfaceGeometry({ ...base, centerContentWidth });
        assert.equal(result.centerCanvasWidth, 643);
        assert.equal(result.nativeCanvasWidth, 883);
        assert.equal(result.maxScrollX, 0);
    }
});

test('zero center and unmeasurable host have no hidden horizontal range', () => {
    const result = resolvePinnedSurfaceGeometry({ ...base, nativeWidth: 240 });
    assert.equal(result.centerWidth, 0);
    assert.equal(result.centerCanvasWidth, 0);
    assert.equal(result.nativeCanvasWidth, 240);
    assert.equal(result.maxScrollX, 0);
    const hidden = resolvePinnedSurfaceGeometry({
        ...base,
        nativeWidth: 0,
        nativeHeight: 0,
        startClipWidth: 0,
        endClipWidth: 0,
    });
    assert.equal(hidden.nativeCanvasWidth, 0);
    assert.equal(hidden.maxScrollX, 0);
});

test('fractional clips preserve extent and nonnegative widths', () => {
    const result = resolvePinnedSurfaceGeometry({
        ...base,
        nativeWidth: 883.5,
        startClipWidth: 80.25,
        endClipWidth: 160.5,
    });
    assert.equal(result.centerWidth, 642.75);
    assert.equal(result.maxScrollX, 357.25);
    assert.equal(result.nativeCanvasWidth, 1240.75);
});

test('invalid geometry and offsets fail with context', () => {
    for (const key of Object.keys(base).filter((key) => key !== 'direction')) {
        for (const value of [-1, NaN, Infinity]) {
            assert.throws(
                () => resolvePinnedSurfaceGeometry({ ...base, [key]: value }),
                /geometry/i,
            );
        }
    }
    assert.throws(
        () =>
            resolvePinnedSurfaceGeometry({
                ...base,
                direction: 'invalid',
            } as unknown as PinnedSurfaceGeometryInput),
        /direction/i,
    );
    assert.throws(() => resolvePinnedSurfaceGeometry({ ...base, nativeWidth: 100 }), /clips/i);
    assert.throws(() => toNativeCenterOffset(NaN, 100, 'ltr'), /offset/i);
    assert.throws(() => toLogicalCenterOffset(0, -1, 'ltr'), /offset/i);
    assert.throws(() => toLogicalCenterOffset(0, 100, 'invalid' as 'ltr'), /direction/i);
});

test('missing required metrics are not silently accepted by the fixture', () => {
    for (const key of Object.keys(base)) {
        const input: Record<string, unknown> = { ...base };
        delete input[key];
        assert.throws(
            () => resolvePinnedSurfaceGeometry(input as unknown as PinnedSurfaceGeometryInput),
            /geometry|direction|clips/i,
            key,
        );
    }
});
