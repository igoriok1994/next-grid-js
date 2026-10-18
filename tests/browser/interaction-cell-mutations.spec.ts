import { expect, test } from '@playwright/test';
import type { Grid } from '../../src/grid/Grid.ts';

test.beforeEach(async ({ page }) => {
    await page.goto('/interaction-grid.html');
    await page.waitForFunction(() => window.nextGridInteractionFixture?.stats.frames.length > 1);
});

for (const direction of ['ltr', 'rtl'] as const) {
    test(`cell commands reuse pooled fragments and reconcile sorted focus/selection (${direction})`, async ({
        page,
    }) => {
        const result = await page.evaluate(async (direction) => {
            const fixture = window.nextGridInteractionFixture;
            const Constructor = fixture.grid.constructor as typeof Grid;
            fixture.grid.destroy();
            type Row = { id: string; value: number };
            let formats = 0;
            const grid = new Constructor<Row>({
                container: document.querySelector<HTMLElement>('#grid')!,
                direction,
                rowData: Array.from({ length: 100 }, (_, index) => ({
                    id: `r${index}`,
                    value: index,
                })),
                getRowId: (row): string => row.id,
                rowSelection: { mode: 'multiple' },
                cellSelection: { mode: 'range' },
                columnGroups: [{ groupId: 'all', children: ['id', 'value', 'double'] }],
                columnDefs: [
                    {
                        key: 'id',
                        width: 100,
                        pinned: 'start',
                        formatter: (p): string => {
                            formats++;
                            return String(p.value);
                        },
                    },
                    {
                        key: 'value',
                        width: 130,
                        isEditable: true,
                        cellDataType: 'number',
                        isSortable: true,
                        valueValidator: (p): 'Negative' | null =>
                            Number(p.newValue) < 0 ? 'Negative' : null,
                        formatter: (p): string => {
                            formats++;
                            return String(p.value);
                        },
                    },
                    {
                        colId: 'double',
                        width: 120,
                        pinned: 'end',
                        valueGetter: (p): number => p.data.value * 2,
                        formatter: (p): string => {
                            formats++;
                            return String(p.value);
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
                grid.setFocusedCell({ row: { rowId: 'r1' }, colId: 'value' });
                await settle();
                const oldNodes = new WeakSet(document.querySelectorAll('.grid-row, .grid-cell'));
                const events: string[] = [];
                grid.addEventListener('cellValuesChanged', (event) =>
                    events.push(`${event.type}:${event.origin}`),
                );
                formats = 0;
                const applied = grid.applyCellChanges([
                    { cell: { row: { rowId: 'r1' }, colId: 'value' }, newValue: '500' },
                ]);
                await settle();
                const changedFormats = formats;
                const text = document.querySelector(
                    '.grid-row[data-row-index="1"] .grid-cell[data-column-id="value"]',
                )?.textContent;
                const derived = document.querySelector(
                    '.grid-row[data-row-index="1"] .grid-cell[data-column-id="double"]',
                )?.textContent;
                formats = 0;
                const invalid = grid.applyCellChanges([
                    { cell: { row: { rowId: 'r1' }, colId: 'value' }, newValue: 10 },
                    { cell: { row: { rowId: 'r2' }, colId: 'value' }, newValue: -1 },
                ]);
                await settle();
                const rejectedFormats = formats;
                grid.setSortModel([{ colId: 'value', direction: 'desc' }]);
                await settle();
                return {
                    status: applied.status,
                    invalid: invalid.status,
                    text,
                    derived,
                    changedFormats,
                    rejectedFormats,
                    events,
                    focus: grid.getFocusPosition(),
                    selected: grid.isRowSelected({ rowId: 'r1' }),
                    sameNodes: [...document.querySelectorAll('.grid-row, .grid-cell')].every(
                        (node) => oldNodes.has(node),
                    ),
                };
            } finally {
                grid.destroy();
            }
        }, direction);
        expect(result).toMatchObject({
            status: 'applied',
            invalid: 'invalid',
            text: '500',
            derived: '1000',
            changedFormats: 3,
            rejectedFormats: 0,
            events: ['cellValuesChanged:api'],
            focus: { kind: 'cell', rowId: 'r1', displayIndex: 0, colId: 'value' },
            selected: true,
            sameNodes: true,
        });
    });
}

test('direct edit requests leave lazy data unchanged until externally acknowledged refresh', async ({
    page,
}) => {
    const result = await page.evaluate(async () => {
        const fixture = window.nextGridInteractionFixture;
        const Constructor = fixture.grid.constructor as typeof Grid;
        fixture.grid.destroy();
        let value = 5;
        let reads = 0;
        let setters = 0;
        const grid = new Constructor<{ value: number }>({
            container: document.querySelector<HTMLElement>('#grid')!,
            rowSource: {
                getRowCount: (): number => 1_000_000,
                getRow: (): { value: number } => {
                    reads++;
                    return { value };
                },
            },
            columnDefs: [
                {
                    key: 'value',
                    isEditable: true,
                    cellDataType: 'number',
                    valueSetter: (): { value: number } => {
                        setters++;
                        return { value: -1 };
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
            let requestValue: unknown;
            let oldEpoch = '';
            grid.addEventListener('cellEditRequest', (event) => {
                requestValue = event.changes[0].newValue;
                oldEpoch = event.dataEpoch;
            });
            const start = reads;
            const requested = grid.applyCellChanges([
                { cell: { row: { displayIndex: 0 }, colId: 'value' }, newValue: '9' },
            ]);
            const commandReads = reads - start;
            await settle();
            const before = document.querySelector(
                '.grid-row[data-row-index="0"] .grid-cell',
            )?.textContent;
            value = Number(requestValue);
            grid.refreshRows();
            await settle();
            const after = document.querySelector(
                '.grid-row[data-row-index="0"] .grid-cell',
            )?.textContent;
            return {
                requested: requested.status,
                before,
                after,
                commandReads,
                setters,
                stale: grid.applyCellChanges([], { dataEpoch: oldEpoch }).status,
            };
        } finally {
            grid.destroy();
        }
    });
    expect(result).toMatchObject({
        requested: 'requested',
        before: '5',
        after: '9',
        setters: 0,
        stale: 'stale',
    });
    expect(result.commandReads).toBeLessThanOrEqual(2);
});

test('logical edit APIs preserve invalid sessions and publish a single corrected commit', async ({
    page,
}) => {
    const result = await page.evaluate(async () => {
        const f = window.nextGridInteractionFixture;
        const Constructor = f.grid.constructor as typeof Grid;
        f.grid.destroy();
        const grid = new Constructor<{ id: string; value: number }>({
            container: document.querySelector<HTMLElement>('#grid')!,
            rowData: [
                { id: 'a', value: 1 },
                { id: 'b', value: 2 },
            ],
            getRowId: (row): string => row.id,
            rowSelection: { mode: 'multiple' },
            columnDefs: [
                {
                    key: 'value',
                    isEditable: true,
                    cellDataType: 'number',
                    isSortable: true,
                    valueValidator: (p): 'Negative' | null =>
                        Number(p.newValue) < 0 ? 'Negative' : null,
                },
            ],
        });
        const settle = (): Promise<void> =>
            new Promise((resolve) =>
                requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
            );
        try {
            await settle();
            grid.setFocusedCell({ row: { rowId: 'a' }, colId: 'value' });
            grid.setRowSelected({ rowId: 'a' }, true);
            const opened = grid.startEditing({ row: { rowId: 'a' }, colId: 'value' });
            const token = grid.getEditSession()?.token;
            const invalid = grid.commitEditing(-1);
            const retained = grid.getEditSession();
            const events: string[] = [];
            grid.addEventListener('editSessionChanged', (e) =>
                events.push(`${e.type}:${e.reason}`),
            );
            grid.addEventListener('cellValuesChanged', (e) => events.push(`${e.type}:${e.origin}`));
            const committed = grid.commitEditing('7');
            await settle();
            return {
                opened,
                invalid: invalid?.status,
                retained: retained?.token === token,
                message: retained?.validationMessage,
                committed: committed?.status,
                session: grid.getEditSession(),
                selected: grid.isRowSelected({ rowId: 'a' }),
                text: document.querySelector('.grid-row[data-row-index="0"] .grid-cell')
                    ?.textContent,
                events,
            };
        } finally {
            grid.destroy();
        }
    });
    expect(result).toEqual({
        opened: true,
        invalid: 'invalid',
        retained: true,
        message: 'Negative',
        committed: 'applied',
        session: null,
        selected: true,
        text: '7',
        events: ['editSessionChanged:commit', 'cellValuesChanged:edit'],
    });
});

test('logical editor retains rejected commands and closes on accepted hide/refresh', async ({
    page,
}) => {
    const result = await page.evaluate(async () => {
        const f = window.nextGridInteractionFixture;
        const Constructor = f.grid.constructor as typeof Grid;
        f.grid.destroy();
        const grid = new Constructor<{ value: number }>({
            container: document.querySelector<HTMLElement>('#grid')!,
            rowData: [{ value: 1 }],
            columnDefs: [{ key: 'value', isEditable: true }],
        });
        try {
            const cell = { row: { displayIndex: 0 }, colId: 'value' };
            grid.startEditing(cell);
            const token = grid.getEditSession()?.token;
            grid.applyRowTransaction({});
            let rejected = false;
            try {
                grid.setColumnWidth('value', -1);
            } catch {
                rejected = true;
            }
            const retained = grid.getEditSession()?.token === token;
            grid.setColumnVisibility('value', false);
            const hidden = grid.getEditSession();
            grid.setColumnVisibility('value', true);
            grid.startEditing(cell);
            grid.refreshRows();
            return {
                rejected,
                retained,
                hidden,
                refreshed: grid.getEditSession(),
                cancelled: grid.cancelEditing(),
            };
        } finally {
            grid.destroy();
        }
    });
    expect(result).toEqual({
        rejected: true,
        retained: true,
        hidden: null,
        refreshed: null,
        cancelled: false,
    });
});

test('retained Grid releases the initial edit value on replacement and teardown (Chromium GC)', async ({
    page,
    browserName,
}) => {
    await page.evaluate(() => {
        const f = window.nextGridInteractionFixture;
        const Constructor = f.grid.constructor as typeof Grid;
        f.grid.destroy();
        const value = { payload: new Array(1000).fill('edit-initial-value') };
        const grid = new Constructor<{ value: object }>({
            container: document.querySelector<HTMLElement>('#grid')!,
            rowData: [{ value }],
            columnDefs: [{ key: 'value', isEditable: true }],
        });
        grid.startEditing({ row: { displayIndex: 0 }, colId: 'value' });
        grid.setRowData([]);
        Reflect.set(window, 'editRetentionProbe', { grid, value: new WeakRef(value) });
    });
    const session = browserName === 'chromium' ? await page.context().newCDPSession(page) : null;
    if (session) {
        await session.send('HeapProfiler.collectGarbage');
        await session.send('HeapProfiler.collectGarbage');
        expect(
            await page.evaluate(() => {
                const probe = Reflect.get(window, 'editRetentionProbe') as {
                    value: WeakRef<object>;
                };
                return Boolean(probe.value.deref());
            }),
        ).toBe(false);
    }
    expect(
        await page.evaluate(() => {
            const probe = Reflect.get(window, 'editRetentionProbe') as {
                grid: Grid<{ value: object }>;
            };
            const before = probe.grid.getEditSession();
            probe.grid.destroy();
            const after = probe.grid.getEditSession();
            Reflect.deleteProperty(window, 'editRetentionProbe');
            return { before, after, nodes: document.querySelectorAll('.grid-container').length };
        }),
    ).toEqual({ before: null, after: null, nodes: 0 });
    await session?.detach();
});

test('direct request observer errors cannot retain an accepted editor session', async ({
    page,
}) => {
    const result = await page.evaluate(() => {
        const f = window.nextGridInteractionFixture;
        const Constructor = f.grid.constructor as typeof Grid;
        f.grid.destroy();
        const grid = new Constructor<{ value: number }>({
            container: document.querySelector<HTMLElement>('#grid')!,
            rowSource: {
                getRowCount: (): number => 1_000_000,
                getRow: (): { value: number } => ({ value: 5 }),
            },
            columnDefs: [{ key: 'value', isEditable: true }],
        });
        try {
            grid.startEditing({ row: { displayIndex: 0 }, colId: 'value' });
            let delivered = 0;
            grid.addEventListener('cellEditRequest', (): never => {
                delivered++;
                throw new Error('observer failure');
            });
            let threw = false;
            try {
                grid.commitEditing(9);
            } catch (error) {
                threw = error instanceof AggregateError;
            }
            return { threw, delivered, session: grid.getEditSession() };
        } finally {
            grid.destroy();
        }
    });
    expect(result).toEqual({ threw: true, delivered: 1, session: null });
});
