import { expect, test, type Locator, type Page } from '@playwright/test';
import type { Grid } from '../../src/grid/Grid.ts';
import type { BodyMenuItemDef, BodyMenuItemsInput } from '../../src/types.ts';

interface Row {
    id: string;
    text: string;
    value: number | null;
}
interface Probe {
    grid: Grid<Row>;
    errors: string[];
    origins: string[];
}
interface Io {
    written: string[];
    read: string;
    deny: boolean;
    holdRead: boolean;
    resolveRead?: (text: string) => void;
}
type Mode = 'client' | 'disabled' | 'headers' | 'pinned';

/** A grid with the body menu built-ins and a fake Clipboard API. */
async function setup(page: Page, mode: Mode = 'client'): Promise<void> {
    await page.goto('/interaction-grid.html');
    await page.waitForFunction(() => window.nextGridInteractionFixture?.stats.frames.length > 1);
    await page.evaluate((mode) => {
        const io: Io = { written: [], read: '8', deny: false, holdRead: false };
        Object.defineProperty(navigator, 'clipboard', {
            configurable: true,
            value: {
                writeText: (text: string): Promise<void> => {
                    io.written.push(text);
                    return Promise.resolve();
                },
                readText: (): Promise<string> =>
                    io.holdRead
                        ? new Promise((resolve) => {
                              io.resolveRead = resolve;
                          })
                        : io.deny
                          ? Promise.reject(new DOMException('Denied', 'NotAllowedError'))
                          : Promise.resolve(io.read),
            },
        });
        Reflect.set(window, 'clipboardIo', io);
        const f = window.nextGridInteractionFixture;
        const Constructor = f.grid.constructor as typeof Grid;
        f.grid.destroy();
        const probe = { errors: [], origins: [] } as unknown as Probe;
        const make = (index: number): Row => ({ id: `r${index}`, text: `T${index}`, value: index });
        const grid = new Constructor<Row>({
            container: document.querySelector<HTMLElement>('#grid')!,
            rowData: Array.from({ length: 6 }, (_, index) => make(index)),
            ...(mode === 'pinned'
                ? {
                      pinnedRows: {
                          top: [{ id: 'top', data: { id: 'top', text: 'Top', value: 99 } }],
                      },
                  }
                : {}),
            getRowId: (row): string => row.id,
            cellSelection: { mode: 'range' },
            rowSelection: { mode: 'multiple' },
            clipboard: mode === 'disabled' ? false : {},
            ...(mode === 'headers'
                ? {
                      bodyMenu: {
                          getMenuItems: ({
                              defaultItems,
                          }: Readonly<
                              BodyMenuItemsInput<Row>
                          >): readonly BodyMenuItemDef<Row>[] => [
                              ...defaultItems,
                              { kind: 'builtin', id: 'copy-with-headers' },
                          ],
                      },
                  }
                : {}),
            columnDefs: [
                { key: 'id', name: 'Id', width: 100, pinned: 'start' },
                { key: 'text', name: 'Text', width: 160, isEditable: true },
                {
                    key: 'value',
                    name: 'Value',
                    width: 140,
                    isEditable: true,
                    cellDataType: 'number',
                    formatter: ({ value }): string => (value == null ? '' : `#${value}`),
                },
            ],
        });
        probe.grid = grid;
        grid.addEventListener('error', (event): void => {
            probe.errors.push(`${event.operation}:${event.message}`);
        });
        grid.addEventListener('cellValuesChanged', (event): void => {
            probe.origins.push(event.origin);
        });
        Reflect.set(window, 'clipboardProbe', probe);
        grid.setFocusedCell({ row: { displayIndex: 0 }, colId: 'id' });
    }, mode);
    await expect(cell(page, 1, 'text')).toBeVisible();
}

const cell = (page: Page, row: number, colId: string): Locator =>
    page.locator(`.grid-row[data-row-index="${row}"] .grid-cell[data-column-id="${colId}"]`);

const item = (page: Page, name: string): Locator => page.getByRole('menuitem', { name });

const written = (page: Page): Promise<string[]> =>
    page.evaluate(() => (Reflect.get(window, 'clipboardIo') as Io).written);

const probe = (page: Page): Promise<{ errors: string[]; origins: string[]; focus: unknown }> =>
    page.evaluate(() => {
        const p = Reflect.get(window, 'clipboardProbe') as Probe;
        return { errors: p.errors, origins: p.origins, focus: p.grid.getFocusPosition() };
    });

async function menu(page: Page, target: Locator): Promise<Locator> {
    await target.click({ button: 'right' });
    const element = page.getByRole('menu');
    await expect(element).toBeVisible();
    return element;
}

test('with clipboard the default items copy the clicked cell and its row', async ({ page }) => {
    await setup(page);
    const before = (await probe(page)).focus;
    const opened = await menu(page, cell(page, 2, 'value'));
    await expect(opened.getByRole('menuitem')).toHaveText(['Copy cell', 'Copy row', 'Paste']);
    await item(page, 'Copy cell').click();
    await expect(opened).toHaveCount(0);
    await expect.poll(() => written(page)).toEqual(['#2']);
    await menu(page, cell(page, 2, 'value'));
    await item(page, 'Copy row').click();
    await expect.poll(() => written(page)).toEqual(['#2', 'r2\tT2\t#2']);
    // The menu never moved the logical focus.
    expect((await probe(page)).focus).toEqual(before);
    expect((await probe(page)).errors).toEqual([]);
});

