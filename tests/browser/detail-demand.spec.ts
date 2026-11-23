import { expect, test } from '@playwright/test';

test('hundreds of expanded details near the viewport neither fail nor mount offscreen content', async ({
    page,
}) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    await page.goto('/detail-demand.html');
    await expect(page).toHaveTitle('ready');
    await page.evaluate(() => window.detailDemand.expand(400));
    await page.evaluate(
        () =>
            new Promise<void>((done) =>
                requestAnimationFrame(() => requestAnimationFrame(() => done())),
            ),
    );
    expect(await page.evaluate(() => window.detailDemand.errors)).toEqual([]);
    // Only details in or near the viewport mount; the demand range reaches far beyond it.
    const mounted = await page.locator('[data-detail]').count();
    expect(mounted).toBeGreaterThan(0);
    expect(mounted).toBeLessThan(40);
    // Ordinary scrolling inside the expanded block keeps working without errors.
    await page.locator('.grid-body-viewport').evaluate((element) => {
        element.scrollTop = 4000;
    });
    await page.evaluate(
        () =>
            new Promise<void>((done) =>
                requestAnimationFrame(() => requestAnimationFrame(() => done())),
            ),
    );
    expect(await page.evaluate(() => window.detailDemand.errors)).toEqual([]);
    expect(pageErrors).toEqual([]);
});
