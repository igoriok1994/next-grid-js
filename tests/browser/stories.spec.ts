import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

async function openStory(page: Page, id: string, theme = 'light'): Promise<void> {
    await page.goto(`/iframe.html?id=${id}&viewMode=story&globals=theme:${theme}`);
    await expect(page.locator('.grid-container')).toHaveCount(1);
    await expect(page.locator('.grid-row[data-row-index="0"]')).toBeVisible();
}

test('single and multi-sort stories update recycled headers', async ({ page }) => {
    await openStory(page, 'grid--basic');
    const id = page.locator('.grid-header-cell[data-column-index="0"]');
    await id.click();
    await expect(id).toHaveAttribute('data-sort-direction', 'asc');
    await id.click();
    await expect(id).toHaveAttribute('data-sort-direction', 'desc');
    await expect(
        page.locator('.grid-row[data-row-index="0"] .grid-cell[data-column-index="0"]'),
    ).toHaveText('100');
    await openStory(page, 'grid--multi-sort');
    await expect(page.locator('.grid-header-cell[data-column-index="4"]')).toHaveAttribute(
        'data-sort-priority',
        '1',
    );
    const secondary = page.locator('.grid-header-cell[data-column-index="0"]');
    await expect(secondary).toHaveAttribute('data-sort-priority', '2');
    await secondary.click({ modifiers: ['Shift'] });
    await expect(secondary).not.toHaveAttribute('data-sort-direction', 'desc');
});

test('filter stories apply, clear, and restore state', async ({ page }) => {
    await openStory(page, 'grid-filtering--api-pipeline');
    await page.getByRole('button', { name: 'Apply', exact: true }).click();
    await expect(page.locator('.next-grid-story-status')).not.toHaveText('80 rows');
    await page.getByRole('button', { name: 'Clear', exact: true }).click();
    await expect(page.locator('.next-grid-story-status')).toHaveText('80 rows');
    await openStory(page, 'grid-filtering--initial-state');
    const original = await page.locator('.next-grid-story-status').textContent();
    await page.getByRole('button', { name: 'Clear', exact: true }).click();
    await expect(page.locator('.next-grid-story-status')).toHaveText('80 rows');
    await page.getByRole('button', { name: 'Restore', exact: true }).click();
    await expect(page.locator('.next-grid-story-status')).toHaveText(original ?? '');
});

test('footer navigation, custom page size, empty and no-match stories work', async ({ page }) => {
    await openStory(page, 'grid-pagination--footer-navigation');
    await page.getByRole('button', { name: 'Next page', exact: true }).click();
    await expect(page.locator('.grid-pagination-page')).toHaveText('Page 2 of 6');
    await page.getByRole('button', { name: 'Custom 17', exact: true }).click();
    await expect(page.getByRole('combobox', { name: 'Rows per page' })).toHaveValue('17');
    await expect(page.locator('.grid-pagination-page')).toHaveText('Page 3 of 9');
    await page.getByRole('button', { name: 'Disable', exact: true }).click();
    await expect(page.locator('.grid-footer-wrapper')).toBeHidden();
    await page.goto('/iframe.html?id=grid-pagination--empty-and-no-match&viewMode=story');
    await expect(page.locator('.grid-overlay-wrapper')).toHaveAttribute(
        'data-overlay-state',
        'empty',
    );
    await page.getByRole('button', { name: 'No matches', exact: true }).click();
    await expect(page.locator('.grid-overlay-wrapper')).toHaveAttribute(
        'data-overlay-state',
        'noMatch',
    );
    await page.getByRole('button', { name: 'Show rows', exact: true }).click();
    await expect(page.locator('.grid-overlay-wrapper')).not.toHaveClass(/visible/);
});

test('formatter error story recovers and retains a usable grid', async ({ page }) => {
    await openStory(page, 'grid--cell-error');
    await expect(page.locator('.grid-cell-error')).toHaveCount(1);
    await page.getByRole('button', { name: 'Recover', exact: true }).click();
    await expect(page.locator('.grid-cell-error')).toHaveCount(0);
    await expect(
        page.locator('.grid-row[data-row-index="0"] .grid-cell[data-column-index="1"]'),
    ).toHaveText('User 1');
    await page.getByRole('button', { name: 'Fail', exact: true }).click();
    await expect(page.locator('.grid-cell-error')).toHaveCount(1);
});

for (const theme of ['light', 'dark']) {
    test(`combined client stress story renders in ${theme} theme`, async ({ page }, testInfo) => {
        const errors: string[] = [];
        page.on('pageerror', (error) => errors.push(error.message));
        await openStory(page, 'grid--client-wide', theme);
        await expect(page.locator('html')).toHaveAttribute('data-next-grid-theme', theme);
        await expect(page.locator('.grid-pagination-page')).toHaveText('Page 1 of 200');
        await page.getByRole('button', { name: 'Last page', exact: true }).click();
        await expect(page.locator('.grid-pagination-page')).toHaveText('Page 200 of 200');
        expect(await page.locator('.grid-cell').count()).toBeLessThan(1_000);
        const desktop = await page.locator('.grid-container').boundingBox();
        expect(desktop).not.toBeNull();
        expect(desktop!.x).toBeGreaterThanOrEqual(0);
        expect(desktop!.x + desktop!.width).toBeLessThanOrEqual(1280);
        await testInfo.attach(`client-wide-${theme}.png`, {
            body: await page.screenshot(),
            contentType: 'image/png',
        });
        await page.setViewportSize({ width: 375, height: 812 });
        await expect
            .poll(async () => {
                const box = await page.locator('.grid-container').boundingBox();
                return box !== null && box.x >= 0 && box.x + box.width <= 375;
            })
            .toBe(true);
        await expect(page.getByRole('button', { name: 'First page', exact: true })).toBeVisible();
        const footerDoesNotOverlap = await page.locator('.grid-footer').evaluate((footer) => {
            const rects = Array.from(
                footer.querySelectorAll(
                    '.grid-pagination-button, .grid-pagination-page, .grid-pagination-range, .grid-pagination-page-size',
                ),
                (element) => element.getBoundingClientRect(),
            );
            return rects.every((left, index) =>
                rects
                    .slice(index + 1)
                    .every(
                        (right) =>
                            left.right <= right.left + 1 ||
                            right.right <= left.left + 1 ||
                            left.bottom <= right.top + 1 ||
                            right.bottom <= left.top + 1,
                    ),
            );
        });
        expect(footerDoesNotOverlap).toBe(true);
        await testInfo.attach(`client-wide-${theme}-mobile.png`, {
            body: await page.screenshot(),
            contentType: 'image/png',
        });
        expect(errors).toEqual([]);
    });
}

