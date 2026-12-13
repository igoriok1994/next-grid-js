import { expect, test, type Locator, type Page } from '@playwright/test';

/**
 * Replacing column definitions at runtime with `setColumnDefs` (Phase 9 WP6 Stage 0), on the
 * public package entries: `src` by default, the installed archive under `npm run test:package`.
 */

interface Fixture {
    events: string[];
    previousColumns: string[][];
    created: number;
    destroyed: number;
    requests: { sort: unknown; filters: unknown }[];
}

declare global {
    interface Window {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        defsGrid: any;
        defsFixture: Fixture;
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        defsColumns: Record<string, any>;
    }
}

test.beforeEach(async ({ page }) => {
    await page.goto('/package-entries.html');
    await page.waitForFunction(() => Boolean(window.nextGridPackage));
});

/** Rows r0..r3 with columns a, b (a value getter) and c (a counting renderer). */
async function mount(page: Page, options: Record<string, unknown> = {}): Promise<void> {
    await page.evaluate((options) => {
        const { Grid, CoreGrid } = window.nextGridPackage;
        const GridEntry = options.entry === 'core' ? CoreGrid : Grid;
        type Row = { id: string; a: string; b: number; c: string; team: string };
        const fixture: Fixture = {
            events: [],
            previousColumns: [],
            created: 0,
            destroyed: 0,
            requests: [],
        };
        const renderer = (params: {
            value: unknown;
        }): {
            element: HTMLElement;
            destroy(): void;
            update(next: { value: unknown }): boolean;
        } => {
            fixture.created++;
            const element = document.createElement('span');
            element.textContent = `[${String(params.value)}]`;
            return {
                element,
                destroy: (): void => void fixture.destroyed++,
                update: (next: { value: unknown }): boolean => {
                    element.textContent = `[${String(next.value)}]`;
                    return true;
                },
            };
        };
        const columns = {
            a: {
                colId: 'a',
                key: 'a',
                name: 'A',
                isEditable: true,
                isSortable: true,
            },
            b: {
                colId: 'b',
                name: 'B',
                isSortable: true,
                isFilterable: true,
                cellDataType: 'number',
                valueGetter: ({ data }: { data: Row }): number => data.b,
            },
            c: { colId: 'c', key: 'c', name: 'C', cellRenderer: renderer },
            renderer,
        };
        window.defsColumns = columns;
        window.defsFixture = fixture;
        const container = document.querySelector<HTMLElement>('#grid')!;
        const rows: Row[] = [0, 1, 2, 3].map((index) => ({
            id: `r${index}`,
            a: `a${index}`,
            b: index + 1,
            c: `c${index}`,
            team: index % 2 ? 'odd' : 'even',
        }));
        const remote = options.remote === true;
        const grid = new GridEntry<Row>({
            container,
            columnDefs: [columns.a, columns.b, columns.c],
            getRowId: (row: Row): string => row.id,
            cellSelection: { mode: 'range' },
            ...(remote
                ? {
                      rowModelType: 'infinite',
                      remoteOptions: {
                          initialRowCount: { kind: 'known', count: 4 },
                          blockSize: 4,
                          prefetchBlocks: 0,
                      },
                      datasource: {
                          getRows: (request: {
                              startRow: number;
                              sort: unknown;
                              filters: unknown;
                          }): Promise<unknown> => {
                              fixture.requests.push({
                                  sort: request.sort,
                                  filters: request.filters,
                              });
                              return Promise.resolve({
                                  startRow: request.startRow,
                                  rows,
                                  rowCount: { kind: 'known', count: 4 },
                              });
                          },
                      },
                  }
                : { rowData: rows }),
            ...(options.fullWidth
                ? {
                      // The first row is a full-width row.
                      getFullWidth: (params: { sourceIndex?: number }): boolean =>
                          params.sourceIndex === 0,
                      fullWidthRenderer: (): { element: HTMLElement; destroy(): void } => {
                          const element = document.createElement('div');
                          element.textContent = 'Full width';
                          return { element, destroy: (): void => {} };
                      },
                  }
                : {}),
            ...(options.grid as object),
        } as never);
        for (const type of [
            'columnStateChanged',
            'sortChanged',
            'filterChanged',
            'selectionChanged',
            'focusChanged',
            'stateChanged',
            'modelUpdated',
        ])
            grid.addEventListener(
                type as never,
                ((event: { previousColumns?: { columns: { colId: string }[] } }) => {
                    fixture.events.push(type);
                    if (event.previousColumns)
                        fixture.previousColumns.push(
                            event.previousColumns.columns.map((item) => item.colId),
                        );
                }) as never,
            );
        window.defsGrid = grid;
    }, options);
}

