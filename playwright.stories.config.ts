import { defineConfig } from '@playwright/test';
import baseConfig from './playwright.config.ts';

export default defineConfig({
    ...baseConfig,
    testMatch: '**/stories.spec.ts',
    testIgnore: [],
    reporter: [['line'], ['json', { outputFile: 'test-results/stories-report.json' }]],
    outputDir: './test-results/stories',
    use: { ...baseConfig.use, baseURL: 'http://127.0.0.1:6008' },
    webServer: {
        command: 'npx storybook dev -p 6008 --host 127.0.0.1 --ci --no-open',
        url: 'http://127.0.0.1:6008',
        reuseExistingServer: !process.env.CI,
        timeout: 120_000,
    },
});
