import assert from 'node:assert/strict';
import { test } from 'node:test';
import { RowHeightMeasurements } from '../src/rendering/RowHeightMeasurements.ts';

test('measurements reject retired mounts/revisions and clamp with half-pixel tolerance', () => {
    const cache = new RowHeightMeasurements(8, 100, 2);
    const epoch = {};
    const mount = cache.mount('a', epoch, 1);
    assert.equal(cache.prepare(mount, 26.4, 26, 1), null);
    assert.equal(cache.prepare(mount, 27, 26, 2), null);
    assert.equal(cache.prepare(mount, Infinity, 26, 1), null);
    const change = cache.prepare(mount, 120, 26, 1)!;
    assert.equal(change.height, 100);
    cache.unmount(mount);
    assert.throws(change.commit, /Stale/);
    assert.equal(cache.prepare(mount, 20, 26, 1), null);
    cache.destroy();
    assert.throws(() => cache.mount('a', epoch, 1), /destroyed/);
});

test('three causal commits survive remount and width oscillation, external invalidation resets', () => {
    const cache = new RowHeightMeasurements(8, 100, 2);
    const epoch = {};
    let height = 26;
    for (let index = 0; index < 3; index++) {
        const mount = cache.mount('a', epoch, index);
        const change = cache.prepare(mount, height + 2, height, index)!;
        change.commit();
        height = change.height;
        cache.unmount(mount);
    }
    const mount = cache.mount('a', epoch, 3);
    assert.equal(cache.prepare(mount, 26, height, 3), null);
    assert.deepEqual(cache.takeDiagnostics(), ['a']);
    assert.equal(cache.prepare(mount, 26, height, 3), null);
    assert.deepEqual(cache.takeDiagnostics(), []);
    const renewed = cache.mount('a', {}, 4);
    assert.ok(cache.prepare(renewed, 40, height, 4));
});

test('corrections are transactional; concurrent proposals cannot bypass the epoch limit', () => {
    const cache = new RowHeightMeasurements(8, 100);
    const mount = cache.mount('a', {}, 1);
    const first = cache.prepare(mount, 30, 26, 1)!;
    const second = cache.prepare(mount, 31, 26, 1)!;
    second.commit();
    assert.throws(first.commit, /Stale/);
    assert.throws(second.commit, /Stale/);
});

test('LRU evicts only unmounted metadata and preserves epoch state outside its cache', () => {
    const cache = new RowHeightMeasurements(8, 100, 2);
    const epoch = {};
    const active = cache.mount('a', epoch, 1);
    for (let index = 0; index < 10; index++) {
        const mount = cache.mount(String(index), {}, 1);
        cache.prepare(mount, 30, 26, 1)!.commit();
        cache.unmount(mount);
        assert.ok(cache.size <= 2);
    }
    assert.ok(cache.prepare(active, 30, 26, 1));
    const mounts = ['b', 'c', 'd'].map((key) => cache.mount(key, {}, 1));
    assert.equal(cache.size, 4);
    mounts.forEach((mount) => cache.unmount(mount));
    assert.equal(cache.size, 2);
    cache.unmount(active);
});

test('pending diagnostics are bounded by retained metadata and do not suppress a later actual delivery', () => {
    const measurements = new RowHeightMeasurements(8, 100, 2);
    const firstEpoch = {};
    const freeze = (key: string, epoch: object): void => {
        const mount = measurements.mount(key, epoch, 1);
        let height = 26;
        for (let correction = 0; correction < 3; correction++) {
            measurements.prepare(mount, height + 2, height, 1)!.commit();
            height += 2;
        }
        assert.equal(measurements.prepare(mount, height + 2, height, 1), null);
        measurements.unmount(mount);
    };
    for (let index = 0; index < 20; index++) freeze(String(index), index === 0 ? firstEpoch : {});
    const pending = measurements.takeDiagnostics();
    assert.ok(pending.length <= measurements.size);
    const returned = measurements.mount('0', firstEpoch, 2);
    assert.equal(
        measurements.prepare(returned, 40, 32, 2),
        null,
        'eviction does not renew correction quota',
    );
    assert.deepEqual(
        measurements.takeDiagnostics(),
        ['0'],
        'the evicted diagnostic was never delivered',
    );
    assert.equal(measurements.prepare(returned, 40, 32, 2), null);
    assert.deepEqual(measurements.takeDiagnostics(), []);
    measurements.destroy();
});

test('the explicit causal roster stays bounded independently of its value LRU', () => {
    const measurements = new RowHeightMeasurements(8, 100, 2);
    measurements.setEpochCapacity(3);
    const epoch = {};
    let current = 26;
    const first = measurements.mount('a', epoch, 1);
    for (let i = 0; i < 3; i++) {
        measurements.prepare(first, current + 2, current, 1)!.commit();
        current += 2;
    }
    measurements.unmount(first);
    for (const key of ['b', 'c']) measurements.unmount(measurements.mount(key, {}, 1));
    assert.equal(measurements.size, 2);
    assert.equal(measurements.epochCount, 3);
    assert.throws(() => measurements.mount('d', {}, 1), /capacity/);
    const remount = measurements.mount('a', epoch, 2);
    assert.equal(measurements.prepare(remount, 50, current, 2), null);
    measurements.invalidate('a');
    const next = measurements.mount('a', {}, 3);
    assert.ok(measurements.prepare(next, 50, current, 3));
    measurements.destroy();
    assert.equal(measurements.epochCount, 0);
});
