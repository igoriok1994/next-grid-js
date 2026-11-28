import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { selectedEngines, suites } from '../playwright/suites.ts';

const browserDir = fileURLToPath(new URL('./browser/', import.meta.url));
const configDir = fileURLToPath(new URL('../playwright/', import.meta.url));

test('every browser spec belongs to exactly one suite', () => {
    const owners = new Map<string, string[]>();
    for (const [name, suite] of Object.entries(suites))
        for (const spec of suite.specs) owners.set(spec, [...(owners.get(spec) ?? []), name]);
    const specs = readdirSync(browserDir).filter((file) => file.endsWith('.spec.ts'));
    assert.deepEqual(
        specs.filter((spec) => owners.get(spec)?.length !== 1),
        [],
        'Add each spec to one suite in playwright/suites.ts',
    );
    assert.deepEqual(
        [...owners.keys()].filter((spec) => !specs.includes(spec)),
        [],
        'Remove suite entries for specs that no longer exist',
    );
    const nested = readdirSync(browserDir, { recursive: true, encoding: 'utf8' }).filter(
        (file) => file.endsWith('.spec.ts') && !specs.includes(file),
    );
    assert.deepEqual(nested, [], 'Keep spec files directly in tests/browser');
});

test('every suite has one config and fixture pages stay out of the spec directory', () => {
    const configs = readdirSync(configDir)
        .filter((file) => file.endsWith('.config.ts'))
        .map((file) => file.slice(0, -'.config.ts'.length))
        .sort();
    assert.deepEqual(configs, Object.keys(suites).sort());
    assert.deepEqual(
        readdirSync(browserDir).filter(
            (file) => !file.endsWith('.spec.ts') && file !== 'harness' && file !== 'tsconfig.json',
        ),
        [],
        'Place fixture pages and helpers in tests/browser/harness',
    );
});

test('engine selection defaults to one engine and filters requests by suite support', (t) => {
    setEnv(t, 'NEXTGRID_ENGINES', 'all');
    assert.deepEqual(selectedEngines(suites.columns, undefined), ['chromium']);
    assert.deepEqual(selectedEngines(suites.columns, 'all'), ['chromium', 'firefox', 'webkit']);
    assert.deepEqual(selectedEngines(suites.columns, 'webkit, firefox'), ['firefox', 'webkit']);
    assert.deepEqual(selectedEngines(suites.stories, 'all'), ['chromium']);
    assert.deepEqual(selectedEngines(suites.stories, 'firefox'), []);
    assert.throws(() => selectedEngines(suites.columns, 'edge'), /unknown engine: edge/);
});

function setEnv(t: TestContext, name: string, value: string): void {
    const previous = process.env[name];
    process.env[name] = value;
    t.after(() => {
        if (previous === undefined) delete process.env[name];
        else process.env[name] = previous;
    });
}
