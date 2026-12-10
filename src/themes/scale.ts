import { formatHex, fromOklch, parseHex, toOklch } from './color.ts';

export type Scale = Readonly<
    Record<50 | 100 | 200 | 300 | 400 | 500 | 600 | 700 | 800 | 900 | 950, string>
>;

export type Step = keyof Scale;

export const STEPS: readonly Step[] = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950];

/**
 * Neutral lightness targets (OKLCH L): a near-white surface, a header and hover step, borders at
 * 200, and body text at 900 a little above near-black, so it reads soft rather than stark.
 */
const NEUTRAL_LIGHTNESS = [
    0.993, 0.968, 0.915, 0.86, 0.704, 0.554, 0.446, 0.372, 0.3, 0.2385, 0.129,
];

/**
 * Dark-scheme lightness targets. Dark surfaces sit on the deep end of the scale and need a few
 * close steps there (surface, header, borders) rather than near-black, and light text near the top.
 */
const DARK_NEUTRAL_LIGHTNESS = [0.985, 0.93, 0.87, 0.785, 0.7, 0.56, 0.45, 0.37, 0.3, 0.24, 0.196];

/**
 * Neutral chroma caps per step. Chroma follows the tint but stays low so surfaces read as tinted
 * greys. Step 50 (the light surface) stays almost neutral, so a tinted theme still reads as
 * white; the text end keeps some tint so it reads as ink of the theme's hue rather than black.
 */
const NEUTRAL_CHROMA_CAP = [0.003, 0.014, 0.02, 0.02, 0.026, 0.03, 0.03, 0.03, 0.03, 0.032, 0.03];
/** Dark-scheme caps: the deep surface steps carry a little more, as tint is harder to see there. */
const DARK_NEUTRAL_CHROMA_CAP = [
    0.005, 0.0175, 0.021, 0.025, 0.0325, 0.0375, 0.0375, 0.034, 0.032, 0.026, 0.02,
];

/** Accent lightness targets; the input's own step is pinned to the input and the rest rescaled. */
const ACCENT_LIGHTNESS = [0.97, 0.93, 0.86, 0.78, 0.7, 0.62, 0.54, 0.46, 0.38, 0.3, 0.22];

/** Accent chroma relative to the input: pale tints and deep shades taper off. */
const ACCENT_CHROMA = [0.12, 0.22, 0.4, 0.62, 0.84, 1, 1, 0.9, 0.75, 0.6, 0.45];

function toScale(colors: readonly string[]): Scale {
    const entries = STEPS.map((step, i) => [step, colors[i]!] as const);
    return Object.fromEntries(entries) as Scale;
}

function buildNeutral(color: string, scheme: 'light' | 'dark'): Scale {
    const tint = toOklch(parseHex(color));
    const caps = scheme === 'dark' ? DARK_NEUTRAL_CHROMA_CAP : NEUTRAL_CHROMA_CAP;
    const lightness = scheme === 'dark' ? DARK_NEUTRAL_LIGHTNESS : NEUTRAL_LIGHTNESS;
    return toScale(
        lightness.map((l, i) =>
            formatHex(fromOklch({ l, c: Math.min(tint.c, caps[i]!), h: tint.h })),
        ),
    );
}

function pinnedIndex(lightness: number): number {
    let pinned = 0;
    for (let i = 1; i < ACCENT_LIGHTNESS.length; i++)
        if (
            Math.abs(ACCENT_LIGHTNESS[i]! - lightness) <
            Math.abs(ACCENT_LIGHTNESS[pinned]! - lightness)
        )
            pinned = i;
    return pinned;
}

/** The step of an accent scale that holds the input color itself. */
export function accentStep(color: string): Step {
    return STEPS[pinnedIndex(toOklch(parseHex(color)).l)]!;
}

function buildAccent(color: string): Scale {
    const input = toOklch(parseHex(color));
    const pinned = pinnedIndex(input.l);

    const pinnedTarget = ACCENT_LIGHTNESS[pinned]!;
    const top = ACCENT_LIGHTNESS[0]!;
    const bottom = ACCENT_LIGHTNESS[ACCENT_LIGHTNESS.length - 1]!;
    // Pin the input's step to the input's lightness and stretch each side towards the fixed ends,
    // which keeps lightness strictly decreasing for any input.
    const lightnessAt = (i: number): number => {
        const target = ACCENT_LIGHTNESS[i]!;
        if (i === pinned) return input.l;
        if (i < pinned)
            return input.l + ((target - pinnedTarget) * (top - input.l)) / (top - pinnedTarget);
        return input.l - ((pinnedTarget - target) * (input.l - bottom)) / (pinnedTarget - bottom);
    };

    return toScale(
        ACCENT_LIGHTNESS.map((_, i) => {
            if (i === pinned) return formatHex(parseHex(color));
            const ratio = Math.min(1, ACCENT_CHROMA[i]! / ACCENT_CHROMA[pinned]!);
            return formatHex(fromOklch({ l: lightnessAt(i), c: input.c * ratio, h: input.h }));
        }),
    );
}

export function buildScale(
    color: string,
    scheme: 'light' | 'dark',
    kind: 'neutral' | 'accent',
): Scale {
    return kind === 'neutral' ? buildNeutral(color, scheme) : buildAccent(color);
}

/**
 * Selection fills, `[row, cell]` as OKLCH lightness and chroma relative to the accent. Light
 * selections sit at fixed lightness, so a pale or deep accent still gives a pale fill. Dark
 * selections follow the accent's lightness (a brighter accent lifts them), clamped to a range
 * where light text keeps its contrast. Chroma is a share of the accent's, capped so a vivid
 * accent stays a tint rather than a block of color.
 */
const SELECTION = {
    light: {
        row: { l: () => 0.952, share: 0.17, cap: 0.035 },
        cell: { l: () => 0.912, share: 0.3, cap: 0.06 },
    },
    dark: {
        row: {
            l: (accent: number) => clamp(0.266 + 0.44 * (accent - 0.661), 0.24, 0.34),
            share: 0.33,
            cap: 0.06,
        },
        cell: {
            l: (accent: number) => clamp(0.32 + 0.68 * (accent - 0.661), 0.28, 0.42),
            share: 0.46,
            cap: 0.085,
        },
    },
} as const;

function clamp(value: number, low: number, high: number): number {
    return Math.min(high, Math.max(low, value));
}

/** The row or cell selection fill for an accent in one scheme. */
export function selectionColor(
    accent: string,
    scheme: 'light' | 'dark',
    kind: 'row' | 'cell',
): string {
    const input = toOklch(parseHex(accent));
    const rule = SELECTION[scheme][kind];
    return formatHex(
        fromOklch({ l: rule.l(input.l), c: Math.min(rule.cap, input.c * rule.share), h: input.h }),
    );
}
