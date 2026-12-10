import { expect, test, type Page } from '@playwright/test';

import type { SizingScenario } from './harness/runtime-sizing.ts';

async function open(page: Page, scenario: SizingScenario = {}, css?: string): Promise<void> {
    await page.goto('/runtime-sizing.html');
    await page.waitForFunction(() => window.sizingHarness !== undefined);
    if (css) await page.addStyleTag({ content: css });
    await create(page, scenario);
}

async function create(page: Page, scenario: SizingScenario): Promise<void> {
    await page.evaluate((options) => {
        window.sizingHarness.create(options);
    }, scenario);
    await page.locator(`#${scenario.target ?? 'main'} .grid-row[data-row-index="0"]`).waitFor();
    await frames(page);
}

/** Waits until the grid has painted the frames scheduled so far. */
async function frames(page: Page): Promise<void> {
    await page.evaluate(
        () =>
            new Promise<void>((resolve) =>
                requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
            ),
    );
}

/** The row under the top edge of the body viewport and where its top is relative to that edge. */
async function topRow(
    page: Page,
    target = 'main',
): Promise<{ index: number; offset: number; height: number }> {
    return page.evaluate((id) => {
        const viewport = document.querySelector<HTMLElement>(`#${id} .grid-body-viewport`)!;
        const edge = viewport.getBoundingClientRect().top;
        let best: { index: number; offset: number; height: number } | null = null;
        for (const row of viewport.querySelectorAll<HTMLElement>('.grid-row')) {
            if (row.style.display === 'none') continue;
            const rect = row.getBoundingClientRect();
            if (rect.height === 0 || rect.bottom <= edge + 0.5 || rect.top > edge + 0.5) continue;
            const index = Number(row.dataset.rowIndex);
            if (!best || index < best.index)
                best = { index, offset: rect.top - edge, height: rect.height };
        }
        if (!best) throw new Error('No row at the top of the viewport');
        return best;
    }, target);
}

async function rowHeight(page: Page, target = 'main'): Promise<number> {
    return page
        .locator(`#${target} .grid-row[data-row-index="0"]`)
        .evaluate((row) => row.getBoundingClientRect().height);
}

async function headerHeight(page: Page): Promise<number> {
    return page
        .locator('#main .grid-header-cell[data-column-id="name"]')
        .evaluate((cell) => cell.getBoundingClientRect().height);
}

test('uniform setRowHeight keeps the top row', async ({ page }) => {
    await open(page, { rows: 10_000 });
    await page.evaluate(() => {
        document.querySelector<HTMLElement>('#main .grid-body-viewport')!.scrollTop = 500 * 26 + 10;
    });
    await frames(page);
    expect(await topRow(page)).toEqual({ index: 500, offset: -10, height: 26 });
    await page.evaluate(() => window.sizingHarness.get().setRowHeight(40));
    await frames(page);
    const top = await topRow(page);
    expect(top.index).toBe(500);
    expect(top.height).toBe(40);
    expect(Math.abs(top.offset + Math.round((10 / 26) * 40))).toBeLessThanOrEqual(1);
    expect(await page.evaluate(() => window.sizingHarness.get().getRowHeight())).toBe(40);
});

test('a taller row near the end keeps the top row beyond the old canvas', async ({ page }) => {
    await open(page, { rows: 1_000 });
    await page.evaluate(() =>
        window.sizingHarness.get().ensureRowVisible({ displayIndex: 980 }, 'start'),
    );
    await frames(page);
    expect((await topRow(page)).index).toBe(980);
    // Row 980 at 40 px starts past the end of the 26 px canvas.
    await page.evaluate(() => window.sizingHarness.get().setRowHeight(40));
    await frames(page);
    expect((await topRow(page)).index).toBe(980);
});

test('deep scroll near the physical cap keeps the top row', async ({ page }) => {
    await open(page, { rows: 1_000_000 });
    await page.evaluate(() =>
        window.sizingHarness.get().ensureRowVisible({ displayIndex: 900_000 }, 'start'),
    );
    await frames(page);
    expect((await topRow(page)).index).toBe(900_000);
    await page.evaluate(() => window.sizingHarness.get().setRowHeight(18));
    await frames(page);
    const top = await topRow(page);
    expect(top.index).toBe(900_000);
    expect(top.height).toBe(18);
});

