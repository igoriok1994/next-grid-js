import { expect, test } from '@playwright/test';

for (const source of ['direct', 'infinite', 'viewport', 'serverSide'] as const) {
    test(`${source} uses loaded real addresses without fetching for span authoring`, async ({
        page,
    }) => {
        await page.goto(`/column-spans.html?source=${source}`);
        const anchor = page.locator('.grid-row[data-row-index="0"] [data-column-id="c0"]');
        await expect(anchor).toContainText('Wide sample');
        const result = await page.evaluate(async () => {
            const f = await import('./column-spans.ts');
            const count = f.requests;
            const row = f.grid.getRowAddress(0)!;
            f.grid.setCellSpans([{ ...f.declaration, rows: [row], anchor: { row, colId: 'c0' } }]);
            const far = f.grid.getRowAddress(100);
            return {
                row,
                far,
                requests: f.requests - count,
                active: f.grid.getCellSpanState().active,
            };
        });
        expect(result.row).toMatchObject({
            kind: 'source',
            sourceIndex: 0,
            dataEpoch: expect.any(String),
        });
        expect(result.requests).toBe(0);
        expect(result.active).toEqual(['wide']);
        if (source !== 'direct') expect(result.far).toBeNull();
        await expect(anchor).toHaveAttribute('aria-colspan', '8');
    });
}

test('retains original pooled anchor and ARIA ownership when only covered columns intersect', async ({
    page,
}) => {
    await page.goto('/column-spans.html');
    const viewport = page.locator('.grid-body-viewport');
    const row = viewport.locator('.grid-row[data-row-index="0"]');
    const anchor = row.getByRole('gridcell').and(row.locator('[data-column-id="c0"]'));
    await expect(anchor).toHaveAttribute('aria-colspan', '8');
    await expect(anchor).toHaveAttribute('aria-colindex', '1');
    const cellId = await anchor.getAttribute('id');
    expect(cellId).toBeTruthy();
    const before = (await anchor.boundingBox())!;
    expect(before.width).toBeCloseTo(720, 1);
    await viewport.evaluate((node) => {
        node.scrollLeft = 500;
    });
    await expect(page.getByRole('columnheader', { name: 'Column 0', exact: true })).toHaveCount(0);
    await expect(anchor).toHaveAttribute('id', cellId!);
    await expect(anchor).toHaveAttribute('aria-colspan', '8');
    const after = (await anchor.boundingBox())!;
    expect(after.x).toBeCloseTo(before.x - 500, 1);
    expect(after.width).toBeCloseTo(720, 1);
    const owns = (await row.getAttribute('aria-owns'))!.split(' ');
    expect(owns.filter((id) => id === cellId)).toHaveLength(1);
    const reads = await page.evaluate(async () => (await import('./column-spans.ts')).reads);
    expect(reads.filter((id) => /^merged:[1-7]$/.test(id))).toEqual([]);
    const mounted = await page.evaluate(async () => (await import('./column-spans.ts')).mounted);
    expect(mounted.filter((id) => /^merged:c[0-7]$/.test(id))).toEqual(['merged:c0']);
    await page.evaluate(async () => (await import('./column-spans.ts')).grid.setCellSpans([]));
    await expect(anchor).toHaveCount(0);
    await expect(row.locator('[data-column-id="c6"]')).toHaveCount(1);
    await expect(row.locator('[aria-colspan]')).toHaveCount(0);
    const disposed = await page.evaluate(async () => (await import('./column-spans.ts')).disposed);
    expect(disposed.filter((id) => id === 'merged:c0')).toHaveLength(1);
});

test('clips an RTL error anchor and clears binding metadata on release', async ({ page }) => {
    await page.goto('/column-spans.html?rtl&error');
    const viewport = page.locator('.grid-body-viewport');
    const row = viewport.locator('.grid-row[data-row-index="0"]');
    const anchor = row.locator('[data-column-id="c0"]');
    await expect(anchor).toHaveAttribute('aria-invalid', 'true');
    const original = (await anchor.boundingBox())!;
    await viewport.evaluate((node) => {
        node.scrollLeft -= 500;
    });
    await expect(page.getByRole('columnheader', { name: 'Column 0', exact: true })).toHaveCount(0);
    await expect(anchor).toHaveAttribute('aria-colspan', '8');
    await expect(anchor).toHaveAttribute('aria-invalid', 'true');
    expect((await anchor.boundingBox())!.x).toBeCloseTo(original.x + 500, 1);
    await page.evaluate(async () => (await import('./column-spans.ts')).grid.setCellSpans([]));
    await expect(anchor).toHaveCount(0);
    await expect(row.locator('[data-column-id="c6"]')).toHaveCount(1);
    await expect(row.locator('[aria-invalid], [aria-colspan]')).toHaveCount(0);
});

