import assert from 'node:assert/strict';
import { test } from 'node:test';
import { summarizePhase8Cpu, type CpuSample } from './fixtures/phase8CpuVerdict.ts';

const timing = { command: 1, continuation: 2, render: 3 };
const down = { axis: 'down', p95: 1 } as const;
const up = { axis: 'up', p95: 2 } as const;
const across = { axis: 'across', p95: 3 } as const;
const complete = { timing, scroll: [down, up, across] };

test('rejects missing, short, misordered or duplicate scroll legs in any sample', () => {
    const invalid = [
        { timing },
        { timing, scroll: [] },
        { timing, scroll: [down, across] },
        { timing, scroll: [up, down, across] },
        { timing, scroll: [down, down, across] },
    ];
    for (const sample of invalid) {
        assert.throws(
            () => summarizePhase8Cpu('V/scroll', [[sample, complete]]),
            /session 1.*sample 1.*down, up, across/,
        );
        assert.throws(
            () => summarizePhase8Cpu('V/scroll', [[complete], [complete, sample]]),
            /session 2.*sample 2.*down, up, across/,
        );
        assert.throws(
            () => summarizePhase8Cpu('V/scroll', [[{ ...sample, warmup: true }, complete]]),
            /session 1.*warmup.*down, up, across/,
        );
    }
});

test('uses rank 24 out of 25 and takes the median of three session p95s', () => {
    const sessions = [40, 10, 20].map((base) => [
        { timing: { command: 1000, continuation: 1000, render: 1000 }, warmup: true },
        ...Array.from({ length: 25 }, (_, i) => ({
            timing: { command: base + 25 - i, continuation: 5, render: base + i },
        })),
    ]);
    const result = summarizePhase8Cpu('V/rebuild', sessions);
    assert.deepEqual(
        result.results.map(({ ca, render }) => [ca.p50, ca.p95, render.p95]),
        [
            [58, 69, 63],
            [28, 39, 33],
            [38, 49, 43],
        ],
    );
    assert.deepEqual(result.p95, { ca: 49, render: 43, scroll: undefined });
});

test('checks each median scroll leg p95 against the inclusive 8 ms limit', () => {
    const scrollSample = (value: number): CpuSample => ({
        timing,
        scroll: [down, { ...up, p95: value }, { ...across, p95: 8 }],
    });
    const result = summarizePhase8Cpu('V/scroll', [
        [scrollSample(2)],
        Array.from({ length: 25 }, (_, i) => scrollSample(i === 0 ? 99 : i === 1 ? 9 : 7)),
        [scrollSample(12)],
    ]);
    assert.deepEqual(result.p95.scroll, [1, 9, 8]);
    assert.equal(result.budgetFailures.length, 1);
    assert.match(result.budgetFailures[0], /V\/scroll.*up.*9.*8/);
    assert.deepEqual(summarizePhase8Cpu('V/scroll', [[scrollSample(8)]]).budgetFailures, []);
});

test('checks C+A and render separately against the inclusive case budgets', () => {
    const verdict = (continuation: number, render: number): readonly string[] =>
        summarizePhase8Cpu('V/rebuild', [[{ timing: { command: 87, continuation, render } }]])
            .budgetFailures;
    assert.deepEqual(verdict(5, 8), []);
    assert.match(verdict(6, 8).join('\n'), /C\+A.*93.*92/);
    assert.match(verdict(5, 9).join('\n'), /R for V\/rebuild.*9.*8/);
    assert.equal(verdict(6, 9).length, 2);
});

test('fails invalid timing evidence instead of producing a verdict', () => {
    assert.throws(
        () => summarizePhase8Cpu('V/rebuild', [[{ timing: { ...timing, render: NaN } }]]),
        /Invalid benchmark percentile input/,
    );
    assert.throws(
        () => summarizePhase8Cpu('V/rebuild', [[]]),
        /Invalid benchmark percentile input/,
    );
});