const cell = (page: Page, row: number, colId: string): Locator =>
    page.locator(`#grid .grid-row[data-row-index="${row}"] [data-column-id="${colId}"]`);

for (const entry of ['core', 'full']) {
    test(`a renamed column with a new value getter shows the new header and values in ${entry}`, async ({
        page,
    }) => {
        await mount(page, { entry });
        await expect(cell(page, 0, 'b')).toHaveText('1');
        const refused = await page.evaluate(() => {
            const { a, b, c } = window.defsColumns;
            const grid = window.defsGrid;
            const negated = {
                ...b,
                name: 'Negated',
                valueGetter: ({ data }: { data: { b: number } }): number => -data.b,
            };
            grid.setSortModel([{ colId: 'b', direction: 'asc' }]);
            const before = JSON.stringify([grid.getState(), grid.getColumnState()]);
            let error = '';
            try {
                // A sorted column cannot stop being sortable; the whole change is refused.
                grid.setColumnDefs([a, { ...negated, isSortable: false }, c]);
            } catch (caught) {
                error = (caught as Error).message;
            }
            const unchanged = JSON.stringify([grid.getState(), grid.getColumnState()]) === before;
            grid.setColumnDefs([a, negated, c]);
            return { error, unchanged };
        });
        expect(refused).toEqual({ error: 'Column "b" is not sortable', unchanged: true });
        await expect(page.getByRole('columnheader', { name: 'Negated' })).toBeVisible();
        // The sort runs on the new getter: the largest source value comes first.
        await expect(cell(page, 0, 'b')).toHaveText('-4');
        await expect(cell(page, 3, 'b')).toHaveText('-1');
        await expect(cell(page, 0, 'a')).toHaveText('a3');
    });
}

for (const { entry, remote } of [
    { entry: 'core', remote: false },
    { entry: 'full', remote: false },
    { entry: 'full', remote: true },
])
    test(`${entry} with a ${remote ? 'remote' : 'client'} model refuses definitions its sort or filter cannot keep`, async ({
        page,
    }) => {
        await mount(page, { entry, remote });
        const result = await page.evaluate((script) => {
            const attempt = eval(script) as (run: () => void) => string | null;
            const { a, b, c } = window.defsColumns;
            const grid = window.defsGrid;
            grid.setSortModel([{ colId: 'b', direction: 'asc' }]);
            grid.setFilterModel({ b: { type: 'number', operator: 'greaterThan', value: 1 } });
            const before = JSON.stringify([grid.getState(), grid.getColumnState()]);
            // Only display properties change, so no rows are reprocessed.
            const unsortable = attempt(() =>
                grid.setColumnDefs([a, { ...b, isSortable: false }, c]),
            );
            const unfilterable = attempt(() =>
                grid.setColumnDefs([a, { ...b, isFilterable: false }, c]),
            );
            const retyped = attempt(() =>
                grid.setColumnDefs([a, { ...b, cellDataType: 'text' }, c]),
            );
            const unchanged = JSON.stringify([grid.getState(), grid.getColumnState()]) === before;
            const roundTrip = attempt(() => grid.applyState(grid.getState()));
            return { unsortable, unfilterable, retyped, unchanged, roundTrip };
        }, attemptScript);
        expect(result).toEqual({
            unsortable: 'Column "b" is not sortable',
            unfilterable: 'Column "b" is not filterable',
            retyped: 'Column "b" requires a text filter model',
            unchanged: true,
            roundTrip: null,
        });
    });

