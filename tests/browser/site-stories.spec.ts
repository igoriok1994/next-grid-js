import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

// Smoke test of the site Storybook's production build (`npm run build-storybook:site`). The
// production build can break where the development server does not, so every entry of the
// built index is opened here.

interface IndexEntry {
    readonly id: string;
    readonly type: 'story' | 'docs';
    readonly title: string;
    readonly name: string;
}

async function builtEntries(page: Page): Promise<IndexEntry[]> {
    const response = await page.request.get('/index.json');
    expect(response.ok()).toBe(true);
    const index = (await response.json()) as { entries: Record<string, IndexEntry> };
    return Object.values(index.entries);
}

function collectErrors(page: Page): string[] {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => {
        if (message.type() === 'error') errors.push(message.text());
    });
    return errors;
}

test('every site story renders a styled grid without errors', async ({ page }) => {
    test.setTimeout(900_000);
    const entries = (await builtEntries(page)).filter((entry) => entry.type === 'story');
    expect(entries.length).toBeGreaterThan(0);
    // Every story is opened even after a failure, so one run lists all broken stories.
    const failures: string[] = [];
    for (const entry of entries) {
        const errors = collectErrors(page);
        try {
            await page.goto(`/iframe.html?id=${entry.id}&viewMode=story`);
            const grid = page.locator('#storybook-root .grid-container').first();
            await expect(grid).toBeVisible({ timeout: 10_000 });
            // Without the stylesheet the container keeps its default block layout.
            await expect(grid).toHaveCSS('display', 'flex');
            await expect(page.locator('#storybook-root [role="row"]').first()).toBeVisible();
            await expect(page.locator('body')).not.toHaveClass(/sb-show-errordisplay/);
            if (errors.length) throw new Error(errors.join('; '));
        } catch (error) {
            const shown = await page
                .locator('#error-message')
                .textContent()
                .catch(() => null);
            const reason = shown?.trim() || (error as Error).message.split('\n')[0];
            failures.push(`${entry.id}: ${reason}`);
        } finally {
            page.removeAllListeners('pageerror');
            page.removeAllListeners('console');
        }
    }
    expect(failures).toEqual([]);
});

test('docs pages render', async ({ page }) => {
    const entries = (await builtEntries(page)).filter((entry) => entry.type === 'docs');
    expect(entries.map((entry) => entry.id)).toContain('introduction--docs');
    for (const entry of entries) {
        const errors = collectErrors(page);
        await page.goto(`/iframe.html?id=${entry.id}&viewMode=docs`);
        await expect(page.locator('#storybook-docs h1').first()).toBeVisible();
        expect(errors, entry.id).toEqual([]);
        page.removeAllListeners('pageerror');
        page.removeAllListeners('console');
    }
});

for (const theme of ['light', 'dark'] as const)
    test(`the theme toolbar switches the grid (${theme})`, async ({ page }) => {
        await page.goto(
            `/iframe.html?id=getting-started--basic-grid&viewMode=story&globals=theme:${theme}`,
        );
        await expect(page.locator('html')).toHaveAttribute('data-next-grid-theme', theme);
        await expect(page.locator('#storybook-root .grid-container')).toBeVisible();
    });

test('the Code panel shows the example source', async ({ page }) => {
    await page.goto('/?path=/story/getting-started--basic-grid');
    await page.getByRole('tab', { name: 'Code' }).click();
    await expect(page.getByText("from 'next-grid-js'").first()).toBeVisible();
});

test.describe('examples respond to their controls', () => {
    const open = async (page: Page, id: string): Promise<void> => {
        await page.goto(`/iframe.html?id=${id}&viewMode=story`);
        await expect(page.locator('#storybook-root [role="row"]').first()).toBeVisible();
    };

    test('filters with own UI', async ({ page }) => {
        await open(page, 'sorting-filtering--filters-with-own-ui');
        const count = page.getByRole('status').filter({ hasText: 'orders' });
        await expect(count).toHaveText('200 of 200 orders');
        await page.getByRole('combobox', { name: 'Status' }).selectOption('Paid');
        await expect(count).not.toHaveText('200 of 200 orders');
        await page.getByRole('combobox', { name: 'Status' }).selectOption('Any status');
        await expect(count).toHaveText('200 of 200 orders');
    });

    test('quick filter', async ({ page }) => {
        await open(page, 'sorting-filtering--quick-filter');
        await page.getByLabel('Search orders').fill('laptop germany');
        await expect(page.getByRole('status').filter({ hasText: 'orders' })).not.toHaveText(
            '200 of 200 orders',
        );
        await expect(page.getByRole('gridcell', { name: 'Monitor' })).toHaveCount(0);
    });

    test('data from an array', async ({ page }) => {
        await open(page, 'getting-started--data-from-an-array');
        await page.getByRole('button', { name: 'Add order' }).click();
        await expect(page.getByRole('gridcell', { name: 'ORD-5001' })).toBeVisible();
        await page.getByRole('button', { name: 'Remove the first order' }).click();
        await expect(page.getByRole('gridcell', { name: 'ORD-5001' })).toHaveCount(0);
    });

    test('column menu custom item', async ({ page }) => {
        await open(page, 'columns--column-menu');
        await page.getByRole('button', { name: 'Column menu for Customer' }).click();
        await page.getByRole('menuitem', { name: 'Show only this column' }).click();
        await expect(page.getByRole('columnheader')).toHaveCount(1);
    });
});
