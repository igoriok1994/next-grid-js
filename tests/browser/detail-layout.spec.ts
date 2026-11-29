import { expect, test } from '@playwright/test';
import type { DetailMode } from './harness/detail-layout';

for (const mode of [
    'flat',
    'grouped',
    'path',
    'nested',
    'direct',
    'infinite',
    'serverSide',
    'viewport',
    'server-grouped',
] satisfies DetailMode[]) {
    test(`WP4 measured real masters restore and release for ${mode}`, async ({ page }) => {
        await page.goto(`/detail-layout.html?mode=${mode}&dark=1`);
        await expect(page.locator('#status')).toHaveText('ready');
        const first = mode === 'grouped' || mode === 'path' || mode === 'server-grouped' ? 1 : 0;
        const toggle = page.locator(`.grid-detail-toggle[data-row-index="${first}"]:not([hidden])`);
        await expect(toggle).toBeVisible();
        const parent = page.locator('[role="grid"], [role="treegrid"]').first();
        const counts = await parent.getAttribute('aria-rowcount');
        await toggle.click();
        const region = page.getByRole('region').first();
        await expect(region.locator('[data-master]')).toBeVisible();
        await expect
            .poll(async () => region.evaluate((element) => element.getBoundingClientRect().height))
            .toBeLessThan(80);
        await region.getByRole('button', { name: 'Grow details' }).click();
        await expect
            .poll(async () => region.evaluate((element) => element.getBoundingClientRect().height))
            .toBeGreaterThanOrEqual(124);
        await expect(parent).toHaveAttribute('aria-rowcount', counts!);
        await page.locator('#save').click();
        await toggle.click();
        await expect(page.getByRole('region')).toHaveCount(0);
        await page.locator('#restore').click();
        const restored = await page.evaluate(async () => {
            const { grid, stats } = await import('./detail-layout.ts');
            return {
                details: grid.getDetailState(),
                errors: stats.errors,
                events: stats.events,
                factories: stats.factories,
            };
        });
        expect(restored.details.expanded, JSON.stringify(restored)).toHaveLength(1);
        await expect(region.locator('[data-master]'), JSON.stringify(restored)).toBeVisible();
        const errors = await page.evaluate(
            async () => (await import('./detail-layout.ts')).stats.errors,
        );
        expect(errors).toEqual([]);
        await page.locator('#destroy').click();
        const stats = await page.evaluate(async () => (await import('./detail-layout.ts')).stats);
        expect(stats.disposed).toBe(stats.mounted);
        expect(stats.reads).toBeLessThan(3000);
    });
}

test('WP4 viewport measured demand settles at 100k without retained-content churn', async ({
    page,
}) => {
    await page.goto('/detail-layout.html?mode=viewport');
    const toggle = page.locator('.grid-detail-toggle[data-row-index="0"]:not([hidden])');
    await toggle.click();
    await expect(page.locator('[data-master="r0"]')).toBeVisible();
    await expect
        .poll(async () =>
            page.getByRole('region').evaluate((element) => element.getBoundingClientRect().height),
        )
        .toBeLessThan(80);
    const first = await page.evaluate(async () => ({
        ...(await import('./detail-layout.ts')).stats,
    }));
    await page.waitForTimeout(250);
    const second = await page.evaluate(async () => ({
        ...(await import('./detail-layout.ts')).stats,
    }));
    expect(second.frames - first.frames).toBeLessThan(8);
    expect(second.factories - first.factories).toBeLessThanOrEqual(1);
    expect(second.requests - first.requests).toBeLessThan(4);
    expect(second.errors).toEqual([]);
});

