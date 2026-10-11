import { expect, test } from '@playwright/test';

test('focus leaf header remains reachable when the empty body has zero height', async ({
    page,
}) => {
    await page.evaluate(() => {
        window.nextGridInteractionFixture.create({ rows: 0 });
        document.querySelector<HTMLElement>('#grid')!.style.height = '30px';
    });
    await expect
        .poll(() =>
            page.evaluate(
                () =>
                    document.querySelector<HTMLElement>('#grid .grid-body-viewport')!.clientHeight,
            ),
        )
        .toBe(0);
    await page.waitForFunction(
        () => window.nextGridInteractionFixture.stats.frames.at(-1)?.viewport.height === 0,
    );
    expect(
        await page.evaluate(() => window.nextGridInteractionFixture.grid.setFocusedHeader('c0')),
    ).toBe(true);
    await expect(page.locator('#grid [role="grid"]')).toHaveAttribute(
        'aria-activedescendant',
        /cell-/,
    );
});

test('focus remains distinct on a contained formatter-error cell', async ({ page }) => {
    await page.evaluate(() => window.nextGridInteractionFixture.create({ formatterError: true }));
    await page.evaluate(() =>
        window.nextGridInteractionFixture.grid.setFocusedCell({
            row: { displayIndex: 0 },
            colId: 'c0',
        }),
    );
    const cell = page.locator(
        '#grid .grid-body-center-content [data-row-index="0"] [data-column-id="c0"]',
    );
    await expect(cell).toHaveClass(/grid-focus-active/);
    await expect(cell).toHaveAttribute('aria-invalid', 'true');
    const outline = await cell.evaluate((cell) => getComputedStyle(cell).outlineWidth);
    expect(outline).toBe('2px');
});

test.beforeEach(async ({ page }) => {
    await page.goto('/interaction-grid.html');
    await page.waitForFunction(() => window.nextGridInteractionFixture?.stats.frames.length > 1);
});

test('focus root entry binds an owned cell without changing content or geometry', async ({
    page,
}) => {
    const root = page.locator('#grid [role="grid"]');
    await expect(root).toHaveAttribute('aria-label', 'Interaction grid');
    await page.locator('#before').focus();
    await page.keyboard.press('Tab');
    await expect(root).toBeFocused();
    await expect.poll(() => root.getAttribute('aria-activedescendant')).not.toBeNull();
    const result = await page.evaluate(() => {
        const f = window.nextGridInteractionFixture;
        const root = document.querySelector('#grid [role="grid"]')!;
        const id = root.getAttribute('aria-activedescendant')!;
        const cell = document.getElementById(id)!;
        const frame = f.stats.frames.at(-1)!;
        return {
            focus: f.grid.getFocusPosition(),
            owned: root.contains(cell),
            role: cell.getAttribute('role'),
            marked: cell.classList.contains('grid-focus-active'),
            writes: frame.writes,
        };
    });
    expect(result.focus).toEqual({ kind: 'cell', rowId: '0', displayIndex: 0, colId: 'c0' });
    expect(result.owned).toBe(true);
    expect(result.role).toBe('gridcell');
    expect(result.marked).toBe(true);
    expect(result.writes.cellContent).toBe(0);
    expect(result.writes.cellLayout).toBe(0);
    expect(result.writes.rowLayout).toBe(0);
});

test('focus recycling clears descendant before ID release and does not chase passive scrolling', async ({
    page,
}) => {
    await page.evaluate(() => {
        const f = window.nextGridInteractionFixture;
        f.grid.setFocusedCell({ row: { displayIndex: 0 }, colId: 'c0' });
    });
    await expect(page.locator('#grid [role="grid"]')).toHaveAttribute(
        'aria-activedescendant',
        /cell-0-/,
    );
    await page.evaluate(() => {
        const root = document.querySelector('#grid [role="grid"]')!;
        const original = Element.prototype.removeAttribute;
        window.__focusReleaseViolation = false;
        Element.prototype.removeAttribute = function (name: string): void {
            if (name === 'id' && this.id && root.getAttribute('aria-activedescendant') === this.id)
                window.__focusReleaseViolation = true;
            original.call(this, name);
        };
        const viewport = document.querySelector<HTMLElement>('#grid .grid-body-viewport')!;
        viewport.scrollTop = 10000;
    });
    await expect(page.locator('#grid [role="grid"]')).not.toHaveAttribute('aria-activedescendant');
    const result = await page.evaluate(() => ({
        focus: window.nextGridInteractionFixture.grid.getFocusPosition(),
        top: document.querySelector('#grid .grid-body-viewport')!.scrollTop,
        violation: window.__focusReleaseViolation,
        stalePaint: document.querySelectorAll('#grid .grid-focus-active').length,
    }));
    expect(result.focus?.kind).toBe('cell');
    expect(result.focus && 'displayIndex' in result.focus ? result.focus.displayIndex : -1).toBe(0);
    expect(result.top).toBeGreaterThan(9000);
    expect(result.violation).toBe(false);
    expect(result.stalePaint).toBe(0);
    await page.evaluate(() =>
        window.nextGridInteractionFixture.grid.ensureRowVisible({ displayIndex: 0 }),
    );
    await expect(page.locator('#grid [role="grid"]')).toHaveAttribute(
        'aria-activedescendant',
        /cell-0-/,
    );
});

