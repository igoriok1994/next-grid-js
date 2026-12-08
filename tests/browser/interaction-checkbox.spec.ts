import { expect, test, type Page, type Locator } from '@playwright/test';

test.beforeEach(async ({ page }) => {
    await page.goto('/interaction-grid.html');
    await page.waitForFunction(() => window.nextGridInteractionFixture?.stats.frames.length > 1);
});

test('recycled utility header releases its accessible label before data ownership and destroy', async ({
    page,
}) => {
    await page.evaluate(() =>
        window.nextGridInteractionFixture.create({
            columns: 1,
            noSort: true,
            noMenu: true,
            rowSelection: {
                mode: 'multiple',
                showCheckbox: true,
                checkboxPlacement: 'selectionColumn',
            },
        }),
    );
    const header = page.locator('.grid-header-cell[data-column-id="c0"]');
    await expect(header).toHaveAccessibleName('Column 0');
    await expect(
        page.getByRole('columnheader', { name: 'Row selection', exact: true }),
    ).toHaveCount(1);
    await page.evaluate(() => {
        Reflect.set(window, 'phase4ReleasedHeaders', [
            ...document.querySelectorAll<HTMLElement>('.grid-header-cell'),
        ]);
        document.querySelector<HTMLElement>('#grid')!.style.display = 'none';
    });
    await page.waitForFunction(
        () => window.nextGridInteractionFixture.stats.frames.at(-1)?.dom.activeHeaders === 0,
    );
    const labels = await page.evaluate(() =>
        (Reflect.get(window, 'phase4ReleasedHeaders') as readonly HTMLElement[]).map((node) =>
            node.getAttribute('aria-label'),
        ),
    );
    expect(labels.every((label) => label === null)).toBe(true);
    await page.evaluate(() => {
        document.querySelector<HTMLElement>('#grid')!.style.display = '';
    });
    await expect(header).toHaveAccessibleName('Column 0');
    await expect(
        page.getByRole('columnheader', { name: 'Row selection', exact: true }),
    ).toHaveCount(1);
    const reset = await page.evaluate(() => {
        window.nextGridInteractionFixture.grid.destroy();
        return (Reflect.get(window, 'phase4ReleasedHeaders') as readonly HTMLElement[]).every(
            (node) => !node.hasAttribute('aria-label') && !node.hasAttribute('role'),
        );
    });
    expect(reset).toBe(true);
    await expect(page.getByRole('grid')).toHaveCount(0);
});

test('showCheckbox with row click disabled does not cancel ordinary body pointer input', async ({
    page,
}) => {
    await page.evaluate(() =>
        window.nextGridInteractionFixture.create({
            rowSelection: { mode: 'multiple', showCheckbox: true, selectOnRowClick: false },
        }),
    );
    await expect(rowCheckbox(page, 2)).toBeVisible();
    expect(
        await page.evaluate(() => {
            const cell = document.querySelector(
                '#grid .grid-row[data-row-index="2"] .grid-cell[data-column-id="c1"]',
            )!;
            const event = new PointerEvent('pointerdown', {
                bubbles: true,
                cancelable: true,
                pointerType: 'mouse',
                button: 0,
            });
            cell.dispatchEvent(event);
            return event.defaultPrevented;
        }),
    ).toBe(false);
});

