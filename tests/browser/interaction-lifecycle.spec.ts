import { expect, test } from '@playwright/test';

test('two selection grids with overlapping business IDs keep membership and lifetime independent', async ({
    page,
}) => {
    await page.goto('/interaction-grid.html');
    await page.waitForFunction(() => window.nextGridInteractionFixture?.stats.frames.length > 1);
    await page.evaluate(() => {
        const f = window.nextGridInteractionFixture;
        f.create({ rowSelection: { mode: 'multiple' }, cellSelection: { mode: 'range' } });
        f.createSecondary(true);
    });
    const result = await page.evaluate(async () => {
        const f = window.nextGridInteractionFixture;
        const secondary = f.secondary!;
        f.grid.setRowSelected({ rowId: '0' }, true);
        f.grid.setCellRange(
            { row: { rowId: '0' }, colId: 'c0' },
            { row: { rowId: '0' }, colId: 'c0' },
        );
        const primary = f.grid.getSelectionState();
        const secondaryEmpty = secondary.getSelectionState();
        secondary.setRowSelected({ rowId: '0' }, true);
        secondary.setCellRange(
            { row: { rowId: '0' }, colId: 'c0' },
            { row: { rowId: '0' }, colId: 'c0' },
        );
        const selected = secondary.getSelectionState();
        secondary.setFocusedCell({ row: { rowId: '0' }, colId: 'c0' });
        await new Promise<void>((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        );
        const ids = [...document.querySelectorAll<HTMLElement>('[id]')].map((node) => node.id);
        f.grid.destroy();
        const retained = secondary.getSelectionState() === selected;
        secondary.clearSelection();
        const cleared = secondary.getSelectionState();
        secondary.destroy();
        return {
            primary,
            secondaryEmpty,
            selected,
            retained,
            cleared,
            unique: ids.length === new Set(ids).size,
        };
    });
    expect(result.primary.rowIds).toEqual(['0']);
    expect(result.primary.ranges).toHaveLength(1);
    expect(result.secondaryEmpty.rowIds).toEqual([]);
    expect(result.secondaryEmpty.ranges).toEqual([]);
    expect(result.selected.rowIds).toEqual(['0']);
    expect(result.selected.ranges).toHaveLength(1);
    expect(result.unique).toBe(true);
    expect(result.retained).toBe(true);
    expect(result.cleared.rowIds).toEqual([]);
    expect(result.cleared.ranges).toEqual([]);
    await expect(page.getByRole('grid')).toHaveCount(0);
});

test('resize while captured cancels preview without losing committed membership and permits keyboard recovery', async ({
    page,
}) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto('/interaction-grid.html');
    await page.waitForFunction(() => window.nextGridInteractionFixture?.stats.frames.length > 1);
    await page.evaluate(() => {
        const f = window.nextGridInteractionFixture;
        f.create({
            pinned: true,
            groups: true,
            rowSelection: {
                mode: 'multiple',
                showCheckbox: true,
                checkboxPlacement: 'selectionColumn',
            },
            cellSelection: { mode: 'range' },
        });
        f.grid.setRowSelected({ displayIndex: 2 }, true);
        f.grid.setCellRange(
            { row: { displayIndex: 3 }, colId: 'c1' },
            { row: { displayIndex: 4 }, colId: 'c3' },
        );
    });
    await page.waitForFunction(() => window.nextGridInteractionFixture.stats.frames.length > 1);
    const saved = await page.evaluate(() =>
        window.nextGridInteractionFixture.grid.getSelectionState(),
    );
    const cell = page.locator('.grid-row[data-row-index="2"] .grid-cell[data-column-id="c1"]');
    const box = (await cell.boundingBox())!;
    await page.mouse.move(box.x + 30, box.y + 10);
    await page.mouse.down();
    await page.mouse.move(box.x + 60, box.y + 65);
    await expect(page.getByRole('grid')).toHaveClass(/grid-range-dragging/);
    await page.evaluate(() => {
        document.querySelector<HTMLElement>('#grid')!.style.width = '180px';
    });
    await expect(page.getByRole('grid')).not.toHaveClass(/grid-range-dragging/);
    await page.mouse.up();
    expect(
        await page.evaluate(() => window.nextGridInteractionFixture.grid.getSelectionState()),
    ).toEqual(saved);
    await page.getByRole('grid').focus();
    await page.keyboard.press('Tab');
    await expect(page.getByRole('button', { name: 'Unpin all columns' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('button', { name: 'Unpin all columns' })).toBeHidden();
    await page.evaluate(() => window.nextGridInteractionFixture.grid.destroy());
    await expect(page.getByRole('grid')).toHaveCount(0);
    expect(errors).toEqual([]);
});

for (const kind of [
    'rows',
    'columnCallbacks',
    'diagnostics',
    'menu',
    'source',
    'identity',
] as const)
    test(`retained Grid releases ${kind} after destroy`, async ({ page, browserName }, info) => {
        await page.goto('/interaction-grid.html');
        await page.waitForFunction(
            () => window.nextGridInteractionFixture?.stats.frames.length > 1,
        );
        await page.evaluate(
            (probeKind) => window.nextGridInteractionFixture.createRetentionProbe(probeKind),
            kind,
        );
        await expect(page.locator('#grid .grid-container')).toHaveCount(0);
        await info.attach('verification-scope', {
            body: JSON.stringify({
                domTeardown: true,
                garbageCollection: browserName === 'chromium',
            }),
            contentType: 'application/json',
        });
        if (browserName === 'chromium') {
            // A real engine collection proves reachability here, not a retained-heap byte estimate.
            const session = await page.context().newCDPSession(page);
            await session.send('HeapProfiler.collectGarbage');
            await session.send('HeapProfiler.collectGarbage');
            const retained = await page.evaluate(() =>
                window.nextGridInteractionFixture.hasRetainedProbeRow(),
            );
            await info.attach('row-reachability', {
                body: JSON.stringify({ retained }),
                contentType: 'application/json',
            });
            expect(retained).toBe(false);
            await session.detach();
        }
    });

test('frame observers can read committed state but cannot mutate or destroy the grid', async ({
    page,
}) => {
    await page.goto('/interaction-grid.html');
    await page.waitForFunction(() => window.nextGridInteractionFixture?.stats.frames.length > 1);
    const result = await page.evaluate(async () => {
        const fixture = window.nextGridInteractionFixture;
        fixture.grid.setFocusedCell({ row: { displayIndex: 2 }, colId: 'c1' }, { focusDom: false });
        const before = fixture.grid.getState();
        const events = fixture.stats.events;
        const focus = fixture.grid.getFocusPosition();
        const observed: string[] = [];
        fixture.setFrameHook((current) => {
            fixture.setFrameHook(null);
            observed.push(
                JSON.stringify(current.getState()) === JSON.stringify(before) ? 'read' : 'stale',
            );
            for (const operation of [
                (): void => current.setColumnWidth('c1', 220),
                (): void => current.destroy(),
            ]) {
                try {
                    operation();
                    observed.push('allowed');
                } catch {
                    observed.push('rejected');
                }
            }
        });
        await new Promise<void>((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        );
        return {
            observed,
            unchanged: JSON.stringify(fixture.grid.getState()) === JSON.stringify(before),
            events,
            afterEvents: fixture.stats.events,
            focus,
            afterFocus: fixture.grid.getFocusPosition(),
        };
    });
    expect(result.observed).toEqual(['read', 'rejected', 'rejected']);
    expect(result.unchanged).toBe(true);
    expect(result.afterEvents).toEqual(result.events);
    expect(result.afterFocus).toEqual(result.focus);
    await expect(page.getByRole('grid')).toBeVisible();
});

test('repeated teardown releases menus, capture, pooled semantics and pending visibility work', async ({
    page,
}) => {
    const failures: string[] = [];
    page.on('pageerror', (error) => failures.push(error.message));
    await page.goto('/interaction-grid.html');
    await page.waitForFunction(() => window.nextGridInteractionFixture?.stats.frames.length > 1);
    for (let cycle = 0; cycle < 6; cycle++) {
        await page.evaluate(
            (cycle) =>
                window.nextGridInteractionFixture.create({
                    rows: 500,
                    columns: 40,
                    pinned: true,
                    groups: true,
                    lazy: cycle % 2 === 0,
                    direction: cycle % 2 === 0 ? 'ltr' : 'rtl',
                    rowSelection: {
                        mode: 'multiple',
                        showCheckbox: true,
                        checkboxPlacement: 'selectionColumn',
                    },
                    cellSelection: { mode: 'range' },
                }),
            cycle,
        );
        await page.waitForFunction(() => window.nextGridInteractionFixture.stats.frames.length > 1);
        await page.evaluate(() => {
            const current = window.nextGridInteractionFixture.grid;
            current.setRowSelected({ displayIndex: 2 }, true);
            current.setCellRange(
                { row: { displayIndex: 2 }, colId: 'c1' },
                { row: { displayIndex: 3 }, colId: 'c3' },
            );
            current.setFocusedCell({ row: { displayIndex: 2 }, colId: 'c1' });
        });
        await expect(page.getByRole('grid')).toHaveAttribute('aria-activedescendant', /.+/);
        if (cycle % 2) {
            await page.evaluate(() =>
                window.nextGridInteractionFixture.grid.setFocusedHeader('c1'),
            );
            await page.keyboard.press('Alt+ArrowDown');
            await expect(page.locator('.grid-column-menu')).toBeVisible();
        } else {
            const cell = page.locator(
                '.grid-row[data-row-index="2"] .grid-cell[data-column-id="c1"]',
            );
            // ArrowDown on the external button can still animate page scrolling from the last cycle.
            await cell.hover();
            const box = (await cell.boundingBox())!;
            await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
            await page.mouse.down();
            await page.mouse.move(box.x + box.width / 2 + 35, box.y + box.height / 2 + 35);
            await expect(page.getByRole('grid')).toHaveClass(/grid-range-dragging/);
        }
        const cleanup = await page.evaluate(async () => {
            const fixture = window.nextGridInteractionFixture;
            const root = document.querySelector<HTMLElement>('#grid [role="grid"]')!;
            const viewport = document.querySelector('#grid .grid-body-viewport')!;
            const cells = [...root.querySelectorAll<HTMLElement>('.grid-cell')];
            const checks = [...root.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
            const controller = Reflect.get(fixture.grid, 'selectionController') as {
                gesture: { id: number } | null;
            };
            const pointerId = controller.gesture?.id;
            fixture.grid.ensureRowVisible({ displayIndex: 499 });
            fixture.grid.destroy();
            fixture.grid.destroy();
            const frameCount = fixture.stats.frames.length;
            let rejected = 0;
            for (const operation of [
                (): unknown => fixture.grid.getState(),
                (): boolean => fixture.grid.setFocusedHeader('c1'),
                (): boolean => fixture.grid.ensureRowVisible({ displayIndex: 0 }),
                (): boolean => fixture.grid.setRowSelected({ displayIndex: 0 }, true),
            ]) {
                try {
                    operation();
                } catch {
                    rejected++;
                }
            }
            await new Promise<void>((resolve) =>
                requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
            );
            return {
                descendant: root.getAttribute('aria-activedescendant'),
                owns: viewport.getAttribute('aria-owns'),
                dragging: root.classList.contains('grid-range-dragging'),
                captured: pointerId === undefined ? false : root.hasPointerCapture(pointerId),
                cellsReset: cells.every(
                    (cell) =>
                        !cell.id &&
                        !cell.hasAttribute('aria-selected') &&
                        !cell.classList.contains('grid-cell-selected'),
                ),
                checksReset: checks.every((check) => !check.checked && !check.indeterminate),
                framesStopped: fixture.stats.frames.length === frameCount,
                rejected,
            };
        });
        expect(cleanup).toEqual({
            descendant: null,
            owns: null,
            dragging: false,
            captured: false,
            cellsReset: true,
            checksReset: true,
            framesStopped: true,
            rejected: 4,
        });
        await page.mouse.up();
        await expect(page.locator('#grid .grid-container, .grid-column-menu')).toHaveCount(0);
        await page.locator('#after').focus();
        await page.keyboard.press('ArrowDown');
    }
    expect(failures).toEqual([]);
});

test('a throwing frame observer releases its guard and the next grid frame can render', async ({
    page,
}) => {
    const failures: string[] = [];
    page.on('pageerror', (error) => failures.push(error.message));
    await page.goto('/interaction-grid.html');
    await page.waitForFunction(() => window.nextGridInteractionFixture?.stats.frames.length > 1);
    await page.evaluate(() => {
        const fixture = window.nextGridInteractionFixture;
        fixture.setFrameHook(() => {
            fixture.setFrameHook(null);
            throw new Error('diagnostics probe failure');
        });
        fixture.grid.setFocusedCell({ row: { displayIndex: 2 }, colId: 'c1' });
    });
    await expect.poll(() => failures).toEqual(['diagnostics probe failure']);
    const frames = await page.evaluate(() => window.nextGridInteractionFixture.stats.frames.length);
    await page.evaluate(() =>
        window.nextGridInteractionFixture.grid.setFocusedCell({
            row: { displayIndex: 3 },
            colId: 'c2',
        }),
    );
    await expect
        .poll(() => page.evaluate(() => window.nextGridInteractionFixture.stats.frames.length))
        .toBeGreaterThan(frames);
    await expect(page.getByRole('grid')).toHaveAttribute('aria-activedescendant', /.+/);
    await page.evaluate(() => window.nextGridInteractionFixture.grid.destroy());
    await expect(page.getByRole('grid')).toHaveCount(0);
    expect(failures).toEqual(['diagnostics probe failure']);
});

test('selection-disabled million-row navigation has no selection owner, controls or identity scan', async ({
    page,
}) => {
    await page.goto('/interaction-grid.html');
    await page.waitForFunction(() => window.nextGridInteractionFixture?.stats.frames.length > 1);
    await page.evaluate(() =>
        window.nextGridInteractionFixture.create({
            noIdentity: true,
            lazy: true,
            rows: 1_000_000,
            columns: 1000,
            pinned: true,
        }),
    );
    await page.waitForFunction(() => window.nextGridInteractionFixture.stats.frames.length > 1);
    const initial = await page.evaluate(() => {
        const current = window.nextGridInteractionFixture.grid;
        const pipeline = Reflect.get(current, 'commandPipeline') as {
            getRowModel(): { getMappingVersion(): number };
        };
        current.setFocusedCell({ row: { displayIndex: 0 }, colId: 'c1' });
        return pipeline.getRowModel().getMappingVersion();
    });
    await page.keyboard.press('Control+End');
    await expect(page.getByRole('grid')).toHaveAttribute('aria-activedescendant', /.+/);
    await page.waitForFunction(
        () =>
            window.nextGridInteractionFixture.grid.getFocusPosition()?.kind === 'cell' &&
            window.nextGridInteractionFixture.stats.frames.at(-1)!.rowRange.last === 999_999,
    );
    const result = await page.evaluate(() => {
        const fixture = window.nextGridInteractionFixture;
        const pipeline = Reflect.get(fixture.grid, 'commandPipeline') as {
            getRowModel(): { getMappingVersion(): number };
        };
        const pool = Reflect.get(fixture.grid, 'rowPool') as {
            slots: { selection: object | null }[];
        };
        return {
            controller: Reflect.get(fixture.grid, 'selectionController'),
            selection: Reflect.get(pipeline, 'selectionModel'),
            slotsWithoutSelection: pool.slots.every((slot) => slot.selection === null),
            utility: fixture.grid
                .getColumnState()
                .columns.some((column) => column.colId.startsWith('__next_grid_selection__')),
            ids: fixture.stats.ids,
            reads: fixture.stats.reads,
            mapping: pipeline.getRowModel().getMappingVersion(),
            dom: fixture.stats.frames.at(-1)!.dom,
        };
    });
    expect(result.controller).toBeNull();
    expect(result.selection).toBeNull();
    expect(result.slotsWithoutSelection).toBe(true);
    expect(result.utility).toBe(false);
    expect(result.ids).toBe(0);
    expect(result.reads).toBeLessThan(500);
    expect(result.mapping).toBe(initial);
    expect(result.dom.allocatedRows).toBeLessThan(40);
    expect(result.dom.allocatedCells).toBeLessThan(1000);
    await expect(page.locator('#grid input[type="checkbox"]')).toHaveCount(0);
});
