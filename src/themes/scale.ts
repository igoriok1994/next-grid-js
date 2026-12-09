import { formatHex, fromOklch, parseHex, toOklch } from './color.ts';

export type Scale = Readonly<
    Record<50 | 100 | 200 | 300 | 400 | 500 | 600 | 700 | 800 | 900 | 950, string>
>;

export type Step = keyof Scale;

export const STEPS: readonly Step[] = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950];

/** Neutral lightness targets (OKLCH L): soft near-white surfaces down to near-black. */
const NEUTRAL_LIGHTNESS = [
    0.985, 0.968, 0.929, 0.869, 0.704, 0.554, 0.446, 0.372, 0.279, 0.208, 0.129,
];

/**
 * Dark-scheme lightness targets. Dark surfaces sit on the deep end of the scale and need a few
 * close steps there (surface, header, borders) rather than near-black, and light text near the top.
 */
const DARK_NEUTRAL_LIGHTNESS = [0.985, 0.93, 0.87, 0.785, 0.7, 0.56, 0.45, 0.37, 0.3, 0.24, 0.196];

/**
 * Neutral chroma caps per step. Chroma follows the tint but stays low so surfaces read as tinted
 * greys, slightly higher in the middle steps where the tint is most visible. Step 50 (the light
 * surface) stays almost neutral, so a tinted theme still reads as white. Dark scheme gets a
 * little more, since tint is harder to see on dark surfaces.
 */
const NEUTRAL_CHROMA_CAP = [
    0.004, 0.014, 0.017, 0.02, 0.026, 0.03, 0.03, 0.027, 0.023, 0.02, 0.016,
];
const DARK_CHROMA_BOOST = 1.25;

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
    const boost = scheme === 'dark' ? DARK_CHROMA_BOOST : 1;
    const lightness = scheme === 'dark' ? DARK_NEUTRAL_LIGHTNESS : NEUTRAL_LIGHTNESS;
    return toScale(
        lightness.map((l, i) =>
            formatHex(
                fromOklch({ l, c: Math.min(tint.c, NEUTRAL_CHROMA_CAP[i]! * boost), h: tint.h }),
            ),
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
