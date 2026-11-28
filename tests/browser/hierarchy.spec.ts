import { expect, test } from '@playwright/test';
import { decodeTsv } from '../../src/data/clipboard/TsvCodec.ts';
import type { SourceFixtureGrid as Grid } from './harness/SourceFixtureGrid';
import type { ClientHierarchy } from '../../src/data/hierarchy/ClientHierarchy';

test.beforeEach(async ({ page }) => {
    await page.goto('/interaction-grid.html');
    await page.waitForFunction(() => window.nextGridInteractionFixture?.stats.frames.length > 1);
});

test('row-key grouped payload batches equal full preparation through selection, history and failures', async ({
    page,
}) => {
    const reports = await page.evaluate(async () => {
        type Row = { id: string; country: string; team: string; amount: number; label: string };
        const fixture = window.nextGridInteractionFixture;
        const Constructor = fixture.grid.constructor as typeof Grid;
        fixture.grid.destroy();
        const settle = (): Promise<void> =>
            new Promise((resolve) =>
                requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
            );
        const reports = [];
        for (const fallback of [false, true]) {
            const rows: Row[] = [
                { id: 'a', country: 'US', team: 'Red', amount: 30, label: 'A' },
                { id: 'b', country: 'DE', team: 'Blue', amount: 10, label: 'B' },
                { id: 'c', country: 'US', team: 'Red', amount: 20, label: 'C' },
                { id: 'd', country: 'US', team: 'Blue', amount: 40, label: 'D' },
            ];
            const events: string[] = [];
            const grid = new Constructor<Row>({
                container: document.querySelector<HTMLElement>('#grid')!,
                rowData: rows,
                rowKey: 'id',
                rowSelection: { mode: 'multiple' },
                history: {},
                columnDefs: [
                    {
                        key: 'label',
                        width: 150,
                        ...(fallback ? { comparator: (): number => 0 } : {}),
                    },
                    { key: 'country', width: 100 },
                    { key: 'team', width: 100 },
                    {
                        key: 'amount',
                        width: 120,
                        cellDataType: 'number',
                        formatter: ({ value }): string => `$${value}`,
                    },
                ],
                rowGrouping: {
                    columns: ['country', 'team'],
                    autoColumn: { width: 180, pinned: 'start' },
                },
                valueColumns: [{ colId: 'amount', aggFunc: 'sum' }],
                groupTotals: true,
                grandTotal: true,
                defaultExpandedDepth: 'all',
                onHierarchyChanged: (): void => {
                    events.push('hierarchy');
                },
                onStateChanged: (): void => {
                    events.push('state');
                },
                onSelectionChanged: (): void => {
                    events.push('selection');
                },
            });
            grid.addEventListener('rowDataChanged', () => events.push('rows'));
            const pipeline = Reflect.get(grid, 'commandPipeline') as {
                getClientHierarchy(): ClientHierarchy<Row>;
                getVersions(): object;
            };
            const snapshots = [];
            const reused = [];
            try {
                await settle();
                const initial = pipeline.getClientHierarchy();
                const index = initial.getBuildContext().index;
                const nodeIds = Array.from(
                    { length: grid.getHierarchyCounts()!.pageNodes },
                    (_, i) => grid.getDisplayedRowNode(i)!.nodeId,
                );
                const ids = rows.map((_, i) => initial.getIdentity().getRowId(i)!);
                grid.setRowSelected({ rowId: ids[0] }, true);
                grid.setFocusedCell({ row: { rowId: ids[0] }, colId: 'amount' });
                await settle();
                const nodes = new Set(document.querySelectorAll('#grid .grid-cell'));
                const snapshot = (): unknown => ({
                    nodes: Array.from({ length: grid.getHierarchyCounts()!.pageNodes }, (_, i) => {
                        const node = grid.getDisplayedRowNode(i)!;
                        if (node.nodeId !== nodeIds[i])
                            throw new Error('Stable node ownership changed');
                        // Each grid has its own owner prefix; compare the retained handle separately.
                        return {
                            ...node,
                            nodeId: node.nodeId.slice(node.nodeId.lastIndexOf('-') + 1),
                        };
                    }),
                    counts: grid.getHierarchyCounts(),
                    state: grid.getState(),
                    history: grid.getHistoryState(),
                    focus: grid.getFocusPosition(),
                    selection: grid.getSelectionState(),
                    versions: pipeline.getVersions(),
                    events: [...events],
                    cells: [
                        ...document.querySelectorAll<HTMLElement>(
                            '#grid .grid-row[data-row-index] .grid-cell',
                        ),
                    ]
                        .filter(
                            (cell) =>
                                Number(cell.closest<HTMLElement>('.grid-row')!.dataset.rowIndex) >=
                                0,
                        )
                        .map((cell) => [
                            Number(cell.closest<HTMLElement>('.grid-row')!.dataset.rowIndex),
                            cell.dataset.columnId,
                            cell.textContent,
                        ])
                        .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
                });
                events.length = 0;
                grid.applyRowTransaction({
                    update: [{ rowId: ids[0], data: { ...rows[0], label: 'Changed' } }],
                });
                await settle();
                reused.push(pipeline.getClientHierarchy().getBuildContext().index === index);
                snapshots.push(snapshot());
                grid.applyRowTransaction({
                    update: [
                        { rowId: ids[0], data: { ...rows[0], label: 'Changed', amount: 7 } },
                        { rowId: ids[1], data: { ...rows[1], amount: 6 } },
                    ],
                });
                await settle();
                reused.push(pipeline.getClientHierarchy().getBuildContext().index === index);
                snapshots.push(snapshot());
                const before = JSON.stringify(snapshot());
                const errors: string[] = [];
                for (const update of [
                    [{ rowId: ids[0], data: { ...rows[0], id: 'b' } }],
                    [0, 2].map((i) => ({
                        rowId: ids[i],
                        data: { ...rows[i], amount: Number.MAX_VALUE },
                    })),
                ]) {
                    try {
                        grid.applyRowTransaction({ update });
                    } catch (error) {
                        errors.push(error instanceof Error ? error.message : String(error));
                    }
                    await settle();
                    if (JSON.stringify(snapshot()) !== before)
                        throw new Error('Rejected batch changed accepted state');
                }
                const undo = grid.undo().status;
                await settle();
                snapshots.push(snapshot());
                const redo = grid.redo().status;
                await settle();
                snapshots.push(snapshot());
                reports.push({
                    snapshots,
                    reused,
                    undo,
                    redo,
                    errors,
                    nodesReused: [...document.querySelectorAll('#grid .grid-cell')].every((node) =>
                        nodes.has(node),
                    ),
                });
            } finally {
                grid.destroy();
            }
        }
        return reports;
    });
    expect(reports[0].snapshots).toEqual(reports[1].snapshots);
    expect(reports[0].reused).toEqual([true, true]);
    expect(reports[1].reused).toEqual([false, false]);
    for (const report of reports) {
        expect(report.undo).toBe('applied');
        expect(report.redo).toBe('applied');
        expect(report.errors).toHaveLength(2);
        expect(report.errors[0]).toContain('Duplicate row ID');
        expect(report.errors[1]).toContain('overflow');
        expect(report.nodesReused).toBe(true);
    }
});

