import { expect, test, type Page } from '@playwright/test';
import type { FocusPosition } from '../../src/types';

test.beforeEach(async ({ page }) => {
    await page.goto('/pinned-grid.html');
});

async function open(page: Page, index = 0): Promise<void> {
    await page
        .getByRole('button', { name: `Column menu for Column ${index}`, exact: true })
        .click();
    await expect(page.getByRole('menu')).toBeVisible();
}

test('destroy requested inside synchronous autosize is rejected without losing grid or temporary cleanup', async ({
    page,
}) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    await page.evaluate(() => window.nextGridPinnedFixture.destroyDuringFormatting());
    const state = await page.evaluate(() => window.nextGridPinnedFixture.grid.getState());
    await open(page);
    await page.getByRole('menuitem', { name: 'Autosize column', exact: true }).click();
    expect(
        await page.evaluate(() =>
            window.nextGridPinnedFixture.errors.map((error) => ({
                operation: error.operation,
                message: error.message,
            })),
        ),
    ).toEqual([
        {
            operation: 'formatter',
            message: expect.stringContaining('Cannot mutate grid during value processing'),
        },
    ]);
    expect(await page.evaluate(() => window.nextGridPinnedFixture.grid.getState())).toEqual(state);
    await expect(page.locator('.grid-column-measurement')).toHaveCount(0);
    await expect(page.locator('.grid-container')).toHaveCount(1);
    await page.evaluate(() => window.nextGridPinnedFixture.grid.destroy());
    await expect(page.locator('.grid-container')).toHaveCount(0);
    expect(pageErrors).toEqual([]);
});

test('sizing menu uses bounded measurement and center-only fit while preserving pins', async ({
    page,
}) => {
    await page.evaluate(() => {
        window.nextGridPinnedFixture.create({ pinned: true, longHeader: true });
        window.nextGridPinnedFixture.grid.applyColumnStatePatch({
            version: 1,
            columns: Array.from({ length: 96 }, (_, index) => ({
                colId: `c${index + 3}`,
                isVisible: false,
            })),
        });
    });
    await page
        .getByRole('button', { name: `Column menu for ${'W'.repeat(200)}`, exact: true })
        .click();
    await page.getByRole('menuitem', { name: 'Fit columns to grid', exact: true }).click();
    expect(
        await page.evaluate(() =>
            window.nextGridPinnedFixture.grid
                .getColumnState()
                .columns.filter((item) => item.pinned)
                .map((item) => item.width),
        ),
    ).toEqual([100, 100]);
    await page
        .getByRole('button', { name: `Column menu for ${'W'.repeat(200)}`, exact: true })
        .click();
    const state = await page.evaluate(() => window.nextGridPinnedFixture.grid.getColumnState());
    // A very long pinned header would exceed the pin budget: rejection is atomic and contextual.
    await page.getByRole('menuitem', { name: 'Autosize column', exact: true }).click();
    await expect
        .poll(() => page.evaluate(() => window.nextGridPinnedFixture.errors.length))
        .toBe(1);
    expect(await page.evaluate(() => window.nextGridPinnedFixture.grid.getColumnState())).toEqual(
        state,
    );
    expect(await page.evaluate(() => window.nextGridPinnedFixture.errors[0].operation)).toBe(
        'columnMenuCommand',
    );
    await expect(page.locator('.grid-column-measurement')).toHaveCount(0);
    await open(page, 1);
    await page.getByRole('menuitem', { name: 'Autosize column', exact: true }).click();
    await expect(page.locator('.grid-column-measurement')).toHaveCount(0);
    expect(
        await page.evaluate(
            () => window.nextGridPinnedFixture.grid.getColumnState().columns[1].width,
        ),
    ).toBeGreaterThan(40);
});

