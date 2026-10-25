import type { Preview } from '@storybook/html-vite';
import basePreview from '../.storybook/preview';

const preview: Preview = {
    ...basePreview,
    parameters: {
        ...basePreview.parameters,
        docs: {
            ...basePreview.parameters?.docs,
            disable: true,
            codePanel: false,
            source: {
                type: 'code',
                code: '',
            },
        },
    },
};

export default preview;