test('a full range limit does not block independent row toggle from the utility cell', async ({
    page,
}) => {
    await page.evaluate(() =>
        window.nextGridInteractionFixture.create({
            columns: 4,
            noMenu: true,
            rowSelection: {
                mode: 'multiple',
                showCheckbox: true,
                checkboxPlacement: 'selectionColumn',
            },
            cellSelection: { mode: 'range', maxRanges: 1 },
        }),
    );
    await expect(rowCheckbox(page, 3)).toBeVisible();
    const before = await page.evaluate(() => {
        const fixture = window.nextGridInteractionFixture;
        fixture.grid.setRowSelected({ displayIndex: 3 }, true);
        fixture.grid.setCellRange(
            { row: { displayIndex: 0 }, colId: 'c0' },
            { row: { displayIndex: 1 }, colId: 'c1' },
        );
        return {
            selection: fixture.grid.getSelectionState(),
            ids: fixture.stats.ids,
            values: fixture.stats.values,
            eventCount: fixture.stats.events.length,
        };
    });
    await expect(rowCheckbox(page, 3)).toBeChecked();
    const cell = rowCheckbox(page, 3).locator('..');
    const bounds = await cell.boundingBox();
    if (!bounds) throw new Error('Missing utility cell bounds');
    await cell.click({
        modifiers: ['Control'],
        position: { x: bounds.width - 3, y: bounds.height / 2 },
    });
    const after = await page.evaluate(() => {
        const fixture = window.nextGridInteractionFixture;
        return {
            selection: fixture.grid.getSelectionState(),
            ids: fixture.stats.ids,
            values: fixture.stats.values,
            events: fixture.stats.events,
        };
    });
    expect(after.selection.rowIds).toEqual([]);
    expect(after.selection.ranges).toEqual(before.selection.ranges);
    expect(after.ids).toBe(before.ids);
    expect(after.values).toBe(before.values);
    expect(after.events.slice(before.eventCount)).toEqual([
        'selectionChanged',
        'focusChanged',
        'stateChanged',
    ]);
    await expect(rowCheckbox(page, 3)).not.toBeChecked();
});

for (const selectOnRowClick of [true, false]) {
    test(`a click beside the checkbox in its own column toggles the row like the checkbox (selectOnRowClick: ${selectOnRowClick})`, async ({
        page,
    }) => {
        await page.evaluate(
            (selectOnRowClick) =>
                window.nextGridInteractionFixture.create({
                    columns: 3,
                    noMenu: true,
                    rowSelection: {
                        mode: 'multiple',
                        showCheckbox: true,
                        checkboxPlacement: 'selectionColumn',
                        selectOnRowClick,
                    },
                }),
            selectOnRowClick,
        );
        const besideCheckbox = async (row: number, modifiers: 'Shift'[] = []): Promise<void> => {
            const cell = rowCheckbox(page, row).locator('..');
            const bounds = await cell.boundingBox();
            if (!bounds) throw new Error('Missing utility cell bounds');
            await cell.click({ modifiers, position: { x: bounds.width - 3, y: 3 } });
        };
        const rowIds = (): Promise<readonly string[]> =>
            page.evaluate(() => window.nextGridInteractionFixture.grid.getSelectionState().rowIds);
        await expect(rowCheckbox(page, 1)).toBeVisible();
        await besideCheckbox(1);
        await besideCheckbox(3);
        expect(await rowIds()).toEqual(['1', '3']);
        await expect(rowCheckbox(page, 1)).toBeChecked();
        await besideCheckbox(1);
        expect(await rowIds()).toEqual(['3']);
        // Shift extends from the row clicked last, as it does from the checkbox.
        await besideCheckbox(3);
        await besideCheckbox(3);
        await besideCheckbox(5, ['Shift']);
        expect(await rowIds()).toEqual(['3', '4', '5']);
        await rowCheckbox(page, 4).click();
        expect(await rowIds()).toEqual(['3', '5']);
    });
}

test('checkbox cannot keep a native checked claim when a direct command finds an unavailable row', async ({
    page,
}) => {
    await page.evaluate(() =>
        window.nextGridInteractionFixture.create({
            lazy: true,
            rowSelection: { mode: 'multiple', showCheckbox: true },
        }),
    );
    const checkbox = rowCheckbox(page, 2);
    await expect(checkbox).toBeEnabled();
    await page.evaluate(() => {
        const grid = window.nextGridInteractionFixture.grid;
        const pipeline = Reflect.get(grid, 'commandPipeline') as { getRowModel(): object };
        const source = Reflect.get(pipeline.getRowModel(), 'source') as {
            getRow(index: number): object | undefined;
        };
        const original = source.getRow;
        source.getRow = (index): object | undefined => (index === 2 ? undefined : original(index));
    });
    await checkbox.click();
    await expect(checkbox).not.toBeChecked();
    expect(
        await page.evaluate(
            () => window.nextGridInteractionFixture.grid.getSelectionState().rowIds,
        ),
    ).toEqual([]);
});