for (const entry of ['core', 'full'])
    test(`${entry} restores staged column definitions and state when row refresh fails`, async ({
        page,
    }) => {
        await mount(page, { entry });
        const result = await page.evaluate(() => {
            const { a, c } = window.defsColumns;
            const grid = window.defsGrid;
            grid.setSortModel([{ colId: 'b', direction: 'desc' }]);
            grid.setFilterModel({ b: { type: 'number', operator: 'greaterThan', value: 1 } });
            grid.setCellRange(
                { row: { displayIndex: 0 }, colId: 'a' },
                { row: { displayIndex: 1 }, colId: 'b' },
            );
            window.defsFixture.events.length = 0;
            window.defsColumns.changedA = {
                ...a,
                name: 'Changed A',
                valueGetter: ({ data }: { data: { a: string } }): string => `new-${data.a}`,
            };
            const snapshot = (): unknown => [grid.getState(), grid.getColumnState()];
            const before = snapshot();
            const pipeline = Reflect.get(grid, 'commandPipeline');
            const host = Reflect.get(pipeline, 'commandHost') as { refreshRows(): void };
            const refreshRows = host.refreshRows;
            const failure = new Error('row refresh failed');
            let pruned: unknown;
            host.refreshRows = (): never => {
                const { sort, filters } = grid.getState();
                pruned = {
                    sort,
                    filters,
                    rangeColumns: grid.getSelectionState().ranges[0]?.colIds,
                };
                throw failure;
            };
            let thrown: unknown;
            try {
                grid.setColumnDefs([window.defsColumns.changedA, c]);
            } catch (error) {
                thrown = error;
            } finally {
                host.refreshRows = refreshRows;
            }
            return {
                before,
                after: snapshot(),
                pruned,
                originalError: thrown === failure,
                message: (thrown as Error | undefined)?.message,
                events: window.defsFixture.events,
            };
        });
        expect(result.pruned).toEqual({ sort: [], filters: {}, rangeColumns: ['a'] });
        expect(result.message).toBe('row refresh failed');
        expect(result.originalError).toBe(true);
        expect(result.after).toEqual(result.before);
        expect(result.events).toEqual([]);
        await expect(page.getByRole('columnheader', { name: 'A', exact: true })).toBeVisible();
        await expect(page.getByRole('columnheader', { name: 'B', exact: true })).toBeVisible();
        await expect(cell(page, 0, 'a')).toHaveText('a3');
        await expect(cell(page, 1, 'a')).toHaveText('a2');
        await expect(cell(page, 2, 'a')).toHaveText('a1');
        await expect(cell(page, 3, 'a')).toHaveCount(0);

        const retried = await page.evaluate(() => {
            const { changedA, c } = window.defsColumns;
            const grid = window.defsGrid;
            grid.setColumnDefs([changedA, c]);
            const { sort, filters } = grid.getState();
            return { sort, filters, rangeColumns: grid.getSelectionState().ranges[0]?.colIds };
        });
        expect(retried).toEqual({ sort: [], filters: {}, rangeColumns: ['a'] });
        await expect(page.getByRole('columnheader', { name: 'Changed A' })).toBeVisible();
        await expect(page.getByRole('columnheader', { name: 'B', exact: true })).toHaveCount(0);
        await expect(cell(page, 0, 'a')).toHaveText('new-a0');
        await expect(cell(page, 3, 'a')).toHaveText('new-a3');
    });

test('pivot refuses making its suspended sort column unsortable', async ({ page }) => {
    await mount(page);
    const result = await page.evaluate((script) => {
        const attempt = eval(script) as (run: () => void) => string | null;
        const { a, b, c } = window.defsColumns;
        const grid = window.defsGrid;
        const team = { colId: 'team', key: 'team', name: 'Team' };
        grid.setColumnDefs([a, b, c, team]);
        grid.setSortModel([{ colId: 'b', direction: 'asc' }]);
        grid.setPivot({
            pivotColumns: ['team'],
            rowGroupColumns: ['a'],
            measures: [{ measureId: 'sum-b', colId: 'b', aggFunc: 'sum' }],
        });
        return {
            unsortable: attempt(() =>
                grid.setColumnDefs([a, { ...b, isSortable: false }, c, team]),
            ),
            exit: attempt(() => grid.setPivot(false)),
            sort: grid.getState().sort,
        };
    }, attemptScript);
    expect(result).toEqual({
        unsortable: 'Column "b" is not sortable',
        exit: null,
        sort: [{ colId: 'b', direction: 'asc' }],
    });
});

