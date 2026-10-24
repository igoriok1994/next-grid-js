import { defineConfig, devices } from '@playwright/test';
import baseConfig from './playwright.config.ts';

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
    use: { ...baseConfig.use, baseURL: 'http://127.0.0.1:6011' },
    webServer: {
        command:
            'node node_modules/vite/bin/vite.js tests/browser --host 127.0.0.1 --port 6011 --strictPort',
        url: 'http://127.0.0.1:6011',
        reuseExistingServer: !process.env.CI,
        timeout: 120_000,
    },
    projects: [
        { name: 'chromium', use: devices['Desktop Chrome'] },
        { name: 'firefox', use: devices['Desktop Firefox'] },
        { name: 'webkit', use: devices['Desktop Safari'] },
    ],
});
