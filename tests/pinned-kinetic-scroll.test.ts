import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { PinnedKineticScroll } from '../src/grid/PinnedKineticScroll.ts';

function launch(x = 20, y = 40): PinnedKineticScroll {
    const scroll = new PinnedKineticScroll();
    scroll.begin(0, { x: 0, y: 0 });
    scroll.sample(20, { x, y });
    assert.equal(scroll.release(20), true);
    return scroll;
}

describe('Experimental pinned kinetic scroll (no scheduler or native gesture ownership)', () => {
    test('integrates actual velocity with exact exponential displacement and decay', () => {
        const scroll = launch();
        const steps: { x: number; y: number }[] = [];
        const move = (x: number, y: number): { x: number; y: number } => {
            steps.push({ x, y });
            return { x, y };
        };
        scroll.advance(36, move);
        scroll.advance(52, move);
        const expected = 240 * (1 - Math.exp(-16 / 240));
        assert.ok(Math.abs(steps[0].x - expected) < 1e-9);
        assert.ok(Math.abs(steps[0].y - 2 * expected) < 1e-9);
        assert.ok(Math.abs(steps[1].x - expected * Math.exp(-16 / 240)) < 1e-9);
    });

    test('caps release speed at 3 px/ms and frame time at 32ms', () => {
        const scroll = launch(1000, -1000);
        let displacement = { x: 0, y: 0 };
        scroll.advance(220, (x, y) => (displacement = { x, y }));
        const limit = 3 * 240 * (1 - Math.exp(-32 / 240));
        assert.ok(Math.abs(displacement.x - limit) < 1e-9);
        assert.ok(Math.abs(displacement.y + limit) < 1e-9);
    });

    test('duplicate frame time never moves twice and backward time cancels', () => {
        const scroll = launch();
        let calls = 0;
        const move = (x: number, y: number): { x: number; y: number } => {
            calls++;
            return { x, y };
        };
        scroll.advance(36, move);
        scroll.advance(36, move);
        assert.equal(calls, 1);
        assert.equal(scroll.advance(35, move), false);
        assert.equal(calls, 1);
    });

    test('rejects stale releases, stationary contacts and zero-duration samples', () => {
        const scroll = new PinnedKineticScroll();
        scroll.begin(0, { x: 0, y: 0 });
        scroll.sample(20, { x: 0, y: 40 });
        assert.equal(scroll.release(101), false);
        scroll.begin(200, { x: 0, y: 0 });
        scroll.sample(220, { x: 0, y: 0 });
        assert.equal(scroll.release(220), false);
        scroll.begin(300, { x: 0, y: 0 });
        scroll.sample(300, { x: 0, y: 40 });
        assert.equal(scroll.release(300), false);
    });

    test('release excludes samples older than its own 80ms window', () => {
        const scroll = new PinnedKineticScroll();
        scroll.begin(0, { x: 0, y: 0 });
        scroll.sample(20, { x: 20, y: 20 });
        assert.equal(scroll.release(100), false);
    });

    test('uses only recent consumed positions and preserves signed RTL/reverse movement', () => {
        const scroll = new PinnedKineticScroll();
        scroll.begin(0, { x: 0, y: 0 });
        scroll.sample(20, { x: 500, y: 500 });
        scroll.sample(100, { x: 400, y: 400 });
        scroll.sample(120, { x: 380, y: 360 });
        assert.equal(scroll.release(120), true);
        scroll.advance(136, (x, y) => {
            const expected = 240 * (1 - Math.exp(-16 / 240));
            assert.ok(Math.abs(x + expected) < 1e-9);
            assert.ok(Math.abs(y + 2 * expected) < 1e-9);
            return { x, y };
        });
    });

    test('stops a clamped axis independently and stops when both native displacements are zero', () => {
        const scroll = launch();
        scroll.advance(36, (_x, y) => ({ x: 0, y }));
        assert.equal(scroll.isActive(), true);
        scroll.advance(52, (x) => {
            assert.equal(x, 0);
            return { x: 0, y: 0 };
        });
        assert.equal(scroll.isActive(), false);
    });

    test('partial boundary movement is retained but cancels its velocity', () => {
        const scroll = launch();
        scroll.advance(36, (_x, y) => ({ x: 5, y }));
        scroll.advance(52, (x, y) => {
            assert.equal(x, 0);
            return { x, y };
        });
    });

    test('small native pixel rounding is not mistaken for a boundary', () => {
        const scroll = launch();
        scroll.advance(36, (x, y) => ({ x: Math.round(x), y: Math.round(y) }));
        scroll.advance(52, (x, y) => {
            assert.ok(x > 0 && y > 0);
            return { x, y };
        });
    });

    test('settles below threshold without scheduling or lingering state', () => {
        const scroll = launch(1, 1);
        let now = 20;
        while (scroll.isActive() && now < 1520) {
            now += 16;
            scroll.advance(now, (x, y) => ({ x, y }));
        }
        assert.ok(now < 1520);
        assert.equal(scroll.isActive(), false);
    });

    test('1500ms wall deadline stops before a stalled frame can write', () => {
        const scroll = launch();
        assert.equal(
            scroll.advance(1520, () => assert.fail('expired motion wrote')),
            false,
        );
    });

    test('cancel is idempotent, clears contact and motion, and allows a fresh gesture', () => {
        const scroll = launch();
        scroll.cancel();
        scroll.cancel();
        assert.equal(scroll.isActive(), false);
        assert.equal(scroll.release(40), false);
        scroll.advance(60, () => assert.fail('canceled motion wrote'));
        scroll.begin(100, { x: 5, y: 5 });
        scroll.sample(120, { x: 25, y: 25 });
        assert.equal(scroll.release(120), true);
    });

    test('invalid clocks/coordinates cancel instead of creating nonfinite motion', () => {
        const scroll = launch();
        scroll.advance(Number.NaN, () => assert.fail('invalid time wrote'));
        assert.equal(scroll.isActive(), false);
        scroll.begin(100, { x: 0, y: 0 });
        scroll.sample(99, { x: 10, y: 10 });
        assert.equal(scroll.release(100), false);
        scroll.begin(200, { x: Number.POSITIVE_INFINITY, y: 0 });
        assert.equal(scroll.release(200), false);
    });
});
