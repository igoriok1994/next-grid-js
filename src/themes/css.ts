import type { GeneratedGridTheme } from './createGridTheme.ts';
import type { GridThemeTokens } from './mapping.ts';

/**
 * Theme CSS mirrors the scheme rules of the base stylesheet (`src/styles/tokens.scss`) one for
 * one: light on `.grid-container`, dark for `prefers-color-scheme: dark`, the nearest
 * `.next-grid-theme-light/dark` ancestor through `@scope`, then the explicit classes on the
 * container. Each theme selector is its base twin plus `:where()` / `:not(:where())` conditions,
 * which add no specificity: it ties with the base rule it replaces, has the same scope
 * proximity, and wins by coming later, so the base resolves the scheme and the theme supplies
 * the palette for it. An application rule loaded after the theme ties the same way and wins,
 * as it does over the base today; no `!important` is involved.
 *
 * Which grids a block styles:
 * - page-wide: grids with no `next-grid-look-*` class on themselves or an ancestor;
 * - scoped: grids whose nearest `next-grid-look-*` class is this theme's. A different look
 *   class between the theme's class and the grid (including `next-grid-look-default`) hands the
 *   grid to that look, so the default look needs no restated values. Selectors cannot ask for
 *   the nearest ancestor, so this is spelled out to a depth: the theme's class inside another
 *   look inside the theme's class again still counts; a fourth alternating level does not.
 */

const ANY_LOOK = '[class*="next-grid-look-"]';

/** Matches elements that are `selector` or sit inside it. */
const within = (selector: string): string => `${selector}, ${selector} *`;

function conditions(name: string): readonly string[] {
    const look = `.next-grid-look-${name}`;
    const other = `${look} ${ANY_LOOK}:not(${look})`;
    return [
        `:not(:where(${within(ANY_LOOK)}))`,
        `:where(${within(look)}):not(:where(${within(other)}):not(:where(${within(`${other} ${look}`)})))`,
    ];
}

function rule(selectors: readonly string[], tokens: GridThemeTokens, indent = ''): string {
    const body = Object.entries(tokens)
        .map(([key, value]) => `${indent}    --next-grid-${key}: ${value};`)
        .join('\n');
    return `${indent}${selectors.join(`,\n${indent}`)} {\n${body}\n${indent}}`;
}

/** The theme's CSS text: page-wide and `next-grid-look-<name>` blocks for both color schemes. */
export function renderThemeCss(theme: Omit<GeneratedGridTheme, 'css'>): string {
    const where = conditions(theme.name);
    const on = (base: string): string[] => where.map((condition) => `${base}${condition}`);
    const grid = on('.grid-container');
    return `${[
        `/* next-grid-js theme "${theme.name}". Load it after next-grid-js/styles.css. */`,
        rule(grid, { ...theme.geometry, ...theme.light }),
        rule(on('.grid-container:where(.next-grid-density-compact)'), theme.compact),
        `@media (prefers-color-scheme: dark) {\n${rule(grid, theme.dark, '    ')}\n}`,
        `@scope (.next-grid-theme-light) {\n${rule(grid, theme.light, '    ')}\n}`,
        `@scope (.next-grid-theme-dark) {\n${rule(grid, theme.dark, '    ')}\n}`,
        rule(on('.grid-container.next-grid-theme-light'), theme.light),
        rule(on('.grid-container.next-grid-theme-dark'), theme.dark),
    ].join('\n\n')}\n`;
}
