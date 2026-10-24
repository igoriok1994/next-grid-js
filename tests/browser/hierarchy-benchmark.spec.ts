import { expect, test } from '@playwright/test';

test('measurement windows exclude setup renders and retain operation render records', async ({
    page,
}) => {
    await page.goto('/hierarchy-benchmark.html');
    const result = await page.evaluate(async () => {
        const measurements = await import('./benchmarkMeasurements.ts');
        const frames = [{ renderDurationMs: 99 }];
        const sample: object = await Reflect.apply(measurements.measure, undefined, [
            (): void => {
                frames.push({ renderDurationMs: 2 });
            },
            async (): Promise<void> => {
                frames.push({ renderDurationMs: 3 });
                await measurements.nextTask();
            },
            frames,
        ]);
        return Reflect.get(sample, 'renderDurationsMs');
    });
    expect(result).toEqual([2, 3]);
});

test('records complete hierarchy commands, deep/sparse stress and the disabled flat path', async ({
    page,
}, testInfo) => {
    await page.goto('/hierarchy-benchmark.html');
    const report = await page.evaluate(() => window.nextGridHierarchyBenchmark.run());
    await testInfo.attach('hierarchy-benchmark', {
        body: JSON.stringify(report, null, 2),
        contentType: 'application/json',
    });
    expect(report.fixtureId).toBe('phase7-hierarchy-v1');
    expect(report.samples).toBe(5);
    expect(report.warmups).toBe(1);
    expect(new Set(report.cases.map((item) => item.rowCount))).toEqual(
        new Set([10_000, 100_000, 1_000_000]),
    );
    expect(report.cases.every((item) => item.durationsMs.length === report.samples)).toBe(true);
    for (const workload of [
        'flat-construction',
        'flat-filter',
        'flat-sort',
        'toggle-none',
        'toggle-selected',
        'toggle-retained',
        'filter',
        'edit',
        'transaction',
        'deep-build',
        'sparse-jump',
    ]) {
        expect(
            report.cases.some((item) => item.workload === workload),
            workload,
        ).toBe(true);
    }
});
