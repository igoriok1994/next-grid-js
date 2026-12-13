import { expect, test, type Locator, type Page } from '@playwright/test';

/**
 * One scenario set for vanilla and the React, Vue and Svelte adapters (Phase 9 WP6 Stage B), on
 * the public entries: `src` by default, the installed archives under `npm run test:package`.
 * Every framework must give the same DOM, state and events.
 */

const FRAMEWORKS = ['vanilla', 'react', 'vue', 'svelte', 'angular'] as const;
const ADAPTERS = FRAMEWORKS.filter((name) => name !== 'vanilla');

test.beforeEach(async ({ page }) => {
    await page.goto('/adapters.html');
    await page.waitForFunction(() => Boolean(window.adapters));
});

const cell = (page: Page, row: number, colId: string): Locator =>
    page.locator(`#app .grid-row[data-row-index="${row}"] [data-column-id="${colId}"]`);

/** Mounts a grid with a component renderer on `score` and a component editor. */
async function mountBase(page: Page, framework: string, count = 5): Promise<void> {
    await page.evaluate(
        async ({ framework, count }) => {
            const f = window.adapters;
            const driver = f.drivers[framework]!;
            const w = window as unknown as Record<string, unknown>;
            w.events = [] as string[];
            w.columns = [
                { colId: 'name', key: 'name', name: 'Name', isSortable: true },
                {
                    colId: 'score',
                    key: 'score',
                    name: 'Score',
                    isEditable: true,
                    cellRenderer: driver.badge,
                    cellEditor: driver.editor,
                },
            ];
            w.props = {
                columnDefs: w.columns,
                rowData: f.rows(count),
                getRowId: (row: { id: string }): string => row.id,
                onSortChanged: (event: { type: string }): number =>
                    (w.events as string[]).push(event.type),
                onStateChanged: (event: { type: string }): number =>
                    (w.events as string[]).push(event.type),
            };
            await driver.mount(w.props as Record<string, unknown>, 'ocean');
            await f.settle();
        },
        { framework, count },
    );
}

