import { expect, test } from '@playwright/test';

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
]) {
    test(`WP5 supplied regions share source acceptance and retire for ${mode}`, async ({
        page,
    }) => {
        await page.goto(`/pinned-row-layout.html?mode=${mode}&noid=1`);
        await expect(page.locator('#status')).toHaveText('ready');
        await expect(page.locator('.grid-pinned-rows-top [role=row]')).toHaveCount(1);
        await expect(page.locator('.grid-pinned-rows-bottom [role=row]')).toHaveCount(1);
        await expect(page.locator('.grid-pinned-rows-top [data-column-id=value]')).toHaveText(
            'Value 101',
        );
        const before = await page.evaluate(async () => {
            const { grid, stats } = await import('./pinned-row-layout.ts');
            return {
                count:
                    grid.getHierarchyCounts()?.visibleNodes ??
                    document.querySelector('[role=grid]')!.getAttribute('aria-rowcount'),
                reads: stats.reads,
                events: stats.events.length,
                rows: document.querySelectorAll('.grid-row').length,
                cells: document.querySelectorAll('.grid-cell').length,
                y: document.querySelector('.grid-pinned-rows-top')!.getBoundingClientRect().y,
            };
        });
        await page.locator('.grid-body-viewport').evaluate((element) => {
            element.scrollTop = 500;
            element.scrollLeft = 200;
        });
        await expect
            .poll(() =>
                page
                    .locator('.grid-pinned-rows-center-content')
                    .first()
                    .evaluate((element) => (element as HTMLElement).style.transform),
            )
            .toContain('-200');
        const after = await page.evaluate(async () => {
            const { grid, stats } = await import('./pinned-row-layout.ts');
            return {
                count:
                    grid.getHierarchyCounts()?.visibleNodes ??
                    document.querySelector('[role=grid]')!.getAttribute('aria-rowcount'),
                reads: stats.reads,
                events: stats.events.length,
                rows: document.querySelectorAll('.grid-row').length,
                cells: document.querySelectorAll('.grid-cell').length,
                y: document.querySelector('.grid-pinned-rows-top')!.getBoundingClientRect().y,
            };
        });
        expect(after.y).toBe(before.y);
        expect(after.count).toBe(before.count);
        expect(after.events).toBe(before.events);
        expect(after.rows).toBe(before.rows);
        expect(after.cells).toBe(before.cells);
        expect(after.reads).toBeLessThan(3000);
        await expect(page.locator('.grid-pinned-rows [data-source-index]')).toHaveCount(0);
        await expect(page.locator('.grid-pinned-rows input[type=checkbox]')).toHaveCount(0);
        const result = await page.evaluate(async () => {
            const { grid, stats } = await import('./pinned-row-layout.ts');
            grid.clearPinnedRows();
            if (grid.getPinnedRows('top').length || grid.getPinnedRows('bottom').length)
                throw new Error('Clear must publish before destroy');
            grid.destroy();
            grid.destroy();
            return stats;
        });
        expect(result.errors).toEqual([]);
        expect(result.destroys).toBe(result.mounts);
        await expect(page.locator('.grid-pinned-rows')).toHaveCount(0);
    });
}

for (const rtl of [false, true])
    test(`WP5 qualified focus controls, state and recovery (${rtl ? 'rtl' : 'ltr'})`, async ({
        page,
    }) => {
        await page.goto(`/pinned-row-layout.html?${rtl ? 'rtl=1' : ''}`);
        const root = page.getByRole('grid', { name: 'Pinned row admission' });
        await expect(page.locator('.grid-pinned-rows-bottom [role=row]')).toHaveCount(1);
        const focused = await page.evaluate(async () => {
            const { grid } = await import('./pinned-row-layout.ts');
            return grid.setFocusedRegionCell(
                { kind: 'pinned', region: 'bottom', id: 'same' },
                'team',
            );
        });
        expect(focused).toBe(true);
        await root.press('F2');
        await expect(
            page.getByRole('button', { name: 'Bottom control', exact: true }),
        ).toBeFocused();
        await page.keyboard.press('Escape');
        await expect(root).toBeFocused();
        const result = await page.evaluate(async () => {
            const { grid } = await import('./pinned-row-layout.ts');
            const state = grid.getState();
            const text = grid.getClipboardText();
            const mutation = grid.pasteFromText('overwrite');
            grid.clearPinnedRows();
            grid.applyState(state);
            return {
                text,
                mutation,
                focus: grid.getFocusPosition(),
                state: JSON.stringify(state),
                top: grid.getPinnedRows('top'),
            };
        });
        expect(result.text).toBe('Bottom control');
        expect(result.mutation?.status).toBe('readonly');
        expect(result.top).toEqual([]);
        expect(result.focus).toBeNull();
        expect(result.state).not.toContain('Bottom control');
        await page.evaluate(async () => {
            const { grid } = await import('./pinned-row-layout.ts');
            grid.setPinnedRows(
                'top',
                Array.from({ length: 8 }, (_, i) => ({
                    id: `t${i}`,
                    data: { id: `t${i}`, team: 'Top', value: i },
                })),
            );
            document.querySelector<HTMLElement>('#grid')!.style.height = '145px';
            document.querySelector<HTMLElement>('#grid')!.style.width = '190px';
        });
        await expect(
            page.getByRole('button', { name: 'Clear pinned rows', exact: true }),
        ).toBeVisible();
        await expect(
            page.getByRole('button', { name: 'Unpin all columns', exact: true }),
        ).toBeVisible();
        await page.getByRole('button', { name: 'Clear pinned rows', exact: true }).click();
        await expect(page.locator('.grid-pinned-rows [role=row]')).toHaveCount(0);
        await expect(
            page.getByRole('button', { name: 'Unpin all columns', exact: true }),
        ).toBeVisible();
    });