test('autosize samples ordinary cells and skips the anchor and covered source values', async ({
    page,
}) => {
    await page.goto('/column-spans.html');
    await expect(page.locator('.grid-row[data-row-index="0"] [aria-colspan]')).toHaveCount(1);
    const measured = await page.evaluate(async () => {
        const { grid, reads } = await import('./column-spans.ts');
        reads.length = 0;
        grid.autoSizeColumns(['c0', 'c1']);
        return [...reads];
    });
    expect(measured).toEqual(['ordinary:0', 'ordinary:1']);
});

test('covered input focuses the anchor and Arrow keys leave the merged boundary', async ({
    page,
}) => {
    await page.goto('/column-spans.html');
    const viewport = page.locator('.grid-body-viewport');
    const row = viewport.locator('.grid-row[data-row-index="0"]');
    const anchor = row.locator('[data-column-id="c0"]');
    await expect(anchor).toHaveAttribute('aria-colspan', '8');
    await viewport.evaluate((node) => {
        node.scrollLeft = 330;
    });
    await expect(page.getByRole('columnheader', { name: 'Column 0', exact: true })).toHaveCount(0);
    const range = await page.evaluate(async () => {
        const { grid } = await import('./column-spans.ts');
        const covered = { row: { displayIndex: 0 }, colId: 'c6' };
        grid.setCellRange(covered, covered);
        grid.setFocusedCell(covered);
        return grid.getSelectionState().ranges.at(-1);
    });
    expect(range && 'colIds' in range ? range.colIds : undefined).toHaveLength(8);
    await expect(anchor).toHaveAttribute('aria-selected', 'true');
    const root = page.getByRole('grid');
    const id = await anchor.getAttribute('id');
    await expect(root).toHaveAttribute('aria-activedescendant', id!);
    // D-WP10-2: explicit focus aligns an oversized rectangle to its logical start.
    expect(await viewport.evaluate((node) => node.scrollLeft)).toBe(0);
    await root.press('ArrowRight');
    const next = row.locator('[data-column-id="c8"]');
    await expect(next).toHaveClass(/grid-focus-active/);
    await root.press('ArrowLeft');
    await expect(root).toHaveAttribute('aria-activedescendant', id!);
});

