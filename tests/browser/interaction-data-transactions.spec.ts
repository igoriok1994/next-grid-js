import { expect, test } from '@playwright/test';
import type { SourceFixtureGrid as Grid } from './harness/SourceFixtureGrid';
import type { RowTransactionResult } from '../../src/types.ts';

interface RetentionProbe {
    grid: Grid<{ id: string; value: number }>;
    oldRow: WeakRef<object>;
    currentRow: WeakRef<object>;
    result: Readonly<RowTransactionResult>;
}

test.beforeEach(async ({ page }) => {
    await page.goto('/interaction-grid.html');
    await page.waitForFunction(() => window.nextGridInteractionFixture?.stats.frames.length > 1);
});

test('row-key updates and key swaps preserve selection, atomic failures and undo ownership', async ({
    page,
}) => {
    const report = await page.evaluate(async () => {
        const fixture = window.nextGridInteractionFixture;
        const Constructor = fixture.grid.constructor as typeof Grid;
        fixture.grid.destroy();
        const grid = new Constructor<{ id: string; value: number }>({
            container: document.querySelector<HTMLElement>('#grid')!,
            rowData: [
                { id: 'a', value: 1 },
                { id: 'b', value: 2 },
                { id: 'c', value: 3 },
            ],
            rowKey: 'id',
            rowSelection: { mode: 'multiple' },
            history: {},
            columnDefs: [{ key: 'id' }, { key: 'value', isEditable: true }],
        });
        const settle = (): Promise<void> =>
            new Promise((resolve) =>
                requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
            );
        const values = (): string[] =>
            [
                ...document.querySelectorAll<HTMLElement>(
                    '#grid .grid-body .grid-row[data-row-index] [data-column-id="value"]',
                ),
            ]
                .filter((cell) => cell.closest<HTMLElement>('.grid-row')!.dataset.rowIndex !== '-1')
                .sort(
                    (left, right) =>
                        Number(left.closest<HTMLElement>('.grid-row')!.dataset.rowIndex) -
                        Number(right.closest<HTMLElement>('.grid-row')!.dataset.rowIndex),
                )
                .map((cell) => cell.textContent ?? '');
        await settle();
        grid.selectAllRows('page');
        const ids = grid.getSelectionState().rowIds;
        if (ids.length !== 3) throw new Error('Missing actual row-key identities');
        grid.clearSelection();
        grid.setRowSelected({ rowId: ids[0] }, true);
        await settle();
        const nodes = new Set(document.querySelectorAll('#grid .grid-cell'));
        try {
            grid.applyRowTransaction({ update: [{ rowId: ids[0], data: { id: 'a', value: 8 } }] });
            await settle();
            const payload = values();
            grid.applyRowTransaction({
                update: [
                    { rowId: ids[1], data: { id: 'a', value: 2 } },
                    { rowId: ids[0], data: { id: 'b', value: 9 } },
                ],
            });
            await settle();
            const swapped = values();
            const selected = [
                ...document.querySelectorAll<HTMLElement>('#grid .grid-body .grid-row-selected'),
            ].map((row) => row.dataset.rowIndex);
            const before = {
                state: grid.getState(),
                history: grid.getHistoryState(),
                values: values(),
            };
            let duplicate = '';
            try {
                grid.applyRowTransaction({
                    update: [{ rowId: ids[1], data: { id: 'c', value: 10 } }],
                });
            } catch (error) {
                duplicate = error instanceof Error ? error.message : String(error);
            }
            await settle();
            const after = {
                state: grid.getState(),
                history: grid.getHistoryState(),
                values: values(),
            };
            const undo = grid.undo().status;
            await settle();
            const undone = values();
            const redo = grid.redo().status;
            await settle();
            return {
                payload,
                swapped,
                selected,
                before,
                after,
                duplicate,
                undo,
                redo,
                undone,
                redone: values(),
                selectedIdPreserved:
                    JSON.stringify(grid.getSelectionState().rowIds) === JSON.stringify([ids[0]]),
                nodesReused: [...document.querySelectorAll('#grid .grid-cell')].every((node) =>
                    nodes.has(node),
                ),
            };
        } finally {
            grid.destroy();
        }
    });
    expect(report.payload).toEqual(['8', '2', '3']);
    expect(report.swapped).toEqual(['9', '2', '3']);
    expect(report.selected).toEqual(['1']);
    expect(report.after).toEqual(report.before);
    expect(report.duplicate).toContain('Duplicate row ID');
    expect(report.undo).toBe('applied');
    expect(report.redo).toBe('applied');
    expect(report.undone).toEqual(['8', '2', '3']);
    expect(report.redone).toEqual(['9', '2', '3']);
    expect(report.selectedIdPreserved).toBe(true);
    expect(report.nodesReused).toBe(true);
});

