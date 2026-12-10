import type { StorybookConfig } from '@storybook/html-vite';
import { fileURLToPath } from 'node:url';
import type { PluginOption } from 'vite';
import { mergeConfig } from 'vite';

const source = (path: string): string => fileURLToPath(new URL(`../${path}`, import.meta.url));

/** The package entries, resolved to the sources so the stories import them as applications do. */
const moduleEntries = [
    'clipboard',
    'detail',
    'export',
    'full-width',
    'grouping',
    'pivot',
    'remote',
    'spans',
    'themes',
];

// The library's declaration plugin comes in with the root `vite.config.ts`; Storybook needs none.
function withoutDeclarations(plugins: readonly PluginOption[]): PluginOption[] {
    return plugins.flatMap((plugin): PluginOption[] => {
        if (Array.isArray(plugin)) return withoutDeclarations(plugin);
        if (plugin && 'name' in plugin && plugin.name.includes('dts')) return [];
        return [plugin];
    });
}

const config: StorybookConfig = {
    stories: ['../stories-site/**/*.mdx', '../stories-site/**/*.stories.ts'],
    addons: ['@storybook/addon-docs'],
    framework: {
        name: '@storybook/html-vite',
        options: {},
    },
    async viteFinal(viteConfig) {
        const merged = mergeConfig(viteConfig, {
            resolve: {
                // Exact matches, so `next-grid-js/core` never resolves through `next-grid-js`.
                alias: [
                    { find: /^next-grid-js$/, replacement: source('src/index.ts') },
                    { find: /^next-grid-js\/core$/, replacement: source('src/core.ts') },
                    {
                        find: /^next-grid-js\/styles\.css$/,
                        replacement: source('src/styles/grid.scss'),
                    },
                    { find: /^next-grid-js\/locale\/ru$/, replacement: source('src/locale/ru.ts') },
                    ...moduleEntries.map((entry) => ({
                        find: new RegExp(`^next-grid-js/${entry}$`),
                        replacement: source(`src/${entry}.ts`),
                    })),
                    {
                        find: /^next-grid-react$/,
                        replacement: source('packages/next-grid-react/src/index.ts'),
                    },
                ],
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
        merged.plugins = withoutDeclarations(merged.plugins ?? []);
        merged.build = { ...merged.build, sourcemap: false, minify: 'esbuild' };
        // The library build settings of the root config do not apply to a Storybook build.
        delete merged.build.lib;
        return merged;
    },
};

export default config;
