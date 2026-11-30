import { expect, test, type Page } from '@playwright/test';
import type { Grid } from '../../src/grid/Grid.ts';
import type { DataExportRequest, DataExportTextResult, GridOptions } from '../../src/types.ts';
import { readZip } from '../fixtures/zip-reader.ts';

interface Row {
    id: string;
    team: string;
    name: string;
    amount: number;
    path?: readonly string[];
}
type Mode =
    | 'flat'
    | 'grouped'
    | 'tree'
    | 'remote'
    | 'footer'
    | 'menu'
    | 'byId'
    | 'large'
    | 'lazy'
    | 'single';

async function setup(page: Page, mode: Mode = 'flat'): Promise<void> {
    await page.goto('/interaction-grid.html');
    await page.waitForFunction(() => window.nextGridInteractionFixture?.stats.frames.length > 1);
    await page.evaluate((mode) => {
        const f = window.nextGridInteractionFixture;
        const Constructor = f.grid.constructor as typeof Grid;
        f.grid.destroy();
        const make = (index: number): Row => ({
            id: `r${index}`,
            team: index % 2 ? 'South' : 'North',
            name: index === 3 ? '=HYPERLINK("x")' : `Name, ${index}`,
            amount: index * 10,
        });
        const errors: string[] = [];
        const remote = mode === 'remote';
        // A lazy row source that counts its reads.
        const reads = { count: 0 };
        const lazy = {
            getRowCount: (): number => 50_000,
            getRow: (index: number): Row | undefined => {
                reads.count++;
                return index < 50_000 ? make(index) : undefined;
            },
            getRowId: (row: Row): string => row.id,
        };
        const grid = new Constructor<Row>({
            container: document.querySelector<HTMLElement>('#grid')!,
            ...(remote
                ? {
                      rowModelType: 'infinite' as const,
                      remoteOptions: {
                          initialRowCount: { kind: 'known' as const, count: 1000 },
                          blockSize: 50,
                          maxBlocks: 4,
                          prefetchBlocks: 0,
                      },
                      datasource: {
                          getRows: async (request: {
                              startRow: number;
                              endRow: number;
                          }): Promise<{
                              startRow: number;
                              rows: Row[];
                              rowCount: { kind: 'final'; count: number };
                          }> => ({
                              startRow: request.startRow,
                              rows: Array.from(
                                  { length: request.endRow - request.startRow },
                                  (_, index) => make(request.startRow + index),
                              ),
                              rowCount: { kind: 'final', count: 1000 },
                          }),
                      },
                  }
                : mode === 'lazy'
                  ? { rowSource: lazy }
                  : {
                        rowData:
                            mode === 'tree'
                                ? [
                                      { ...make(0), id: 'a', name: 'Parent A', path: ['A'] },
                                      { ...make(1), id: 'a1', name: 'Child A1', path: ['A', 'A1'] },
                                      { ...make(2), id: 'b', name: 'Parent B', path: ['B'] },
                                  ]
                                : Array.from(
                                      { length: mode === 'large' ? 30_000 : 8 },
                                      (_, index) => make(index),
                                  ),
                    }),
            getRowId: (row: Row): string => row.id,
            rowSelection: { mode: 'multiple' },
            ...(mode === 'grouped'
                ? { rowGrouping: { columns: ['team', 'name'] }, defaultExpandedDepth: 0 }
                : {}),
            ...(mode === 'tree'
                ? { treeData: { getDataPath: (row: Row): readonly string[] => row.path! } }
                : {}),
            ...(mode === 'footer' || mode === 'menu'
                ? {
                      dataExport: {
                          formats: ['csv', 'json', 'xlsx'],
                          fileName: 'people',
                          values: 'raw',
                      },
                      clipboard: mode === 'menu' ? {} : false,
                  }
                : {}),
            ...(mode === 'single'
                ? {
                      dataExport: {
                          formats: 'xlsx' as const,
                          fileName: ({ format, rows }: { format: string; rows: string }): string =>
                              `team-${rows}-${format}`,
                      },
                      clipboard: {},
                  }
                : {}),
            ...(mode === 'byId'
                ? {
                      bodyMenu: {
                          getMenuItems: (): readonly {
                              kind: 'builtin';
                              id: 'export-markdown';
                          }[] => [{ kind: 'builtin', id: 'export-markdown' }],
                      },
                  }
                : {}),
            columnDefs: [
                { key: 'id', name: 'Id', width: 90, pinned: 'end' },
                { key: 'team', name: 'Team', width: 110, isFilterable: true, isSortable: true },
                { key: 'name', name: 'Name', width: 160 },
                {
                    key: 'amount',
                    name: 'Amount',
                    width: 120,
                    isSortable: true,
                    cellDataType: 'number',
                    formatter: ({ value }: { value: unknown }): string =>
                        `$${Number(value).toFixed(2)}`,
                },
            ],
        } as unknown as GridOptions<Row>);
        grid.addEventListener('error', (event): void => {
            errors.push(`${event.operation}:${event.message}`);
        });
        Reflect.set(window, 'exportProbe', { grid, errors, reads, lazy });
    }, mode);
}

