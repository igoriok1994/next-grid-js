import { defineConfig, devices } from '@playwright/test';
import stories from './playwright.stories.config.ts';
import { fileURLToPath } from 'node:url';

export default defineConfig({
    ...stories,
    webServer: {
        ...stories.webServer,
        command: 'npx storybook dev -p 6008 --host 127.0.0.1 --ci --no-open',
        cwd: fileURLToPath(new URL('.', import.meta.url)),
        url: 'http://127.0.0.1:6008',
    },
    testMatch: '**/remote-models.spec.ts',
    reporter: [['line'], ['json', { outputFile: 'agent_sandbox/phase6/remote-report.json' }]],
    outputDir: './agent_sandbox/phase6/remote-results',
    projects: [
        { name: 'chromium', use: devices['Desktop Chrome'] },
        { name: 'firefox', use: devices['Desktop Firefox'] },
        { name: 'webkit', use: devices['Desktop Safari'] },
    ],
});
