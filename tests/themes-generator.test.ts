import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { parseHex, toOklch } from '../src/themes/color.ts';
import { createGridTheme, type GridThemeTokens } from '../src/themes/createGridTheme.ts';
import { renderThemeCss } from '../src/themes/css.ts';
import { INDICATOR_PAIRS, TEXT_PAIRS } from '../src/themes/mapping.ts';
import { THEME_PRESETS } from '../src/themes/presets.ts';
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
            // The two divider tokens are set by the geometry only: tokens.scss leaves them to the
            // fallbacks in grid.scss, so an application rule on the border tokens still applies.
            const geometryOnly = geometry.filter(
                (key) => key.endsWith('-color') && !expected.includes(key),
            );
            assert.deepEqual(
                { missing, extra, duplicated, geometryOnly },
                {
                    missing: [],
                    extra: [],
                    duplicated: [],
                    geometryOnly: ['column-divider-color', 'header-column-divider-color'],
                },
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
        assert.throws(
            () => createGridTheme({ accent: '#5e6ad2', name: 'default' }),
            (error: unknown) => error instanceof TypeError && /name/.test(error.message),
        );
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

/** Euclidean distance in OKLab, the space OKLCH is the polar form of. */
function distance(a: string, b: string): number {
    const lab = (hex: string): [number, number, number] => {
        const { l, c, h } = toOklch(parseHex(hex));
        const rad = (h * Math.PI) / 180;
        return [l, c * Math.cos(rad), c * Math.sin(rad)];
    };
    const [x, y] = [lab(a), lab(b)];
    return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]);
}

// The approved previews (planning/themes-design.md, Starting Palettes): accent, surface, header,
// border, text, row selected, cell selected.
const ANCHORS = {
    slate: {
        light: ['#5e6ad2', '#ffffff', '#ffffff', '#e5e7eb', '#111827', '#f0f1fd', '#e3e6fb'],
        dark: ['#7c86f0', '#16171b', '#16171b', '#26282e', '#e6e7ea', '#20233c', '#2a2f55'],
    },
    jade: {
        light: ['#0e9f6e', '#fbfdfc', '#edf6f1', '#d6e6dd', '#0f2a1f', '#dcf3e6', '#bfe8d1'],
        dark: ['#34d399', '#0c1714', '#10211b', '#1d332b', '#dbeee5', '#123a2b', '#175339'],
    },
    fjord: {
        light: ['#0f8b9c', '#fbfcfd', '#edf2f7', '#d6dfe8', '#1b2733', '#ddf1f4', '#bde5eb'],
        dark: ['#3cc3d4', '#111821', '#16212c', '#233140', '#dfe7ef', '#143640', '#194a56'],
    },
} as const;
const ANCHOR_TOKENS = [
    'focus-color',
    'bg-color',
    'header-bg',
    'border-color',
    'text-primary',
    'row-selected-bg',
    'cell-selected-bg',
] as const;

describe('presets', () => {
    for (const name of ['slate', 'jade', 'fjord'] as const) {
        const theme = createGridTheme(THEME_PRESETS[name]);
        for (const scheme of SCHEMES)
            test(`${name} ${scheme} stays within 0.03 of its anchors`, () => {
                const tokens = asMap(theme[scheme]);
                const anchors = ANCHORS[name][scheme];
                assert.equal(theme[scheme]['focus-color'], anchors[0]);
                const far = ANCHOR_TOKENS.map((token, i) => {
                    const actual = resolveHex(tokens, token);
                    return `${token} ${actual} vs ${anchors[i]}: ${distance(actual, anchors[i]).toFixed(4)}`;
                }).filter(
                    (_, i) => distance(resolveHex(tokens, ANCHOR_TOKENS[i]), anchors[i]) > 0.03,
                );
                assert.deepEqual(far, []);
            });
    }

    test('each preset is named after its key', () => {
        assert.equal(createGridTheme(THEME_PRESETS.jade).name, 'jade');
        assert.equal(createGridTheme(THEME_PRESETS.slate).name, 'slate');
        assert.equal(createGridTheme(THEME_PRESETS.fjord).name, 'fjord');
    });

    test('Slate keeps its header on the surface color in both schemes', () => {
        const slate = createGridTheme(THEME_PRESETS.slate);
        for (const scheme of SCHEMES)
            assert.equal(slate[scheme]['header-bg'], slate[scheme]['bg-color']);
    });
});

