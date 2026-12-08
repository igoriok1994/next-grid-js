import { expect, test } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import type { CellAddress, CellSpan } from '../../src/types';

test('prototype retains offscreen anchor ownership, native hit and focus', async ({
    page,
    browserName,
    browser,
}, testInfo) => {
    await page.goto('/row-spans.html?prototype');
    const viewport = page.locator('.grid-body-viewport');
    const anchor = page.locator('.grid-cell[aria-rowspan="100"]');
    await expect(anchor).toHaveCount(1);
    await expect(anchor).toHaveAttribute('aria-colspan', '100');
    const id = (await anchor.getAttribute('id'))!;
    await viewport.evaluate((node) => {
        node.scrollTop = 900;
        node.scrollLeft = 4500;
    });
    await expect(anchor).toHaveAttribute('id', id);
    await expect.poll(() => viewport.evaluate((node) => node.scrollTop)).toBe(900);
    const ownership = await anchor.evaluate((cell) => {
        const row = cell.parentElement!;
        const owner = document.querySelector('.grid-body-viewport')!;
        const ids = owner.getAttribute('aria-owns')!.split(' ');
        const ranks = ids.map((id) =>
            Number(document.getElementById(id)!.getAttribute('aria-rowindex')),
        );
        const box = owner.getBoundingClientRect();
        return {
            rowIndex: row.getAttribute('aria-rowindex'),
            colIndex: cell.getAttribute('aria-colindex'),
            owned: row
                .getAttribute('aria-owns')!
                .split(' ')
                .filter((id) => id === cell.id).length,
            rows: ids.length,
            ranks,
            ownerCount: ids.filter((id) => id === row.id).length,
            hit: document.elementFromPoint(box.x + 100, box.y + 60)?.closest('.grid-cell')?.id,
            originalTop: cell.getBoundingClientRect().top - box.top,
        };
    });
    expect(ownership.rowIndex).toBe('2');
    expect(ownership.colIndex).toBe('1');
    expect(ownership.owned).toBe(1);
    expect(ownership.ownerCount).toBe(1);
    expect(ownership.ranks).toEqual([...ownership.ranks].sort((a, b) => a - b));
    expect(ownership.rows).toBeLessThan(20);
    expect(ownership.hit).toBe(id);
    expect(ownership.originalTop).toBeLessThan(-800);
    await page.getByRole('grid').focus();
    expect(await page.getByRole('grid').evaluate((node) => node === document.activeElement)).toBe(
        true,
    );
    const resources = await page.evaluate(async () => {
        const f = await import('./row-spans.ts');
        return {
            mounts: f.mounted.filter((id) => id === 'r0:c0'),
            coveredReads: f.reads.filter((id) =>
                /^r(?:[1-9]|[1-9][0-9]):c(?:[0-9]|[1-9][0-9])$/.test(id),
            ),
        };
    });
    expect(resources.mounts).toEqual(['r0:c0']);
    expect(resources.coveredReads).toEqual([]);
    if (browserName === 'chromium') {
        const cdp = await page.context().newCDPSession(page);
        const ax = await cdp.send('Accessibility.getFullAXTree');
        const cell = ax.nodes.filter(
            (node) =>
                !node.ignored && node.role?.value === 'gridcell' && node.name?.value === 'r0:c0',
        );
        expect(cell).toHaveLength(1);
        const owner = ax.nodes.find((node) => node.nodeId === cell[0].parentId);
        expect(owner?.role?.value).toBe('row');
        await writeFile(
            testInfo.outputPath('native-ax.json'),
            JSON.stringify({ cell, owner }, null, 2),
        );
        await testInfo.attach('native-ax', {
            body: JSON.stringify({ cell, owner }),
            contentType: 'application/json',
        });
    }
    await writeFile(
        testInfo.outputPath('environment.json'),
        JSON.stringify(
            {
                engine: browserName,
                version: browser.version(),
                ownership,
                ax:
                    browserName === 'chromium'
                        ? 'native CDP'
                        : 'native AX introspection unavailable; DOM only',
            },
            null,
            2,
        ),
    );
    await viewport.evaluate((node) => {
        node.scrollTop = 0;
        node.scrollLeft = 0;
    });
    await expect(anchor).toHaveAttribute('id', id);
    expect(
        await page.evaluate(
            async () =>
                (await import('./row-spans.ts')).mounted.filter((id) => id === 'r0:c0').length,
        ),
    ).toBe(1);
});

