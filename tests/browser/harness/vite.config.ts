import { svelte } from '@sveltejs/vite-plugin-svelte';
import { defineConfig, type Plugin } from 'vite';
import { resolve } from 'node:path';

// The fixture server. Public-API fixtures import `next-grid-js`, `next-grid-js/core`,
// `next-grid-js/clipboard`, `next-grid-js/export`, `next-grid-js/locale/ru` and
// `next-grid-js/styles.css` and the adapters `next-grid-react`, `next-grid-vue`, `next-grid-svelte`
// and `next-grid-angular` by package name.
// - By default the names resolve to `src`.
// - With NEXTGRID_PACKAGE_DIR set to a consumer directory where an `npm pack` archive is
//   installed, the names resolve as an import from that directory would, through the
//   installed package's `exports`, so the same scenarios run on the built package.
// Fixtures that need internals keep importing `src` directly.
// Angular fixtures import `@angular/compiler` first and run in JIT mode: in the page, Angular
// compiles the decorators of the adapter sources and the fixtures (TypeScript's legacy
// decorators), and the partial declarations of its own packages and of an installed adapter.
const repo = resolve(__dirname, '../../..');
const consumer = process.env.NEXTGRID_PACKAGE_DIR;
const PACKAGE = /^next-grid-(js|react|vue|svelte|angular)(\/.*)?$/;
// Adapters and fixtures must share one copy of each framework: from the consumer when testing it.
const FRAMEWORK = /^(react|react-dom|vue|svelte|@angular\/[a-z-]+|rxjs)(\/.*)?$/;

const sourceEntries: Readonly<Record<string, string>> = {
    'next-grid-js': resolve(repo, 'src/index.ts'),
    'next-grid-js/core': resolve(repo, 'src/core.ts'),
    'next-grid-js/clipboard': resolve(repo, 'src/clipboard.ts'),
    'next-grid-js/export': resolve(repo, 'src/export.ts'),
    'next-grid-js/locale/ru': resolve(repo, 'src/locale/ru.ts'),
    'next-grid-js/styles.css': resolve(repo, 'src/styles/grid.scss'),
    'next-grid-react': resolve(repo, 'packages/next-grid-react/src/index.ts'),
    'next-grid-vue': resolve(repo, 'packages/next-grid-vue/src/index.ts'),
    'next-grid-svelte': resolve(repo, 'packages/next-grid-svelte/src/index.ts'),
    'next-grid-angular': resolve(repo, 'packages/next-grid-angular/src/index.ts'),
};

function packageEntries(): Plugin {
    return {
        name: 'next-grid-js-package-entries',
        enforce: 'pre',
        async resolveId(source): Promise<string | null> {
            if (consumer && FRAMEWORK.test(source)) {
                const resolved = await this.resolve(source, resolve(consumer, 'index.js'), {
                    skipSelf: true,
                });
                return resolved?.id ?? null;
            }
            if (!PACKAGE.test(source)) return null;
            if (!consumer) {
                const file = sourceEntries[source];
                if (!file) throw new Error(`${source} is not a package entry`);
                return file;
            }
            const resolved = await this.resolve(source, resolve(consumer, 'index.js'), {
                skipSelf: true,
            });
            if (!resolved) throw new Error(`${source} is not exported by the installed package`);
            return resolved.id;
        },
    };
}

export default defineConfig({
    plugins: [packageEntries(), svelte()],
    oxc: { decorator: { legacy: true } },
    // Vue's compile-time flags, which `@vitejs/plugin-vue` would set.
    define: {
        __VUE_OPTIONS_API__: 'true',
        __VUE_PROD_DEVTOOLS__: 'false',
        __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: 'false',
    },
    // Serve the entries as they are; pre-bundling would hide the package's own chunks.
    optimizeDeps: {
        exclude: [
            'next-grid-js',
            'next-grid-react',
            'next-grid-vue',
            'next-grid-svelte',
            'next-grid-angular',
        ],
        // Found only when a spec or a page variant imports them; listed so their first use does not
        // reload the page.
        include: ['vue/server-renderer', 'zone.js'],
    },
    server: { fs: { allow: consumer ? [repo, consumer] : [repo] } },
});
