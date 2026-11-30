import { expect, test, type Locator, type Page } from '@playwright/test';

type FixtureOptions = Parameters<Window['nextGridInteractionFixture']['create']>[0];

async function create(page: Page, options: FixtureOptions): Promise<void> {
    await page.evaluate((value) => {
        const record = window as unknown as {
            rootFocusEvents: number;
            lastContextMenuPrevented: boolean | null;
            gridErrors: string[];
        };
        window.nextGridInteractionFixture.create(value);
        record.rootFocusEvents = 0;
        record.lastContextMenuPrevented = null;
        record.gridErrors = [];
        document
            .querySelector('#grid [role="grid"]')!
            .addEventListener('focus', () => record.rootFocusEvents++);
        window.nextGridInteractionFixture.grid.addEventListener('error', (event) =>
            record.gridErrors.push(`${event.operation}:${event.message}`),
        );
    }, options);
}

const record = <K extends 'rootFocusEvents' | 'lastContextMenuPrevented' | 'gridErrors'>(
    page: Page,
    key: K,
): Promise<unknown> =>
    page.evaluate((name) => (window as unknown as Record<string, unknown>)[name], key);

const cell = (page: Page, row: number, colId: string): Locator =>
    page.locator(`.grid-row[data-row-index="${row}"] .grid-cell[data-column-id="${colId}"]`);

const log = (page: Page): Promise<readonly string[]> =>
    page.evaluate(() => window.nextGridInteractionFixture.bodyMenuLog);

const focus = (page: Page): Promise<unknown> =>
    page.evaluate(() => window.nextGridInteractionFixture.grid.getFocusPosition());

test.beforeEach(async ({ page }) => {
    await page.goto('/interaction-grid.html');
    await page.waitForFunction(() => window.nextGridInteractionFixture?.stats.frames.length > 1);
    await page.evaluate(() => {
        document.addEventListener('contextmenu', (event) => {
            (window as unknown as { lastContextMenuPrevented: boolean }).lastContextMenuPrevented =
                event.defaultPrevented;
        });
    });
});

test('without menu items a body right-click keeps the native menu', async ({ page }) => {
    await create(page, { rows: 50 });
    await cell(page, 2, 'c1').click({ button: 'right' });
    expect(await record(page, 'lastContextMenuPrevented')).toBe(false);
    await expect(page.getByRole('menu')).toHaveCount(0);
    await create(page, { rows: 50, bodyMenu: 'empty' });
    await cell(page, 2, 'c1').click({ button: 'right' });
    expect(await record(page, 'lastContextMenuPrevented')).toBe(false);
    await expect(page.getByRole('menu')).toHaveCount(0);
    expect(await log(page)).toHaveLength(1);
    await create(page, { rows: 50, bodyMenu: false });
    await cell(page, 2, 'c1').click({ button: 'right' });
    expect(await record(page, 'lastContextMenuPrevented')).toBe(false);
});