for (const query of ['fractional', 'variable', 'rtl', 'pin=start', 'pin=end', 'scaled']) {
    test(`geometry and recycling ${query}`, async ({ page }) => {
        await page.goto(`/row-spans.html?plain&${query}`);
        const viewport = page.locator('.grid-body-viewport');
        if (query === 'scaled') {
            await page.evaluate(async () =>
                (await import('./row-spans.ts')).grid.ensureCellVisible({
                    row: { displayIndex: 1_900_050 },
                    colId: 'c100',
                }),
            );
        } else {
            await viewport.evaluate((node) => {
                node.scrollTop = 900;
            });
        }
        const anchor = page.locator('.grid-cell[aria-rowspan="100"]');
        await expect(anchor).toHaveCount(1);
        const pixels = query === 'fractional' ? 2750 : query === 'variable' ? 1836.5 : 2600;
        await expect.poll(async () => (await anchor.boundingBox())?.height).toBeCloseTo(pixels, 1);
        const id = (await anchor.getAttribute('id'))!;
        const stable = await page.evaluate(async () => {
            const f = await import('./row-spans.ts');
            const viewport = document.querySelector<HTMLElement>('.grid-body-viewport')!;
            const doc = viewport.ownerDocument;
            const create = doc.createElement;
            let allocated = 0;
            doc.createElement = function (
                ...args: Parameters<Document['createElement']>
            ): HTMLElement {
                allocated++;
                return create.apply(this, args);
            };
            try {
                for (const delta of [26, 26, -26, -26]) {
                    viewport.scrollTop += delta;
                    await new Promise<void>((resolve) =>
                        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
                    );
                }
            } finally {
                doc.createElement = create;
            }
            return {
                allocated,
                mounted: f.mounted.filter((id) => id.endsWith(':c0')),
                disposed: f.disposed.filter((id) => id.endsWith(':c0')),
            };
        });
        expect(stable.allocated).toBe(0);
        await expect(anchor).toHaveAttribute('id', id);
        if (query === 'scaled') {
            await page.evaluate(async () =>
                (await import('./row-spans.ts')).grid.ensureRowVisible(
                    { displayIndex: 1_999_999 },
                    'end',
                ),
            );
            const final = page.locator(
                '.grid-row[data-row-index="1999999"] [data-column-id="c100"]',
            );
            await expect(final).toBeVisible();
            const cellBox = (await final.boundingBox())!;
            const viewportBox = (await viewport.boundingBox())!;
            expect(cellBox.y + cellBox.height).toBeLessThanOrEqual(
                viewportBox.y + viewportBox.height + 1,
            );
        }
        if (query === 'variable') {
            await page.evaluate(async () =>
                (await import('./row-spans.ts')).changeMemberHeight(250),
            );
            await expect
                .poll(async () => (await anchor.boundingBox())?.height)
                .toBeCloseTo(1586.5, 1);
        }
        await page.evaluate(async () => (await import('./row-spans.ts')).grid.destroy());
        await expect(page.locator('.grid-cell')).toHaveCount(0);
        const lifecycle = await page.evaluate(async () => {
            const f = await import('./row-spans.ts');
            const key =
                f.declaration.anchor.row.kind === undefined
                    ? `${f.declaration.anchor.row.rowId}:c0`
                    : '';
            return [
                f.mounted.filter((id) => id === key).length,
                f.disposed.filter((id) => id === key).length,
            ];
        });
        expect(lifecycle[0]).toBe(lifecycle[1]);
    });
}

