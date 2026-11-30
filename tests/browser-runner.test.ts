import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { join } from 'node:path';
import { parseArguments, planRuns, playwrightArguments, specFilter } from '../playwright/runner.ts';
import { suites } from '../playwright/suites.ts';

test('runner keeps the values of Playwright options apart from suites and spec filters', () => {
    const options = parseArguments([
        'columns',
        'column-menu',
        '-G',
        'menu',
        '-g',
        'header',
        '--reporter',
        'dot',
        '--workers=1',
        '--headed',
    ]);
    assert.deepEqual(options.suites, ['columns']);
    assert.deepEqual(options.filters, ['column-menu']);
    assert.deepEqual(options.passthrough, [
        '-G',
        'menu',
        '-g',
        'header',
        '--reporter',
        'dot',
        '--workers=1',
        '--headed',
    ]);
    assert.throws(() => parseArguments(['--grep']), /--grep needs a value/);
    assert.throws(() => parseArguments(['--config', 'x.ts']), /set by the runner/);
});

test('runner does not take an option as the value of another option', () => {
    assert.throws(() => parseArguments(['--output', '--dry-run']), /--output needs a value/);
    assert.throws(() => parseArguments(['-g', '--headed']), /-g needs a value/);
    assert.deepEqual(parseArguments(['--grep=-x']).passthrough, ['--grep=-x']);
});

test('runner builds Playwright arguments that keep its reporter, filters and run output', () => {
    const options = parseArguments([
        'columns',
        '--add-reporter=null',
        '--add-reporter',
        'dot',
        '--output',
        'out',
        '--debug',
    ]);
    const { runs } = planRuns(options);
    const args = playwrightArguments(options, runs[1], 'count.ts');
    assert.equal(args[0], 'test');
    assert.deepEqual(args.slice(1, 1 + runs[1].specs.length), runs[1].specs.map(specFilter));
    assert.equal(args[args.indexOf('--add-reporter') + 1], 'count.ts,null,dot');
    assert.equal(args.filter((arg) => arg === '--add-reporter').length, 1);
    assert.equal(args[args.indexOf('--output') + 1], join('out', 'columns', 'chromium-batch2'));
    assert.equal(args.at(-1), '--debug');
});

test('runner rejects every spelling of a config override', () => {
    for (const args of [['-c', 'x.ts'], ['-cx.ts'], ['-xc', 'x.ts'], ['--config=x.ts']])
        assert.throws(() => parseArguments(args), /set by the runner/, args.join(' '));
    assert.deepEqual(parseArguments(['-gcolumn']).passthrough, ['-gcolumn']);
});

test('a later engine option replaces an earlier one and --project options add up', () => {
    assert.equal(parseArguments(['--engines=all', '--project', 'chromium']).engines, 'chromium');
    assert.equal(
        parseArguments(['--project', 'firefox', '--project=webkit']).engines,
        'firefox,webkit',
    );
    assert.equal(parseArguments(['--project', 'firefox', '--engines=all']).engines, 'all');
    const { runs } = planRuns(
        parseArguments(['regression', 'columns', '--engines=all', '--project', 'chromium']),
    );
    assert.ok(runs.every(({ engine }) => engine === 'chromium'));
});

test('runner defaults to each suite engine regardless of NEXTGRID_ENGINES', (t) => {
    setEnv(t, 'NEXTGRID_ENGINES', 'firefox');
    const plan = planRuns(parseArguments([]));
    assert.ok(plan.runs.every(({ engine }) => engine === 'chromium'));
    assert.ok(plan.runs.some(({ suite }) => suite === 'stories'));
    assert.deepEqual(plan.skipped, []);
});

test('runner reports suites that support none of the requested engines', () => {
    const plan = planRuns(parseArguments(['stories', 'columns', '--engines=firefox']));
    assert.deepEqual(plan.skipped, ['stories (chromium only)']);
    assert.ok(plan.runs.every(({ suite, engine }) => suite === 'columns' && engine === 'firefox'));
});

test('runner gives every engine and batch its own run id', () => {
    const { runs } = planRuns(parseArguments(['columns', 'regression', '--engines=all']));
    const ids = runs.map(({ suite, id }) => `${suite}/${id}`);
    assert.equal(new Set(ids).size, ids.length);
    // Batches of the default four specs, numbered from one.
    const batches = Math.ceil(suites.columns.specs.length / 4);
    assert.ok(batches > 1);
    assert.deepEqual(
        ids.filter((id) => id.startsWith('columns/chromium')),
        Array.from({ length: batches }, (_, index) => `columns/chromium-batch${index + 1}`),
    );
    assert.ok(ids.includes('regression/chromium'));
});

test('runner rejects filters that match no spec and escapes spec names', () => {
    assert.throws(() => planRuns(parseArguments(['columns', 'nope'])), /matches: nope/);
    assert.equal(specFilter('a.spec.ts'), '(^|[\\\\/])a\\.spec\\.ts$');
});

function setEnv(t: TestContext, name: string, value: string): void {
    const previous = process.env[name];
    process.env[name] = value;
    t.after(() => {
        if (previous === undefined) delete process.env[name];
        else process.env[name] = previous;
    });
}