describe('generated palettes', () => {
    test('row hairlines stay visible on hover and header backgrounds', () => {
        const failures: string[] = [];
        for (const input of [...Object.values(THEME_PRESETS), { accent: '#5e6ad2' }]) {
            const theme = createGridTheme(input);
            for (const scheme of SCHEMES) {
                const tokens = asMap(theme[scheme]);
                const line = resolveHex(tokens, 'cell-border-color');
                for (const token of ['row-hover-bg', 'header-bg', 'bg-color'])
                    if (resolveHex(tokens, token) === line)
                        failures.push(`${theme.name}/${scheme}: cell-border-color == ${token}`);
            }
        }
        assert.deepEqual(failures, []);
    });

    test('a very pale accent does not become the row selection as given', () => {
        const yellow = createGridTheme({ accent: '#ffff00' });
        const selection = yellow.light['row-selected-bg']!;
        assert.notEqual(selection, '#ffff00');
        assert.ok(toOklch(parseHex(selection)).c < 0.06, `${selection} is too saturated`);
        assert.ok(hueDistance(hueOf(selection), hueOf('#ffff00')) <= 10);
    });

    test('a missing accent is a TypeError naming the field', () => {
        assert.throws(
            () => createGridTheme({} as unknown as Parameters<typeof createGridTheme>[0]),
            (error: unknown) => error instanceof TypeError && /accent/.test(error.message),
        );
    });
});

describe('per-scheme overrides', () => {
    test('replace the named token in that scheme only', () => {
        const theme = createGridTheme({
            accent: '#5e6ad2',
            overrides: { light: { 'header-bg': '#FFF' }, dark: { 'border-color': '#333333' } },
        });
        const plain = createGridTheme({ accent: '#5e6ad2' });
        assert.equal(theme.light['header-bg'], '#ffffff');
        assert.equal(theme.dark['header-bg'], plain.dark['header-bg']);
        assert.equal(theme.dark['border-color'], '#333333');
        assert.equal(theme.light['border-color'], plain.light['border-color']);
    });

    test('still meet the contrast rules', () => {
        // A light gray text override on a white surface is darkened until it reads.
        const theme = createGridTheme({
            accent: '#5e6ad2',
            overrides: { light: { 'text-primary': '#dddddd', 'bg-color': '#ffffff' } },
        });
        assert.deepEqual(contrastFailures(asMap(theme.light)), []);
        assert.notEqual(theme.light['text-primary'], '#dddddd');
        // A background override moves the scale-backed text that sits on it.
        const dark = createGridTheme({
            accent: '#5e6ad2',
            overrides: { light: { 'row-selected-bg': '#334155' } },
        });
        assert.deepEqual(contrastFailures(asMap(dark.light)), []);
        assert.notEqual(dark.light['row-selected-text'], dark.light['text-primary']);
    });

    test('that leave a text color no readable value are a TypeError', () => {
        // text-primary sits on both; nothing reads on white and on #444444 at once.
        assert.throws(
            () =>
                createGridTheme({
                    accent: '#5e6ad2',
                    overrides: { light: { 'bg-color': '#ffffff', 'row-hover-bg': '#444444' } },
                }),
            (error: unknown) =>
                error instanceof TypeError && /overrides\.light/.test(error.message),
        );
    });

    test('reject unknown tokens and non-hex values with a TypeError', () => {
        assert.throws(
            () =>
                createGridTheme({ accent: '#5e6ad2', overrides: { light: { 'no-such': '#fff' } } }),
            (error: unknown) => error instanceof TypeError && /no-such/.test(error.message),
        );
        assert.throws(
            () =>
                createGridTheme({ accent: '#5e6ad2', overrides: { dark: { 'bg-color': 'red' } } }),
            (error: unknown) => error instanceof TypeError && /overrides\.dark/.test(error.message),
        );
        assert.throws(
            () =>
                createGridTheme({
                    accent: '#5e6ad2',
                    overrides: { light: { 'row-height': '#fff' } },
                }),
            TypeError,
        );
        assert.throws(
            () =>
                createGridTheme({
                    accent: '#5e6ad2',
                    overrides: { light: { 'overlay-bg': '#ffffff' } },
                }),
            (error: unknown) => error instanceof TypeError && /overlay-bg/.test(error.message),
        );
    });

    test('reject non-string values naming the field', () => {
        assert.throws(
            () =>
                createGridTheme({
                    accent: '#5e6ad2',
                    overrides: { light: { 'header-bg': undefined as unknown as string } },
                }),
            (error: unknown) =>
                error instanceof TypeError && /overrides\.light\.header-bg/.test(error.message),
        );
        assert.throws(
            () =>
                createGridTheme({
                    accent: '#5e6ad2',
                    overrides: { dark: { 'header-bg': 5 as unknown as string } },
                }),
            (error: unknown) =>
                error instanceof TypeError && /overrides\.dark\.header-bg/.test(error.message),
        );
    });
});

/** The selector without its `:where(...)` and `:not(:where(...))` parts (no specificity). */
function stripWhere(selector: string): string {
    let result = selector;
    for (const opener of [':not(:where(', ':where(']) {
        for (let at = result.indexOf(opener); at >= 0; at = result.indexOf(opener)) {
            let depth = 0;
            let end = at;
            for (; end < result.length; end++) {
                if (result[end] === '(') depth++;
                else if (result[end] === ')' && --depth === 0) break;
            }
            result = result.slice(0, at) + result.slice(end + 1);
        }
    }
    return result;
}

