import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

/**
 * Shared WCAG helpers and the token pairs the grid must keep readable: 4.5:1 for text on its
 * background and 3:1 for focus rings, selection borders and other boundaries a user must see.
 */

type Channels = [number, number, number];

const source = readFileSync('src/styles/tokens.scss', 'utf8');

function declarations(body: string): Map<string, string> {
    const result = new Map<string, string>();
    for (const [, key, value] of body.matchAll(/--next-grid-([a-z0-9-]+):\s*([^;]+);/g))
        result.set(key, value.trim());
    return result;
}

/** Tokens declared in one of the scheme mixins of `tokens.scss`, keyed without the prefix. */
export function mixinTokens(
    name: 'next-grid-light-tokens' | 'next-grid-dark-tokens',
): Map<string, string> {
    const start = source.indexOf(`@mixin ${name}`);
    return declarations(source.slice(source.indexOf('{', start) + 1, source.indexOf('\n}', start)));
}

/** Tokens declared directly in the `.grid-container` block of `tokens.scss`. */
export const containerTokens: ReadonlyMap<string, string> = ((): Map<string, string> => {
    const start = source.indexOf('.grid-container {');
    return declarations(source.slice(start, source.indexOf('\n}', start)));
})();

function color(theme: ReadonlyMap<string, string>, token: string, depth = 0): Channels {
    assert.ok(depth < 10, `Token cycle at ${token}`);
    const value = theme.get(token);
    assert.ok(value, `Undeclared token ${token}`);
    const alias = /^var\(--next-grid-([a-z0-9-]+)\)$/.exec(value);
    if (alias) return color(theme, alias[1]!, depth + 1);
    const hex = /^#([0-9a-f]{6})$/i.exec(value);
    assert.ok(hex, `${token} is not an opaque hex color: ${value}`);
    return [0, 2, 4].map((index) => parseInt(hex[1]!.slice(index, index + 2), 16)) as Channels;
}

/** The opaque `#rrggbb` a token resolves to, following `var()` aliases. */
export function resolveHex(theme: ReadonlyMap<string, string>, token: string): string {
    return `#${color(theme, token)
        .map((channel) => channel.toString(16).padStart(2, '0'))
        .join('')}`;
}

export function luminance([r, g, b]: Channels): number {
    const linear = (channel: number): number => {
        const value = channel / 255;
        return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

export function ratio(
    theme: ReadonlyMap<string, string>,
    foreground: string,
    background: string,
): number {
    const [a, b] = [luminance(color(theme, foreground)), luminance(color(theme, background))];
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

/** [foreground, background] pairs the grid draws text with. */
export const TEXT: readonly (readonly [string, string])[] = [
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
export const NON_TEXT: readonly (readonly [string, string])[] = [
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

/** Every pair below its WCAG minimum, as `fg on bg: ratio`. */
export function contrastFailures(theme: ReadonlyMap<string, string>): string[] {
    const below = (pairs: typeof TEXT, minimum: number): string[] =>
        pairs
            .filter(([fg, bg]) => ratio(theme, fg, bg) < minimum)
            .map(([fg, bg]) => `${fg} on ${bg}: ${ratio(theme, fg, bg).toFixed(2)}`);
    return [...below(TEXT, 4.5), ...below(NON_TEXT, 3)];
}
