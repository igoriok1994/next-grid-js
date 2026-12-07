import { svelte } from '@sveltejs/vite-plugin-svelte';
import { defineConfig, type Plugin } from 'vite';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

// The fixture server. Public-API fixtures import `next-grid-js`, `next-grid-js/core`,
// `next-grid-js/clipboard`, `next-grid-js/export`, `next-grid-js/detail`, `next-grid-js/full-width`,
// `next-grid-js/pivot`, `next-grid-js/remote`, `next-grid-js/locale/ru` and `next-grid-js/styles.css`
// and the adapters `next-grid-react`, `next-grid-vue`, `next-grid-svelte` and `next-grid-angular` by
// package name.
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
// Names resolve as from a file in the consumer directory. The importer must exist: Vite resolves
// from its own root, here the repository, for an importer that does not.
const importer = consumer && resolve(consumer, 'package.json');
const FRAMEWORK = /^(react|react-dom|vue|svelte|@angular\/[a-z-]+|rxjs)(\/.*)?$/;

const sourceEntries: Readonly<Record<string, string>> = {
    'next-grid-js': resolve(repo, 'src/index.ts'),
    'next-grid-js/core': resolve(repo, 'src/core.ts'),
    'next-grid-js/clipboard': resolve(repo, 'src/clipboard.ts'),
    'next-grid-js/export': resolve(repo, 'src/export.ts'),
    'next-grid-js/detail': resolve(repo, 'src/detail.ts'),
    'next-grid-js/full-width': resolve(repo, 'src/full-width.ts'),
    'next-grid-js/pivot': resolve(repo, 'src/pivot.ts'),
    'next-grid-js/grouping': resolve(repo, 'src/grouping.ts'),
    'next-grid-js/remote': resolve(repo, 'src/remote.ts'),
    'next-grid-js/spans': resolve(repo, 'src/spans.ts'),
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
                const resolved = await this.resolve(source, importer, {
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
            const resolved = await this.resolve(source, importer, {
                skipSelf: true,
            });
            if (!resolved) throw new Error(`${source} is not exported by the installed package`);
            return resolved.id;
        },
    };
}

/**
 * `/angular-ssr`: `angular-ssr.html` with the application of `angular-ssr-app.ts` rendered by
 * Angular's server renderer in this process, for the page to hydrate.
 */
function angularServerRendering(): Plugin {
    return {
        name: 'next-grid-js-angular-server-rendering',
        configureServer(server): void {
            server.middlewares.use('/angular-ssr', (request, response, next) => {
                if (request.url !== '/' && request.url !== '') return next();
                void (async (): Promise<void> => {
                    const { render } = (await server.ssrLoadModule(
                        resolve(__dirname, 'angular-ssr-server.ts'),
                    )) as typeof import('./angular-ssr-server.ts');
                    const html = await render(
                        await readFile(resolve(__dirname, 'angular-ssr.html'), 'utf8'),
                    );
                    response.setHeader('Content-Type', 'text/html');
                    response.end(html);
                })().catch(next);
            });
        },
    };
}

export default defineConfig({
    plugins: [packageEntries(), svelte(), angularServerRendering()],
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
    // `/angular-ssr` renders in this process. Node would resolve an external module's imports
    // from the importing file, so the fixtures would get the repository's Angular and the
    // installed adapter the consumer's: the server bundles them, through the resolution above.
    ssr: { noExternal: consumer ? [/^@angular\//, PACKAGE] : [] },
});