test('opening shortcuts and repeated opens reuse bounded popup nodes without normal-header sort', async ({
    page,
}) => {
    const trigger = page.getByRole('button', { name: 'Column menu for Column 0', exact: true });
    await trigger.press('Alt+ArrowDown');
    await expect(page.getByRole('menu')).toBeVisible();
    const items = await page.locator('.grid-column-menu button').elementHandles();
    await page.keyboard.press('Escape');
    await trigger.press('Shift+F10');
    await expect(page.getByRole('menu')).toBeVisible();
    await page.keyboard.press('Escape');
    for (let index = 0; index < 5; index++) {
        await open(page);
        await page.keyboard.press('Escape');
    }
    expect(await page.locator('.grid-column-menu button').count()).toBe(11);
    for (const item of items) expect(await item.evaluate((node) => node.isConnected)).toBe(true);
    expect(await page.evaluate(() => window.nextGridPinnedFixture.grid.getSortModel())).toEqual([]);
    await page.locator('.grid-header-cell[data-column-id="c0"] .grid-header-label').click();
    expect(await page.evaluate(() => window.nextGridPinnedFixture.grid.getSortModel())).toEqual([
        { colId: 'c0', direction: 'asc' },
    ]);
});

for (const throwsListener of [false, true]) {
    test(`formatter measurement failure is delivered once and releases popup/probe (listener throws=${throwsListener})`, async ({
        page,
    }) => {
        const pageErrors: string[] = [];
        page.on('pageerror', (error) => pageErrors.push(error.message));
        await page.evaluate((throwsListener) => {
            window.nextGridPinnedFixture.failFormatting();
            if (throwsListener)
                window.nextGridPinnedFixture.grid.addEventListener('error', () => {
                    throw new Error('listener failed');
                });
        }, throwsListener);
        const state = await page.evaluate(() => window.nextGridPinnedFixture.grid.getState());
        await open(page);
        await page.getByRole('menuitem', { name: 'Autosize column', exact: true }).click();
        await expect(page.locator('.grid-column-menu')).toBeHidden();
        await expect(page.locator('.grid-column-measurement')).toHaveCount(0);
        expect(
            await page.evaluate(() =>
                window.nextGridPinnedFixture.errors.map((error) => ({
                    operation: error.operation,
                    source: error.source,
                })),
            ),
        ).toEqual([{ operation: 'formatter', source: 'ui' }]);
        expect(await page.evaluate(() => window.nextGridPinnedFixture.grid.getState())).toEqual(
            state,
        );
        if (throwsListener) {
            await expect.poll(() => pageErrors.length).toBe(1);
            expect(pageErrors[0]).toContain(
                'Grid value processing and error listener delivery failed',
            );
        } else expect(pageErrors).toEqual([]);
    });
}

test('built-ins preserve multi-sort priorities and route visibility/pinning/reset through UI transactions', async ({
    page,
}) => {
    await page.evaluate(() => {
        window.nextGridPinnedFixture.create({ pinned: true });
        window.nextGridPinnedFixture.grid.setSortModel([
            { colId: 'c1', direction: 'desc' },
            { colId: 'c0', direction: 'asc' },
        ]);
    });
    await open(page);
    await page.getByRole('menuitem', { name: 'Sort descending', exact: true }).click();
    expect(await page.evaluate(() => window.nextGridPinnedFixture.grid.getSortModel())).toEqual([
        { colId: 'c1', direction: 'desc' },
        { colId: 'c0', direction: 'desc' },
    ]);
    await open(page);
    await page.getByRole('menuitem', { name: 'Clear sort', exact: true }).click();
    expect(await page.evaluate(() => window.nextGridPinnedFixture.grid.getSortModel())).toEqual([
        { colId: 'c1', direction: 'desc' },
    ]);
    await page.evaluate(() => window.nextGridPinnedFixture.clear());
    await open(page);
    await page.getByRole('menuitem', { name: 'Hide column', exact: true }).click();
    await expect(
        page.getByRole('button', { name: 'Column menu for Column 0', exact: true }),
    ).toHaveCount(0);
    expect(
        await page.evaluate(() => ({
            calls: window.nextGridPinnedFixture.calls,
            trace: window.nextGridPinnedFixture.trace,
            sources: window.nextGridPinnedFixture.sources,
        })),
    ).toMatchObject({ trace: ['column', 'state'], sources: ['ui'] });
    await open(page, 1);
    await page.getByRole('menuitem', { name: 'Show all columns', exact: true }).click();
    await open(page);
    await page.getByRole('menuitem', { name: 'Unpin', exact: true }).click();
    await open(page);
    await page.getByRole('menuitem', { name: 'Pin end', exact: true }).click();
    expect(
        await page.evaluate(
            () => window.nextGridPinnedFixture.grid.getColumnState().columns[0].pinned,
        ),
    ).toBe('end');
    await open(page);
    await page.getByRole('menuitem', { name: 'Reset columns', exact: true }).click();
    expect(
        await page.evaluate(
            () => window.nextGridPinnedFixture.grid.getColumnState().columns[0].pinned,
        ),
    ).toBe('start');
});

