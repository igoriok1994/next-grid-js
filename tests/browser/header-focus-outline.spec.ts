import { expect, test, type Locator, type Page } from '@playwright/test';

test.beforeEach(async ({ page }) => {
    await page.goto('/pinned-grid.html');
    await page.evaluate(() => window.nextGridPinnedFixture.create({}));
});

const header = (page: Page, colId: string): Locator =>
    page.locator(`.grid-header-cell[data-column-id="${colId}"]`);

const outline = (locator: Locator): Promise<string> =>
    locator.evaluate((node) => {
        const style = getComputedStyle(node);
        return `${style.outlineStyle} ${style.outlineWidth}`;
    });

const focus = (page: Page): Promise<unknown> =>
    page.evaluate(() => window.nextGridPinnedFixture.grid.getFocusPosition());

/**
 * Reaches a header with the pointer: a column menu item clicked with the mouse returns focus to
 * the header's trigger, and a press on a header label then gives the root DOM focus, which
 * paints the logically focused header.
 */
async function pointerToHeader(page: Page, colId: string): Promise<void> {
    await header(page, colId).locator('.grid-column-menu-trigger').click();
    await page.locator('.grid-column-menu [data-menu-key="sort-asc"]').click();
    await header(page, 'c4').locator('.grid-header-label').click();
    await expect.poll(() => focus(page)).toEqual({ kind: 'header', colId });
    await expect(page.locator('.grid-interaction-root')).toBeFocused();
    await expect(header(page, colId)).toHaveClass(/grid-focus-active/);
}

/** Reaches a header from the keyboard: focus the root, then ArrowUp from the first row. */
async function keyboardToHeader(page: Page): Promise<void> {
    await page.evaluate(() => {
        window.nextGridPinnedFixture.grid.setFocusedCell(
            { row: { displayIndex: 0 }, colId: 'c1' },
            { focusDom: true },
        );
    });
    await page.keyboard.press('ArrowUp');
    await expect.poll(() => focus(page)).toEqual({ kind: 'header', colId: 'c1' });
}

for (const theme of ['light', 'dark'] as const) {
    test(`a header focused with the pointer has no outline; keys restore it (${theme})`, async ({
        page,
    }) => {
        if (theme === 'dark')
            await page.evaluate(() =>
                document.querySelector('.grid-container')!.classList.add('next-grid-theme-dark'),
            );
        await pointerToHeader(page, 'c1');
        expect(await outline(header(page, 'c1'))).toMatch(/^none /);
        // The next key is keyboard use: the focused header shows its outline again.
        await page.keyboard.press('ArrowRight');
        await expect.poll(() => focus(page)).toEqual({ kind: 'header', colId: 'c2' });
        await expect(header(page, 'c2')).toHaveClass(/grid-focus-active/);
        expect(await outline(header(page, 'c2'))).toBe('solid 2px');
    });
}

test('a header reached from the keyboard keeps its outline', async ({ page }) => {
    await keyboardToHeader(page);
    expect(await outline(header(page, 'c1'))).toBe('solid 2px');
    // A lone modifier does not change the modality.
    await page.keyboard.press('Shift');
    expect(await outline(header(page, 'c1'))).toBe('solid 2px');
});

test('a pointer press after keyboard use hides the header outline again', async ({ page }) => {
    await keyboardToHeader(page);
    expect(await outline(header(page, 'c1'))).toBe('solid 2px');
    await pointerToHeader(page, 'c2');
    expect(await outline(header(page, 'c2'))).toMatch(/^none /);
});

test('body cells keep their focus outline after a pointer press', async ({ page }) => {
    const cell = page.locator('.grid-row[data-row-index="1"] .grid-cell[data-column-id="c1"]');
    await cell.click();
    await expect(cell).toHaveClass(/grid-focus-active/);
    expect(await outline(cell)).toBe('solid 2px');
});

test('forced colors: the pointer header has no outline and the keyboard one uses Highlight', async ({
    page,
}) => {
    await page.emulateMedia({ forcedColors: 'active' });
    await pointerToHeader(page, 'c1');
    expect(await outline(header(page, 'c1'))).toMatch(/^none /);
    await page.keyboard.press('ArrowRight');
    await expect(header(page, 'c2')).toHaveClass(/grid-focus-active/);
    expect(await outline(header(page, 'c2'))).toBe('solid 2px');
});
