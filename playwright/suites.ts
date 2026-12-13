import { defineConfig, devices } from '@playwright/test';
import type { PlaywrightTestConfig, Project } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { phase8BenchmarkPort } from '../tests/fixtures/phase8BenchmarkPort.ts';

/** Browser engines a suite can run in. */
export type Engine = 'chromium' | 'firefox' | 'webkit';

/**
 * How a suite is selected by the default entry points.
 * `functional` suites run in `npm test`; the others only run when named. `build` suites check a
 * production build that their server makes first.
 */
export type SuiteKind = 'functional' | 'stress' | 'prototype' | 'benchmark' | 'build';

export interface BrowserSuite {
    readonly kind: SuiteKind;
    /** Spec file names in `tests/browser`. Each spec belongs to exactly one suite. */
    readonly specs: readonly string[];
    /** Engines the suite supports. The first entry is the default engine. */
    readonly engines: readonly Engine[];
    readonly server: FixtureServer | StorybookServer | StaticBuildServer;
    /** Suite-specific Playwright settings applied over the shared defaults. */
    readonly config?: (context: SuiteContext) => PlaywrightTestConfig;
    /** Per-engine `use` overrides, such as launch options or a fixed viewport. */
    readonly use?: Partial<Record<Engine, Project['use']>>;
}

interface FixtureServer {
    readonly type: 'fixtures';
    readonly port: number;
    /** Honour `PHASE8_BENCH_PORT`, as the Phase 8 benchmark gate requires. */
    readonly portFromEnv?: boolean;
    readonly reuseExistingServer?: boolean;
    readonly timeout?: number;
}

interface StorybookServer {
    readonly type: 'storybook';
}

/** Builds with an npm script, then serves the output folder. */
interface StaticBuildServer {
    readonly type: 'static-build';
    readonly port: number;
    readonly buildScript: string;
    readonly directory: string;
}

export interface SuiteContext {
    readonly name: string;
    readonly baseURL: string;
    /**
     * Names one Playwright run of the suite, so engines and batches keep separate artifacts.
     * The batch runner sets it through `NEXTGRID_RUN`; otherwise it lists the selected engines.
     */
    readonly run: string;
}

const ALL: readonly Engine[] = ['chromium', 'firefox', 'webkit'];
const CHROMIUM: readonly Engine[] = ['chromium'];
const STORYBOOK_PORT = 6008;

const reports = ({ name, run }: SuiteContext): PlaywrightTestConfig => ({
    reporter: [['line'], ['json', { outputFile: `test-results/${name}/${run}-report.json` }]],
    outputDir: `test-results/${name}/${run}`,
});

