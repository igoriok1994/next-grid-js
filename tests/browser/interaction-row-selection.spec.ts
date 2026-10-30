import { expect, test, type Locator } from '@playwright/test';

test.beforeEach(async ({ page }) => {
    await page.goto('/interaction-grid.html');
    await page.waitForFunction(() => window.nextGridInteractionFixture?.stats.frames.length > 1);
});

for (const direction of ['ltr', 'rtl'] as const) {
    test(`row API paints one logical ARIA row and all three fragments (${direction})`, async ({
        page,
    }) => {
        await page.evaluate(
            (direction) =>
                window.nextGridInteractionFixture.create({
                    direction,
                    pinned: true,
                    groups: true,
                    rowSelection: { mode: 'multiple' },
                }),
            direction,
        );
        const before = await page.evaluate(() => ({
            ids: window.nextGridInteractionFixture.stats.ids,
            values: window.nextGridInteractionFixture.stats.values,
        }));
        await page.evaluate(() =>
            window.nextGridInteractionFixture.grid.setRowSelected({ displayIndex: 2 }, true),
        );
        await expect(
            page.locator('#grid .grid-row.grid-row-selected[data-row-index="2"]'),
        ).toHaveCount(3);
        await expect(page.locator('#grid .grid-row[aria-selected="true"]')).toHaveCount(1);
        await expect(page.locator('#grid [role="presentation"][aria-selected]')).toHaveCount(0);
        await expect(page.locator('#grid input[type="checkbox"]')).toHaveCount(0);
        expect(
            await page.evaluate(() => ({
                ids: window.nextGridInteractionFixture.stats.ids,
                values: window.nextGridInteractionFixture.stats.values,
            })),
        ).toEqual(before);
        await page.evaluate(() =>
            window.nextGridInteractionFixture.grid.setRowSelected({ displayIndex: 2 }, true),
        );
        expect(await page.evaluate(() => window.nextGridInteractionFixture.stats.events)).toEqual([
            'selectionChanged',
            'stateChanged',
        ]);
        await page.evaluate(() => window.nextGridInteractionFixture.grid.clearRowSelection());
        await expect(page.locator('#grid .grid-row-selected')).toHaveCount(0);
    });
}

test('row click replaces, Ctrl click toggles, Shift click extends without duplicate fragment commands', async ({
    page,
}) => {
    await page.evaluate(() =>
        window.nextGridInteractionFixture.create({
            pinned: true,
            rowSelection: { mode: 'multiple' },
        }),
    );
    const cell = (row: number, col: string): Locator =>
        page.locator(
            `#grid .grid-row[data-row-index="${row}"] .grid-cell[data-column-id="${col}"]`,
        );
    await cell(1, 'c0').click();
    await cell(3, 'c19').click({ modifiers: ['Control'] });
    expect(
        await page.evaluate(
            () => window.nextGridInteractionFixture.grid.getSelectionState().rowIds,
        ),
    ).toEqual(['1', '3']);
    await cell(6, 'c0').click({ modifiers: ['Shift'] });
    expect(
        await page.evaluate(
            () => window.nextGridInteractionFixture.grid.getSelectionState().rowIds,
        ),
    ).toEqual(['3', '4', '5', '6']);
    await cell(2, 'c1').click();
    expect(
        await page.evaluate(
            () => window.nextGridInteractionFixture.grid.getSelectionState().rowIds,
        ),
    ).toEqual(['2']);
    await expect(page.locator('#grid [role="grid"]')).toBeFocused();
    const events = await page.evaluate(() => window.nextGridInteractionFixture.stats.events);
    expect(events.filter((type) => type === 'selectionChanged')).toHaveLength(4);
    expect(events.filter((type) => type === 'stateChanged')).toHaveLength(4);
    expect(events.filter((type) => type === 'modelUpdated')).toHaveLength(0);
    expect(events.slice(0, 3)).toEqual(['selectionChanged', 'focusChanged', 'stateChanged']);
});

