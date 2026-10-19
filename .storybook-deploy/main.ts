import type { StorybookConfig } from '@storybook/html-vite';
import baseConfig from '../.storybook/main';

const config: StorybookConfig = {
    ...baseConfig,
    async viteFinal(viteConfig) {
        const resolved = viteConfig;
        if (resolved.plugins) {
            resolved.plugins = (resolved.plugins as unknown[])
                .flat(Infinity)
                .filter((plugin) => {
                    if (!plugin || typeof plugin !== 'object') return true;
                    const name =
                        'name' in plugin && typeof plugin.name === 'string' ? plugin.name : '';
                    return !name.includes('dts');
                });
        }
        resolved.build = resolved.build || {};
        resolved.build.sourcemap = false;
        resolved.build.minify = 'esbuild';
        return resolved;
    },
};

export default config;
