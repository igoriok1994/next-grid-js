import { expect, test, type Page } from '@playwright/test';

/**
 * The module contract of Phase 9: the core class without `ExportModule` or `ClipboardModule`, the
 * core class with them, and the root class that adds every module.
 */

type Row = { id: string; name: string; amount: number };

/** Modules the core class installs by itself while detail and full-width are still in `./core`. */
const CORE_DEFAULT_MODULES = ['detail', 'full-width'];

async function setup(page: Page): Promise<void> {
    await page.goto('/interaction-grid.html');
    await page.waitForFunction(() => window.nextGridInteractionFixture?.stats.frames.length > 1);
    await page.evaluate(() => {
        window.nextGridInteractionFixture.grid.destroy();
        (window as unknown as { gridErrors: string[] }).gridErrors = [];
    });
}

/** Builds a grid in `#grid` from the named class with optional extra options. */
async function mount(
    page: Page,
    kind: 'core' | 'full',
    extra:
        | 'none'
        | 'export'
        | 'exportXlsx'
        | 'exportModuleOnly'
        | 'menuExportItem'
        | 'clipboard'
        | 'menuCopyItem' = 'none',
): Promise<void> {
    await page.evaluate(
        ({ kind, extra }) => {
            const { CoreGrid, FullGrid, ClipboardModule, ExportModule } = window.nextGridModules;
            const previous = (window as unknown as { moduleGrid?: { destroy(): void } }).moduleGrid;
            try {
                previous?.destroy();
            } catch {
                // A test may already have destroyed it.
            }
            const Constructor = kind === 'core' ? CoreGrid : FullGrid;
            const rows: Row[] = Array.from({ length: 20 }, (_, index) => ({
                id: `r${index}`,
                name: `Name ${index}`,
                amount: index * 10,
            }));
            const errors = (window as unknown as { gridErrors: string[] }).gridErrors;
            const grid = new Constructor<Row>({
                container: document.querySelector<HTMLElement>('#grid')!,
                rowData: rows,
                getRowId: (row: Row): string => row.id,
                columnDefs: [
                    { colId: 'name', key: 'name', name: 'Name', isEditable: true },
                    { colId: 'amount', key: 'amount', name: 'Amount' },
                ],
                ...(extra === 'export' || extra === 'exportXlsx'
                    ? { modules: [ExportModule, ExportModule] }
                    : extra === 'exportModuleOnly'
                      ? { modules: [ExportModule] }
                      : extra === 'clipboard'
                        ? { modules: [ClipboardModule], clipboard: {} }
                        : {}),
                ...(extra === 'export'
                    ? { dataExport: { formats: ['csv', 'json'] as const } }
                    : {}),
                ...(extra === 'exportXlsx' ? { dataExport: { formats: 'xlsx' as const } } : {}),
                ...(extra === 'menuExportItem'
                    ? {
                          bodyMenu: {
                              getMenuItems: (): readonly {
                                  kind: 'builtin';
                                  id: 'export-csv';
                              }[] => [{ kind: 'builtin' as const, id: 'export-csv' as const }],
                          },
                      }
                    : {}),
                ...(extra === 'menuCopyItem'
                    ? {
                          bodyMenu: {
                              getMenuItems: (): readonly {
                                  kind: 'builtin';
                                  id: 'copy';
                              }[] => [{ kind: 'builtin' as const, id: 'copy' as const }],
                          },
                      }
                    : {}),
            });
            grid.addEventListener('error', (event) =>
                errors.push(`${event.operation}:${event.message}`),
            );
            (window as unknown as { moduleGrid: unknown }).moduleGrid = grid;
        },
        { kind, extra },
    );
}

const gridCall = <R>(page: Page, call: string): Promise<R> =>
    page.evaluate(async (source) => {
        const grid = (window as unknown as { moduleGrid: Record<string, unknown> }).moduleGrid;
        try {
            const result = await (new Function('grid', `return ${source}`)(
                grid,
            ) as Promise<unknown>);
            return { ok: true, value: result } as unknown as R;
        } catch (error) {
            return { ok: false, message: (error as Error).message } as unknown as R;
        }
    }, call);

test.beforeEach(async ({ page }) => {
    await setup(page);
});

test('the core class without ExportModule accepts no or disabled export options', async ({
    page,
}) => {
    await mount(page, 'core');
    await expect(page.locator('#grid .grid-export')).toHaveCount(0);
    const result = await page.evaluate(() => {
        const { CoreGrid } = window.nextGridModules;
        const container = document.createElement('div');
        container.style.cssText = 'width: 300px; height: 200px';
        document.body.appendChild(container);
        const grid = new CoreGrid({ container, rowData: [], columnDefs: [], dataExport: false });
        grid.destroy();
        container.remove();
        return 'mounted';
    });
    expect(result).toBe('mounted');
});