test('single-row click always replaces; disabled row click does not select', async ({ page }) => {
    await page.evaluate(() =>
        window.nextGridInteractionFixture.create({ rowSelection: { mode: 'single' } }),
    );
    await page
        .locator('#grid .grid-row[data-row-index="1"] .grid-cell[data-column-id="c0"]')
        .click();
    await page
        .locator('#grid .grid-row[data-row-index="3"] .grid-cell[data-column-id="c0"]')
        .click({ modifiers: ['Control'] });
    expect(
        await page.evaluate(
            () => window.nextGridInteractionFixture.grid.getSelectionState().rowIds,
        ),
    ).toEqual(['3']);
    await page.evaluate(() =>
        window.nextGridInteractionFixture.create({
            rowSelection: { mode: 'multiple', selectOnRowClick: false },
        }),
    );
    await page
        .locator('#grid .grid-row[data-row-index="1"] .grid-cell[data-column-id="c0"]')
        .click();
    expect(
        await page.evaluate(
            () => window.nextGridInteractionFixture.grid.getSelectionState().rowIds,
        ),
    ).toEqual([]);
    expect(await page.evaluate(() => window.nextGridInteractionFixture.stats.events)).toEqual([
        'focusChanged',
    ]);
    expect(
        await page.evaluate(() => window.nextGridInteractionFixture.grid.getFocusPosition()),
    ).toMatchObject({ kind: 'cell', displayIndex: 1, colId: 'c0' });
    await expect(page.getByRole('grid')).toBeFocused();
});

test('Shift Space, Ctrl A and Escape work without checkboxes and leave focus/navigation independent', async ({
    page,
}) => {
    await page.evaluate(() =>
        window.nextGridInteractionFixture.create({ rowSelection: { mode: 'multiple' } }),
    );
    await page.evaluate(() =>
        window.nextGridInteractionFixture.grid.setFocusedCell({
            row: { displayIndex: 3 },
            colId: 'c2',
        }),
    );
    await page.keyboard.press('Shift+Space');
    await expect
        .poll(() =>
            page.evaluate(() => window.nextGridInteractionFixture.grid.getSelectionState().rowIds),
        )
        .toEqual(['3']);
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Shift+Space');
    expect(
        await page.evaluate(
            () => window.nextGridInteractionFixture.grid.getSelectionState().rowIds,
        ),
    ).toEqual(['3', '4']);
    await page.keyboard.press('Control+a');
    expect(
        await page.evaluate(
            () => window.nextGridInteractionFixture.grid.getSelectionState().rowIds.length,
        ),
    ).toBe(1000);
    await page.keyboard.press('Escape');
    expect(
        await page.evaluate(
            () => window.nextGridInteractionFixture.grid.getSelectionState().rowIds,
        ),
    ).toEqual([]);
    expect(
        await page.evaluate(() => window.nextGridInteractionFixture.grid.getFocusPosition()),
    ).toEqual({ kind: 'cell', rowId: '4', displayIndex: 4, colId: 'c2' });
    await page.keyboard.press('Tab');
    await expect(page.locator('#after')).toBeFocused();
});

test('passive recycling, unpin and column visibility do not drop row selection or leak paint', async ({
    page,
}) => {
    await page.evaluate(() =>
        window.nextGridInteractionFixture.create({
            pinned: true,
            rowSelection: { mode: 'multiple' },
        }),
    );
    await page.evaluate(() =>
        window.nextGridInteractionFixture.grid.setRowSelected({ displayIndex: 2 }, true),
    );
    await expect(page.locator('#grid .grid-row-selected')).toHaveCount(3);
    await page.evaluate(() =>
        window.nextGridInteractionFixture.grid.ensureRowVisible({ displayIndex: 800 }),
    );
    await expect(page.locator('#grid .grid-row-selected')).toHaveCount(0);
    expect(
        await page.evaluate(
            () => window.nextGridInteractionFixture.grid.getSelectionState().rowIds,
        ),
    ).toEqual(['2']);
    await page.evaluate(() => {
        const grid = window.nextGridInteractionFixture.grid;
        grid.setColumnPinned('c0', null);
        grid.setColumnVisibility('c19', false);
        grid.ensureRowVisible({ displayIndex: 2 });
    });
    await expect(page.locator('#grid .grid-row[aria-selected="true"]')).toHaveCount(1);
    await expect(page.locator('#grid .grid-row-selected:not([data-row-index="2"])')).toHaveCount(0);
    expect(
        await page.evaluate(
            () => window.nextGridInteractionFixture.grid.getSelectionState().rowIds,
        ),
    ).toEqual(['2']);
});

