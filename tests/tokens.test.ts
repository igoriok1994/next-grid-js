import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';

/**
 * The `--next-grid-*` tokens (Phase 9 WP5): every token the stylesheet reads is declared in
 * tokens.scss, and each fallback in grid.scss equals the declared default, so the grid looks the
 * same with or without tokens.scss.
 */

const tokens = readFileSync('src/styles/tokens.scss', 'utf8');
const grid = readFileSync('src/styles/grid.scss', 'utf8');

/** Custom properties the grid computes and sets itself while it runs; they are not public. */
const INTERNAL = new Set([
    'current-range-border',
    'current-row-selected-bg',
    'hierarchy-level',
    'layout-height',
    'layout-width',
    'range-top-segments',
    'range-bottom-segments',
    'range-start-segments',
    'range-end-segments',
    'range-segment-color',
]);

/** The body of `@mixin name { ... }` or of the first rule `selector { ... }`. */
function block(source: string, opening: string): string {
    const start = source.indexOf(opening);
    assert.ok(start >= 0, `Missing ${opening}`);
    let depth = 0;
    for (let index = source.indexOf('{', start); index < source.length; index++) {
        if (source[index] === '{') depth++;
        else if (source[index] === '}' && --depth === 0)
            return source.slice(source.indexOf('{', start) + 1, index);
    }
    throw new Error(`Unclosed ${opening}`);
}

function declarations(body: string): Map<string, string> {
    const result = new Map<string, string>();
    for (const [, name, value] of body.matchAll(/--next-grid-([a-z0-9-]+):\s*([^;]+);/g))
        result.set(name, value.trim());
    return result;
}

const light = new Map([
    ...declarations(block(tokens, '@mixin next-grid-light-tokens')),
    ...declarations(block(tokens, '.grid-container {')),
]);
const dark = declarations(block(tokens, '@mixin next-grid-dark-tokens'));

/** Every `var(--next-grid-name[, fallback])` in grid.scss, with balanced parentheses. */
function uses(source: string): { name: string; fallback: string | null }[] {
    const result: { name: string; fallback: string | null }[] = [];
    for (const match of source.matchAll(/var\(--next-grid-([a-z0-9-]+)/g)) {
        let depth = 1;
        let index = match.index + match[0].length;
        const start = index;
        for (; depth > 0; index++) {
            if (source[index] === '(') depth++;
            else if (source[index] === ')') depth--;
        }
        const rest = source.slice(start, index - 1).trim();
        result.push({
            name: match[1],
            fallback: rest.startsWith(',') ? rest.slice(1).trim() : null,
        });
    }
    return result;
}

const normalize = (value: string): string => value.replace(/\s+/g, ' ').toLowerCase();

/** A value with every `var(--next-grid-*)` replaced by its light default or its fallback. */
function resolveLight(value: string, depth = 0): string {
    assert.ok(depth < 10, `Token cycle in ${value}`);
    const use = uses(value)[0];
    if (!use) return normalize(value);
    const start = value.indexOf(`var(--next-grid-${use.name}`);
    let level = 0;
    let end = start;
    for (; end < value.length; end++) {
        if (value[end] === '(') level++;
        else if (value[end] === ')' && --level === 0) break;
    }
    const replacement = light.get(use.name) ?? use.fallback ?? '';
    return resolveLight(
        value.slice(0, start) + resolveLight(replacement, depth + 1) + value.slice(end + 1),
        depth + 1,
    );
}

/**
 * Public tokens that tokens.scss leaves undeclared on purpose: grid.scss falls back to the cell and
 * header border colors at the cell itself, so a rule on those tokens below the container still
 * applies. Only a theme sets them.
 */
const FALLBACK_ONLY = new Set(['column-divider-color', 'header-column-divider-color']);

describe('grid tokens', () => {
    test('every token the stylesheet reads is declared', () => {
        const missing = [
            ...new Set(
                uses(grid)
                    .map((use) => use.name)
                    .filter(
                        (name) =>
                            !INTERNAL.has(name) && !FALLBACK_ONLY.has(name) && !light.has(name),
                    ),
            ),
        ];
        assert.deepEqual(missing, []);
    });

    test('every fallback equals the declared default', () => {
        const mismatches = uses(grid)
            .filter((use) => use.fallback !== null && light.has(use.name))
            .filter((use) => resolveLight(use.fallback!) !== resolveLight(light.get(use.name)!))
            .map((use) => `${use.name}: ${use.fallback} (declared ${light.get(use.name)})`);
        assert.deepEqual([...new Set(mismatches)], []);
    });

    test('the dark theme overrides only declared color tokens', () => {
        for (const name of dark.keys()) assert.ok(light.has(name), `${name} is dark-only`);
    });
});
