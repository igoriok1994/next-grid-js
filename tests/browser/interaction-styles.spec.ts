import { expect, test, type Locator } from '@playwright/test';

function contrast(foreground: string, background: string): number {
    const luminance = (color: string): number => {
        const channels = color
            .match(/[\d.]+/g)!
            .slice(0, 3)
            .map(Number)
            .map((c) => {
                const value = c / 255;
                return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
            });
        return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
    };
    const a = luminance(foreground);
    const b = luminance(background);
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

test.beforeEach(async ({ page }) => {
    await page.goto('/interaction-grid.html');
    await page.waitForFunction(() => window.nextGridInteractionFixture?.stats.frames.length > 1);
});

for (const theme of ['light', 'dark'] as const) {
    test(`secondary/loading text and native controls own readable theme pairs (${theme})`, async ({
        page,
    }) => {
        const colors = await page.evaluate((theme) => {
            window.nextGridInteractionFixture.grid.applyState({
                version: 1,
                pagination: { enabled: true, page: 0, pageSize: 25 },
            });
            const frame = document.querySelector<HTMLElement>('#grid .grid-container')!;
            frame.classList.add(`next-grid-theme-${theme}`);
            const footer = frame.querySelector('.grid-footer')!;
            const cell = frame.querySelector('.grid-cell')!;
            cell.classList.add('grid-cell-loading');
            const editor = document.createElement('div');
            editor.className = 'grid-editor grid-editor-invalid';
            const select = document.createElement('select');
            select.innerHTML = '<option>Pending</option><option>Paid</option>';
            editor.append(select);
            cell.append(editor);
            const f = getComputedStyle(footer);
            const c = getComputedStyle(cell);
            const s = getComputedStyle(select);
            const o = getComputedStyle(select.options[1]);
            const footerOption = getComputedStyle(
                frame.querySelector('.grid-pagination-page-size option')!,
            );
            return {
                footerOption: [footerOption.color, footerOption.backgroundColor],
                footer: [f.color, f.backgroundColor],
                loading: [c.color, c.backgroundColor],
                control: [s.color, s.backgroundColor],
                option: [o.color, o.backgroundColor],
                scheme: s.colorScheme,
                backgroundClip: s.backgroundClip,
                invalid: getComputedStyle(editor).boxShadow,
            };
        }, theme);
        expect(contrast(...(colors.footer as [string, string]))).toBeGreaterThanOrEqual(4.5);
        expect(contrast(...(colors.loading as [string, string]))).toBeGreaterThanOrEqual(4.5);
        expect(colors.scheme).toBe(theme);
        expect(colors.backgroundClip).toBe('padding-box');
        for (const pair of [colors.control, colors.option, colors.footerOption]) {
            expect(pair[1]).not.toBe('rgba(0, 0, 0, 0)');
            expect(contrast(...(pair as [string, string]))).toBeGreaterThanOrEqual(4.5);
        }
        if (theme === 'dark') expect(colors.invalid).not.toContain('179, 38, 30');
    });

    test(`nearest scope and explicit grid override resolve symmetrically (${theme})`, async ({
        page,
    }) => {
        await page.emulateMedia({ colorScheme: theme === 'light' ? 'dark' : 'light' });
        const result = await page.evaluate((theme) => {
            const opposite = theme === 'light' ? 'dark' : 'light';
            const frame = document.querySelector<HTMLElement>('#grid .grid-container')!;
            const outer = document.createElement('div');
            outer.className = `next-grid-theme-${opposite}`;
            const inner = document.createElement('div');
            inner.className = `next-grid-theme-${theme}`;
            frame.before(outer);
            outer.append(inner);
            inner.append(frame);
            const read = (): string => getComputedStyle(frame).backgroundColor;
            const nearest = read();
            frame.classList.add(`next-grid-theme-${opposite}`);
            const explicit = read();
            const scheme = getComputedStyle(frame).colorScheme;
            frame.style.setProperty('--next-grid-bg-color', 'rgb(12, 34, 56)');
            return { nearest, explicit, scheme, override: read() };
        }, theme);
        expect(result.nearest).toBe(theme === 'light' ? 'rgb(255, 255, 255)' : 'rgb(32, 32, 32)');
        expect(result.explicit).toBe(theme === 'light' ? 'rgb(32, 32, 32)' : 'rgb(255, 255, 255)');
        expect(result.scheme).toBe(theme === 'light' ? 'dark' : 'light');
        expect(result.override).toBe('rgb(12, 34, 56)');
    });
}

for (const direction of ['ltr', 'rtl'] as const) {
    test(`range union has logical edges across pins and resets on clear (${direction})`, async ({
        page,
    }) => {
        await page.evaluate((direction) => {
            const f = window.nextGridInteractionFixture;
            f.create({ rows: 100, pinned: true, direction, cellSelection: { mode: 'range' } });
            f.grid.setCellRange(
                { row: { displayIndex: 1 }, colId: 'c0' },
                { row: { displayIndex: 3 }, colId: 'c19' },
            );
        }, direction);
        const start = page.locator('#grid .grid-row[data-row-index="1"] [data-column-id="c0"]');
        await expect(start).toHaveClass(/grid-range-top/);
        await expect(start).toHaveClass(/grid-range-start/);
        await expect(start).not.toHaveClass(/grid-range-end|grid-range-bottom/);
        expect(
            await start.evaluate((e) =>
                getComputedStyle(e, '::after').getPropertyValue(
                    getComputedStyle(e).direction === 'rtl'
                        ? 'border-right-width'
                        : 'border-left-width',
                ),
            ),
        ).toBe('1px');
        const end = page.locator('#grid .grid-row[data-row-index="3"] [data-column-id="c19"]');
        await expect(end).toHaveClass(/grid-range-end/);
        await expect(end).toHaveClass(/grid-range-bottom/);
        const middle = page.locator('#grid .grid-row[data-row-index="2"] [data-column-id="c1"]');
        await expect(middle).not.toHaveClass(/grid-range-(top|bottom|start|end)/);
        await page.evaluate(() => window.nextGridInteractionFixture.grid.clearCellSelection());
        await expect(page.locator('#grid [class*="grid-range-"]')).toHaveCount(0);
    });
}

test('logical hover spans all fragments, selection mutes only outside the visual frame', async ({
    page,
}) => {
    await page.evaluate(() => {
        const f = window.nextGridInteractionFixture;
        f.create({
            pinned: true,
            rows: 100,
            rowSelection: { mode: 'multiple', showCheckbox: true, checkboxColId: 'c0' },
            cellSelection: { mode: 'range' },
            initialState: { version: 1, pagination: { enabled: true, page: 0, pageSize: 25 } },
        });
    });
    const first = page.locator('#grid .grid-row[data-row-index="1"] [data-column-id="c0"]');
    await first.hover();
    await expect(page.locator('#grid .grid-row-hover[data-row-index="1"]')).toHaveCount(3);
    await page.evaluate(() =>
        window.nextGridInteractionFixture.grid.ensureRowVisible({ displayIndex: 1 }, 'start'),
    );
    await expect(page.locator('#grid .grid-row-hover')).toHaveCount(0, { timeout: 1000 });
    await first.hover();
    await expect(page.locator('#grid .grid-row-hover[data-row-index="1"]')).toHaveCount(3);
    await first.click();
    const active = await first.evaluate((e) => getComputedStyle(e).backgroundColor);
    await page.locator('#after').focus();
    await expect
        .poll(() => first.evaluate((e) => getComputedStyle(e).backgroundColor))
        .not.toBe(active);
    await page.locator('#grid .grid-row[data-row-index="1"] .grid-row-checkbox').focus();
    await expect
        .poll(() => first.evaluate((e) => getComputedStyle(e).backgroundColor))
        .toBe(active);
    await page.locator('#grid .grid-pagination-button:not([disabled])').last().focus();
    await expect
        .poll(() => first.evaluate((e) => getComputedStyle(e).backgroundColor))
        .toBe(active);
    await page.locator('#after').hover();
    await expect(page.locator('#grid .grid-row-hover')).toHaveCount(0);
});

test('unscoped grid follows OS preference without page-level theme setup', async ({ page }) => {
    const frame = page.locator('#grid .grid-container');
    for (const colorScheme of ['dark', 'light'] as const) {
        await page.emulateMedia({ colorScheme });
        await expect(frame).toHaveCSS('color-scheme', colorScheme);
        await expect(frame).toHaveCSS(
            'background-color',
            colorScheme === 'dark' ? 'rgb(32, 32, 32)' : 'rgb(255, 255, 255)',
        );
    }
});

test('forced colors keep range contour distinct from its selected fill', async ({ page }) => {
    await page.emulateMedia({ forcedColors: 'active' });
    await page.evaluate(() => {
        const f = window.nextGridInteractionFixture;
        f.create({ rows: 10, cellSelection: { mode: 'range' } });
        f.grid.setCellRange(
            { row: { displayIndex: 1 }, colId: 'c1' },
            { row: { displayIndex: 2 }, colId: 'c2' },
        );
    });
    const cell = page.locator('#grid .grid-row[data-row-index="1"] [data-column-id="c1"]');
    await expect(cell).toHaveClass(/grid-range-top/);
    const colors = await cell.evaluate((e) => ({
        fill: getComputedStyle(e).backgroundColor,
        edge: getComputedStyle(e, '::after').borderTopColor,
        width: getComputedStyle(e, '::after').borderTopWidth,
    }));
    expect(colors.edge).not.toBe(colors.fill);
    expect(colors.width).toBe('1px');
});

test('overlapping ranges contour the union and follow visual reorder, hide and recycled cells', async ({
    page,
}) => {
    await page.evaluate(() => {
        const f = window.nextGridInteractionFixture;
        f.create({ rows: 1000, columns: 8, cellSelection: { mode: 'range' } });
        f.grid.setCellRange(
            { row: { displayIndex: 1 }, colId: 'c0' },
            { row: { displayIndex: 3 }, colId: 'c2' },
        );
        f.grid.setCellRange(
            { row: { displayIndex: 2 }, colId: 'c1' },
            { row: { displayIndex: 4 }, colId: 'c3' },
            true,
        );
    });
    const cell = (row: number, col: string): Locator =>
        page.locator(`#grid .grid-row[data-row-index="${row}"] [data-column-id="${col}"]`);
    await expect(cell(2, 'c1')).not.toHaveClass(/grid-range-(top|bottom|start|end)/);
    await expect(cell(2, 'c3')).toHaveClass(/grid-range-top/);
    await expect(cell(3, 'c0')).toHaveClass(/grid-range-bottom/);
    await page.evaluate(() => {
        const api = window.nextGridInteractionFixture.grid;
        const state = api.getColumnState();
        const cols = [...state.columns];
        const moved = cols.splice(2, 1)[0];
        cols.unshift(moved);
        api.applyColumnState({
            ...state,
            columns: cols.map((c) => (c.colId === 'c0' ? { ...c, isVisible: false } : c)),
        });
    });
    await expect(cell(2, 'c2')).toHaveClass(/grid-range-start/);
    await expect(cell(2, 'c1')).not.toHaveClass(/grid-range-start/);
    const allocated = await page.locator('#grid .grid-cell').count();
    await page.evaluate(() =>
        window.nextGridInteractionFixture.grid.ensureRowVisible({ displayIndex: 900 }),
    );
    await expect(cell(900, 'c2')).toBeVisible();
    await expect(page.locator('#grid [class*="grid-range-"]')).toHaveCount(0);
    expect(await page.locator('#grid .grid-cell').count()).toBe(allocated);
    await page.evaluate(() =>
        window.nextGridInteractionFixture.grid.ensureRowVisible({ displayIndex: 2 }),
    );
    await expect(cell(2, 'c2')).toHaveClass(/grid-range-start/);
});