test('production grouping renders synthetic cells without leaf callbacks and toggles one shared projection', async ({
    page,
}, testInfo) => {
    await page.evaluate(() => window.nextGridInteractionFixture.createHierarchy());
    const root = page.locator('#grid [role="treegrid"]');
    await expect(root).toHaveAttribute('aria-rowcount', '42');
    const first = page
        .locator('#grid .grid-row[data-row-index="0"]')
        .filter({ has: page.locator('[data-column-id="__next_grid_group__"]') });
    await expect(first.locator('[data-column-id="id"]')).toHaveText('10');
    await expect(first.locator('.grid-row-checkbox')).toHaveCount(0);
    expect(await page.evaluate(() => window.nextGridInteractionFixture.stats.values)).toBe(0);
    await first.locator('.grid-group-toggle').click();
    await expect(root).toHaveAttribute('aria-rowcount', '47');
    await expect(
        page.locator('#grid .grid-row[data-row-index="1"] [data-column-id="id"]'),
    ).toContainText('Row 0');
    expect(
        await page.evaluate(
            () => window.nextGridInteractionFixture.grid.getHierarchyCounts()?.pageNodes,
        ),
    ).toBe(46);
    await page.screenshot({ path: testInfo.outputPath('hierarchy-expanded.png') });
    await page.evaluate(() => window.nextGridInteractionFixture.grid.setHierarchyOptions(false));
    await expect(page.locator('#grid [role="grid"]')).toHaveAttribute('aria-rowcount', '201');
    await expect(page.locator('#grid [data-column-id="__next_grid_group__"]')).toHaveCount(0);
    await expect(page.locator('#grid .grid-group-toggle:visible')).toHaveCount(0);
});

