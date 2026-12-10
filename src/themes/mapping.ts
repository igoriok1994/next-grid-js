import { contrast, formatHex, fromOklch, parseHex, toOklch, type Rgb } from './color.ts';
import { buildScale, selectionColor, STEPS, type Scale, type Step } from './scale.ts';

/** Token values keyed without the `--next-grid-` prefix. */
export type GridThemeTokens = Readonly<Record<string, string>>;

type Scheme = 'light' | 'dark';
type Family = 'neutral' | 'accent' | 'red';

/** Where a token's value comes from: a scale step, another token, or a fixed value. */
type Source =
    | { readonly family: Family; readonly step: Step | 'natural' }
    | { readonly alias: string }
    | { readonly fixed: string }
    | { readonly selection: 'row' | 'cell' }
    | { readonly derived: (resolved: (token: string) => string) => string };

const n = (step: Step): Source => ({ family: 'neutral', step });
const a = (step: Step | 'natural'): Source => ({ family: 'accent', step });
const red = (step: Step): Source => ({ family: 'red', step });
const alias = (token: string): Source => ({ alias: token });

/**
 * Errors and invalid input stay red in every theme. One red scale serves both schemes; its own
 * hue keeps the error tokens red whatever the accent.
 */
const RED = buildScale('#d93025', 'light', 'accent');

function rgba(hex: string, alpha: number): string {
    return `rgba(${parseHex(hex).join(', ')}, ${alpha})`;
}

/**
 * The one mapping from scales to tokens, `[light, dark]` per token. Steps run from 50 (lightest)
 * to 950 (darkest) in both schemes; `natural` is the accent's own step, so the user's color is used
 * as given wherever it contrasts. The order follows `src/styles/tokens.scss`.
 */
const TABLE: readonly (readonly [string, Source, Source])[] = [
    // Surfaces: the body, a tinted header one step off, hover one step off the body.
    ['bg-color', n(50), n(950)],
    ['header-bg', n(100), n(900)],
    ['header-hover-bg', n(200), n(800)],
    ['header-hover-text', n(950), n(50)],
    ['header-text', n(600), n(300)],
    ['header-sorted-text', a('natural'), a('natural')],
    ['row-bg', n(50), n(950)],
    // Themes drop the zebra stripe: alternate rows match the body.
    ['row-alt-bg', n(50), n(950)],
    ['row-hover-bg', n(100), n(900)],
    // Selection: a soft accent tint for rows, a stronger one for cells; neutral when inactive.
    ['row-selected-bg', { selection: 'row' }, { selection: 'row' }],
    ['row-selected-text', n(900), n(100)],
    ['cell-selected-bg', { selection: 'cell' }, { selection: 'cell' }],
    ['cell-selected-text', n(900), n(50)],
    ['row-selected-inactive-bg', n(100), n(900)],
    ['cell-selected-inactive-bg', n(200), n(800)],
    ['cell-selected-inactive-text', n(900), n(100)],
    ['checkbox-accent', a('natural'), a('natural')],
    // Lines: borders and row hairlines two steps off the body, so hairlines stay visible on the
    // hover and header fills one step off; header dividers three.
    ['border-color', n(200), n(800)],
    ['header-divider-color', n(300), n(700)],
    ['cell-border-color', n(200), n(800)],
    ['text-primary', n(900), n(100)],
    ['text-secondary', n(600), n(400)],
    ['loading-text', n(600), n(400)],
    [
        'shadow',
        { derived: (resolved) => `0 1px 6px ${rgba(resolved('text-primary'), 0.08)}` },
        { fixed: 'none' },
    ],
    [
        'overlay-bg',
        { derived: (resolved) => rgba(resolved('bg-color'), 0.9) },
        { derived: (resolved) => rgba(resolved('bg-color'), 0.9) },
    ],
    ['footer-bg', n(100), n(900)],
    // Menus and other controls sit on the body surface.
    ['control-bg', n(50), n(950)],
    ['control-hover-bg', n(100), n(900)],
    ['control-border-color', n(300), n(700)],
    ['control-focus-color', a('natural'), a('natural')],
    // The spreadsheet icon keeps its familiar green, like the base theme.
    ['export-sheet-icon-color', { fixed: '#1e7e45' }, { fixed: '#5cc489' }],
    ['focus-color', a('natural'), a('natural')],
    ['cell-error-bg', red(50), red(950)],
    ['cell-error-text', red(800), red(200)],
    ['cell-error-outline', red(600), red(300)],
    ['data-error-bg', alias('cell-error-bg'), alias('cell-error-bg')],
    ['data-error-text', alias('cell-error-text'), alias('cell-error-text')],
    ['editor-invalid-border', red(700), red(300)],
    // Tokens of the `.grid-container` block that alias the ones above.
    ['cell-selected-border', alias('focus-color'), alias('focus-color')],
    ['cell-selected-inactive-border', alias('text-secondary'), alias('text-secondary')],
    ['fill-handle-color', alias('focus-color'), alias('focus-color')],
    ['fill-handle-border', alias('cell-border-color'), alias('cell-border-color')],
    ['cell-copied-color', alias('focus-color'), alias('focus-color')],
    ['cell-pasted-color', alias('focus-color'), alias('focus-color')],
    ['editor-background', alias('control-bg'), alias('control-bg')],
    ['editor-text', alias('text-primary'), alias('text-primary')],
    ['editor-border', alias('focus-color'), alias('focus-color')],
    ['pinned-row-background', alias('bg-color'), alias('bg-color')],
    ['resize-guide-color', alias('focus-color'), alias('focus-color')],
];

