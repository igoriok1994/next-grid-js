import { parseHex } from './color.ts';
import { THEME_COMPACT, THEME_GEOMETRY } from './geometry.ts';
import { mapTokens, type GridThemeTokens } from './mapping.ts';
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
}

export interface GridTheme {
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

function schemeTokens(colors: GridThemeColors, scheme: 'light' | 'dark'): GridThemeTokens {
    const neutral = buildScale(colors.tint ?? GREY, scheme, 'neutral');
    const accent = buildScale(colors.accent, scheme, 'accent');
    return mapTokens(neutral, accent, scheme, accentStep(colors.accent));
}

/**
 * Builds a grid theme from an accent and an optional tint: the token values for both color
 * schemes and the shared geometry. Pure and synchronous; it does not touch the DOM.
 */
export function createGridTheme(input: GridThemeInput): GridTheme {
    const name = input.name ?? 'custom';
    if (!NAME.test(name))
        throw new TypeError(
            `createGridTheme: name must match ${NAME.source}, got ${JSON.stringify(name)}.`,
        );
    checkColor(input.accent, 'accent');
    checkColor(input.tint, 'tint');
    checkColor(input.dark?.accent, 'dark.accent');
    checkColor(input.dark?.tint, 'dark.tint');

    const dark: GridThemeColors = {
        accent: input.dark?.accent ?? input.accent,
        tint: input.dark?.tint ?? input.tint,
    };
    return Object.freeze({
        name,
        css: '',
        light: schemeTokens(input, 'light'),
        dark: schemeTokens(dark, 'dark'),
        geometry: THEME_GEOMETRY,
        compact: THEME_COMPACT,
    });
}
