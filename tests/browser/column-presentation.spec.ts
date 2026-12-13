import { expect, test } from '@playwright/test';
import type { ColumnDef } from '../../src/types';

declare global {
    interface Window {
        presentation: {
            calls: number;
            update(): void;
            edit(): boolean;
            processing(): number[];
        };
    }
}

test.beforeEach(async ({ page }) => {
    await page.goto('/package-entries.html');
    await page.waitForFunction(() => Boolean(window.nextGridPackage));
});

test('supplied pins receive data callbacks, synthetic groups and totals do not', async ({
    page,
}) => {
    await page.evaluate(() => {
        type Row = { team: string; amount: number };
        new window.nextGridPackage.Grid<Row>({
            container: document.querySelector<HTMLElement>('#grid')!,
            columnDefs: [
                { key: 'team', cellClass: 'team-cell' },
                {
                    key: 'amount',
                    cellDataType: 'number',
                    cellClass: ({ data }): string => {
                        if (!data) throw new Error('Synthetic row passed to cellClass');
                        return data.team === 'Pin' ? 'supplied' : 'regular';
                    },
                },
            ],
            getRowId: (row): string => row.team,
            rowData: [
                { team: 'A', amount: 1 },
                { team: 'B', amount: 2 },
            ],
            rowGrouping: { columns: ['team'] },
            defaultExpandedDepth: 'all',
            grandTotal: true,
            pinnedTotals: { grand: 'bottom', placement: 'copy' },
            pinnedRows: { top: [{ id: 'pin', data: { team: 'Pin', amount: 3 } }] },
        });
    });
    await expect(page.locator('.grid-pinned-rows-top .supplied')).toHaveCSS('text-align', 'end');
    await expect(page.locator('.regular')).toHaveCount(2);
    await expect(page.locator('.grid-pinned-rows-bottom .team-cell')).toHaveCount(1);
    await expect(
        page.locator('.grid-pinned-rows-bottom .grid-cell[data-column-id="amount"]'),
    ).toHaveCSS('text-align', 'end');
    await expect(page.locator('.grid-cell-error')).toHaveCount(0);
});

test('contains a class callback error in the affected cell', async ({ page }) => {
    await page.evaluate(() => {
        new window.nextGridPackage.Grid<{ amount: number }>({
            container: document.querySelector<HTMLElement>('#grid')!,
            rowData: [{ amount: -1 }, { amount: 2 }],
            columnDefs: [
                {
                    key: 'amount',
                    cellClass: ({ data }): string => {
                        if (data.amount < 0) throw new Error('Class failed');
                        return 'positive';
                    },
                },
            ],
        });
    });
    await expect(page.locator('.grid-cell-error')).toHaveCount(1);
    await expect(page.locator('.positive')).toHaveText('2');
});

for (const direction of ['ltr', 'rtl'] as const) {
    test(`recycles classes and updates alignment without processing in ${direction}`, async ({
        page,
    }) => {
        await page.evaluate((direction) => {
            type Row = { amount: number; name: string };
            let comparisons = 0;
            let filters = 0;
            let calls = 0;
            const name: ColumnDef<Row> = { key: 'name', align: 'center' };
            const amount: ColumnDef<Row> = {
                key: 'amount',
                cellDataType: 'number',
                isEditable: true,
                isSortable: true,
                isFilterable: true,
                comparator: ({ dataA, dataB }) => {
                    comparisons++;
                    return dataA.amount - dataB.amount;
                },
                filterPredicate: () => {
                    filters++;
                    return true;
                },
                formatter: ({ value }) => `#${value}`,
                headerClass: ['old-title grid-focus-active', 'old-title'],
                cellClass: ({ data, colId, value, formattedValue }) => {
                    calls++;
                    if (
                        colId !== 'amount' ||
                        data.amount !== value ||
                        formattedValue !== `#${value}`
                    )
                        throw new Error('Wrong class callback arguments');
                    return data.amount < 100
                        ? 'early grid-cell-error next-grid-theme-dark'
                        : 'late';
                },
            };
            const grid = new window.nextGridPackage.Grid<Row>({
                container: document.querySelector<HTMLElement>('#grid')!,
                columnDefs: [name, amount],
                direction,
                rowData: Array.from({ length: 500 }, (_, amount) => ({ amount, name: 'Item' })),
            });
            grid.setSortModel([{ colId: 'amount', direction: 'asc' }]);
            grid.setFilterModel({ amount: { type: 'number', operator: 'greaterThan', value: -1 } });
            window.presentation = {
                get calls(): number {
                    return calls;
                },
                processing: (): number[] => [comparisons, filters],
                edit: (): boolean =>
                    grid.startEditing({ row: { displayIndex: 0 }, colId: 'amount' }),
                update: (): void =>
                    grid.setColumnDefs([
                        name,
                        {
                            ...amount,
                            align: 'start',
                            headerClass: 'new-title',
                            cellClass: ['new-cell'],
                        },
                    ]),
            };
        }, direction);
        const header = page.locator('.grid-header-cell[data-column-id="amount"]');
        const cells = page.locator('.grid-body .grid-cell[data-column-id="amount"]');
        const first = page.locator(
            '.grid-row[data-row-index="0"] .grid-cell[data-column-id="amount"]',
        );
        await expect(first).toHaveClass(/early/);
        await expect(first).toHaveCSS('text-align', 'end');
        await expect(first).toHaveCSS('font-variant-numeric', /tabular-nums/);
        await expect(header).toHaveCSS('text-align', 'end');
        await expect(header).toHaveClass(/old-title/);
        await expect(header).not.toHaveClass(/grid-focus-active/);
        await expect(
            page.locator('.grid-body .grid-cell[data-column-id="name"]').first(),
        ).toHaveCSS('text-align', 'center');
        await expect(
            page.locator('.grid-body .grid-cell:is(.grid-cell-error,.next-grid-theme-dark)'),
        ).toHaveCount(0);
        const viewport = page.locator('.grid-body-viewport');
        const calls = await page.evaluate(() => window.presentation.calls);
        await viewport.evaluate(async (el) => {
            el.dispatchEvent(new Event('scroll'));
            await new Promise<void>((resolve) =>
                requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
            );
        });
        expect(await page.evaluate(() => window.presentation.calls)).toBe(calls);
        await viewport.evaluate((el) => {
            el.scrollTop = el.scrollHeight;
        });
        await expect(cells.first()).toHaveClass(/late/);
        await expect(page.locator('.grid-body .early')).toHaveCount(0);
        await viewport.evaluate((el) => {
            el.scrollTop = 0;
        });
        await expect(first).toHaveClass(/early/);
        await page.evaluate(() => window.presentation.edit());
        await expect(page.locator('.grid-editor input')).toHaveCSS('text-align', 'end');
        await page.keyboard.press('Escape');
        const before = await page.evaluate(() => window.presentation.processing());
        expect(before.every((count) => count > 0)).toBe(true);
        await page.evaluate(() => window.presentation.update());
        await expect(header).toHaveClass(/new-title/);
        await expect(header).toHaveCSS('text-align', 'start');
        await expect(first).toHaveClass(/new-cell/);
        await expect(first).toHaveCSS('text-align', 'start');
        await expect(page.locator('.old-title,.early,.late')).toHaveCount(0);
        expect(await page.evaluate(() => window.presentation.processing())).toEqual(before);
    });
}