for (const direction of ['ltr', 'rtl'] as const) {
    test(`pinned group controls and keyboard navigation share logical rows in ${direction}`, async ({
        page,
    }) => {
        await page.evaluate(
            (dir) =>
                window.nextGridInteractionFixture.createHierarchy({ direction: dir, pinned: true }),
            direction,
        );
        const root = page.locator('#grid [role="treegrid"]');
        await expect(root).toHaveAttribute('aria-rowcount', '42');
        await page.evaluate(() => {
            const grid = window.nextGridInteractionFixture.grid;
            grid.setFocusedDisplayCell({
                row: { kind: 'node', key: grid.getDisplayedRowNode(0)!.key },
                colId: '__next_grid_group__',
            });
        });
        await root.press(direction === 'ltr' ? 'ArrowRight' : 'ArrowLeft');
        await expect(root).toHaveAttribute('aria-rowcount', '47');
        await root.press(direction === 'ltr' ? 'ArrowRight' : 'ArrowLeft');
        expect(
            await page.evaluate(() => window.nextGridInteractionFixture.grid.getFocusPosition()),
        ).toMatchObject({ kind: 'cell', displayIndex: 1, rowId: '0' });
        await root.press(direction === 'ltr' ? 'ArrowLeft' : 'ArrowRight');
        expect(
            await page.evaluate(() => window.nextGridInteractionFixture.grid.getFocusPosition()),
        ).toMatchObject({ kind: 'cell', displayIndex: 0, node: { kind: 'node' } });
        await root.press('Enter');
        await expect(root).toHaveAttribute('aria-rowcount', '42');
        expect(
            await page.evaluate(
                () => window.nextGridInteractionFixture.grid.getSelectionState().rowIds,
            ),
        ).toEqual([]);
    });
}

for (const kind of ['path', 'nested'] as const) {
    test(`${kind} tree collapse-all/expand-all preserves parent totals without leaf totals`, async ({
        page,
    }) => {
        await page.evaluate((mode) => {
            const f = window.nextGridInteractionFixture;
            f.createTreeHierarchy(mode, 'ltr', { groupTotals: true });
            f.grid.collapseAllGroups();
        }, kind);
        const root = page.locator('#grid [role="treegrid"]');
        await expect(root).toHaveAttribute('aria-rowcount', '4');
        for (let cycle = 0; cycle < 2; cycle++) {
            await page.evaluate(() => window.nextGridInteractionFixture.grid.expandAllGroups());
            await expect(root).toHaveAttribute('aria-rowcount', '6');
            const nodes = await page.evaluate(() => {
                const grid = window.nextGridInteractionFixture.grid;
                return Array.from({ length: grid.getHierarchyCounts()!.pageNodes }, (_, index) => {
                    const node = grid.getDisplayedRowNode(index)!;
                    return node.kind === 'aggregate' ? node.totalKind : node.kind;
                });
            });
            expect(nodes).toEqual(['tree', 'tree', 'groupTotal', 'tree', 'grandTotal']);
            await expect(
                page.locator(
                    '#grid .grid-body-pinned-left .grid-row[data-row-index="2"] .grid-group-label',
                ),
            ).toContainText('total');
            await page.evaluate(() => window.nextGridInteractionFixture.grid.collapseAllGroups());
            await expect(root).toHaveAttribute('aria-rowcount', '4');
        }
    });

    test(`${kind} tree keeps real-data and filler rows distinct in shared pools`, async ({
        page,
    }) => {
        await page.evaluate(
            (mode) => window.nextGridInteractionFixture.createTreeHierarchy(mode),
            kind,
        );
        const root = page.locator('#grid [role="treegrid"]');
        await expect(root).toHaveAttribute('aria-rowcount', '4');
        const start = page.locator('#grid .grid-body-pinned-left .grid-row[data-row-index="0"]');
        await expect(start.locator('.grid-group-label')).toHaveText(kind === 'path' ? 'Root' : '0');
        await start.locator('.grid-group-toggle').click();
        await expect(root).toHaveAttribute('aria-rowcount', '5');
        const data = page.locator('#grid .grid-body-center-content .grid-row[data-row-index="1"]');
        await expect(data).toHaveAttribute('aria-level', '2');
        await expect(data.locator('[data-column-id="id"]')).toContainText('Row 1');
        const counts = await page.evaluate(() =>
            window.nextGridInteractionFixture.grid.getHierarchyCounts(),
        );
        expect(counts?.sourceRows).toBe(kind === 'path' ? 2 : 3);
        expect(counts?.visibleNodes).toBe(4);
    });
}

