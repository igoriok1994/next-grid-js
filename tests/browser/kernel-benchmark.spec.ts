import { expect, test } from '@playwright/test';
import type { KernelBenchmarkReport } from './kernel-benchmark.ts';

test('records synchronous kernel feasibility evidence', async ({ page }) => {
    await page.goto('/kernel-benchmark.html');
    const report = await page.evaluate(async (): Promise<KernelBenchmarkReport> => {
        return window.nextGridKernelBenchmark;
    });

    expect(report.cases).toHaveLength(2);
    expect(report.cases.map((item) => item.rowCount)).toEqual([10_000, 100_000]);
    expect(report.cases.every((item) => item.parity)).toBe(true);
    expect(report.cases.every((item) => item.ownedBytes > 0)).toBe(true);
    console.log(`NEXT_GRID_KERNEL_BENCHMARK=${JSON.stringify(report)}`);
});

