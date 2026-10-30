import { expect, test } from '@playwright/test';

test.beforeEach(async ({ page }) => {
    await page.goto('/interaction-grid.html');
    await page.waitForFunction(() => window.nextGridInteractionFixture?.stats.frames.length > 1);
});

test('row selection scratch releases borrowed columns after a failed cell paint and destroy', async ({
    page,
}) => {
    const result = await page.evaluate(async () => {
        const fixture = window.nextGridInteractionFixture;
        fixture.create({ rows: 10, pinned: true, cellSelection: { mode: 'range' } });
        await new Promise<void>((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        );
        fixture.grid.setCellRange(
            { row: { displayIndex: 1 }, colId: 'c0' },
            { row: { displayIndex: 2 }, colId: 'c1' },
        );
        await new Promise<void>((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        );
        const renderer = Reflect.get(fixture.grid, 'rowRenderer') as object;
        const slots = Reflect.get(renderer, 'activeRows') as Map<
            number,
            import('../../src/rendering/RowPool').RowSlot
        >;
        const slot = slots.get(1)!;
        slot.activeCells.values().next().value!.selectionActive = false;
        const pipeline = Reflect.get(fixture.grid, 'commandPipeline') as {
            getSelectionModel(): unknown;
            getIdentityModel(): unknown;
            getRowModel(): { getSourceRow(index: number): object; getDataVersion(): number };
        };
        const rowModel = pipeline.getRowModel();
        const paint = Reflect.get(renderer, 'paintRowSelection');
        if (typeof paint !== 'function') throw new Error('Missing actual selection painter');
        const args = [
            slot,
            rowModel.getSourceRow(slot.sourceIndex),
            rowModel.getDataVersion(),
            {
                model: pipeline.getSelectionModel(),
                identity: pipeline.getIdentityModel(),
                rowEnabled: false,
                cellEnabled: true,
            },
            [],
        ];
        const original = DOMTokenList.prototype.toggle;
        let failures = 0;
        let caught = '';
        DOMTokenList.prototype.toggle = function (token: string, force?: boolean): boolean {
            if (token === 'grid-cell-selected' && failures === 0) {
                failures++;
                throw new Error('selection paint failure');
            }
            return force === undefined
                ? original.call(this, token)
                : original.call(this, token, force);
        };
        try {
            try {
                Reflect.apply(paint, renderer, args);
            } catch (error) {
                caught = error instanceof Error ? error.message : String(error);
            }
            const scratch = Reflect.get(renderer, 'selectionColumns') as ReadonlySet<string>[];
            if (!Array.isArray(scratch)) throw new Error('Missing enabled selection scratch');
            const retained = scratch.length;
            DOMTokenList.prototype.toggle = original;
            Reflect.apply(paint, renderer, args);
            const count = document.querySelectorAll('#grid .grid-cell-selected').length;
            fixture.grid.destroy();
            return {
                failures,
                caught,
                count,
                retained,
                released: Reflect.get(renderer, 'selectionColumns') === null,
                afterDestroy: scratch.length,
            };
        } finally {
            DOMTokenList.prototype.toggle = original;
        }
    });
    expect(result).toEqual({
        failures: 1,
        caught: 'selection paint failure',
        count: 4,
        retained: 0,
        released: true,
        afterDestroy: 0,
    });
});

for (const direction of ['ltr', 'rtl'] as const) {
    test(`cell gestures combine rows and focus, extend active range and honor shortcuts (${direction})`, async ({
        page,
    }) => {
        await page.evaluate(
            (direction) =>
                window.nextGridInteractionFixture.create({
                    direction,
                    pinned: true,
                    groups: true,
                    rows: 20,
                    rowSelection: { mode: 'multiple' },
                    cellSelection: { mode: 'range' },
                }),
            direction,
        );
        await page
            .locator('#grid .grid-row[data-row-index="1"] .grid-cell[data-column-id="c0"]')
            .click();
        expect(await page.evaluate(() => window.nextGridInteractionFixture.stats.events)).toEqual([
            'selectionChanged',
            'focusChanged',
            'stateChanged',
        ]);
        expect(
            await page.evaluate(
                () => window.nextGridInteractionFixture.grid.getSelectionState().ranges,
            ),
        ).toHaveLength(1);
        await page.keyboard.press(direction === 'ltr' ? 'Shift+ArrowRight' : 'Shift+ArrowLeft');
        await page.keyboard.press('Shift+ArrowDown');
        let selection = await page.evaluate(() =>
            window.nextGridInteractionFixture.grid.getSelectionState(),
        );
        expect(selection.rowIds).toEqual(['1']);
        expect(selection.ranges).toHaveLength(1);
        expect(selection.ranges[0].colIds).toEqual(['c0', 'c1']);
        expect(selection.ranges[0].rows).toEqual({ kind: 'ids', rowIds: ['1', '2'] });
        await page
            .locator('#grid .grid-row[data-row-index="4"] .grid-cell[data-column-id="c19"]')
            .click({ modifiers: ['Control'] });
        selection = await page.evaluate(() =>
            window.nextGridInteractionFixture.grid.getSelectionState(),
        );
        expect(selection.ranges).toHaveLength(2);
        expect(selection.rowIds).toEqual(['1', '4']);
        await page.keyboard.press('Escape');
        expect(
            await page.evaluate(
                () => window.nextGridInteractionFixture.grid.getSelectionState().ranges,
            ),
        ).toHaveLength(0);
        expect(
            await page.evaluate(
                () => window.nextGridInteractionFixture.grid.getSelectionState().rowIds,
            ),
        ).toEqual(['1', '4']);
        await page.keyboard.press('Control+Space');
        selection = await page.evaluate(() =>
            window.nextGridInteractionFixture.grid.getSelectionState(),
        );
        expect(selection.ranges[0].colIds).toEqual(['c19']);
        expect(
            selection.ranges[0].rows.kind === 'ids' && selection.ranges[0].rows.rowIds.length,
        ).toBe(20);
        await page.keyboard.press('Control+a');
        selection = await page.evaluate(() =>
            window.nextGridInteractionFixture.grid.getSelectionState(),
        );
        expect(selection.ranges[0].colIds).toHaveLength(20);
        expect(selection.rowIds).toEqual(['1', '4']);
        await page.keyboard.press('Escape');
        await page.keyboard.press('Escape');
        expect(
            await page.evaluate(
                () => window.nextGridInteractionFixture.grid.getSelectionState().rowIds,
            ),
        ).toEqual([]);
        await page.keyboard.press('Shift+Space');
        expect(
            await page.evaluate(
                () => window.nextGridInteractionFixture.grid.getSelectionState().rowIds,
            ),
        ).toEqual(['4']);
    });
}

for (const direction of ['ltr', 'rtl'] as const) {
    for (const pinned of ['start', 'end'] as const) {
        test(`Shift range from utility control preserves its body row (${direction}/${pinned})`, async ({
            page,
        }) => {
            await page.evaluate(
                ({ direction, pinned }) =>
                    window.nextGridInteractionFixture.create({
                        direction,
                        pinned: true,
                        rowSelection: {
                            mode: 'multiple',
                            showCheckbox: true,
                            checkboxPlacement: 'selectionColumn',
                            checkboxPinned: pinned,
                        },
                        cellSelection: { mode: 'range' },
                    }),
                { direction, pinned },
            );
            const control = page.locator('.grid-row[data-row-index="7"] .grid-row-checkbox');
            await expect(control).toBeVisible();
            const utility = (await control.locator('..').getAttribute('data-column-id'))!;
            await page.evaluate(
                (colId) =>
                    window.nextGridInteractionFixture.grid.setFocusedCell({
                        row: { displayIndex: 7 },
                        colId,
                    }),
                utility,
            );
            await page.keyboard.press('F2');
            await expect(control).toBeFocused();
            await page.keyboard.press('Escape');
            await expect(page.getByRole('grid')).toBeFocused();
            const inwardRight = (direction === 'ltr') === (pinned === 'start');
            await page.keyboard.press(inwardRight ? 'Shift+ArrowRight' : 'Shift+ArrowLeft');
            const result = await page.evaluate(() => ({
                focus: window.nextGridInteractionFixture.grid.getFocusPosition(),
                selection: window.nextGridInteractionFixture.grid.getSelectionState(),
            }));
            const colId = pinned === 'start' ? 'c0' : 'c19';
            expect(result.focus).toMatchObject({ kind: 'cell', displayIndex: 7, colId });
            expect(result.selection.ranges).toHaveLength(1);
            expect(result.selection.ranges[0].rows).toEqual({ kind: 'ids', rowIds: ['7'] });
            expect(result.selection.ranges[0].colIds).toEqual([colId]);
            expect(result.selection.rowIds).toEqual([]);
            expect(result.selection.ranges[0].colIds).not.toContain(utility);
            await page.evaluate(
                (colId) =>
                    window.nextGridInteractionFixture.grid.setFocusedCell({
                        row: { displayIndex: 7 },
                        colId,
                    }),
                utility,
            );
            await page.keyboard.press('Shift+ArrowDown');
            expect(
                await page.evaluate(() =>
                    window.nextGridInteractionFixture.grid.getFocusPosition(),
                ),
            ).toMatchObject({ kind: 'cell', displayIndex: 8, colId: utility });
            expect(
                await page.evaluate(() =>
                    window.nextGridInteractionFixture.grid.getSelectionState(),
                ),
            ).toEqual(result.selection);
        });
    }
}

test('cell-only click and row opt-out work; single cell modifiers never create multiple ranges', async ({
    page,
}) => {
    for (const rowSelection of [
        false as const,
        { mode: 'multiple' as const, selectOnRowClick: false },
    ]) {
        await page.evaluate(
            (rowSelection) =>
                window.nextGridInteractionFixture.create({
                    rowSelection,
                    cellSelection: { mode: 'single' },
                }),
            rowSelection,
        );
        await page
            .locator('#grid .grid-row[data-row-index="1"] .grid-cell[data-column-id="c0"]')
            .click();
        await page
            .locator('#grid .grid-row[data-row-index="3"] .grid-cell[data-column-id="c1"]')
            .click({ modifiers: ['Control'] });
        const selection = await page.evaluate(() =>
            window.nextGridInteractionFixture.grid.getSelectionState(),
        );
        expect(selection.rowIds).toEqual([]);
        expect(selection.ranges).toHaveLength(1);
        expect(selection.ranges[0].rows).toEqual({ kind: 'ids', rowIds: ['3'] });
        await page.keyboard.press('Control+a');
        expect(
            await page.evaluate(() => window.nextGridInteractionFixture.grid.getSelectionState()),
        ).toEqual(selection);
        await page.keyboard.press('Escape');
        expect(
            await page.evaluate(
                () => window.nextGridInteractionFixture.grid.getSelectionState().ranges,
            ),
        ).toHaveLength(0);
    }
});

test('direct million coordinate shortcuts do not scan rows and Shift Up stays in body', async ({
    page,
}) => {
    await page.evaluate(() =>
        window.nextGridInteractionFixture.create({
            lazy: true,
            rows: 1_000_000,
            columns: 1000,
            pinned: true,
            cellSelection: { mode: 'range' },
        }),
    );
    await page.evaluate(() =>
        window.nextGridInteractionFixture.grid.setFocusedCell({
            row: { displayIndex: 0 },
            colId: 'c0',
        }),
    );
    await page.keyboard.press('Shift+ArrowUp');
    expect(
        await page.evaluate(() => window.nextGridInteractionFixture.grid.getFocusPosition()?.kind),
    ).toBe('cell');
    const before = await page.evaluate(() => window.nextGridInteractionFixture.stats.reads);
    await page.keyboard.press('Control+a');
    const selection = await page.evaluate(() =>
        window.nextGridInteractionFixture.grid.getSelectionState(),
    );
    expect(selection.ranges[0].rows).toMatchObject({
        kind: 'sourceIntervals',
        intervals: [{ first: 0, last: 999999 }],
    });
    expect(JSON.stringify(selection).length).toBeLessThan(12_000);
    expect(await page.evaluate(() => window.nextGridInteractionFixture.stats.reads)).toBeLessThan(
        before + 100,
    );
});

for (const direction of ['ltr', 'rtl'] as const) {
    test(`API rectangle paints one cohort across pins and virtual center without content writes (${direction})`, async ({
        page,
    }) => {
        await page.evaluate(
            (direction) =>
                window.nextGridInteractionFixture.create({
                    direction,
                    pinned: true,
                    groups: true,
                    cellSelection: { mode: 'range' },
                    rowSelection: {
                        mode: 'multiple',
                        showCheckbox: true,
                        checkboxPlacement: 'selectionColumn',
                    },
                }),
            direction,
        );
        await expect(page.locator('#grid .grid-row[data-row-index="2"]').first()).toBeVisible();
        const before = await page.evaluate(() => ({
            values: window.nextGridInteractionFixture.stats.values,
            ids: window.nextGridInteractionFixture.stats.ids,
        }));
        await page.evaluate(() => {
            const grid = window.nextGridInteractionFixture.grid;
            grid.setCellRange(
                { row: { displayIndex: 2 }, colId: 'c19' },
                { row: { displayIndex: 4 }, colId: 'c0' },
            );
        });
        await expect(
            page.locator('#grid .grid-row[data-row-index="2"] .grid-cell[data-column-id="c19"]'),
        ).toHaveAttribute('aria-selected', 'true');
        await expect(
            page.locator('#grid .grid-row[data-row-index="4"] .grid-cell[data-column-id="c0"]'),
        ).toHaveClass(/grid-cell-selected/);
        await expect(
            page.locator('#grid .grid-row[data-row-index="5"] .grid-cell[data-column-id="c0"]'),
        ).toHaveAttribute('aria-selected', 'false');
        await expect(page.locator('#grid .grid-selection-column.grid-cell-selected')).toHaveCount(
            0,
        );
        expect(
            await page.evaluate(() => ({
                values: window.nextGridInteractionFixture.stats.values,
                ids: window.nextGridInteractionFixture.stats.ids,
            })),
        ).toEqual(before);
        await page.evaluate(() =>
            window.nextGridInteractionFixture.grid.setRowSelected({ rowId: '3' }, true),
        );
        await expect(
            page.locator('#grid .grid-row[data-row-index="3"][role="row"]'),
        ).toHaveAttribute('aria-selected', 'true');
        await page.evaluate(() => window.nextGridInteractionFixture.grid.clearCellSelection());
        await expect(page.locator('#grid .grid-cell-selected')).toHaveCount(0);
        await expect(
            page.locator('#grid .grid-row[data-row-index="3"][role="row"]'),
        ).toHaveAttribute('aria-selected', 'true');
    });
}

test('cell-only selection has no row checkbox claim and retains identity cohort after filtering and hide/show', async ({
    page,
}) => {
    await page.evaluate(() =>
        window.nextGridInteractionFixture.create({ cellSelection: { mode: 'range' } }),
    );
    await expect(page.locator('#grid .grid-cell[data-column-id="c0"]').first()).toBeVisible();
    await page.evaluate(() =>
        window.nextGridInteractionFixture.grid.setCellRange(
            { row: { displayIndex: 1 }, colId: 'c0' },
            { row: { displayIndex: 2 }, colId: 'c1' },
        ),
    );
    await expect(page.locator('#grid .grid-cell-selected')).toHaveCount(4);
    await expect(page.locator('#grid .grid-row[aria-selected]')).toHaveCount(0);
    await expect(page.locator('#grid input')).toHaveCount(0);
    await page.evaluate(() =>
        window.nextGridInteractionFixture.grid.setColumnVisibility('c0', false),
    );
    await expect(page.locator('#grid .grid-cell-selected')).toHaveCount(2);
    await page.evaluate(() =>
        window.nextGridInteractionFixture.grid.setColumnVisibility('c0', true),
    );
    await expect(page.locator('#grid .grid-cell-selected')).toHaveCount(4);
    await page.evaluate(() => window.nextGridInteractionFixture.grid.setQuickFilter('absent'));
    await expect(page.locator('#grid .grid-cell-selected')).toHaveCount(0);
    await page.evaluate(() => window.nextGridInteractionFixture.grid.setQuickFilter(''));
    await expect(page.locator('#grid .grid-cell-selected')).toHaveCount(4);
});
