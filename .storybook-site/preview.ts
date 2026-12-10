import type { Preview } from '@storybook/html-vite';
import { createGridTheme } from '../src/themes/createGridTheme';
import { THEME_PRESETS } from '../src/themes/presets';
import { nextGridDarkTheme, normalizeNextGridTheme } from '../.storybook/theme';
import { unmountStory } from '../stories-site/story';
import './preview.css';

const LOOKS = ['default', 'slate', 'jade', 'fjord'] as const;

// One <style> per shipped theme. Every theme styles the whole page unless an ancestor carries
// `next-grid-look-<name>`, so the preview sets that class on <html> for every look, `default`
// included; the result then does not depend on the order of the sheets.
const lookStyles = Object.values(THEME_PRESETS).map((input) => {
    const style = document.createElement('style');
    style.dataset.nextGridLook = input.name;
    style.textContent = createGridTheme(input).css;
    return style;
});

const preview: Preview = {
    // Destroys the grids of the previous story when another story renders.
    beforeEach:
        (context): (() => void) =>
        () =>
            unmountStory(context.id),
    decorators: [
        (Story, context): ReturnType<typeof Story> => {
            const theme = normalizeNextGridTheme(context.globals.theme);
            const root = document.documentElement;
            root.classList.toggle('next-grid-theme-light', theme === 'light');
            root.classList.toggle('next-grid-theme-dark', theme === 'dark');
            root.dataset.nextGridTheme = theme;
            // A theme only takes effect after the grid's own stylesheet; appending moves a
            // sheet that is already in the head to its end.
            document.head.append(...lookStyles);
            const look = LOOKS.find((name) => name === context.globals.look) ?? 'default';
            for (const name of LOOKS)
                root.classList.toggle(`next-grid-look-${name}`, name === look);
            return Story();
        },
    ],
    globalTypes: {
        theme: {
            description: 'NextGrid preview theme',
            toolbar: {
                title: 'Color scheme',
                icon: 'circlehollow',
                items: [
                    { value: 'light', title: 'Light' },
                    { value: 'dark', title: 'Dark' },
                    { value: 'system', title: 'System' },
                ],
                dynamicTitle: true,
            },
        },
        look: {
            description: 'NextGrid color theme',
            toolbar: {
                title: 'Look',
                icon: 'paintbrush',
                items: [
                    { value: 'default', title: 'Default' },
                    { value: 'slate', title: 'Slate' },
                    { value: 'jade', title: 'Jade' },
                    { value: 'fjord', title: 'Fjord' },
                ],
                dynamicTitle: true,
            },
        },
    },
    initialGlobals: {
        theme: 'dark',
        look: 'default',
    },
    parameters: {
        layout: 'padded',
        controls: {
            expanded: true,
        },
        // The examples log nothing and play no interactions.
        actions: { disable: true },
        interactions: { disable: true },
        docs: {
            theme: nextGridDarkTheme,
            // The Code panel under each story shows the example's file.
            codePanel: true,
        },
        options: {
            storySort: {
                order: [
                    'Introduction',
                    'Getting started',
                    'Columns',
                    'Sorting & Filtering',
                    'Selection & Editing',
                    'Grouping & Pivot',
                    'Remote data',
                    'Layout',
                    'Customization',
                    'Theming',
                    'Export',
                    'Modules',
                    'Frameworks',
                    'Showcase',
                ],
            },
        },
    },
};

export default preview;
