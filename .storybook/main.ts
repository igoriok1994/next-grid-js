import type { StorybookConfig } from '@storybook/html-vite';
import { mergeConfig } from 'vite';

const config: StorybookConfig = {
    stories: ['../stories/**/*.stories.ts'],
    framework: {
        name: '@storybook/html-vite',
        options: {},
    },
    async viteFinal(viteConfig) {
        // Trace resources contain HTML; watching them reloads unrelated previews.
        return mergeConfig(viteConfig, {
            server: {
                watch: {
                    ignored: [
                        '**/agent_sandbox/**',
                        '**/test-results/**',
                        '**/playwright-report/**',
                    ],
                },
            },
        });
    },
};

export default config;