test('direct/locked capabilities are disabled, keyboard skips them, and disabled menu adds no nodes', async ({
    page,
}) => {
    await page.evaluate(() => window.nextGridPinnedFixture.create({ lazy: true, locked: true }));
    await open(page);
    for (const name of [
        'Sort ascending',
        'Sort descending',
        'Clear sort',
        'Pin start',
        'Pin end',
        'Unpin',
        'Autosize column',
        'Fit columns to grid',
    ])
        await expect(page.getByRole('menuitem', { name, exact: true })).toBeDisabled();
    await expect(page.getByRole('menuitem', { name: 'Hide column', exact: true })).toBeFocused();
    await page.keyboard.press('End');
    await page.keyboard.press('ArrowDown');
    await expect(page.getByRole('menuitem', { name: 'Hide column', exact: true })).toBeFocused();
    await page.evaluate(() => window.nextGridPinnedFixture.create({ menu: false }));
    await expect(
        page.locator('.grid-column-menu, .grid-column-menu-trigger, .grid-header-has-menu'),
    ).toHaveCount(0);
});

test('custom labels are text, context is frozen, and actions run after close through public API', async ({
    page,
}) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    await page.evaluate(() => window.nextGridPinnedFixture.create({ menu: 'custom' }));
    await open(page);
    await expect(page.locator('.grid-column-menu img')).toHaveCount(0);
    expect(await page.evaluate(() => window.nextGridPinnedFixture.frozenParams)).toBe(true);
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    await expect(page.getByRole('menu')).toHaveCount(0);
    expect(await page.evaluate(() => window.nextGridPinnedFixture.customCalls)).toBe(1);
    await expect(page.locator('.grid-column-menu-trigger:focus')).toHaveCount(1);
    await expect(page.locator('.grid-column-menu-trigger:focus')).toBeVisible();
    expect(pageErrors).toEqual([]);
});

for (const mode of [
    'throwProvider',
    'mutateProvider',
    'asyncProvider',
    'tooMany',
    'malformed',
    'throwAction',
    'asyncAction',
] as const) {
    test(`callback failure is contained, contextual and does not change state (${mode})`, async ({
        page,
    }) => {
        const pageErrors: string[] = [];
        page.on('pageerror', (error) => pageErrors.push(error.message));
        await page.evaluate((mode) => window.nextGridPinnedFixture.create({ menu: mode }), mode);
        const state = await page.evaluate(() => window.nextGridPinnedFixture.grid.getState());
        await page.getByRole('button', { name: 'Column menu for Column 0', exact: true }).click();
        if (mode.endsWith('Action')) {
            await page.keyboard.press('End');
            await page.keyboard.press('Enter');
        }
        await expect
            .poll(() => page.evaluate(() => window.nextGridPinnedFixture.errors.length))
            .toBe(1);
        expect(
            await page.evaluate(() =>
                window.nextGridPinnedFixture.errors.map((error) => ({
                    type: error.type,
                    operation: error.operation,
                    source: error.source,
                    colId: error.colId,
                })),
            ),
        ).toEqual([
            {
                type: 'error',
                operation: mode.endsWith('Action') ? 'columnMenuAction' : 'columnMenuProvider',
                source: 'ui',
                colId: 'c0',
            },
        ]);
        expect(await page.evaluate(() => window.nextGridPinnedFixture.grid.getState())).toEqual(
            state,
        );
        await expect(page.locator('.grid-column-menu')).toBeHidden();
        expect(pageErrors).toEqual([]);
    });
}

