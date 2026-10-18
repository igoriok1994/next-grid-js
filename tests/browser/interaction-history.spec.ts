import { expect, test, type Page } from '@playwright/test';
import type { Grid } from '../../src/grid/Grid.ts';

interface Row {
    id: string;
    value: number;
    other?: number;
}
interface Probe {
    grid: Grid<Row>;
    rejectOriginal: boolean;
    reasons: string[];
    fillCommitted: boolean;
    postFillFrames: string[][];
}

async function setup(
    page: Page,
    direction: 'ltr' | 'rtl' = 'ltr',
    enabled = true,
    handle = false,
    rowHeight = 26,
): Promise<void> {
    await page.goto('/interaction-grid.html');
    await page.waitForFunction(() => window.nextGridInteractionFixture?.stats.frames.length > 1);
    await page.evaluate(
        ({ direction, enabled, handle, rowHeight }) => {
            const f = window.nextGridInteractionFixture;
            const Constructor = f.grid.constructor as typeof Grid;
            f.grid.destroy();
            const p = {
                rejectOriginal: false,
                reasons: [],
                fillCommitted: false,
                postFillFrames: [],
            } as unknown as Probe;
            const grid = new Constructor<Row>({
                container: document.querySelector<HTMLElement>('#grid')!,
                rowData: [
                    { id: 'a', value: 3, other: 10 },
                    { id: 'b', value: 1, other: 20 },
                    { id: 'c', value: 2, other: 30 },
                ],
                direction,
                rowHeight,
                getRowId: (data): string => data.id,
                history: enabled ? {} : false,
                clipboard: {},
                fill: { showHandle: handle },
                diagnostics: {
                    onFrame: (): void => {
                        if (p.fillCommitted && p.postFillFrames.length < 4)
                            p.postFillFrames.push(
                                [0, 1, 2].map(
                                    (index) =>
                                        document.querySelector(
                                            `.grid-row[data-row-index="${index}"] [data-column-id="value"]`,
                                        )?.textContent ?? '',
                                ),
                            );
                    },
                },
                cellSelection: { mode: 'range' },
                rowSelection: { mode: 'multiple' },
                columnGroups: [{ groupId: 'all', children: ['id', 'value', 'other', 'derived'] }],
                columnDefs: [
                    { key: 'id', pinned: 'start', isEditable: true },
                    { key: 'value', isEditable: true, cellDataType: 'number' },
                    { key: 'other', isEditable: true, cellDataType: 'number' },
                    {
                        colId: 'derived',
                        pinned: 'end',
                        isSortable: true,
                        valueGetter: ({ data }): number => {
                            if (p.rejectOriginal && data.value === 3)
                                throw new Error('Replay processing refused');
                            return data.value * 2;
                        },
                    },
                ],
            });
            p.grid = grid;
            grid.addEventListener('cellValuesChanged', (event): void => {
                if (event.origin === 'fill') p.fillCommitted = true;
            });
            grid.addEventListener('historyChanged', (event): void => {
                p.reasons.push(event.reason);
            });
            Reflect.set(window, 'historyProbe', p);
            grid.setFocusedCell({ row: { rowId: 'a' }, colId: 'value' });
        },
        { direction, enabled, handle, rowHeight },
    );
    await expect(page.locator('.grid-interaction-root')).toBeFocused();
}

for (const direction of ['ltr', 'rtl'] as const) {
    test(`fill handle previews without data writes and commits once on release (${direction})`, async ({
        page,
    }) => {
        await setup(page, direction, true, true);
        await page.evaluate(() =>
            (Reflect.get(window, 'historyProbe') as Probe).grid.setCellRange(
                { row: { rowId: 'a' }, colId: 'value' },
                { row: { rowId: 'a' }, colId: 'value' },
            ),
        );
        const handle = page.locator('.grid-fill-handle');
        await expect(handle).toBeVisible();
        const start = (await handle.boundingBox())!;
        const end = (await page
            .locator('.grid-row[data-row-index="2"] [data-column-id="value"]')
            .boundingBox())!;
        await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
        await page.mouse.down();
        await page.mouse.move(end.x + end.width / 2, end.y + end.height / 2, { steps: 4 });
        expect(
            await page.evaluate(() => (Reflect.get(window, 'historyProbe') as Probe).reasons),
        ).toEqual([]);
        await expect(
            page.locator('.grid-row[data-row-index="1"] [data-column-id="value"]'),
        ).toHaveText('1');
        await page.mouse.up();
        await expect(
            page.locator('.grid-row[data-row-index="1"] [data-column-id="value"]'),
        ).toHaveText('3');
        await expect(
            page.locator('.grid-row[data-row-index="2"] [data-column-id="value"]'),
        ).toHaveText('3');
        expect(
            await page.evaluate(
                () => (Reflect.get(window, 'historyProbe') as Probe).postFillFrames[0],
            ),
        ).toEqual(['3', '3', '3']);
        expect(
            await page.evaluate(() => {
                const p = Reflect.get(window, 'historyProbe') as Probe;
                return {
                    reasons: p.reasons,
                    source: p.grid.getClipboardText(),
                    count: p.grid.getHistoryState().undoCount,
                };
            }),
        ).toEqual({ reasons: ['record'], source: '3', count: 1 });
    });
}