test('focusDom false and a pending render never steal external focus', async ({ page }) => {
    await page.evaluate(() => {
        const f = window.nextGridInteractionFixture;
        f.grid.setFocusedCell({ row: { displayIndex: 700 }, colId: 'c10' }, { focusDom: false });
        document.querySelector<HTMLElement>('#after')!.focus();
    });
    await expect
        .poll(() =>
            page.evaluate(
                () => window.nextGridInteractionFixture.stats.frames.at(-1)?.rowRange.first ?? 0,
            ),
        )
        .toBeGreaterThan(600);
    await expect(page.locator('#after')).toBeFocused();
    await expect(page.locator('#grid [role="grid"]')).not.toHaveAttribute('aria-activedescendant');
    await expect(page.locator('#grid .grid-focus-active')).toHaveCount(0);
    await page.evaluate(() =>
        window.nextGridInteractionFixture.grid.applyState({
            version: 1,
            sort: [{ colId: 'c0', direction: 'asc' }],
        }),
    );
    await expect(page.locator('#after')).toBeFocused();
    await expect(page.locator('#grid [role="grid"]')).not.toHaveAttribute('aria-activedescendant');
});

for (const direction of ['ltr', 'rtl'] as const) {
    test(`focus pins/grouped/scaled ${direction} paints without geometry changes`, async ({
        page,
    }) => {
        await page.evaluate(
            (direction) =>
                window.nextGridInteractionFixture.create({
                    direction,
                    pinned: true,
                    groups: true,
                    lazy: true,
                    rows: 1_000_000,
                    columns: 1000,
                    rowHeight: 57,
                }),
            direction,
        );
        await page.waitForFunction(() => window.nextGridInteractionFixture.stats.frames.length > 1);
        await page.evaluate(() =>
            window.nextGridInteractionFixture.grid.ensureCellVisible({
                row: { displayIndex: 999999 },
                colId: 'c999',
            }),
        );
        await expect
            .poll(() =>
                page.evaluate(
                    () =>
                        window.nextGridInteractionFixture.stats.frames.at(-1)?.rowRange.last ?? -1,
                ),
            )
            .toBe(999999);
        const before = await page
            .locator('#grid .grid-body-pinned-right [data-row-index="999999"] .grid-cell')
            .first()
            .boundingBox();
        await page.evaluate(() =>
            window.nextGridInteractionFixture.grid.setFocusedCell({
                row: { displayIndex: 999999 },
                colId: 'c999',
            }),
        );
        const root = page.locator('#grid [role="grid"]');
        await expect(root).toHaveAttribute('aria-activedescendant', /cell-999999-/);
        const result = await page.evaluate(() => {
            const root = document.querySelector('#grid [role="grid"]')!;
            const cell = document.getElementById(root.getAttribute('aria-activedescendant')!)!;
            return {
                marked: cell.classList.contains('grid-focus-active'),
                parent: cell.parentElement!.parentElement!.className,
                top: window.scrollY,
                height: cell.getBoundingClientRect().height,
            };
        });
        expect(result.marked).toBe(true);
        expect(result.parent).toContain('pinned');
        expect(result.top).toBe(0);
        expect(result.height).toBe(before!.height);
    });
}

test('focus no-op writes no visual attributes or content; clear does not immediately reenter', async ({
    page,
}) => {
    await page.evaluate(() => window.nextGridInteractionFixture.grid.setFocusedHeader('c1'));
    await expect(page.locator('#grid [role="grid"]')).toHaveAttribute(
        'aria-activedescendant',
        /cell-/,
    );
    const result = await page.evaluate(async () => {
        const f = window.nextGridInteractionFixture;
        const root = document.querySelector('#grid [role="grid"]')!;
        let mutations = 0;
        const observer = new MutationObserver((records) => {
            mutations += records.length;
        });
        observer.observe(root, {
            subtree: true,
            attributes: true,
            childList: true,
            characterData: true,
        });
        const frames = f.stats.frames.length;
        const values = f.stats.values;
        f.grid.setFocusedHeader('c1');
        await new Promise((resolve) => setTimeout(resolve, 80));
        observer.disconnect();
        const result = {
            mutations,
            frames: f.stats.frames.length - frames,
            values: f.stats.values - values,
        };
        f.grid.setFocusedCell(null);
        return result;
    });
    expect(result).toEqual({ mutations: 0, frames: 0, values: 0 });
    await expect(page.locator('#grid [role="grid"]')).not.toHaveAttribute('aria-activedescendant');
    expect(
        await page.evaluate(() => window.nextGridInteractionFixture.grid.getFocusPosition()),
    ).toBeNull();
});

