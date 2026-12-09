import type { GridThemeInput } from './createGridTheme.ts';

/** The shipped themes: an accent per scheme and the hue their greys lean toward. */
export const THEME_PRESETS: Readonly<Record<'slate' | 'jade' | 'fjord', GridThemeInput>> =
    Object.freeze({
        slate: {
            name: 'slate',
            accent: '#5e6ad2',
            tint: '#66728a',
            dark: { accent: '#7c86f0', tint: '#6f7179' },
            // Slate's header sits on the surface, set apart by its border only.
            overrides: { light: { 'header-bg': '#fcfdff' }, dark: { 'header-bg': '#13151b' } },
        },
        jade: { name: 'jade', accent: '#0e9f6e', tint: '#0e9f6e', dark: { accent: '#34d399' } },
        fjord: { name: 'fjord', accent: '#0f8b9c', tint: '#5e748b', dark: { accent: '#3cc3d4' } },
    });