test('constructor state restores hierarchy, column order and structural ranges together', async ({
    page,
}) => {
    const state = await page.evaluate(() => {
        const f = window.nextGridInteractionFixture;
        f.createHierarchy({ pinned: true });
        f.grid.expandAllGroups();
        const first = f.grid.getDisplayedRowNode(0)!;
        const last = f.grid.getDisplayedRowNode(6)!;
        f.grid.setCellRange(
            { row: { kind: 'node', key: first.key }, colId: '__next_grid_group__' },
            { row: { kind: 'node', key: last.key }, colId: 'value' },
        );
        return f.grid.getState();
    });
    await page.evaluate(
        (saved) => window.nextGridInteractionFixture.createHierarchy({ initialState: saved }),
        state,
    );
    await expect(page.locator('#grid [role="treegrid"]')).toHaveAttribute('aria-rowcount', '242');
    const restored = await page.evaluate(() => window.nextGridInteractionFixture.grid.getState());
    expect(restored).toEqual(state);
    await expect(
        page.locator('#grid [data-column-id="value"].grid-cell-selected').first(),
    ).toBeVisible();
});

test('F2 enters the existing pooled group control and Escape returns to stable root focus', async ({
    page,
}) => {
    await page.evaluate(() => {
        const f = window.nextGridInteractionFixture;
        f.createHierarchy();
        f.grid.setFocusedDisplayCell({
            row: { kind: 'node', key: f.grid.getDisplayedRowNode(0)!.key },
            colId: '__next_grid_group__',
        });
    });
    const root = page.locator('#grid [role="treegrid"]');
    await expect(root).toHaveAttribute('aria-activedescendant', /cell-0-/);
    await root.press('F2');
    const toggle = page.locator('#grid .grid-row[data-row-index="0"] .grid-group-toggle');
    await expect(toggle).toBeFocused();
    await toggle.press('Escape');
    await expect(root).toBeFocused();
    await root.press(' ');
    await expect(root).toHaveAttribute('aria-rowcount', '47');
    expect(
        await page.evaluate(
            () => window.nextGridInteractionFixture.grid.getSelectionState().rowIds,
        ),
    ).toEqual([]);
});

test('autosize samples displayed hierarchy values without leaf callbacks for collapsed groups', async ({
    page,
}) => {
    const result = await page.evaluate(() => {
        const f = window.nextGridInteractionFixture;
        f.createHierarchy();
        f.grid.autoSizeColumns(['__next_grid_group__', 'id', 'value']);
        return {
            values: f.stats.values,
            widths: f.grid.getColumnState().columns.map((column) => column.width),
        };
    });
    expect(result.values).toBe(0);
    expect(result.widths.every((width) => width > 40)).toBe(true);
});

test('steady full-range scrolling reuses bounded row, cell and group-control elements and reaches the final total', async ({
    page,
}) => {
    await page.evaluate(() => {
        const f = window.nextGridInteractionFixture;
        f.createHierarchy({ rows: 5000, pinned: true, rowHeight: 37 });
        f.grid.expandAllGroups();
    });
    await expect(page.locator('#grid [role="treegrid"]')).toHaveAttribute('aria-rowcount', '6002');
    const result = await page.evaluate(async () => {
        const root = document.querySelector<HTMLElement>('#grid')!;
        const viewport = root.querySelector<HTMLElement>('.grid-body-viewport')!;
        let created = 0;
        const createElement = document.createElement;
        document.createElement = function (
            tagName: string,
            options?: ElementCreationOptions,
        ): HTMLElement {
            created++;
            return createElement.call(this, tagName, options);
        };
        const capacities = window.nextGridInteractionFixture.stats.frames.at(-1)!.dom;
        try {
            for (const fraction of [0.1, 0.25, 0.5, 0.75, 0.95, 1]) {
                viewport.scrollTop = (viewport.scrollHeight - viewport.clientHeight) * fraction;
                await new Promise<void>((resolve) =>
                    requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
                );
            }
        } finally {
            document.createElement = createElement;
        }
        return {
            created,
            before: capacities,
            after: window.nextGridInteractionFixture.stats.frames.at(-1)!.dom,
            total: root.querySelector(
                '.grid-body-center-content .grid-row[data-row-index="6000"] [data-column-id="id"]',
            )?.textContent,
            syntheticSources: root.querySelectorAll('.grid-row-synthetic[data-source-index]')
                .length,
            rowHeight: root
                .querySelector('.grid-body-center-content .grid-row[data-row-index="6000"]')
                ?.getBoundingClientRect().height,
        };
    });
    expect(result.created).toBe(0);
    expect(result.after.allocatedRows).toBe(result.before.allocatedRows);
    expect(result.after.allocatedCells).toBe(result.before.allocatedCells);
    expect(result.after.allocatedRows).toBeLessThan(60);
    expect(result.total).toBe('12497500');
    expect(result.syntheticSources).toBe(0);
    expect(result.rowHeight).toBe(37);
});