test('unowned editable control cannot impersonate a pooled checkbox or intercept Escape', async ({
    page,
}) => {
    await page.evaluate(() => {
        window.nextGridInteractionFixture.create({
            rowSelection: { mode: 'multiple', showCheckbox: true },
        });
        const input = document.createElement('input');
        input.id = 'unowned-input';
        input.className = 'grid-row-checkbox';
        document.querySelector('#grid [role="grid"]')!.appendChild(input);
        input.focus();
    });
    await page.keyboard.press('Escape');
    await expect(page.locator('#unowned-input')).toBeFocused();
});

test('multiple checkbox Shift interval and single checkbox replacement work independently of row clicks', async ({
    page,
}) => {
    await page.evaluate(() =>
        window.nextGridInteractionFixture.create({
            rowSelection: { mode: 'multiple', showCheckbox: true, selectOnRowClick: false },
        }),
    );
    await rowCheckbox(page, 3).click();
    await rowCheckbox(page, 6).click({ modifiers: ['Shift'] });
    expect(
        await page.evaluate(
            () => window.nextGridInteractionFixture.grid.getSelectionState().rowIds,
        ),
    ).toEqual(['3', '4', '5', '6']);
    await page.evaluate(() =>
        window.nextGridInteractionFixture.create({
            rowSelection: { mode: 'single', showCheckbox: true },
        }),
    );
    await expect(page.locator('#grid .grid-header-checkbox:visible')).toBeDisabled();
    await rowCheckbox(page, 1).click();
    await rowCheckbox(page, 3).click();
    await expect(rowCheckbox(page, 1)).not.toBeChecked();
    await expect(rowCheckbox(page, 3)).toBeChecked();
    expect(
        await page.evaluate(
            () => window.nextGridInteractionFixture.grid.getSelectionState().rowIds,
        ),
    ).toEqual(['3']);
});

test('showCheckbox false adds no controls or utility and unknown explicit placement rejects before owned DOM', async ({
    page,
}) => {
    await page.evaluate(() =>
        window.nextGridInteractionFixture.create({
            rowSelection: {
                mode: 'multiple',
                showCheckbox: false,
                checkboxPlacement: 'selectionColumn',
            },
        }),
    );
    await expect(page.locator('#grid input')).toHaveCount(0);
    await expect(page.locator('#grid [role="grid"]')).toHaveAttribute('aria-colcount', '20');
    expect(
        await page.evaluate(() => {
            try {
                window.nextGridInteractionFixture.create({
                    rowSelection: {
                        mode: 'multiple',
                        showCheckbox: true,
                        checkboxColId: 'missing',
                    },
                });
                return null;
            } catch (error) {
                return error instanceof Error ? error.message : String(error);
            }
        }),
    ).toMatch(/unknown checkbox column/i);
    await expect(page.locator('#grid [role="grid"]')).toHaveCount(0);
});