test('production activation and interior detail suppression are atomic', async ({ page }) => {
    await page.goto('/row-spans.html?detail');
    const anchor = page.locator('.grid-cell[aria-rowspan="100"]');
    await expect(anchor).toHaveCount(1);
    const result = await page.evaluate(async () => {
        const f = await import('./row-spans.ts');
        f.grid.setDetailExpanded({ displayIndex: 50 }, true);
        const suppressed = f.grid.getCellSpanState();
        let rejected = false;
        try {
            f.grid.setCellSpans([{ ...f.declaration, spanId: 'invalid' }]);
        } catch {
            rejected = true;
        }
        const unchanged = f.grid.getCellSpanState() === suppressed;
        f.grid.setDetailExpanded({ displayIndex: 50 }, false);
        const restored = f.grid.getCellSpanState();
        f.grid.setDetailExpanded({ displayIndex: 99 }, true);
        return { suppressed, rejected, unchanged, restored, final: f.grid.getCellSpanState() };
    });
    expect(result.suppressed.suppressed).toEqual([{ spanId: 'rectangle', reason: 'detail' }]);
    expect(result.rejected).toBe(true);
    expect(result.unchanged).toBe(true);
    expect(result.restored.active).toEqual(['rectangle']);
    expect(result.final.active).toEqual(['rectangle']);
    await expect(anchor).toHaveCount(1);
});

test('pointer row, anchor focus, clipped editor and explicit reveal use their approved targets', async ({
    page,
}) => {
    await page.goto('/row-spans.html');
    const viewport = page.locator('.grid-body-viewport');
    await viewport.evaluate((node) => {
        node.scrollTop = 900;
        node.scrollLeft = 4500;
    });
    // Native scrolling precedes the shared binding frame. Input intentionally
    // rejects a stale binding, so wait for the observable virtual window first.
    await expect(page.getByRole('columnheader', { name: 'Column 0', exact: true })).toHaveCount(0);
    const box = (await viewport.boundingBox())!;
    await page.mouse.click(box.x + 100, box.y + 60);
    const target = await page.evaluate(async () => {
        const { grid } = await import('./row-spans.ts');
        return {
            focus: grid.getFocusPosition(),
            selection: grid.getSelectionState(),
            top: document.querySelector('.grid-body-viewport')!.scrollTop,
        };
    });
    expect(target.focus).toMatchObject({ displayIndex: 0, colId: 'c0' });
    expect(target.selection.version !== 3 && target.selection.rowIds).toEqual([
        `r${Math.floor(960 / 26)}`,
    ]);
    expect(target.top).toBe(900);
    await page.evaluate(async () =>
        (await import('./row-spans.ts')).grid.startEditing({
            row: { displayIndex: 50 },
            colId: 'c50',
        }),
    );
    const editor = page.locator('.grid-editor input');
    await expect(editor).toBeVisible();
    await expect(editor).toHaveValue('r0:c0');
    expect(await viewport.evaluate((node) => [node.scrollTop, node.scrollLeft])).toEqual([
        900, 4500,
    ]);
    await editor.press('Escape');
    await page.evaluate(async () =>
        (await import('./row-spans.ts')).grid.setFocusedCell({
            row: { displayIndex: 50 },
            colId: 'c50',
        }),
    );
    await expect
        .poll(() => viewport.evaluate((node) => [node.scrollTop, node.scrollLeft]))
        .toEqual([0, 0]);
    await page.getByRole('grid').press('ArrowDown');
    expect(
        await page.evaluate(async () => (await import('./row-spans.ts')).grid.getFocusPosition()),
    ).toMatchObject({ displayIndex: 100, colId: 'c0' });
    const reveal = await page.evaluate(async () => {
        const f = await import('./row-spans.ts');
        const rows = [{ rowId: 'r10' }, { rowId: 'r11' }, { rowId: 'r12' }];
        f.grid.setCellSpans([
            { spanId: 'small', rows, colIds: ['c1', 'c2'], anchor: { row: rows[0], colId: 'c1' } },
        ]);
        f.grid.ensureCellVisible({ row: { displayIndex: 12 }, colId: 'c2' });
        const viewport = document.querySelector<HTMLElement>('.grid-body-viewport')!;
        return {
            top: viewport.scrollTop,
            height: viewport.clientHeight,
            left: viewport.scrollLeft,
            width: viewport.clientWidth,
        };
    });
    expect(reveal.top).toBeLessThanOrEqual(260);
    expect(reveal.top + reveal.height).toBeGreaterThanOrEqual(338);
    expect(reveal.left).toBeLessThanOrEqual(80);
    expect(reveal.left + reveal.width).toBeGreaterThanOrEqual(240);
});

