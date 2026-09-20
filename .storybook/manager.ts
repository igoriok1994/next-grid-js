import { addons } from 'storybook/manager-api';
import { GLOBALS_UPDATED, SET_GLOBALS } from 'storybook/internal/core-events';
import {
    getNextGridTheme,
    normalizeNextGridTheme,
    type NextGridThemeMode,
} from './theme';

interface GlobalsPayload {
    globals?: Record<string, unknown>;
}

const colorScheme = window.matchMedia('(prefers-color-scheme: dark)');
let themeMode: NextGridThemeMode = 'dark';

addons.setConfig({
    theme: getNextGridTheme(themeMode, colorScheme.matches),
    layout: {
        navSize: 280,
        panelPosition: 'bottom',
        bottomPanelHeight: 280,
    },
    sidebar: {
        showRoots: false,
    },
});

addons.register('next-grid/theme-sync', (api) => {
    const applyTheme = (value: unknown): void => {
        themeMode = normalizeNextGridTheme(value);
        api.setOptions({
            theme: getNextGridTheme(themeMode, colorScheme.matches),
        });
    };

    const syncTheme = ({ globals }: GlobalsPayload): void => {
        applyTheme(globals?.theme);
    };

    const channel = addons.getChannel();
    channel.on(SET_GLOBALS, syncTheme);
    channel.on(GLOBALS_UPDATED, syncTheme);

    colorScheme.addEventListener('change', () => {
        if (themeMode === 'system') applyTheme(themeMode);
    });
});
