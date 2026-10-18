import { expect, test, type Page } from '@playwright/test';
import type { Grid } from '../../src/grid/Grid.ts';

interface Row {
    id: string;
    text: string;
    value: number | null;
}
interface Probe {
    grid: Grid<Row>;
    errors: string[];
    origins: string[];
    sourceReads: number;
    missing: boolean;
}

interface Io {
    written: string[];
    read: string;
    deny: boolean;
    holdWrite: boolean;
    holdRead: boolean;
    resolveWrite?: () => void;
    resolveRead?: (text: string) => void;
}

async function transport(page: Page): Promise<void> {
    await page.evaluate(() => {
        const io: Io = { written: [], read: '8', deny: false, holdWrite: false, holdRead: false };
        Object.defineProperty(navigator, 'clipboard', {
            configurable: true,
            value: {
                writeText: (text: string): Promise<void> => {
                    if (io.deny)
                        return Promise.reject(new DOMException('Denied', 'NotAllowedError'));
                    if (io.holdWrite)
                        return new Promise((resolve) => {
                            io.resolveWrite = (): void => {
                                io.written.push(text);
                                resolve();
                            };
                        });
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
    });
}

async function native(
    page: Page,
    type: 'copy' | 'cut' | 'paste',
    text = 'sentinel',
    target = '.grid-interaction-root',
): Promise<{ handled: boolean; text: string }> {
    return page.evaluate(
        ({ type, text, target }) => {
            const event = new ClipboardEvent(type, {
                bubbles: true,
                cancelable: true,
                clipboardData: new DataTransfer(),
            });
            // Firefox creates its own store rather than retaining constructor data.
            event.clipboardData!.setData('text/plain', text);
            document.querySelector(target)!.dispatchEvent(event);
            return {
                handled: event.defaultPrevented,
                text: event.clipboardData!.getData('text/plain'),
            };
        },
        { type, text, target },
    );
}

async function setup(page: Page, mode: 'client' | 'direct' | 'disabled' = 'client'): Promise<void> {
    await page.goto('/interaction-grid.html');
    await page.waitForFunction(() => window.nextGridInteractionFixture?.stats.frames.length > 1);
    await page.evaluate((mode) => {
        const f = window.nextGridInteractionFixture;
        const Constructor = f.grid.constructor as typeof Grid;
        f.grid.destroy();
        const errors: string[] = [];
        const origins: string[] = [];
        const probe = { errors, origins, sourceReads: 0, missing: false } as Probe;
        const rows: Row[] = [
            { id: 'r0', text: 'A\tB', value: 1 },
            { id: 'r1', text: 'B\nline', value: 2 },
            { id: 'r2', text: 'C', value: 3 },
            { id: 'r3', text: 'D', value: 4 },
        ];
        const grid = new Constructor<Row>({
            container: document.querySelector<HTMLElement>('#grid')!,
            ...(mode === 'direct'
                ? {
                      rowSource: {
                          getRowCount: (): number => 1_000_000,
                          getRow: (index: number): Row | undefined => {
                              probe.sourceReads++;
                              if (probe.missing && index === 1) return undefined;
                              return { id: `r${index}`, text: `Text ${index}`, value: index + 1 };
                          },
                      },
                  }
                : { rowData: rows }),
            getRowId: (row): string => row.id,
            cellSelection: { mode: 'range' },
            clipboard: mode === 'disabled' ? false : {},
            columnDefs: [
                { key: 'id', width: 120, pinned: 'start' },
                { key: 'text', width: 200, isEditable: true },
                {
                    key: 'value',
                    width: 160,
                    pinned: 'end',
                    isEditable: true,
                    cellDataType: 'number',
                    isFilterable: true,
                    formatter: ({ value }): string => (value == null ? '' : `#${value}`),
                    valueValidator: ({ newValue }): string | null =>
                        Number(newValue) < 0 ? 'Negative' : null,
                },
            ],
        });
        probe.grid = grid;
        grid.addEventListener('error', (event): void => {
            errors.push(`${event.operation}:${event.message}`);
        });
        grid.addEventListener('cellValuesChanged', (event): void => {
            origins.push(event.origin);
        });
        Reflect.set(window, 'clipboardProbe', probe);
        grid.setFocusedCell({ row: { displayIndex: 0 }, colId: 'value' });
    }, mode);
    await expect(page.locator('.grid-interaction-root')).toBeFocused();
}

test('clipboard raw/formatted copy and parsed paste share the existing cell command', async ({
    page,
}) => {
    await setup(page);
    const result = await page.evaluate(() => {
        const p = Reflect.get(window, 'clipboardProbe') as Probe;
        return {
            formatted: p.grid.getClipboardText(),
            raw: p.grid.getClipboardText({ raw: true }),
            result: p.grid.pasteFromText('7'),
            origins: p.origins,
        };
    });
    expect(result).toMatchObject({
        formatted: '#1',
        raw: '1',
        result: { status: 'applied', changes: [{ newValue: 7 }] },
        origins: ['paste'],
    });
    await expect(page.locator('.grid-row[data-row-index="0"] [data-column-id="value"]')).toHaveText(
        '#7',
    );
});

test('clipboard disjoint ranges preserve union holes and paste only selected cells', async ({
    page,
}) => {
    await setup(page);
    const result = await page.evaluate(() => {
        const p = Reflect.get(window, 'clipboardProbe') as Probe;
        p.grid.setCellRange(
            { row: { displayIndex: 0 }, colId: 'text' },
            { row: { displayIndex: 0 }, colId: 'text' },
        );
        p.grid.setCellRange(
            { row: { displayIndex: 2 }, colId: 'value' },
            { row: { displayIndex: 2 }, colId: 'value' },
            true,
        );
        return {
            text: p.grid.getClipboardText(),
            result: p.grid.pasteFromText('X\tignored\r\nignored\t9'),
        };
    });
    expect(result).toMatchObject({
        text: '"A\tB"\t\r\n\t#3',
        result: { status: 'applied', changes: [{ newValue: 'X' }, { newValue: 9 }] },
    });
    await expect(page.locator('.grid-row[data-row-index="0"] [data-column-id="value"]')).toHaveText(
        '#1',
    );
    await expect(page.locator('.grid-row[data-row-index="2"] [data-column-id="text"]')).toHaveText(
        'C',
    );
});

test('copy options are snapshotted once under the owner callback guard', async ({ page }) => {
    await setup(page);
    const result = await page.evaluate(() => {
        const p = Reflect.get(window, 'clipboardProbe') as Probe;
        let reads = 0;
        const text = p.grid.getClipboardText({
            get raw(): boolean {
                reads++;
                return reads === 1 ? true : ('changed' as unknown as boolean);
            },
        });
        return { reads, text };
    });
    expect(result).toEqual({ reads: 1, text: '1' });
});

test('native text/plain copy, paste, cut and Delete use the shared value pipeline', async ({
    page,
}) => {
    await setup(page);
    expect(await native(page, 'copy')).toEqual({ handled: true, text: '#1' });
    expect((await native(page, 'paste', '7')).handled).toBe(true);
    await expect(page.locator('.grid-row[data-row-index="0"] [data-column-id="value"]')).toHaveText(
        '#7',
    );
    expect(await native(page, 'cut')).toEqual({ handled: true, text: '#7' });
    await expect(page.locator('.grid-row[data-row-index="0"] [data-column-id="value"]')).toHaveText(
        '',
    );
    await native(page, 'paste', '9');
    await page.keyboard.press('Delete');
    await expect(page.locator('.grid-row[data-row-index="0"] [data-column-id="value"]')).toHaveText(
        '',
    );
    expect(
        await page.evaluate(() => (Reflect.get(window, 'clipboardProbe') as Probe).origins),
    ).toEqual(['paste', 'cut', 'paste', 'delete']);
});

test('readonly, invalid and malformed packets never partly overwrite selected values', async ({
    page,
}) => {
    await setup(page);
    const result = await page.evaluate(() => {
        const p = Reflect.get(window, 'clipboardProbe') as Probe;
        p.grid.setCellRange(
            { row: { displayIndex: 0 }, colId: 'id' },
            { row: { displayIndex: 0 }, colId: 'value' },
        );
        const readonly = p.grid.pasteFromText('X\tY\t7');
        const clear = p.grid.deleteSelectedCells();
        p.grid.clearCellSelection();
        const invalid = p.grid.pasteFromText('-1');
        let malformed = false;
        try {
            p.grid.pasteFromText('"unterminated');
        } catch {
            malformed = true;
        }
        return {
            readonly: readonly?.status,
            clear: clear?.status,
            invalid: invalid?.status,
            malformed,
            origins: p.origins,
        };
    });
    expect(result).toEqual({
        readonly: 'readonly',
        clear: 'readonly',
        invalid: 'invalid',
        malformed: true,
        origins: [],
    });
    await expect(page.locator('.grid-row[data-row-index="0"] [data-column-id="id"]')).toHaveText(
        'r0',
    );
    await expect(page.locator('.grid-row[data-row-index="0"] [data-column-id="value"]')).toHaveText(
        '#1',
    );
});

test('copy/cut IO failures never erase data and successful cut clears only after write', async ({
    page,
}) => {
    await setup(page);
    await transport(page);
    const result = await page.evaluate(async () => {
        const p = Reflect.get(window, 'clipboardProbe') as Probe;
        const io = Reflect.get(window, 'clipboardIo') as Io;
        io.deny = true;
        let denied = false;
        try {
            await p.grid.cutToClipboard();
        } catch {
            denied = true;
        }
        const afterFailure = p.origins.length;
        io.deny = false;
        io.holdWrite = true;
        const pending = p.grid.cutToClipboard();
        const beforeWrite = p.origins.length;
        io.resolveWrite!();
        return {
            denied,
            afterFailure,
            beforeWrite,
            result: await pending,
            written: io.written,
            errors: p.errors,
        };
    });
    expect(result).toMatchObject({
        denied: true,
        afterFailure: 0,
        beforeWrite: 0,
        result: { status: 'applied', changes: [{ newValue: null }] },
        written: ['#1'],
        errors: [expect.stringContaining('clipboardWrite:')],
    });
});

test('async cut and read reject changed logical focus, selection and edit state as stale', async ({
    page,
}) => {
    await setup(page);
    await transport(page);
    const result = await page.evaluate(async () => {
        const p = Reflect.get(window, 'clipboardProbe') as Probe;
        const io = Reflect.get(window, 'clipboardIo') as Io;
        io.holdWrite = true;
        const cut = p.grid.cutToClipboard();
        p.grid.setFocusedCell({ row: { displayIndex: 1 }, colId: 'value' });
        io.resolveWrite!();
        const cutResult = await cut;
        io.holdRead = true;
        const paste = p.grid.pasteFromClipboard();
        p.grid.setCellRange(
            { row: { displayIndex: 0 }, colId: 'text' },
            { row: { displayIndex: 0 }, colId: 'text' },
        );
        io.resolveRead!('"unterminated');
        const pasteResult = await paste;
        p.grid.clearCellSelection();
        const editing = p.grid.pasteFromClipboard();
        p.grid.startEditing({ row: { displayIndex: 1 }, colId: 'value' });
        io.resolveRead!('11');
        const editResult = await editing;
        p.grid.cancelEditing();
        return {
            cut: cutResult?.status,
            paste: pasteResult?.status,
            editing: editResult?.status,
            origins: p.origins,
        };
    });
    expect(result).toEqual({ cut: 'stale', paste: 'stale', editing: 'stale', origins: [] });
    await expect(page.locator('.grid-row[data-row-index="0"] [data-column-id="value"]')).toHaveText(
        '#1',
    );
});

test('native editors, composition and browser text selection retain their own clipboard', async ({
    page,
}) => {
    await setup(page);
    await page.keyboard.press('Enter');
    await expect(page.locator('.grid-editor input')).toBeFocused();
    expect((await native(page, 'copy', 'sentinel', '.grid-editor input')).handled).toBe(false);
    await page.keyboard.press('Escape');
    await page.locator('.grid-interaction-root').dispatchEvent('compositionstart');
    expect((await native(page, 'paste', '12')).handled).toBe(false);
    await page
        .locator('.grid-interaction-root')
        .dispatchEvent('keydown', { key: 'Delete', isComposing: true });
    await page.locator('.grid-interaction-root').dispatchEvent('compositionend');
    await page.evaluate(() => {
        const range = document.createRange();
        range.selectNodeContents(document.querySelector('.grid-row [data-column-id="text"]')!);
        const selection = window.getSelection()!;
        selection.removeAllRanges();
        selection.addRange(range);
    });
    expect((await native(page, 'copy')).handled).toBe(false);
    expect(
        await page.evaluate(() => (Reflect.get(window, 'clipboardProbe') as Probe).origins),
    ).toEqual([]);
});

test('copy stops formatter reads when retained text already exceeds the output budget', async ({
    page,
}) => {
    await setup(page);
    const result = await page.evaluate(async () => {
        const p = Reflect.get(window, 'clipboardProbe') as Probe;
        const Constructor = p.grid.constructor as typeof Grid;
        p.grid.destroy();
        let calls = 0;
        const grid = new Constructor<{ id: string; value: string }>({
            container: document.querySelector<HTMLElement>('#grid')!,
            clipboard: { maxTextLength: 10 },
            getRowId: (row): string => row.id,
            cellSelection: { mode: 'range' },
            rowData: [
                { id: 'a', value: 'abcdef' },
                { id: 'b', value: 'ghijkl' },
                { id: 'c', value: 'mnopqr' },
            ],
            columnDefs: [
                {
                    key: 'value',
                    formatter: ({ value }): string => {
                        calls++;
                        return String(value);
                    },
                },
            ],
        });
        try {
            grid.setCellRange(
                { row: { displayIndex: 0 }, colId: 'value' },
                { row: { displayIndex: 2 }, colId: 'value' },
            );
            await new Promise<void>((resolve) =>
                requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
            );
            calls = 0;
            let limited = false;
            try {
                grid.getClipboardText();
            } catch (error) {
                limited = error instanceof RangeError;
            }
            return { calls, limited };
        } finally {
            grid.destroy();
        }
    });
    expect(result).toEqual({ calls: 2, limited: true });
});

test('direct clipboard requests stay lazy, reject missing rows and bound interval expansion', async ({
    page,
}) => {
    await setup(page, 'direct');
    const result = await page.evaluate(() => {
        const p = Reflect.get(window, 'clipboardProbe') as Probe;
        const request = p.grid.pasteFromText('9');
        p.grid.setCellRange(
            { row: { displayIndex: 0 }, colId: 'text' },
            { row: { displayIndex: 999_999 }, colId: 'value' },
        );
        p.sourceReads = 0;
        let limited = false;
        try {
            p.grid.getClipboardText();
        } catch (error) {
            limited = error instanceof RangeError;
        }
        const boundedReads = p.sourceReads;
        p.grid.clearCellSelection();
        p.grid.setCellRange(
            { row: { displayIndex: 0 }, colId: 'value' },
            { row: { displayIndex: 1 }, colId: 'value' },
        );
        p.missing = true;
        let unavailable = false;
        try {
            p.grid.getClipboardText();
        } catch {
            unavailable = true;
        }
        return { request: request?.status, limited, boundedReads, unavailable, origins: p.origins };
    });
    expect(result).toEqual({
        request: 'requested',
        limited: true,
        boundedReads: 0,
        unavailable: true,
        origins: [],
    });
});

test('disabled clipboard has no controller, no native interception and no raw callbacks', async ({
    page,
}) => {
    await setup(page, 'disabled');
    expect(
        await page.evaluate(async () => {
            const p = Reflect.get(window, 'clipboardProbe') as Probe;
            return {
                controller: Reflect.get(p.grid, 'clipboardController'),
                text: p.grid.getClipboardText(),
                pasted: p.grid.pasteFromText('"malformed'),
                copied: await p.grid.copyToClipboard(),
                clear: p.grid.deleteSelectedCells(),
            };
        }),
    ).toEqual({ controller: null, text: null, pasted: null, copied: null, clear: null });
    expect(await native(page, 'copy')).toEqual({ handled: false, text: 'sentinel' });
    await page.keyboard.press('Delete');
    await expect(page.locator('.grid-row[data-row-index="0"] [data-column-id="value"]')).toHaveText(
        '#1',
    );
});

for (const change of ['layout', 'model', 'epoch', 'destroy'] as const) {
    test(`pending cut cannot erase values after ${change} transition`, async ({ page }) => {
        await setup(page);
        await transport(page);
        const result = await page.evaluate(async (change) => {
            const p = Reflect.get(window, 'clipboardProbe') as Probe;
            const io = Reflect.get(window, 'clipboardIo') as Io;
            io.holdWrite = true;
            const pending = p.grid.cutToClipboard();
            if (change === 'layout') p.grid.setColumnWidth('text', 220);
            else if (change === 'model')
                p.grid.applyCellChanges([
                    { cell: { row: { displayIndex: 2 }, colId: 'value' }, newValue: 8 },
                ]);
            else if (change === 'epoch') p.grid.refreshRows();
            else p.grid.destroy();
            io.resolveWrite!();
            return {
                status: (await pending)?.status,
                cutEvents: p.origins.filter((origin) => origin === 'cut').length,
                errors: p.errors,
            };
        }, change);
        expect(result).toEqual({ status: 'stale', cutEvents: 0, errors: [] });
    });
}

test('failed native cut write leaves default behavior and never clears the cell', async ({
    page,
}) => {
    await setup(page);
    const result = await page.evaluate(() => {
        const event = new ClipboardEvent('cut', { bubbles: true, cancelable: true });
        Object.defineProperty(event, 'clipboardData', {
            value: {
                setData: (): never => {
                    throw new Error('Write denied');
                },
            },
        });
        document.querySelector('.grid-interaction-root')!.dispatchEvent(event);
        const p = Reflect.get(window, 'clipboardProbe') as Probe;
        return { handled: event.defaultPrevented, origins: p.origins, errors: p.errors };
    });
    expect(result).toEqual({
        handled: false,
        origins: [],
        errors: [expect.stringContaining('clipboardWrite:')],
    });
    await expect(page.locator('.grid-row[data-row-index="0"] [data-column-id="value"]')).toHaveText(
        '#1',
    );
});

test('HTML-looking and formula-looking paste remains literal text', async ({ page }) => {
    await setup(page);
    const value = '<img src=x onerror=window.clipboardPwned=true>=SUM(A1)';
    await page.evaluate((value) => {
        const p = Reflect.get(window, 'clipboardProbe') as Probe;
        p.grid.setFocusedCell({ row: { displayIndex: 0 }, colId: 'text' });
        p.grid.pasteFromText(value);
    }, value);
    await expect(page.locator('.grid-row[data-row-index="0"] [data-column-id="text"]')).toHaveText(
        value,
    );
    await expect(page.locator('.grid-cell img')).toHaveCount(0);
    expect(await page.evaluate(() => Reflect.get(window, 'clipboardPwned'))).toBeUndefined();
});

test('multi-cell validation and computed targets reject the entire paste', async ({ page }) => {
    await setup(page);
    const result = await page.evaluate(() => {
        const p = Reflect.get(window, 'clipboardProbe') as Probe;
        p.grid.setFocusedCell({ row: { displayIndex: 0 }, colId: 'text' });
        const invalid = p.grid.pasteFromText('changed\t-1');
        const unchanged = p.grid.getClipboardText();
        const Constructor = p.grid.constructor as typeof Grid;
        p.grid.destroy();
        const grid = new Constructor<Row>({
            container: document.querySelector<HTMLElement>('#grid')!,
            rowData: [{ id: 'r0', text: 'original', value: 1 }],
            clipboard: {},
            columnDefs: [
                { key: 'text', isEditable: true },
                {
                    colId: 'derived',
                    isEditable: true,
                    valueGetter: ({ data }): number => (data.value ?? 0) * 2,
                },
            ],
        });
        grid.setFocusedCell({ row: { displayIndex: 0 }, colId: 'text' });
        const computed = grid.pasteFromText('changed\t7');
        const text = grid.getClipboardText();
        grid.destroy();
        return { invalid: invalid?.status, unchanged, computed: computed?.status, text };
    });
    expect(result).toEqual({
        invalid: 'invalid',
        unchanged: '"A\tB"',
        computed: 'readonly',
        text: 'original',
    });
});

for (const refusal of ['validation', 'processing'] as const) {
    test(`successful clipboard write cannot erase data after ${refusal} refusal`, async ({
        page,
    }) => {
        await setup(page);
        await transport(page);
        const result = await page.evaluate(async (refusal) => {
            const p = Reflect.get(window, 'clipboardProbe') as Probe;
            const Constructor = p.grid.constructor as typeof Grid;
            p.grid.destroy();
            let parses = 0;
            const errors: string[] = [];
            const grid = new Constructor<{ id: string; value: number | null }>({
                container: document.querySelector<HTMLElement>('#grid')!,
                rowData: [
                    { id: 'a', value: 1 },
                    { id: 'b', value: 2 },
                ],
                getRowId: (data): string => data.id,
                clipboard: {},
                cellSelection: { mode: 'range' },
                columnDefs: [
                    {
                        key: 'value',
                        isEditable: true,
                        isSortable: true,
                        valueParser: ({ newValue }): unknown => {
                            parses++;
                            return newValue;
                        },
                        valueValidator: ({ newValue }): string | null =>
                            refusal === 'validation' && newValue === null ? 'Clear refused' : null,
                    },
                    {
                        colId: 'processing',
                        isSortable: true,
                        valueGetter: ({ data }): number | null => {
                            if (refusal === 'processing' && data.value === null)
                                throw new Error('Candidate processing refused');
                            return data.value;
                        },
                    },
                ],
            });
            grid.addEventListener('error', (event) => errors.push(event.operation ?? 'unknown'));
            grid.setSortModel([{ colId: 'processing', direction: 'asc' }]);
            grid.setFocusedCell({ row: { displayIndex: 0 }, colId: 'value' });
            grid.setCellRange(
                { row: { displayIndex: 0 }, colId: 'value' },
                { row: { displayIndex: 1 }, colId: 'value' },
            );
            const before = grid.getState();
            let status = '';
            try {
                status = (await grid.cutToClipboard())!.status;
            } catch (error) {
                status = error instanceof Error ? error.message : String(error);
            }
            const data = grid.getClipboardText();
            const stateRetained = JSON.stringify(grid.getState()) === JSON.stringify(before);
            grid.destroy();
            return {
                status,
                data,
                stateRetained,
                parses,
                errors,
                written: (Reflect.get(window, 'clipboardIo') as Io).written,
            };
        }, refusal);
        expect(result).toMatchObject({ data: '1\r\n2', stateRetained: true, written: ['1\r\n2'] });
        if (refusal === 'validation')
            expect(result).toMatchObject({ status: 'invalid', parses: 1, errors: [] });
        else
            expect(result).toMatchObject({
                status: expect.stringContaining('Candidate processing refused'),
                parses: 2,
                errors: ['valueGetter'],
            });
    });
}

test('denied and unavailable programmatic reads report errors without mutating values', async ({
    page,
}) => {
    await setup(page);
    await transport(page);
    const result = await page.evaluate(async () => {
        const p = Reflect.get(window, 'clipboardProbe') as Probe;
        (Reflect.get(window, 'clipboardIo') as Io).deny = true;
        const rejected: string[] = [];
        try {
            await p.grid.pasteFromClipboard();
        } catch {
            rejected.push('denied');
        }
        Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined });
        try {
            await p.grid.pasteFromClipboard();
        } catch {
            rejected.push('read-unavailable');
        }
        try {
            await p.grid.cutToClipboard();
        } catch {
            rejected.push('write-unavailable');
        }
        return {
            rejected,
            errors: p.errors.map((error) => error.split(':')[0]),
            text: p.grid.getClipboardText(),
            origins: p.origins,
        };
    });
    expect(result).toEqual({
        rejected: ['denied', 'read-unavailable', 'write-unavailable'],
        errors: ['clipboardRead', 'clipboardRead', 'clipboardWrite'],
        text: '#1',
        origins: [],
    });
});

test('header, HTML-only and already-prevented native events are not intercepted', async ({
    page,
}) => {
    await setup(page);
    const result = await page.evaluate(async () => {
        const p = Reflect.get(window, 'clipboardProbe') as Probe;
        const root = document.querySelector('.grid-interaction-root')!;
        const data = new DataTransfer();
        data.setData('text/html', '<b>7</b>');
        const html = new ClipboardEvent('paste', {
            bubbles: true,
            cancelable: true,
            clipboardData: data,
        });
        html.clipboardData!.setData('text/html', '<b>7</b>');
        root.dispatchEvent(html);
        const prevented = new ClipboardEvent('cut', {
            bubbles: true,
            cancelable: true,
            clipboardData: data,
        });
        prevented.preventDefault();
        root.dispatchEvent(prevented);
        const text = p.grid.getClipboardText();
        p.grid.setFocusedHeader('value');
        return {
            htmlHandled: html.defaultPrevented,
            text,
            copy: await p.grid.copyToClipboard(),
            paste: await p.grid.pasteFromClipboard(),
            clear: p.grid.deleteSelectedCells(),
            origins: p.origins,
        };
    });
    expect(result).toEqual({
        htmlHandled: false,
        text: '#1',
        copy: null,
        paste: null,
        clear: null,
        origins: [],
    });
});

test('quoted multi-line and CRLF data round trips through the shared raw mutation path', async ({
    page,
}) => {
    await setup(page);
    const result = await page.evaluate(() => {
        const p = Reflect.get(window, 'clipboardProbe') as Probe;
        p.grid.setFocusedCell({ row: { displayIndex: 0 }, colId: 'text' });
        const applied = p.grid.pasteFromText('"A\t""B""\r\nC"');
        const copied = p.grid.getClipboardText({ raw: true });
        const unchanged = p.grid.pasteFromText(copied!);
        return {
            applied: applied?.status,
            copied,
            unchanged: unchanged?.status,
            origins: p.origins,
        };
    });
    expect(result).toEqual({
        applied: 'applied',
        copied: '"A\t""B""\r\nC"',
        unchanged: 'unchanged',
        origins: ['paste'],
    });
});

test('pending clipboard IO retains no raw rows after Grid teardown and cannot revive a clear', async ({
    page,
    browserName,
}) => {
    await setup(page);
    await transport(page);
    await page.evaluate(() => {
        const p = Reflect.get(window, 'clipboardProbe') as Probe;
        const Constructor = p.grid.constructor as typeof Grid;
        p.grid.destroy();
        const payload = { value: 7, memory: new Array(1000).fill('clipboard-raw-value') };
        const row = { payload };
        const grid = new Constructor<typeof row>({
            container: document.querySelector<HTMLElement>('#grid')!,
            rowData: [row],
            clipboard: {},
            columnDefs: [
                {
                    key: 'payload',
                    isEditable: true,
                    formatter: ({ value }): string => String((value as { value: number }).value),
                },
            ],
        });
        grid.setFocusedCell({ row: { displayIndex: 0 }, colId: 'payload' });
        (Reflect.get(window, 'clipboardIo') as Io).holdWrite = true;
        const pending = grid.cutToClipboard();
        const controller: unknown = Reflect.get(grid, 'clipboardController');
        grid.destroy();
        Reflect.set(window, 'clipboardRetention', {
            grid,
            controller,
            pending,
            row: new WeakRef(row),
            payload: new WeakRef(payload),
        });
    });
    const session = browserName === 'chromium' ? await page.context().newCDPSession(page) : null;
    if (session) {
        await session.send('HeapProfiler.collectGarbage');
        await session.send('HeapProfiler.collectGarbage');
        expect(
            await page.evaluate(() => {
                const p = Reflect.get(window, 'clipboardRetention') as {
                    row: WeakRef<object>;
                    payload: WeakRef<object>;
                };
                return [Boolean(p.row.deref()), Boolean(p.payload.deref())];
            }),
        ).toEqual([false, false]);
    }
    expect(
        await page.evaluate(async () => {
            const p = Reflect.get(window, 'clipboardRetention') as {
                grid: Grid<object>;
                controller: object;
                pending: Promise<{ status: string }>;
            };
            (Reflect.get(window, 'clipboardIo') as Io).resolveWrite!();
            return {
                status: (await p.pending).status,
                detached: Reflect.get(p.controller, 'options') === null,
                controller: Reflect.get(p.grid, 'clipboardController'),
                nodes: document.querySelectorAll('.grid-container').length,
            };
        }),
    ).toEqual({ status: 'stale', detached: true, controller: null, nodes: 0 });
    await session?.detach();
});

test('real known-text Clipboard API round trip (Chromium permission harness)', async ({
    page,
    browserName,
}) => {
    test.skip(
        browserName !== 'chromium',
        'Permission injection is verified only in Chromium; other engines exercise native events and deterministic IO',
    );
    await setup(page);
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    const result = await page.evaluate(async () => {
        const p = Reflect.get(window, 'clipboardProbe') as Probe;
        const copied = await p.grid.copyToClipboard();
        const known = await navigator.clipboard.readText();
        await navigator.clipboard.writeText('8');
        const pasted = await p.grid.pasteFromClipboard();
        return { copied, known, pasted: pasted?.status };
    });
    expect(result).toEqual({ copied: '#1', known: '#1', pasted: 'applied' });
    await expect(page.locator('.grid-row[data-row-index="0"] [data-column-id="value"]')).toHaveText(
        '#8',
    );
});