test('utility pin budget recovers after external narrowing and keeps the native scrollbar lane clear', async ({
    page,
}, testInfo) => {
    await page.evaluate(() =>
        window.nextGridInteractionFixture.create({
            pinned: true,
            rowSelection: {
                mode: 'multiple',
                showCheckbox: true,
                checkboxPlacement: 'selectionColumn',
                checkboxPinned: 'end',
            },
        }),
    );
    await expect(rowCheckbox(page, 2)).toBeVisible();
    await page.evaluate(() => {
        document.querySelector<HTMLElement>('#grid')!.style.width = '180px';
    });
    const recovery = page.locator('#grid .grid-columns-unpin-all');
    await expect(recovery).toBeVisible();
    await recovery.click();
    await expect(recovery).toBeHidden();
    await expect(rowCheckbox(page, 2)).toBeVisible();
    expect(
        await page.evaluate(() => {
            const fixture = window.nextGridInteractionFixture;
            const root = document.querySelector<HTMLElement>('#grid [role="grid"]')!;
            const viewport = root.querySelector<HTMLElement>('.grid-body-viewport')!;
            const checkbox = root.querySelector<HTMLElement>('.grid-row-checkbox')!;
            const cell = checkbox.parentElement!;
            const rect = cell.getBoundingClientRect();
            const native = viewport.getBoundingClientRect();
            return {
                width: rect.width,
                laneClear: rect.right <= native.left + viewport.clientWidth + 1,
                pinnedData: fixture.grid
                    .getColumnState()
                    .columns.some((column) => column.pinned !== null),
                scrollable: viewport.scrollWidth > viewport.clientWidth,
            };
        }),
    ).toEqual({ width: 40, laneClear: true, pinnedData: false, scrollable: true });
    await testInfo.attach('utility-narrow-recovery', {
        body: await page.screenshot(),
        contentType: 'image/png',
    });
    await page.evaluate(() => {
        document.querySelector<HTMLElement>('#grid')!.style.width = '640px';
    });
    await expect(rowCheckbox(page, 2)).toBeVisible();
});

for (const direction of ['ltr', 'rtl'] as const) {
    for (const pinned of ['start', 'end'] as const) {
        test(`separate utility shares pinned geometry, controls and ARIA but not data state (${direction}/${pinned})`, async ({
            page,
        }) => {
            await page.evaluate(
                ({ direction, pinned }) =>
                    window.nextGridInteractionFixture.create({
                        direction,
                        pinned: true,
                        groups: true,
                        controls: true,
                        utilityCollision: true,
                        rowSelection: {
                            mode: 'multiple',
                            showCheckbox: true,
                            checkboxPlacement: 'selectionColumn',
                            checkboxPinned: pinned,
                        },
                    }),
                { direction, pinned },
            );
            const checkbox = rowCheckbox(page, 2);
            await expect(checkbox).toBeVisible();
            const cell = checkbox.locator('..');
            const id = await cell.getAttribute('data-column-id');
            expect(id).toBeTruthy();
            expect(id).not.toBe('__next_grid_selection__');
            await expect(cell).toHaveClass(/grid-selection-column/);
            expect((await cell.boundingBox())!.width).toBe(40);
            await expect(page.locator('#grid [role="grid"]')).toHaveAttribute(
                'aria-colcount',
                '21',
            );
            await expect(cell).toHaveAttribute('aria-colindex', pinned === 'start' ? '1' : '21');
            await expect(
                page
                    .locator(
                        `#grid .grid-body-pinned-${pinned === 'start' ? 'left' : 'right'} .grid-row-checkbox:visible`,
                    )
                    .first(),
            ).toBeVisible();
            const adjacent = page.locator(
                `#grid .grid-row[data-row-index="2"] .grid-cell[data-column-id="${pinned === 'start' ? '__next_grid_selection__' : 'c19'}"]`,
            );
            const utilityRect = (await cell.boundingBox())!;
            const adjacentRect = (await adjacent.boundingBox())!;
            if ((pinned === 'start') === (direction === 'ltr'))
                expect(utilityRect.x + utilityRect.width).toBeLessThanOrEqual(adjacentRect.x + 1);
            else
                expect(utilityRect.x).toBeGreaterThanOrEqual(
                    adjacentRect.x + adjacentRect.width - 1,
                );
            const header = page.locator(`#grid .grid-header-cell[data-column-id="${id}"]`);
            await expect(header).toHaveAccessibleName('Row selection');
            await expect(header.locator('.grid-column-resize-handle')).toBeHidden();
            await expect(header.locator('.grid-column-reorder-handle')).toBeHidden();
            await expect(header.locator('.grid-column-menu-trigger')).toBeHidden();
            const state = await page.evaluate(() =>
                window.nextGridInteractionFixture.grid.getColumnState(),
            );
            expect(state.columns).toHaveLength(20);
            expect(state.columns.some((column) => column.colId === id)).toBe(false);
            await checkbox.click();
            await expect(checkbox).toBeChecked();
            await page.evaluate(
                (id) =>
                    window.nextGridInteractionFixture.grid.setFocusedCell({
                        row: { displayIndex: 2 },
                        colId: id!,
                    }),
                id,
            );
            await page.keyboard.press('F2');
            await expect(checkbox).toBeFocused();
            await page.keyboard.press('Escape');
            await page.evaluate(
                (id) => window.nextGridInteractionFixture.grid.setFocusedHeader(id!),
                id,
            );
            await page.keyboard.press('F2');
            await expect(header.locator('.grid-header-checkbox')).toBeFocused();
            await page.keyboard.press('Escape');
            await page.keyboard.press('Alt+ArrowDown');
            await expect(page.locator('#grid .grid-column-menu')).toBeHidden();
            await page.evaluate(
                (state) => window.nextGridInteractionFixture.grid.applyColumnState(state),
                state,
            );
            await expect(checkbox).toBeChecked();
            const values = await page.evaluate(
                () => window.nextGridInteractionFixture.stats.values,
            );
            await page.evaluate(() => window.nextGridInteractionFixture.grid.selectAllRows());
            await expect(checkbox).toBeChecked();
            expect(await page.evaluate(() => window.nextGridInteractionFixture.stats.values)).toBe(
                values,
            );
        });
    }
}

