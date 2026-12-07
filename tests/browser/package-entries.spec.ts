import { expect, test, type Page } from '@playwright/test';

/**
 * The public package entries `next-grid-js`, `next-grid-js/core`, `next-grid-js/clipboard`,
 * `next-grid-js/export`, `next-grid-js/detail` and `next-grid-js/full-width`, imported by name. They resolve to `src` by default and to an installed `npm pack` archive when
 * NEXTGRID_PACKAGE_DIR is set (npm run test:package). Public behavior only.
 */

type Kind = 'full' | 'core' | 'coreExport' | 'coreClipboard' | 'fullRows' | 'coreRows';

async function mount(page: Page, kind: Kind): Promise<void> {
    await page.evaluate((kind) => {
        const { Grid, CoreGrid, ClipboardModule, ExportModule, DetailModule, FullWidthModule } =
            window.nextGridPackage;
        const state = window as unknown as { packageGrid?: { destroy(): void } };
        state.packageGrid?.destroy();
        const container = document.querySelector<HTMLElement>('#grid')!;
        const rows = Array.from({ length: 200 }, (_, index) => ({
            id: `r${index}`,
            name: `Name ${index}`,
            amount: index,
        }));
        type Row = (typeof rows)[number];
        const options = {
            container,
            rowData: rows,
            getRowId: (row: Row): string => row.id,
            columnDefs: [
                { colId: 'name', key: 'name' as const, name: 'Name', isSortable: true },
                { colId: 'amount', key: 'amount' as const, name: 'Amount' },
            ],
        };
        type Content = { element: HTMLElement; destroy(): void };
        const content = (text: string): Content => {
            const element = document.createElement('div');
            element.className = 'package-row-content';
            element.textContent = text;
            return { element, destroy: (): void => {} };
        };
        // Row 1 is full-width; every other row is a detail master.
        const rowOptions = {
            ...options,
            getFullWidth: ({ data }: { data: Row }): boolean => data.amount === 1,
            fullWidthRenderer: ({ data }: { data: Row }): Content => content(`Full ${data.id}`),
            detail: {
                isMaster: ({ data }: { data: Row }): boolean => data.amount !== 1,
                renderer: ({ data }: { data: Row }): Content => content(`Detail ${data.id}`),
                estimatedHeight: 40,
            },
        };
        if (kind === 'fullRows' || kind === 'coreRows') {
            state.packageGrid =
                kind === 'fullRows'
                    ? new Grid<Row>(rowOptions)
                    : new CoreGrid<Row>({
                          ...rowOptions,
                          modules: [DetailModule, FullWidthModule],
                      });
            return;
        }
        state.packageGrid =
            kind === 'full'
                ? new Grid<Row>({ ...options, dataExport: { formats: ['csv', 'json'] } })
                : kind === 'core'
                  ? new CoreGrid<Row>(options)
                  : kind === 'coreClipboard'
                    ? new CoreGrid<Row>({ ...options, modules: [ClipboardModule], clipboard: {} })
                    : new CoreGrid<Row>({
                          ...options,
                          modules: [ExportModule],
                          dataExport: { formats: 'xlsx', fileName: 'members' },
                      });
    }, kind);
}

const call = (
    page: Page,
    source: string,
): Promise<{ ok: boolean; value?: unknown; message?: string }> =>
    page.evaluate(async (source) => {
        const grid = (window as unknown as { packageGrid: unknown }).packageGrid;
        try {
            const value = await (new Function('grid', `return ${source}`)(
                grid,
            ) as Promise<unknown>);
            return { ok: true, value };
        } catch (error) {
            return { ok: false, message: (error as Error).message };
        }
    }, source);

test.beforeEach(async ({ page }) => {
    await page.goto('/package-entries.html');
    await page.waitForFunction(() => Boolean(window.nextGridPackage));
});

test('the root entry renders, styles and exports', async ({ page }) => {
    await mount(page, 'full');
    await expect(page.getByRole('columnheader', { name: 'Name' })).toBeVisible();
    await expect(
        page.locator('#grid .grid-row[data-row-index="0"] .grid-cell[data-column-id="name"]'),
    ).toHaveText('Name 0');
    // The stylesheet entry is applied: the container gets its token-driven border.
    expect(
        await page
            .locator('#grid .grid-container')
            .evaluate((element) => getComputedStyle(element).borderTopStyle),
    ).toBe('solid');
    await expect(page.locator('#grid .grid-export-format option')).toHaveText(['CSV', 'JSON']);
    const result = await call(page, "grid.exportData({ format: 'json' }).then((r) => r.rowCount)");
    expect(result).toEqual({ ok: true, value: 200 });
});