test('WP4 dependency: native measured full-width viewport controls settle at 100k', async ({
    page,
}) => {
    await page.goto('/detail-layout.html?mode=viewport&fullwidth=1');
    const expand = page.getByRole('button', { name: 'Expand master', exact: true });
    await expect(expand).toBeVisible();
    const shell = page.locator('.grid-row-content-shell').filter({ hasText: 'Master r2' }).first();
    await expect
        .poll(async () => shell.evaluate((element) => element.getBoundingClientRect().height))
        .toBeLessThan(80);
    const initialHeight = await shell.evaluate((element) => element.getBoundingClientRect().height);
    await expand.click();
    const collapse = page.getByRole('button', { name: 'Collapse master', exact: true });
    await expect(collapse).toBeVisible();
    await expect
        .poll(async () => shell.evaluate((element) => element.getBoundingClientRect().height))
        .toBeGreaterThanOrEqual(initialHeight + 47.5);
    await collapse.click();
    await expect(expand).toBeVisible();
    await expect
        .poll(async () =>
            Math.abs(
                (await shell.evaluate((element) => element.getBoundingClientRect().height)) -
                    initialHeight,
            ),
        )
        .toBeLessThan(0.5);
    const first = await page.evaluate(async () => ({
        ...(await import('./detail-layout.ts')).stats,
    }));
    await page.waitForTimeout(250);
    const second = await page.evaluate(async () => ({
        ...(await import('./detail-layout.ts')).stats,
    }));
    expect(second.frames - first.frames).toBeLessThan(8);
    expect(second.requests - first.requests).toBeLessThan(4);
    expect(second.fullWidthUpdates).toBeGreaterThan(0);
    expect(second.errors).toEqual([]);
});

test('WP4 nested child owns edit keys and collapse returns focus before disposal', async ({
    page,
}) => {
    await page.goto('/detail-layout.html?child=1&rtl=1');
    const toggle = page.locator('.grid-detail-toggle[data-row-index="0"]:not([hidden])');
    await toggle.click();
    const child = page.getByRole('grid', { name: 'Detail child' });
    await expect(child).toBeVisible();
    const before = await page.evaluate(async () =>
        (await import('./detail-layout.ts')).grid.getSelectionState(),
    );
    await child.focus();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('F2');
    const editor = child.locator('input').first();
    await expect(editor).toBeVisible();
    await editor.fill('Updated child');
    await page.keyboard.press('Enter');
    const after = await page.evaluate(async () =>
        (await import('./detail-layout.ts')).grid.getSelectionState(),
    );
    expect(after).toEqual(before);
    await child.focus();
    await page.evaluate(async () =>
        (await import('./detail-layout.ts')).grid.setDetailExpanded({ rowId: 'r0' }, false),
    );
    await expect(toggle).toBeFocused();
    await expect(child).toHaveCount(0);
    expect(
        await page.evaluate(async () => (await import('./detail-layout.ts')).stats.childDisposed),
    ).toBe(1);
});

test('a nested child grid owns its body menu, and detail content keeps the native menu', async ({
    page,
}) => {
    await page.goto('/detail-layout.html?child=1&bodymenu=1');
    await page.locator('.grid-detail-toggle[data-row-index="0"]:not([hidden])').click();
    const child = page.getByRole('grid', { name: 'Detail child' });
    await expect(child).toBeVisible();
    await child.locator('.grid-row[data-row-index="1"] .grid-cell[data-column-id="id"]').click({
        button: 'right',
    });
    await expect(page.getByRole('menuitem', { name: 'child action' })).toBeVisible();
    await expect(page.getByRole('menuitem', { name: 'parent action' })).toHaveCount(0);
    const menus = (): Promise<readonly string[]> =>
        page.evaluate(async () => (await import('./detail-layout.ts')).stats.menus);
    expect(await menus()).toEqual([
        expect.stringMatching(/^child:.*"displayIndex":1.*"colId":"id"/),
    ]);
    await page.keyboard.press('Escape');
    // Text that the application renders in the detail row is not a grid cell.
    const prevented = await page.evaluate(() => {
        const text = [...document.querySelectorAll('section[data-master] > span')][0]!;
        const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
        text.dispatchEvent(event);
        return event.defaultPrevented;
    });
    expect(prevented).toBe(false);
    expect(await menus()).toHaveLength(1);
    await page
        .getByRole('grid', { name: 'Detail parent' })
        .locator('.grid-row[data-row-index="0"] .grid-cell[data-column-id="team"]')
        // The column is wider than the viewport; click its visible start so nothing scrolls.
        .click({ button: 'right', position: { x: 20, y: 10 } });
    await expect(page.getByRole('menuitem', { name: 'parent action' })).toBeVisible();
});

