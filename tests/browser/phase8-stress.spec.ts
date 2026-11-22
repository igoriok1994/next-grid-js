import { expect, test } from '@playwright/test';

for (const id of ['S/scroll', 'N/remount']) {
    test(`WP12 advanced stress ${id}`, async ({ page }, info) => {
        test.setTimeout(120_000);
        await page.goto('/phase8-benchmark.html');
        await page.waitForFunction(() => Boolean(window.phase8Benchmark));
        const evidence = await page.evaluate(
            (id) => window.phase8Benchmark.measureCase(id, false),
            id,
        );
        await info.attach('stress', {
            body: JSON.stringify(evidence),
            contentType: 'application/json',
        });
        expect(evidence.dom.fails).toEqual([]);
        expect(evidence.dom.configurationIssues).toEqual([]);
        if (id === 'N/remount') expect(evidence.dom.child).not.toBeNull();
        await expect(page.locator('#grid > .grid-container')).toHaveCount(0);
    });
}