test('setRowHeight(null) returns to the token, then the default', async ({ page }) => {
    await open(page, {}, '.grid-container { --next-grid-row-height: 34px; }');
    expect(await rowHeight(page)).toBe(34);
    await page.evaluate(() => window.sizingHarness.get().setRowHeight(50));
    await frames(page);
    expect(await rowHeight(page)).toBe(50);
    await page.evaluate(() => window.sizingHarness.get().setRowHeight(null));
    await frames(page);
    expect(await rowHeight(page)).toBe(34);
    expect(await page.evaluate(() => window.sizingHarness.get().getRowHeight())).toBe(34);

    await open(page);
    await page.evaluate(() => window.sizingHarness.get().setRowHeight(50));
    await frames(page);
    await page.evaluate(() => window.sizingHarness.get().setRowHeight(null));
    await frames(page);
    expect(await rowHeight(page)).toBe(26);
});

test('PageDown moves by the new height', async ({ page }) => {
    async function pageDown(target: 'main' | 'second'): Promise<number> {
        await page.evaluate(
            (id) =>
                window.sizingHarness
                    .get(id)
                    .setFocusedCell({ row: { displayIndex: 0 }, colId: 'id' }, { focusDom: true }),
            target,
        );
        await frames(page);
        await page.keyboard.press('PageDown');
        await frames(page);
        return page.evaluate((id) => {
            const focus = window.sizingHarness.get(id).getFocusPosition();
            return focus?.kind === 'cell' ? focus.displayIndex : -1;
        }, target);
    }
    await open(page, { rows: 1_000 });
    await page.evaluate(() => window.sizingHarness.get().setRowHeight(40));
    await frames(page);
    const changed = await pageDown('main');
    await create(page, { target: 'second', rows: 1_000, rowHeight: 40 });
    const created = await pageDown('second');
    expect(created).toBeGreaterThan(0);
    expect(changed).toBe(created);
});

test('header height set and cleared', async ({ page }) => {
    await open(page);
    await page.evaluate(() => window.sizingHarness.get().setHeaderRowHeight(44));
    await frames(page);
    expect(await headerHeight(page)).toBe(44);
    expect(await page.evaluate(() => window.sizingHarness.get().getHeaderRowHeight())).toBe(44);
    await page.evaluate(() => window.sizingHarness.get().setHeaderRowHeight(null));
    await frames(page);
    expect(await headerHeight(page)).toBe(30);
    expect(await page.evaluate(() => window.sizingHarness.get().getHeaderRowHeight())).toBe(null);

    await create(page, { grouped: true });
    const header = page.locator('#main .grid-header');
    const before = await header.evaluate((element) => element.getBoundingClientRect().height);
    expect(before).toBe(60);
    await page.evaluate(() => window.sizingHarness.get().setHeaderRowHeight(44));
    await frames(page);
    expect(await header.evaluate((element) => element.getBoundingClientRect().height)).toBe(88);
    await page.evaluate(() => window.sizingHarness.get().setHeaderRowHeight(null));
    await frames(page);
    expect(await header.evaluate((element) => element.getBoundingClientRect().height)).toBe(60);
});

test('density switch', async ({ page }) => {
    await open(page);
    await page.evaluate(() => window.sizingHarness.get().setDensity('compact'));
    await frames(page);
    expect(await rowHeight(page)).toBe(22);
    expect(await headerHeight(page)).toBe(26);
    expect(await page.evaluate(() => window.sizingHarness.get().getDensity())).toBe('compact');
    expect(await page.evaluate(() => window.sizingHarness.get().getRowHeight())).toBe(22);

    await create(page, { rowHeight: 40 });
    await page.evaluate(() => window.sizingHarness.get().setDensity('compact'));
    await frames(page);
    expect(await rowHeight(page)).toBe(40);
    expect(await headerHeight(page)).toBe(26);
});

test('look switch with refreshStyles', async ({ page }) => {
    await open(page, {}, '.next-grid-look-test .grid-container { --next-grid-row-height: 36px; }');
    await page.evaluate(() =>
        document.getElementById('scope')!.classList.add('next-grid-look-test'),
    );
    await frames(page);
    expect(await rowHeight(page)).toBe(26);
    await page.evaluate(() => window.sizingHarness.get().refreshStyles());
    await frames(page);
    expect(await rowHeight(page)).toBe(36);
    expect(await page.evaluate(() => window.sizingHarness.get().getRowHeight())).toBe(36);
});

test('setTheme re-reads tokens', async ({ page }) => {
    await open(
        page,
        { theme: 'light' },
        '.grid-container.next-grid-theme-dark { --next-grid-row-height: 32px; }',
    );
    expect(await rowHeight(page)).toBe(26);
    await page.evaluate(() => window.sizingHarness.get().setTheme('dark'));
    await frames(page);
    expect(await rowHeight(page)).toBe(32);
});