for (const direction of ['ltr', 'rtl'] as const) {
    test(`popup is root-bounded and compact header controls do not overlap (${direction})`, async ({
        page,
    }) => {
        await page.setViewportSize({ width: 390, height: 620 });
        await page.evaluate((direction) => {
            document.querySelector<HTMLElement>('#grid')!.style.width = '350px';
            window.nextGridPinnedFixture.create({ groups: true, pinned: true, direction });
            window.nextGridPinnedFixture.grid.setColumnWidth('c0', 40);
        }, direction);
        const controls = await page
            .locator('.grid-header-cell[data-column-id="c0"]')
            .evaluate((node) =>
                [
                    '.grid-column-reorder-handle',
                    '.grid-column-menu-trigger',
                    '.grid-column-resize-handle',
                ]
                    .map((selector) => {
                        const rect = node.querySelector(selector)!.getBoundingClientRect();
                        return { left: rect.left, right: rect.right };
                    })
                    .sort((a, b) => a.left - b.left),
            );
        expect(controls[0].right).toBeLessThanOrEqual(controls[1].left + 0.1);
        expect(controls[1].right).toBeLessThanOrEqual(controls[2].left + 0.1);
        await open(page);
        const geometry = await page.locator('.grid-column-menu').evaluate((node) => {
            const popup = node.getBoundingClientRect();
            const root = node.parentElement!.getBoundingClientRect();
            return {
                left: popup.left >= root.left,
                right: popup.right <= root.right,
                top: popup.top >= root.top,
                bottom: popup.bottom <= root.bottom,
            };
        });
        expect(geometry).toEqual({ left: true, right: true, top: true, bottom: true });
    });
}

test('scroll, resize, transactions, outside pointer and Tab close with valid focus and no stale anchor', async ({
    page,
}) => {
    await open(page);
    await page.locator('.grid-body-viewport').evaluate((node) => {
        node.scrollLeft = 2000;
    });
    await expect(page.locator('.grid-column-menu')).toBeHidden();
    await expect(page.locator('.grid-column-menu-trigger:focus')).toHaveCount(1);
    await page.locator('.grid-body-viewport').evaluate((node) => {
        node.scrollLeft = 0;
    });
    await open(page);
    await page.keyboard.press('Tab');
    await expect(page.locator('.grid-column-menu')).toBeHidden();
    await open(page);
    await page.evaluate(() => {
        document.querySelector<HTMLElement>('#grid')!.style.width = '700px';
    });
    await expect(page.locator('.grid-column-menu')).toBeHidden();
    await open(page);
    await page.evaluate(() => window.nextGridPinnedFixture.grid.setColumnVisibility('c0', false));
    await expect(page.locator('.grid-column-menu')).toBeHidden();
    await expect(page.locator('.grid-column-menu-trigger:focus')).toHaveCount(1);
    await expect(page.locator('.grid-column-menu-trigger:focus')).toBeVisible();
    await open(page, 1);
    await page.mouse.click(1050, 10);
    await expect(page.locator('.grid-column-menu')).toBeHidden();
});

