import { expect, test, type Locator, type Page } from '@playwright/test';

/**
 * The React adapter (Phase 9 WP6 Stage A) on the public entries: `src` by default, the installed
 * archives under `npm run test:package`.
 */

test.beforeEach(async ({ page }) => {
    await page.goto('/react-adapter.html');
    await page.waitForFunction(() => Boolean(window.reactAdapter));
});

const header = (page: Page, name: string): Locator =>
    page.locator('#app').getByRole('columnheader', { name, exact: true });
const cell = (page: Page, row: number, colId: string): Locator =>
    page.locator(`#app .grid-row[data-row-index="${row}"] [data-column-id="${colId}"]`);

/** Base props built in the page: plain columns over five rows. */
async function renderBase(page: Page, extra = ''): Promise<void> {
    await page.evaluate((extra) => {
        const f = window.reactAdapter;
        const w = window as unknown as Record<string, unknown>;
        w.columns = [
            { colId: 'name', key: 'name', name: 'Name', isSortable: true },
            { colId: 'score', key: 'score', name: 'Score', isSortable: true },
        ];
        w.data = f.rows();
        f.render({
            columnDefs: w.columns,
            rowData: w.data,
            getRowId: (row: { id: string }): string => row.id,
            ...(extra ? (JSON.parse(extra) as object) : {}),
        });
    }, extra);
}

test('mounts one grid, exposes it through the ref and destroys it on unmount', async ({ page }) => {
    await renderBase(page);
    await expect(cell(page, 0, 'name')).toHaveText('Name 0');
    const state = await page.evaluate(() => {
        const grid = window.reactAdapter.handle.current as { getState(): { sort: unknown } };
        return grid.getState().sort;
    });
    expect(state).toEqual([]);
    await expect(page.locator('#app .grid-container')).toHaveCount(1);
    await page.evaluate(() => window.reactAdapter.unmount());
    await expect(page.locator('#app .grid-container')).toHaveCount(0);
    expect(await page.evaluate(() => window.reactAdapter.handle.current)).toBeNull();
});

test('prop changes reach the live grid without a remount', async ({ page }) => {
    await renderBase(page);
    const result = await page.evaluate(() => {
        const f = window.reactAdapter;
        const w = window as unknown as Record<string, unknown>;
        const grid = f.handle.current as {
            setColumnWidth(id: string, width: number): void;
            getColumnState(): { columns: { colId: string; width: number }[] };
        };
        const container = document.querySelector('#app .grid-container');
        grid.setColumnWidth('name', 230);
        const columns = w.columns as object[];
        f.render({
            columnDefs: [{ ...columns[0], name: 'Customer' }, columns[1]],
            rowData: f.rows(3, 1),
            getRowId: (row: { id: string }): string => row.id,
            theme: 'dark',
        });
        return {
            same:
                f.handle.current === grid &&
                document.querySelector('#app .grid-container') === container,
            width: grid.getColumnState().columns.find((item) => item.colId === 'name')!.width,
        };
    });
    expect(result).toEqual({ same: true, width: 230 });
    await expect(header(page, 'Customer')).toBeVisible();
    await expect(page.locator('#app .grid-row[data-row-index]')).toHaveCount(3);
    await expect(cell(page, 0, 'score')).toHaveText('10');
    await expect(page.locator('#app .grid-container')).toHaveClass(/next-grid-theme-dark/);
});

test('a rowHeight prop change resizes the rows of the live grid without a remount', async ({
    page,
}) => {
    await renderBase(page, JSON.stringify({ rowHeight: 30 }));
    const row = page.locator('#app .grid-row[data-row-index="0"]');
    await expect.poll(async () => (await row.boundingBox())?.height).toBe(30);
    const same = await page.evaluate(() => {
        const f = window.reactAdapter;
        const w = window as unknown as Record<string, unknown>;
        const grid = f.handle.current;
        const container = document.querySelector('#app .grid-container');
        f.render({
            columnDefs: w.columns,
            rowData: w.data,
            getRowId: (row: { id: string }): string => row.id,
            rowHeight: 44,
        });
        return (
            f.handle.current === grid &&
            document.querySelector('#app .grid-container') === container
        );
    });
    expect(same).toBe(true);
    await expect.poll(async () => (await row.boundingBox())?.height).toBe(44);
});