type TextRequest = DataExportRequest & { readonly format: 'csv' | 'json' | 'markdown' };

function run(page: Page, request: TextRequest): Promise<DataExportTextResult> {
    return page.evaluate(
        (request) =>
            (Reflect.get(window, 'exportProbe') as { grid: Grid<Row> }).grid.exportData(request),
        request,
    );
}

const lines = (text: string): string[] =>
    text
        .replace(/^\uFEFF/, '')
        .trimEnd()
        .split('\r\n');

test('CSV exports every filtered row in sort order across pages, with visible columns', async ({
    page,
}) => {
    await setup(page);
    await page.evaluate(() => {
        const { grid } = Reflect.get(window, 'exportProbe') as { grid: Grid<Row> };
        grid.setFilterModel({ team: { type: 'text', operator: 'equals', value: 'North' } });
        grid.applyState({
            version: 5,
            sort: [{ colId: 'amount', direction: 'desc' }],
            pagination: { enabled: true, page: 0, pageSize: 2 },
        });
        grid.setColumnVisibility('team', false);
    });
    const result = await run(page, { format: 'csv' });
    expect(result).toMatchObject({
        format: 'csv',
        rows: 'filtered',
        rowCount: 4,
        columnCount: 3,
        fileName: expect.stringMatching(/^export-\d{4}-\d{2}-\d{2}-\d{4}\.csv$/),
        mimeType: 'text/csv;charset=utf-8',
    });
    expect(result.text.startsWith('\uFEFF')).toBe(true);
    // Pinned end column last, as displayed; the hidden column is left out; formula-like text
    // is neutralized and quoted text keeps its comma.
    expect(lines(result.text)).toEqual([
        'Name,Amount,Id',
        '"Name, 6",$60.00,r6',
        '"Name, 4",$40.00,r4',
        '"Name, 2",$20.00,r2',
        '"Name, 0",$0.00,r0',
    ]);

    const page2 = await run(page, { format: 'csv', rows: 'page' });
    expect(page2.rowCount).toBe(2);
    expect(lines(page2.text).slice(1)).toEqual(['"Name, 6",$60.00,r6', '"Name, 4",$40.00,r4']);
});