test('a right-click opens the menu at the pointer and keeps logical focus and selection', async ({
    page,
}) => {
    await create(page, { rows: 200, bodyMenu: 'record', cellSelection: { mode: 'range' } });
    const root = page.getByRole('grid');
    await cell(page, 1, 'c1').click();
    await expect(root).toBeFocused();
    const before = await focus(page);
    const focusEvents = (await record(page, 'rootFocusEvents')) as number;
    const target = cell(page, 5, 'c3');
    const box = (await target.boundingBox())!;
    const point = { x: box.x + 10, y: box.y + box.height / 2 };
    await page.mouse.click(point.x, point.y, { button: 'right' });
    const menu = page.getByRole('menu');
    await expect(menu).toBeVisible();
    expect(await record(page, 'lastContextMenuPrevented')).toBe(true);
    const menuBox = (await menu.boundingBox())!;
    expect(Math.abs(menuBox.x - point.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(menuBox.y - point.y)).toBeLessThanOrEqual(1);
    // The press never refocused the root, and the logical focus did not move.
    expect(await record(page, 'rootFocusEvents')).toBe(focusEvents);
    expect(await focus(page)).toEqual(before);
    await expect(target).toHaveClass(/grid-menu-target/);
    expect(await log(page)).toEqual([
        `provider:${JSON.stringify({ kind: 'cell', displayIndex: 5, rowId: '5', colId: 'c3' })}:false`,
    ]);

    // Arrow keys skip the separator and the disabled item.
    await expect(page.getByRole('menuitem', { name: 'Record target' })).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(page.getByRole('menuitem', { name: 'Second action' })).toBeFocused();
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('Enter');
    await expect(menu).toHaveCount(0);
    await expect(target).not.toHaveClass(/grid-menu-target/);
    expect((await log(page)).at(-1)).toBe(
        `action:${JSON.stringify({ kind: 'cell', displayIndex: 5, rowId: '5', colId: 'c3' })}`,
    );
    // Focus returns to the root without a new entry: logical focus and scroll stay.
    await expect(root).toBeFocused();
    expect(await focus(page)).toEqual(before);
    expect(await record(page, 'gridErrors')).toEqual([]);
});

test('a right-click inside the selection reports it and adds no target outline', async ({
    page,
}) => {
    await create(page, { rows: 50, bodyMenu: 'record', cellSelection: { mode: 'range' } });
    await page.evaluate(() =>
        window.nextGridInteractionFixture.grid.setCellRange(
            { row: { displayIndex: 1 }, colId: 'c1' },
            { row: { displayIndex: 3 }, colId: 'c2' },
        ),
    );
    const inside = cell(page, 2, 'c2');
    await expect(inside).toHaveClass(/grid-cell-selected/);
    await inside.click({ button: 'right' });
    await expect(page.getByRole('menu')).toBeVisible();
    await expect(inside).not.toHaveClass(/grid-menu-target/);
    expect((await log(page)).at(-1)).toMatch(/:true$/);
    await page.keyboard.press('Escape');
    // The selection is unchanged by the menu.
    await expect(cell(page, 1, 'c1')).toHaveClass(/grid-cell-selected/);
    await expect(cell(page, 3, 'c2')).toHaveClass(/grid-cell-selected/);
});

test('a second right-click reopens the menu at the new target and keeps the focus return', async ({
    page,
}) => {
    await create(page, { rows: 50, bodyMenu: 'record' });
    const root = page.getByRole('grid');
    await cell(page, 0, 'c0').click();
    await cell(page, 2, 'c3').click({ button: 'right' });
    await expect(page.getByRole('menu')).toBeVisible();
    // The open menu extends toward the inline end, so the second target is to its start side.
    await cell(page, 4, 'c1').click({ button: 'right' });
    await expect(page.getByRole('menu')).toBeVisible();
    await expect(cell(page, 2, 'c3')).not.toHaveClass(/grid-menu-target/);
    await expect(cell(page, 4, 'c1')).toHaveClass(/grid-menu-target/);
    expect((await log(page)).at(-1)).toContain('"displayIndex":4');
    await page.keyboard.press('Escape');
    await expect(root).toBeFocused();
    expect(await focus(page)).toMatchObject({ kind: 'cell', displayIndex: 0, colId: 'c0' });
});

for (const key of ['Shift+F10', 'ContextMenu']) {
    test(`${key} opens the menu at the logical focus, revealing it first`, async ({ page }) => {
        await create(page, { rows: 500, bodyMenu: 'record' });
        const root = page.getByRole('grid');
        await cell(page, 3, 'c2').click();
        await page.keyboard.press(key);
        const menu = page.getByRole('menu');
        await expect(menu).toBeVisible();
        const box = (await cell(page, 3, 'c2').boundingBox())!;
        const menuBox = (await menu.boundingBox())!;
        expect(menuBox.y).toBeGreaterThanOrEqual(box.y + box.height - 1);
        expect((await log(page)).at(-1)).toContain('"displayIndex":3');
        expect(await record(page, 'lastContextMenuPrevented')).not.toBe(false);
        await page.keyboard.press('Escape');
        await expect(menu).toHaveCount(0);
        await expect(root).toBeFocused();

        // Scroll the focused cell out of view; the key reveals it and then opens the menu.
        const viewport = root.locator('.grid-body-viewport');
        await viewport.evaluate((node) => {
            node.scrollTop = 6000;
        });
        await expect(cell(page, 3, 'c2')).toHaveCount(0);
        await page.keyboard.press(key);
        await expect(menu).toBeVisible();
        await expect(cell(page, 3, 'c2')).toBeVisible();
        await page.keyboard.press('Escape');
    });
}

test('scrolling closes the menu without revealing the old target or moving focus', async ({
    page,
}) => {
    await create(page, { rows: 500, bodyMenu: 'record' });
    const root = page.getByRole('grid');
    await cell(page, 1, 'c1').click();
    const before = await focus(page);
    await cell(page, 4, 'c2').click({ button: 'right' });
    const menu = page.getByRole('menu');
    await expect(menu).toBeVisible();
    const viewport = root.locator('.grid-body-viewport');
    await viewport.evaluate((node) => {
        node.scrollTop = 5000;
    });
    await expect(menu).toHaveCount(0);
    await expect(root.locator('.grid-menu-target')).toHaveCount(0);
    await viewport.evaluate(
        () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    );
    expect(await viewport.evaluate((node) => node.scrollTop)).toBe(5000);
    expect(await focus(page)).toEqual(before);
    await expect(root).toBeFocused();
});

test('Tab and an outside click close the menu without restoring the old target', async ({
    page,
}) => {
    await create(page, { rows: 50, bodyMenu: 'record' });
    const root = page.getByRole('grid');
    await cell(page, 1, 'c1').click();
    await cell(page, 3, 'c2').click({ button: 'right' });
    await expect(page.getByRole('menu')).toBeVisible();
    await page.keyboard.press('Tab');
    await expect(page.getByRole('menu')).toHaveCount(0);
    await expect(root).not.toBeFocused();
    await cell(page, 3, 'c2').click({ button: 'right' });
    await expect(page.getByRole('menu')).toBeVisible();
    await page.mouse.click(5, 5);
    await expect(page.getByRole('menu')).toHaveCount(0);
    await expect(root.locator('.grid-menu-target')).toHaveCount(0);
});

test('provider and action failures are reported and leave the grid usable', async ({ page }) => {
    await create(page, { rows: 50, bodyMenu: 'throwProvider' });
    await cell(page, 1, 'c1').click({ button: 'right' });
    await expect(page.getByRole('menu')).toHaveCount(0);
    expect(await record(page, 'gridErrors')).toEqual(['bodyMenuProvider:body provider failed']);
    // Invalid output fails like a throwing provider and leaves the native menu.
    await create(page, { rows: 50, bodyMenu: 'invalid' });
    await cell(page, 1, 'c1').click({ button: 'right' });
    await expect(page.getByRole('menu')).toHaveCount(0);
    expect(await record(page, 'lastContextMenuPrevented')).toBe(false);
    expect(await record(page, 'gridErrors')).toEqual([
        expect.stringMatching(/^bodyMenuProvider:.*known id/),
    ]);
    await create(page, { rows: 50, bodyMenu: 'throwAction' });
    await cell(page, 1, 'c1').click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Record target' }).click();
    await expect(page.getByRole('menu')).toHaveCount(0);
    expect(await record(page, 'gridErrors')).toEqual(['bodyMenuAction:body action failed']);
});

for (const direction of ['ltr', 'rtl'] as const) {
    test(`pinned cells resolve their own column and the menu opens toward the inline end (${direction})`, async ({
        page,
    }) => {
        await create(page, { rows: 50, bodyMenu: 'record', pinned: true, direction });
        const target = cell(page, 2, 'c0');
        const box = (await target.boundingBox())!;
        const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
        await page.mouse.click(point.x, point.y, { button: 'right' });
        const menu = page.getByRole('menu');
        await expect(menu).toBeVisible();
        expect((await log(page)).at(-1)).toContain('"colId":"c0"');
        const menuBox = (await menu.boundingBox())!;
        const edge = direction === 'rtl' ? menuBox.x + menuBox.width : menuBox.x;
        // Clamped placement can move the menu inside the grid; it never covers the pointer.
        if (direction === 'ltr') expect(edge).toBeGreaterThanOrEqual(point.x - 1);
        else expect(edge).toBeLessThanOrEqual(point.x + 1);
        await page.keyboard.press('Escape');
    });
}