const definitions = {
    regression: {
        kind: 'functional',
        specs: ['regression.spec.ts'],
        engines: CHROMIUM,
        server: { type: 'fixtures', port: 6007 },
        config: reports,
    },
    columns: {
        kind: 'functional',
        specs: [
            'column-engine.spec.ts',
            'datasource-frame.spec.ts',
            'stabilization-scroll.spec.ts',
            'row-rasterization.spec.ts',
            'surface-rows.spec.ts',
            'pinned-grid.spec.ts',
            'column-groups.spec.ts',
            'column-menu.spec.ts',
            'header-focus-outline.spec.ts',
            'header-icons.spec.ts',
        ],
        engines: ALL,
        server: { type: 'fixtures', port: 6007 },
        config: reports,
    },
    interaction: {
        kind: 'functional',
        specs: [
            'interaction-accessibility-ownership.spec.ts',
            'interaction-accessibility.spec.ts',
            'interaction-body-menu.spec.ts',
            'interaction-body-menu-clipboard.spec.ts',
            'interaction-async-transactions.spec.ts',
            'interaction-cell-mutations.spec.ts',
            'interaction-cell-selection.spec.ts',
            'interaction-checkbox.spec.ts',
            'interaction-clipboard.spec.ts',
            'interaction-data-transactions.spec.ts',
            'interaction-editing.spec.ts',
            'interaction-export.spec.ts',
            'interaction-focus.spec.ts',
            'interaction-history.spec.ts',
            'interaction-keyboard.spec.ts',
            'interaction-lifecycle.spec.ts',
            'interaction-modules.spec.ts',
            'interaction-pointer.spec.ts',
            'interaction-renderer-lifecycle-gc.spec.ts',
            'interaction-renderers.spec.ts',
            'interaction-row-selection.spec.ts',
            'interaction-state.spec.ts',
            'interaction-styles.spec.ts',
            'interaction-visibility.spec.ts',
        ],
        engines: ALL,
        server: { type: 'fixtures', port: 6007 },
        config: reports,
    },
    layout: {
        kind: 'functional',
        specs: [
            'layout-integration.spec.ts',
            'layout-lifecycle.spec.ts',
            'row-spans.spec.ts',
            'column-spans.spec.ts',
            'pivot.spec.ts',
            'pivot-remote.spec.ts',
            'advanced-layout.spec.ts',
            'detail-layout.spec.ts',
            'detail-demand.spec.ts',
            'pinned-row-renderer.spec.ts',
            'pinned-row-layout.spec.ts',
            'full-width.spec.ts',
            'row-geometry.spec.ts',
            'hierarchy-heights.spec.ts',
            'source-heights.spec.ts',
            'themes.spec.ts',
            'runtime-sizing.spec.ts',
        ],
        engines: ALL,
        server: { type: 'fixtures', port: 6013, portFromEnv: true, timeout: 60_000 },
        // Layout kept Playwright's default assertion timeout.
        config: (context): PlaywrightTestConfig => ({
            ...reports(context),
            expect: { timeout: 5_000 },
        }),
    },
    hierarchy: {
        kind: 'functional',
        specs: ['hierarchy.spec.ts', 'hierarchy-remote.spec.ts'],
        engines: ALL,
        server: { type: 'fixtures', port: 6011, portFromEnv: true },
        config: reports,
    },
    remote: {
        kind: 'functional',
        specs: ['remote-models.spec.ts'],
        engines: ALL,
        server: { type: 'storybook' },
        config: reports,
    },
    stories: {
        kind: 'functional',
        specs: ['stories.spec.ts', 'showcase.spec.ts'],
        engines: CHROMIUM,
        server: { type: 'storybook' },
        config: reports,
    },
    'site-stories': {
        kind: 'build',
        specs: ['site-stories.spec.ts'],
        engines: CHROMIUM,
        server: {
            type: 'static-build',
            port: 6017,
            buildScript: 'build-storybook:site',
            directory: 'storybook-site-static',
        },
        config: reports,
    },
    stress: {
        kind: 'stress',
        specs: [
            'column-stress.spec.ts',
            'interaction-stress.spec.ts',
            'interaction-mixed-stress.spec.ts',
            'layout-stress.spec.ts',
            'hierarchy-stress.spec.ts',
        ],
        engines: ALL,
        server: { type: 'fixtures', port: 6015, portFromEnv: true },
        config: reports,
    },
    // Public package entries by name. `npm run test:package` runs it, with the public layout
    // scenarios, on an installed `npm pack` archive (NEXTGRID_PACKAGE_DIR).
    package: {
        kind: 'functional',
        specs: [
            'package-entries.spec.ts',
            'locale.spec.ts',
            'theme.spec.ts',
            'column-definitions.spec.ts',
            'column-presentation.spec.ts',
            'react-adapter.spec.ts',
            'angular-adapter.spec.ts',
            'adapters.spec.ts',
            'examples.spec.ts',
        ],
        engines: ALL,
        server: { type: 'fixtures', port: 6007 },
        config: reports,
    },
    surfaces: {
        kind: 'prototype',
        specs: ['pinned-surfaces.spec.ts'],
        engines: ALL,
        server: { type: 'fixtures', port: 6007 },
        config: reports,
        use: { chromium: { launchOptions: { ignoreDefaultArgs: ['--hide-scrollbars'] } } },
    },
    pinning: {
        kind: 'prototype',
        specs: ['pinning-prototype.spec.ts'],
        engines: ALL,
        server: { type: 'fixtures', port: 6007 },
        config: reports,
    },
    processing: {
        kind: 'benchmark',
        specs: ['client-processing-benchmark.spec.ts'],
        engines: CHROMIUM,
        server: { type: 'fixtures', port: 6007 },
        config: (context): PlaywrightTestConfig => ({ ...reports(context), timeout: 180_000 }),
    },
    'hierarchy-benchmark': {
        kind: 'benchmark',
        specs: ['hierarchy-benchmark.spec.ts'],
        engines: CHROMIUM,
        server: { type: 'fixtures', port: 6013 },
        config: (): PlaywrightTestConfig => ({
            timeout: 300_000,
            reporter: [
                ['line'],
                ['json', { outputFile: 'agent_sandbox/phase7/hierarchy-benchmark-report.json' }],
            ],
            outputDir: 'agent_sandbox/phase7/hierarchy-benchmark-results',
        }),
        use: { chromium: { viewport: { width: 1280, height: 800 } } },
    },
    'phase8-benchmark': {
        kind: 'benchmark',
        specs: ['phase8-benchmark.spec.ts'],
        engines: CHROMIUM,
        server: {
            type: 'fixtures',
            port: 6014,
            portFromEnv: true,
            reuseExistingServer: false,
            timeout: 60_000,
        },
        config: (): PlaywrightTestConfig => ({
            retries: 0,
            timeout: 900_000,
            expect: { timeout: 5_000 },
            outputDir: 'agent_sandbox/wp12/stage-2/playwright-default',
            reporter: 'line',
        }),
        use: {
            chromium: {
                viewport: { width: 1280, height: 800 },
                deviceScaleFactor: 1,
                trace: 'off',
                headless: process.env.PHASE8_BENCH_MODE !== 'capture',
                launchOptions: process.env.PHASE8_BENCH_EXE
                    ? { executablePath: process.env.PHASE8_BENCH_EXE }
                    : {},
            },
        },
    },
} satisfies Record<string, BrowserSuite>;

