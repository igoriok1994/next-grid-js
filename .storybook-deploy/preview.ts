import type { Preview } from '@storybook/html-vite';
import basePreview from '../.storybook/preview';

const preview: Preview = {
    ...basePreview,
    parameters: {
        ...basePreview.parameters,
        docs: {
            ...basePreview.parameters?.docs,
            source: {
                type: 'none',
            },
        },
        options: {
            ...basePreview.parameters?.options,
            storySort: {
                order: [
                    'Grid',
                    [
                        'Showcase',
                        'Columns',
                        'Editing',
                        'Filtering',
                        'Interaction',
                        'Pagination',
                        'Remote',
                    ],
                ],
            },
        },
    },
};

export default preview;