test('smaller rows and more pinned rows in one render fit the new height, and back', async ({
    page,
}) => {
    const result = await page.evaluate(() => {
        const f = window.reactAdapter;
        const w = window as unknown as Record<string, unknown>;
        w.columns = [
            { colId: 'name', key: 'name', name: 'Name' },
            { colId: 'score', key: 'score', name: 'Score' },
        ];
        // Four pins take 200 px at 50 px, beyond the body's room beside its minimum height.
        const pins = f.rows(4, 100).map((data) => ({ id: `pin-${data.id}`, data }));
        const props = (rowHeight: number, top: unknown[]): Record<string, unknown> => ({
            columnDefs: w.columns,
            rowData: f.rows(20),
            getRowId: (row: { id: string }): string => row.id,
            rowHeight,
            pinnedRows: { top },
        });
        f.render(props(50, []));
        const grid = f.handle.current as {
            getRowHeight(): number;
            getPinnedRows(area: string): unknown[];
        };
        const run = (
            rowHeight: number,
            top: unknown[],
        ): { error: string | null; height: number; pins: number } => {
            // React reports an error thrown by the update and unmounts the tree.
            let error: string | null = null;
            const onError = (event: ErrorEvent): void => {
                error = event.message;
                event.preventDefault();
            };
            window.addEventListener('error', onError);
            try {
                f.render(props(rowHeight, top));
            } catch (cause) {
                error = (cause as Error).message;
            } finally {
                window.removeEventListener('error', onError);
            }
            if (f.handle.current !== grid) return { error, height: 0, pins: 0 };
            return {
                error,
                height: grid.getRowHeight(),
                pins: grid.getPinnedRows('top').length,
            };
        };
        const smaller = run(24, pins);
        // Back to 50 px with three pins: larger rows are never refused, the fourth pin goes.
        const larger = run(50, pins.slice(0, 3));
        return { smaller, larger };
    });
    expect(result).toEqual({
        smaller: { error: null, height: 24, pins: 4 },
        larger: { error: null, height: 50, pins: 3 },
    });
    const pinned = page.locator(
        '#app .grid-pinned-rows-top .grid-pinned-rows-center-content [role=row]',
    );
    await expect
        .poll(() =>
            pinned.evaluateAll((rows) =>
                rows
                    .filter((row) => (row as HTMLElement).style.display !== 'none')
                    .map((row) => row.getBoundingClientRect().height),
            ),
        )
        .toEqual([50, 50, 50]);
});

test('smaller rows and grouping with pinned totals in one render fit the new height', async ({
    page,
}) => {
    const result = await page.evaluate(() => {
        const f = window.reactAdapter;
        const w = window as unknown as Record<string, unknown>;
        w.columns = [
            { colId: 'team', key: 'team', name: 'Team' },
            { colId: 'score', key: 'score', name: 'Score' },
        ];
        const rowData = f.rows(20).map((row, index) => ({ ...row, team: index % 2 ? 'A' : 'B' }));
        // One supplied pin plus two group totals and the grand total: four rows at the top take
        // 200 px at 50 px, beyond the body's room beside its minimum height.
        const pin = { id: 'pin', data: { ...f.rows(1, 100)[0], team: 'P' } };
        const base = {
            columnDefs: w.columns,
            rowData,
            getRowId: (row: { id: string }): string => row.id,
            pinnedRows: { top: [pin] },
            pinnedTotals: { group: 'top', grand: 'top', placement: 'copy' },
            modules: f.groupingModules,
        };
        f.render({ ...base, rowHeight: 50 });
        const grid = f.handle.current as { getRowHeight(): number };
        let error: string | null = null;
        const onError = (event: ErrorEvent): void => {
            error = event.message;
            event.preventDefault();
        };
        window.addEventListener('error', onError);
        try {
            f.render({
                ...base,
                rowHeight: 20,
                rowGrouping: { columns: ['team'] },
                defaultExpandedDepth: 'all',
                grandTotal: true,
                groupTotals: true,
            });
        } catch (cause) {
            error = (cause as Error).message;
        } finally {
            window.removeEventListener('error', onError);
        }
        return {
            error,
            same: f.handle.current === grid,
            height: f.handle.current === grid ? grid.getRowHeight() : 0,
        };
    });
    expect(result).toEqual({ error: null, same: true, height: 20 });
    const pinned = page.locator(
        '#app .grid-pinned-rows-top .grid-pinned-rows-center-content [role=row]',
    );
    await expect
        .poll(() =>
            pinned.evaluateAll(
                (rows) =>
                    rows.filter((row) => (row as HTMLElement).style.display !== 'none').length,
            ),
        )
        .toBe(4);
});

