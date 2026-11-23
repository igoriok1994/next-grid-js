import { defineConfig, devices } from '@playwright/test';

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
        baseURL: 'http://127.0.0.1:6013',
        screenshot: 'only-on-failure',
        trace: 'retain-on-failure',
    },
    webServer: {
        command: 'npm run verify:layout',
        url: 'http://127.0.0.1:6013',
        reuseExistingServer: !process.env.CI,
    },
    projects: [
        { name: 'chromium', use: devices['Desktop Chrome'] },
        { name: 'firefox', use: devices['Desktop Firefox'] },
        { name: 'webkit', use: devices['Desktop Safari'] },
    ],
});