export type SuiteName = keyof typeof definitions;
export const suites: Readonly<Record<SuiteName, BrowserSuite>> = definitions;

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const ENGINE_DEVICES: Record<Engine, Project['use']> = {
    chromium: devices['Desktop Chrome'],
    firefox: devices['Desktop Firefox'],
    webkit: devices['Desktop Safari'],
};

/**
 * Engines a suite runs in for a request of `all` or a comma-separated list.
 * Without a request a suite runs in its default engine only.
 */
export function selectedEngines(suite: BrowserSuite, value: string | undefined): Engine[] {
    if (!value) return [suite.engines[0]];
    const requested = value === 'all' ? ALL : value.split(',').map((name) => name.trim());
    for (const name of requested)
        if (!ALL.includes(name as Engine))
            throw new Error(`NEXTGRID_ENGINES names an unknown engine: ${name}`);
    return suite.engines.filter((engine) => requested.includes(engine));
}

function serverPort(server: FixtureServer): number {
    return server.portFromEnv
        ? phase8BenchmarkPort(process.env.PHASE8_BENCH_PORT, server.port)
        : server.port;
}

export function defineSuite(name: SuiteName): PlaywrightTestConfig {
    const suite: BrowserSuite = suites[name];
    const port =
        suite.server.type === 'fixtures'
            ? serverPort(suite.server)
            : suite.server.type === 'static-build'
              ? suite.server.port
              : STORYBOOK_PORT;
    const baseURL = `http://127.0.0.1:${port}`;
    const webServer =
        suite.server.type === 'static-build'
            ? {
                  // Always a fresh build: the suite checks the code it runs against.
                  command: `npm run ${suite.server.buildScript} && node scripts/serve-static.mjs ${suite.server.directory} ${port}`,
                  reuseExistingServer: false,
                  timeout: 600_000,
              }
            : suite.server.type === 'fixtures'
              ? {
                    command: `node node_modules/vite/bin/vite.js tests/browser/harness --config tests/browser/harness/vite.config.ts --host 127.0.0.1 --port ${port} --strictPort`,
                    // A server started from src must not serve a run on the installed package.
                    reuseExistingServer:
                        !process.env.NEXTGRID_PACKAGE_DIR &&
                        (suite.server.reuseExistingServer ?? !process.env.CI),
                    timeout: suite.server.timeout ?? 120_000,
                }
              : {
                    command: `npx storybook dev -p ${port} --host 127.0.0.1 --ci --no-open`,
                    reuseExistingServer: !process.env.CI,
                    timeout: 120_000,
                    env: {
                        CACHE_DIR:
                            process.env.NEXTGRID_STORYBOOK_TEST_CACHE_DIR ??
                            `${ROOT}agent_sandbox/storybook-tests-cache/`,
                    },
                };
    const engines = selectedEngines(suite, process.env.NEXTGRID_ENGINES);
    if (!engines.length)
        throw new Error(
            `Suite ${name} supports ${suite.engines.join(', ')} only (NEXTGRID_ENGINES)`,
        );
    const run = process.env.NEXTGRID_RUN ?? engines.join('-');
    const overrides = suite.config?.({ name, baseURL, run }) ?? {};
    return defineConfig({
        testDir: `${ROOT}tests/browser`,
        testMatch: suite.specs.map((spec) => `**/${spec}`),
        fullyParallel: false,
        forbidOnly: Boolean(process.env.CI),
        retries: process.env.CI ? 2 : 0,
        workers: 1,
        preserveOutput: 'always',
        timeout: 60_000,
        expect: { timeout: 30_000 },
        ...overrides,
        outputDir: `${ROOT}${overrides.outputDir ?? `test-results/${name}/${run}`}`,
        reporter: absoluteReporter(overrides.reporter ?? 'line'),
        use: {
            baseURL,
            screenshot: 'only-on-failure',
            trace: 'retain-on-failure',
            ...overrides.use,
        },
        webServer: { ...webServer, url: baseURL, cwd: ROOT },
        projects: engines.map((engine) => ({
            name: engine,
            use: { ...ENGINE_DEVICES[engine], ...suite.use?.[engine] },
        })),
    });
}

function absoluteReporter(
    reporter: NonNullable<PlaywrightTestConfig['reporter']>,
): NonNullable<PlaywrightTestConfig['reporter']> {
    if (typeof reporter === 'string') return reporter;
    return reporter.map(([name, options]) =>
        options && typeof options === 'object' && 'outputFile' in options
            ? [name, { ...options, outputFile: `${ROOT}${String(options.outputFile)}` }]
            : [name, options],
    ) as NonNullable<PlaywrightTestConfig['reporter']>;
}