test('a rowHeight prop deferred by an event and rolled back is applied again', async ({ page }) => {
    const result = await page.evaluate(async () => {
        const f = window.reactAdapter;
        const w = window as unknown as Record<string, unknown>;
        w.columns = [
            { colId: 'name', key: 'name', name: 'Name' },
            { colId: 'score', key: 'score', name: 'Score' },
        ];
        const frames = (): Promise<void> =>
            new Promise((resolve) =>
                requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
            );
        let fail = false;
        let rendered = false;
        const rowData = f.rows();
        const props = (rowHeight: number): Record<string, unknown> => ({
            columnDefs: w.columns,
            rowData,
            getRowId: (row: { id: string }): string => row.id,
            rowHeight,
            variableRowHeights: {
                getHeight: (): undefined => {
                    if (!fail) return undefined;
                    fail = false;
                    throw new Error('height callback failed once');
                },
            },
            onFocusChanged: (): void => {
                if (rendered) return;
                rendered = true;
                // The grid is dispatching an event: the new height waits for the next frame,
                // whose height callback throws, so the grid stays at 26 px.
                fail = true;
                f.render(props(40));
                w.deferred = (f.handle.current as { getRowHeight(): number }).getRowHeight();
            },
        });
        const errors: string[] = [];
        const onError = (event: ErrorEvent): void => {
            errors.push(event.message);
            event.preventDefault();
        };
        window.addEventListener('error', onError);
        f.render(props(26));
        await frames();
        const grid = f.handle.current as {
            getRowHeight(): number;
            setFocusedCell(cell: unknown, options: unknown): void;
        };
        grid.setFocusedCell({ row: { displayIndex: 1 }, colId: 'name' }, { focusDom: false });
        await frames();
        await frames();
        window.removeEventListener('error', onError);
        const afterFailure = grid.getRowHeight();
        // The same props again, now that the callback no longer throws.
        f.render(props(40));
        await frames();
        return {
            errors,
            deferred: w.deferred,
            afterFailure,
            retried: grid.getRowHeight(),
            same: f.handle.current === grid,
        };
    });
    expect(result.errors.some((message) => message.includes('height callback failed once'))).toBe(
        true,
    );
    expect(result).toMatchObject({ deferred: 26, afterFailure: 26, retried: 40, same: true });
    await expect
        .poll(
            async () =>
                (await page.locator('#app .grid-row[data-row-index="0"]').boundingBox())?.height,
        )
        .toBe(40);
});

test('a density prop deferred by an event and rolled back is applied again', async ({ page }) => {
    const result = await page.evaluate(async () => {
        const f = window.reactAdapter;
        const w = window as unknown as Record<string, unknown>;
        w.columns = [
            { colId: 'name', key: 'name', name: 'Name' },
            { colId: 'score', key: 'score', name: 'Score' },
        ];
        const frames = (): Promise<void> =>
            new Promise((resolve) =>
                requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
            );
        let fail = false;
        let rendered = false;
        const rowData = f.rows();
        const props = (density: string): Record<string, unknown> => ({
            columnDefs: w.columns,
            rowData,
            getRowId: (row: { id: string }): string => row.id,
            density,
            variableRowHeights: {
                getHeight: (): undefined => {
                    if (!fail) return undefined;
                    fail = false;
                    throw new Error('height callback failed once');
                },
            },
            onFocusChanged: (): void => {
                if (rendered) return;
                rendered = true;
                // The grid is dispatching an event: the density's layout waits for the next
                // frame, whose height callback throws, so the grid returns to the default.
                fail = true;
                f.render(props('compact'));
                w.pending = (f.handle.current as { isSizingPending(): boolean }).isSizingPending();
            },
        });
        const errors: string[] = [];
        const onError = (event: ErrorEvent): void => {
            errors.push(event.message);
            event.preventDefault();
        };
        window.addEventListener('error', onError);
        f.render(props('default'));
        await frames();
        const grid = f.handle.current as {
            getDensity(): string;
            getRowHeight(): number;
            setFocusedCell(cell: unknown, options: unknown): void;
        };
        grid.setFocusedCell({ row: { displayIndex: 1 }, colId: 'name' }, { focusDom: false });
        await frames();
        await frames();
        window.removeEventListener('error', onError);
        const afterFailure = { density: grid.getDensity(), height: grid.getRowHeight() };
        // The same props again, now that the callback no longer throws.
        f.render(props('compact'));
        await frames();
        return {
            errors,
            pending: w.pending,
            afterFailure,
            retried: { density: grid.getDensity(), height: grid.getRowHeight() },
            same: f.handle.current === grid,
        };
    });
    expect(result.errors.some((message) => message.includes('height callback failed once'))).toBe(
        true,
    );
    expect(result).toMatchObject({
        pending: true,
        afterFailure: { density: 'default', height: 26 },
        retried: { density: 'compact', height: 22 },
        same: true,
    });
});