test('focus uses distinct owned IDs in two grids and releases ownership on destroy', async ({
    page,
}) => {
    await page.evaluate(() => window.nextGridInteractionFixture.createSecondary());
    await page.evaluate(() =>
        window.nextGridInteractionFixture.grid.setFocusedCell({
            row: { displayIndex: 0 },
            colId: 'c0',
        }),
    );
    const primary = page.locator('#grid [role="grid"]');
    await expect(primary).toHaveAttribute('aria-activedescendant', /cell-0-/);
    const id = await primary.getAttribute('aria-activedescendant');
    await page.evaluate(() =>
        window.nextGridInteractionFixture.secondary!.setFocusedCell({
            row: { displayIndex: 0 },
            colId: 'c0',
        }),
    );
    const second = page.locator('#secondary-grid [role="grid"]');
    await expect(second).toHaveAttribute('aria-activedescendant', /cell-0-/);
    expect(await second.getAttribute('aria-activedescendant')).not.toBe(id);
    await expect(primary).not.toHaveAttribute('aria-activedescendant');
    await expect(page.locator('.grid-focus-active')).toHaveCount(1);
    await page.evaluate(() => window.nextGridInteractionFixture.secondary!.destroy());
    await expect(page.locator('#secondary-grid [role="grid"]')).toHaveCount(0);
    await expect(page.locator('[aria-activedescendant]')).toHaveCount(0);
});

test('focus empty and all-hidden roots remain keyboard entry points and recover', async ({
    page,
}) => {
    await page.evaluate(() => window.nextGridInteractionFixture.create({ rows: 0 }));
    const root = page.locator('#grid [role="grid"]');
    await root.focus();
    await expect
        .poll(() => page.evaluate(() => window.nextGridInteractionFixture.grid.getFocusPosition()))
        .toEqual({ kind: 'header', colId: 'c0' });
    await expect(root).toHaveAttribute('aria-activedescendant', /cell-/);
    await page.evaluate(() => {
        const f = window.nextGridInteractionFixture;
        f.grid.applyColumnStatePatch({
            version: 1,
            columns: f.grid
                .getColumnState()
                .columns.map((column) => ({ colId: column.colId, isVisible: false })),
        });
        document.querySelector<HTMLElement>('#after')!.focus();
    });
    await page.locator('#before').focus();
    await page.keyboard.press('Tab');
    await expect(root).toBeFocused();
    await expect(root).not.toHaveAttribute('aria-activedescendant');
    await page.evaluate(() => {
        window.nextGridInteractionFixture.grid.setColumnVisibility('c0', true);
        document.querySelector<HTMLElement>('#after')!.focus();
    });
    await root.focus();
    await expect(root).toHaveAttribute('aria-activedescendant', /cell-/);
});

for (const theme of ['light', 'dark', 'forced-colors'] as const) {
    test(`focus ${theme} uses an inset semantic outline without changing cell dimensions`, async ({
        page,
    }) => {
        if (theme === 'forced-colors') await page.emulateMedia({ forcedColors: 'active' });
        else
            await page.evaluate(
                (theme) =>
                    document
                        .querySelector('#grid [role="grid"]')!
                        .classList.add(`next-grid-theme-${theme}`),
                theme,
            );
        const cell = page.locator(
            '#grid .grid-body-center-content [data-row-index="0"] [data-column-id="c0"]',
        );
        const before = await cell.boundingBox();
        await page.evaluate(() =>
            window.nextGridInteractionFixture.grid.setFocusedCell({
                row: { displayIndex: 0 },
                colId: 'c0',
            }),
        );
        await expect(cell).toHaveClass(/grid-focus-active/);
        const style = await cell.evaluate((cell) => {
            const style = getComputedStyle(cell);
            return {
                outline: style.outlineStyle,
                width: style.outlineWidth,
                offset: style.outlineOffset,
                color: style.outlineColor,
            };
        });
        expect(style.outline).toBe('solid');
        expect(style.width).toBe('2px');
        expect(style.offset).toBe('-2px');
        if (theme === 'light') expect(style.color).toBe('rgb(26, 115, 232)');
        if (theme === 'dark') expect(style.color).toBe('rgb(91, 163, 255)');
        expect(await cell.boundingBox()).toEqual(before);
        await test
            .info()
            .attach(`focus-${theme}`, { body: await page.screenshot(), contentType: 'image/png' });
    });
}

declare global {
    interface Window {
        __focusReleaseViolation: boolean;
    }
}