test('zero-match grand total does not hide the no-match overlay or become selectable data', async ({
    page,
}) => {
    await page.evaluate(() => {
        const f = window.nextGridInteractionFixture;
        f.createHierarchy();
        f.grid.setQuickFilter('nothing matches this query');
        f.grid.selectAllRows('filtered');
    });
    await expect(page.getByText('No matching rows', { exact: true })).toBeVisible();
    const state = await page.evaluate(() => {
        const grid = window.nextGridInteractionFixture.grid;
        return {
            counts: grid.getHierarchyCounts(),
            selection: grid.getSelectionState(),
            node: grid.getDisplayedRowNode(0)?.kind,
        };
    });
    expect(state.counts).toMatchObject({ sourceRows: 200, eligibleRows: 0, pageNodes: 1 });
    expect(state.node).toBe('aggregate');
    expect(state.selection.rowIds).toEqual([]);
});

test('rejected mixed hierarchy restore keeps actual DOM, focus, state, scroll and event stream unchanged', async ({
    page,
}) => {
    await page.evaluate(() => {
        const f = window.nextGridInteractionFixture;
        f.createHierarchy({ pinned: true });
        f.grid.setFocusedDisplayCell({
            row: { kind: 'node', key: f.grid.getDisplayedRowNode(0)!.key },
            colId: '__next_grid_group__',
        });
    });
    await expect(page.locator('#grid [role="treegrid"]')).toHaveAttribute(
        'aria-activedescendant',
        /cell-0-/,
    );
    const result = await page.evaluate(() => {
        const f = window.nextGridInteractionFixture;
        const state = f.grid.getState();
        if (state.hierarchy.mode === 'flat') throw new Error('Expected grouping');
        const root = document.querySelector<HTMLElement>('#grid')!;
        const viewport = root.querySelector<HTMLElement>('.grid-body-viewport')!;
        const before = {
            state,
            focus: f.grid.getFocusPosition(),
            html: root.innerHTML,
            top: viewport.scrollTop,
            left: viewport.scrollLeft,
            events: [...f.stats.events],
        };
        let error = '';
        try {
            f.grid.applyState({
                ...state,
                hierarchy: {
                    ...state.hierarchy,
                    expansion: { defaultExpandedDepth: 'all', overrides: [] },
                },
                columns: {
                    version: 1,
                    columns: state.columns.columns.map((column) =>
                        column.colId === '__next_grid_group__'
                            ? { ...column, width: 600, pinned: 'start' }
                            : column,
                    ),
                },
                selection: { ...f.grid.getSelectionState(), rowIds: ['0'] },
            });
        } catch (caught) {
            error = String(caught);
        }
        const after = {
            state: f.grid.getState(),
            focus: f.grid.getFocusPosition(),
            html: root.innerHTML,
            top: viewport.scrollTop,
            left: viewport.scrollLeft,
            events: [...f.stats.events],
        };
        return { before, after, error };
    });
    expect(result.error).toContain('pin budget');
    expect(result.after).toEqual(result.before);
});