test('Ctrl+D and Ctrl+R fill the current rectangle while editor shortcuts remain native', async ({
    page,
}) => {
    await setup(page, 'ltr', true, true);
    await page.evaluate(() =>
        (Reflect.get(window, 'historyProbe') as Probe).grid.setCellRange(
            { row: { rowId: 'a' }, colId: 'value' },
            { row: { rowId: 'c' }, colId: 'value' },
        ),
    );
    await page.keyboard.press('Control+d');
    await expect(page.locator('.grid-row[data-row-index="2"] [data-column-id="value"]')).toHaveText(
        '3',
    );
    await page.keyboard.press('Control+z');
    await page.evaluate(() =>
        (Reflect.get(window, 'historyProbe') as Probe).grid.setCellRange(
            { row: { rowId: 'a' }, colId: 'value' },
            { row: { rowId: 'a' }, colId: 'other' },
        ),
    );
    await page.keyboard.press('Control+r');
    await expect(page.locator('.grid-row[data-row-index="0"] [data-column-id="other"]')).toHaveText(
        '3',
    );
    await page.keyboard.press('Enter');
    const input = page.locator('.grid-editor input');
    await expect(input).toBeFocused();
    expect(
        await input.evaluate((element) =>
            ['d', 'r'].map((key) => {
                const event = new KeyboardEvent('keydown', {
                    key,
                    ctrlKey: true,
                    bubbles: true,
                    cancelable: true,
                });
                element.dispatchEvent(event);
                return event.defaultPrevented;
            }),
        ),
    ).toEqual([false, false]);
});

for (const direction of ['ltr', 'rtl'] as const) {
    test(`editor commit, API and root keyboard replay share one history (${direction})`, async ({
        page,
    }) => {
        await setup(page, direction);
        await page.keyboard.press('Enter');
        const editor = page.locator('.grid-editor input');
        await editor.fill('7');
        expect(
            await editor.evaluate((input) => {
                const event = new KeyboardEvent('keydown', {
                    key: 'z',
                    ctrlKey: true,
                    bubbles: true,
                    cancelable: true,
                });
                input.dispatchEvent(event);
                return event.defaultPrevented;
            }),
        ).toBe(false);
        await page.keyboard.press('Enter');
        await expect(page.locator('.grid-editor')).toHaveCount(0);
        expect(
            await page.evaluate(
                () =>
                    (Reflect.get(window, 'historyProbe') as Probe).grid.getHistoryState().undoCount,
            ),
        ).toBe(1);
        await page.keyboard.press('Control+z');
        await expect(
            page.locator('.grid-row[data-row-index="0"] [data-column-id="value"]'),
        ).toHaveText('3');
        await page.keyboard.press('Control+Shift+z');
        await expect(
            page.locator('.grid-row[data-row-index="0"] [data-column-id="value"]'),
        ).toHaveText('7');
        await page.keyboard.press('Control+z');
        await page.keyboard.press('Control+y');
        expect(
            await page.evaluate(() => {
                const p = Reflect.get(window, 'historyProbe') as Probe;
                return { reasons: p.reasons, undo: p.grid.canUndo(), redo: p.grid.canRedo() };
            }),
        ).toEqual({ reasons: ['record', 'undo', 'redo', 'undo', 'redo'], undo: true, redo: false });
    });
}

