import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import {
    contrast,
    formatHex,
    fromOklch,
    parseHex,
    toOklch,
    type Rgb,
} from '../src/themes/color.ts';
import { buildScale } from '../src/themes/scale.ts';

const STEPS = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950] as const;

/** Mulberry32: a small seeded PRNG so the round-trip sample is deterministic. */
function prng(seed: number): () => number {
    let state = seed;
    return () => {
        state = (state + 0x6d2b79f5) | 0;
        let t = Math.imul(state ^ (state >>> 15), 1 | state);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

function hueDistance(a: number, b: number): number {
    const d = Math.abs(a - b) % 360;
    return d > 180 ? 360 - d : d;
}

describe('hex parsing and formatting', () => {
    test('parses long and short hex, case-insensitively', () => {
        assert.deepEqual(parseHex('#5E6AD2'), [94, 106, 210]);
        assert.deepEqual(parseHex('#abc'), [170, 187, 204]);
    });

    test('rejects anything but #rgb and #rrggbb', () => {
        for (const bad of ['red', '#12345', 'rgb(1,2,3)', '#gggggg', '']) {
            assert.throws(
                () => parseHex(bad),
                (error: unknown) => {
                    return error instanceof TypeError && error.message.includes(bad);
                },
            );
        }
    });

    test('formats lowercase #rrggbb', () => {
        assert.equal(formatHex([94, 106, 210]), '#5e6ad2');
        assert.equal(formatHex([0, 0, 0]), '#000000');
    });
});

describe('OKLCH conversion', () => {
    test('round-trips 200 seeded random colors through OKLCH', () => {
        const random = prng(20240607);
        for (let i = 0; i < 200; i++) {
            const rgb: Rgb = [
                Math.floor(random() * 256),
                Math.floor(random() * 256),
                Math.floor(random() * 256),
            ];
            assert.equal(formatHex(fromOklch(toOklch(rgb))), formatHex(rgb));
        }
    });

    test('white and black sit at the lightness extremes', () => {
        assert.ok(Math.abs(toOklch([255, 255, 255]).l - 1) < 1e-3);
        assert.ok(toOklch([0, 0, 0]).l < 1e-3);
    });

    test('out-of-gamut chroma is reduced, not clipped per channel', () => {
        const rgb = fromOklch({ l: 0.6, c: 0.5, h: 150 });
        const back = toOklch(rgb);
        assert.ok(back.c < 0.5);
        assert.ok(Math.abs(back.h - 150) < 6);
    });
});

describe('contrast', () => {
    test('black on white is 21:1', () => {
        assert.equal(contrast([0, 0, 0], [255, 255, 255]).toFixed(2), '21.00');
    });

    test('is symmetric and 1:1 for identical colors', () => {
        assert.equal(contrast([10, 20, 30], [10, 20, 30]).toFixed(2), '1.00');
        assert.equal(contrast([0, 0, 0], [255, 255, 255]), contrast([255, 255, 255], [0, 0, 0]));
    });
});

describe('buildScale', () => {
    test('accent scale: valid hex, lightness strictly decreasing, input kept at its step', () => {
        const input = '#5e6ad2';
        const scale = buildScale(input, 'light', 'accent');
        const lightness = STEPS.map((step) => {
            assert.match(scale[step], /^#[0-9a-f]{6}$/);
            return toOklch(parseHex(scale[step])).l;
        });
        for (let i = 1; i < lightness.length; i++) assert.ok(lightness[i]! < lightness[i - 1]!);
        const target = toOklch(parseHex(input)).l;
        let nearest: (typeof STEPS)[number] = STEPS[0];
        for (const step of STEPS) {
            const l = toOklch(parseHex(scale[step])).l;
            if (Math.abs(l - target) < Math.abs(toOklch(parseHex(scale[nearest])).l - target))
                nearest = step;
        }
        assert.equal(scale[nearest], input);
    });

    test('accent scale keeps the input for very light and very dark colors too', () => {
        for (const input of ['#bfdbfe', '#1e3a8a']) {
            const scale = buildScale(input, 'light', 'accent');
            assert.ok(STEPS.some((step) => scale[step] === input));
        }
    });

    test('neutral scale: near-white 50, near-black 950, low chroma', () => {
        for (const scheme of ['light', 'dark'] as const) {
            const scale = buildScale('#64748b', scheme, 'neutral');
            const first = toOklch(parseHex(scale[50]));
            assert.ok(first.c < 0.02);
            assert.ok(first.l > 0.97);
            assert.ok(toOklch(parseHex(scale[950])).l < 0.2);
            const lightness = STEPS.map((step) => toOklch(parseHex(scale[step])).l);
            for (let i = 1; i < lightness.length; i++) assert.ok(lightness[i]! < lightness[i - 1]!);
        }
    });

    test('neutral steps keep the tint hue wherever chroma is perceptible', () => {
        for (const scheme of ['light', 'dark'] as const) {
            const tint = toOklch(parseHex('#64748b'));
            const scale = buildScale('#64748b', scheme, 'neutral');
            for (const step of STEPS) {
                const color = toOklch(parseHex(scale[step]));
                if (color.c > 0.01) assert.ok(hueDistance(color.h, tint.h) <= 10, `step ${step}`);
            }
        }
    });

    test('a gray tint yields a valid achromatic scale', () => {
        const scale = buildScale('#808080', 'light', 'neutral');
        for (const step of STEPS) assert.match(scale[step], /^#[0-9a-f]{6}$/);
    });
});