test('custom leaf renderers never receive synthetic nodes and are destroyed on kind reuse and grid cleanup', async ({
    page,
}) => {
    await page.evaluate(() =>
        window.nextGridInteractionFixture.createHierarchy({ customRenderer: true }),
    );
    await expect(page.locator('#grid [role="treegrid"]')).toHaveAttribute('aria-rowcount', '42');
    expect(
        await page.evaluate(
            () =>
                window.nextGridInteractionFixture.stats.events.filter(
                    (event) => event === 'rendererCreate',
                ).length,
        ),
    ).toBe(0);
    await page.evaluate(() => window.nextGridInteractionFixture.grid.expandAllGroups());
    await expect(page.locator('#grid .hierarchy-data-renderer').first()).toContainText('Row');
    const before = await page.evaluate(
        () =>
            window.nextGridInteractionFixture.stats.events.filter(
                (event) => event === 'rendererCreate',
            ).length,
    );
    expect(before).toBeGreaterThan(0);
    await page.evaluate(() => window.nextGridInteractionFixture.grid.collapseAllGroups());
    await expect(page.locator('#grid .hierarchy-data-renderer')).toHaveCount(0);
    const cleaned = await page.evaluate(() => {
        const f = window.nextGridInteractionFixture;
        f.grid.destroy();
        return {
            created: f.stats.events.filter((event) => event === 'rendererCreate').length,
            destroyed: f.stats.events.filter((event) => event === 'rendererDestroy').length,
            errors: f.stats.events.filter((event) => event === 'error').length,
        };
    });
    expect(cleaned.created).toBe(cleaned.destroyed);
    expect(cleaned.errors).toBe(0);
    await expect(page.locator('#grid .grid-container')).toHaveCount(0);
});

test('real editors move grouping membership and undo restores it while synthetic editable-column cells refuse editing', async ({
    page,
}) => {
    await page.evaluate(() => {
        const f = window.nextGridInteractionFixture;
        f.createHierarchy();
        f.grid.expandAllGroups();
    });
    const root = page.locator('#grid [role="treegrid"]');
    await expect(root).toHaveAttribute('aria-rowcount', '242');
    await page.locator('#grid .grid-row[data-row-index="0"] [data-column-id="value"]').dblclick();
    await expect(page.locator('.grid-editor')).toHaveCount(0);
    await page.locator('#grid .grid-row[data-row-index="2"] [data-column-id="value"]').dblclick();
    await expect(page.locator('.grid-editor input')).toBeVisible();
    await page.locator('.grid-editor input').fill('99');
    await page.keyboard.press('Enter');
    await expect(page.locator('.grid-editor')).toHaveCount(0);
    const changed = await page.evaluate(() => {
        const grid = window.nextGridInteractionFixture.grid;
        const focus = grid.getFocusPosition();
        return {
            count: grid.getHierarchyCounts()?.visibleNodes,
            focus,
            row: focus?.kind === 'cell' ? grid.getDisplayedRowNode(focus.displayIndex) : null,
            history: grid.getHistoryState(),
        };
    });
    expect(changed.count).toBe(242);
    expect(changed.focus).toMatchObject({ kind: 'cell', rowId: '1' });
    expect(changed.row).toMatchObject({ kind: 'leaf', data: { id: 1, value: 99 } });
    expect(changed.history.undoCount).toBe(1);
    await page.evaluate(() => window.nextGridInteractionFixture.grid.undo());
    await expect(root).toHaveAttribute('aria-rowcount', '242');
    expect(
        await page.evaluate(() => window.nextGridInteractionFixture.grid.getDisplayedRowNode(2)),
    ).toMatchObject({ kind: 'leaf', data: { id: 1, value: 0 } });
});

test('production structural copy includes empty synthetic cells and mixed paste/delete preserves data and history', async ({
    page,
}) => {
    await page.evaluate(() => {
        const f = window.nextGridInteractionFixture;
        f.createHierarchy();
        f.grid.expandAllGroups();
    });
    await expect(page.locator('#grid [role="treegrid"]')).toHaveAttribute('aria-rowcount', '242');
    const result = await page.evaluate(() => {
        const f = window.nextGridInteractionFixture;
        const grid = f.grid;
        grid.setCellRange(
            { row: { displayIndex: 1 }, colId: 'value' },
            { row: { displayIndex: 6 }, colId: 'value' },
        );
        const before = {
            state: grid.getState(),
            history: grid.getHistoryState(),
            events: [...f.stats.events],
        };
        const copy = grid.getClipboardText({ raw: true });
        const paste = grid.pasteFromText('9');
        const clear = grid.deleteSelectedCells();
        return {
            copy,
            paste,
            clear,
            before,
            after: {
                state: grid.getState(),
                history: grid.getHistoryState(),
                events: [...f.stats.events],
            },
            row: grid.getDisplayedRowNode(1),
        };
    });
    expect(decodeTsv(result.copy!)).toEqual([['0'], ['0'], ['0'], ['0'], ['0'], ['']]);
    expect(result.paste?.status).toBe('unavailable');
    expect(result.clear?.status).toBe('unavailable');
    expect(result.after).toEqual(result.before);
    expect(result.row).toMatchObject({ kind: 'leaf', data: { id: 0, value: 0 } });
});