test('WP4 ignored-abort async result after collapse is disposed without adoption', async ({
    page,
}) => {
    await page.goto('/detail-layout.html?pending=1');
    const toggle = page.locator('.grid-detail-toggle[data-row-index="0"]:not([hidden])');
    await toggle.click();
    await expect(page.getByRole('region')).toHaveText('Loading details...');
    await toggle.click();
    await page.locator('#resolve').click();
    await expect
        .poll(async () =>
            page.evaluate(async () => (await import('./detail-layout.ts')).stats.disposed),
        )
        .toBe(1);
    await expect(page.getByRole('region')).toHaveCount(0);
    expect(
        await page.evaluate(async () => (await import('./detail-layout.ts')).stats.errors),
    ).toEqual([]);
});

test('WP4 full-width master and measured detail retain separate reset and content ownership', async ({
    page,
}) => {
    await page.goto('/detail-layout.html?fullwidth=1');
    const toggle = page.locator('.grid-detail-toggle[data-row-index="2"]');
    await toggle.click();
    const region = page.getByRole('region', { name: 'Details for row 3' });
    await expect(region.locator('[data-master="r2"]')).toBeVisible();
    await expect
        .poll(async () => region.evaluate((element) => element.getBoundingClientRect().height))
        .toBeLessThan(80);
    await region.getByRole('button', { name: 'Grow details' }).click();
    await expect
        .poll(async () => region.evaluate((element) => element.getBoundingClientRect().height))
        .toBeGreaterThanOrEqual(124);
    const before = await page.evaluate(async () => ({
        ...(await import('./detail-layout.ts')).stats,
    }));
    await page.evaluate(async () =>
        (await import('./detail-layout.ts')).grid.resetRowHeights([{ rowId: 'r2' }]),
    );
    await expect
        .poll(async () => region.evaluate((element) => element.getBoundingClientRect().height))
        .toBeGreaterThanOrEqual(124);
    const after = await page.evaluate(async () => ({
        ...(await import('./detail-layout.ts')).stats,
    }));
    expect(after.events).toEqual(before.events);
    expect(after.factories).toBe(before.factories);
    expect(after.errors).toEqual([]);
});

test('WP4 no-ID hidden masters retain only epoch-qualified state and refresh retires it', async ({
    page,
}) => {
    await page.goto('/detail-layout.html?noid=1');
    await page.locator('.grid-detail-toggle[data-row-index="0"]:not([hidden])').click();
    await expect(page.locator('[data-master="r0"]')).toBeVisible();
    const saved = await page.evaluate(async () => {
        const { grid } = await import('./detail-layout.ts');
        const state = grid.getState();
        grid.setQuickFilter('r1');
        return state;
    });
    await expect(page.getByRole('region')).toHaveCount(0);
    expect(saved.details.expanded[0]).toMatchObject({ kind: 'source', sourceIndex: 0 });
    await page.evaluate(
        async (state) => (await import('./detail-layout.ts')).grid.applyState(state),
        saved,
    );
    await expect(page.locator('[data-master="r0"]')).toBeVisible();
    await page.evaluate(async () => (await import('./detail-layout.ts')).grid.refreshRows());
    await expect(page.getByRole('region')).toHaveCount(0);
    expect(
        await page.evaluate(
            async () => (await import('./detail-layout.ts')).grid.getDetailState().expanded,
        ),
    ).toEqual([]);
});

