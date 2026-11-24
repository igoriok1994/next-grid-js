import { defineConfig, devices } from '@playwright/test';
import baseConfig from './playwright.config.ts';
import { phase8BenchmarkPort } from './tests/fixtures/phase8BenchmarkPort';

const fixturePort = phase8BenchmarkPort(process.env.PHASE8_BENCH_PORT, 6011);
const fixtureUrl = `http://127.0.0.1:${fixturePort}`;

export default defineConfig({
    ...baseConfig,
    testMatch: [
        '**/hierarchy.spec.ts',
        '**/hierarchy-remote.spec.ts',
        '**/hierarchy-stress.spec.ts',
    ],
    testIgnore: [],
    reporter: [['line'], ['json', { outputFile: 'test-results/hierarchy-report.json' }]],
    outputDir: './test-results/hierarchy',
    use: { ...baseConfig.use, baseURL: fixtureUrl },
    webServer: {
        command: `node node_modules/vite/bin/vite.js tests/browser --host 127.0.0.1 --port ${fixturePort} --strictPort`,
        url: fixtureUrl,
        reuseExistingServer: !process.env.CI,
        timeout: 120_000,
    },
    projects: [
        { name: 'chromium', use: devices['Desktop Chrome'] },
        { name: 'firefox', use: devices['Desktop Firefox'] },
        { name: 'webkit', use: devices['Desktop Safari'] },
    ],
});