for (const framework of FRAMEWORKS) {
    test.describe(framework, () => {
        test('renders, sorts and reports the same DOM, state and events', async ({ page }) => {
            await mountBase(page, framework);
            const badge = cell(page, 1, 'score').locator('.badge');
            await expect(badge).toHaveText('10');
            // Component renderers see the application context.
            await expect(badge).toHaveAttribute('data-theme', 'ocean');
            await page.locator('#app').getByRole('columnheader', { name: 'Name' }).click();
            await page.locator('#app').getByRole('columnheader', { name: 'Name' }).click();
            await expect(cell(page, 0, 'name')).toHaveText('Name 4');
            await expect(cell(page, 0, 'score').locator('.badge')).toHaveText('40');
            const result = await page.evaluate(async (framework) => {
                const f = window.adapters;
                await f.settle();
                const grid = f.drivers[framework]!.grid()!;
                return {
                    sort: grid.getState().sort,
                    events: (window as unknown as { events: string[] }).events,
                    names: [...document.querySelectorAll('#app [data-column-id="name"]')]
                        .filter((node) => node.closest('.grid-row'))
                        .map((node) => node.textContent),
                    containers: document.querySelectorAll('#app .grid-container').length,
                    live: f.counts.mounted - f.counts.unmounted,
                };
            }, framework);
            expect(result.sort).toEqual([{ colId: 'name', direction: 'desc' }]);
            expect(result.events).toEqual([
                'sortChanged',
                'stateChanged',
                'sortChanged',
                'stateChanged',
            ]);
            expect(new Set(result.names)).toEqual(
                new Set(['Name 4', 'Name 3', 'Name 2', 'Name 1', 'Name 0']),
            );
            expect(result.containers).toBe(1);
            expect(result.live).toBe(5);
        });

        test('a component editor gets focus and commits', async ({ page }) => {
            await mountBase(page, framework);
            const input = page.locator('#app .score-editor');
            const start = (row: number): Promise<unknown> =>
                page.evaluate(
                    ({ framework, row }) =>
                        window.adapters.drivers[framework]!.grid()!.startEditing({
                            row: { displayIndex: row },
                            colId: 'score',
                        }),
                    { framework, row },
                );
            await start(1);
            await expect(input).toBeFocused();
            // The hidden field before it gets neither focus nor the column name.
            await expect(input).toHaveAttribute('aria-label', /.+/);
            await expect(
                page.locator('#app .grid-editor input[type="hidden"][aria-label]'),
            ).toHaveCount(0);
            await input.fill('77');
            await input.press('Enter');
            await expect(input).toHaveCount(0);
            await expect(cell(page, 1, 'score').locator('.badge')).toHaveText('77');
            // The component commits by itself.
            await start(2);
            await expect(input).toBeFocused();
            await input.fill('5');
            await input.press('F2');
            await expect(input).toHaveCount(0);
            await expect(cell(page, 2, 'score').locator('.badge')).toHaveText('5');
            await expect.poll(() => page.evaluate(() => window.adapters.counts.editors)).toBe(0);
        });

        test('component renderers follow row updates and stay bounded', async ({ page }) => {
            await mountBase(page, framework, 2000);
            await expect(cell(page, 1, 'score').locator('.badge')).toHaveText('10');
            const before = await page.evaluate(() => ({ ...window.adapters.counts }));
            await page.evaluate((framework) => {
                window.adapters.drivers[framework]!.grid()!.applyRowTransaction({
                    update: [{ rowId: 'r1', data: { id: 'r1', name: 'Name 1', score: 60 } }],
                });
            }, framework);
            await expect(cell(page, 1, 'score').locator('.badge')).toHaveText('60');
            const after = await page.evaluate(() => ({ ...window.adapters.counts }));
            expect(after.mounted).toBe(before.mounted);
            const viewport = page.locator('#app .grid-body-viewport');
            for (const top of [5000, 20000, 40000]) {
                await viewport.evaluate((node, top) => (node.scrollTop = top), top);
                await page.waitForTimeout(50);
            }
            await page.evaluate(() => window.adapters.settle());
            const counts = await page.evaluate(() => window.adapters.counts);
            const badges = await page.locator('#app .badge').count();
            expect(counts.mounted - counts.unmounted).toBe(badges);
            expect(badges).toBeLessThan(60);
        });

        test('mount and unmount cycles leave nothing behind', async ({ page }) => {
            const result = await page.evaluate(async (framework) => {
                const f = window.adapters;
                const driver = f.drivers[framework]!;
                const snapshot = (): Record<string, number> => ({
                    ...f.live,
                    containers: document.querySelectorAll('.grid-container').length,
                    cells: document.querySelectorAll('[class^="next-grid-"][class$="-cell"]')
                        .length,
                    components: f.counts.mounted - f.counts.unmounted,
                    app: document.querySelector('#app')!.childElementCount,
                });
                const props = (): Record<string, unknown> => ({
                    columnDefs: [
                        { colId: 'name', key: 'name' },
                        { colId: 'score', key: 'score', cellRenderer: driver.badge },
                    ],
                    rowData: f.rows(20),
                    getRowId: (row: { id: string }): string => row.id,
                    onSortChanged: () => undefined,
                });
                // One cycle first: frameworks set up their own listeners once.
                await driver.mount(props());
                await f.settle();
                await driver.unmount();
                await f.settle();
                const start = snapshot();
                for (let cycle = 0; cycle < 10; cycle++) {
                    await driver.mount(props());
                    await f.settle();
                    await driver.unmount();
                    await f.settle();
                }
                return { start, end: snapshot() };
            }, framework);
            expect(result.end).toEqual(result.start);
            expect(result.end.containers).toBe(0);
            expect(result.end.components).toBe(0);
        });
    });
}

