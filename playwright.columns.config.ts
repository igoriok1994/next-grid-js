import { defineConfig, devices } from '@playwright/test';
import baseConfig from './playwright.config.ts';

export default defineConfig({
    ...baseConfig,
    testMatch: [
        '**/column-engine.spec.ts',
        '**/datasource-frame.spec.ts',
        '**/stabilization-scroll.spec.ts',
        '**/row-rasterization.spec.ts',
        '**/surface-rows.spec.ts',
        '**/pinned-grid.spec.ts',
        '**/column-groups.spec.ts',
        '**/column-menu.spec.ts',
        '**/phase3-stress.spec.ts',
    ],
    testIgnore: [],
    reporter: [['line'], ['json', { outputFile: 'test-results/columns-report.json' }]],
    outputDir: './test-results/columns',
    projects: [
        { name: 'chromium', use: devices['Desktop Chrome'] },
        { name: 'firefox', use: devices['Desktop Firefox'] },
        { name: 'webkit', use: devices['Desktop Safari'] },
    ],
});