for (const direction of ['ltr', 'rtl'] as const) {
    test(`pinned span pointer and keyboard input follow fractional row geometry (${direction})`, async ({
        page,
    }) => {
        await page.goto(`/column-spans.html?fractional${direction === 'rtl' ? '&rtl' : ''}`);
        await page.evaluate(async () => {
            const { grid, declaration } = await import('./column-spans.ts');
            grid.setColumnPinned('c0', 'start');
            grid.setColumnPinned('c1', 'start');
            grid.setCellSpans([{ ...declaration, colIds: ['c0', 'c1'] }]);
        });
        const root = page.getByRole('grid');
        const firstRow = root.locator('.grid-row[data-row-index="0"]');
        const anchor = firstRow.locator('[data-column-id="c0"]');
        await expect(anchor).toHaveAttribute('aria-colspan', '2');
        await expect(firstRow.locator('[data-column-id="c1"]')).toHaveCount(0);
        const secondRow = root.locator('.grid-row[data-row-index="1"]');
        const secondAnchorColumn = secondRow.locator('[data-column-id="c0"]');
        const [firstBox, secondBox] = await Promise.all([
            anchor.boundingBox(),
            secondAnchorColumn.boundingBox(),
        ]);
        if (!firstBox || !secondBox) throw new Error('Missing pinned drag endpoints');
        const rowBorder = await anchor.evaluate((cell) =>
            parseFloat(getComputedStyle(cell.closest('.grid-row')!).borderBottomWidth),
        );
        expect(firstBox.height + rowBorder).toBeCloseTo(27.5, 1);
        expect(secondBox.y - firstBox.y).toBeCloseTo(27.5, 1);
        const coveredX = firstBox.x + firstBox.width * (direction === 'rtl' ? 0.25 : 0.75);
        const firstY = firstBox.y + firstBox.height / 2;
        await page.mouse.click(coveredX, firstY);
        const anchorId = await anchor.getAttribute('id');
        await expect(root).toHaveAttribute('aria-activedescendant', anchorId!);
        await root.press(direction === 'rtl' ? 'ArrowLeft' : 'ArrowRight');
        await expect(firstRow.locator('[data-column-id="c2"]')).toHaveClass(/grid-focus-active/);
        await page.mouse.move(coveredX, firstY);
        await page.mouse.down();
        await page.mouse.move(
            secondBox.x + secondBox.width / 2,
            secondBox.y + secondBox.height / 2,
            {
                steps: 6,
            },
        );
        await page.mouse.up();
        await expect(anchor).toHaveAttribute('aria-selected', 'true');
        await expect(secondAnchorColumn).toHaveAttribute('aria-selected', 'true');
        await expect(secondRow.locator('[data-column-id="c1"]')).toHaveAttribute(
            'aria-selected',
            'false',
        );
        await page.evaluate(async () => {
            const { grid } = await import('./column-spans.ts');
            grid.startEditing({ row: { displayIndex: 0 }, colId: 'c1' });
        });
        await expect(anchor.locator('.grid-editor input')).toBeFocused();
        await page.keyboard.press('Tab');
        await expect(firstRow.locator('[data-column-id="c2"]')).toHaveClass(/grid-focus-active/);
    });
}

test('covered visibility and vertical navigation reach a span at the final scaled row', async ({
    page,
}) => {
    await page.goto('/column-spans.html?source=direct&scaled');
    await page.evaluate(async () => {
        const { grid } = await import('./column-spans.ts');
        const row = grid.getRowAddress(999_999);
        if (!row) throw new Error('Missing final direct row');
        grid.setCellSpans([
            { spanId: 'last', anchor: { row, colId: 'c0' }, rows: [row], colIds: ['c0', 'c1'] },
        ]);
        grid.ensureCellVisible({ row: { displayIndex: 999_999 }, colId: 'c1' });
    });
    const viewport = page.locator('.grid-body-viewport');
    const anchor = viewport.locator('.grid-row[data-row-index="999999"] [aria-colspan]');
    await expect(anchor).toHaveAttribute('data-column-id', 'c0');
    const [cellBox, viewportBox] = await Promise.all([
        anchor.boundingBox(),
        viewport.boundingBox(),
    ]);
    if (!cellBox || !viewportBox) throw new Error('Missing scaled span geometry');
    expect(cellBox.y).toBeGreaterThanOrEqual(viewportBox.y);
    expect(cellBox.y + cellBox.height).toBeLessThanOrEqual(viewportBox.y + viewportBox.height);
    await page.evaluate(async () => {
        const { grid } = await import('./column-spans.ts');
        grid.setFocusedCell({ row: { displayIndex: 999_998 }, colId: 'c1' });
    });
    const root = page.getByRole('grid');
    await root.press('ArrowDown');
    await expect(root).toHaveAttribute('aria-activedescendant', (await anchor.getAttribute('id'))!);
});