for (const framework of ADAPTERS) {
    test.describe(`${framework} editors`, () => {
        test('controls of an ended edit do not touch the next one', async ({ page }) => {
            await mountBase(page, framework);
            const start = (row: number): Promise<unknown> =>
                page.evaluate(
                    ({ framework, row }) =>
                        window.adapters.drivers[framework]!.grid()!.startEditing({
                            row: { displayIndex: row },
                            colId: 'score',
                        }),
                    { framework, row },
                );
            const input = page.locator('#app .score-editor');
            await start(1);
            await expect(input).toBeFocused();
            const session = await page.evaluate((framework) => {
                const f = window.adapters;
                const w = window as unknown as Record<string, unknown>;
                // Kept as asynchronous validation would keep them.
                w.stale = f.editorControls.latest;
                f.editorControls.latest!.setValue(77);
                f.drivers[framework]!.grid()!.cancelEditing();
                return f.drivers[framework]!.grid()!.getEditSession();
            }, framework);
            expect(session).toBeNull();
            await start(2);
            await expect(input).toBeFocused();
            const after = await page.evaluate((framework) => {
                const stale = (window as unknown as { stale: { commit(): void; cancel(): void } })
                    .stale;
                stale.commit();
                stale.cancel();
                return window.adapters.drivers[framework]!.grid()!.getEditSession()?.rowId;
            }, framework);
            // The second edit is still open, and neither row changed.
            expect(after).toBe('r2');
            await expect(cell(page, 1, 'score').locator('.badge')).toHaveText('10');
            await expect(cell(page, 2, 'score').locator('.badge')).toHaveText('20');
            await input.press('Escape');
            await expect(input).toHaveCount(0);
        });
    });

    test.describe(`${framework} props`, () => {
        test('the reorder handle prop switches and resets on the live grid', async ({ page }) => {
            const result = await page.evaluate(async (framework) => {
                const f = window.adapters;
                const driver = f.drivers[framework]!;
                const props = {
                    columnDefs: [{ key: 'name', name: 'Name' }],
                    rowData: f.rows(3),
                };
                await driver.mount({ ...props, reorderHandle: 'hover' });
                await f.settle();
                const grid = driver.grid();
                const container = document.querySelector('#app .grid-container')!;
                const isHoverMode = (): boolean =>
                    container.classList.contains('grid-reorder-handle-hover');
                const modes = [isHoverMode()];
                for (const next of [
                    { ...props, reorderHandle: 'always' },
                    { ...props, reorderHandle: 'hover' },
                    props,
                ]) {
                    await driver.update(next);
                    await f.settle();
                    modes.push(isHoverMode());
                }
                return {
                    modes,
                    same:
                        driver.grid() === grid &&
                        document.querySelector('#app .grid-container') === container,
                };
            }, framework);
            expect(result).toEqual({ modes: [true, false, true, false], same: true });
        });

        test('prop changes reach the live grid without a remount', async ({ page }) => {
            await mountBase(page, framework);
            const result = await page.evaluate(async (framework) => {
                const f = window.adapters;
                const driver = f.drivers[framework]!;
                const w = window as unknown as Record<string, unknown>;
                const grid = driver.grid()!;
                const container = document.querySelector('#app .grid-container');
                grid.setColumnWidth('name', 230);
                const columns = w.columns as Record<string, unknown>[];
                await driver.update({
                    ...(w.props as object),
                    columnDefs: [{ ...columns[0], name: 'Customer' }, columns[1]],
                    rowData: f.rows(3, 1),
                    theme: 'dark',
                });
                await f.settle();
                return {
                    same:
                        driver.grid() === grid &&
                        document.querySelector('#app .grid-container') === container,
                    width: grid
                        .getColumnState()
                        .columns.find((item: { colId: string }) => item.colId === 'name')!.width,
                };
            }, framework);
            expect(result).toEqual({ same: true, width: 230 });
            await expect(
                page.locator('#app').getByRole('columnheader', { name: 'Customer' }),
            ).toBeVisible();
            await expect(page.locator('#app .grid-row[data-row-index]')).toHaveCount(3);
            await expect(cell(page, 0, 'score').locator('.badge')).toHaveText('10');
            await expect(page.locator('#app .grid-container')).toHaveClass(/next-grid-theme-dark/);
        });

        test('event props call the latest callback', async ({ page }) => {
            await mountBase(page, framework);
            const calls = await page.evaluate(async (framework) => {
                const f = window.adapters;
                const driver = f.drivers[framework]!;
                const w = window as unknown as Record<string, unknown>;
                const calls: string[] = [];
                const grid = driver.grid()!;
                const base = { ...(w.props as object), onSortChanged: undefined };
                await driver.update({ ...base, onFilterChanged: () => calls.push('filter') });
                await driver.update({ ...base, onSortChanged: () => calls.push('first') });
                grid.setSortModel([{ colId: 'name', direction: 'asc' }]);
                await driver.update({ ...base, onSortChanged: () => calls.push('second') });
                grid.setSortModel([{ colId: 'name', direction: 'desc' }]);
                await driver.update(base);
                grid.setSortModel([]);
                return calls;
            }, framework);
            expect(calls).toEqual(['first', 'second']);
        });

        test('a construction-only change warns once and keeps the grid', async ({ page }) => {
            await mountBase(page, framework);
            const warnings: string[] = [];
            page.on('console', (message) => {
                if (message.type() === 'warning' && message.text().includes('next-grid-'))
                    warnings.push(message.text());
            });
            const same = await page.evaluate(async (framework) => {
                const f = window.adapters;
                const driver = f.drivers[framework]!;
                const w = window as unknown as Record<string, unknown>;
                const grid = driver.grid();
                for (const rowOverscan of [2, 6, 6])
                    await driver.update({
                        ...(w.props as object),
                        // An inline callback and an equal literal are no change.
                        getRowId: (row: { id: string }): string => row.id,
                        rowSelection: undefined,
                        cellSelection: { mode: 'range' },
                        rowOverscan,
                    });
                return driver.grid() === grid;
            }, framework);
            expect(same).toBe(true);
            await expect.poll(() => warnings.length).toBe(2);
            expect(warnings.some((text) => text.includes('"rowOverscan"'))).toBe(true);
            expect(warnings.some((text) => text.includes('"cellSelection"'))).toBe(true);
        });

        test('callbacks inside option objects call the latest one without warnings', async ({
            page,
        }) => {
            const warnings: string[] = [];
            page.on('console', (message) => {
                if (message.type() === 'warning' && message.text().includes('next-grid-'))
                    warnings.push(message.text());
            });
            await page.evaluate(async (framework) => {
                const f = window.adapters;
                const driver = f.drivers[framework]!;
                const props = (name: string): Record<string, unknown> => ({
                    columnDefs: [{ colId: 'name', key: 'name', name: 'Name' }],
                    rowData: f.rows(3),
                    getRowId: (row: { id: string }): string => row.id,
                    // A new inline object with a new closure on every render.
                    columnMenu: { getItems: () => [{ name, action: (): void => {} }] },
                });
                await driver.mount(props('First'));
                await driver.update(props('Second'));
                await driver.update(props('Third'));
            }, framework);
            await page.locator('#app [data-column-id="name"] [aria-haspopup="menu"]').click();
            await expect(page.getByRole('menuitem', { name: 'Third' })).toBeVisible();
            await expect(page.getByRole('menuitem', { name: 'First' })).toHaveCount(0);
            expect(warnings).toEqual([]);
        });

        test('a new localeText function warns like a new dictionary', async ({ page }) => {
            const warnings: string[] = [];
            page.on('console', (message) => {
                if (message.type() === 'warning' && message.text().includes('next-grid-'))
                    warnings.push(message.text());
            });
            await page.evaluate(async (framework) => {
                const f = window.adapters;
                const driver = f.drivers[framework]!;
                const props = (): Record<string, unknown> => ({
                    columnDefs: [{ colId: 'name', key: 'name', name: 'Name' }],
                    rowData: f.rows(3),
                    getRowId: (row: { id: string }): string => row.id,
                    localeText: (): undefined => undefined,
                });
                await driver.mount(props());
                await driver.update(props());
            }, framework);
            await expect.poll(() => warnings.length).toBe(1);
            expect(warnings[0]).toContain('"localeText"');
        });
    });
}