test('bulk paste and an aggregate async flush each create exactly one entry', async ({ page }) => {
    await setup(page);
    const result = await page.evaluate(async () => {
        const { grid } = Reflect.get(window, 'historyProbe') as Probe;
        grid.setCellRange(
            { row: { rowId: 'a' }, colId: 'value' },
            { row: { rowId: 'b' }, colId: 'value' },
        );
        const pasted = grid.pasteFromText('8\r\n9');
        const first = grid.getHistoryState().undoCount;
        const a = grid.applyRowTransactionAsync({
            update: [{ rowId: 'a', data: { id: 'a', value: 18 } }],
        });
        const b = grid.applyRowTransactionAsync({
            update: [{ rowId: 'b', data: { id: 'b', value: 19 } }],
        });
        await grid.flushAsyncTransactions();
        await Promise.all([a, b]);
        const second = grid.getHistoryState().undoCount;
        grid.undo();
        const afterBatchUndo = grid.getClipboardText({ raw: true });
        grid.undo();
        return {
            pasted: pasted?.status,
            first,
            second,
            afterBatchUndo,
            afterPasteUndo: grid.getClipboardText({ raw: true }),
            state: grid.getHistoryState(),
        };
    });
    expect(result).toMatchObject({
        pasted: 'applied',
        first: 1,
        second: 2,
        afterBatchUndo: '8\r\n9',
        afterPasteUndo: '3\r\n1',
        state: { undoCount: 0, redoCount: 2 },
    });
});

for (const cancel of [
    'escape',
    'pointercancel',
    'lostcapture',
    'selection',
    'resize',
    'focus',
    'secondPointer',
    'destroy',
] as const) {
    test(`fill gesture cancellation never commits data (${cancel})`, async ({ page }) => {
        await setup(page, 'ltr', true, true);
        await page.evaluate(() =>
            (Reflect.get(window, 'historyProbe') as Probe).grid.setCellRange(
                { row: { rowId: 'a' }, colId: 'value' },
                { row: { rowId: 'a' }, colId: 'value' },
            ),
        );
        const handle = page.locator('.grid-fill-handle');
        await expect(handle).toBeVisible();
        const box = (await handle.boundingBox())!;
        const end = (await page
            .locator('.grid-row[data-row-index="2"] [data-column-id="value"]')
            .boundingBox())!;
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await page.mouse.down();
        await page.mouse.move(end.x + end.width / 2, end.y + end.height / 2, { steps: 3 });
        await expect(page.locator('.grid-interaction-root')).toHaveClass(/grid-range-dragging/);
        if (cancel === 'escape') await page.keyboard.press('Escape');
        else if (cancel === 'focus') await page.locator('#after').focus();
        else
            await page.evaluate((cancel) => {
                const p = Reflect.get(window, 'historyProbe') as Probe;
                const root = document.querySelector<HTMLElement>('.grid-interaction-root')!;
                const controller = Reflect.get(p.grid, 'selectionController') as object;
                const id = (Reflect.get(controller, 'gesture') as { id: number }).id;
                if (cancel === 'pointercancel')
                    root.dispatchEvent(
                        new PointerEvent('pointercancel', { bubbles: true, pointerId: id }),
                    );
                else if (cancel === 'lostcapture') root.releasePointerCapture(id);
                else if (cancel === 'selection') p.grid.clearCellSelection();
                else if (cancel === 'resize')
                    document.querySelector<HTMLElement>('#grid')!.style.width = '500px';
                else if (cancel === 'secondPointer')
                    root.dispatchEvent(
                        new PointerEvent('pointerdown', {
                            bubbles: true,
                            pointerId: id + 1,
                            button: 0,
                            isPrimary: false,
                            pointerType: 'pen',
                        }),
                    );
                else p.grid.destroy();
            }, cancel);
        // Browsers deliver pending capture loss when the next pointer event is processed.
        if (cancel === 'lostcapture')
            await page.mouse.move(end.x + end.width / 2 + 1, end.y + end.height / 2);
        if (cancel !== 'destroy')
            await expect(page.locator('.grid-interaction-root')).not.toHaveClass(
                /grid-range-dragging/,
            );
        await page.mouse.up();
        expect(
            await page.evaluate(() => (Reflect.get(window, 'historyProbe') as Probe).reasons),
        ).toEqual([]);
        if (cancel !== 'destroy')
            await expect(
                page.locator('.grid-row[data-row-index="1"] [data-column-id="value"]'),
            ).toHaveText('1');
        else await expect(page.locator('.grid-fill-handle')).toHaveCount(0);
    });
}

test('enabled fill consumes root shortcuts even without a supported range to avoid browser reload', async ({
    page,
}) => {
    await setup(page);
    expect(
        await page.evaluate(() => {
            const root = document.querySelector('.grid-interaction-root')!;
            return ['d', 'r'].map((key) => {
                const event = new KeyboardEvent('keydown', {
                    key,
                    ctrlKey: true,
                    bubbles: true,
                    cancelable: true,
                });
                root.dispatchEvent(event);
                return event.defaultPrevented;
            });
        }),
    ).toEqual([true, true]);
});

