import { expect, test } from '@playwright/test';

test.beforeEach(async ({ page }) => {
    await page.goto('/interaction-grid.html');
    await page.waitForFunction(() => window.nextGridInteractionFixture?.stats.frames.length > 1);
});

test('focus rejects a stale rendered row between processing commit and bind', async ({ page }) => {
    await page.evaluate(() => {
        const f = window.nextGridInteractionFixture;
        f.create({ rows: 3, cellSelection: { mode: 'range' } });
        f.grid.setFocusedCell({ row: { rowId: '0' }, colId: 'c0' });
    });
    const root = page.locator('#grid [role="grid"]');
    await expect(root).toHaveAttribute('aria-activedescendant', /cell-0-/);
    const immediate = await page.evaluate(() => {
        const f = window.nextGridInteractionFixture;
        f.grid.setSortModel([{ colId: 'c0', direction: 'asc' }]);
        f.grid.setFocusedCell({ row: { rowId: '0' }, colId: 'c0' });
        return document.querySelector('#grid [role="grid"]')!.getAttribute('aria-activedescendant');
    });
    expect(immediate).toBeNull();
    await expect(root).toHaveAttribute('aria-activedescendant', /cell-2-/);
    const text = await root.evaluate(
        (element) =>
            element.ownerDocument.getElementById(element.getAttribute('aria-activedescendant')!)
                ?.textContent,
    );
    expect(text).toContain('0:c0');
});

test('accepted logical focus survives a hidden host processing transaction without deferred DOM focus', async ({
    page,
}) => {
    await page.evaluate(() => {
        const f = window.nextGridInteractionFixture;
        f.create({ rows: 20, cellSelection: { mode: 'range' } });
        f.grid.setFocusedCell({ row: { rowId: '2' }, colId: 'c1' });
        document.querySelector<HTMLElement>('#grid')!.style.display = 'none';
    });
    await page.evaluate(
        () =>
            new Promise<void>((resolve) =>
                requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
            ),
    );
    const result = await page.evaluate(() => {
        const f = window.nextGridInteractionFixture;
        document.querySelector<HTMLButtonElement>('#after')!.focus();
        f.grid.setSortModel([{ colId: 'c0', direction: 'asc' }]);
        const focus = f.grid.getFocusPosition();
        document.querySelector<HTMLElement>('#grid')!.style.display = '';
        return focus;
    });
    expect(result).toEqual({ kind: 'cell', displayIndex: 17, rowId: '2', colId: 'c1' });
    await expect(page.locator('#after')).toBeFocused();
    await page.locator('#grid [role="grid"]').focus();
    await expect(page.locator('#grid [role="grid"]')).toHaveAttribute(
        'aria-activedescendant',
        /cell-17-/,
    );
});

test('v3 restore reconciles logical focus while preserving external DOM focus and identity cohorts', async ({
    page,
}) => {
    await page.evaluate(() => {
        const f = window.nextGridInteractionFixture;
        f.create({
            rows: 20,
            pinned: true,
            groups: true,
            rowSelection: { mode: 'multiple' },
            cellSelection: { mode: 'range' },
        });
        f.grid.setFocusedCell({ row: { rowId: '2' }, colId: 'c1' });
        f.grid.setRowSelected({ rowId: '2' }, true);
        f.grid.setCellRange(
            { row: { rowId: '1' }, colId: 'c0' },
            { row: { rowId: '3' }, colId: 'c2' },
        );
    });
    const state = await page.evaluate(() => window.nextGridInteractionFixture.grid.getState());
    expect(state.version).toBe(5);
    await page.locator('#after').focus();
    const result = await page.evaluate((saved) => {
        const f = window.nextGridInteractionFixture;
        const before = f.stats.events.length;
        f.grid.applyState({ ...saved, sort: [{ colId: 'c0', direction: 'asc' }] });
        return {
            focus: f.grid.getFocusPosition(),
            selection: f.grid.getSelectionState(),
            events: f.stats.events.slice(before),
        };
    }, state);
    expect(result.focus).toEqual({ kind: 'cell', displayIndex: 17, rowId: '2', colId: 'c1' });
    expect(result.selection).toEqual(state.selection);
    expect(result.events).toEqual(['sortChanged', 'focusChanged', 'stateChanged', 'modelUpdated']);
    await expect(page.locator('#after')).toBeFocused();
    await expect(page.locator('#grid [role="grid"]')).not.toHaveAttribute('aria-activedescendant');
    await page.locator('#grid [role="grid"]').focus();
    await expect(page.locator('#grid [role="grid"]')).toHaveAttribute(
        'aria-activedescendant',
        /cell-17-/,
    );
    await page.evaluate(() =>
        window.nextGridInteractionFixture.grid.setColumnVisibility('c1', false),
    );
    expect(
        await page.evaluate(() => {
            const focus = window.nextGridInteractionFixture.grid.getFocusPosition();
            return focus && focus.kind !== 'fullWidth' ? focus.colId : null;
        }),
    ).toBe('c2');
});

