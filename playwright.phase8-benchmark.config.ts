import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
    testDir: './tests/browser',
    testMatch: '**/phase8-benchmark.spec.ts',
    workers: 1,
    retries: 0,
    fullyParallel: false,
    timeout: 900_000,
    outputDir: 'agent_sandbox/wp12/stage-2/playwright-default',
    reporter: 'line',
    use: { baseURL: 'http://127.0.0.1:6014', trace: 'off', screenshot: 'only-on-failure' },
    webServer: {
        command:
            'node node_modules/vite/bin/vite.js tests/browser --host 127.0.0.1 --port 6014 --strictPort',
        url: 'http://127.0.0.1:6014',
        reuseExistingServer: false,
        timeout: 60_000,
    },
    projects: [
        {
            name: 'chromium',
            use: {
                ...devices['Desktop Chrome'],
                viewport: { width: 1280, height: 800 },
                deviceScaleFactor: 1,
                headless: process.env.PHASE8_BENCH_MODE !== 'capture',
                launchOptions: process.env.PHASE8_BENCH_EXE
                    ? { executablePath: process.env.PHASE8_BENCH_EXE }
                    : {},
            },
        },
    ],
});