test('in pivot, the suspended source width follows new bounds for the exit', async ({ page }) => {
    await mount(page);
    const result = await page.evaluate((script) => {
        const attempt = eval(script) as (run: () => void) => string | null;
        const { a, b, c } = window.defsColumns;
        const grid = window.defsGrid;
        const team = { colId: 'team', key: 'team', name: 'Team' };
        grid.setColumnDefs([a, b, c, team]);
        grid.setColumnWidth('c', 150);
        grid.setPivot({
            pivotColumns: ['team'],
            rowGroupColumns: ['a'],
            measures: [{ measureId: 'sum-b', colId: 'b', aggFunc: 'sum' }],
        });
        grid.setColumnDefs([a, b, { ...c, width: 350, minWidth: 350 }, team]);
        const suspended = grid
            .getState()
            .suspended.columns.columns.find((item: { colId: string }) => item.colId === 'c').width;
        const roundTrip = attempt(() => grid.applyState(grid.getState()));
        const exit = attempt(() => grid.setPivot(false));
        const width = grid
            .getColumnState()
            .columns.find((item: { colId: string }) => item.colId === 'c').width;
        return { suspended, roundTrip, exit, width };
    }, attemptScript);
    expect(result).toEqual({ suspended: 350, roundTrip: null, exit: null, width: 350 });
});

test('a kept width follows new minWidth and maxWidth', async ({ page }) => {
    await mount(page);
    const result = await page.evaluate((script) => {
        const attempt = eval(script) as (run: () => void) => string | null;
        const { a, b, c } = window.defsColumns;
        const grid = window.defsGrid;
        const width = (): number =>
            grid.getColumnState().columns.find((item: { colId: string }) => item.colId === 'a')
                .width;
        grid.setColumnWidth('a', 100);
        grid.setColumnDefs([{ ...a, width: 200, minWidth: 150 }, b, c]);
        const raised = width();
        const raisedTrip = attempt(() => grid.applyColumnState(grid.getColumnState()));
        grid.setColumnDefs([{ ...a, width: 60, minWidth: 40, maxWidth: 80 }, b, c]);
        const lowered = width();
        const loweredTrip = attempt(() => grid.applyState(grid.getState()));
        return { raised, raisedTrip, lowered, loweredTrip };
    }, attemptScript);
    expect(result).toEqual({ raised: 150, raisedTrip: null, lowered: 80, loweredTrip: null });
});

test('added, removed and reordered columns keep user state in one column event', async ({
    page,
}) => {
    await mount(page);
    const result = await page.evaluate(() => {
        const { a, c } = window.defsColumns;
        window.defsGrid.setColumnWidth('a', 260);
        window.defsFixture.events.length = 0;
        window.defsFixture.previousColumns.length = 0;
        window.defsGrid.setColumnDefs([c, a, { colId: 'd', key: 'team', name: 'Team' }]);
        const state = window.defsGrid.getColumnState().columns;
        return {
            ids: state.map((item: { colId: string }) => item.colId),
            width: state.find((item: { colId: string }) => item.colId === 'a').width,
            events: window.defsFixture.events,
            previous: window.defsFixture.previousColumns,
        };
    });
    // Kept columns keep their order; `d` follows `a`, the kept column before it.
    expect(result.ids).toEqual(['a', 'd', 'c']);
    expect(result.width).toBe(260);
    expect(result.events.filter((type) => type === 'columnStateChanged')).toHaveLength(1);
    expect(result.events.filter((type) => type === 'stateChanged')).toHaveLength(1);
    expect(result.previous).toEqual([['a', 'b', 'c']]);
    await expect(cell(page, 1, 'd')).toHaveText('odd');
    await expect(page.locator('#grid [data-column-id="b"]')).toHaveCount(0);
});

test('removing a sorted and filtered column prunes the sort and filter with their events', async ({
    page,
}) => {
    await mount(page);
    const result = await page.evaluate(() => {
        const { a, c } = window.defsColumns;
        window.defsGrid.setSortModel([{ colId: 'b', direction: 'desc' }]);
        window.defsGrid.setFilterModel({
            b: { type: 'number', operator: 'greaterThan', value: 1 },
        });
        window.defsFixture.events.length = 0;
        window.defsGrid.setColumnDefs([a, c]);
        const state = window.defsGrid.getState();
        return { sort: state.sort, filters: state.filters, events: window.defsFixture.events };
    });
    expect(result.sort).toEqual([]);
    expect(result.filters).toEqual({});
    for (const type of ['sortChanged', 'filterChanged', 'columnStateChanged', 'stateChanged'])
        expect(
            result.events.filter((item) => item === type),
            type,
        ).toHaveLength(1);
    // The filter is gone: all four rows show again, in source order.
    await expect(cell(page, 0, 'a')).toHaveText('a0');
    await expect(cell(page, 3, 'a')).toHaveText('a3');
});

