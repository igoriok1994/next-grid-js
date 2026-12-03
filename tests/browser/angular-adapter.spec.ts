import { expect, test, type Locator, type Page } from '@playwright/test';

/**
 * The Angular adapter's component (Angular plan A1) on the public entries: `src` by default, the
 * installed archives under `npm run test:package`. Creation timing (D6), inputs and outputs
 * (D3, D3a), updates and the host height.
 */

test.beforeEach(async ({ page }) => {
    await page.goto('/angular-adapter.html');
    await page.waitForFunction(() => Boolean(window.angularAdapter));
});

const cell = (page: Page, row: number, colId: string): Locator =>
    page.locator(`#app .grid-row[data-row-index="${row}"] [data-column-id="${colId}"]`);
const rowsShown = (page: Page): Locator => page.locator('#app .grid-row[data-row-index]');

/** Base inputs built in the page: plain columns over `count` rows. */
async function renderBase(
    page: Page,
    count = 5,
    extra: Record<string, unknown> = {},
): Promise<void> {
    await page.evaluate(
        ([count, extra]) => {
            const f = window.angularAdapter;
            const w = window as unknown as Record<string, unknown>;
            w.columns ??= [
                { colId: 'name', key: 'name', name: 'Name', isSortable: true },
                { colId: 'score', key: 'score', name: 'Score', isSortable: true },
            ];
            w.getRowId ??= (row: { id: string }): string => row.id;
            f.render({
                columnDefs: w.columns,
                rowData: f.rows(count),
                getRowId: w.getRowId,
                ...extra,
            });
        },
        [count, extra] as const,
    );
}

test('declares an input per grid option and an output per grid event', async ({ page }) => {
    const { declared, expected, outputEvents } = await page.evaluate(() => {
        const f = window.angularAdapter;
        return { declared: f.declared(), expected: f.expected(), outputEvents: f.outputEvents() };
    });
    expect(declared).toEqual(expected);
    // Outputs drop the `on` prefix; the `error` event is `gridError`.
    for (const [output, event] of Object.entries(outputEvents))
        expect(event).toBe(output === 'gridError' ? 'error' : output);
});

test('creates the grid after the first render, updates it and destroys it', async ({ page }) => {
    await renderBase(page);
    await expect(cell(page, 0, 'name')).toHaveText('Name 0');
    await expect(rowsShown(page)).toHaveCount(5);
    const state = await page.evaluate(() => {
        const f = window.angularAdapter;
        const grid = f.grid();
        f.render({
            columnDefs: (window as unknown as Record<string, unknown>).columns,
            rowData: f.rows(3, 1),
            getRowId: (window as unknown as Record<string, unknown>).getRowId,
        });
        return {
            ready: f.events.filter((item) => item.output === 'gridReady').length,
            readyIsGrid: f.events.find((item) => item.output === 'gridReady')?.event === grid,
            same: f.grid() === grid,
            containers: document.querySelectorAll('#app .grid-container').length,
        };
    });
    expect(state).toEqual({ ready: 1, readyIsGrid: true, same: true, containers: 1 });
    await expect(rowsShown(page)).toHaveCount(3);
    await expect(cell(page, 0, 'score')).toHaveText('10');
    const after = await page.evaluate(() => {
        const f = window.angularAdapter;
        const host = document.querySelector('#app next-grid')!;
        f.unmount();
        return { grid: f.grid(), containers: host.querySelectorAll('.grid-container').length };
    });
    expect(after).toEqual({ grid: null, containers: 0 });
});

test('inputs changed before the first render reach the grid at creation', async ({ page }) => {
    const created = await page.evaluate(() => {
        const f = window.angularAdapter;
        const columns = [{ colId: 'name', key: 'name', name: 'Name' }];
        f.setInputs({ columnDefs: columns, rowData: f.rows(2) });
        f.setInputs({ columnDefs: columns, rowData: f.rows(4), rowHeight: 40 });
        const before = f.grid();
        f.app.tick();
        return { before, created: f.grid() !== null };
    });
    expect(created.before).toBeNull();
    expect(created.created).toBe(true);
    await expect(rowsShown(page)).toHaveCount(4);
    // `rowHeight` is read at creation: it was set before it, so it applies without a warning.
    await expect(page.locator('#app .grid-row[data-row-index="0"]')).toHaveCSS('height', '40px');
});