test('selected rows, raw values, JSON and Markdown', async ({ page }) => {
    await setup(page);
    await page.evaluate(() => {
        const { grid } = Reflect.get(window, 'exportProbe') as { grid: Grid<Row> };
        grid.setRowSelected({ rowId: 'r3' }, true);
        grid.setRowSelected({ rowId: 'r1' }, true);
    });
    const selected = await run(page, { format: 'csv', rows: 'selected', csv: { bom: false } });
    expect(lines(selected.text)).toEqual([
        'Team,Name,Amount,Id',
        'South,"Name, 1",$10.00,r1',
        `South,"'=HYPERLINK(""x"")",$30.00,r3`,
    ]);
    const raw = await run(page, {
        format: 'csv',
        rows: 'selected',
        values: 'raw',
        csv: { separator: ';', neutralizeFormulas: false, bom: false },
    });
    expect(lines(raw.text).at(-1)).toBe('South;"=HYPERLINK(""x"")";30;r3');

    const json = await run(page, { format: 'json', rows: 'selected' });
    expect(json.mimeType).toBe('application/json;charset=utf-8');
    expect(JSON.parse(json.text)).toEqual([
        { team: 'South', name: 'Name, 1', amount: 10, id: 'r1' },
        { team: 'South', name: '=HYPERLINK("x")', amount: 30, id: 'r3' },
    ]);
    const markdown = await run(page, { format: 'markdown', rows: 'selected', fileName: 'rows' });
    expect(markdown.fileName).toBe('rows.md');
    expect(markdown.text.split('\n').slice(0, 3)).toEqual([
        '| Team | Name | Amount | Id |',
        '| --- | --- | --- | --- |',
        '| South | Name, 1 | $10.00 | r1 |',
    ]);
});

test('grouped rows export every leaf, collapsed or not, with its group path', async ({ page }) => {
    await setup(page, 'grouped');
    const json = await run(page, { format: 'json' });
    const rows = JSON.parse(json.text) as Record<string, unknown>[];
    expect(json.rowCount).toBe(8);
    expect(rows.map((row) => row.id)).toEqual(['r0', 'r2', 'r4', 'r6', 'r1', 'r3', 'r5', 'r7']);
    // Group rows are left out, so each leaf carries the keys of its groups, top level first.
    const groupColumn = Object.keys(rows[0]).find(
        (key) => !['id', 'team', 'name', 'amount'].includes(key),
    )!;
    expect(rows[0][groupColumn]).toEqual(['North', 'Name, 0']);
    expect(rows[4][groupColumn]).toEqual(['South', 'Name, 1']);
    // Text formats join the labels with " / ". Only the start of a field can run as a formula.
    const csv = await run(page, { format: 'csv', csv: { bom: false } });
    const records = lines(csv.text);
    expect(records[1]).toBe('"North / Name, 0",North,"Name, 0",$0.00,r0');
    expect(records.find((record) => record.endsWith(',r3'))).toBe(
        `"South / =HYPERLINK(""x"")",South,"'=HYPERLINK(""x"")",$30.00,r3`,
    );
    const page1 = await run(page, { format: 'csv', rows: 'page', csv: { bom: false } });
    // Collapsed groups show no leaf rows on the page.
    expect(page1.rowCount).toBe(0);
});

test('tree data exports parents that carry data, with their labels', async ({ page }) => {
    await setup(page, 'tree');
    const result = await run(page, { format: 'csv', csv: { bom: false } });
    const [header, ...rows] = lines(result.text);
    expect(header.split(',')[0]).not.toBe('Team');
    expect(rows.map((row) => row.split(',')[0])).toEqual(['A', 'A1', 'B']);
    expect(rows.map((row) => row.split(',').at(-1))).toEqual(['a', 'a1', 'b']);
});

test('remote sources export only loaded rows', async ({ page }) => {
    await setup(page, 'remote');
    await expect(page.locator('.grid-row[role="row"][data-row-index="1"]')).toBeVisible();
    const result = await run(page, { format: 'csv', csv: { bom: false } });
    expect(result.rows).toBe('loaded');
    expect(result.rowCount).toBe(50);
    expect(lines(result.text)[1]).toBe('North,"Name, 0",$0.00,r0');
    await expect(run(page, { format: 'csv', rows: 'filtered' })).rejects.toThrow(
        /only their loaded rows/,
    );
});