test('ranges lose removed columns and focus leaves a removed column', async ({ page }) => {
    await mount(page);
    const result = await page.evaluate(() => {
        const { a, c } = window.defsColumns;
        const grid = window.defsGrid;
        grid.setCellRange(
            { row: { displayIndex: 0 }, colId: 'a' },
            { row: { displayIndex: 1 }, colId: 'b' },
        );
        grid.setFocusedCell({ row: { displayIndex: 1 }, colId: 'b' });
        window.defsFixture.events.length = 0;
        grid.setColumnDefs([a, c]);
        return {
            ranges: grid.getSelectionState().ranges,
            focus: grid.getFocusPosition(),
            events: window.defsFixture.events,
        };
    });
    expect(result.ranges).toHaveLength(1);
    expect(result.ranges[0].colIds).toEqual(['a']);
    expect(result.ranges[0].anchor.colId).toBe('a');
    expect(result.ranges[0].focus.colId).toBe('a');
    // Focus stays on the row, on a neighbour of the removed column.
    expect(result.focus).toMatchObject({ kind: 'cell', displayIndex: 1 });
    expect(['a', 'c']).toContain(result.focus.colId);
    expect(result.events.filter((type) => type === 'selectionChanged')).toHaveLength(1);
});

test('an edit ends when its column is removed and survives unrelated changes', async ({ page }) => {
    await mount(page);
    const result = await page.evaluate(() => {
        const { a, b, c } = window.defsColumns;
        const grid = window.defsGrid;
        grid.startEditing({ row: { displayIndex: 0 }, colId: 'a' });
        const started = grid.getEditSession() !== null;
        grid.setColumnDefs([a, b, { ...c, name: 'Renamed' }]);
        const kept = grid.getEditSession() !== null;
        grid.setColumnDefs([b, { ...c, name: 'Renamed' }]);
        return { started, kept, ended: grid.getEditSession() === null };
    });
    expect(result).toEqual({ started: true, kept: true, ended: true });
});

test('a changed renderer replaces the cell renderers; a rename keeps them', async ({ page }) => {
    await mount(page);
    await expect(cell(page, 0, 'c')).toHaveText('[c0]');
    const counts = await page.evaluate(async () => {
        const { a, b, c, renderer } = window.defsColumns;
        const fixture = window.defsFixture;
        const frame = (): Promise<void> =>
            new Promise((resolve) => requestAnimationFrame(() => resolve()));
        const before = fixture.destroyed;
        window.defsGrid.setColumnDefs([a, b, { ...c, name: 'Renamed' }]);
        await frame();
        await frame();
        const renamed = fixture.destroyed - before;
        window.defsGrid.setColumnDefs([
            a,
            b,
            {
                ...c,
                name: 'Renamed',
                cellRenderer: (params: { value: unknown }): unknown => renderer(params),
            },
        ]);
        await frame();
        await frame();
        return { renamed, replaced: fixture.destroyed - before - renamed };
    });
    expect(counts.renamed).toBe(0);
    expect(counts.replaced).toBeGreaterThan(0);
    await expect(page.getByRole('columnheader', { name: 'Renamed' })).toBeVisible();
});

test('column groups are replaced with the definitions', async ({ page }) => {
    await mount(page);
    const grouped = page.locator('#grid .grid-grouped-headers');
    await expect(grouped).toHaveCount(0);
    await page.evaluate(() => {
        const { a, b, c } = window.defsColumns;
        window.defsGrid.setColumnDefs([a, b, c], {
            columnGroups: [{ groupId: 'g', name: 'Group G', children: ['a', 'b'] }],
        });
    });
    await expect(grouped).toHaveCount(1);
    await expect(page.getByRole('columnheader', { name: 'Group G' }).first()).toBeVisible();
    // Removing a grouped column needs groups without it.
    const error = await page.evaluate(() => {
        const { a, c } = window.defsColumns;
        try {
            window.defsGrid.setColumnDefs([a, c]);
            return null;
        } catch (error) {
            return (error as Error).message;
        }
    });
    expect(error).not.toBeNull();
    await page.evaluate(() => {
        const { a, c } = window.defsColumns;
        window.defsGrid.setColumnDefs([a, c], { columnGroups: [] });
    });
    await expect(grouped).toHaveCount(0);
});

