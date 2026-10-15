import { defineConfig, devices } from '@playwright/test';
import baseConfig from './playwright.config.ts';

export default defineConfig({
    ...baseConfig,
    testMatch: ['**/interaction-*.spec.ts', '**/phase4-stress.spec.ts'],
    testIgnore: [],
    reporter: [['line'], ['json', { outputFile: 'test-results/interaction-report.json' }]],
    outputDir: './test-results/interaction',
    projects: [
        { name: 'chromium', use: devices['Desktop Chrome'] },
        { name: 'firefox', use: devices['Desktop Firefox'] },
        { name: 'webkit', use: devices['Desktop Safari'] },
    ],
});