test('invalid requests reject before reading rows, and an export can be cancelled', async ({
    page,
}) => {
    await setup(page, 'large');
    await expect(run(page, { format: 'xml' as 'csv' })).rejects.toThrow(
        /csv, json, markdown or xlsx/,
    );
    await expect(run(page, { format: 'csv', rows: 'loaded' })).rejects.toThrow(/remote/);
    await expect(run(page, { format: 'csv', csv: { separator: '"' } })).rejects.toThrow(
        /separator/,
    );
    const outcome = await page.evaluate(async () => {
        const { grid } = Reflect.get(window, 'exportProbe') as { grid: Grid<Row> };
        const controller = new AbortController();
        const pending = grid.exportData({ format: 'csv', signal: controller.signal });
        // The first chunk yields to the browser; cancel before the next one.
        await new Promise((resolve) => setTimeout(resolve, 0));
        controller.abort();
        try {
            await pending;
            return 'resolved';
        } catch (error) {
            return (error as DOMException).name;
        }
    });
    expect(outcome).toBe('AbortError');
    const full = await run(page, { format: 'csv' });
    expect(full.rowCount).toBe(30_000);
});

test('the footer Export button downloads the chosen format', async ({ page }) => {
    await setup(page, 'footer');
    const footer = page.locator('.grid-footer');
    await expect(footer.locator('.grid-export-button')).toHaveText('Export');
    await expect(footer.getByRole('combobox', { name: 'Export format' })).toHaveValue('csv');
    await footer.getByRole('combobox', { name: 'Export format' }).selectOption('json');
    const [download] = await Promise.all([
        page.waitForEvent('download'),
        footer.locator('.grid-export-button').click(),
    ]);
    expect(download.suggestedFilename()).toBe('people.json');
    const path = await download.path();
    const text = await (await import('node:fs/promises')).readFile(path, 'utf8');
    expect(JSON.parse(text)).toHaveLength(8);
    await expect(footer.locator('.grid-export-button')).toBeEnabled();

    await footer.getByRole('combobox', { name: 'Export format' }).selectOption({ label: 'Excel' });
    const [workbook] = await Promise.all([
        page.waitForEvent('download'),
        footer.locator('.grid-export-button').click(),
    ]);
    expect(workbook.suggestedFilename()).toBe('people.xlsx');
    const bytes = await (await import('node:fs/promises')).readFile(await workbook.path());
    const sheet = readZip(new Uint8Array(bytes)).find(
        (entry) => entry.name === 'xl/worksheets/sheet1.xml',
    )!.text;
    expect(sheet).toContain('<dimension ref="A1:D9"/>');
    expect(
        await page.evaluate(
            () => (Reflect.get(window, 'exportProbe') as { errors: string[] }).errors,
        ),
    ).toEqual([]);
});

test('one format shows a single labelled button and one menu item', async ({ page }) => {
    await setup(page, 'single');
    const footer = page.locator('.grid-footer');
    await expect(footer.locator('.grid-export-format')).toHaveCount(0);
    const button = footer.getByRole('button', { name: 'Export Excel', exact: true });
    await expect(button.locator('svg.grid-export-icon-sheet')).toHaveAttribute(
        'aria-hidden',
        'true',
    );
    const [download] = await Promise.all([page.waitForEvent('download'), button.click()]);
    expect(download.suggestedFilename()).toBe('team-filtered-xlsx.xlsx');
    await page
        .locator('.grid-row[role="row"][data-row-index="1"] .grid-cell[data-column-id="name"]')
        .click({ button: 'right' });
    await expect(page.getByRole('menuitem', { name: /^Export/ })).toHaveCount(1);
    await page.keyboard.press('Escape');
});

