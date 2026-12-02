import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';

/**
 * WCAG AA contrast of the theme tokens (Phase 9 WP5): 4.5:1 for text on its background and 3:1
 * for focus rings, selection borders and other boundaries a user must see.
 */

const source = readFileSync('src/styles/tokens.scss', 'utf8');

function mixin(name: string): Map<string, string> {
    const start = source.indexOf(`@mixin ${name}`);
    const body = source.slice(source.indexOf('{', start) + 1, source.indexOf('\n}', start));
    const result = new Map<string, string>();
    for (const [, key, value] of body.matchAll(/--next-grid-([a-z0-9-]+):\s*([^;]+);/g))
        result.set(key, value.trim());
    return result;
}

const containerBody = ((): Map<string, string> => {
    const start = source.indexOf('.grid-container {');
    const body = source.slice(start, source.indexOf('\n}', start));
    const result = new Map<string, string>();
    for (const [, key, value] of body.matchAll(/--next-grid-([a-z0-9-]+):\s*([^;]+);/g))
        result.set(key, value.trim());
    return result;
})();

const THEMES = {
    light: new Map([...containerBody, ...mixin('next-grid-light-tokens')]),
    dark: new Map([...containerBody, ...mixin('next-grid-dark-tokens')]),
};

function color(theme: Map<string, string>, token: string, depth = 0): [number, number, number] {
    assert.ok(depth < 10, `Token cycle at ${token}`);
    const value = theme.get(token);
    assert.ok(value, `Undeclared token ${token}`);
    const alias = /^var\(--next-grid-([a-z0-9-]+)\)$/.exec(value);
    if (alias) return color(theme, alias[1], depth + 1);
    const hex = /^#([0-9a-f]{6})$/i.exec(value);
    assert.ok(hex, `${token} is not an opaque hex color: ${value}`);
    return [0, 2, 4].map((index) => parseInt(hex[1].slice(index, index + 2), 16)) as [
        number,
        number,
        number,
    ];
}

function luminance([r, g, b]: [number, number, number]): number {
    const linear = (channel: number): number => {
        const value = channel / 255;
        return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

function ratio(theme: Map<string, string>, foreground: string, background: string): number {
    const [a, b] = [luminance(color(theme, foreground)), luminance(color(theme, background))];
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

/** [foreground, background] pairs the grid draws text with. */
const TEXT: readonly [string, string][] = [
    ['text-primary', 'bg-color'],
    ['text-primary', 'row-bg'],
    ['text-primary', 'row-alt-bg'],
    ['text-primary', 'row-hover-bg'],
    ['text-secondary', 'bg-color'],
    ['text-secondary', 'footer-bg'],
    ['loading-text', 'row-bg'],
    ['header-text', 'header-bg'],
    ['header-hover-text', 'header-hover-bg'],
    ['header-sorted-text', 'header-bg'],
    ['row-selected-text', 'row-selected-bg'],
    ['cell-selected-text', 'cell-selected-bg'],
    ['cell-selected-inactive-text', 'cell-selected-inactive-bg'],
    ['cell-error-text', 'cell-error-bg'],
    ['text-primary', 'control-bg'],
    ['text-primary', 'control-hover-bg'],
];

/** Boundaries and indicators that must stand out from what is behind them. */
const NON_TEXT: readonly [string, string][] = [
    ['focus-color', 'row-bg'],
    ['focus-color', 'row-alt-bg'],
    ['focus-color', 'header-bg'],
    ['control-focus-color', 'control-bg'],
    ['control-focus-color', 'footer-bg'],
    ['cell-selected-border', 'cell-selected-bg'],
    ['checkbox-accent', 'row-bg'],
    ['cell-error-outline', 'cell-error-bg'],
    ['editor-invalid-border', 'control-bg'],
];

describe('theme contrast (WCAG AA)', () => {
    for (const [name, theme] of Object.entries(THEMES)) {
        test(`${name}: text has 4.5:1 and indicators have 3:1`, () => {
            const failures = [
                ...TEXT.filter(([fg, bg]) => ratio(theme, fg, bg) < 4.5).map(
                    ([fg, bg]) => `${fg} on ${bg}: ${ratio(theme, fg, bg).toFixed(2)}`,
                ),
                ...NON_TEXT.filter(([fg, bg]) => ratio(theme, fg, bg) < 3).map(
                    ([fg, bg]) => `${fg} on ${bg}: ${ratio(theme, fg, bg).toFixed(2)}`,
                ),
            ];
            assert.deepEqual(failures, []);
        });
    }

    test('the calculation matches known ratios', () => {
        const probe = new Map([
            ['black', '#000000'],
            ['white', '#ffffff'],
            ['hairline', '#dddddd'],
        ]);
        assert.equal(ratio(probe, 'black', 'white').toFixed(2), '21.00');
        // Decorative hairlines are exempt, and this one is far below 3:1.
        assert.ok(ratio(probe, 'hairline', 'white') < 1.5);
    });
});