test('multi-row selection exposes only the merged union edge and leaves adjacent cells unselected', async ({
    page,
}) => {
    await page.goto('/column-spans.html');
    const anchor = page.locator('.grid-row[data-row-index="0"] [aria-colspan]');
    await expect(anchor).toHaveCount(1);
    await page.evaluate(async () => {
        const { grid } = await import('./column-spans.ts');
        grid.setCellRange(
            { row: { displayIndex: 0 }, colId: 'c2' },
            { row: { displayIndex: 1 }, colId: 'c2' },
        );
    });
    await expect(anchor).toHaveAttribute('aria-selected', 'true');
    const next = page.locator('.grid-row[data-row-index="1"]');
    await expect(next.locator('[data-column-id="c2"]')).toHaveAttribute('aria-selected', 'true');
    await expect(next.locator('[data-column-id="c1"]')).toHaveAttribute('aria-selected', 'false');
    await expect
        .poll(() => anchor.evaluate((node) => getComputedStyle(node, '::after').backgroundImage))
        .toContain('linear-gradient');
    expect(
        await anchor.evaluate((node) =>
            (node as HTMLElement).style.getPropertyValue('--next-grid-range-bottom-segments'),
        ),
    ).toContain('transparent 180px 270px');
    const cleared = await page.evaluate(async () => {
        const { grid, writes } = await import('./column-spans.ts');
        writes.length = 0;
        const deletion = grid.deleteSelectedCells();
        const deleteWrites = [...writes];
        const undo = grid.undo().status;
        const output: string[] = [];
        Object.defineProperty(navigator, 'clipboard', {
            value: {
                writeText: async (text: string): Promise<void> => {
                    output.push(text);
                },
            },
        });
        writes.length = 0;
        const cut = await grid.cutToClipboard();
        return { deletion, deleteWrites, undo, cut, cutWrites: [...writes], copies: output.length };
    });
    expect(cleared.deletion).toMatchObject({
        status: 'applied',
        changes: [{ colId: 'c0' }, { colId: 'c2' }],
    });
    expect(cleared.cut).toMatchObject({
        status: 'applied',
        changes: [{ colId: 'c0' }, { colId: 'c2' }],
    });
    expect(cleared.deleteWrites).toEqual(['c0', 'c2']);
    expect(cleared.cutWrites).toEqual(['c0', 'c2']);
    expect(cleared.undo).toBe('applied');
    expect(cleared.copies).toBe(1);
});

test('copies blank covered fields and publishes a full-span paste as one undoable anchor write', async ({
    page,
}) => {
    await page.goto('/column-spans.html');
    await expect(page.locator('.grid-row[data-row-index="0"] [aria-colspan]')).toHaveCount(1);
    const result = await page.evaluate(async () => {
        const { grid, reads, writes } = await import('./column-spans.ts');
        const cell = (colId: string): { row: { displayIndex: number }; colId: string } => ({
            row: { displayIndex: 0 },
            colId,
        });
        grid.setFocusedCell(cell('c3'));
        reads.length = 0;
        const copied = grid.getClipboardText({ raw: true })?.split('\t');
        const copyReads = [...reads];
        grid.setCellRange(cell('c0'), cell('c7'));
        let conflict = false;
        try {
            grid.pasteFromText('new\tconflicting\t\t\t\t\t\t');
        } catch {
            conflict = true;
        }
        const rejectedWrites = [...writes];
        const pasted = grid.pasteFromText('new\t\t\t\t\t\t\t');
        const acceptedWrites = [...writes];
        const undo = grid.undo().status;
        const secondUndo = grid.undo().status;
        const explicit = grid.applyCellChanges([{ cell: cell('c3'), newValue: 'direct' }], {
            origin: 'paste',
        });
        return {
            copied,
            copyReads,
            conflict,
            rejectedWrites,
            pasted,
            acceptedWrites,
            undo,
            secondUndo,
            explicit,
        };
    });
    expect(result.copied).toEqual([
        expect.stringContaining('Wide sample'),
        '',
        '',
        '',
        '',
        '',
        '',
        '',
    ]);
    expect(result.copyReads).toEqual(['merged:0']);
    expect(result.conflict).toBe(true);
    expect(result.rejectedWrites).toEqual([]);
    expect(result.pasted).toMatchObject({ status: 'applied', changes: [{ colId: 'c0' }] });
    expect(result.acceptedWrites).toEqual(['c0']);
    expect(result.undo).toBe('applied');
    expect(result.secondUndo).toBe('empty');
    expect(result.explicit).toMatchObject({ status: 'applied', changes: [{ colId: 'c3' }] });
});