test('WP4 unavailable source masters reject without callbacks or requests', async ({ page }) => {
    await page.goto('/detail-layout.html?mode=infinite');
    await expect(
        page.locator('.grid-detail-toggle[data-row-index="0"]:not([hidden])'),
    ).toBeVisible();
    const result = await page.evaluate(async () => {
        const { grid, stats } = await import('./detail-layout.ts');
        const before = {
            callbacks: stats.classified,
            requests: stats.requests,
            state: grid.getState(),
        };
        let rejected = false;
        try {
            grid.setDetailExpanded({ displayIndex: 99_999 }, true);
        } catch {
            rejected = true;
        }
        return {
            rejected,
            callbacks: stats.classified - before.callbacks,
            requests: stats.requests - before.requests,
            unchanged: JSON.stringify(before.state) === JSON.stringify(grid.getState()),
        };
    });
    expect(result).toEqual({ rejected: true, callbacks: 0, requests: 0, unchanged: true });
});

test('WP4 replacement with equal IDs retires pending content owner before late resolution', async ({
    page,
}) => {
    await page.goto('/detail-layout.html?pending=1');
    await page.locator('.grid-detail-toggle[data-row-index="0"]:not([hidden])').click();
    await page.evaluate(async () =>
        (await import('./detail-layout.ts')).grid.setRowData([
            { id: 'r0', team: 'Updated', value: 999 },
        ]),
    );
    await expect
        .poll(async () =>
            page.evaluate(async () => (await import('./detail-layout.ts')).stats.factories),
        )
        .toBe(2);
    await page.locator('#resolve').click();
    await expect(page.locator('[data-master="r0"][data-value="999"]')).toBeVisible();
    await expect(page.locator('[data-master="r0"][data-value="0"]')).toHaveCount(0);
    await expect
        .poll(async () =>
            page.evaluate(async () => (await import('./detail-layout.ts')).stats.disposed),
        )
        .toBe(1);
    await page.locator('#destroy').click();
    expect(
        await page.evaluate(async () => (await import('./detail-layout.ts')).stats.disposed),
    ).toBe(2);
});

test('WP4 detail is absent from clipboard/ranges while master editing remains enabled', async ({
    page,
}) => {
    await page.goto('/detail-layout.html');
    await page.locator('.grid-detail-toggle[data-row-index="0"]:not([hidden])').click();
    await expect(page.locator('[data-master="r0"]')).toBeVisible();
    const result = await page.evaluate(async () => {
        const { grid } = await import('./detail-layout.ts');
        grid.setRowSelected({ rowId: 'r0' }, true);
        grid.setCellRange(
            { row: { rowId: 'r0' }, colId: 'team' },
            { row: { rowId: 'r1' }, colId: 'team' },
        );
        const copy = grid.getClipboardText({ raw: true });
        const editing = grid.startEditing({ row: { rowId: 'r0' }, colId: 'team' });
        const mutation = grid.commitEditing('Updated team');
        return {
            copy,
            editing,
            changed: mutation?.status,
            selected: grid.isRowSelected({ rowId: 'r0' }),
            expanded: grid.getDetailState().expanded.length,
        };
    });
    expect(result.copy?.split(/\r?\n/)).toEqual(['North', 'South']);
    expect(result.editing).toBe(true);
    expect(result.changed).toBe('applied');
    expect(result.selected).toBe(true);
    expect(result.expanded).toBe(1);
});

