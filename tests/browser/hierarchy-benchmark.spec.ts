import { expect, test } from '@playwright/test';

test('measurement windows exclude setup renders and retain operation render records', async ({
    page,
}) => {
    await page.goto('/hierarchy-benchmark.html');
    const result = await page.evaluate(async () => {
        const measurements = await import('./benchmarkMeasurements.ts');
        const frames = [{ renderDurationMs: 99 }];
        const sample = await measurements.measure(
            (): void => {
                frames.push({ renderDurationMs: 2 });
            },
            async (): Promise<void> => {
                frames.push({ renderDurationMs: 3 });
                await measurements.nextTask();
            },
            frames,
        );
        return sample.renderDurationsMs;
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
    expect(report.samples).toBe(25);
    expect(report.warmups).toBe(1);
    expect(report.environment.viewport).toEqual([1280, 800]);
    expect(report.cases).toHaveLength(30);
    expect(new Set(report.cases.map((item) => item.rowCount))).toEqual(
        new Set([10_000, 100_000, 1_000_000]),
    );
    expect(report.cases.every((item) => item.durationsMs.length === report.samples)).toBe(true);
    for (const item of report.cases) {
        const sorted = [...item.durationsMs].sort((left, right) => left - right);
        expect(item.p50Ms).toBe(sorted[12]);
        expect(item.p95Ms).toBe(sorted[23]);
        expect(item.renderDurationsMs).toEqual(
            item.observations.flatMap((sample) => sample.renderDurationsMs),
        );
        for (const sample of item.observations) {
            expect(Number.isFinite(sample.commandMs) && sample.commandMs >= 0).toBe(true);
            expect(sample.settledMs).toBeGreaterThanOrEqual(sample.commandMs);
            if (report.environment.longTaskSupported && sample.commandMs >= 80) {
                expect(sample.longestTaskMs).toBeGreaterThanOrEqual(50);
                expect(sample.longTasks.length).toBeGreaterThan(0);
            }
        }
    }
    expect(report.cases.find((item) => item.workload === 'sparse-jump')?.details).toMatchObject({
        metadataProbe: { metadataEntries: expect.any(Number), payloadRows: expect.any(Number) },
    });
    const sparse = report.cases.find((item) => item.workload === 'sparse-jump')!;
    expect(sparse.details.requests).toBeLessThan(4 + 6 * (report.samples + report.warmups));
    expect(sparse.details.data).toMatchObject({ cacheCapacity: 4, pendingRequests: 0 });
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