function rowCheckbox(page: Page, row: number): Locator {
    return page.locator(`#grid .grid-row[data-row-index="${row}"] .grid-row-checkbox`);
}

test('autosize includes the embedded checkbox and its tokenized gap', async ({ page }) => {
    const widths: number[] = [];
    for (const showCheckbox of [false, true]) {
        await page.evaluate(
            (showCheckbox) =>
                window.nextGridInteractionFixture.create({
                    rows: 10,
                    rowSelection: { mode: 'multiple', showCheckbox },
                }),
            showCheckbox,
        );
        await expect(page.locator('#grid .grid-cell[data-column-id="c0"]').first()).toBeVisible();
        widths.push(
            await page.evaluate(() => {
                const grid = window.nextGridInteractionFixture.grid;
                grid.autoSizeColumns(['c0']);
                return grid.getColumnState().columns.find((column) => column.colId === 'c0')!.width;
            }),
        );
    }
    expect(widths[1] - widths[0]).toBeGreaterThanOrEqual(20);
});

test('unchanged checkbox frame performs no control attributes or content writes', async ({
    page,
}) => {
    await page.evaluate(() =>
        window.nextGridInteractionFixture.create({
            rowSelection: { mode: 'multiple', showCheckbox: true },
        }),
    );
    await expect(rowCheckbox(page, 2)).toBeVisible();
    const before = await page.evaluate(() => {
        const fixture = window.nextGridInteractionFixture;
        const changes: string[] = [];
        const observer = new MutationObserver((records) =>
            records.forEach((record) => changes.push(record.attributeName ?? record.type)),
        );
        document
            .querySelectorAll('#grid .grid-row-checkbox, #grid .grid-header-checkbox')
            .forEach((node) => observer.observe(node, { attributes: true, childList: true }));
        Reflect.set(window, 'checkboxObserver', observer);
        Reflect.set(window, 'checkboxChanges', changes);
        const frame = fixture.stats.frames.at(-1)!.frame;
        const schedule = Reflect.get(fixture.grid, 'scheduleRender') as () => void;
        schedule.call(fixture.grid);
        return { frame, values: fixture.stats.values, ids: fixture.stats.ids };
    });
    await page.waitForFunction(
        (frame) => window.nextGridInteractionFixture.stats.frames.at(-1)!.frame > frame,
        before.frame,
    );
    expect(
        await page.evaluate(() => {
            (Reflect.get(window, 'checkboxObserver') as MutationObserver).disconnect();
            return Reflect.get(window, 'checkboxChanges') as readonly string[];
        }),
    ).toEqual([]);
    expect(
        await page.evaluate(() => ({
            values: window.nextGridInteractionFixture.stats.values,
            ids: window.nextGridInteractionFixture.stats.ids,
        })),
    ).toEqual({ values: before.values, ids: before.ids });
});