for (const grouped of [false, true])
    test(`retained Grid and transaction result release owned rows on replacement/destroy (grouped=${grouped}, Chromium GC)`, async ({
        page,
        browserName,
    }) => {
        await page.evaluate(async (grouped) => {
            const f = window.nextGridInteractionFixture;
            const Constructor = f.grid.constructor as typeof Grid;
            f.grid.destroy();
            const oldRow = { id: 'a', value: 1 };
            const currentRow = { id: 'a', value: 2 };
            const common = {
                container: document.querySelector<HTMLElement>('#grid')!,
                rowData: [oldRow, { id: 'b', value: 3 }],
                rowKey: 'id' as const,
                columnDefs: [{ key: 'id' as const }, { key: 'value' as const }],
            };
            const grid = new Constructor<{ id: string; value: number }>(
                grouped
                    ? {
                          ...common,
                          rowGrouping: { columns: ['id'] },
                          valueColumns: [{ colId: 'value', aggFunc: 'sum' }],
                          defaultExpandedDepth: 'all',
                      }
                    : common,
            );
            const settle = (): Promise<void> =>
                new Promise((resolve) =>
                    requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
                );
            await settle();
            const pipeline = Reflect.get(grid, 'commandPipeline') as {
                getIdentityModel(): { getRowId(index: number): string };
            };
            const result = grid.applyRowTransaction({
                update: [
                    {
                        rowId: pipeline.getIdentityModel().getRowId(0),
                        data: currentRow,
                    },
                ],
            });
            await settle();
            const probe: RetentionProbe = {
                grid,
                result,
                oldRow: new WeakRef(oldRow),
                currentRow: new WeakRef(currentRow),
            };
            Reflect.set(window, 'rowTransactionRetention', probe);
        }, grouped);
        const session =
            browserName === 'chromium' ? await page.context().newCDPSession(page) : null;
        if (session) {
            await session.send('HeapProfiler.collectGarbage');
            await session.send('HeapProfiler.collectGarbage');
            expect(
                await page.evaluate(() => {
                    const probe = Reflect.get(window, 'rowTransactionRetention') as RetentionProbe;
                    return {
                        old: Boolean(probe.oldRow.deref()),
                        current: Boolean(probe.currentRow.deref()),
                    };
                }),
            ).toEqual({ old: false, current: true });
        }
        const cleanup = await page.evaluate(() => {
            const probe = Reflect.get(window, 'rowTransactionRetention') as RetentionProbe;
            probe.grid.destroy();
            const pipeline = Reflect.get(probe.grid, 'commandPipeline') as object;
            const rows = Reflect.get(pipeline, 'rowModel') as { getSourceRowCount(): number };
            const renderer = Reflect.get(probe.grid, 'rowRenderer') as object;
            return {
                rows: rows.getSourceRowCount(),
                identity: Reflect.get(pipeline, 'identityModel'),
                activeModel: Reflect.get(renderer, 'activeRowModel'),
                nodes: document.querySelectorAll('.grid-container').length,
                status: probe.result.status,
            };
        });
        expect(cleanup).toEqual({
            rows: 0,
            identity: null,
            activeModel: null,
            nodes: 0,
            status: 'applied',
        });
        if (session) {
            await session.send('HeapProfiler.collectGarbage');
            await session.send('HeapProfiler.collectGarbage');
            expect(
                await page.evaluate(() => {
                    const probe = Reflect.get(window, 'rowTransactionRetention') as RetentionProbe;
                    return {
                        old: Boolean(probe.oldRow.deref()),
                        current: Boolean(probe.currentRow.deref()),
                    };
                }),
            ).toEqual({ old: false, current: false });
            await session.detach();
        }
        await page.evaluate(() => Reflect.deleteProperty(window, 'rowTransactionRetention'));
    });