test('WP5 complete totals copy/move, late capacity rejection and source refresh', async ({
    page,
}) => {
    await page.goto('/pinned-row-layout.html?mode=grouped');
    await expect(page.locator('.grid-pinned-rows-bottom [role=row]')).toHaveCount(1);
    const result = await page.evaluate(async () => {
        const { grid, stats } = await import('./pinned-row-layout.ts');
        const count = grid.getHierarchyCounts()!.visibleNodes;
        grid.setPinnedTotals({ group: 'bottom', grand: 'bottom', placement: 'copy' });
        const copy = grid.getHierarchyCounts()!.visibleNodes;
        grid.setPinnedTotals({ group: 'bottom', grand: 'bottom', placement: 'move' });
        const move = grid.getHierarchyCounts()!.visibleNodes,
            state = grid.getState(),
            events = stats.events.length;
        let rejected = false;
        try {
            grid.setPinnedRows(
                'bottom',
                Array.from({ length: 100 }, (_, i) => ({
                    id: `b${i}`,
                    data: { id: `b${i}`, team: 'Bottom', value: i },
                })),
            );
        } catch {
            rejected = true;
        }
        const unchanged =
            JSON.stringify(state) === JSON.stringify(grid.getState()) &&
            events === stats.events.length;
        grid.clearPinnedRows();
        grid.refreshRows();
        return {
            count,
            copy,
            move,
            rejected,
            unchanged,
            restored: grid.getHierarchyCounts()!.visibleNodes,
            errors: stats.errors,
        };
    });
    expect(result.copy).toBe(result.count);
    expect(result.move).toBe(result.count - 3);
    expect(result.rejected).toBe(true);
    expect(result.unchanged).toBe(true);
    expect(result.restored).toBe(result.count);
    expect(result.errors).toEqual([]);
});

test('WP5 empty/all-hidden semantics, fractional reset, columns and reveal', async ({ page }) => {
    await page.goto('/pinned-row-layout.html?empty=1');
    const top = page.locator('.grid-pinned-rows-top');
    await expect(top.locator('[role=row]')).toHaveCount(1);
    expect((await top.boundingBox())!.height).toBe(13.5);
    const before = await page.evaluate(async () => {
        const { grid, stats } = await import('./pinned-row-layout.ts');
        const events = stats.events.length;
        grid.resetRowHeights();
        grid.setColumnWidth('team', 800);
        grid.moveColumn('team', 0);
        grid.setColumnVisibility('id', false);
        grid.setColumnVisibility('value', false);
        grid.setColumnVisibility('team', false);
        return { events, after: stats.events.length };
    });
    expect(before.after).toBe(before.events);
    await expect(page.locator('.grid-pinned-rows [role=row]')).toHaveCount(0);
    await page.evaluate(async () => {
        const { grid } = await import('./pinned-row-layout.ts');
        document.querySelector<HTMLElement>('#grid')!.style.display = 'none';
        grid.setColumnVisibility('team', true);
    });
    await page.evaluate(() => {
        document.querySelector<HTMLElement>('#grid')!.style.display = '';
    });
    await expect(top.locator('[role=row]')).toHaveCount(1);
    const semantics = await page.evaluate(() => {
        const root = document.querySelector('[role=grid]')!;
        const ids = [...root.querySelectorAll('[id]')].map((element) => element.id);
        return {
            ids,
            count: root.getAttribute('aria-rowcount'),
            groups: [...root.children].map((element) => element.className),
        };
    });
    expect(new Set(semantics.ids).size).toBe(semantics.ids.length);
    expect(semantics.count).toBe('3');
    expect(semantics.groups.indexOf('grid-pinned-rows grid-pinned-rows-top')).toBeLessThan(
        semantics.groups.indexOf('grid-body-wrapper'),
    );
});

