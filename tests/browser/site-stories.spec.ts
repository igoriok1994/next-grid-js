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

    test('row selection', async ({ page }) => {
        await open(page, 'selection-editing--row-selection');
        await page.getByRole('button', { name: 'Select ORD-1005' }).click();
        await expect(page.getByText('1 selected: ORD-1005')).toBeVisible();
        await page.getByRole('button', { name: 'Clear' }).click();
        await expect(page.getByText('No orders selected')).toBeVisible();
    });

    test('cell renderer button updates its row', async ({ page }) => {
        await open(page, 'selection-editing--cell-renderers');
        // Rows are recycled DOM elements, so find the row by its content, not its position.
        const firstRow = page
            .getByRole('row')
            .filter({ has: page.getByRole('gridcell', { name: 'ORD-1001', exact: true }) });
        await firstRow.getByRole('button', { name: 'Cancel' }).click();
        await expect(firstRow.getByText('Cancelled')).toBeVisible();
        await expect(firstRow.getByRole('button', { name: 'Cancel' })).toBeDisabled();
    });

    test('editing commits valid values and keeps invalid ones in the editor', async ({ page }) => {
        await open(page, 'selection-editing--editing-and-validation');
        const cell = page.getByRole('gridcell', { name: 'Vandelay Imports' }).first();
        await cell.dblclick();
        await page.keyboard.press('ControlOrMeta+a');
        await page.keyboard.type('A');
        await page.keyboard.press('Enter');
        await expect(page.getByText('Enter at least 2 characters')).toBeVisible();
        await page.keyboard.type('cme Two');
        await page.keyboard.press('Enter');
        await expect(page.getByRole('gridcell', { name: 'Acme Two' })).toBeVisible();
    });

    test('undo after an edit', async ({ page }) => {
        await open(page, 'selection-editing--clipboard-fill-and-undo');
        const undo = page.getByRole('button', { name: 'Undo' });
        await expect(undo).toBeDisabled();
        await page.getByRole('gridcell', { name: 'Vandelay Imports' }).first().dblclick();
        await page.keyboard.press('ControlOrMeta+a');
        await page.keyboard.type('Changed');
        await page.keyboard.press('Enter');
        await expect(undo).toBeEnabled();
        await undo.click();
        await expect(
            page.getByRole('gridcell', { name: 'Vandelay Imports' }).first(),
        ).toBeVisible();
        await expect(page.getByText('0 to undo, 1 to redo')).toBeVisible();
    });

    test('grouping and pivot commands', async ({ page }) => {
        await open(page, 'grouping-pivot--row-grouping-with-aggregation');
        await expect(page.getByRole('gridcell', { name: 'Canada' })).toBeVisible();
        await page.getByRole('button', { name: 'Collapse all' }).click();
        await expect(page.getByRole('gridcell', { name: 'Canada' })).toHaveCount(0);
        await open(page, 'grouping-pivot--client-pivot');
        await expect(page.getByRole('columnheader', { name: /Q1 · revenue/ })).toBeVisible();
        await page.getByRole('button', { name: 'Source rows' }).click();
        await expect(page.getByRole('columnheader', { name: /Quarter/ })).toBeVisible();
    });

    test('infinite rows recover after a failed block', async ({ page }) => {
        await open(page, 'remote-data--infinite-rows');
        await expect(page.getByText(/rows loaded/)).toBeVisible();
        await page.getByRole('button', { name: 'Fail the next request' }).click();
        await page.getByRole('columnheader', { name: /Customer/ }).click();
        await expect(page.getByText('A block failed to load')).toBeVisible();
        await page.getByRole('button', { name: 'Retry failed rows' }).click();
        await expect(page.getByText(/rows loaded/)).toBeVisible();
    });

    test('server-side groups expand', async ({ page }) => {
        await open(page, 'remote-data--server-side-rows');
        await page.getByRole('gridcell', { name: 'France' }).getByRole('button').click();
        await expect(page.getByRole('gridcell', { name: 'Shipped' }).first()).toBeVisible();
    });

    test('live viewport pushes new values', async ({ page }) => {
        await open(page, 'remote-data--live-viewport');
        const grid = page.locator(
            '#storybook-root [role="grid"], #storybook-root [role="treegrid"]',
        );
        const before = await grid.innerText();
        await expect.poll(async () => grid.innerText(), { timeout: 10_000 }).not.toBe(before);
    });

    test('master/detail shows a child grid', async ({ page }) => {
        await open(page, 'layout--master-detail');
        await expect(page.getByRole('grid', { name: 'Orders of Vandelay Imports' })).toBeVisible();
    });

    test('pinned totals move between the body and the pinned region', async ({ page }) => {
        await open(page, 'layout--pinned-rows-and-totals');
        await expect(page.getByRole('gridcell', { name: 'Grand total' })).toHaveCount(1);
        await page.getByRole('button', { name: 'Totals in the body' }).click();
        await expect(page.getByRole('gridcell', { name: 'Grand total' })).toHaveCount(1);
        await page.getByRole('button', { name: 'Remove the target row' }).click();
        await expect(page.getByText('Quarter target')).toHaveCount(0);
    });

    test('localization and export', async ({ page }) => {
        await open(page, 'customization--localization');
        await expect(page.getByText('Страница 1 из 8')).toBeVisible();
        await open(page, 'export--csv-excel-and-json');
        await page.getByRole('checkbox', { name: 'Select row ORD-1001' }).click();
        await expect(page.getByRole('checkbox', { name: 'Select row ORD-1001' })).toBeChecked();
        await page.getByRole('button', { name: 'Selected rows as JSON' }).click();
        await expect(page.locator('#storybook-root pre')).toContainText('ORD-1001');
        const download = page.waitForEvent('download');
        await page.getByRole('button', { name: 'Download CSV' }).click();
        expect((await download).suggestedFilename()).toBe('orders.csv');
    });

    test('a missing module names itself', async ({ page }) => {
        await open(page, 'modules--core-with-modules');
        await page.getByRole('button', { name: 'Try a pivot without PivotModule' }).click();
        await expect(page.getByRole('status').filter({ hasText: 'PivotModule' })).toBeVisible();
    });

    test('React props update the grid', async ({ page }) => {
        await open(page, 'frameworks--react');
        await expect(page.getByRole('gridcell', { name: 'New' }).first()).toBeVisible();
        await page.getByLabel('Shipped only').check();
        await expect(page.getByRole('gridcell', { name: 'New' })).toHaveCount(0);
    });

    test('showcase toolbar filters, edits and undoes', async ({ page }) => {
        await open(page, 'showcase--orders');
        const count = page.getByRole('status').filter({ hasText: / orders$/ });
        await expect(count).toHaveText('80 orders');
        await page.getByRole('combobox', { name: 'Payment filter' }).selectOption('Paid');
        await expect(count).not.toHaveText('80 orders');
        await page.getByRole('button', { name: 'Reset' }).click();
        await expect(count).toHaveText('80 orders');

        await open(page, 'showcase--support-queue');
        const undo = page.getByRole('button', { name: 'Undo' });
        await expect(undo).toBeDisabled();
        const close = page.getByRole('button', { name: 'Close TKT-001' });
        await close.click();
        await expect(close).toBeDisabled();
        await expect(undo).toBeEnabled();
        await undo.click();
        await expect(close).toBeEnabled();
    });

    test('showcase switch, grouping and layout controls', async ({ page }) => {
        await open(page, 'showcase--release-control');
        const flag = page.getByRole('switch', { name: 'Feature flag REL-001' });
        await expect(flag).not.toBeChecked();
        await flag.click();
        await expect(flag).toBeChecked();
        await expect(page.getByRole('button', { name: 'Undo' })).toBeEnabled();

        await open(page, 'showcase--portfolio-by-department');
        await expect(page.getByRole('gridcell', { name: 'Engineering total' })).toBeVisible();
        await page.getByRole('button', { name: 'Expand all' }).click();
        await expect(page.getByText('PRJ-001', { exact: true })).toBeVisible();
        await page.getByRole('button', { name: 'Collapse all' }).click();
        await expect(page.getByText('PRJ-001', { exact: true })).toHaveCount(0);

        await open(page, 'showcase--shipment-operations');
        await expect(page.getByText('Shipments 1–3 share the morning window')).toBeVisible();
        await page.getByRole('button', { name: 'Toggle shipment 1 detail' }).click();
        await expect(page.getByText(/Shipment 1 checklist/)).toBeVisible();
        await expect(page.getByText(/The shared window is suspended/)).toBeVisible();
    });

    test('column menu custom item', async ({ page }) => {
        await open(page, 'columns--column-menu');
        await page.getByRole('button', { name: 'Column menu for Customer' }).click();
        await page.getByRole('menuitem', { name: 'Show only this column' }).click();
        await expect(page.getByRole('columnheader')).toHaveCount(1);
    });
});

