import { expect, test } from '@playwright/test';

test.beforeEach(async ({ page }) => {
    await page.goto('/pinned-row-renderer.html');
});

test('pinned binding shares lifecycle, qualified IDs and local vertical coordinates', async ({
    page,
}) => {
    await expect(page.locator('.grid-pinned-rows-top [role=row]')).toHaveCount(2);
    await expect(page.locator('.grid-pinned-rows-bottom [role=row]')).toHaveCount(1);
    const before = await page.evaluate(() => ({
        counts: window.nextGridPinnedRenderer.counts,
        positions: [...document.querySelectorAll('.grid-pinned-rows .grid-row')].map(
            (row) => row.getBoundingClientRect().y,
        ),
        ids: [...document.querySelectorAll('.grid-pinned-rows [id]')].map((element) => element.id),
    }));
    expect(new Set(before.ids).size).toBe(before.ids.length);
    await page.evaluate(() => {
        window.nextGridPinnedRenderer.scroll(150, 500);
        window.nextGridPinnedRenderer.render();
    });
    const after = await page.evaluate(() => ({
        counts: window.nextGridPinnedRenderer.counts,
        positions: [...document.querySelectorAll('.grid-pinned-rows .grid-row')].map(
            (row) => row.getBoundingClientRect().y,
        ),
        transform: document.querySelector<HTMLElement>('.grid-pinned-rows-center-content')!.style
            .transform,
        headerTransform:
            document.querySelector<HTMLElement>('.grid-header-content')!.style.transform,
    }));
    expect(after.counts).toEqual(before.counts);
    expect(after.positions).toEqual(before.positions);
    expect(after.transform).toBe(after.headerTransform);
    await expect(page.locator('.grid-pinned-rows [data-source-index]')).toHaveCount(0);
    await expect(page.locator('.grid-pinned-rows input[type=checkbox]')).toHaveCount(0);
    await page.evaluate(() => window.nextGridPinnedRenderer.update());
    expect(
        (await page.evaluate(() => window.nextGridPinnedRenderer.counts)).updates,
    ).toBeGreaterThan(0);
    await page.evaluate(() => window.nextGridPinnedRenderer.clear());
    await expect(page.locator('.grid-pinned-rows [role=row]')).toHaveCount(0);
    const counts = await page.evaluate(() => window.nextGridPinnedRenderer.counts);
    expect(counts.destroys).toBe(counts.mounts);
});

test('partially clipped rows have no ensured-visible claim and destroy is idempotent', async ({
    page,
}) => {
    await page.evaluate(() => window.nextGridPinnedRenderer.clip(40));
    expect(await page.evaluate(() => window.nextGridPinnedRenderer.reachable(0))).toBe(true);
    expect(await page.evaluate(() => window.nextGridPinnedRenderer.reachable(1))).toBe(false);
    await page.evaluate(() => {
        window.nextGridPinnedRenderer.destroy();
        window.nextGridPinnedRenderer.destroy();
    });
    await expect(page.locator('.grid-pinned-rows')).toHaveCount(0);
});

test('synthetic pinned totals never enter data getters or custom data renderers', async ({
    page,
}) => {
    const before = await page.evaluate(() => window.nextGridPinnedRenderer.counts);
    await page.evaluate(() => window.nextGridPinnedRenderer.totals());
    await expect(page.locator('.grid-pinned-rows-bottom .grid-cell').first()).toHaveText(
        'Total:999',
    );
    const after = await page.evaluate(() => window.nextGridPinnedRenderer.counts);
    expect(after.getters).toBe(before.getters);
    expect(after.mounts).toBe(before.mounts);
    expect(after.destroys).toBeGreaterThan(before.destroys);
});

test('future footer geometry reserves row recovery delta once alongside column recovery and pagination', async ({
    page,
}) => {
    for (const width of [640, 180]) {
        const budget = await page.evaluate(
            (width) => window.nextGridPinnedRenderer.measureBudget(width, 420),
            width,
        );
        expect(budget.visible).toBe(true);
        expect(
            Math.abs(budget.top + budget.bottom + budget.body + budget.recovery - budget.lane),
        ).toBeLessThan(0.001);
        expect(budget.body).toBe(37.5);
    }
});