test('off-page click anchor starts a new page gesture and direct select-all stays unhandled', async ({
    page,
}) => {
    await page.evaluate(() =>
        window.nextGridInteractionFixture.create({
            rowSelection: { mode: 'multiple', retainHiddenSelection: true },
        }),
    );
    await page
        .locator('#grid .grid-row[data-row-index="3"] .grid-cell[data-column-id="c0"]')
        .click();
    await page.evaluate(() =>
        window.nextGridInteractionFixture.grid.setPaginationState({
            enabled: true,
            page: 2,
            pageSize: 10,
        }),
    );
    await expect(
        page.locator('#grid .grid-row[data-row-index="1"] .grid-cell[data-column-id="c0"]'),
    ).toContainText('21');
    await page
        .locator('#grid .grid-row[data-row-index="1"] .grid-cell[data-column-id="c0"]')
        .click({ modifiers: ['Shift'] });
    expect(
        await page.evaluate(
            () => window.nextGridInteractionFixture.grid.getSelectionState().rowIds,
        ),
    ).toEqual(['21']);
    await page.evaluate(() =>
        window.nextGridInteractionFixture.create({
            lazy: true,
            rows: 1_000_000,
            rowSelection: { mode: 'multiple' },
        }),
    );
    await page.evaluate(() =>
        window.nextGridInteractionFixture.grid.setFocusedCell({
            row: { displayIndex: 4 },
            colId: 'c0',
        }),
    );
    await page.keyboard.press('Shift+Space');
    await page.keyboard.press('Control+a');
    expect(
        await page.evaluate(
            () => window.nextGridInteractionFixture.grid.getSelectionState().rowIds,
        ),
    ).toEqual(['4']);
    expect(await page.evaluate(() => window.nextGridInteractionFixture.stats.ids)).toBeLessThan(
        200,
    );
});

test('row-selection disabled adds no paint, checkbox nodes or eager identity scan', async ({
    page,
}) => {
    await page.evaluate(() =>
        window.nextGridInteractionFixture.create({ rows: 100_000, pinned: true }),
    );
    expect(await page.evaluate(() => window.nextGridInteractionFixture.stats.ids)).toBe(0);
    expect(
        await page.evaluate(() =>
            Reflect.get(
                Reflect.get(window.nextGridInteractionFixture.grid, 'rowRenderer') as object,
                'selectionColumns',
            ),
        ),
    ).toBeNull();
    expect(
        await page.evaluate(() => {
            const pool = Reflect.get(window.nextGridInteractionFixture.grid, 'rowPool') as object;
            const slots = Reflect.get(pool, 'slots') as readonly { selection: unknown }[];
            return slots.every((slot) => slot.selection === null);
        }),
    ).toBe(true);
    await expect(page.locator('#grid .grid-row[aria-selected]')).toHaveCount(0);
    await expect(page.locator('#grid input[type="checkbox"]')).toHaveCount(0);
});

for (const theme of ['light', 'dark', 'forced-colors'] as const) {
    test(`selected row retains a distinct inset focus outline (${theme})`, async ({ page }) => {
        await page.evaluate(() =>
            window.nextGridInteractionFixture.create({
                pinned: true,
                rowSelection: { mode: 'multiple' },
            }),
        );
        if (theme === 'forced-colors') await page.emulateMedia({ forcedColors: 'active' });
        else
            await page
                .locator('#grid .grid-container')
                .evaluate((root, theme) => root.classList.add(`next-grid-theme-${theme}`), theme);
        const cell = page.locator(
            '#grid .grid-row[data-row-index="2"] .grid-cell[data-column-id="c0"]',
        );
        const before = await cell.boundingBox();
        await cell.click();
        await expect(cell).toHaveClass(/grid-focus-active/);
        await expect(cell.locator('..')).toHaveClass(/grid-row-selected/);
        const colors = await cell.evaluate((cell) => {
            const style = getComputedStyle(cell);
            const probe = cell.ownerDocument.createElement('span');
            probe.style.color = 'var(--next-grid-focus-color)';
            cell.append(probe);
            const focus = getComputedStyle(probe).color;
            probe.remove();
            return {
                outline: style.outlineColor,
                text: style.color,
                focus,
                width: style.outlineWidth,
                offset: style.outlineOffset,
            };
        });
        expect(colors.outline).toBe(theme === 'forced-colors' ? colors.text : colors.focus);
        expect(colors.width).toBe('2px');
        expect(colors.offset).toBe('-2px');
        expect(await cell.boundingBox()).toEqual(before);
        await test.info().attach(`selected-focus-${theme}`, {
            body: await page.screenshot(),
            contentType: 'image/png',
        });
    });
}