for (const theme of ['light', 'dark', 'forced'] as const) {
    test(`fill handle stays inside an RTL custom-height cell with ${theme} tokens`, async ({
        page,
    }, testInfo) => {
        await page.emulateMedia({ forcedColors: theme === 'forced' ? 'active' : 'none' });
        await setup(page, 'rtl', true, true, 43);
        await page
            .locator('.grid-container')
            .evaluate(
                (element, theme) =>
                    element.classList.add(`next-grid-theme-${theme === 'dark' ? 'dark' : 'light'}`),
                theme,
            );
        await page.evaluate(() =>
            (Reflect.get(window, 'historyProbe') as Probe).grid.setCellRange(
                { row: { rowId: 'a' }, colId: 'value' },
                { row: { rowId: 'a' }, colId: 'value' },
            ),
        );
        const handle = page.locator('.grid-fill-handle');
        await expect(handle).toBeVisible();
        const geometry = await handle.evaluate((element) => {
            const h = element.getBoundingClientRect();
            const cell = element.closest<HTMLElement>('.grid-cell')!;
            const c = cell.getBoundingClientRect();
            return {
                left: h.left - c.left,
                top: h.top - c.top,
                right: h.right - c.right,
                bottom: h.bottom - c.bottom,
                width: h.width,
                color: getComputedStyle(element).backgroundColor,
                textColor: getComputedStyle(cell).color,
            };
        });
        expect(geometry.left).toBeGreaterThanOrEqual(0);
        expect(geometry.top).toBeGreaterThanOrEqual(0);
        expect(geometry.right).toBeLessThanOrEqual(0);
        expect(geometry.bottom).toBeLessThanOrEqual(0);
        expect(geometry.width).toBe(8);
        expect(geometry.color).not.toBe('rgba(0, 0, 0, 0)');
        if (theme === 'forced') expect(geometry.color).toBe(geometry.textColor);
        await page
            .locator('.grid-container')
            .screenshot({ path: testInfo.outputPath(`fill-${theme}.png`) });
    });
}

