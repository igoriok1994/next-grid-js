import type { Preview } from '@storybook/html-vite';
import { nextGridDarkTheme, normalizeNextGridTheme } from './theme';
import './preview.scss';
import { prepareStoryGrids, renderStoryGrids } from '../stories/lifecycle';

const preview: Preview = {
    beforeEach: (context): (() => void) => prepareStoryGrids(context.id),
    decorators: [
        (Story, context): ReturnType<typeof Story> => {
            const theme = normalizeNextGridTheme(context.globals.theme);
            const root = document.documentElement;
            root.classList.toggle('next-grid-theme-light', theme === 'light');
            root.classList.toggle('next-grid-theme-dark', theme === 'dark');
            root.dataset.nextGridTheme = theme;
            return renderStoryGrids(context.id, Story);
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
        layout: 'centered',
        controls: {
            matchers: {
                color: /(background|color)$/i,
                date: /Date$/i,
            },
        },
        docs: {
            theme: nextGridDarkTheme,
        },
        options: {
            storySort: {
                order: [
                    'Grid',
                    [
                        'Showcase',
                        'Columns',
                        'Editing',
                        'Filtering',
                        'Hierarchy',
                        'Interaction',
                        'Pagination',
                        'Remote',
                        '*',
                    ],
                ],
            },
        },
    },
};

export default preview;
