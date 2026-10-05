import { defineConfig } from '@playwright/test';
import baseConfig from './playwright.config.ts';

export default defineConfig({
    ...baseConfig,
    testMatch: '**/client-processing-benchmark.spec.ts',
    testIgnore: [],
    timeout: 180_000,
});