test('row data revisions distinguish changed formatter errors without repeating unrelated cell errors', async ({
    page,
}) => {
    const result = await page.evaluate(async () => {
        const f = window.nextGridInteractionFixture;
        const Constructor = f.grid.constructor as typeof Grid;
        f.grid.destroy();
        const grid = new Constructor<{ id: string; value: number }>({
            container: document.querySelector<HTMLElement>('#grid')!,
            rowData: Array.from({ length: 100 }, (_, index) => ({
                id: `r${index}`,
                value: index === 0 ? -1 : index,
            })),
            getRowId: (row): string => row.id,
            columnDefs: [
                {
                    key: 'value',
                    formatter: ({ data }): string => {
                        if (data.value < 0) throw new Error('Invalid cell value');
                        return String(data.value);
                    },
                },
            ],
        });
        const errors: string[] = [];
        grid.addEventListener('error', (event) =>
            errors.push(`${event.operation}:${event.sourceIndices?.join(',')}`),
        );
        const settle = (): Promise<void> =>
            new Promise((resolve) =>
                requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
            );
        try {
            await settle();
            errors.length = 0;
            grid.applyRowTransaction({ update: [{ rowId: 'r0', data: { id: 'r0', value: -2 } }] });
            await settle();
            const changed = [...errors];
            errors.length = 0;
            grid.applyRowTransaction({
                update: [{ rowId: 'r90', data: { id: 'r90', value: 900 } }],
            });
            await settle();
            const unrelated = [...errors];
            grid.refreshRows();
            await settle();
            return {
                changed,
                unrelated,
                refreshed: [...errors],
                invalidCells: document.querySelectorAll('.grid-cell-error[aria-invalid="true"]')
                    .length,
            };
        } finally {
            grid.destroy();
        }
    });
    expect(result).toEqual({
        changed: ['formatter:0'],
        unrelated: [],
        refreshed: ['formatter:0'],
        invalidCells: 1,
    });
});

