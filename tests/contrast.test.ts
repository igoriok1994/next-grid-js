import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { containerTokens, contrastFailures, mixinTokens, ratio } from './contrast-pairs.ts';

/**
 * WCAG AA contrast of the theme tokens (Phase 9 WP5): 4.5:1 for text on its background and 3:1
 * for focus rings, selection borders and other boundaries a user must see.
 */

const THEMES = {
    light: new Map([...containerTokens, ...mixinTokens('next-grid-light-tokens')]),
    dark: new Map([...containerTokens, ...mixinTokens('next-grid-dark-tokens')]),
};

describe('theme contrast (WCAG AA)', () => {
    for (const [name, theme] of Object.entries(THEMES)) {
        test(`${name}: text has 4.5:1 and indicators have 3:1`, () => {
            assert.deepEqual(contrastFailures(theme), []);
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
