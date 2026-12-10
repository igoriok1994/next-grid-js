// Writes dist/themes/<name>.css for every shipped theme preset. Runs after `vite build`:
//
//   node --experimental-strip-types scripts/build-themes.ts
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createGridTheme } from '../src/themes/createGridTheme.ts';
import { THEME_PRESETS } from '../src/themes/presets.ts';
import { minifyCss } from './minify-css.ts';

const out = join(resolve(dirname(fileURLToPath(import.meta.url)), '..'), 'dist', 'themes');
mkdirSync(out, { recursive: true });
for (const [name, input] of Object.entries(THEME_PRESETS)) {
    writeFileSync(join(out, `${name}.css`), minifyCss(createGridTheme(input).css));
    console.log(`dist/themes/${name}.css`);
}