test('the core entry has no export without ExportModule', async ({ page }) => {
    await mount(page, 'core');
    await expect(page.locator('#grid .grid-row[data-row-index="0"]')).toHaveCount(1);
    await expect(page.locator('#grid .grid-export')).toHaveCount(0);
    expect(await call(page, "grid.exportData({ format: 'csv' })")).toEqual({
        ok: false,
        message: 'exportData requires ExportModule',
    });
});

test('the core entry with ExportModule downloads from the footer', async ({ page }) => {
    await mount(page, 'coreExport');
    const button = page.getByRole('button', { name: 'Export Excel' });
    await expect(button).toBeVisible();
    const download = page.waitForEvent('download');
    await button.click();
    expect((await download).suggestedFilename()).toBe('members.xlsx');
});

test('both entries share one core class', async ({ page }) => {
    const identity = await page.evaluate(() => {
        const { Grid, CoreGrid } = window.nextGridPackage;
        const container = document.createElement('div');
        document.body.appendChild(container);
        const full = new Grid({ container, rowData: [], columnDefs: [] });
        const result = {
            fullIsCore: full instanceof CoreGrid,
            subclass: Object.getPrototypeOf(Grid) === CoreGrid,
        };
        full.destroy();
        container.remove();
        return result;
    });
    expect(identity).toEqual({ fullIsCore: true, subclass: true });
});

test('the core entry with ClipboardModule copies the focused cell', async ({ page }) => {
    await mount(page, 'core');
    expect(await call(page, 'grid.getClipboardText()')).toEqual({
        ok: false,
        message: 'getClipboardText requires ClipboardModule',
    });
    await mount(page, 'coreClipboard');
    await page
        .locator('#grid .grid-row[data-row-index="0"] .grid-cell[data-column-id="name"]')
        .click();
    expect(await call(page, 'grid.getClipboardText()')).toEqual({ ok: true, value: 'Name 0' });
});

test('the core entry rejects detail and full-width rows without their modules', async ({
    page,
}) => {
    await mount(page, 'core');
    expect(await call(page, 'grid.getDetailState()')).toEqual({
        ok: true,
        value: { version: 1, expanded: [] },
    });
    expect(await call(page, 'grid.setDetailExpanded({ displayIndex: 0 }, true)')).toEqual({
        ok: true,
        value: false,
    });
    const messages = await page.evaluate(() => {
        const { CoreGrid } = window.nextGridPackage;
        const attempt = (options: object): string => {
            const container = document.createElement('div');
            try {
                new CoreGrid({ container, rowData: [], columnDefs: [], ...options });
                return 'created';
            } catch (error) {
                return (error as Error).message;
            } finally {
                container.remove();
            }
        };
        const element = (): { element: HTMLElement; destroy(): void } => ({
            element: document.createElement('div'),
            destroy: (): void => {},
        });
        return [
            attempt({ detail: { isMaster: (): boolean => true, renderer: element } }),
            attempt({ getFullWidth: (): boolean => false, fullWidthRenderer: element }),
        ];
    });
    expect(messages).toEqual([
        'Grid option "detail" requires DetailModule',
        'Grid option "getFullWidth" requires FullWidthModule',
    ]);
});

for (const kind of ['fullRows', 'coreRows'] as const)
    test(`${kind === 'fullRows' ? 'the root entry' : 'the core entry with DetailModule and FullWidthModule'} renders detail and full-width rows`, async ({
        page,
    }) => {
        await mount(page, kind);
        await expect(
            page.locator('#grid .package-row-content', { hasText: 'Full r1' }),
        ).toBeVisible();
        expect(await call(page, 'grid.setDetailExpanded({ displayIndex: 0 }, true)')).toEqual({
            ok: true,
            value: true,
        });
        await expect(
            page.locator('#grid .package-row-content', { hasText: 'Detail r0' }),
        ).toBeVisible();
        expect(await call(page, 'grid.getDetailState().expanded')).toEqual({
            ok: true,
            value: [{ rowId: 'r0' }],
        });
    });