test('switching stories releases the previous grid observer', async ({ page }) => {
    await page.addInitScript(() => {
        const OriginalObserver = window.ResizeObserver;
        const active = new Set<ResizeObserver>();
        let created = 0;
        class TrackingObserver extends OriginalObserver {
            observe(target: Element, options?: ResizeObserverOptions): void {
                if (target.classList.contains('grid-body-viewport') && !active.has(this)) {
                    active.add(this);
                    created++;
                }
                super.observe(target, options);
            }
            disconnect(): void {
                active.delete(this);
                super.disconnect();
            }
        }
        window.ResizeObserver = TrackingObserver;
        Reflect.set(window, 'nextGridStoryObservers', () => ({ active: active.size, created }));
    });
    await page.goto('/?path=/story/grid--basic');
    const preview = page.frameLocator('#storybook-preview-iframe');
    await expect(preview.locator('.grid-container')).toHaveCount(1);
    const frame = page.frames().find((item) => item.url().includes('iframe.html'));
    if (!frame) throw new Error('Missing Storybook preview frame');
    await expect
        .poll(() =>
            frame.evaluate(
                () =>
                    (
                        Reflect.get(window, 'nextGridStoryObservers') as () => { active: number }
                    ).call(window).active,
            ),
        )
        .toBe(1);
    await frame.evaluate(() => {
        Reflect.set(window, 'nextGridLifecycleMarker', 'same-document');
    });
    await page.locator('a[href*="/story/grid--multi-sort"]').click();
    await expect(preview.locator('.grid-header-cell[data-sort-priority="2"]')).toHaveCount(1);
    await expect
        .poll(() =>
            frame.evaluate(
                () =>
                    (
                        Reflect.get(window, 'nextGridStoryObservers') as () => { active: number }
                    ).call(window).active,
            ),
        )
        .toBe(1);
    const counts = await frame.evaluate(() =>
        (
            Reflect.get(window, 'nextGridStoryObservers') as () => {
                active: number;
                created: number;
            }
        ).call(window),
    );
    expect(counts.created).toBeGreaterThan(1);
    expect(await frame.evaluate(() => Reflect.get(window, 'nextGridLifecycleMarker'))).toBe(
        'same-document',
    );
});

for (const theme of ['light', 'dark']) {
    test(`column controls, full restore and responsive sizing work in ${theme} theme`, async ({ page }, testInfo) => {
        const errors: string[] = [];
        page.on('pageerror', (error) => errors.push(error.message));
        await openStory(page, 'grid-columns--interactive', theme);
        await expect(page.getByRole('separator', { name: 'Resize Quantity' })).toHaveCount(0);
        await page.getByRole('button', { name: 'Save state', exact: true }).click();
        await page.getByRole('checkbox', { name: 'Total', exact: true }).uncheck();
        await expect(page.locator('.grid-header-cell[data-column-id="total"]')).toHaveCount(0);
        await page.getByRole('button', { name: 'Move Product', exact: true }).press('ArrowLeft');
        await expect(page.locator('.grid-header-cell[data-column-id="name"]')).toHaveCSS('left', '0px');
        await page.getByRole('button', { name: 'Restore', exact: true }).click();
        await expect(page.getByRole('checkbox', { name: 'Total', exact: true })).toBeChecked();
        await expect(page.locator('.grid-header-cell[data-column-id="id"]')).toHaveCSS('left', '0px');
        await page.getByRole('button', { name: 'Fit', exact: true }).click();
        await expect(page.getByRole('combobox', { name: 'Product width' })).toHaveValue('fixed');
        await expect(page.getByRole('status')).toBeEmpty();
        await page.getByRole('button', { name: 'Autosize', exact: true }).click();
        await expect(page.getByRole('status')).toBeEmpty();
        await expect(page.locator('.grid-column-measurement')).toHaveCount(0);
        await testInfo.attach(`columns-${theme}.png`, { body: await page.screenshot(), contentType: 'image/png' });
        await page.setViewportSize({ width: 375, height: 812 });
        await expect.poll(() => page.locator('.grid-container').evaluate((node) => node.getBoundingClientRect().right)).toBeLessThanOrEqual(375);
        await page.getByRole('button', { name: 'Fit', exact: true }).click();
        await expect(page.getByRole('status')).toBeEmpty();
        await testInfo.attach(`columns-${theme}-mobile.png`, { body: await page.screenshot(), contentType: 'image/png' });
        expect(errors).toEqual([]);
    });
}