test('handle hides for multiple ranges and active editors, then reuses its one owned element', async ({
    page,
}) => {
    await setup(page, 'rtl', true, true);
    await page.evaluate(() =>
        (Reflect.get(window, 'historyProbe') as Probe).grid.setCellRange(
            { row: { rowId: 'a' }, colId: 'value' },
            { row: { rowId: 'a' }, colId: 'value' },
        ),
    );
    await expect(page.locator('.grid-fill-handle')).toBeVisible();
    await page.evaluate(() =>
        Reflect.set(window, 'firstFillHandle', document.querySelector('.grid-fill-handle')),
    );
    await page.evaluate(() =>
        (Reflect.get(window, 'historyProbe') as Probe).grid.setCellRange(
            { row: { rowId: 'c' }, colId: 'value' },
            { row: { rowId: 'c' }, colId: 'value' },
            true,
        ),
    );
    await expect(page.locator('.grid-fill-handle')).toHaveCount(0);
    await page.evaluate(() => {
        const { grid } = Reflect.get(window, 'historyProbe') as Probe;
        grid.setCellRange(
            { row: { rowId: 'a' }, colId: 'value' },
            { row: { rowId: 'a' }, colId: 'value' },
        );
        grid.startEditing({ row: { rowId: 'a' }, colId: 'value' });
    });
    await expect(page.locator('.grid-editor input')).toBeFocused();
    await expect(page.locator('.grid-fill-handle')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(page.locator('.grid-fill-handle')).toBeVisible();
    expect(
        await page.evaluate(
            () =>
                Reflect.get(window, 'firstFillHandle') ===
                document.querySelector('.grid-fill-handle'),
        ),
    ).toBe(true);
});

test('fill autoscroll uses the existing scheduler and retains only logical source after recycling', async ({
    page,
}) => {
    await setup(page, 'ltr', true, true);
    await page.evaluate(() => {
        const { grid } = Reflect.get(window, 'historyProbe') as Probe;
        grid.setRowData(
            Array.from({ length: 1000 }, (_, index) => ({ id: `r${index}`, value: index + 1 })),
        );
        grid.setCellRange(
            { row: { rowId: 'r0' }, colId: 'value' },
            { row: { rowId: 'r0' }, colId: 'value' },
        );
        (Reflect.get(window, 'historyProbe') as Probe).reasons.length = 0;
    });
    const handle = page.locator('.grid-fill-handle');
    await expect(handle).toBeVisible();
    const box = (await handle.boundingBox())!;
    const viewport = (await page.locator('.grid-body-viewport').boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2, viewport.y + viewport.height + 20, { steps: 4 });
    await expect
        .poll(() => page.locator('.grid-body-viewport').evaluate((element) => element.scrollTop))
        .toBeGreaterThan(900);
    await expect(handle).toHaveCount(0);
    await expect(page.locator('.grid-interaction-root')).toHaveClass(/grid-range-dragging/);
    expect(
        await page.evaluate(() => (Reflect.get(window, 'historyProbe') as Probe).reasons),
    ).toEqual([]);
    await page.mouse.up();
    await expect
        .poll(() => page.evaluate(() => (Reflect.get(window, 'historyProbe') as Probe).reasons))
        .toEqual(['record']);
    expect(
        await page.evaluate(() => {
            const { grid } = Reflect.get(window, 'historyProbe') as Probe;
            grid.setFocusedCell({ row: { rowId: 'r20' }, colId: 'value' });
            grid.clearCellSelection();
            return grid.getClipboardText({ raw: true });
        }),
    ).toBe('1');
});

test('failed replay preserves data, populated selection/focus and cursor; accepted refresh clears history', async ({
    page,
}) => {
    await setup(page);
    const result = await page.evaluate(() => {
        const p = Reflect.get(window, 'historyProbe') as Probe;
        const grid = p.grid;
        grid.setRowSelected({ rowId: 'a' }, true);
        grid.setCellRange(
            { row: { rowId: 'a' }, colId: 'value' },
            { row: { rowId: 'b' }, colId: 'value' },
        );
        grid.applyCellChanges([{ cell: { row: { rowId: 'a' }, colId: 'value' }, newValue: 7 }]);
        grid.setSortModel([{ colId: 'derived', direction: 'desc' }]);
        const before = JSON.stringify({
            state: grid.getState(),
            focus: grid.getFocusPosition(),
            history: grid.getHistoryState(),
        });
        p.rejectOriginal = true;
        let failed = false;
        try {
            grid.undo();
        } catch {
            failed = true;
        }
        const retained =
            before ===
            JSON.stringify({
                state: grid.getState(),
                focus: grid.getFocusPosition(),
                history: grid.getHistoryState(),
            });
        p.rejectOriginal = false;
        grid.undo();
        const redo = grid.canRedo();
        grid.refreshRows();
        return { failed, retained, redo, afterRefresh: grid.getHistoryState(), reasons: p.reasons };
    });
    expect(result).toMatchObject({
        failed: true,
        retained: true,
        redo: true,
        afterRefresh: { undoCount: 0, redoCount: 0, retainedRows: 0, retainedCells: 0 },
        reasons: ['record', 'undo', 'dataChange'],
    });
});

test('stable key edits and source-position transactions can be reversed without stale focus', async ({
    page,
}) => {
    await setup(page, 'rtl');
    const result = await page.evaluate(() => {
        const { grid } = Reflect.get(window, 'historyProbe') as Probe;
        grid.applyCellChanges([
            { cell: { row: { rowId: 'a' }, colId: 'id' }, newValue: 'renamed' },
        ]);
        grid.applyRowTransaction({ remove: ['b'], add: [{ id: 'new', value: 12 }], addIndex: 0 });
        grid.undo();
        grid.undo();
        const restoredFocus = grid.getFocusPosition();
        grid.setFocusedCell({ row: { rowId: 'a' }, colId: 'id' });
        const original = grid.getClipboardText();
        grid.redo();
        grid.redo();
        const replayedFocus = grid.getFocusPosition();
        grid.setFocusedCell({ row: { rowId: 'new' }, colId: 'id' });
        return {
            original,
            final: grid.getClipboardText(),
            state: grid.getHistoryState(),
            focus: grid.getFocusPosition(),
            restoredFocus,
            replayedFocus,
        };
    });
    expect(result).toMatchObject({
        original: 'a',
        final: 'new',
        state: { undoCount: 2, redoCount: 0 },
        focus: { rowId: 'new', displayIndex: 0 },
        restoredFocus: { rowId: 'a', displayIndex: 0 },
        replayedFocus: { rowId: 'renamed', displayIndex: 1 },
    });
});

test('disabled history keeps storage absent and does not intercept root undo', async ({ page }) => {
    await setup(page, 'ltr', false);
    const result = await page.evaluate(() => {
        const { grid } = Reflect.get(window, 'historyProbe') as Probe;
        grid.pasteFromText('7');
        const event = new KeyboardEvent('keydown', {
            key: 'z',
            ctrlKey: true,
            bubbles: true,
            cancelable: true,
        });
        document.querySelector('.grid-interaction-root')!.dispatchEvent(event);
        return {
            intercepted: event.defaultPrevented,
            result: grid.undo(),
            text: grid.getClipboardText(),
            storage: Reflect.get(Reflect.get(grid, 'commandPipeline') as object, 'historyModel'),
        };
    });
    expect(result).toEqual({
        intercepted: false,
        result: { status: 'disabled' },
        text: '7',
        storage: null,
    });
});

test('eviction and clear release obsolete payloads while Grid and current rows remain alive', async ({
    page,
    browserName,
}) => {
    await setup(page);
    await page.evaluate(async () => {
        const p = Reflect.get(window, 'historyProbe') as Probe;
        const Constructor = p.grid.constructor as typeof Grid;
        p.grid.destroy();
        const a = { content: new Array(1000).fill('evicted') };
        const b = { content: new Array(1000).fill('current') };
        const c = { content: new Array(1000).fill('redo') };
        const grid = new Constructor<{ id: string; payload: typeof a }>({
            container: document.querySelector<HTMLElement>('#grid')!,
            rowData: [{ id: 'a', payload: a }],
            getRowId: (row): string => row.id,
            history: { maxEntries: 1 },
            columnDefs: [{ key: 'id' }],
        });
        grid.applyRowTransaction({ update: [{ rowId: 'a', data: { id: 'a', payload: b } }] });
        grid.applyRowTransaction({ update: [{ rowId: 'a', data: { id: 'a', payload: c } }] });
        Reflect.set(window, 'historyEviction', {
            grid,
            a: new WeakRef(a),
            b: new WeakRef(b),
            c: new WeakRef(c),
        });
        await new Promise<void>((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        );
    });
    const session = browserName === 'chromium' ? await page.context().newCDPSession(page) : null;
    if (session) {
        await session.send('HeapProfiler.collectGarbage');
        await session.send('HeapProfiler.collectGarbage');
        expect(
            await page.evaluate(() => {
                const p = Reflect.get(window, 'historyEviction') as {
                    a: WeakRef<object>;
                    b: WeakRef<object>;
                    c: WeakRef<object>;
                };
                return [Boolean(p.a.deref()), Boolean(p.b.deref()), Boolean(p.c.deref())];
            }),
        ).toEqual([false, true, true]);
    }
    expect(
        await page.evaluate(async () => {
            const p = Reflect.get(window, 'historyEviction') as {
                grid: Grid<{ id: string; payload: object }>;
            };
            p.grid.undo();
            p.grid.clearHistory();
            await new Promise<void>((resolve) =>
                requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
            );
            return p.grid.getHistoryState();
        }),
    ).toMatchObject({ undoCount: 0, redoCount: 0, retainedRows: 0, retainedCells: 0 });
    if (session) {
        await session.send('HeapProfiler.collectGarbage');
        await session.send('HeapProfiler.collectGarbage');
        expect(
            await page.evaluate(() => {
                const p = Reflect.get(window, 'historyEviction') as {
                    b: WeakRef<object>;
                    c: WeakRef<object>;
                };
                return [Boolean(p.b.deref()), Boolean(p.c.deref())];
            }),
        ).toEqual([true, false]);
        await session.detach();
    }
});

test('destroy releases retained history row graphs while the Grid instance remains reachable', async ({
    page,
    browserName,
}) => {
    await setup(page);
    await page.evaluate(() => {
        const p = Reflect.get(window, 'historyProbe') as Probe;
        const Constructor = p.grid.constructor as typeof Grid;
        p.grid.destroy();
        const oldPayload = { content: new Array(1000).fill('history-old') };
        const newPayload = { content: new Array(1000).fill('history-new') };
        const oldRow = { id: 'a', payload: oldPayload };
        const newRow = { id: 'a', payload: newPayload };
        const grid = new Constructor<typeof oldRow>({
            container: document.querySelector<HTMLElement>('#grid')!,
            rowData: [oldRow],
            history: {},
            getRowId: (row): string => row.id,
            columnDefs: [{ key: 'id' }],
        });
        grid.applyRowTransaction({ update: [{ rowId: 'a', data: newRow }] });
        const owner = Reflect.get(grid, 'commandPipeline') as object;
        grid.destroy();
        Reflect.set(window, 'historyRetention', {
            grid,
            owner,
            refs: [oldRow, newRow, oldPayload, newPayload].map((value) => new WeakRef(value)),
        });
    });
    if (browserName === 'chromium') {
        const session = await page.context().newCDPSession(page);
        await session.send('HeapProfiler.collectGarbage');
        await session.send('HeapProfiler.collectGarbage');
        expect(
            await page.evaluate(() =>
                (Reflect.get(window, 'historyRetention') as { refs: WeakRef<object>[] }).refs.map(
                    (ref) => Boolean(ref.deref()),
                ),
            ),
        ).toEqual([false, false, false, false]);
        await session.detach();
    }
    expect(
        await page.evaluate(() =>
            Reflect.get(
                (Reflect.get(window, 'historyRetention') as { owner: object }).owner,
                'historyModel',
            ),
        ),
    ).toBeNull();
    await expect(page.locator('.grid-container')).toHaveCount(0);
});

for (const direction of ['ltr', 'rtl'] as const) {
    test(`API fill uses raw values, skips its source and groups one undo entry (${direction})`, async ({
        page,
    }) => {
        await setup(page, direction);
        const result = await page.evaluate(() => {
            const { grid } = Reflect.get(window, 'historyProbe') as Probe;
            const source = {
                start: { row: { rowId: 'a' }, colId: 'value' },
                end: { row: { rowId: 'a' }, colId: 'value' },
            };
            const target = {
                start: { row: { rowId: 'c' }, colId: 'value' },
                end: { row: { rowId: 'a' }, colId: 'value' },
            };
            const applied = grid.fillCells(source, target);
            const state = grid.getHistoryState();
            grid.setCellRange(target.start, target.end);
            const after = grid.getClipboardText({ raw: true });
            grid.undo();
            return {
                status: applied?.status,
                changes:
                    applied && 'changes' in applied
                        ? applied.changes.map((change) => change.previousRowId)
                        : [],
                state,
                after,
                before: grid.getClipboardText({ raw: true }),
                handles: document.querySelectorAll('.grid-fill-handle').length,
            };
        });
        expect(result).toMatchObject({
            status: 'applied',
            changes: ['b', 'c'],
            state: { undoCount: 1 },
            after: '3\r\n3\r\n3',
            before: '3\r\n1\r\n2',
            handles: 0,
        });
    });
}

test('released fill rebinds the accepted filtered view and row count within that same frame', async ({
    page,
}) => {
    await setup(page);
    await page.evaluate(() => {
        const p = Reflect.get(window, 'historyProbe') as Probe;
        const Constructor = p.grid.constructor as typeof Grid;
        p.grid.destroy();
        const trace = {
            committed: false,
            frames: [] as { count: string | null; values: string[] }[],
        };
        const grid = new Constructor<Row>({
            container: document.querySelector<HTMLElement>('#grid')!,
            rowData: [
                { id: 'a', value: 3 },
                { id: 'b', value: 1 },
                { id: 'c', value: 2 },
            ],
            getRowId: (data): string => data.id,
            cellSelection: { mode: 'range' },
            fill: {},
            history: {},
            rowHeight: 37,
            initialState: { version: 1, quickFilter: 'keep' },
            columnDefs: [
                { key: 'id', pinned: 'start' },
                {
                    key: 'value',
                    isEditable: true,
                    isFilterable: true,
                    quickFilterTextGetter: ({ data, value }): string =>
                        data.id === 'a' || Number(value) < 3 ? 'keep' : 'drop',
                },
            ],
            diagnostics: {
                onFrame: (): void => {
                    if (trace.committed && !trace.frames.length)
                        trace.frames.push({
                            count: document
                                .querySelector('.grid-interaction-root')!
                                .getAttribute('aria-rowcount'),
                            values: Array.from(
                                document.querySelectorAll(
                                    '.grid-body-viewport [role="row"] [data-column-id="value"]',
                                ),
                                (element) => element.textContent ?? '',
                            ),
                        });
                },
            },
        });
        grid.addEventListener('cellValuesChanged', (): void => {
            trace.committed = true;
        });
        Reflect.set(window, 'fillViewTrace', { grid, trace });
        grid.setFocusedCell({ row: { rowId: 'a' }, colId: 'value' });
        grid.setCellRange(
            { row: { rowId: 'a' }, colId: 'value' },
            { row: { rowId: 'a' }, colId: 'value' },
        );
    });
    const handle = page.locator('.grid-fill-handle');
    await expect(handle).toBeVisible();
    const start = (await handle.boundingBox())!;
    const end = (await page
        .locator('.grid-row[data-row-index="2"] [data-column-id="value"]')
        .boundingBox())!;
    await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
    await page.mouse.down();
    await page.mouse.move(end.x + end.width / 2, end.y + end.height / 2, { steps: 4 });
    await page.mouse.up();
    await expect(page.locator('.grid-interaction-root')).toHaveAttribute('aria-rowcount', '2');
    expect(
        await page.evaluate(
            () =>
                (Reflect.get(window, 'fillViewTrace') as { trace: { frames: unknown[] } }).trace
                    .frames[0],
        ),
    ).toEqual({ count: '2', values: ['3'] });
    await page.evaluate(() =>
        (Reflect.get(window, 'fillViewTrace') as { grid: Grid<Row> }).grid.undo(),
    );
    await expect(page.locator('.grid-interaction-root')).toHaveAttribute('aria-rowcount', '4');
});

test('fill computed-target refusal and invalid endpoint leave accepted owners and history unchanged', async ({
    page,
}) => {
    await setup(page);
    const result = await page.evaluate(() => {
        const { grid } = Reflect.get(window, 'historyProbe') as Probe;
        const source = {
            start: { row: { rowId: 'a' }, colId: 'value' },
            end: { row: { rowId: 'a' }, colId: 'value' },
        };
        const before = JSON.stringify(grid.getState());
        const refused = grid.fillCells(source, {
            start: source.start,
            end: { row: { rowId: 'c' }, colId: 'derived' },
        });
        let invalid = false;
        try {
            grid.fillCells(source, {
                start: source.start,
                end: { row: { displayIndex: 50 }, colId: 'value' },
            });
        } catch {
            invalid = true;
        }
        const unchanged = before === JSON.stringify(grid.getState());
        grid.setCellRange(source.start, { row: { rowId: 'c' }, colId: 'value' });
        return {
            refused: refused?.status,
            invalid,
            unchanged,
            text: grid.getClipboardText({ raw: true }),
            history: grid.getHistoryState(),
        };
    });
    expect(result).toMatchObject({
        refused: 'readonly',
        invalid: true,
        unchanged: true,
        text: '3\r\n1\r\n2',
        history: { undoCount: 0, redoCount: 0 },
    });
});

test('direct fill bounds precede lazy sampling and missing source rows never generate a request', async ({
    page,
}) => {
    await setup(page);
    const result = await page.evaluate(() => {
        const p = Reflect.get(window, 'historyProbe') as Probe;
        const Constructor = p.grid.constructor as typeof Grid;
        p.grid.destroy();
        let reads = 0;
        let missing = false;
        let requests = 0;
        const grid = new Constructor<{ value: number }>({
            container: document.querySelector<HTMLElement>('#grid')!,
            fill: { maxCells: 4, showHandle: false },
            history: {},
            rowSource: {
                getRowCount: (): number => 1_000_000,
                getRow: (index): { value: number } | undefined => {
                    reads++;
                    return missing && index === 0 ? undefined : { value: index + 1 };
                },
            },
            columnDefs: [{ key: 'value', isEditable: true, cellDataType: 'number' }],
        });
        grid.addEventListener('cellEditRequest', (): void => {
            requests++;
        });
        const source = {
            start: { row: { displayIndex: 0 }, colId: 'value' },
            end: { row: { displayIndex: 0 }, colId: 'value' },
        };
        reads = 0;
        let limited = false;
        try {
            grid.fillCells(source, {
                start: source.start,
                end: { row: { displayIndex: 999_999 }, colId: 'value' },
            });
        } catch {
            limited = true;
        }
        const boundedReads = reads;
        missing = true;
        const unavailable = grid.fillCells(source, {
            start: source.start,
            end: { row: { displayIndex: 1 }, colId: 'value' },
        });
        const unavailableRequests = requests;
        missing = false;
        const requested = grid.fillCells(source, {
            start: source.start,
            end: { row: { displayIndex: 1 }, colId: 'value' },
        });
        const history = grid.getHistoryState();
        grid.destroy();
        return {
            limited,
            boundedReads,
            unavailable: unavailable?.status,
            unavailableRequests,
            requested: requested?.status,
            requests,
            history,
        };
    });
    expect(result).toMatchObject({
        limited: true,
        boundedReads: 0,
        unavailable: 'unavailable',
        unavailableRequests: 0,
        requested: 'requested',
        requests: 1,
        history: { undoCount: 0 },
    });
});
