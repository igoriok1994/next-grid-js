import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
    testDir: './tests/browser',
    testMatch: '**/*.spec.ts',
    testIgnore: [
        '**/interaction-*.spec.ts',
        '**/client-processing-benchmark.spec.ts',
        '**/pinning-prototype.spec.ts',
        '**/pinned-surfaces.spec.ts',
        '**/column-engine.spec.ts',
        '**/surface-rows.spec.ts',
        '**/pinned-grid.spec.ts',
        '**/column-groups.spec.ts',
        '**/column-menu.spec.ts',
        '**/phase3-stress.spec.ts',
        '**/phase4-stress.spec.ts',
        '**/stories.spec.ts',
        '**/showcase.spec.ts',
        '**/remote-models.spec.ts',
        '**/hierarchy.spec.ts',
        '**/hierarchy-remote.spec.ts',
        '**/hierarchy-stress.spec.ts',
        '**/hierarchy-benchmark.spec.ts',
    ],
    fullyParallel: false,
    forbidOnly: Boolean(process.env.CI),
    retries: process.env.CI ? 2 : 0,
    workers: 1,
    reporter: [['line'], ['json', { outputFile: 'test-results/browser-report.json' }]],
    outputDir: './test-results/browser',
    preserveOutput: 'always',
    timeout: 60_000,
    expect: {
        timeout: 30_000,
    },
    use: {
        baseURL: 'http://127.0.0.1:6007',
        screenshot: 'only-on-failure',
        trace: 'retain-on-failure',
    },
    webServer: {
        command: 'npm run verify:browser',
        url: 'http://127.0.0.1:6007',
        reuseExistingServer: !process.env.CI,
        timeout: 120_000,
    },
    projects: [
        {
            name: 'chromium',
            use: devices['Desktop Chrome'],
        },
    ],
});