test('rectangular copy paste delete cut and editing publish one anchor write with history', async ({
    page,
}) => {
    await page.goto('/row-spans.html');
    await expect(page.locator('[aria-rowspan="100"]')).toHaveCount(1);
    const result = await page.evaluate(async () => {
        const f = await import('./row-spans.ts');
        const cell = (displayIndex: number, colId: string): CellAddress => ({
            row: { displayIndex },
            colId,
        });
        f.grid.setCellRange(cell(99, 'c99'), cell(99, 'c99'));
        f.reads.length = 0;
        const text = f.grid.getClipboardText({ raw: true })!;
        const copyReads = [...f.reads];
        const matrix = Array.from({ length: 100 }, () => new Array<string>(100).fill(''));
        matrix[0][0] = 'new';
        matrix[99][0] = 'conflict';
        let conflict = false;
        f.writes.length = 0;
        try {
            f.grid.pasteFromText(matrix.map((row) => row.join('\t')).join('\r\n'));
        } catch {
            conflict = true;
        }
        const rejectedWrites = f.writes.length;
        matrix[99][0] = '';
        const paste = f.grid.pasteFromText(matrix.map((row) => row.join('\t')).join('\r\n'));
        const pasteWrites = [...f.writes];
        const undo = f.grid.undo().status;
        const redo = f.grid.redo().status;
        f.writes.length = 0;
        const deletion = f.grid.deleteSelectedCells();
        const deleteWrites = [...f.writes];
        f.grid.undo();
        const copied: string[] = [];
        Object.defineProperty(navigator, 'clipboard', {
            configurable: true,
            value: {
                writeText: async (value: string) => {
                    copied.push(value);
                },
            },
        });
        f.writes.length = 0;
        const cut = await f.grid.cutToClipboard();
        return {
            text,
            copyReads,
            conflict,
            rejectedWrites,
            paste,
            pasteWrites,
            undo,
            redo,
            deletion,
            deleteWrites,
            cut,
            cutWrites: [...f.writes],
            copies: copied.length,
        };
    });
    const matrix = result.text.split('\r\n').map((row) => row.split('\t'));
    expect(matrix).toHaveLength(100);
    expect(matrix[0][0]).toBe('r0:c0');
    expect(matrix.flat().filter(Boolean)).toEqual(['r0:c0']);
    expect(result.copyReads).toEqual(['r0:c0']);
    expect(result.conflict).toBe(true);
    expect(result.rejectedWrites).toBe(0);
    expect(result.paste).toMatchObject({
        status: 'applied',
        changes: [{ colId: 'c0', rowId: 'r0' }],
    });
    expect(result.pasteWrites).toEqual(['r0:c0']);
    expect(result.undo).toBe('applied');
    expect(result.redo).toBe('applied');
    expect(result.deleteWrites).toEqual(['r0:c0']);
    expect(result.cutWrites).toEqual(['r0:c0']);
    expect(result.copies).toBe(1);
});

for (const source of ['direct', 'grouped', 'path', 'nested', 'direct&noid']) {
    test(`eligible real sibling rectangles ${source}`, async ({ page }) => {
        await page.goto(`/row-spans.html?source=${source}`);
        if (source.includes('noid')) {
            await page.evaluate(async () => {
                const f = await import('./row-spans.ts');
                const rows = Array.from(
                    { length: 100 },
                    (_, index) => f.grid.getRowAddress(index)!,
                );
                f.grid.setCellSpans([
                    { ...f.declaration, rows, anchor: { row: rows[0], colId: 'c0' } },
                ]);
            });
        }
        const anchor = page.locator('[aria-rowspan="100"]');
        await expect(anchor).toHaveCount(1);
        await expect(anchor).toContainText('r0:c0');
        await page.locator('.grid-body-viewport').evaluate((node) => {
            node.scrollTop = 900;
            node.scrollLeft = 4500;
        });
        await expect(anchor).toHaveCount(1);
        expect(
            await page.evaluate(
                async () => (await import('./row-spans.ts')).grid.getCellSpanState().active,
            ),
        ).toEqual(['rectangle']);
    });
}