test('reordered utility column preflights a mixed real-row paste before setters', async ({
    page,
}) => {
    await page.evaluate(() =>
        window.nextGridInteractionFixture.createHierarchy({ trackSetters: true }),
    );
    const result = await page.evaluate(() => {
        const f = window.nextGridInteractionFixture;
        const grid = f.grid;
        grid.expandAllGroups();
        grid.moveColumn('__next_grid_group__', 2);
        grid.setCellRange(
            { row: { rowId: '0' }, colId: 'value' },
            { row: { rowId: '0' }, colId: '__next_grid_group__' },
        );
        const before = {
            state: grid.getState(),
            history: grid.getHistoryState(),
            events: [...f.stats.events],
        };
        const paste = grid.pasteFromText('99');
        return {
            paste,
            before,
            after: {
                state: grid.getState(),
                history: grid.getHistoryState(),
                events: [...f.stats.events],
            },
            value: grid.getDisplayedRowNode(1),
        };
    });
    expect(result.paste?.status).toBe('readonly');
    expect(result.after).toEqual(result.before);
    expect(result.value).toMatchObject({ kind: 'leaf', data: { id: 0, value: 0 } });
});

for (const entry of ['legacy-restore', 'flat-transition'] as const) {
    test(`real hierarchy cells paint accepted identity ranges after ${entry}`, async ({ page }) => {
        await page.evaluate((entry) => {
            const f = window.nextGridInteractionFixture;
            f.createHierarchy();
            const grid = f.grid;
            if (entry === 'flat-transition') grid.setHierarchyOptions(false);
            else grid.expandAllGroups();
            grid.applySelectionState({
                version: 1,
                rowIdentity: { kind: 'stable' },
                rowIds: [],
                ranges: [
                    {
                        rangeId: 'legacy',
                        rows: { kind: 'ids', rowIds: ['0', '1'] },
                        colIds: ['value'],
                        anchor: { kind: 'id', rowId: '0', colId: 'value' },
                        focus: { kind: 'id', rowId: '1', colId: 'value' },
                    },
                ],
            });
            if (entry === 'flat-transition') {
                grid.setHierarchyOptions({
                    rowGrouping: { columns: ['value'] },
                    defaultExpandedDepth: 'all',
                });
            }
        }, entry);
        const first = page.locator('#grid .grid-row[data-row-index="1"] [data-column-id="value"]');
        await expect(first).toHaveClass(/grid-cell-selected/);
        await expect(first).toHaveAttribute('aria-selected', 'true');
        await expect(
            page.locator('#grid .grid-row[data-row-index="0"] [data-column-id="value"]'),
        ).not.toHaveClass(/grid-cell-selected/);
        expect(
            await page.evaluate(
                () => window.nextGridInteractionFixture.grid.getSelectionState().ranges,
            ),
        ).toHaveLength(1);
    });
}

test('native row checkboxes and Shift cell gestures respect treegrid ownership without selecting groups', async ({
    page,
}) => {
    await page.evaluate(() => {
        const f = window.nextGridInteractionFixture;
        f.createHierarchy();
        f.grid.expandAllGroups();
    });
    const root = page.locator('#grid [role="treegrid"]');
    await expect(root).toHaveAttribute('aria-rowcount', '242');
    await page.locator('#grid .grid-row[data-row-index="1"] .grid-row-checkbox').check();
    expect(
        await page.evaluate(
            () => window.nextGridInteractionFixture.grid.getSelectionState().rowIds,
        ),
    ).toEqual(['0']);
    const groupCell = page.locator('#grid .grid-row[data-row-index="0"] [data-column-id="value"]');
    const dataCell = page.locator('#grid .grid-row[data-row-index="2"] [data-column-id="value"]');
    await groupCell.click();
    await dataCell.click({ modifiers: ['Shift'] });
    await expect(groupCell).toHaveAttribute('aria-selected', 'true');
    await expect(dataCell).toHaveAttribute('aria-selected', 'true');
    await expect(
        page.locator('#grid .grid-body-center-content .grid-row[data-row-index="0"]'),
    ).not.toHaveAttribute('aria-selected');
    expect(
        await page.evaluate(
            () => window.nextGridInteractionFixture.grid.getSelectionState().rowIds,
        ),
    ).toEqual(['0']);
    await page.locator('#grid .grid-row[data-row-index="0"] .grid-group-toggle').click();
    await expect(root).toHaveAttribute('aria-rowcount', '237');
    const selection = await page.evaluate(() =>
        window.nextGridInteractionFixture.grid.getSelectionState(),
    );
    expect(selection.rowIds).toEqual([]);
    expect(selection.ranges).toEqual([]);
});