for (const direction of ['ltr', 'rtl'] as const) {
    test(`row transactions preserve unrelated visible content, focus and pooled nodes (${direction})`, async ({
        page,
    }) => {
        const result = await page.evaluate(async (direction) => {
            const f = window.nextGridInteractionFixture;
            const Constructor = f.grid.constructor as typeof Grid;
            f.grid.destroy();
            type Row = { id: string; value: number };
            let formats = 0;
            const rows = Array.from({ length: 100 }, (_, index) =>
                Object.freeze({ id: `r${index}`, value: index }),
            );
            const grid = new Constructor<Row>({
                container: document.querySelector<HTMLElement>('#grid')!,
                direction,
                rowData: rows,
                getRowId: (row): string => row.id,
                rowSelection: { mode: 'multiple', showCheckbox: true, checkboxColId: 'id' },
                cellSelection: { mode: 'range' },
                columnGroups: [{ groupId: 'all', children: ['id', 'value', 'derived'] }],
                columnDefs: [
                    {
                        key: 'id',
                        width: 100,
                        pinned: 'start',
                        formatter: ({ value }): string => {
                            formats++;
                            return String(value);
                        },
                    },
                    {
                        key: 'value',
                        width: 150,
                        isSortable: true,
                        formatter: ({ value }): string => {
                            formats++;
                            return String(value);
                        },
                    },
                    {
                        colId: 'derived',
                        valueGetter: ({ data }): number => data.value * 2,
                        width: 120,
                        pinned: 'end',
                        formatter: ({ value }): string => {
                            formats++;
                            return String(value);
                        },
                    },
                ],
            });
            const settle = (): Promise<void> =>
                new Promise((resolve) =>
                    requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
                );
            try {
                await settle();
                grid.setRowSelected({ rowId: 'r1' }, true);
                grid.setCellRange(
                    { row: { rowId: 'r1' }, colId: 'value' },
                    { row: { rowId: 'r2' }, colId: 'value' },
                );
                grid.setFocusedCell({ row: { rowId: 'r1' }, colId: 'value' });
                await settle();
                const nodes = [...document.querySelectorAll('.grid-row, .grid-cell')];
                const retained = new WeakSet(nodes);
                const read = (row: number, column: string): string | null | undefined =>
                    document.querySelector(
                        `.grid-row[data-row-index="${row}"] .grid-cell[data-column-id="${column}"]`,
                    )?.textContent;
                formats = 0;
                grid.applyRowTransaction({
                    update: [{ rowId: 'r1', data: { id: 'r1', value: 500 } }],
                });
                await settle();
                const first = { formats, value: read(1, 'value'), derived: read(1, 'derived') };
                formats = 0;
                grid.applyRowTransaction({
                    update: [{ rowId: 'r90', data: { id: 'r90', value: 900 } }],
                });
                await settle();
                const offscreenFormats = formats;
                formats = 0;
                grid.applyRowTransaction({
                    update: [{ rowId: 'r1', data: { id: 'r1', value: 501 } }],
                });
                grid.applyRowTransaction({
                    update: [{ rowId: 'r2', data: { id: 'r2', value: 502 } }],
                });
                await settle();
                const batch = { formats, first: read(1, 'value'), second: read(2, 'value') };
                const now = [...document.querySelectorAll('.grid-row, .grid-cell')];
                const activeId = document
                    .querySelector('[role="grid"]')
                    ?.getAttribute('aria-activedescendant');
                return {
                    first,
                    offscreenFormats,
                    batch,
                    focus: grid.getFocusPosition(),
                    selected: grid.isRowSelected({ rowId: 'r1' }),
                    ranges: grid.getSelectionState().ranges.length,
                    sameNodes:
                        now.length === nodes.length && now.every((node) => retained.has(node)),
                    active: activeId ? document.getElementById(activeId)?.textContent : null,
                    original: rows[1].value,
                };
            } finally {
                grid.destroy();
            }
        }, direction);
        expect(result).toEqual({
            first: { formats: 3, value: '500', derived: '1000' },
            offscreenFormats: 0,
            batch: { formats: 6, first: '501', second: '502' },
            focus: { kind: 'cell', rowId: 'r1', displayIndex: 1, colId: 'value' },
            selected: true,
            ranges: 1,
            sameNodes: true,
            active: '501',
            original: 1,
        });
        await expect(page.locator('.grid-container')).toHaveCount(0);
    });
}

