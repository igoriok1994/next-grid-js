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
    holdWrite?: boolean;
    resolveWrite?: () => void;
}
type Mode = 'client' | 'disabled' | 'headers' | 'pinned' | 'callback' | 'pasteOnly';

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
                    if (io.deny)
                        return Promise.reject(new DOMException('Denied', 'NotAllowedError'));
                    io.written.push(text);
                    return io.holdWrite
                        ? new Promise((resolve) => {
                              io.resolveWrite = resolve;
                          })
                        : Promise.resolve();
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
            ...(mode === 'pasteOnly'
                ? {
                      bodyMenu: {
                          getMenuItems: (): readonly BodyMenuItemDef<Row>[] => [
                              { kind: 'builtin', id: 'paste' },
                          ],
                      },
                  }
                : {}),
            columnDefs: [
                { key: 'id', name: 'Id', width: 100, pinned: 'start' },
                {
                    key: 'text',
                    name: 'Text',
                    width: 160,
                    isSortable: true,
                    isEditable:
                        mode === 'callback'
                            ? ({ data }: { data: Row }): boolean => data.id !== 'r2'
                            : true,
                },
                {
                    key: 'value',
                    name: 'Value',
                    width: 140,
                    isEditable:
                        mode === 'callback'
                            ? ({ data }: { data: Row }): boolean => data.id !== 'r2'
                            : true,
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

/** Dispatches a native clipboard event on the grid root, as Ctrl+C or Ctrl+V would. */
async function native(page: Page, type: 'copy' | 'cut' | 'paste', text = ''): Promise<void> {
    await page.evaluate(
        ({ type, text }) => {
            const event = new ClipboardEvent(type, {
                bubbles: true,
                cancelable: true,
                clipboardData: new DataTransfer(),
            });
            event.clipboardData!.setData('text/plain', text);
            document.querySelector('.grid-interaction-root')!.dispatchEvent(event);
        },
        { type, text },
    );
}

const status = (page: Page): Locator => page.locator('.grid-clipboard-status');
const flashed = (page: Page, name: 'copied' | 'pasted'): Locator =>
    page.locator(`.grid-cell.grid-cell-${name}`);

test('keyboard copy flashes the copied cells, announces them and clears', async ({ page }) => {
    await setup(page);
    await page.evaluate(() => {
        const p = Reflect.get(window, 'clipboardProbe') as Probe;
        p.grid.setCellRange(
            { row: { displayIndex: 1 }, colId: 'text' },
            { row: { displayIndex: 2 }, colId: 'value' },
        );
    });
    await native(page, 'copy');
    await expect(flashed(page, 'copied')).toHaveCount(4);
    await expect(cell(page, 1, 'text')).toHaveClass(/grid-cell-copied/);
    await expect(status(page)).toHaveText(/^Copied 4 cells/);
    await expect(status(page)).toHaveAttribute('role', 'status');
    // The announcement is for assistive technology only.
    await expect(status(page)).not.toHaveClass(/grid-clipboard-hint/);
    await expect(flashed(page, 'copied')).toHaveCount(0, { timeout: 3000 });
});

test('keyboard cut clears the cell and flashes it', async ({ page }) => {
    await setup(page);
    await page.evaluate(() => {
        const p = Reflect.get(window, 'clipboardProbe') as Probe;
        p.grid.setFocusedCell({ row: { displayIndex: 1 }, colId: 'text' });
    });
    await native(page, 'cut');
    await expect(cell(page, 1, 'text')).toHaveText('');
    await expect(cell(page, 1, 'text')).toHaveClass(/grid-cell-copied/);
    await expect(status(page)).toHaveText('Cut 1 cell');
    expect((await probe(page)).origins).toEqual(['cut']);
});

test('a cut that re-sorts its row flashes the row where it moved', async ({ page }) => {
    await setup(page);
    await page.evaluate(() => {
        const p = Reflect.get(window, 'clipboardProbe') as Probe;
        p.grid.setSortModel([{ colId: 'text', direction: 'asc' }]);
        p.grid.setFocusedCell({ row: { displayIndex: 3 }, colId: 'text' });
    });
    await expect(cell(page, 3, 'text')).toHaveText('T3');
    await native(page, 'cut');
    // The cleared row moves; the row that takes its old place is not marked.
    await expect(cell(page, 3, 'text')).not.toHaveText('T3');
    await expect(cell(page, 3, 'text')).not.toHaveClass(/grid-cell-copied/);
    const marked = flashed(page, 'copied');
    await expect(marked).toHaveCount(1);
    await expect(marked).toHaveText('');
    const index = await marked.evaluate(
        (element) => element.closest<HTMLElement>('[data-row-index]')!.dataset.rowIndex!,
    );
    await expect(cell(page, Number(index), 'id')).toHaveText('r3');
    await expect(status(page)).toHaveText('Cut 1 cell');
});

test('menu paste flashes the changed cells; rejected and stale pastes do not', async ({ page }) => {
    await setup(page);
    await page.evaluate(() => {
        (Reflect.get(window, 'clipboardIo') as Io).read = 'X\t5';
    });
    await menu(page, cell(page, 3, 'text'));
    await item(page, 'Paste').click();
    await expect(flashed(page, 'pasted')).toHaveCount(2);
    await expect(cell(page, 3, 'value')).toHaveClass(/grid-cell-pasted/);
    await expect(status(page)).toHaveText(/^Pasted 2 cells/);
    await expect(flashed(page, 'pasted')).toHaveCount(0, { timeout: 3000 });

    // A keyboard paste into a readonly column is rejected.
    await page.evaluate(() => {
        const p = Reflect.get(window, 'clipboardProbe') as Probe;
        p.grid.setFocusedCell({ row: { displayIndex: 2 }, colId: 'id' });
    });
    await native(page, 'paste', 'nope');
    await expect(status(page)).toHaveText(/^Nothing pasted: /);
    await expect(flashed(page, 'pasted')).toHaveCount(0);

    // A menu paste whose rows change during the read is stale.
    await page.evaluate(() => {
        (Reflect.get(window, 'clipboardIo') as Io).holdRead = true;
    });
    await menu(page, cell(page, 1, 'text'));
    await item(page, 'Paste').click();
    await page.evaluate(() => {
        const p = Reflect.get(window, 'clipboardProbe') as Probe;
        p.grid.setRowData([{ id: 'n0', text: 'New', value: 1 }]);
        (Reflect.get(window, 'clipboardIo') as Io).resolveRead!('Stale');
    });
    await expect(status(page)).toHaveText(/^Nothing pasted: the grid changed/);
    await expect(flashed(page, 'pasted')).toHaveCount(0);
});

test('a blocked menu read shows a visible hint to use the keyboard', async ({ page }) => {
    await setup(page);
    await page.evaluate(() => {
        (Reflect.get(window, 'clipboardIo') as Io).deny = true;
    });
    await menu(page, cell(page, 1, 'text'));
    await item(page, 'Paste').click();
    await expect(status(page)).toHaveClass(/grid-clipboard-hint/);
    await expect(status(page)).toBeVisible();
    await expect(status(page)).toHaveText(/(Ctrl\+V|⌘V) to paste/);
    // The hint does not block the grid.
    expect(await status(page).evaluate((node) => getComputedStyle(node).pointerEvents)).toBe(
        'none',
    );
});

test('paste is disabled where an isEditable callback refuses the row', async ({ page }) => {
    await setup(page, 'callback');
    await menu(page, cell(page, 2, 'text'));
    await expect(item(page, 'Paste')).toBeDisabled();
    await page.keyboard.press('Escape');
    await menu(page, cell(page, 3, 'text'));
    await expect(item(page, 'Paste')).toBeEnabled();
    await page.keyboard.press('Escape');
});

test('a menu of disabled items takes focus, keeps its label and closes with Escape', async ({
    page,
}) => {
    await setup(page, 'pasteOnly');
    await cell(page, 1, 'id').click();
    await page.keyboard.press('Shift+F10');
    const popup = page.getByRole('menu', { name: 'Cell actions' });
    await expect(popup).toBeVisible();
    await expect(item(page, 'Paste')).toBeDisabled();
    await expect(popup).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(popup).toBeHidden();
    await expect(page.locator('.grid-menu-target')).toHaveCount(0);
    // Reopening keeps the accessible name.
    await page.keyboard.press('Shift+F10');
    await expect(page.getByRole('menu', { name: 'Cell actions' })).toBeFocused();
    await page.keyboard.press('Escape');
});

test('a copy whose write finishes after the rows were replaced marks no cells', async ({
    page,
}) => {
    await setup(page);
    await page.evaluate(() => {
        (Reflect.get(window, 'clipboardIo') as Io).holdWrite = true;
    });
    await menu(page, cell(page, 1, 'text'));
    await item(page, 'Copy cell').click();
    await page.evaluate(() => {
        const p = Reflect.get(window, 'clipboardProbe') as Probe;
        p.grid.setRowData(
            Array.from({ length: 6 }, (_, index) => ({
                id: `n${index}`,
                text: `N${index}`,
                value: index,
            })),
        );
    });
    await expect(cell(page, 1, 'text')).toHaveText('N1');
    await page.evaluate(() => (Reflect.get(window, 'clipboardIo') as Io).resolveWrite?.());
    await expect(status(page)).toHaveText('Copied 1 cell');
    await expect(flashed(page, 'copied')).toHaveCount(0);
    expect(await written(page)).toEqual(['T1']);
});

test('a refused menu copy shows a visible hint and no copy feedback', async ({ page }) => {
    await setup(page);
    await page.evaluate(() => {
        (Reflect.get(window, 'clipboardIo') as Io).deny = true;
    });
    await menu(page, cell(page, 2, 'text'));
    await item(page, 'Copy cell').click();
    await expect(status(page)).toHaveClass(/grid-clipboard-hint/);
    await expect(status(page)).toHaveText(/(Ctrl\+C|⌘C) to copy/);
    await expect(flashed(page, 'copied')).toHaveCount(0);
    expect(await written(page)).toEqual([]);
    expect((await probe(page)).errors).toEqual([expect.stringMatching(/^clipboardWrite:/)]);
});

test('the flash follows the row identity when rows move or recycle', async ({ page }) => {
    await setup(page);
    await page.evaluate(() => {
        const p = Reflect.get(window, 'clipboardProbe') as Probe;
        p.grid.setFocusedCell({ row: { displayIndex: 1 }, colId: 'text' });
    });
    await native(page, 'copy');
    await expect(cell(page, 1, 'text')).toHaveClass(/grid-cell-copied/);
    // Row r1 moves to display index 3; the node at index 1 now shows another row.
    await page.evaluate(() => {
        const p = Reflect.get(window, 'clipboardProbe') as Probe;
        p.grid.setRowData(
            ['r0', 'r2', 'r3', 'r1', 'r4'].map((id) => ({
                id,
                text: `T${id.slice(1)}`,
                value: Number(id.slice(1)),
            })),
        );
    });
    await expect(cell(page, 3, 'text')).toHaveText('T1');
    await expect(cell(page, 3, 'text')).toHaveClass(/grid-cell-copied/);
    await expect(cell(page, 1, 'text')).not.toHaveClass(/grid-cell-copied/);
    await expect(flashed(page, 'copied')).toHaveCount(1);
});

test('reduced motion keeps a static mark, and destroy removes all feedback', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await setup(page);
    await native(page, 'copy');
    const copied = cell(page, 0, 'id');
    await expect(copied).toHaveClass(/grid-cell-copied/);
    expect(await copied.evaluate((node) => getComputedStyle(node).animationName)).toBe('none');
    expect(await copied.evaluate((node) => getComputedStyle(node).boxShadow)).not.toBe('none');
    await page.evaluate(() => (Reflect.get(window, 'clipboardProbe') as Probe).grid.destroy());
    await expect(status(page)).toHaveCount(0);
    await expect(flashed(page, 'copied')).toHaveCount(0);
});

test('programmatic clipboard calls give no feedback', async ({ page }) => {
    await setup(page);
    await page.evaluate(async () => {
        const p = Reflect.get(window, 'clipboardProbe') as Probe;
        await p.grid.copyToClipboard();
        p.grid.pasteFromText('7');
    });
    await expect(status(page)).toHaveText('');
    await expect(page.locator('.grid-cell-copied, .grid-cell-pasted')).toHaveCount(0);
});