test('refused changes leave the grid unchanged', async ({ page }) => {
    await mount(page, { grid: { rowSelection: { mode: 'multiple', checkboxColId: 'a' } } });
    const result = await page.evaluate(() => {
        const { a, b, c } = window.defsColumns;
        const grid = window.defsGrid;
        const attempt = (run: () => void): string | null => {
            try {
                run();
                return null;
            } catch (error) {
                return (error as Error).message;
            }
        };
        window.defsFixture.events.length = 0;
        const before = JSON.stringify(grid.getState());
        const errors = [
            attempt(() => grid.setColumnDefs([b, c])),
            attempt(() => grid.setColumnDefs([a, a])),
            attempt(() => grid.setColumnDefs([a, b, c], { columnGroups: [{ groupId: 'x' }] })),
            attempt(() => grid.setColumnDefs([a, b, c], { extra: true })),
        ];
        return {
            errors,
            unchanged: JSON.stringify(grid.getState()) === before,
            events: window.defsFixture.events,
        };
    });
    expect(result.errors[0]).toContain('checkbox column');
    expect(result.errors[1]).toContain('Duplicate column colId "a"');
    expect(result.errors[2]).not.toBeNull();
    expect(result.errors[3]).toContain('unknown property "extra"');
    expect(result.unchanged).toBe(true);
    expect(result.events).toEqual([]);
    await expect(page.getByRole('columnheader', { name: 'B' })).toBeVisible();
});

const attemptScript = `(run) => { try { run(); return null; } catch (error) { return error.message; } }`;

test('row grouping refuses removing its columns', async ({ page }) => {
    await mount(page);
    const error = await page.evaluate((script) => {
        const attempt = eval(script) as (run: () => void) => string | null;
        const { a, b, c } = window.defsColumns;
        const grid = window.defsGrid;
        grid.setColumnDefs([a, b, c, { colId: 'team', key: 'team', name: 'Team' }]);
        grid.applyState({
            version: 4,
            hierarchy: {
                mode: 'group',
                columns: ['team'],
                valueColumns: [],
                aggregationScope: 'filtered',
                groupTotals: false,
                grandTotal: false,
                expansion: { defaultExpandedDepth: 0, overrides: [] },
            },
        });
        return attempt(() => grid.setColumnDefs([a, b, c]));
    }, attemptScript);
    expect(error).toContain('used by row grouping');
});

test('pivot accepts same-order definitions only', async ({ page }) => {
    await mount(page);
    const result = await page.evaluate((script) => {
        const attempt = eval(script) as (run: () => void) => string | null;
        const { a, b, c } = window.defsColumns;
        const grid = window.defsGrid;
        const team = { colId: 'team', key: 'team', name: 'Team' };
        grid.setColumnDefs([a, b, c, team]);
        grid.setPivot({
            pivotColumns: ['team'],
            rowGroupColumns: ['a'],
            measures: [{ measureId: 'sum-b', colId: 'b', aggFunc: 'sum' }],
        });
        return {
            reorder: attempt(() => grid.setColumnDefs([b, a, c, team])),
            rename: attempt(() => grid.setColumnDefs([{ ...a, name: 'A2' }, b, c, team])),
        };
    }, attemptScript);
    expect(result.reorder).toContain('while pivot is enabled');
    expect(result.rename).toBeNull();
});

test('identical definitions emit nothing', async ({ page }) => {
    await mount(page);
    const events = await page.evaluate(() => {
        const { a, b, c } = window.defsColumns;
        window.defsFixture.events.length = 0;
        window.defsGrid.setColumnDefs([a, b, c]);
        return window.defsFixture.events;
    });
    expect(events).toEqual([]);
});