test('setTheme inside an event listener switches the theme without throwing', async ({ page }) => {
    await open(page, { theme: 'light' });
    const result = await page.evaluate(() => {
        const grid = window.sizingHarness.get();
        let error: string | null = 'listener not called';
        grid.addEventListener('focusChanged', () => {
            try {
                grid.setTheme('dark');
                error = null;
            } catch (cause) {
                error = (cause as Error).message;
            }
        });
        grid.setFocusedCell({ row: { displayIndex: 1 }, colId: 'id' });
        return { error, theme: grid.getTheme() };
    });
    expect(result).toEqual({ error: null, theme: 'dark' });
    await frames(page);
    await expect(page.locator('#main .grid-container')).toHaveClass(/next-grid-theme-dark/);
    await expect(page.locator('#main .grid-container')).not.toHaveClass(/next-grid-theme-light/);
});

test('same value is a no-op', async ({ page }) => {
    await open(page);
    await frames(page);
    const scheduled = await page.evaluate(() => {
        const grid = window.sizingHarness.get();
        const original = window.requestAnimationFrame;
        let count = 0;
        window.requestAnimationFrame = (callback): number => {
            count++;
            return original.call(window, callback);
        };
        try {
            grid.setRowHeight(grid.getRowHeight());
            grid.setDensity(grid.getDensity());
            grid.setHeaderRowHeight(grid.getHeaderRowHeight());
        } finally {
            window.requestAnimationFrame = original;
        }
        return count;
    });
    expect(scheduled).toBe(0);
});

test('editor survives a change', async ({ page }) => {
    await open(page);
    await page.evaluate(() =>
        window.sizingHarness.get().startEditing({ row: { displayIndex: 3 }, colId: 'name' }),
    );
    const input = page.locator('#main .grid-editor input');
    await expect(input).toBeFocused();
    await input.fill('edited');
    await page.evaluate(() => window.sizingHarness.get().setRowHeight(40));
    await frames(page);
    await expect(input).toBeFocused();
    expect(
        await input.evaluate(
            (element) =>
                element.closest<HTMLElement>('.grid-row')?.dataset.rowIndex +
                ':' +
                element.closest<HTMLElement>('.grid-cell')?.dataset.columnId,
        ),
    ).toBe('3:name');
    expect(await rowHeight(page)).toBe(40);
    await page.keyboard.press('Enter');
    await expect(
        page.locator('#main .grid-row[data-row-index="3"] .grid-cell[data-column-id="name"]'),
    ).toHaveText('edited');
});

test('plain uniform grid accepts a small height', async ({ page }) => {
    await open(page);
    const result = await page.evaluate(() => {
        const capture = (work: () => void): string | null => {
            try {
                work();
                return null;
            } catch (error) {
                return (error as Error).message;
            }
        };
        const constructed = capture(() =>
            window.sizingHarness.create({ target: 'second', rowHeight: 5 }),
        );
        const set = capture(() => window.sizingHarness.get().setRowHeight(5));
        return { constructed, set };
    });
    expect(result.set).toBe(result.constructed);
    if (result.constructed === null) {
        await frames(page);
        expect(await page.evaluate(() => window.sizingHarness.get().getRowHeight())).toBe(5);
        expect(await rowHeight(page)).toBe(5);
        expect(await rowHeight(page, 'second')).toBe(5);
    }
});

test('invalid heights are rejected with the constructor messages', async ({ page }) => {
    await open(page);
    const messages = await page.evaluate(() => {
        const grid = window.sizingHarness.get();
        const capture = (work: () => void): string | null => {
            try {
                work();
                return null;
            } catch (error) {
                return (error as Error).message;
            }
        };
        return [
            capture(() => grid.setRowHeight(0)),
            capture(() => grid.setRowHeight(Number.NaN)),
            capture(() => grid.setHeaderRowHeight(-1)),
            capture(() => grid.setDensity('large' as 'compact')),
            grid.getRowHeight(),
            grid.getDensity(),
        ];
    });
    expect(messages).toEqual([
        'rowHeight must be a positive number',
        'rowHeight must be a positive number',
        'Grid headerRowHeight must be a positive finite number',
        'Grid density must be default or compact',
        26,
        'default',
    ]);
});

test('a height beyond safe precision is rejected without changing the grid', async ({ page }) => {
    await open(page);
    const result = await page.evaluate(() => {
        const grid = window.sizingHarness.get();
        let rejected: string | null = null;
        try {
            grid.setRowHeight(1e20);
        } catch (error) {
            rejected = (error as Error).message;
        }
        const after = grid.getRowHeight();
        grid.setDensity('compact');
        return { rejected, after, compact: grid.getRowHeight() };
    });
    expect(result.rejected).not.toBeNull();
    expect(result.after).toBe(26);
    expect(result.compact).toBe(22);
    await frames(page);
    expect(await rowHeight(page)).toBe(22);
});