test('WP5 100-per-region stress obeys actual parent pool bound and atomic 101 refusal', async ({
    page,
}) => {
    await page.goto('/pinned-row-layout.html');
    await expect(page.locator('.grid-pinned-rows-top [role=row]')).toHaveCount(1);
    await page.evaluate(() => {
        document.querySelector<HTMLElement>('#grid')!.style.height = '7000px';
    });
    await expect
        .poll(() => page.locator('.grid-body-viewport').evaluate((element) => element.clientHeight))
        .toBeGreaterThan(6500);
    const result = await page.evaluate(async () => {
        const { grid, stats } = await import('./pinned-row-layout.ts');
        const rows = Array.from({ length: 100 }, (_, i) => ({
            id: `p${i}`,
            data: { id: `p${i}`, team: 'Pinned', value: i },
        }));
        grid.setPinnedRows('top', rows);
        grid.setPinnedRows('bottom', rows);
        const events = stats.events.length;
        let message = '';
        try {
            grid.setPinnedRows('bottom', [...rows, { id: 'overflow', data: rows[0].data }]);
        } catch (error) {
            message = String(error);
        }
        return {
            message,
            top: grid.getPinnedRows('top').length,
            bottom: grid.getPinnedRows('bottom').length,
            sameEvents: events === stats.events.length,
        };
    });
    expect(result.top).toBe(100);
    expect(result.bottom).toBe(100);
    expect(result.message).toMatch(/100|limit/i);
    expect(result.sameEvents).toBe(true);
    await expect(page.locator('.grid-pinned-rows [role=row]')).toHaveCount(200);
    const pool = await page.evaluate(() => ({
        cells: document.querySelectorAll('.grid-cell').length,
        logical: document.querySelectorAll('.grid-row[data-pinned-region]').length,
    }));
    // Retained body capacity includes the tall pre-pin viewport at minHeight8,
    // not merely its60 source rows. Pins share that parent budget.
    const bodyCeiling = Math.ceil(7000 / 8) + 2 * 8 + 1;
    expect(pool.logical).toBeLessThanOrEqual(200 * 3);
    expect(pool.cells).toBeLessThanOrEqual((200 + bodyCeiling) * 3);
    expect(200 + bodyCeiling).toBeLessThanOrEqual(4096);
    expect((200 + bodyCeiling) * 3).toBeLessThanOrEqual(262144);
    await page.evaluate(async () => {
        const { grid } = await import('./pinned-row-layout.ts');
        grid.clearPinnedRows();
    });
    await expect(page.locator('.grid-pinned-rows [role=row]')).toHaveCount(0);
});

test('WP5 content corrections retain region pixels and owned controls retire safely', async ({
    page,
}) => {
    await page.goto('/pinned-row-layout.html?content=1');
    const bottom = page.locator('.grid-pinned-rows-bottom');
    await expect(bottom.locator('[role=row]')).toHaveCount(1);
    const y = (await bottom.boundingBox())!.y;
    await page.evaluate(async () => {
        (await import('./pinned-row-layout.ts')).grid.setDetailExpanded({ rowId: 'r0' }, true);
    });
    await expect(page.getByText('Detail content', { exact: true })).toBeVisible();
    await expect(page.getByText('Full width master', { exact: true })).toBeVisible();
    expect((await bottom.boundingBox())!.y).toBe(y);
    await page.evaluate(async () => {
        (await import('./pinned-row-layout.ts')).grid.setFocusedRegionCell(
            { kind: 'pinned', region: 'bottom', id: 'same' },
            'team',
        );
    });
    const root = page.getByRole('grid', { name: 'Pinned row admission' });
    await root.press('F2');
    await expect(page.getByRole('button', { name: 'Bottom control' })).toBeFocused();
    await page.evaluate(async () => {
        (await import('./pinned-row-layout.ts')).grid.clearPinnedRows();
    });
    await expect(page.locator('.grid-pinned-rows [role=row]')).toHaveCount(0);
    await expect(root).toBeFocused();
    expect(
        await page.evaluate(async () => (await import('./pinned-row-layout.ts')).stats.errors),
    ).toEqual([]);
});