test('embedded checkbox preserves text and independent toggles; header mixes then selects filtered pages', async ({
    page,
}) => {
    await page.evaluate(() =>
        window.nextGridInteractionFixture.create({
            rows: 30,
            pinned: true,
            rowSelection: { mode: 'multiple', showCheckbox: true, retainHiddenSelection: true },
        }),
    );
    const first = rowCheckbox(page, 1);
    await expect(first).toBeVisible();
    await expect(first.locator('..')).toHaveAttribute('data-column-id', 'c0');
    await expect(first.locator('..')).toHaveText('1:c0');
    await first.click();
    await rowCheckbox(page, 3).click();
    expect(
        await page.evaluate(
            () => window.nextGridInteractionFixture.grid.getSelectionState().rowIds,
        ),
    ).toEqual(['1', '3']);
    expect(
        (await page.evaluate(() => window.nextGridInteractionFixture.stats.events)).filter(
            (type) => type === 'selectionChanged',
        ),
    ).toHaveLength(2);
    const header = page.locator('#grid .grid-header-checkbox:visible');
    await expect(header).toHaveJSProperty('indeterminate', true);
    await page.evaluate(() =>
        window.nextGridInteractionFixture.grid.setPaginationState({
            enabled: true,
            page: 0,
            pageSize: 5,
        }),
    );
    await header.click();
    expect(
        await page.evaluate(
            () => window.nextGridInteractionFixture.grid.getSelectionState().rowIds.length,
        ),
    ).toBe(30);
    await expect(header).toBeChecked();
    await header.click();
    expect(
        await page.evaluate(
            () => window.nextGridInteractionFixture.grid.getSelectionState().rowIds,
        ),
    ).toEqual([]);
    expect(
        await page.evaluate(() => window.nextGridInteractionFixture.grid.getSortModel()),
    ).toEqual([]);
});

test('explicit placement hides with its column; automatic placement follows logical first visible leaf', async ({
    page,
}) => {
    await page.evaluate(() =>
        window.nextGridInteractionFixture.create({
            pinned: true,
            rowSelection: { mode: 'multiple', showCheckbox: true, checkboxColId: 'c19' },
        }),
    );
    await expect(rowCheckbox(page, 1).locator('..')).toHaveAttribute('data-column-id', 'c19');
    await page.evaluate(() =>
        window.nextGridInteractionFixture.grid.setColumnVisibility('c19', false),
    );
    await expect(page.locator('#grid .grid-row-checkbox:visible')).toHaveCount(0);
    await page.evaluate(() =>
        window.nextGridInteractionFixture.grid.setColumnVisibility('c19', true),
    );
    await expect(rowCheckbox(page, 1)).toBeVisible();
    await page.evaluate(() =>
        window.nextGridInteractionFixture.create({
            direction: 'rtl',
            rowSelection: { mode: 'multiple', showCheckbox: true },
        }),
    );
    await page.evaluate(() =>
        window.nextGridInteractionFixture.grid.setColumnVisibility('c0', false),
    );
    await expect(rowCheckbox(page, 1).locator('..')).toHaveAttribute('data-column-id', 'c1');
    await page.evaluate(() =>
        window.nextGridInteractionFixture.grid.setFocusedCell({
            row: { displayIndex: 1 },
            colId: 'c1',
        }),
    );
    await page.keyboard.press('F2');
    await expect(rowCheckbox(page, 1)).toBeFocused();
});