/** [foreground, background] pairs that need 4.5:1 (text) and 3:1 (indicators). */
export const TEXT_PAIRS: readonly (readonly [string, string])[] = [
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

export const INDICATOR_PAIRS: readonly (readonly [string, string])[] = [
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

// Exact WCAG minimums: the values are final hex colors, so nothing rounds them later, and a margin
// would move accents such as Jade's #0e9f6e that pass as given.
const PAIRS: readonly (readonly [string, string, number])[] = [
    ...TEXT_PAIRS.map(([fg, bg]) => [fg, bg, 4.5] as const),
    ...INDICATOR_PAIRS.map(([fg, bg]) => [fg, bg, 3] as const),
];

const BLACK: Rgb = [0, 0, 0];
const WHITE: Rgb = [255, 255, 255];

/**
 * Color tokens an override may replace: every mapped token but the shadow, which is no color, and
 * the overlay, whose translucency a hex value cannot express.
 */
export const OVERRIDABLE_TOKENS: readonly string[] = TABLE.map(([token]) => token).filter(
    (token) => token !== 'shadow' && token !== 'overlay-bg',
);

/** Lightness step for moving a fixed color (an override) towards black or white. */
const LIGHTNESS_STEP = 0.02;

function shiftLightness(hex: string, darker: boolean): string {
    const color = toOklch(parseHex(hex));
    const l = color.l + (darker ? -LIGHTNESS_STEP : LIGHTNESS_STEP);
    if (l <= 0) return '#000000';
    if (l >= 1) return '#ffffff';
    return formatHex(fromOklch({ ...color, l }));
}

/**
 * Maps a neutral and an accent scale onto every color token of one scheme, applies `overrides`
 * (normalized `#rrggbb` values keyed by token), then corrects the table: for each contrast pair
 * that fails, the foreground moves one step further from its background along its own scale until
 * the pair passes (black or white past the scale's end); a fixed foreground, such as an override,
 * moves in lightness instead. `natural` is the accent scale step that holds the user's color (see
 * `accentStep`).
 */
export function mapTokens(
    neutral: Scale,
    accent: Scale,
    scheme: Scheme,
    natural: Step = 500,
    overrides: Readonly<Record<string, string>> = {},
): GridThemeTokens {
    const scales: Record<Family, Scale> = { neutral, accent, red: RED };
    const column = scheme === 'light' ? 1 : 2;
    const sources = new Map<string, Source>(TABLE.map((row) => [row[0], row[column] as Source]));
    for (const [token, value] of Object.entries(overrides)) {
        if (!sources.has(token)) throw new Error(`Theme token ${token} cannot be overridden.`);
        sources.set(token, { fixed: value });
    }

    // Concrete step per scale-backed token; the correction pass moves these.
    const steps = new Map<string, { family: Family; index: number }>();
    const fixed = new Map<string, string>();
    for (const [token, source] of sources) {
        if ('family' in source) {
            const step = source.step === 'natural' ? natural : source.step;
            steps.set(token, { family: source.family, index: STEPS.indexOf(step) });
        } else if ('fixed' in source) fixed.set(token, source.fixed);
        else if ('selection' in source)
            fixed.set(token, selectionColor(accent[natural], scheme, source.selection));
    }

    const owner = (token: string): string => {
        let current = token;
        for (let source = sources.get(current); source && 'alias' in source; ) {
            current = source.alias;
            source = sources.get(current);
        }
        return current;
    };
    const hexOf = (token: string): string => {
        const concrete = owner(token);
        const fixedValue = fixed.get(concrete);
        if (fixedValue !== undefined) return fixedValue;
        const at = steps.get(concrete);
        if (!at) throw new Error(`Theme token ${token} has no opaque color to resolve.`);
        return scales[at.family][STEPS[at.index]!];
    };

    // A failing alias gets its own copy of the value it points at, so moving it leaves the token
    // it aliased (and that token's other uses) alone.
    const detach = (token: string): void => {
        const source = sources.get(token);
        if (!source || !('alias' in source)) return;
        const concrete = owner(token);
        const at = steps.get(concrete);
        const fixedValue = fixed.get(concrete);
        if (at) {
            steps.set(token, { ...at });
            sources.set(token, { family: at.family, step: STEPS[at.index]! });
        } else if (fixedValue !== undefined) {
            fixed.set(token, fixedValue);
            sources.set(token, { fixed: fixedValue });
        }
    };

    // No foreground is also a background, so one pass settles every pair; a pass that moved
    // something is repeated as a guard (bounded) in case a later table change breaks that.
    for (let pass = 0, moved = true; moved && pass < 3; pass++) {
        moved = false;
        for (const [foreground, background, minimum] of PAIRS) {
            const back = parseHex(hexOf(background));
            if (contrast(parseHex(hexOf(foreground)), back) >= minimum) continue;
            detach(foreground);
            // Darker steps have higher indices: move away from the background's side.
            const darker = contrast(BLACK, back) >= contrast(WHITE, back);
            while (contrast(parseHex(hexOf(foreground)), back) < minimum) {
                moved = true;
                const at = steps.get(foreground);
                if (!at) {
                    const current = fixed.get(foreground);
                    if (current === undefined || current === '#000000' || current === '#ffffff')
                        break;
                    fixed.set(foreground, shiftLightness(current, darker));
                    continue;
                }
                const next = at.index + (darker ? 1 : -1);
                if (next < 0 || next >= STEPS.length) {
                    steps.delete(foreground);
                    fixed.set(foreground, darker ? '#000000' : '#ffffff');
                    break;
                }
                at.index = next;
            }
        }
    }

    // Black or white reaches 4.5:1 on any one background, so without overrides a pair still
    // failing here is a bug in the table or the correction. Overrides can give one foreground two
    // backgrounds no single color reads on (a dark hover under a light surface's text).
    for (const [foreground, background, minimum] of PAIRS) {
        const value = contrast(parseHex(hexOf(foreground)), parseHex(hexOf(background)));
        if (value >= minimum) continue;
        const detail = `${foreground} on ${background} is ${value.toFixed(2)}:1 after correction, below ${minimum}:1`;
        if (Object.keys(overrides).length > 0)
            throw new TypeError(
                `createGridTheme: overrides.${scheme} leave no readable color: ${detail}.`,
            );
        throw new Error(`Theme ${scheme} pair ${detail}.`);
    }

    const tokens: Record<string, string> = {};
    for (const [token, source] of sources) {
        if ('alias' in source) tokens[token] = `var(--next-grid-${source.alias})`;
        else if ('derived' in source) tokens[token] = source.derived(hexOf);
        else tokens[token] = hexOf(token);
    }
    return Object.freeze(tokens);
}