test('a component destroyed before its first render creates no grid', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(String(error)));
    const result = await page.evaluate(async () => {
        const f = window.angularAdapter;
        f.destroyBeforeRender();
        f.app.tick();
        for (let frame = 0; frame < 3; frame++)
            await new Promise((done) => requestAnimationFrame(done));
        return {
            containers: document.querySelectorAll('.grid-container').length,
            ready: f.events.filter((item) => item.output === 'gridReady').length,
        };
    });
    expect(result).toEqual({ containers: 0, ready: 0 });
    expect(errors).toEqual([]);
});

test('a parent sees the grid through gridReady, not in ngAfterViewInit', async ({ page }) => {
    const log = await page.evaluate(() => {
        const f = window.angularAdapter;
        f.mountParent();
        return [...f.parentLog];
    });
    expect(log).toContain('parent ngAfterViewInit: grid null');
    expect(log).toContain('gridReady: same grid true');
    expect(log.indexOf('parent ngAfterViewInit: grid null')).toBeLessThan(
        log.indexOf('gridReady: same grid true'),
    );
    await expect(rowsShown(page)).toHaveCount(3);
    // A template binding updates the grid through the setter.
    await page.evaluate(() => window.angularAdapter.setParentRows(6));
    await expect(rowsShown(page)).toHaveCount(6);
    await page.evaluate(() => window.angularAdapter.unmountParent());
    await expect(page.locator('#app .grid-container')).toHaveCount(0);
});

test('a height on the next-grid element is the height of the grid', async ({ page }) => {
    const heights = await page.evaluate(() => {
        const f = window.angularAdapter;
        const host = f.mountStyled('height: 250px', {
            columnDefs: [{ colId: 'name', key: 'name', name: 'Name' }],
            rowData: f.rows(50),
        });
        return {
            display: getComputedStyle(host).display,
            host: host.getBoundingClientRect().height,
            grid: host.querySelector('.grid-container')!.getBoundingClientRect().height,
        };
    });
    expect(heights).toEqual({ display: 'block', host: 250, grid: 250 });
});

test('a construction-only input change warns once and keeps the grid', async ({ page }) => {
    await renderBase(page);
    const warnings: string[] = [];
    page.on('console', (message) => {
        if (message.type() === 'warning') warnings.push(message.text());
    });
    const same = await page.evaluate(() => {
        const f = window.angularAdapter;
        const w = window as unknown as Record<string, unknown>;
        const grid = f.grid();
        const rowData = f.rows();
        for (const height of [30, 34])
            f.render({ columnDefs: w.columns, rowData, getRowId: w.getRowId, rowHeight: height });
        // A new literal equal to the previous one is no change.
        for (let index = 0; index < 2; index++)
            f.render({
                columnDefs: w.columns,
                rowData,
                getRowId: w.getRowId,
                rowHeight: 34,
                rowSelection: { mode: 'multiple' },
            });
        return f.grid() === grid;
    });
    expect(same).toBe(true);
    await expect.poll(() => warnings.length).toBe(2);
    expect(warnings[0]).toContain('next-grid-angular: "rowHeight"');
    expect(warnings[1]).toContain('"rowSelection"');
});

test('outputs emit grid events in the zone-free application', async ({ page }) => {
    await renderBase(page);
    const emitted = await page.evaluate(() => {
        const f = window.angularAdapter;
        f.events.length = 0;
        f.grid()!.setSortModel([{ colId: 'score', direction: 'desc' }]);
        return f.events.map((item) => item.output);
    });
    expect(emitted).toContain('sortChanged');
    await expect(cell(page, 0, 'score')).toHaveText('40');
});