test('svelte: the action destroys its grid when onGrid throws', async ({ page }) => {
    const result = await page.evaluate(() => window.adapters.svelteActionWithThrowingOnGrid());
    expect(result).toEqual({ error: 'onGrid failed', gridsLeft: 0 });
});

test('svelte: the onGrid that received the grid gets null when it is destroyed', async ({
    page,
}) => {
    const result = await page.evaluate(() => window.adapters.svelteActionWithReplacedOnGrid());
    expect(result).toEqual({ first: ['grid', 'null'], second: [] });
});

test('vue: reactive values nested in a prop reach the grid unwrapped', async ({ page }) => {
    expect(await page.evaluate(() => window.adapters.vueNestedReactive())).toBe(false);
});

test('react: a callback ref gets the grid once and null at the unmount', async ({ page }) => {
    const result = await page.evaluate(() => window.adapters.reactCallbackRef());
    expect(result).toEqual(['grid', 'null']);
});

test('svelte: onGrid is read once', async ({ page }) => {
    const result = await page.evaluate(() => window.adapters.svelteActionWithOnGridGetter());
    expect(result).toEqual({ reads: 1, received: [['grid', 'null']] });
});

test('vue: server markup has no grid and hydrates without warnings', async ({ page }) => {
    const messages: string[] = [];
    page.on('console', (message) => {
        if (message.type() === 'error' || message.type() === 'warning')
            messages.push(message.text());
    });
    const html = await page.evaluate(async () => {
        const f = window.adapters;
        const html = await f.hydrateVue({
            columnDefs: [{ colId: 'score', key: 'score', cellRenderer: f.drivers.vue!.badge }],
            rowData: f.rows(3),
            getRowId: (row: { id: string }): string => row.id,
        });
        await f.settle();
        return html;
    });
    expect(html).not.toContain('grid-container');
    await expect(page.locator('#app .grid-container')).toHaveCount(1);
    await expect(page.locator('#app .badge')).toHaveCount(3);
    expect(await page.evaluate(() => Boolean(window.adapters.drivers.vue!.grid()))).toBe(true);
    await page.evaluate(() => window.adapters.drivers.vue!.unmount());
    await expect(page.locator('#app .grid-container')).toHaveCount(0);
    expect(messages).toEqual([]);
});

test('vue: pinned rows changed in place in reactive state reach the grid', async ({ page }) => {
    expect(await page.evaluate(() => window.adapters.vueMutatedReactive())).toEqual([1, 2]);
});

test('svelte: pinned rows changed in place in deep state reach the grid', async ({ page }) => {
    expect(await page.evaluate(() => window.adapters.svelteMutatedState())).toEqual([1, 2]);
});
