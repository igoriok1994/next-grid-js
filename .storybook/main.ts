import type { StorybookConfig } from '@storybook/html-vite';
import { fileURLToPath } from 'node:url';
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
            // The adapter stories use the sources, like the core stories.
            resolve: {
                alias: {
                    'next-grid-js/core': fileURLToPath(new URL('../src/core.ts', import.meta.url)),
                    'next-grid-react': fileURLToPath(
                        new URL('../packages/next-grid-react/src/index.ts', import.meta.url),
                    ),
                },
            },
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
