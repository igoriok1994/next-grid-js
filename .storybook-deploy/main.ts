import type { StorybookConfig } from '@storybook/html-vite';
import type { PluginOption } from 'vite';
import baseConfig from '../.storybook/main.ts';

function withoutDeclarations(plugins: readonly PluginOption[]): PluginOption[] {
    return plugins.flatMap((plugin): PluginOption[] => {
        if (Array.isArray(plugin)) return withoutDeclarations(plugin);
        if (plugin && 'name' in plugin && plugin.name.includes('dts')) return [];
        return [plugin];
    });
}

const config: StorybookConfig = {
    ...baseConfig,
    async viteFinal(viteConfig, options) {
        const resolved = baseConfig.viteFinal
            ? await baseConfig.viteFinal(viteConfig, options)
            : viteConfig;
        if (resolved.plugins) {
            resolved.plugins = withoutDeclarations(resolved.plugins);
        }
        resolved.build = resolved.build || {};
        resolved.build.sourcemap = false;
        resolved.build.minify = 'esbuild';
        return resolved;
    },
};

export default config;
