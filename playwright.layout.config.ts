import { defineConfig, devices } from '@playwright/test';
import { phase8BenchmarkPort } from './tests/fixtures/phase8BenchmarkPort';

const fixturePort = phase8BenchmarkPort(process.env.PHASE8_BENCH_PORT, 6013);
const fixtureUrl = `http://127.0.0.1:${fixturePort}`;

export default defineConfig({
    testDir: './tests/browser',
    testMatch: [
        'phase8-integration.spec.ts',
        'phase8-lifecycle.spec.ts',
        'phase8-stress.spec.ts',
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
    ],
    workers: 1,
    fullyParallel: false,
    timeout: 60_000,
    reporter: 'line',
    outputDir: 'test-results/layout',
    use: {
        baseURL: fixtureUrl,
        screenshot: 'only-on-failure',
        trace: 'retain-on-failure',
    },
    webServer: {
        command:
            fixturePort === 6013
                ? 'npm run verify:layout'
                : `node node_modules/vite/bin/vite.js tests/browser --host 127.0.0.1 --port ${fixturePort} --strictPort`,
        url: fixtureUrl,
        reuseExistingServer: !process.env.CI,
    },
    projects: [
        { name: 'chromium', use: devices['Desktop Chrome'] },
        { name: 'firefox', use: devices['Desktop Firefox'] },
        { name: 'webkit', use: devices['Desktop Safari'] },
    ],
});
