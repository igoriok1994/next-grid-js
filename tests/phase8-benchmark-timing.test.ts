import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TimingLedger } from './fixtures/phase8Timing.ts';

test('timing attributes synchronous work once and partitions deferred rendering', () => {
    let clock = 0;
    const timing = new TimingLedger(() => clock);
    timing.start();
    timing.run('command', () => {
        clock += 2;
        timing.run('render', () => {
            clock += 3;
        });
        clock += 1;
    });
    clock += 20;
    timing.run('continuation', () => {
        clock += 4;
        timing.run('render', () => {
            clock += 5;
            timing.run('continuation', () => {
                clock += 2;
            });
            clock += 1;
        });
        clock += 3;
    });
    assert.deepEqual(timing.finish(), { command: 6, continuation: 9, render: 6 });
});

test('timing closes scopes on errors and rejects invalid clocks', () => {
    let clock = 0;
    const timing = new TimingLedger(() => clock);
    timing.start();
    assert.throws(
        () =>
            timing.run('command', () => {
                clock = 1;
                throw new Error('fixture rejection');
            }),
        /fixture rejection/,
    );
    assert.equal(timing.finish().command, 1);
    timing.start();
    assert.throws(
        () =>
            timing.run('command', () => {
                clock = 0;
            }),
        /monotonic/,
    );
});