test('inside the selection copy covers the selection and copy row the selected rows', async ({
    page,
}) => {
    await setup(page);
    await page.evaluate(() => {
        const p = Reflect.get(window, 'clipboardProbe') as Probe;
        p.grid.setCellRange(
            { row: { displayIndex: 1 }, colId: 'text' },
            { row: { displayIndex: 2 }, colId: 'value' },
        );
    });
    await menu(page, cell(page, 2, 'text'));
    await item(page, 'Copy selection').click();
    await expect.poll(() => written(page)).toEqual(['T1\t#1\r\nT2\t#2']);
    await page.evaluate(() => {
        const p = Reflect.get(window, 'clipboardProbe') as Probe;
        p.grid.clearCellSelection();
        p.grid.setRowSelected({ rowId: 'r0' }, true);
        p.grid.setRowSelected({ rowId: 'r3' }, true);
    });
    await menu(page, cell(page, 3, 'id'));
    await item(page, 'Copy row').click();
    await expect.poll(() => written(page)).toContain('r0\tT0\t#0\r\nr3\tT3\t#3');
    // A row outside the row selection copies itself only.
    await menu(page, cell(page, 4, 'id'));
    await item(page, 'Copy row').click();
    await expect.poll(async () => (await written(page)).at(-1)).toBe('r4\tT4\t#4');
});

test('paste starts at the clicked cell and is disabled on a readonly cell', async ({ page }) => {
    await setup(page);
    await page.evaluate(() => {
        (Reflect.get(window, 'clipboardIo') as Io).read = 'X\t5';
    });
    await menu(page, cell(page, 3, 'text'));
    await item(page, 'Paste').click();
    await expect(cell(page, 3, 'text')).toHaveText('X');
    await expect(cell(page, 3, 'value')).toHaveText('#5');
    expect((await probe(page)).origins).toEqual(['paste']);
    await menu(page, cell(page, 3, 'id'));
    await expect(item(page, 'Paste')).toBeDisabled();
    await expect(item(page, 'Copy cell')).toBeEnabled();
    await page.keyboard.press('Escape');
});

test('a refused clipboard read reports an error and changes nothing', async ({ page }) => {
    await setup(page);
    await page.evaluate(() => {
        (Reflect.get(window, 'clipboardIo') as Io).deny = true;
    });
    await menu(page, cell(page, 1, 'text'));
    await item(page, 'Paste').click();
    await expect
        .poll(async () => (await probe(page)).errors)
        .toEqual([expect.stringMatching(/^clipboardRead:/)]);
    await expect(cell(page, 1, 'text')).toHaveText('T1');
    expect((await probe(page)).origins).toEqual([]);
});

test('a paste whose target changes during the read does not modify the replacement row', async ({
    page,
}) => {
    await setup(page);
    await page.evaluate(() => {
        (Reflect.get(window, 'clipboardIo') as Io).holdRead = true;
    });
    await menu(page, cell(page, 1, 'text'));
    await item(page, 'Paste').click();
    await page.evaluate(() => {
        const p = Reflect.get(window, 'clipboardProbe') as Probe;
        // Row r1 is replaced at display index 1 while the browser reads the clipboard.
        p.grid.setRowData([
            { id: 'r0', text: 'T0', value: 0 },
            { id: 'n1', text: 'New', value: 10 },
        ]);
        (Reflect.get(window, 'clipboardIo') as Io).resolveRead!('Stale');
    });
    await expect(cell(page, 1, 'text')).toHaveText('New');
    await page.evaluate(
        () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    );
    await expect(cell(page, 1, 'text')).toHaveText('New');
    expect((await probe(page)).origins).toEqual([]);
});

test('copy with headers is available by id and adds a line of column names', async ({ page }) => {
    await setup(page, 'headers');
    const opened = await menu(page, cell(page, 2, 'text'));
    await expect(opened.getByRole('menuitem')).toHaveText([
        'Copy cell',
        'Copy row',
        'Paste',
        'Copy with headers',
    ]);
    await item(page, 'Copy with headers').click();
    await expect.poll(() => written(page)).toEqual(['Text\r\nT2']);
});

test('a pinned row copies its cell and its row and cannot be pasted into', async ({ page }) => {
    await setup(page, 'pinned');
    const pinned = page.locator('.grid-pinned-rows-top .grid-cell[data-column-id="text"]');
    await expect(pinned).toHaveText('Top');
    await menu(page, pinned);
    await expect(item(page, 'Paste')).toBeDisabled();
    await item(page, 'Copy cell').click();
    await expect.poll(() => written(page)).toEqual(['Top']);
    await menu(page, pinned);
    await item(page, 'Copy row').click();
    await expect.poll(() => written(page)).toEqual(['Top', 'top	Top	#99']);
});

test('without clipboard a body right-click keeps the native menu', async ({ page }) => {
    await setup(page, 'disabled');
    await page.evaluate(() => {
        document.addEventListener('contextmenu', (event) => {
            Reflect.set(window, 'lastPrevented', event.defaultPrevented);
        });
    });
    await cell(page, 1, 'text').click({ button: 'right' });
    expect(await page.evaluate(() => Reflect.get(window, 'lastPrevented'))).toBe(false);
    await expect(page.getByRole('menu')).toHaveCount(0);
});
