import { formatHex, parseHex } from './color.ts';
import { renderThemeCss } from './css.ts';
import { THEME_COMPACT, THEME_GEOMETRY } from './geometry.ts';
import { mapTokens, OVERRIDABLE_TOKENS, type GridThemeTokens } from './mapping.ts';
import { accentStep, buildScale } from './scale.ts';

export type { GridThemeTokens } from './mapping.ts';

export interface GridThemeColors {
    /** The accent: focus, selection, sorted header and the other indicators. `#rgb` or `#rrggbb`. */
    readonly accent: string;
    /** The hue the greys lean toward; plain grey when omitted. `#rgb` or `#rrggbb`. */
    readonly tint?: string;
}

export interface GridThemeInput extends GridThemeColors {
    /** Names the `next-grid-look-<name>` class: lowercase letters, digits and dashes. */
    readonly name?: string;
    /** Colors for the dark scheme where they differ from the light ones. */
    readonly dark?: Partial<GridThemeColors>;
    /**
     * Exact values for single color tokens, per scheme, keyed without the `--next-grid-` prefix
     * (for example `{ light: { 'header-bg': '#ffffff' } }`). `#rgb` or `#rrggbb`. The contrast
     * rules still apply: a text color that would not read on its background is adjusted.
     */
    readonly overrides?: {
        readonly light?: Readonly<Record<string, string>>;
        readonly dark?: Readonly<Record<string, string>>;
    };
}

export interface GeneratedGridTheme {
    readonly name: string;
    readonly css: string;
    readonly light: GridThemeTokens;
    readonly dark: GridThemeTokens;
    readonly geometry: GridThemeTokens;
    readonly compact: GridThemeTokens;
}

const NAME = /^[a-z][a-z0-9-]*$/;

/** Tint used when none is given: zero chroma, so the neutral scale is plain grey. */
const GREY = '#808080';

function checkColor(value: string | undefined, field: string): void {
    if (value === undefined) return;
    try {
        parseHex(value);
    } catch {
        throw new TypeError(
            `createGridTheme: ${field} must be a #rgb or #rrggbb color, got ${JSON.stringify(value)}.`,
        );
    }
}

function checkOverrides(
    overrides: Readonly<Record<string, string>> | undefined,
    field: string,
): Record<string, string> {
    const result: Record<string, string> = {};
    for (const [token, value] of Object.entries(overrides ?? {})) {
        if (!OVERRIDABLE_TOKENS.includes(token))
            throw new TypeError(
                `createGridTheme: ${field} has no color token ${JSON.stringify(token)}; use a token name without the --next-grid- prefix, such as "header-bg".`,
            );
        if (typeof value !== 'string')
            throw new TypeError(
                `createGridTheme: ${field}.${token} must be a #rgb or #rrggbb color, got ${String(value)}.`,
            );
        checkColor(value, `${field}.${token}`);
        result[token] = formatHex(parseHex(value));
    }
    return result;
}

function schemeTokens(
    colors: GridThemeColors,
    scheme: 'light' | 'dark',
    overrides: Readonly<Record<string, string>>,
): GridThemeTokens {
    const neutral = buildScale(colors.tint ?? GREY, scheme, 'neutral');
    const accent = buildScale(colors.accent, scheme, 'accent');
    return mapTokens(neutral, accent, scheme, accentStep(colors.accent), overrides);
}

/**
 * Builds a grid theme from an accent and an optional tint: the token values for both color
 * schemes, the shared geometry and the CSS that applies them page-wide and under
 * `next-grid-look-<name>`. Pure and synchronous; it does not touch the DOM.
 */
export function createGridTheme(input: GridThemeInput): GeneratedGridTheme {
    const name = input.name ?? 'custom';
    if (name === 'default')
        throw new TypeError(
            'createGridTheme: name must not be "default"; next-grid-look-default keeps the default look.',
        );
    if (!NAME.test(name))
        throw new TypeError(
            `createGridTheme: name must match ${NAME.source}, got ${JSON.stringify(name)}.`,
        );
    if (typeof input.accent !== 'string')
        throw new TypeError(
            `createGridTheme: accent is required, a #rgb or #rrggbb color; got ${String(input.accent)}.`,
        );
    checkColor(input.accent, 'accent');
    checkColor(input.tint, 'tint');
    checkColor(input.dark?.accent, 'dark.accent');
    checkColor(input.dark?.tint, 'dark.tint');
    const lightOverrides = checkOverrides(input.overrides?.light, 'overrides.light');
    const darkOverrides = checkOverrides(input.overrides?.dark, 'overrides.dark');

    const dark: GridThemeColors = {
        accent: input.dark?.accent ?? input.accent,
        tint: input.dark?.tint ?? input.tint,
    };
    const theme = {
        name,
        light: schemeTokens(input, 'light', lightOverrides),
        dark: schemeTokens(dark, 'dark', darkOverrides),
        geometry: THEME_GEOMETRY,
        compact: THEME_COMPACT,
    };
    return Object.freeze({ ...theme, css: renderThemeCss(theme) });
}