test('an active export option without ExportModule fails before mounting', async ({ page }) => {
    const message = await page.evaluate(() => {
        const { CoreGrid } = window.nextGridModules;
        const container = document.createElement('div');
        document.body.appendChild(container);
        try {
            new CoreGrid({ container, rowData: [], columnDefs: [], dataExport: {} });
            return 'mounted';
        } catch (error) {
            return `${(error as Error).message}|children:${container.childElementCount}`;
        } finally {
            container.remove();
        }
    });
    expect(message).toBe('Grid option "dataExport" requires ExportModule|children:0');
});

test('export API methods without ExportModule reject and name the module', async ({ page }) => {
    await mount(page, 'core');
    expect(await gridCall(page, "grid.exportData({ format: 'csv' })")).toEqual({
        ok: false,
        message: 'exportData requires ExportModule',
    });
    expect(await gridCall(page, "grid.downloadExport({ format: 'csv' })")).toEqual({
        ok: false,
        message: 'downloadExport requires ExportModule',
    });
    await page.evaluate(() =>
        (window as unknown as { moduleGrid: { destroy(): void } }).moduleGrid.destroy(),
    );
    expect(await gridCall(page, "grid.exportData({ format: 'csv' })")).toEqual({
        ok: false,
        message: 'Cannot use a destroyed grid',
    });
});

test('an explicit export menu item without ExportModule reports the module and keeps the native menu', async ({
    page,
}) => {
    await mount(page, 'core', 'menuExportItem');
    await page
        .locator('#grid .grid-row[data-row-index="1"] .grid-cell[data-column-id="name"]')
        .click({ button: 'right' });
    await expect(page.getByRole('menu')).toHaveCount(0);
    expect(
        await page.evaluate(() => (window as unknown as { gridErrors: string[] }).gridErrors),
    ).toEqual(['bodyMenuProvider:Built-in menu item "export-csv" requires ExportModule']);
});

test('without ExportModule no export module instance is created', async ({ page }) => {
    await mount(page, 'core');
    expect(
        await page.evaluate(() =>
            window.nextGridModules.installedModules(
                (window as unknown as { moduleGrid: object }).moduleGrid,
            ),
        ),
    ).toEqual(CORE_DEFAULT_MODULES);
    await mount(page, 'core', 'exportModuleOnly');
    expect(
        await page.evaluate(() =>
            window.nextGridModules.installedModules(
                (window as unknown as { moduleGrid: object }).moduleGrid,
            ),
        ),
    ).toEqual([...CORE_DEFAULT_MODULES, 'export']);
    // Without an active `dataExport` the module adds no footer control or default menu items.
    await expect(page.locator('#grid .grid-export')).toHaveCount(0);
});

test('the core class with ExportModule exports, shows the footer control, and deduplicates', async ({
    page,
}) => {
    await mount(page, 'core', 'export');
    expect(
        await page.evaluate(() =>
            window.nextGridModules.installedModules(
                (window as unknown as { moduleGrid: object }).moduleGrid,
            ),
        ),
    ).toEqual([...CORE_DEFAULT_MODULES, 'export']);
    await expect(page.locator('#grid .grid-export-format option')).toHaveText(['CSV', 'JSON']);
    const result = await gridCall<{ ok: boolean; value: { text: string; rowCount: number } }>(
        page,
        "grid.exportData({ format: 'csv', fileName: 'members' })",
    );
    expect(result.ok).toBe(true);
    expect(result.value.rowCount).toBe(20);
    // CSV starts with a byte order mark for spreadsheet applications.
    expect(result.value.text.split('\r\n')[0]).toBe('﻿Name,Amount');
    await mount(page, 'core', 'exportXlsx');
    await expect(page.locator('#grid .grid-export-button')).toHaveText('Export Excel');
});

test('instances follow the constructor identity contract', async ({ page }) => {
    await mount(page, 'full');
    const identity = await page.evaluate(() => {
        const { CoreGrid, FullGrid, installedModules } = window.nextGridModules;
        const full = (window as unknown as { moduleGrid: object }).moduleGrid;
        const container = document.createElement('div');
        document.body.appendChild(container);
        const core = new CoreGrid({ container, rowData: [], columnDefs: [] });
        const result = {
            fullIsCore: full instanceof CoreGrid,
            fullIsFull: full instanceof FullGrid,
            coreIsFull: core instanceof FullGrid,
            fullModules: installedModules(full),
        };
        core.destroy();
        container.remove();
        return result;
    });
    expect(identity).toEqual({
        fullIsCore: true,
        fullIsFull: true,
        coreIsFull: false,
        fullModules: [...CORE_DEFAULT_MODULES, 'clipboard', 'export'],
    });
});

