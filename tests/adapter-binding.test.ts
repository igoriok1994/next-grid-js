import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

/**
 * The React, Vue and Svelte adapters share one framework-neutral binding of a grid to props.
 * Each package keeps its own copy so it builds alone; the copies must stay identical.
 */
test('the adapters keep identical copies of the shared binding', () => {
    const read = (name: string): string =>
        readFileSync(
            new URL(`../packages/${name}/src/binding.ts`, import.meta.url),
            'utf8',
        ).replace(/\r\n/g, '\n');
    const react = read('next-grid-react');
    assert.equal(read('next-grid-vue'), react, 'next-grid-vue differs from next-grid-react');
    assert.equal(read('next-grid-svelte'), react, 'next-grid-svelte differs from next-grid-react');
});