test('pending sort plus row changes never retain stale cell binding stamps', async ({ page }) => {
    const result = await page.evaluate(async () => {
        const f = window.nextGridInteractionFixture;
        const Constructor = f.grid.constructor as typeof Grid;
        f.grid.destroy();
        let fail = false;
        const grid = new Constructor<{ id: string; value: number }>({
            container: document.querySelector<HTMLElement>('#grid')!,
            rowData: Array.from({ length: 30 }, (_, index) => ({ id: `r${index}`, value: index })),
            getRowId: (row): string => row.id,
            columnDefs: [
                { key: 'id' },
                {
                    key: 'value',
                    isSortable: true,
                    valueGetter: ({ data }): number => {
                        if (fail) throw new Error('Processing rejected');
                        return data.value;
                    },
                },
            ],
        });
        const settle = (): Promise<void> =>
            new Promise((resolve) =>
                requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
            );
        const text = (): string[] =>
            ['id', 'value'].map(
                (colId) =>
                    document.querySelector(
                        `.grid-row[data-row-index="0"] .grid-cell[data-column-id="${colId}"]`,
                    )?.textContent ?? '',
            );
        try {
            await settle();
            grid.setSortModel([{ colId: 'value', direction: 'desc' }]);
            grid.applyRowTransaction({ update: [{ rowId: 'r0', data: { id: 'r0', value: 100 } }] });
            await settle();
            const sorted = text();
            const state = grid.getState();
            const cells = [...document.querySelectorAll('.grid-cell')].map(
                (cell) => cell.textContent,
            );
            fail = true;
            let rejected = false;
            try {
                grid.applyRowTransaction({
                    update: [{ rowId: 'r0', data: { id: 'r0', value: 200 } }],
                });
            } catch {
                rejected = true;
            }
            fail = false;
            await settle();
            return {
                sorted,
                rejected,
                stableState: JSON.stringify(state) === JSON.stringify(grid.getState()),
                stableCells:
                    JSON.stringify(cells) ===
                    JSON.stringify(
                        [...document.querySelectorAll('.grid-cell')].map(
                            (cell) => cell.textContent,
                        ),
                    ),
            };
        } finally {
            grid.destroy();
        }
    });
    expect(result).toEqual({
        sorted: ['r0', '100'],
        rejected: true,
        stableState: true,
        stableCells: true,
    });
});

for (const strategy of ['index', 'uuid'] as const) {
    test(`generated ${strategy} identity repaints selection after replacements and structural reset`, async ({
        page,
    }) => {
        const result = await page.evaluate(async (strategy) => {
            const f = window.nextGridInteractionFixture;
            f.create({
                rows: 100,
                columns: 5,
                pinned: true,
                generated: strategy,
                rowSelection: {
                    mode: 'multiple',
                    showCheckbox: true,
                    checkboxPlacement: 'selectionColumn',
                },
                cellSelection: { mode: 'range' },
            });
            const grid = f.grid;
            const settle = (): Promise<void> =>
                new Promise((resolve) =>
                    requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
                );
            await settle();
            grid.setFocusedCell({ row: { displayIndex: 1 }, colId: 'c0' });
            const focus = grid.getFocusPosition();
            if (focus?.kind !== 'cell' || !focus.rowId)
                throw new Error('Missing generated focus ID');
            grid.setRowSelected({ rowId: focus.rowId }, true);
            grid.setCellRange(
                { row: { rowId: focus.rowId }, colId: 'c0' },
                { row: { rowId: focus.rowId }, colId: 'c1' },
            );
            await settle();
            const changed = grid.applyRowTransaction({
                update: [{ rowId: focus.rowId, data: { id: 111, value: 500 } }],
            });
            await settle();
            const currentFocus = grid.getFocusPosition();
            const retained = {
                focus: currentFocus?.kind === 'cell' && currentFocus.rowId === focus.rowId,
                selected: grid.isRowSelected({ rowId: focus.rowId }),
                checked: document.querySelectorAll('.grid-row-checkbox:checked').length,
                ranges: grid.getSelectionState().ranges.length,
                text: document.querySelector(
                    '.grid-row[data-row-index="1"] .grid-cell[data-column-id="c0"]',
                )?.textContent,
                epoch: changed.dataEpoch === changed.previousDataEpoch,
            };
            const structural = grid.applyRowTransaction({ add: [{ id: 200, value: 200 }] });
            await settle();
            return {
                retained,
                reset: {
                    epoch: structural.dataEpoch !== structural.previousDataEpoch,
                    focus: grid.getFocusPosition(),
                    selected: grid.getSelectionState().rowIds.length,
                    checked: document.querySelectorAll('.grid-row-checkbox:checked').length,
                    ranges: grid.getSelectionState().ranges.length,
                },
            };
        }, strategy);
        expect(result).toEqual({
            retained: {
                focus: true,
                selected: true,
                checked: 1,
                ranges: 1,
                text: '111:c0',
                epoch: true,
            },
            reset: { epoch: true, focus: null, selected: 0, checked: 0, ranges: 0 },
        });
    });
}