test('offscreen group column and externally narrowed pinned clip retain logical expansion and recovery', async ({
    page,
}) => {
    await page.evaluate(() => {
        const f = window.nextGridInteractionFixture;
        f.createHierarchy();
        f.grid.setColumnWidth('id', 500);
        f.grid.setColumnWidth('value', 500);
        f.grid.moveColumn('__next_grid_group__', 2);
        const node = f.grid.getDisplayedRowNode(39)!;
        if (!f.grid.ensureDisplayNodeVisible({ kind: 'node', key: node.key }, 'end'))
            throw new Error('Node visibility failed');
        if (
            !f.grid.setFocusedDisplayCell({
                row: { kind: 'node', key: node.key },
                colId: '__next_grid_group__',
            })
        )
            throw new Error('Group column visibility failed');
    });
    const root = page.locator('#grid [role="treegrid"]');
    const toggle = page.locator('#grid .grid-row[data-row-index="39"] .grid-group-toggle');
    await expect(toggle).toBeInViewport();
    await page.evaluate(() => {
        window.nextGridInteractionFixture.grid.setColumnPinned('__next_grid_group__', 'start');
        document.querySelector<HTMLElement>('#grid')!.style.width = '100px';
    });
    await expect(
        page.getByRole('button', { name: 'Unpin all columns', exact: true }),
    ).toBeVisible();
    await root.press('Enter');
    await expect(root).toHaveAttribute('aria-rowcount', '47');
    await page.getByRole('button', { name: 'Unpin all columns', exact: true }).click();
    expect(
        await page.evaluate(() =>
            window.nextGridInteractionFixture.grid
                .getColumnState()
                .columns.every((column) => column.pinned === null),
        ),
    ).toBe(true);
});

test('constructor snapshots the complete initial state before tree callbacks can mutate caller-owned records', async ({
    page,
}) => {
    const result = await page.evaluate(() => {
        const f = window.nextGridInteractionFixture;
        f.createTreeHierarchy('nested');
        const before = f.grid.getState();
        const input = structuredClone(before);
        let calls = 0;
        f.createTreeHierarchy('nested', 'ltr', {
            initialState: input,
            onRead: (): void => {
                calls++;
                Object.assign(input.columns.columns.find((column) => column.colId === 'id')!, {
                    width: 400,
                });
                Object.assign(input.selection, { rowIds: ['missing'] });
            },
        });
        return { before, after: f.grid.getState(), calls };
    });
    expect(result.calls).toBeGreaterThan(0);
    expect(result.after).toEqual(result.before);
});

test('repeated hierarchy teardown detaches group input without affecting another grid', async ({
    page,
}) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.evaluate(() => {
        const f = window.nextGridInteractionFixture;
        f.createSecondary(true);
        for (let cycle = 0; cycle < 3; cycle++) {
            f.createHierarchy();
            const root = document.querySelector<HTMLElement>('#grid .grid-interaction-root')!;
            const button = root.querySelector<HTMLButtonElement>('.grid-group-toggle')!;
            f.grid.destroy();
            button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        }
        f.secondary!.setRowSelected({ rowId: '0' }, true);
    });
    await expect(page.locator('#grid .grid-container')).toHaveCount(0);
    await expect(page.locator('#secondary-grid [role="grid"]')).toHaveAttribute(
        'aria-rowcount',
        '2',
    );
    expect(
        await page.evaluate(
            () => window.nextGridInteractionFixture.secondary!.getSelectionState().rowIds,
        ),
    ).toEqual(['0']);
    expect(errors).toEqual([]);
    await page.evaluate(() => window.nextGridInteractionFixture.secondary!.destroy());
});