test('setter inside an event handler applies next frame', async ({ page }) => {
    await open(page);
    const error = await page.evaluate(() => {
        const grid = window.sizingHarness.get();
        let message: string | null = 'listener not called';
        grid.addEventListener('sortChanged', () => {
            try {
                grid.setRowHeight(40);
                message = null;
            } catch (cause) {
                message = (cause as Error).message;
            }
        });
        grid.setSortModel([{ colId: 'name', direction: 'desc' }]);
        return message;
    });
    expect(error).toBeNull();
    await frames(page);
    expect(await rowHeight(page)).toBe(40);
    expect(await page.evaluate(() => window.sizingHarness.get().getRowHeight())).toBe(40);
});

test('two density calls in one frame', async ({ page }) => {
    await open(page);
    // Counts the frames the grid asks for, and runs the calls both directly and while busy.
    const scheduled = await page.evaluate(() => {
        const grid = window.sizingHarness.get();
        const original = window.requestAnimationFrame;
        let count = 0;
        window.requestAnimationFrame = (callback): number => {
            count++;
            return original.call(window, callback);
        };
        try {
            grid.setDensity('compact');
            grid.setDensity('default');
        } finally {
            window.requestAnimationFrame = original;
        }
        return count;
    });
    expect(scheduled).toBe(1);
    await frames(page);
    expect(await rowHeight(page)).toBe(26);

    const busy = await page.evaluate(() => {
        const grid = window.sizingHarness.get();
        const heights: number[] = [];
        let message: string | null = 'listener not called';
        grid.addEventListener('sortChanged', () => {
            try {
                grid.setDensity('compact');
                heights.push(grid.getRowHeight());
                grid.setDensity('default');
                heights.push(grid.getRowHeight());
                message = null;
            } catch (cause) {
                message = (cause as Error).message;
            }
        });
        grid.setSortModel([{ colId: 'name', direction: 'desc' }]);
        return { message, heights, density: grid.getDensity() };
    });
    expect(busy).toEqual({ message: null, heights: [26, 26], density: 'default' });
    await frames(page);
    expect(await rowHeight(page)).toBe(26);
    await expect(page.locator('#main .grid-container')).not.toHaveClass(
        /next-grid-density-compact/,
    );
});

test('detached then reattached', async ({ page }) => {
    await open(page);
    const detached = await page.evaluate(() => {
        const host = document.getElementById('main')!;
        const parent = host.parentElement!;
        host.remove();
        const grid = window.sizingHarness.get();
        grid.setDensity('compact');
        (window as unknown as { detachedHost: [HTMLElement, HTMLElement] }).detachedHost = [
            host,
            parent,
        ];
        return grid.getRowHeight();
    });
    expect(detached).toBe(26);
    await frames(page);
    expect(await page.evaluate(() => window.sizingHarness.get().getRowHeight())).toBe(26);
    await page.evaluate(() => {
        const [host, parent] = (window as unknown as { detachedHost: [HTMLElement, HTMLElement] })
            .detachedHost;
        parent.prepend(host);
    });
    await expect
        .poll(() => page.evaluate(() => window.sizingHarness.get().getRowHeight()))
        .toBe(22);
    await frames(page);
    expect(await rowHeight(page)).toBe(22);
});

test('auto theme follows the system scheme', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'light' });
    await open(
        page,
        { theme: 'auto' },
        '@media (prefers-color-scheme: dark) { .grid-container { --next-grid-row-height: 32px } }',
    );
    expect(await rowHeight(page)).toBe(26);
    await page.emulateMedia({ colorScheme: 'dark' });
    await expect.poll(() => rowHeight(page)).toBe(32);
    await page.emulateMedia({ colorScheme: 'light' });
    await expect.poll(() => rowHeight(page)).toBe(26);
});

test('explicit height on a detached container applies once it is connected', async ({ page }) => {
    await open(page);
    const detached = await page.evaluate(() => {
        const host = document.getElementById('main')!;
        const parent = host.parentElement!;
        host.remove();
        const grid = window.sizingHarness.get();
        let error: string | null = null;
        try {
            grid.setRowHeight(40);
        } catch (cause) {
            error = (cause as Error).message;
        }
        parent.prepend(host);
        return { error, height: grid.getRowHeight() };
    });
    expect(detached).toEqual({ error: null, height: 26 });
    await expect
        .poll(() => page.evaluate(() => window.sizingHarness.get().getRowHeight()))
        .toBe(40);
    await frames(page);
    expect(await rowHeight(page)).toBe(40);
});