test('partial mutation rejects before setters and full rectangular fill samples and writes once', async ({
    page,
}) => {
    await page.goto('/row-spans.html');
    const result = await page.evaluate(async () => {
        const f = await import('./row-spans.ts');
        const cell = (displayIndex: number, colId: string): CellAddress => ({
            row: { displayIndex },
            colId,
        });
        const span = (first: number): CellSpan => {
            const rows = [{ rowId: `r${first}` }, { rowId: `r${first + 1}` }];
            return {
                spanId: `s${first}`,
                rows,
                colIds: ['c0', 'c1'],
                anchor: { row: rows[0], colId: 'c0' },
            };
        };
        f.grid.setCellSpans([span(0), span(2)]);
        f.grid.setFocusedCell(cell(1, 'c1'));
        f.writes.length = 0;
        const rejected: boolean[] = [];
        for (const operation of [
            (): unknown => f.grid.pasteFromText('partial'),
            (): unknown => f.grid.deleteSelectedCells(),
            (): unknown =>
                f.grid.fillCells(
                    { start: cell(1, 'c0'), end: cell(1, 'c1') },
                    { start: cell(1, 'c0'), end: cell(3, 'c1') },
                ),
        ]) {
            try {
                operation();
                rejected.push(false);
            } catch {
                rejected.push(true);
            }
        }
        const rejectedWrites = [...f.writes];
        f.reads.length = 0;
        const fill = f.grid.fillCells(
            { start: cell(0, 'c0'), end: cell(1, 'c1') },
            { start: cell(0, 'c0'), end: cell(3, 'c1') },
        );
        return {
            rejected,
            rejectedWrites,
            fill,
            writes: [...f.writes],
            coveredReads: f.reads.filter((id) => ['r0:c1', 'r1:c0', 'r1:c1'].includes(id)),
        };
    });
    expect(result.rejected).toEqual([true, true, true]);
    expect(result.rejectedWrites).toEqual([]);
    expect(result.fill).toMatchObject({
        status: 'applied',
        changes: [{ rowId: 'r2', colId: 'c0' }],
    });
    expect(result.writes).toEqual(['r2:c0']);
    expect(result.coveredReads).toEqual([]);
});

test('custom covered editor commits anchor once and retires exactly once', async ({ page }) => {
    await page.goto('/row-spans.html?custom');
    const viewport = page.locator('.grid-body-viewport');
    await viewport.evaluate((node) => {
        node.scrollTop = 900;
        node.scrollLeft = 4500;
    });
    await page.evaluate(async () =>
        (await import('./row-spans.ts')).grid.startEditing({
            row: { displayIndex: 50 },
            colId: 'c50',
        }),
    );
    const editor = page.locator('.grid-editor input');
    await expect(editor).toBeFocused();
    await editor.fill('edited');
    await editor.press('Enter');
    await expect(editor).toHaveCount(0);
    const result = await page.evaluate(async () => {
        const f = await import('./row-spans.ts');
        const writes = [...f.writes];
        const undo = f.grid.undo().status;
        const redo = f.grid.redo().status;
        f.grid.destroy();
        return { writes, undo, redo, editors: f.editors };
    });
    expect(result.writes).toEqual(['r0:c0']);
    expect(result.undo).toBe('applied');
    expect(result.redo).toBe('applied');
    expect(result.editors).toEqual(['mount:r0:c0', 'destroy:r0:c0']);
});

test('retained span shells reject an oversized legacy pool before publication', async ({
    page,
}) => {
    await page.goto('/row-spans.html?capacity&plain');
    const result = await page.evaluate(async () => {
        const f = await import('./row-spans.ts');
        const before = f.grid.getState();
        const count = document.querySelectorAll('.grid-row').length;
        let message = '';
        try {
            f.grid.setCellSpans([f.declaration]);
        } catch (error) {
            message = String(error);
        }
        return {
            message,
            before,
            after: f.grid.getState(),
            spans: f.grid.getCellSpanState(),
            count,
            afterCount: document.querySelectorAll('.grid-row').length,
        };
    });
    expect(result.message).toMatch(/layout.*limit/i);
    expect(result.spans.active).toEqual([]);
    expect(result.after).toEqual(result.before);
    expect(result.afterCount).toBe(result.count);
});

