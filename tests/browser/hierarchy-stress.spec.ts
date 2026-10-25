import { expect, test } from '@playwright/test';

test('100k client, 10k deep tree and million-child remote keep shared bounds and metadata evidence', async ({
    page,
}, testInfo) => {
    test.setTimeout(120_000);
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto('/hierarchy-benchmark.html');
    const cases = await page.evaluate(() => window.nextGridHierarchyBenchmark.stress());
    await testInfo.attach('hierarchy-stress', {
        body: JSON.stringify(cases, null, 2),
        contentType: 'application/json',
    });
    expect(cases).toHaveLength(9);
    expect(new Set(cases.map((item) => item.rowCount))).toEqual(
        new Set([10_000, 100_000, 1_000_000]),
    );
    for (const item of cases) {
        expect(item.dom.rows).toBeLessThan(150);
        expect(item.dom.cells).toBeLessThan(1500);
    }
    expect(cases.find((item) => item.workload === 'scroll')?.createdDuringScroll).toBe(0);
    expect(cases.find((item) => item.workload === 'toggle-selected')?.details.selectedRows).toBe(
        90_000,
    );
    expect(cases.find((item) => item.workload === 'toggle-retained')?.details.selectedRows).toBe(
        100_000,
    );
    expect(cases.find((item) => item.workload === 'sparse-jump')?.details).toMatchObject({
        metadataProbe: {
            metadataEntries: expect.any(Number),
            payloadRows: expect.any(Number),
            parentStores: expect.any(Number),
        },
    });
    expect(errors).toEqual([]);
});