test('WP4 measured correction cap holds and explicit reset recovers', async ({ page }) => {
    await page.goto('/detail-layout.html');
    await page.locator('.grid-detail-toggle[data-row-index="0"]:not([hidden])').click();
    const region = page.getByRole('region').first();
    const content = region.locator('[data-master]');
    await expect
        .poll(async () => region.evaluate((element) => element.getBoundingClientRect().height))
        .toBeLessThan(80);
    for (const height of [124, 168]) {
        await content.evaluate((element, height) => {
            (element as HTMLElement).style.height = `${height}px`;
        }, height);
        await expect
            .poll(async () => region.evaluate((element) => element.getBoundingClientRect().height))
            .toBeGreaterThanOrEqual(height);
    }
    await content.evaluate((element) => {
        (element as HTMLElement).style.height = '220px';
    });
    await expect
        .poll(async () =>
            page.evaluate(async () => (await import('./detail-layout.ts')).stats.errors.length),
        )
        .toBe(1);
    expect(await region.evaluate((element) => element.getBoundingClientRect().height)).toBeLessThan(
        180,
    );
    const before = await page.evaluate(async () => ({
        ...(await import('./detail-layout.ts')).stats,
    }));
    await page.evaluate(async () =>
        (await import('./detail-layout.ts')).grid.resetRowHeights([{ rowId: 'r0' }]),
    );
    await expect
        .poll(async () => region.evaluate((element) => element.getBoundingClientRect().height))
        .toBeGreaterThanOrEqual(220);
    const after = await page.evaluate(async () => ({
        ...(await import('./detail-layout.ts')).stats,
    }));
    expect(after.factories).toBe(before.factories);
    expect(after.events).toEqual(before.events);
    expect(after.errors[0]).toContain('Detail height correction limit');
});

test('WP4 intrinsic detail responds to width/font/theme through the same mount', async ({
    page,
}) => {
    await page.goto('/detail-layout.html?intrinsic=1');
    await page.locator('.grid-detail-toggle[data-row-index="0"]:not([hidden])').click();
    const region = page.getByRole('region').first();
    await expect(region.locator('[data-master]')).toBeVisible();
    await expect
        .poll(async () =>
            region.evaluate((element) =>
                Math.abs(
                    element.getBoundingClientRect().height -
                        element.querySelector('[data-master]')!.getBoundingClientRect().height,
                ),
            ),
        )
        .toBeLessThan(3);
    const before = await region.evaluate((element) => element.getBoundingClientRect().height);
    await page.locator('#grid').evaluate((element) => {
        element.style.width = '460px';
    });
    await expect
        .poll(async () => region.evaluate((element) => element.getBoundingClientRect().height))
        .toBeGreaterThan(before);
    const narrow = await region.evaluate((element) => element.getBoundingClientRect().height);
    await region.locator('[data-master]').evaluate((element) => {
        (element as HTMLElement).style.fontSize = '20px';
    });
    await expect
        .poll(async () => region.evaluate((element) => element.getBoundingClientRect().height))
        .toBeGreaterThan(narrow);
    await page.locator('#grid').evaluate((element) => {
        element.classList.remove('next-grid-theme-light');
        element.classList.add('next-grid-theme-dark');
    });
    await expect
        .poll(async () =>
            region.evaluate((element) =>
                Math.abs(
                    element.getBoundingClientRect().height -
                        element.querySelector('[data-master]')!.getBoundingClientRect().height,
                ),
            ),
        )
        .toBeLessThan(3);
    const stats = await page.evaluate(async () => (await import('./detail-layout.ts')).stats);
    expect(stats.factories).toBe(1);
    expect(stats.errors).toEqual([]);
});

test('WP4 synthetic group address rejects before any master callback', async ({ page }) => {
    await page.goto('/detail-layout.html?mode=grouped');
    await expect(page.getByRole('button', { name: 'Collapse North', exact: true })).toBeVisible();
    const result = await page.evaluate(async () => {
        const { grid, stats } = await import('./detail-layout.ts');
        const key = grid.getDisplayedRowNode(0)!.key,
            before = stats.classified;
        let rejected = false;
        try {
            grid.setDetailExpanded({ kind: 'node', key }, true);
        } catch {
            rejected = true;
        }
        return {
            rejected,
            callbacks: stats.classified - before,
            expanded: grid.getDetailState().expanded.length,
        };
    });
    expect(result).toEqual({ rejected: true, callbacks: 0, expanded: 0 });
});