test('WP5 accepted presentation repair never replays pin events or data', async ({ page }) => {
    await page.goto('/pinned-row-layout.html');
    await expect(page.locator('.grid-pinned-rows-top [role=row]')).toHaveCount(1);
    const before = await page.evaluate(async () => {
        const { grid, stats, failNextSurfaceCommit } = await import('./pinned-row-layout.ts');
        const events = stats.events.length;
        failNextSurfaceCommit();
        grid.setPinnedRows('top', [
            { id: 'next', data: { id: 'next', team: 'Repaired control', value: 303 } },
        ]);
        return { events, accepted: grid.getPinnedRows('top')[0].id };
    });
    expect(before.accepted).toBe('next');
    await expect(page.getByRole('button', { name: 'Repaired control', exact: true })).toBeVisible();
    const after = await page.evaluate(async () => {
        const { grid, stats } = await import('./pinned-row-layout.ts');
        return {
            events: stats.events.length,
            id: grid.getPinnedRows('top')[0].id,
            errors: stats.errors,
        };
    });
    expect(after.id).toBe('next');
    expect(after.events).toBe(before.events + 1);
    expect(after.errors.filter((message) => message.includes('WP5 injected')).length).toBe(1);
});

test('WP5 pin-only updates invalidate blocked preparation even with unchanged hidden geometry', async ({
    page,
}) => {
    await page.goto('/pinned-row-layout.html');
    await expect(page.locator('.grid-pinned-rows-top [role=row]')).toHaveCount(1);
    await page.evaluate(() => {
        document.querySelector<HTMLElement>('#grid')!.style.display = 'none';
    });
    const result = await page.evaluate(async () => {
        const { grid } = await import('./pinned-row-layout.ts');
        const getKey = Reflect.get(grid, 'getPresentationInvalidationKey') as () => string;
        const before = getKey();
        grid.clearPinnedRows();
        return {
            before,
            after: getKey(),
            count: grid.getPinnedRows('top').length + grid.getPinnedRows('bottom').length,
        };
    });
    expect(result.count).toBe(0);
    expect(result.after).not.toBe(result.before);
});

test('WP5 four-effective-pin composition uses the approved pool reserve and synthetic copy', async ({
    page,
}) => {
    await page.goto('/pinned-row-layout.html?mode=grouped');
    await expect(page.locator('.grid-pinned-rows-bottom [role=row]')).toHaveCount(1);
    await page.evaluate(async () => {
        const { grid } = await import('./pinned-row-layout.ts');
        grid.addEventListener('pinnedRowsChanged', (event) => {
            const grand = event.pinnedRows.bottom.find((row) => row.kind === 'pinnedTotal');
            if (grand) Reflect.set(window, 'wp5GrandAddress', grand);
        });
        grid.setQuickFilter('North');
        grid.setPinnedTotals({ group: 'top', grand: 'bottom', placement: 'copy' });
    });
    await expect(page.locator('.grid-pinned-rows [role=row]')).toHaveCount(4);
    const copy = await page.evaluate(async () => {
        const { grid, stats } = await import('./pinned-row-layout.ts');
        const address = Reflect.get(
            window,
            'wp5GrandAddress',
        ) as import('../../src').RegionTotalAddress;
        const focused = grid.setFocusedRegionCell(address, 'value', { focusDom: false });
        return {
            count: grid.getHierarchyCounts()!.visibleNodes,
            focused,
            text: grid.getClipboardText({ raw: true }),
            mounts: stats.mounts,
            errors: stats.errors,
            rows: document.querySelectorAll('.grid-row').length,
            cells: document.querySelectorAll('.grid-cell').length,
        };
    });
    expect(copy.count).toBe(33);
    expect(copy.focused).toBe(true);
    expect(copy.text).toBe('870');
    expect(copy.mounts).toBe(2);
    expect(copy.errors).toEqual([]);
    // Functional reserve check, not a timed/heap capture of the100k P fixture.
    const reservedRows = Math.ceil(450 / 8) + 2 * 8 + 1 + 4;
    expect(copy.rows).toBeLessThanOrEqual(reservedRows * 3);
    expect(copy.cells).toBeLessThanOrEqual(reservedRows * 14);
    const move = await page.evaluate(async () => {
        const { grid } = await import('./pinned-row-layout.ts');
        grid.setPinnedTotals({ group: 'top', grand: 'bottom', placement: 'move' });
        return grid.getHierarchyCounts()!.visibleNodes;
    });
    expect(move).toBe(31);
    await expect(page.locator('.grid-pinned-rows [role=row]')).toHaveCount(4);
    await page.evaluate(async () => {
        (await import('./pinned-row-layout.ts')).grid.clearPinnedRows();
    });
    await expect(page.locator('.grid-pinned-rows [role=row]')).toHaveCount(0);
});