test.describe('the site themes', () => {
    const focusColor = (
        page: Page,
        selector = '#storybook-root .grid-container',
    ): Promise<string> =>
        page
            .locator(selector)
            .first()
            .evaluate((element) =>
                getComputedStyle(element).getPropertyValue('--next-grid-focus-color').trim(),
            );

    const openLook = async (page: Page, look: string, scheme = 'light'): Promise<string> => {
        await page.goto(
            `/iframe.html?id=getting-started--basic-grid&viewMode=story&globals=theme:${scheme};look:${look}`,
        );
        await expect(page.locator('html')).toHaveClass(new RegExp(`next-grid-look-${look}`));
        await expect(page.locator('#storybook-root [role="row"]').first()).toBeVisible();
        return focusColor(page);
    };

    test('the look control applies a theme to the showcase grids', async ({ page }) => {
        const base = await openLook(page, 'default');
        const jade = await openLook(page, 'jade');
        const fjord = await openLook(page, 'fjord');
        expect(base).not.toBe('');
        expect(jade).not.toBe(base);
        expect(fjord).not.toBe(jade);
        // Back to the default look restores the base value.
        expect(await openLook(page, 'default')).toBe(base);
        // Every grid is themed by the class on <html>, in dark as well.
        expect(await openLook(page, 'jade', 'dark')).not.toBe(
            await openLook(page, 'default', 'dark'),
        );
    });

    test('the custom theme follows its accent input', async ({ page }) => {
        await page.goto('/iframe.html?id=theming--custom-theme&viewMode=story&globals=theme:light');
        await expect(page.locator('#storybook-root [role="row"]').first()).toBeVisible();
        const before = await focusColor(page);
        const accent = page.getByLabel('Accent');
        await accent.fill('#1f6feb');
        await expect.poll(() => focusColor(page)).not.toBe(before);
        const blue = await focusColor(page);
        await accent.fill('#c2185b');
        await expect.poll(() => focusColor(page)).not.toBe(blue);
    });
});
