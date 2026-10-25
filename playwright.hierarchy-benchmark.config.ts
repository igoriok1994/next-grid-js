import { defineConfig, devices } from '@playwright/test';
import base from './playwright.config.ts';

export default defineConfig({
    ...base,
    testMatch: '**/hierarchy-benchmark.spec.ts',
    testIgnore: [],
    timeout: 300_000,
    reporter: [
        ['line'],
        ['json', { outputFile: 'agent_sandbox/phase7/hierarchy-benchmark-report.json' }],
    ],
    outputDir: './agent_sandbox/phase7/hierarchy-benchmark-results',
    use: { ...base.use, baseURL: 'http://127.0.0.1:6013', viewport: { width: 1280, height: 800 } },
    webServer: {
        command:
            'node node_modules/vite/bin/vite.js tests/browser --host 127.0.0.1 --port 6013 --strictPort',
        url: 'http://127.0.0.1:6013',
        reuseExistingServer: !process.env.CI,
        timeout: 120_000,
    },
    projects: [
        {
            name: 'chromium',
            use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } },
        },
    ],
});
