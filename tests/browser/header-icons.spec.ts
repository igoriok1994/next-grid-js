import { expect, test, type Locator, type Page } from '@playwright/test';

declare global {
    interface Window {
        handles: {
            set(mode: 'always' | 'hover'): void;
            get(): 'always' | 'hover';
            measure(): number;
            focusBody(): boolean;
        };
    }
}

async function open(page: Page, direction: 'ltr' | 'rtl', hover = false): Promise<void> {
    await page.goto('/package-entries.html');
    await page.waitForFunction(() => Boolean(window.nextGridPackage));
    await page.evaluate(
        ({ direction, hover }) => {
            const grid = new window.nextGridPackage.Grid<{ amount: number; qty: number }>({
                container: document.querySelector<HTMLElement>('#grid')!,
                direction,
                ...(hover ? { reorderHandle: 'hover' as const } : {}),
                columnDefs: [
                    {
                        key: 'amount',
                        name: 'Outstanding amount',
                        cellDataType: 'number',
                        width: 230,
                        isMovable: true,
                    },
                    {
                        key: 'qty',
                        name: 'Quantity',
                        width: 64,
                        minWidth: 50,
                        isSortable: true,
                        isMovable: true,
                        isResizable: true,
                    },
                ],
                rowData: [{ amount: 1, qty: 2 }],
            });
            grid.setSortModel([{ colId: 'qty', direction: 'asc' }]);
            window.handles = {
                set: (mode): void => grid.setReorderHandle(mode),
                get: (): 'always' | 'hover' => grid.getReorderHandle(),
                measure: (): number => {
                    grid.autoSizeColumns(['amount']);
                    return grid.getColumnState().columns[0].width;
                },
                focusBody: (): boolean =>
                    grid.setFocusedCell(
                        { row: { displayIndex: 0 }, colId: 'amount' },
                        { focusDom: true },
                    ),
            };
        },
        { direction, hover },
    );
}

function painted(handle: Locator): Promise<boolean> {
    return handle.evaluate((el) => {
        const style = getComputedStyle(el);
        return (
            style.visibility === 'visible' &&
            Number(style.opacity) > 0 &&
            el.getBoundingClientRect().width > 0
        );
    });
}

for (const direction of ['ltr', 'rtl'] as const) {
    test(`SVG controls and live handle geometry in ${direction}`, async ({ page }) => {
        await open(page, direction);
        const header = page.locator('.grid-header-cell[data-column-id="amount"]');
        const grip = header.locator('.grid-column-reorder-handle');
        const label = header.locator('.grid-header-label');
        await expect(grip).toBeVisible();
        for (const control of [grip, header.locator('.grid-column-menu-trigger')]) {
            await expect(control).toHaveAccessibleName(/.+/);
            await expect(control).toHaveText('');
            await expect(control.locator('svg[aria-hidden="true"]')).toBeVisible();
        }
        const original = await grip.elementHandle();
        const always = await page.evaluate(() => window.handles.measure());
        await expect(header).toHaveCSS('width', `${always}px`);
        expect(await page.evaluate(() => window.handles.get())).toBe('always');
        await page.evaluate(() => window.handles.set('hover'));
        expect(await page.evaluate(() => window.handles.get())).toBe('hover');
        // A refused mode leaves the current one.
        expect(
            await page.evaluate(() => {
                try {
                    window.handles.set('sometimes' as 'hover');
                    return 'accepted';
                } catch (error) {
                    return (error as Error).message;
                }
            }),
        ).toBe('Grid reorderHandle must be always or hover');
        expect(await page.evaluate(() => window.handles.get())).toBe('hover');
        const fine = await page.evaluate(
            () => matchMedia('(hover: hover) and (pointer: fine)').matches,
        );
        await expect.poll(() => painted(grip)).toBe(!fine);
        const measured = await page.evaluate(() => window.handles.measure());
        if (fine) expect(measured).toBeLessThan(always);
        else expect(measured).toBe(always);
        await expect(header).toHaveCSS('width', `${measured}px`);
        expect(await label.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
        const before = await label.boundingBox();
        await header.hover();
        await expect.poll(() => painted(grip)).toBe(true);
        expect(await label.boundingBox()).toEqual(before);
        await page.mouse.move(0, 0);
        await page.evaluate(() => window.handles.focusBody());
        await page.keyboard.press('ArrowUp');
        await expect(header).toHaveClass(/grid-focus-active/);
        await expect.poll(() => painted(grip)).toBe(true);
        await grip.focus();
        await expect(grip).toBeFocused();
        await expect.poll(() => painted(grip)).toBe(true);
        const narrow = page.locator('.grid-header-cell[data-column-id="qty"]');
        await narrow.hover();
        const controls = narrow.locator(
            '.grid-column-reorder-handle,.grid-header-sort-indicator,.grid-column-menu-trigger,.grid-column-resize-handle',
        );
        await expect(controls).toHaveCount(4);
        const boxes = await controls.evaluateAll((nodes) =>
            nodes
                .map((node) => {
                    const { left, right } = node.getBoundingClientRect();
                    return { left, right };
                })
                .sort((a, b) => a.left - b.left),
        );
        for (const [index, box] of boxes.entries()) {
            expect(box.right).toBeGreaterThan(box.left);
            if (index) expect(box.left).toBeGreaterThanOrEqual(boxes[index - 1].right - 0.5);
        }
        await narrow.locator('.grid-column-menu-trigger').click();
        await expect(page.locator('.grid-column-menu')).toBeVisible();
        await page.keyboard.press('Escape');
        await page.evaluate(() => window.handles.set('always'));
        expect(await page.evaluate(() => window.handles.get())).toBe('always');
        expect(await grip.evaluate((el, node) => el === node, original)).toBe(true);
        expect(await page.evaluate(() => window.handles.measure())).toBe(always);
    });
}

test.describe('touch', () => {
    test.use({ hasTouch: true });
    test('hover mode keeps a coarse pointer handle and its width', async ({ page }) => {
        await open(page, 'ltr', true);
        const coarse = await page.evaluate(() => matchMedia('(pointer: coarse)').matches);
        test.skip(!coarse, 'This engine does not emulate a coarse primary pointer');
        const grip = page.locator('.grid-column-reorder-handle').first();
        await expect.poll(() => painted(grip)).toBe(true);
        const width = await page.evaluate(() => window.handles.measure());
        await page.evaluate(() => window.handles.set('always'));
        expect(await page.evaluate(() => window.handles.measure())).toBe(width);
    });
});

test('SVGs follow the control foreground in forced colors', async ({ page }) => {
    await page.emulateMedia({ forcedColors: 'active' });
    await open(page, 'ltr');
    const icons = page.locator('.grid-header-cell button svg');
    await expect(icons).toHaveCount(4);
    for (const icon of await icons.all()) {
        expect(
            await icon.evaluate((el) => {
                const color = getComputedStyle(el.parentElement!).color;
                const style = getComputedStyle(el);
                return style.fill === color || style.stroke === color;
            }),
        ).toBe(true);
    }
});
