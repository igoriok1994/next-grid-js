import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { describe, test } from 'node:test';

import { minifyCss } from '../scripts/minify-css.ts';
import { createGridTheme } from '../src/themes/createGridTheme.ts';
import { renderThemeCss } from '../src/themes/css.ts';
import { THEME_PRESETS } from '../src/themes/presets.ts';

const dist = new URL('../dist/themes/', import.meta.url);

describe('minifyCss', () => {
    test('drops comments and layout whitespace but keeps selector combinators', () => {
        const css = '/* note */\n.a :where(.b) {\n    color: red;\n    margin: 1px  2px;\n}\n';
        assert.equal(minifyCss(css), '.a :where(.b){color:red;margin:1px 2px}');
    });

    test('keeps the space inside media conditions', () => {
        assert.equal(
            minifyCss('@media (prefers-color-scheme: dark) {\n .a { x: y; }\n}'),
            '@media (prefers-color-scheme:dark){.a{x:y}}',
        );
    });
});

describe('built theme files', () => {
    for (const [name, input] of Object.entries(THEME_PRESETS)) {
        const file = new URL(`${name}.css`, dist);
        test(
            `dist/themes/${name}.css is the minified theme CSS`,
            { skip: !existsSync(file) },
            () => {
                const theme = createGridTheme(input);
                assert.equal(readFileSync(file, 'utf8'), minifyCss(renderThemeCss(theme)));
            },
        );
    }
});