test('keeps one clipped anchor editor through resize and rejects an invalid span without closing it', async ({
    page,
}) => {
    await page.goto('/column-spans.html');
    const viewport = page.locator('.grid-body-viewport');
    await expect(viewport.locator('[aria-colspan]')).toHaveCount(1);
    await viewport.evaluate((node) => {
        node.scrollLeft = 330;
    });
    await expect(page.getByRole('columnheader', { name: 'Column 0', exact: true })).toHaveCount(0);
    const token = await page.evaluate(async () => {
        const { grid } = await import('./column-spans.ts');
        grid.startEditing({ row: { displayIndex: 0 }, colId: 'c6' });
        return grid.getEditSession()?.token;
    });
    const editor = viewport.locator('[data-column-id="c0"] .grid-editor');
    await expect(editor).toHaveAttribute('data-edit-token', String(token));
    const centerClipWidth = await page
        .locator('.grid-header-viewport')
        .evaluate((node) => node.clientWidth);
    const editorWidth = (await editor.boundingBox())!.width;
    expect(editorWidth).toBeLessThanOrEqual(centerClipWidth);
    expect(centerClipWidth - editorWidth).toBeLessThanOrEqual(2);
    await page.evaluate(async () => {
        const { grid, declaration } = await import('./column-spans.ts');
        try {
            grid.setCellSpans([{ ...declaration, colIds: ['c0', 'c2'] }]);
        } catch {
            /* expected rejection */
        }
        grid.setColumnWidth('c2', 120);
    });
    await expect(editor).toHaveAttribute('data-edit-token', String(token));
    expect(await page.evaluate(async () => (await import('./column-spans.ts')).editors)).toEqual([
        'mount:c0',
    ]);
});

test('full-span fill writes the target anchor and delayed paste and cut cannot clear a changed view', async ({
    page,
}) => {
    await page.goto('/column-spans.html');
    await expect(page.locator('.grid-row[data-row-index="0"] [aria-colspan]')).toHaveCount(1);
    const result = await page.evaluate(async () => {
        const { grid, declaration, writes, reads } = await import('./column-spans.ts');
        const otherRow = { rowId: 'ordinary' };
        const spans = [
            declaration,
            {
                ...declaration,
                spanId: 'second',
                rows: [otherRow],
                anchor: { row: otherRow, colId: 'c0' },
            },
        ];
        grid.setCellSpans(spans);
        const cell = (
            displayIndex: number,
            colId: string,
        ): { row: { displayIndex: number }; colId: string } => ({ row: { displayIndex }, colId });
        reads.length = 0;
        const fill = grid.fillCells(
            { start: cell(0, 'c0'), end: cell(0, 'c7') },
            { start: cell(0, 'c0'), end: cell(1, 'c7') },
        );
        const fillReads = reads.filter((id) => /^merged:[1-7]$/.test(id));
        const fillWrites = [...writes];
        writes.length = 0;
        grid.setCellRange(cell(0, 'c0'), cell(0, 'c7'));
        let finishRead!: (text: string) => void;
        let finishWrite!: () => void;
        Object.defineProperty(navigator, 'clipboard', {
            value: {
                readText: (): Promise<string> =>
                    new Promise((resolve) => {
                        finishRead = resolve;
                    }),
                writeText: (): Promise<void> =>
                    new Promise((resolve) => {
                        finishWrite = resolve;
                    }),
            },
        });
        const pendingPaste = grid.pasteFromClipboard();
        grid.setCellSpans([]);
        finishRead('stale');
        const paste = await pendingPaste;
        grid.setCellSpans(spans);
        const pendingCut = grid.cutToClipboard();
        grid.setCellSpans([]);
        finishWrite();
        const cut = await pendingCut;
        return { fill: fill?.status, fillReads, fillWrites, paste, cut, lateWrites: [...writes] };
    });
    expect(result).toEqual({
        fill: 'applied',
        fillReads: [],
        fillWrites: ['c0'],
        paste: { status: 'stale' },
        cut: { status: 'stale' },
        lateWrites: [],
    });
});

