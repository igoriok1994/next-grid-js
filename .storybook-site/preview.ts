import type { Preview } from '@storybook/html-vite';
import { nextGridDarkTheme, normalizeNextGridTheme } from '../.storybook/theme';
import { unmountStory } from '../stories-site/story';
import './preview.css';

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
            return Story();
        },
    ],
    globalTypes: {
        theme: {
            description: 'NextGrid preview theme',
            toolbar: {
                title: 'Theme',
                icon: 'circlehollow',
                items: [
                    { value: 'light', title: 'Light' },
                    { value: 'dark', title: 'Dark' },
                    { value: 'system', title: 'System' },
                ],
                dynamicTitle: true,
            },
        },
    },
    initialGlobals: {
        theme: 'dark',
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