test('a remote model refetches when pruning changes its query', async ({ page }) => {
    await mount(page, { remote: true });
    await expect(cell(page, 0, 'a')).toHaveText('a0');
    await page.evaluate(() =>
        window.defsGrid.setSortModel([
            { colId: 'a', direction: 'asc' },
            { colId: 'b', direction: 'desc' },
        ]),
    );
    await expect.poll(() => page.evaluate(() => window.defsFixture.requests.length)).toBe(2);
    await page.evaluate(() => {
        const { a, b, c } = window.defsColumns;
        // A changed getter alone never refetches a remote model.
        window.defsGrid.setColumnDefs([a, { ...b, valueGetter: (): number => 0 }, c]);
    });
    await page.evaluate(() => {
        const { a, c } = window.defsColumns;
        window.defsGrid.setColumnDefs([a, c]);
    });
    await expect.poll(() => page.evaluate(() => window.defsFixture.requests.length)).toBe(3);
    const last = await page.evaluate(() => window.defsFixture.requests.at(-1));
    expect(last!.sort).toEqual([{ colId: 'a', direction: 'asc' }]);
    await expect(cell(page, 0, 'a')).toHaveText('a0');
});

test('in pivot, a definition change keeps the sort of a result column', async ({ page }) => {
    await mount(page);
    const result = await page.evaluate((script) => {
        const attempt = eval(script) as (run: () => void) => string | null;
        const { a, b, c } = window.defsColumns;
        const grid = window.defsGrid;
        const team = { colId: 'team', key: 'team', name: 'Team' };
        grid.setColumnDefs([a, b, c, team]);
        grid.setPivot({
            pivotColumns: ['team'],
            rowGroupColumns: ['a'],
            measures: [{ measureId: 'sum-b', colId: 'b', aggFunc: 'sum' }],
        });
        const colId = grid
            .getColumnState()
            .columns.map((item: { colId: string }) => item.colId)
            .find((id: string) => !id.includes('pivotGroup'));
        grid.setSortModel([{ colId, direction: 'desc' }]);
        const error = attempt(() => grid.setColumnDefs([{ ...a, name: 'A2' }, b, c, team]));
        const sorted = grid.getSortModel().map((item: { colId: string }) => item.colId);
        return { error, kept: sorted.length === 1 && sorted[0] === colId };
    }, attemptScript);
    expect(result).toEqual({ error: null, kept: true });
});

test('a width the new bounds move reports the column state change', async ({ page }) => {
    await mount(page);
    const events = await page.evaluate(() => {
        const { a, b, c } = window.defsColumns;
        const grid = window.defsGrid;
        grid.setColumnWidth('a', 100);
        window.defsFixture.events.length = 0;
        grid.setColumnDefs([{ ...a, width: 200, minWidth: 150 }, b, c]);
        return [...window.defsFixture.events];
    });
    expect(events.filter((type) => type === 'columnStateChanged')).toHaveLength(1);
});

test('definitions refuse pinned widths that leave the center below minCenterWidth', async ({
    page,
}) => {
    await mount(page);
    const result = await page.evaluate((script) => {
        const attempt = eval(script) as (run: () => void) => string | null;
        const { a, b, c } = window.defsColumns;
        const grid = window.defsGrid;
        grid.setColumnPinned('b', 'start');
        const before = JSON.stringify(grid.getColumnState());
        const raised = attempt(() =>
            grid.setColumnDefs([a, { ...b, width: 4000, minWidth: 4000 }, c]),
        );
        const added = attempt(() =>
            grid.setColumnDefs([a, b, c, { colId: 'd', key: 'a', width: 4000, pinned: 'end' }]),
        );
        return { raised, added, unchanged: JSON.stringify(grid.getColumnState()) === before };
    }, attemptScript);
    const refused = 'Column pin budget leaves less than minCenterWidth for center';
    expect(result).toEqual({ raised: refused, added: refused, unchanged: true });
});

test('a cell renderer added to a grid created without one renders', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.evaluate(() => {
        window.addEventListener('error', (event) => {
            (window as unknown as { gridErrors?: string[] }).gridErrors ??= [];
            (window as unknown as { gridErrors: string[] }).gridErrors.push(event.message);
        });
    });
    await mount(page, { grid: { columnDefs: [{ colId: 'a', key: 'a', name: 'A' }] } });
    await expect(cell(page, 0, 'a')).toHaveText('a0');
    await page.evaluate(() => {
        const { a, c } = window.defsColumns;
        window.defsGrid.setColumnDefs([{ ...a, isEditable: false }, c]);
    });
    await expect(cell(page, 0, 'c')).toHaveText('[c0]');
    await expect(cell(page, 0, 'a')).toHaveText('a0');
    expect(await page.evaluate(() => window.defsFixture.created)).toBeGreaterThan(0);
    expect(errors).toEqual([]);
});

