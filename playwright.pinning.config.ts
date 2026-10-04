import { defineConfig, devices } from '@playwright/test';
import baseConfig from './playwright.config.ts';

export default defineConfig({
    ...baseConfig,
    testMatch: '**/pinning-prototype.spec.ts',
    testIgnore: [],
    projects: [
        { name: 'chromium', use: devices['Desktop Chrome'] },
        { name: 'firefox', use: devices['Desktop Firefox'] },
        { name: 'webkit', use: devices['Desktop Safari'] },
    ],
});

