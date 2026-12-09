import type { GridThemeTokens } from './mapping.ts';

/**
 * Sizes every theme shares, keyed without the `--next-grid-` prefix: taller rows, a larger font,
 * roomier cells and no vertical lines between cells.
 */
export const THEME_GEOMETRY: GridThemeTokens = Object.freeze({
    'row-height': '36px',
    'header-row-height': '38px',
    'font-family': "Inter, 'Segoe UI', system-ui, sans-serif",
    'font-size': '13px',
    'font-size-header': '12px',
    'font-weight-header': '500',
    'cell-padding': '0 12px',
    'border-radius': '10px',
    'column-divider-color': 'transparent',
    'header-column-divider-color': 'transparent',
});

/** The theme geometry under `density: 'compact'`. */
export const THEME_COMPACT: GridThemeTokens = Object.freeze({
    'row-height': '30px',
    'header-row-height': '32px',
});