test('body F2 uses native checkbox Space, Escape/F2 return and Tab exits', async ({ page }) => {
    await page.evaluate(() =>
        window.nextGridInteractionFixture.create({
            rowSelection: { mode: 'multiple', showCheckbox: true, selectOnRowClick: false },
        }),
    );
    await page.evaluate(() =>
        window.nextGridInteractionFixture.grid.setFocusedCell({
            row: { displayIndex: 2 },
            colId: 'c0',
        }),
    );
    await page.keyboard.press('F2');
    await expect(rowCheckbox(page, 2)).toBeFocused();
    await page.keyboard.press('Space');
    await expect(rowCheckbox(page, 2)).toBeChecked();
    await expect(rowCheckbox(page, 2)).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.locator('#grid [role="grid"]')).toBeFocused();
    expect(
        await page.evaluate(
            () => window.nextGridInteractionFixture.grid.getSelectionState().rowIds,
        ),
    ).toEqual(['2']);
    await page.keyboard.press('F2');
    await page.keyboard.press('F2');
    await expect(page.locator('#grid [role="grid"]')).toBeFocused();
    await page.keyboard.press('F2');
    await page.keyboard.press('Tab');
    await expect(page.locator('#after')).toBeFocused();
});

test('direct header bulk is disabled; loaded body works, unavailable body is disabled', async ({
    page,
}) => {
    await page.evaluate(() =>
        window.nextGridInteractionFixture.create({
            lazy: true,
            rows: 1_000_000,
            rowSelection: { mode: 'multiple', showCheckbox: true },
        }),
    );
    await expect(page.locator('#grid .grid-header-checkbox:visible')).toBeDisabled();
    await rowCheckbox(page, 2).click();
    await expect(rowCheckbox(page, 2)).toBeChecked();
    expect(await page.evaluate(() => window.nextGridInteractionFixture.stats.reads)).toBeLessThan(
        300,
    );
    await page.evaluate(() =>
        window.nextGridInteractionFixture.create({
            lazy: true,
            unavailable: true,
            rowSelection: { mode: 'multiple', showCheckbox: true },
        }),
    );
    await expect(rowCheckbox(page, 2)).toBeDisabled();
    await expect(rowCheckbox(page, 2)).not.toBeChecked();
});

test('checkboxes recycle without DOM allocation and detached control focus returns to the root', async ({
    page,
}) => {
    await page.evaluate(() =>
        window.nextGridInteractionFixture.create({
            rowSelection: { mode: 'multiple', showCheckbox: true },
        }),
    );
    await page.evaluate(() =>
        window.nextGridInteractionFixture.grid.setFocusedCell({
            row: { displayIndex: 2 },
            colId: 'c0',
        }),
    );
    await page.keyboard.press('F2');
    await expect(rowCheckbox(page, 2)).toBeFocused();
    await page.evaluate(() => {
        const root = document.querySelector('#grid [role="grid"]')!;
        const pool = Reflect.get(window.nextGridInteractionFixture.grid, 'rowPool') as object;
        const slots = Reflect.get(pool, 'slots') as readonly {
            selection: { checkbox: HTMLInputElement };
        }[];
        Reflect.set(
            window,
            'checkboxPool',
            slots.map((slot) => slot.selection.checkbox),
        );
        const viewport = root.querySelector<HTMLElement>('.grid-body-viewport')!;
        viewport.scrollTop = 20_000;
        viewport.dispatchEvent(new Event('scroll'));
    });
    await expect(rowCheckbox(page, 2)).toHaveCount(0);
    await expect(page.locator('#grid [role="grid"]')).toBeFocused();
    expect(
        await page.evaluate(() => {
            const pool = Reflect.get(window, 'checkboxPool') as readonly Element[];
            return Array.from(document.querySelectorAll('#grid .grid-row-checkbox')).every((node) =>
                pool.includes(node),
            );
        }),
    ).toBe(true);
    await page.evaluate(() => window.nextGridInteractionFixture.grid.destroy());
    await expect(page.locator('#grid input')).toHaveCount(0);
});