test('editing turned on for a grid created read-only opens an editor', async ({ page }) => {
    await mount(page, { grid: { columnDefs: [{ colId: 'a', key: 'a', name: 'A' }] } });
    await expect(cell(page, 0, 'a')).toHaveText('a0');
    await page.evaluate(() => {
        window.defsGrid.setColumnDefs([{ colId: 'a', key: 'a', name: 'A', isEditable: true }]);
    });
    await cell(page, 0, 'a').dblclick();
    await expect(page.locator('#grid .grid-editor input')).toBeVisible();
    await page.locator('#grid .grid-editor input').fill('edited');
    await page.keyboard.press('Enter');
    await expect(cell(page, 0, 'a')).toHaveText('edited');
});

test('editing turned on stays available when a listener throws after the change', async ({
    page,
}) => {
    await mount(page, { grid: { columnDefs: [{ colId: 'a', key: 'a', name: 'A' }] } });
    await expect(cell(page, 0, 'a')).toHaveText('a0');
    const thrown = await page.evaluate(() => {
        const grid = window.defsGrid;
        const fail = (): never => {
            throw new Error('listener failed');
        };
        grid.addEventListener('columnStateChanged', fail);
        try {
            grid.setColumnDefs([
                { colId: 'a', key: 'a', name: 'A' },
                { colId: 'e', key: 'c', name: 'E', isEditable: true },
            ]);
            return null;
        } catch (error) {
            return (error as Error).name;
        } finally {
            grid.removeEventListener('columnStateChanged', fail);
        }
    });
    expect(thrown).toBe('AggregateError');
    await expect(cell(page, 0, 'e')).toHaveText('c0');
    await cell(page, 0, 'e').dblclick();
    await expect(page.locator('#grid .grid-editor input')).toBeVisible();
    await page.locator('#grid .grid-editor input').fill('edited');
    await page.keyboard.press('Enter');
    await expect(cell(page, 0, 'e')).toHaveText('edited');
});

test('a full-width row counts the header rows of column groups added later', async ({ page }) => {
    await mount(page, { fullWidth: true });
    const fullWidth = page.locator('#grid .grid-row[data-row-index="0"]');
    await expect(fullWidth).toHaveAttribute('aria-rowindex', '2');
    await page.evaluate(() => {
        const { a, b, c } = window.defsColumns;
        window.defsGrid.setColumnDefs([a, b, c], {
            columnGroups: [{ groupId: 'g', name: 'Group', children: ['a', 'b'] }],
        });
    });
    await expect(page.locator('#grid .grid-row[data-row-index="1"]')).toHaveAttribute(
        'aria-rowindex',
        '4',
    );
    await expect(fullWidth).toHaveAttribute('aria-rowindex', '3');
});

for (const change of ['renamed', 'rendered'] as const)
    test(`an open editor in a text-only cell stays when its column is ${change}`, async ({
        page,
    }) => {
        await mount(page, {
            grid: { columnDefs: [{ colId: 'a', key: 'a', name: 'A', isEditable: true }] },
        });
        await cell(page, 0, 'a').dblclick();
        const input = page.locator('#grid .grid-editor input');
        await expect(input).toBeFocused();
        await input.fill('typed');
        await page.evaluate(async (change) => {
            const { renderer } = window.defsColumns;
            const a = { colId: 'a', key: 'a', name: 'A', isEditable: true };
            window.defsGrid.setColumnDefs([
                change === 'renamed' ? { ...a, name: 'Renamed' } : { ...a, cellRenderer: renderer },
            ]);
            await new Promise<void>((resolve) =>
                requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
            );
        }, change);
        await expect(input).toBeFocused();
        await expect(input).toHaveValue('typed');
        await page.keyboard.press('Enter');
        await expect(cell(page, 0, 'a')).toHaveText(change === 'renamed' ? 'typed' : '[typed]');
    });