test('the footer format select has no outline after a click; a key restores it', async ({
    page,
}) => {
    await setup(page, 'footer');
    const select = page.locator('.grid-footer .grid-export-format');
    const outline = (): Promise<string> =>
        select.evaluate((node) => getComputedStyle(node).outlineStyle);
    await select.click();
    await expect(select).toBeFocused();
    expect(await outline()).toBe('none');
    // Escape closes the open list; the next keys move focus by keyboard and back.
    await page.keyboard.press('Escape');
    await page.keyboard.press('Tab');
    await expect(page.locator('.grid-footer .grid-export-button')).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(select).toBeFocused();
    await expect.poll(outline).toBe('solid');
});

test('Excel export writes typed cells in a valid package', async ({ page }) => {
    await setup(page);
    const result = await page.evaluate(async () => {
        const { grid } = Reflect.get(window, 'exportProbe') as { grid: Grid<Row> };
        const workbook = await grid.exportData({ format: 'xlsx', fileName: 'team' });
        return { ...workbook, bytes: Array.from(workbook.bytes) };
    });
    expect(result).toMatchObject({
        format: 'xlsx',
        rows: 'filtered',
        rowCount: 8,
        columnCount: 4,
        fileName: 'team.xlsx',
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    const entries = readZip(new Uint8Array(result.bytes));
    const sheet = entries.find((entry) => entry.name === 'xl/worksheets/sheet1.xml')!.text;
    expect(sheet).toContain('<dimension ref="A1:D9"/>');
    expect(sheet).toContain('<c r="A1" t="inlineStr" s="2"><is><t>Team</t></is></c>');
    // The amount column is a number although the grid shows "$30.00"; text stays text, and a
    // formula-like value is never a formula in Excel.
    expect(sheet).toContain('<c r="C5"><v>30</v></c>');
    expect(sheet).toContain(
        '<c r="B5" t="inlineStr"><is><t>=HYPERLINK(&quot;x&quot;)</t></is></c>',
    );
    expect(sheet).toContain('<c r="D5" t="inlineStr"><is><t>r3</t></is></c>');
});

test('Excel export reads rows as they were at the start and can be cancelled at any wait', async ({
    page,
}) => {
    await setup(page);
    const outcome = await page.evaluate(async () => {
        const { grid } = Reflect.get(window, 'exportProbe') as { grid: Grid<Row> };
        // The Excel writer loads asynchronously; the replacement lands before rows are read.
        const pending = grid.exportData({ format: 'xlsx' });
        grid.setRowData([{ id: 'x', team: 'X', name: 'Replaced', amount: 1 }]);
        const workbook = await pending;
        const cancel = async (delay: boolean): Promise<string> => {
            const controller = new AbortController();
            const started = grid.exportData({ format: 'xlsx', signal: controller.signal });
            if (delay) await new Promise((resolve) => setTimeout(resolve, 0));
            controller.abort();
            try {
                await started;
                return 'resolved';
            } catch (error) {
                return (error as DOMException).name;
            }
        };
        return {
            rowCount: workbook.rowCount,
            bytes: Array.from(workbook.bytes),
            immediate: await cancel(false),
            later: await cancel(true),
        };
    });
    expect(outcome.rowCount).toBe(8);
    const sheet = readZip(new Uint8Array(outcome.bytes)).find(
        (entry) => entry.name === 'xl/worksheets/sheet1.xml',
    )!.text;
    expect(sheet).toContain('Name, 0');
    expect(sheet).not.toContain('Replaced');
    expect(outcome.immediate).toBe('AbortError');
    expect(outcome.later).toBe('AbortError');
});

test('a lazy row source is read chunk by chunk and stops when its data changes', async ({
    page,
}) => {
    await setup(page, 'lazy');
    const outcome = await page.evaluate(async () => {
        const probe = Reflect.get(window, 'exportProbe') as {
            grid: Grid<Row>;
            reads: { count: number };
            lazy: unknown;
        };
        const settle = async (pending: Promise<unknown>): Promise<string> => {
            try {
                await pending;
                return 'resolved';
            } catch (error) {
                return error instanceof DOMException ? error.name : (error as Error).message;
            }
        };
        probe.reads.count = 0;
        const controller = new AbortController();
        const cancelled = probe.grid.exportData({ format: 'csv', signal: controller.signal });
        const readsBeforeReturn = probe.reads.count;
        controller.abort();
        const aborted = await settle(cancelled);
        const changing = probe.grid.exportData({ format: 'csv' });
        probe.grid.setRowSource(probe.lazy as never);
        const changed = await settle(changing);
        const full = await probe.grid.exportData({ format: 'csv' });
        return { readsBeforeReturn, aborted, changed, rowCount: full.rowCount };
    });
    // The first chunk reads at most 2,000 rows before the export yields.
    expect(outcome.readsBeforeReturn).toBeLessThanOrEqual(2000);
    expect(outcome.aborted).toBe('AbortError');
    expect(outcome.changed).toBe('The rows changed during the export');
    expect(outcome.rowCount).toBe(50_000);
});

async function downloadText(page: Page, click: () => Promise<void>): Promise<[string, string]> {
    const [download] = await Promise.all([page.waitForEvent('download'), click()]);
    const text = await (await import('node:fs/promises')).readFile(await download.path(), 'utf8');
    return [download.suggestedFilename(), text];
}

test('body menu export items follow the footer formats and write the same file', async ({
    page,
}) => {
    await setup(page, 'menu');
    const target = page.locator(
        '.grid-row[role="row"][data-row-index="2"] .grid-cell[data-column-id="name"]',
    );
    await target.click({ button: 'right' });
    const menu = page.getByRole('menu');
    // The clipboard items act on the cell, so it keeps the outline.
    await expect(target).toHaveClass(/grid-menu-target/);
    // Clipboard items first, then a separator and the footer's formats in its order.
    expect(
        await menu.evaluate((node) =>
            Array.from(node.children)
                .filter((child) => !(child as HTMLElement).hidden)
                .map((child) => child.textContent || child.getAttribute('role')),
        ),
    ).toEqual([
        'Copy cell',
        'Copy row',
        'Paste',
        'separator',
        'Export as CSV',
        'Export as JSON',
        'Export as Excel',
    ]);
    const [menuName, menuText] = await downloadText(page, () =>
        page.getByRole('menuitem', { name: 'Export as CSV' }).click(),
    );
    await expect(menu).toHaveCount(0);
    const footer = page.locator('.grid-footer');
    const [footerName, footerText] = await downloadText(page, () =>
        footer.locator('.grid-export-button').click(),
    );
    // The same options give the same file: name and content, raw values included.
    expect(menuName).toBe('people.csv');
    expect(footerName).toBe(menuName);
    expect(footerText).toBe(menuText);
    expect(menuText).toContain('North,"Name, 2",20,r2');
});

test('an export item referenced by id works without the footer control', async ({ page }) => {
    await setup(page, 'byId');
    await expect(page.locator('.grid-export')).toHaveCount(0);
    const target = page.locator(
        '.grid-row[role="row"][data-row-index="1"] .grid-cell[data-column-id="name"]',
    );
    await target.click({ button: 'right' });
    await expect(page.getByRole('menu')).toBeVisible();
    // Export ignores the clicked cell, so the cell gets no target outline.
    await expect(target).not.toHaveClass(/grid-menu-target/);
    const [name, text] = await downloadText(page, () =>
        page.getByRole('menuitem', { name: 'Export as Markdown' }).click(),
    );
    expect(name).toMatch(/^export-\d{4}-\d{2}-\d{2}-\d{4}\.md$/);
    expect(text.split('\n')[0]).toBe('| Team | Name | Amount | Id |');
});

test('without dataExport the footer has no Export control', async ({ page }) => {
    await setup(page);
    await expect(page.locator('.grid-export')).toHaveCount(0);
});