test('cut and delete write only the merged anchor and reject partial clears before transport', async ({
    page,
}) => {
    await page.goto('/column-spans.html');
    await expect(page.locator('.grid-row[data-row-index="0"] [aria-colspan]')).toHaveCount(1);
    const outcome = await page.evaluate(async () => {
        const { grid, reads, writes } = await import('./column-spans.ts');
        const output: string[] = [];
        Object.defineProperty(navigator, 'clipboard', {
            value: {
                writeText: async (text: string): Promise<void> => {
                    output.push(text);
                },
            },
        });
        const cell = (colId: string): { row: { displayIndex: number }; colId: string } => ({
            row: { displayIndex: 0 },
            colId,
        });
        grid.setFocusedCell(cell('c3'));
        reads.length = 0;
        const partial: string[] = [];
        try {
            await grid.cutToClipboard();
        } catch (error) {
            partial.push(String(error));
        }
        try {
            grid.deleteSelectedCells();
        } catch (error) {
            partial.push(String(error));
        }
        const rejected = { output: output.length, reads: [...reads], writes: [...writes] };
        grid.setCellRange(cell('c0'), cell('c7'));
        const cut = await grid.cutToClipboard();
        const cutWrites = [...writes];
        const undoCut = grid.undo().status;
        const extraCutUndo = grid.undo().status;
        writes.length = 0;
        const cleared = grid.deleteSelectedCells();
        const clearWrites = [...writes];
        const undoDelete = grid.undo().status;
        const extraDeleteUndo = grid.undo().status;
        const direct = grid.applyCellChanges([{ cell: cell('c3'), newValue: 'direct' }]);
        return {
            partial,
            rejected,
            cut,
            cutWrites,
            copied: output.map((text) => text.split('\t')),
            undoCut,
            extraCutUndo,
            cleared,
            clearWrites,
            undoDelete,
            extraDeleteUndo,
            direct,
        };
    });
    expect(outcome.partial).toEqual([
        expect.stringContaining('Partial write'),
        expect.stringContaining('Partial write'),
    ]);
    expect(outcome.rejected).toEqual({ output: 0, reads: [], writes: [] });
    expect(outcome.copied).toEqual([
        [expect.stringContaining('Wide sample'), '', '', '', '', '', '', ''],
    ]);
    expect(outcome.cut).toMatchObject({ status: 'applied', changes: [{ colId: 'c0' }] });
    expect(outcome.cleared).toMatchObject({ status: 'applied', changes: [{ colId: 'c0' }] });
    expect(outcome.cutWrites).toEqual(['c0']);
    expect(outcome.clearWrites).toEqual(['c0']);
    expect([
        outcome.undoCut,
        outcome.extraCutUndo,
        outcome.undoDelete,
        outcome.extraDeleteUndo,
    ]).toEqual(['applied', 'empty', 'applied', 'empty']);
    expect(outcome.direct).toMatchObject({
        status: 'applied',
        changes: [{ colId: 'c3', oldValue: expect.stringContaining('Wide sample') }],
    });
});

test('repeated span create and destroy retires the anchors and pending native work', async ({
    page,
}) => {
    await page.goto('/column-spans.html');
    await expect(page.locator('.grid-row[data-row-index="0"] [aria-colspan]')).toHaveCount(1);
    const result = await page.evaluate(async () => {
        const { createGrid, grid, mounted, disposed, writes } = await import('./column-spans.ts');
        grid.destroy();
        mounted.length = 0;
        disposed.length = 0;
        for (let run = 0; run < 10; run++) {
            const next = createGrid();
            next.destroy();
        }
        const mountCount = mounted.filter((id) => id === 'merged:c0').length;
        const disposeCount = disposed.filter((id) => id === 'merged:c0').length;
        const live = createGrid();
        live.setFocusedCell({ row: { displayIndex: 0 }, colId: 'c0' });
        let complete!: (text: string) => void;
        Object.defineProperty(navigator, 'clipboard', {
            value: {
                readText: (): Promise<string> =>
                    new Promise((resolve) => {
                        complete = resolve;
                    }),
            },
        });
        const pending = live.pasteFromClipboard();
        live.startEditing({ row: { displayIndex: 0 }, colId: 'c2' });
        live.destroy();
        complete('retired');
        return {
            mountCount,
            disposeCount,
            stale: await pending,
            writes,
            remaining: document.querySelectorAll('.grid-container').length,
        };
    });
    expect(result).toEqual({
        mountCount: 10,
        disposeCount: 10,
        stale: { status: 'stale' },
        writes: [],
        remaining: 0,
    });
});