test('modules must be modules', async ({ page }) => {
    const message = await page.evaluate(() => {
        const { CoreGrid } = window.nextGridModules;
        const container = document.createElement('div');
        document.body.appendChild(container);
        try {
            new CoreGrid({
                container,
                rowData: [],
                columnDefs: [],
                modules: [{ moduleName: 'export' }] as never,
            });
            return 'mounted';
        } catch (error) {
            return (error as Error).message;
        } finally {
            container.remove();
        }
    });
    expect(message).toBe('Grid modules must be modules from next-grid-js');
});

test('an active clipboard option without ClipboardModule fails before mounting', async ({
    page,
}) => {
    const message = await page.evaluate(() => {
        const { CoreGrid } = window.nextGridModules;
        const container = document.createElement('div');
        document.body.appendChild(container);
        try {
            new CoreGrid({ container, rowData: [], columnDefs: [], clipboard: false }).destroy();
            new CoreGrid({ container, rowData: [], columnDefs: [], clipboard: {} });
            return 'mounted';
        } catch (error) {
            return `${(error as Error).message}|children:${container.childElementCount}`;
        } finally {
            container.remove();
        }
    });
    expect(message).toBe('Grid option "clipboard" requires ClipboardModule|children:0');
});

test('clipboard API methods without ClipboardModule name the module', async ({ page }) => {
    await mount(page, 'core');
    for (const method of [
        'getClipboardText()',
        'copyToClipboard()',
        'cutToClipboard()',
        "pasteFromText('x')",
        'pasteFromClipboard()',
        'deleteSelectedCells()',
    ])
        expect(await gridCall(page, `grid.${method}`)).toEqual({
            ok: false,
            message: `${method.slice(0, method.indexOf('('))} requires ClipboardModule`,
        });
    // Clipboard keys are not handled: Delete keeps the cell value.
    await page
        .locator('#grid .grid-row[data-row-index="0"] .grid-cell[data-column-id="name"]')
        .click();
    await page.keyboard.press('Delete');
    await expect(
        page.locator('#grid .grid-row[data-row-index="0"] .grid-cell[data-column-id="name"]'),
    ).toHaveText('Name 0');
    await page.evaluate(() =>
        (window as unknown as { moduleGrid: { destroy(): void } }).moduleGrid.destroy(),
    );
    const destroyed = await gridCall<{ ok: boolean; message: string }>(
        page,
        'grid.getClipboardText()',
    );
    expect(destroyed.ok).toBe(false);
    expect(destroyed.message).not.toContain('ClipboardModule');
});

test('an explicit clipboard menu item without ClipboardModule reports the module', async ({
    page,
}) => {
    await mount(page, 'core', 'menuCopyItem');
    await page
        .locator('#grid .grid-row[data-row-index="1"] .grid-cell[data-column-id="name"]')
        .click({ button: 'right' });
    await expect(page.getByRole('menu')).toHaveCount(0);
    expect(
        await page.evaluate(() => (window as unknown as { gridErrors: string[] }).gridErrors),
    ).toEqual(['bodyMenuProvider:Built-in menu item "copy" requires ClipboardModule']);
});

test('the core class with ClipboardModule copies through the API, keys and body menu', async ({
    page,
}) => {
    await mount(page, 'core', 'clipboard');
    expect(
        await page.evaluate(() =>
            window.nextGridModules.installedModules(
                (window as unknown as { moduleGrid: object }).moduleGrid,
            ),
        ),
    ).toEqual([...CORE_DEFAULT_MODULES, 'clipboard']);
    const cell = page.locator(
        '#grid .grid-row[data-row-index="0"] .grid-cell[data-column-id="name"]',
    );
    await cell.click();
    expect(await gridCall(page, 'grid.getClipboardText()')).toEqual({ ok: true, value: 'Name 0' });
    await page.keyboard.press('Delete');
    await expect(cell).toHaveText('');
    await page
        .locator('#grid .grid-row[data-row-index="1"] .grid-cell[data-column-id="name"]')
        .click({ button: 'right' });
    await expect(page.getByRole('menuitem')).toHaveText(['Copy cell', 'Copy row', 'Paste']);
});