test('anchor rows preserve row-selection and hover backgrounds on merged and ordinary cells', async ({
    page,
}) => {
    await page.goto('/row-spans.html?plain');
    await page.evaluate(async () => {
        const { grid } = await import('./row-spans.ts');
        const rows = [{ rowId: 'r0' }, { rowId: 'r1' }];
        grid.setCellSpans([
            { spanId: 'small', rows, colIds: ['c0', 'c1'], anchor: { row: rows[0], colId: 'c0' } },
        ]);
        const frame = document.querySelector<HTMLElement>('.grid-container')!;
        frame.style.setProperty('--next-grid-row-selected-bg', 'rgb(40, 80, 120)');
        frame.style.setProperty('--next-grid-row-selected-inactive-bg', 'rgb(40, 80, 120)');
        frame.style.setProperty('--next-grid-row-hover-bg', 'rgb(50, 90, 130)');
        grid.setRowSelected({ displayIndex: 0 }, true);
    });
    const row = page.locator('.grid-row[data-row-index="0"]');
    const merged = row.locator('.grid-cell[data-column-id="c0"]');
    const ordinary = row.locator('.grid-cell[data-column-id="c2"]');
    await expect(row).toHaveClass(/grid-row-selected/);
    for (const cell of [merged, ordinary])
        await expect(cell).toHaveCSS('background-color', 'rgb(40, 80, 120)');
    await page.evaluate(async () =>
        (await import('./row-spans.ts')).grid.setRowSelected({ displayIndex: 0 }, false),
    );
    await ordinary.hover();
    await expect(row).toHaveClass(/grid-row-hover/);
    for (const cell of [merged, ordinary])
        await expect(cell).toHaveCSS('background-color', 'rgb(50, 90, 130)');
});

test('a span hides row separators only inside its rectangle', async ({ page }) => {
    await page.goto('/row-spans.html?plain');
    await page.evaluate(async () => {
        const { grid } = await import('./row-spans.ts');
        const rows = [{ rowId: 'r0' }, { rowId: 'r1' }];
        grid.setCellSpans([
            { spanId: 'small', rows, colIds: ['c0', 'c1'], anchor: { row: rows[0], colId: 'c0' } },
        ]);
    });
    const separator = (selector: string): Promise<string> =>
        page.locator(selector).evaluate((element) => {
            const style = getComputedStyle(element);
            return `${style.borderBottomWidth} ${style.borderBottomStyle} ${style.borderBottomColor}`;
        });
    // Row 2 takes no part in the span: its separator is the reference.
    const ordinary = await separator('.grid-row[data-row-index="2"]');
    expect(ordinary).toMatch(/^1px solid /);
    // The anchor row keeps its separator under the cells outside the span.
    await expect(page.locator('.grid-row[data-row-index="0"]')).toHaveClass(/grid-span-anchor-row/);
    expect(await separator('.grid-row[data-row-index="0"]')).toBe(ordinary);
    // The merged cell covers the separators inside it and draws the one under its last row.
    expect(await separator('.grid-row[data-row-index="0"] .grid-cell[data-column-id="c0"]')).toBe(
        ordinary,
    );
});

test('activating a rectangle expands existing selection before native Delete and undo', async ({
    page,
}) => {
    await page.goto('/row-spans.html?plain');
    await page.evaluate(async () => {
        const { grid } = await import('./row-spans.ts');
        grid.setCellSpans([]);
        const cell = { row: { displayIndex: 1 }, colId: 'c1' };
        grid.setCellRange(cell, cell);
        const rows = [{ rowId: 'r0' }, { rowId: 'r1' }];
        grid.setCellSpans([
            { spanId: 'small', rows, colIds: ['c0', 'c1'], anchor: { row: rows[0], colId: 'c0' } },
        ]);
    });
    await expect(page.locator('[aria-rowspan="2"]')).toHaveCount(1);
    await page.getByRole('grid').press('Delete');
    const result = await page.evaluate(async () => {
        const f = await import('./row-spans.ts');
        return { writes: [...f.writes], undo: f.grid.undo().status };
    });
    expect(result.writes).toEqual(['r0:c0']);
    expect(result.undo).toBe('applied');
});
