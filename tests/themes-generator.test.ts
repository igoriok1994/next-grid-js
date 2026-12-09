import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { parseHex, toOklch } from '../src/themes/color.ts';
import { createGridTheme, type GridThemeTokens } from '../src/themes/createGridTheme.ts';
import { INDICATOR_PAIRS, TEXT_PAIRS } from '../src/themes/mapping.ts';
import {
    containerTokens,
    contrastFailures,
    mixinTokens,
    NON_TEXT,
    resolveHex,
    TEXT,
} from './contrast-pairs.ts';

const ACCENTS = [
    '#5e6ad2',
    '#0e9f6e',
    '#0f8b9c',
    '#ffff00',
    '#fde047',
    '#000080',
    '#808080',
    '#ff0000',
    '#111111',
    '#f5f5f5',
];
const TINTS = [undefined, '#64748b', '#0e9f6e'];
const SCHEMES = ['light', 'dark'] as const;

/** A hex, `rgb(a)(...)`, `transparent`, a shadow (`none` or one with a color) or a `var()` alias to one. */
function isColor(tokens: ReadonlyMap<string, string>, value: string, depth = 0): boolean {
    if (depth > 10) return false;
    const alias = /^var\(--next-grid-([a-z0-9-]+)\)$/.exec(value);
    if (alias) {
        const target = tokens.get(alias[1]!);
        return target !== undefined && isColor(tokens, target, depth + 1);
    }
    return (
        /^#[0-9a-f]{3,8}$/i.test(value) ||
        /^rgba?\(/.test(value) ||
        value === 'transparent' ||
        value === 'none' ||
        /rgba?\(|#[0-9a-f]{3,8}\b/i.test(value)
    );
}

function colorTokens(scheme: 'light' | 'dark'): string[] {
    const mixin = mixinTokens(`next-grid-${scheme}-tokens`);
    const all = new Map([...containerTokens, ...mixin]);
    return [...all].filter(([, value]) => isColor(all, value)).map(([key]) => key);
}

function hueOf(hex: string): number {
    return toOklch(parseHex(hex)).h;
}

function hueDistance(a: number, b: number): number {
    const d = Math.abs(a - b) % 360;
    return d > 180 ? 360 - d : d;
}

const asMap = (tokens: GridThemeTokens): Map<string, string> => new Map(Object.entries(tokens));

describe('createGridTheme tokens', () => {
    const theme = createGridTheme({ accent: '#5e6ad2' });

    for (const scheme of SCHEMES) {
        test(`${scheme}: covers every color token of tokens.scss, nothing more`, () => {
            const expected = colorTokens(scheme);
            assert.ok(expected.includes('focus-color') && expected.includes('fill-handle-color'));
            const own = Object.keys(theme[scheme]);
            const geometry = Object.keys(theme.geometry);
            const missing = expected.filter((key) => !own.includes(key) && !geometry.includes(key));
            const extra = own.filter((key) => !expected.includes(key));
            const duplicated = own.filter((key) => geometry.includes(key));
            assert.deepEqual(
                { missing, extra, duplicated },
                { missing: [], extra: [], duplicated: [] },
            );
        });
    }

    test('geometry and compact carry the shared sizes', () => {
        assert.equal(theme.geometry['row-height'], '36px');
        assert.equal(theme.geometry['header-row-height'], '38px');
        assert.equal(theme.geometry['font-size'], '13px');
        assert.equal(theme.geometry['font-size-header'], '12px');
        assert.equal(theme.geometry['font-weight-header'], '500');
        assert.equal(theme.geometry['cell-padding'], '0 12px');
        assert.equal(theme.geometry['border-radius'], '10px');
        assert.equal(theme.geometry['font-family'], "Inter, 'Segoe UI', system-ui, sans-serif");
        assert.equal(theme.geometry['column-divider-color'], 'transparent');
        assert.equal(theme.geometry['header-column-divider-color'], 'transparent');
        assert.equal(theme.compact['row-height'], '30px');
        assert.equal(theme.compact['header-row-height'], '32px');
        assert.equal(theme.name, 'custom');
        assert.equal(theme.css, '');
    });

    test('contrast sweep: AA pairs for every accent, tint and scheme', () => {
        const failures: string[] = [];
        for (const accent of ACCENTS)
            for (const tint of TINTS) {
                const swept = createGridTheme(tint === undefined ? { accent } : { accent, tint });
                for (const scheme of SCHEMES)
                    for (const failure of contrastFailures(asMap(swept[scheme])))
                        failures.push(`${accent}/${tint ?? 'grey'}/${scheme}: ${failure}`);
            }
        assert.deepEqual(failures, []);
    });

    test('error colors stay red whatever the accent', () => {
        const failures: string[] = [];
        for (const accent of ACCENTS) {
            const swept = createGridTheme({ accent });
            for (const scheme of SCHEMES) {
                const tokens = asMap(swept[scheme]);
                for (const token of [
                    'cell-error-text',
                    'cell-error-outline',
                    'data-error-text',
                    'editor-invalid-border',
                ]) {
                    const hue = hueOf(resolveHex(tokens, token));
                    if (!(hue <= 40 || hue >= 340))
                        failures.push(`${accent}/${scheme}: ${token} hue ${hue.toFixed(0)}`);
                }
            }
        }
        assert.deepEqual(failures, []);
    });

    test('the correction pass moves only failing foregrounds', () => {
        // Jade's accent passes on the surfaces but not on its own cell selection: the selection
        // border gets its own darker copy and the focus color stays the user's color.
        const jade = createGridTheme({ accent: '#0e9f6e', tint: '#0e9f6e' }).light;
        assert.equal(jade['focus-color'], '#0e9f6e');
        assert.match(jade['cell-selected-border']!, /^#[0-9a-f]{6}$/);
        assert.notEqual(jade['cell-selected-border'], '#0e9f6e');
        assert.equal(
            createGridTheme({ accent: '#5e6ad2' }).light['cell-selected-border'],
            'var(--next-grid-focus-color)',
        );
        // Yellow cannot mark focus on a light surface as given; it darkens along its own scale.
        const yellow = createGridTheme({ accent: '#ffff00' });
        assert.notEqual(yellow.light['focus-color'], '#ffff00');
        assert.ok(hueDistance(hueOf(yellow.light['focus-color']!), hueOf('#ffff00')) <= 10);
        assert.equal(yellow.dark['focus-color'], '#ffff00');
    });

    test('the generator corrects exactly the pairs the contrast test checks', () => {
        assert.deepEqual(TEXT_PAIRS, TEXT);
        assert.deepEqual(INDICATOR_PAIRS, NON_TEXT);
    });

    test('is deterministic', () => {
        const input = { accent: '#0f8b9c', tint: '#64748b', name: 'fjord' };
        assert.deepEqual(createGridTheme(input), createGridTheme(input));
    });

    test('rejects invalid colors and names with a TypeError', () => {
        assert.throws(() => createGridTheme({ accent: 'red' }), TypeError);
        assert.throws(() => createGridTheme({ accent: '#5e6ad2', name: 'Jade' }), TypeError);
        assert.throws(() => createGridTheme({ accent: '#5e6ad2', tint: 'rgb(1,2,3)' }), TypeError);
        assert.throws(
            () => createGridTheme({ accent: '#5e6ad2', dark: { accent: '#12345' } }),
            TypeError,
        );
        assert.equal(createGridTheme({ accent: '#5e6ad2', name: 'my-theme2' }).name, 'my-theme2');
    });

    test('dark.accent overrides the accent of the dark scheme only', () => {
        const overridden = createGridTheme({ accent: '#5e6ad2', dark: { accent: '#7c86f0' } });
        assert.ok(hueDistance(hueOf(overridden.dark['focus-color']!), hueOf('#7c86f0')) <= 5);
        // An accent that already contrasts stays exactly as given.
        assert.equal(overridden.dark['focus-color'], '#7c86f0');
        assert.equal(overridden.light['focus-color'], '#5e6ad2');

        const green = createGridTheme({ accent: '#5e6ad2', dark: { accent: '#34d399' } });
        assert.ok(hueDistance(hueOf(green.dark['focus-color']!), hueOf('#34d399')) <= 5);
        assert.ok(hueDistance(hueOf(green.light['focus-color']!), hueOf('#5e6ad2')) <= 5);
    });
});