/** A selector list split at its top-level commas. */
function splitList(list: string): string[] {
    const parts: string[] = [];
    let depth = 0;
    let start = 0;
    for (let i = 0; i < list.length; i++) {
        if (list[i] === '(') depth++;
        else if (list[i] === ')') depth--;
        else if (list[i] === ',' && depth === 0) {
            parts.push(list.slice(start, i).trim());
            start = i + 1;
        }
    }
    parts.push(list.slice(start).trim());
    return parts;
}

/** Top-level rules and at-rules of a stylesheet, enough for the generator's own output. */
function rules(css: string): { context: string; selectors: string[]; body: string }[] {
    const result: { context: string; selectors: string[]; body: string }[] = [];
    const walk = (text: string, context: string): void => {
        let depth = 0;
        let start = 0;
        let head = 0;
        for (let i = 0; i < text.length; i++) {
            if (text[i] === '{') {
                if (depth === 0) head = i;
                depth++;
            } else if (text[i] === '}') {
                depth--;
                if (depth === 0) {
                    const prelude = text
                        .slice(start, head)
                        .replace(/\/\*[\s\S]*?\*\//g, '')
                        .trim();
                    const body = text.slice(head + 1, i);
                    if (prelude.startsWith('@')) walk(body, prelude);
                    else result.push({ context, selectors: splitList(prelude), body });
                    start = i + 1;
                }
            }
        }
    };
    walk(css, '');
    return result;
}

describe('theme CSS', () => {
    const theme = createGridTheme(THEME_PRESETS.jade);
    const css = theme.css;
    const blocks = rules(css);
    const PAGE = ':not(:where([class*="next-grid-look-"], [class*="next-grid-look-"] *))';
    const SCOPED = ':where(.next-grid-look-jade, .next-grid-look-jade *):not(:where(';

    test('createGridTheme fills css with renderThemeCss', () => {
        const { name, light, dark, geometry, compact } = theme;
        assert.equal(css, renderThemeCss({ name, light, dark, geometry, compact }));
        assert.ok(css.length > 0);
    });

    test('parses: balanced braces, no !important, only custom properties', () => {
        assert.ok(!css.includes('!important'));
        let depth = 0;
        for (const char of css) {
            depth += char === '{' ? 1 : char === '}' ? -1 : 0;
            assert.ok(depth >= 0);
        }
        assert.equal(depth, 0);
        for (const { body } of blocks)
            for (const line of body
                .split(';')
                .map((l) => l.trim())
                .filter(Boolean))
                assert.match(line, /^--next-grid-[a-z0-9-]+: [^;{}]+$/);
    });

    const declares = (context: string, selector: string, tokens: GridThemeTokens): void => {
        const block = blocks.find(
            (b) => b.context === context && b.selectors.some((s) => s.startsWith(selector)),
        );
        assert.ok(block, `no block for ${context} ${selector}`);
        for (const [key, value] of Object.entries(tokens))
            assert.ok(block.body.includes(`--next-grid-${key}: ${value};`), `${key} missing`);
    };

    for (const [label, condition] of [
        ['page-wide', PAGE],
        ['scoped', SCOPED],
    ] as const) {
        test(`${label} light blocks: default, ancestor class, explicit class`, () => {
            declares('', `.grid-container${condition}`, { ...theme.geometry, ...theme.light });
            declares('@scope (.next-grid-theme-light)', `.grid-container${condition}`, theme.light);
            declares('', `.grid-container.next-grid-theme-light${condition}`, theme.light);
        });
        test(`${label} dark blocks: auto, ancestor class, explicit class`, () => {
            declares(
                '@media (prefers-color-scheme: dark)',
                `.grid-container${condition}`,
                theme.dark,
            );
            declares('@scope (.next-grid-theme-dark)', `.grid-container${condition}`, theme.dark);
            declares('', `.grid-container.next-grid-theme-dark${condition}`, theme.dark);
        });
        test(`${label} compact block`, () => {
            declares(
                '',
                `.grid-container:where(.next-grid-density-compact)${condition}`,
                theme.compact,
            );
        });
    }

    test('every selector keeps the specificity of its base twin', () => {
        // Theme selectors add only :where()/:not(:where()) to the base selectors, so they tie
        // with the base rule they replace and win by order, and a later application rule ties
        // with them and wins the same way.
        for (const { selectors } of blocks)
            for (const selector of selectors) {
                const bare = stripWhere(selector);
                assert.match(bare, /^\.grid-container(\.next-grid-theme-(light|dark))?$/, selector);
            }
    });
});
