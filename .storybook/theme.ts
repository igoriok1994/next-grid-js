import { create } from 'storybook/theming/create';
import type { ThemeVars } from 'storybook/theming';

export type NextGridThemeMode = 'light' | 'dark' | 'system';

export function normalizeNextGridTheme(value: unknown): NextGridThemeMode {
    return value === 'light' || value === 'system' ? value : 'dark';
}

export const nextGridDarkTheme = create({
    base: 'dark',
    brandTitle: 'NextGrid',
    brandTarget: '_self',
    colorPrimary: '#68b7a7',
    colorSecondary: '#4f8fd8',
    appBg: '#151718',
    appContentBg: '#202324',
    appPreviewBg: '#101112',
    appBorderColor: '#343839',
    appBorderRadius: 6,
    fontBase: '"Segoe UI", system-ui, sans-serif',
    fontCode: '"Cascadia Code", "SFMono-Regular", Consolas, monospace',
    textColor: '#e3e7e6',
    textInverseColor: '#151718',
    textMutedColor: '#9aa3a1',
    barTextColor: '#bac2c0',
    barSelectedColor: '#78c5b5',
    barHoverColor: '#e3e7e6',
    barBg: '#1b1e1f',
    inputBg: '#17191a',
    inputBorder: '#3d4243',
    inputTextColor: '#e3e7e6',
    inputBorderRadius: 4,
});

export const nextGridLightTheme = create({
    base: 'light',
    brandTitle: 'NextGrid',
    brandTarget: '_self',
    colorPrimary: '#287b6b',
    colorSecondary: '#2468a9',
    appBg: '#eef1f0',
    appContentBg: '#ffffff',
    appPreviewBg: '#f6f8f7',
    appBorderColor: '#d4d9d7',
    appBorderRadius: 6,
    fontBase: '"Segoe UI", system-ui, sans-serif',
    fontCode: '"Cascadia Code", "SFMono-Regular", Consolas, monospace',
    textColor: '#202625',
    textInverseColor: '#ffffff',
    textMutedColor: '#68716f',
    barTextColor: '#4d5856',
    barSelectedColor: '#287b6b',
    barHoverColor: '#202625',
    barBg: '#ffffff',
    inputBg: '#ffffff',
    inputBorder: '#c4cbc8',
    inputTextColor: '#202625',
    inputBorderRadius: 4,
});

export function getNextGridTheme(mode: unknown, prefersDark: boolean): ThemeVars {
    const normalizedMode = normalizeNextGridTheme(mode);
    return normalizedMode === 'dark' || (normalizedMode === 'system' && prefersDark)
        ? nextGridDarkTheme
        : nextGridLightTheme;
}

export default nextGridDarkTheme;