test('event props call the latest callback', async ({ page }) => {
    await renderBase(page);
    const calls = await page.evaluate(() => {
        const f = window.reactAdapter;
        const w = window as unknown as Record<string, unknown>;
        const calls: string[] = [];
        const base = {
            columnDefs: w.columns,
            rowData: w.data,
            getRowId: (row: { id: string }): string => row.id,
        };
        const grid = f.handle.current as { setSortModel(model: unknown): void };
        // Added after the grid exists.
        f.render({ ...base, onSortChanged: () => calls.push('first') });
        grid.setSortModel([{ colId: 'name', direction: 'asc' }]);
        f.render({ ...base, onSortChanged: () => calls.push('second') });
        grid.setSortModel([{ colId: 'name', direction: 'desc' }]);
        f.render(base);
        grid.setSortModel([]);
        return calls;
    });
    expect(calls).toEqual(['first', 'second']);
});

test('a construction-only prop change warns once and keeps the grid', async ({ page }) => {
    await renderBase(page);
    const warnings: string[] = [];
    page.on('console', (message) => {
        if (message.type() === 'warning') warnings.push(message.text());
    });
    const same = await page.evaluate(() => {
        const f = window.reactAdapter;
        const w = window as unknown as Record<string, unknown>;
        const grid = f.handle.current;
        for (const overscan of [4, 6])
            f.render({
                columnDefs: w.columns,
                rowData: w.data,
                getRowId: (row: { id: string }): string => row.id,
                rowOverscan: overscan,
            });
        return f.handle.current === grid;
    });
    expect(same).toBe(true);
    await expect.poll(() => warnings.length).toBe(1);
    expect(warnings[0]).toContain('"rowOverscan"');
    // Inline literals equal to the previous ones are no change.
    await page.evaluate(() => {
        const f = window.reactAdapter;
        const w = window as unknown as Record<string, unknown>;
        for (let index = 0; index < 2; index++)
            f.render({
                columnDefs: w.columns,
                rowData: w.data,
                getRowId: (row: { id: string }): string => row.id,
                rowOverscan: 6,
                rowSelection: { mode: 'multiple' },
            });
    });
    await page.waitForTimeout(100);
    expect(warnings.filter((text) => text.includes('rowSelection'))).toHaveLength(1);
});

test('component renderers keep the application context and follow the rows', async ({ page }) => {
    await page.evaluate(() => {
        const f = window.reactAdapter;
        f.render(
            {
                columnDefs: [
                    { colId: 'name', key: 'name' },
                    { colId: 'score', key: 'score', cellRenderer: f.badge },
                ],
                rowData: f.rows(3),
                getRowId: (row: { id: string }): string => row.id,
            },
            { theme: 'ocean' },
        );
    });
    const badge = cell(page, 1, 'score').locator('.badge');
    await expect(badge).toHaveText('10');
    await expect(badge).toHaveAttribute('data-theme', 'ocean');
    const mounted = await page.evaluate(() => window.reactAdapter.counts.mounted);
    expect(mounted).toBe(3);
    // A row transaction updates the mounted components in place.
    await page.evaluate(() => {
        const grid = window.reactAdapter.handle.current as {
            applyRowTransaction(transaction: unknown): unknown;
        };
        grid.applyRowTransaction({
            update: [{ rowId: 'r1', data: { id: 'r1', name: 'Name 1', score: 60 } }],
        });
    });
    await expect(badge).toHaveText('60');
    let after = await page.evaluate(() => window.reactAdapter.counts);
    expect([after.mounted, after.unmounted]).toEqual([3, 0]);
    // New `rowData` starts a new data epoch: the core recreates its renderers.
    await page.evaluate(() => {
        const f = window.reactAdapter;
        f.render(
            {
                columnDefs: [
                    { colId: 'name', key: 'name' },
                    { colId: 'score', key: 'score', cellRenderer: f.badge },
                ],
                rowData: f.rows(3, 5),
                getRowId: (row: { id: string }): string => row.id,
            },
            { theme: 'ocean' },
        );
    });
    await expect(badge).toHaveText('60');
    await expect(cell(page, 2, 'score').locator('.badge')).toHaveText('70');
    after = await page.evaluate(() => window.reactAdapter.counts);
    expect(after.mounted - after.unmounted).toBe(3);
    await page.evaluate(() => window.reactAdapter.unmount());
    after = await page.evaluate(() => window.reactAdapter.counts);
    expect(after.mounted).toBe(after.unmounted);
});