test('right-clicking a header after scrolling preserves the viewport and logical cell focus', async ({
    page,
}) => {
    await page.evaluate(() => window.nextGridPinnedFixture.create({ pinned: true }));
    const root = page.getByRole('grid');
    const cell = root.locator('.grid-row[data-row-index="0"] .grid-cell[data-column-id="c1"]');
    await cell.click();
    await expect(root).toHaveAttribute('aria-activedescendant', /cell-0-/);
    const logicalFocus = (): Promise<Readonly<FocusPosition>> =>
        page.evaluate(() => window.nextGridPinnedFixture.grid.getFocusPosition());
    const focus = await logicalFocus();
    expect(focus).toMatchObject({ kind: 'cell', colId: 'c1', displayIndex: 0 });

    const viewport = root.locator('.grid-body-viewport');
    // A native scrollbar interaction can give the viewport DOM focus without changing the cell
    // address. Reproduce that focus state even when a headless browser hides its scrollbars.
    await viewport.evaluate((node: HTMLElement) => {
        node.focus({ preventScroll: true });
    });
    await expect(viewport).toBeFocused();
    const box = (await viewport.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    const offsets = (): Promise<{ left: number; top: number }> =>
        viewport.evaluate((node) => ({ left: node.scrollLeft, top: node.scrollTop }));
    await page.mouse.wheel(500, 0);
    await expect.poll(async () => (await offsets()).left).toBeGreaterThan(300);
    await page.mouse.wheel(0, 700);
    await expect.poll(async () => (await offsets()).top).toBeGreaterThan(300);
    await expect(cell).toHaveCount(0);
    const before = await offsets();
    expect(await logicalFocus()).toEqual(focus);

    const header = root.locator(
        '.grid-header-pinned-left .grid-header-cell[data-column-id="c0"] .grid-header-label',
    );
    await header.evaluate((element) => {
        element.addEventListener(
            'contextmenu',
            () => element.setAttribute('data-contextmenu-received', 'true'),
            { once: true },
        );
    });
    await header.click({ button: 'right' });
    await expect(header).toHaveAttribute('data-contextmenu-received', 'true');
    await viewport.evaluate(
        () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    );
    expect(await offsets()).toEqual(before);
    await expect(root).toBeFocused();
    expect(await logicalFocus()).toEqual(focus);

    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await expect(root).toBeFocused();
    expect(await offsets()).toEqual(before);
    await page.keyboard.press('Control+Home');
    await expect.poll(async () => (await offsets()).top).toBe(0);
});

const headerPointerInputs: readonly {
    readonly name: string;
    readonly button: 'left' | 'middle';
    readonly surface: 'pinned' | 'center';
    readonly modifiers?: readonly 'Control'[];
}[] = [
    { name: 'left', button: 'left', surface: 'pinned' },
    { name: 'left', button: 'left', surface: 'center' },
    { name: 'middle', button: 'middle', surface: 'center' },
    // macOS reports Control+click as a primary-button press before its contextmenu event.
    { name: 'Control+left', button: 'left', surface: 'pinned', modifiers: ['Control'] },
];
for (const input of headerPointerInputs) {
    test(`${input.name}-clicking a ${input.surface} header after scrolling does not reveal the stale cell`, async ({
        page,
    }) => {
        await page.evaluate(() =>
            window.nextGridPinnedFixture.create({ pinned: true, locked: true }),
        );
        const root = page.getByRole('grid');
        const cell = root.locator('.grid-row[data-row-index="0"] .grid-cell[data-column-id="c1"]');
        await cell.click();
        await expect(root).toHaveAttribute('aria-activedescendant', /cell-0-/);
        const viewport = root.locator('.grid-body-viewport');
        await viewport.evaluate((node: HTMLElement) => node.focus({ preventScroll: true }));
        const box = (await viewport.boundingBox())!;
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        const offsets = (): Promise<{ left: number; top: number }> =>
            viewport.evaluate((node) => ({ left: node.scrollLeft, top: node.scrollTop }));
        await page.mouse.wheel(500, 0);
        await expect.poll(async () => (await offsets()).left).toBeGreaterThan(300);
        await page.mouse.wheel(0, 700);
        await expect.poll(async () => (await offsets()).top).toBeGreaterThan(300);
        const before = await offsets();

        const header =
            input.surface === 'pinned'
                ? root.locator(
                      '.grid-header-pinned-left .grid-header-cell[data-column-id="c0"] .grid-header-label',
                  )
                : root.locator(
                      '.grid-header-viewport .grid-header-cell[data-column-id="c8"] .grid-header-label',
                  );
        await header.click({
            button: input.button,
            modifiers: [...(input.modifiers ?? [])],
        });
        await viewport.evaluate(
            () =>
                new Promise((resolve) =>
                    requestAnimationFrame(() => requestAnimationFrame(resolve)),
                ),
        );
        expect(await offsets()).toEqual(before);
    });
}

test('non-pointer root entry still reveals the logical cell after pointer entry kept the viewport', async ({
    page,
}) => {
    await page.evaluate(() => window.nextGridPinnedFixture.create({ pinned: true, locked: true }));
    const root = page.getByRole('grid');
    const cell = root.locator('.grid-row[data-row-index="0"] .grid-cell[data-column-id="c1"]');
    await cell.click();
    const viewport = root.locator('.grid-body-viewport');
    await viewport.evaluate((node: HTMLElement) => node.focus({ preventScroll: true }));
    const box = (await viewport.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(0, 700);
    await expect.poll(() => viewport.evaluate((node) => node.scrollTop)).toBeGreaterThan(300);
    await root
        .locator('.grid-header-viewport .grid-header-cell[data-column-id="c3"] .grid-header-label')
        .click();
    await expect(root).toBeFocused();
    expect(await viewport.evaluate((node) => node.scrollTop)).toBeGreaterThan(300);

    await root.evaluate((node: HTMLElement) => node.blur());
    await root.evaluate((node: HTMLElement) => node.focus({ preventScroll: true }));
    await expect(root).toBeFocused();
    await expect.poll(() => viewport.evaluate((node) => node.scrollTop)).toBe(0);
    await expect(cell).toBeVisible();
});

test('a forwarded wheel still closes an open pinned menu when native scroll is pending', async ({
    page,
}) => {
    await page.evaluate(() => window.nextGridPinnedFixture.create({ pinned: true }));
    const viewport = page.locator('.grid-body-viewport');
    const edge = await viewport.evaluate(
        (node) =>
            new Promise<number>((resolve) => {
                const right = node.scrollWidth - node.clientWidth;
                node.addEventListener('scroll', () => resolve(right), { once: true });
                node.scrollLeft = right;
            }),
    );
    await open(page);

    const left = await viewport.evaluate((node, right) => {
        node.scrollLeft = right - 80;
        const pinned = node.parentElement!.querySelector('.grid-body-pinned-left')!;
        pinned.dispatchEvent(
            new WheelEvent('wheel', { deltaX: 30, bubbles: true, cancelable: true }),
        );
        return node.scrollLeft;
    }, edge);
    expect(left).toBe(edge - 50);
    await expect(page.getByRole('menu')).toBeHidden({ timeout: 3000 });
});

test('destroy inside a custom action releases retained popup controls and recreates a single instance', async ({
    page,
}) => {
    await page.evaluate(() => window.nextGridPinnedFixture.create({ menu: 'destroyAction' }));
    await open(page);
    const menu = await page.locator('.grid-column-menu').elementHandle();
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    await expect(page.locator('.grid-container')).toHaveCount(0);
    expect(
        await menu!.evaluate((node) => ({
            connected: node.isConnected,
            text: node.textContent,
            label: node.getAttribute('aria-label'),
        })),
    ).toEqual({ connected: false, text: '', label: null });
    await menu!.evaluate((node) => node.querySelector('button')!.click());
    expect(await page.evaluate(() => window.nextGridPinnedFixture.customCalls)).toBe(1);
    await page.evaluate(() => window.nextGridPinnedFixture.create());
    await expect(page.locator('.grid-column-menu')).toHaveCount(1);
});

test('one shared header menu opens without state changes and supports keyboard focus recovery', async ({
    page,
}) => {
    expect(
        await page.evaluate(() =>
            window.nextGridPinnedFixture.create({ groups: true, pinned: true }),
        ),
    ).toBeNull();
    const state = await page.evaluate(() => window.nextGridPinnedFixture.grid.getState());
    const trigger = page.getByRole('button', { name: 'Column menu for Column 0', exact: true });
    await trigger.press('Enter');
    const menu = page.getByRole('menu', { name: 'Column 0' });
    await expect(menu).toBeVisible();
    await expect(page.locator('.grid-column-menu')).toHaveCount(1);
    expect(
        await menu.evaluate((node) => node.closest('.grid-header-row, .grid-header-group-row')),
    ).toBeNull();
    expect(await page.evaluate(() => window.nextGridPinnedFixture.grid.getState())).toEqual(state);
    await expect(page.getByRole('menuitem', { name: 'Sort ascending', exact: true })).toBeFocused();
    await page.keyboard.press('End');
    await expect(page.getByRole('menuitem', { name: 'Reset columns', exact: true })).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(page.getByRole('menuitem', { name: 'Sort ascending', exact: true })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
    await expect(trigger).toBeFocused();
    await expect(trigger).toHaveAttribute('aria-expanded', 'false');
});
