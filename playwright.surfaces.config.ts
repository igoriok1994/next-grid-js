import { defineConfig, devices } from '@playwright/test';
import baseConfig from './playwright.config.ts';

export default defineConfig({
    ...baseConfig,
    testMatch: '**/pinned-surfaces.spec.ts',
    testIgnore: [],
    reporter: [['line'], ['json', { outputFile: 'test-results/surfaces-report.json' }]],
    outputDir: './test-results/surfaces',
    projects: [
        {
            name: 'chromium',
            use: {
                ...devices['Desktop Chrome'],
                launchOptions: { ignoreDefaultArgs: ['--hide-scrollbars'] },
            },
        },
        { name: 'firefox', use: devices['Desktop Firefox'] },
        { name: 'webkit', use: devices['Desktop Safari'] },
    ],
});