test('mixed explicit restore beats page pruning; rejected pin geometry leaves state, focus, scroll and events intact', async ({
    page,
}) => {
    const result = await page.evaluate(() => {
        const f = window.nextGridInteractionFixture;
        f.create({
            rows: 20,
            pinned: true,
            rowSelection: { mode: 'multiple' },
            cellSelection: { mode: 'range' },
        });
        f.grid.setRowSelected({ rowId: '10' }, true);
        const selection = f.grid.getSelectionState();
        f.grid.applyState({
            version: 4,
            pagination: { enabled: true, page: 0, pageSize: 3 },
            selection,
        });
        const selected = f.grid.getSelectionState().rowIds;
        f.grid.setFocusedCell({ row: { displayIndex: 1 }, colId: 'c0' });
        const state = f.grid.getState();
        const focus = f.grid.getFocusPosition();
        const viewport = document.querySelector<HTMLElement>('#grid .grid-body-viewport')!;
        const scroll = [viewport.scrollTop, viewport.scrollLeft];
        const events = f.stats.events.length;
        let error = '';
        try {
            f.grid.applyState({
                ...state,
                sort: [{ colId: 'c0', direction: 'asc' }],
                columns: {
                    ...state.columns,
                    columns: state.columns.columns.map((column) =>
                        column.colId === 'c0' ? { ...column, width: 10_000 } : column,
                    ),
                },
            });
        } catch (cause) {
            error = (cause as Error).message;
        }
        return {
            selected,
            error,
            stateEqual: JSON.stringify(f.grid.getState()) === JSON.stringify(state),
            focusEqual: JSON.stringify(f.grid.getFocusPosition()) === JSON.stringify(focus),
            scrollEqual:
                JSON.stringify([viewport.scrollTop, viewport.scrollLeft]) ===
                JSON.stringify(scroll),
            events: f.stats.events.slice(events),
        };
    });
    expect(result.selected).toEqual(['10']);
    expect(result.error).toMatch(/pin|center/i);
    expect(result.stateEqual && result.focusEqual && result.scrollEqual).toBe(true);
    expect(result.events).toEqual([]);
});

for (const generated of ['index', 'uuid'] as const) {
    test(`generated ${generated} selection is live only; saved restore is empty and refresh resets focus`, async ({
        page,
    }) => {
        await page.evaluate(
            (generated) =>
                window.nextGridInteractionFixture.create({
                    generated,
                    rows: 20,
                    rowSelection: { mode: 'multiple' },
                    cellSelection: { mode: 'range' },
                }),
            generated,
        );
        await page
            .locator('#grid .grid-row[data-row-index="1"] .grid-cell[data-column-id="c0"]')
            .click();
        const result = await page.evaluate(() => {
            const f = window.nextGridInteractionFixture;
            const live = f.grid.getSelectionState();
            const saved = f.grid.getState();
            f.grid.clearSelection();
            f.grid.applySelectionState(live);
            const restored = f.grid.getSelectionState();
            f.grid.refreshRows();
            return {
                live,
                saved,
                restored,
                focus: f.grid.getFocusPosition(),
                after: f.grid.getSelectionState(),
            };
        });
        expect(result.restored).toEqual(result.live);
        if (result.saved.selection.version === 3) throw new Error('Expected source selection');
        expect(result.saved.selection.rowIds).toEqual([]);
        expect(result.saved.selection.ranges).toEqual([]);
        expect(result.after.rowIds).toEqual([]);
        expect(result.after.ranges).toEqual([]);
        expect(result.focus).toBeNull();
    });
}

test('constructor v3 selection restores without taking focus and rejected selection publishes no owned grid', async ({
    page,
}) => {
    await page.locator('#after').focus();
    const result = await page.evaluate(() => {
        const f = window.nextGridInteractionFixture;
        const selection = {
            version: 1 as const,
            rowIdentity: { kind: 'stable' as const },
            rowIds: ['2'],
            ranges: [],
        };
        f.create({
            rows: 20,
            rowSelection: { mode: 'multiple', showCheckbox: true },
            initialState: { version: 3, selection },
        });
        return f.grid.getSelectionState();
    });
    expect(result.rowIds).toEqual(['2']);
    await expect(page.locator('#after')).toBeFocused();
    const error = await page.evaluate(() => {
        const f = window.nextGridInteractionFixture;
        try {
            f.create({
                rows: 20,
                rowSelection: { mode: 'multiple' },
                initialState: {
                    version: 3,
                    selection: {
                        version: 1,
                        rowIdentity: { kind: 'stable' },
                        rowIds: ['unknown'],
                        ranges: [],
                    },
                },
            });
            return '';
        } catch (cause) {
            return (cause as Error).message;
        }
    });
    expect(error).toMatch(/unknown selected row/i);
    await expect(page.locator('#grid [role="grid"]')).toHaveCount(0);
});