test('component renderers stay bounded by the visible cells', async ({ page }) => {
    await page.evaluate(() => {
        const f = window.reactAdapter;
        f.render({
            columnDefs: [{ colId: 'score', key: 'score', cellRenderer: f.badge }],
            rowData: f.rows(2000),
            getRowId: (row: { id: string }): string => row.id,
        });
    });
    await expect(cell(page, 0, 'score').locator('.badge')).toHaveText('0');
    const viewport = page.locator('#app .grid-body-viewport');
    for (const top of [5000, 20000, 40000]) {
        await viewport.evaluate((node, top) => (node.scrollTop = top), top);
        await page.waitForTimeout(50);
    }
    const counts = await page.evaluate(() => window.reactAdapter.counts);
    const live = counts.mounted - counts.unmounted;
    const cells = await page.locator('#app .badge').count();
    expect(live).toBe(cells);
    expect(live).toBeLessThan(60);
});

test('a component editor gets focus and commits its value', async ({ page }) => {
    await page.evaluate(() => {
        const f = window.reactAdapter;
        const w = window as unknown as Record<string, unknown>;
        w.data = f.rows(3);
        f.render({
            columnDefs: [
                { colId: 'name', key: 'name' },
                {
                    colId: 'score',
                    key: 'score',
                    isEditable: true,
                    cellEditor: f.scoreEditor,
                },
            ],
            rowData: w.data,
            getRowId: (row: { id: string }): string => row.id,
        });
        (f.handle.current as { startEditing(cell: unknown): boolean }).startEditing({
            row: { displayIndex: 1 },
            colId: 'score',
        });
    });
    const input = page.locator('#app .score-editor');
    await expect(input).toBeFocused();
    await input.fill('77');
    await input.press('Enter');
    await expect(input).toHaveCount(0);
    await expect(cell(page, 1, 'score')).toHaveText('77');
    expect(await page.evaluate(() => window.reactAdapter.counts.editors)).toBe(0);
    // The component can commit by itself.
    await page.evaluate(() =>
        (
            window.reactAdapter.handle.current as { startEditing(cell: unknown): boolean }
        ).startEditing({ row: { displayIndex: 2 }, colId: 'score' }),
    );
    await expect(input).toBeFocused();
    await input.fill('5');
    await input.press('F2');
    await expect(cell(page, 2, 'score')).toHaveText('5');
    await expect(input).toHaveCount(0);
});

test('StrictMode leaves one grid and balanced renderer lifecycles', async ({ page }) => {
    await page.evaluate(() => {
        const f = window.reactAdapter;
        f.render(
            {
                columnDefs: [{ colId: 'score', key: 'score', cellRenderer: f.badge }],
                rowData: f.rows(3),
                getRowId: (row: { id: string }): string => row.id,
            },
            { strict: true },
        );
    });
    await expect(page.locator('#app .grid-container')).toHaveCount(1);
    await expect(page.locator('#app .badge')).toHaveCount(3);
    const counts = await page.evaluate(() => window.reactAdapter.counts);
    expect(counts.mounted - counts.unmounted).toBe(3);
    await page.evaluate(() => window.reactAdapter.unmount());
    const after = await page.evaluate(() => window.reactAdapter.counts);
    expect(after.mounted).toBe(after.unmounted);
    await expect(page.locator('#app .grid-container')).toHaveCount(0);
});

test('server markup has no grid and hydrates without warnings', async ({ page }) => {
    const messages: string[] = [];
    page.on('console', (message) => {
        if (message.type() === 'error' || message.type() === 'warning')
            messages.push(message.text());
    });
    const html = await page.evaluate(() => {
        const f = window.reactAdapter;
        return f.hydrate({
            columnDefs: [{ colId: 'score', key: 'score', cellRenderer: f.badge }],
            rowData: f.rows(3),
            getRowId: (row: { id: string }): string => row.id,
        });
    });
    expect(html).not.toContain('grid-container');
    await expect(page.locator('#app .grid-container')).toHaveCount(1);
    await expect(page.locator('#app .badge')).toHaveCount(3);
    expect(messages).toEqual([]);
});
