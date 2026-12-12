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
            if (row.style.display === 'none' || row.closest('.grid-pinned-rows')) continue;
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
    await page.evaluate(() => {
        window.sizingHarness.get().ensureRowVisible({ displayIndex: 900_000 }, 'start');
        // Native scroll rounding at the physical cap can land on either side of a row edge.
        // Move inside the row so the anchor is unambiguous in every browser.
        document.querySelector<HTMLElement>('#main .grid-body-viewport')!.scrollTop += 5;
    });
    await frames(page);
    const before = await topRow(page);
    expect(before.index).toBe(900_000);
    expect(before.offset).toBeLessThan(-2);
    await page.evaluate(() => window.sizingHarness.get().setRowHeight(18));
    await frames(page);
    const top = await topRow(page);
    expect(top.index).toBe(before.index);
    expect(top.height).toBe(18);
    const expectedOffset = (before.offset / before.height) * top.height;
    expect(Math.abs(top.offset - expectedOffset)).toBeLessThanOrEqual(2);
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

test('a pinned column forwards line-mode wheel input using the new height', async ({ page }) => {
    await open(page, { rows: 1_000 });
    await page.evaluate(() => {
        const grid = window.sizingHarness.get();
        grid.setColumnPinned('id', 'start');
        grid.setRowHeight(40);
    });
    await frames(page);

    const pinnedCell = page.locator(
        '#main .grid-body-pinned-left .grid-row[data-row-index="0"] .grid-cell[data-column-id="id"]',
    );
    const prevented = await pinnedCell.evaluate((cell) => {
        const event = new WheelEvent('wheel', {
            bubbles: true,
            cancelable: true,
            deltaY: 2,
            deltaMode: WheelEvent.DOM_DELTA_LINE,
        });
        return !cell.dispatchEvent(event);
    });
    expect(prevented).toBe(true);
    await expect.poll(() => topRow(page)).toEqual({ index: 2, offset: 0, height: 40 });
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

test('setHeaderRowHeight leaves the body row height and its token alone', async ({ page }) => {
    await open(page, { variable: 'even' });
    expect(await rowHeight(page, 'main')).toBe(60);
    expect((await renderedHeights(page))[1]).toBe(26);
    // The application changes the body token without calling refreshStyles().
    await page.addStyleTag({ content: '#scope .grid-container { --next-grid-row-height: 38px; }' });
    const calls = await page.evaluate(() => {
        let count = 0;
        window.sizingHarness.onNextHeightCall(() => count++);
        window.sizingHarness.get().setHeaderRowHeight(44);
        return count;
    });
    await frames(page);
    expect(calls).toBe(0);
    expect(await headerHeight(page)).toBe(44);
    expect(await page.evaluate(() => window.sizingHarness.get().getRowHeight())).toBe(26);
    expect((await renderedHeights(page))[1]).toBe(26);
    expect(
        await page.evaluate(() =>
            document
                .querySelector<HTMLElement>('#main .grid-container')!
                .style.getPropertyValue('--next-grid-row-height'),
        ),
    ).toBe('26px');
    await page.evaluate(() => window.sizingHarness.get().setHeaderRowHeight(null));
    await frames(page);
    expect(await headerHeight(page)).toBe(30);
    expect(await page.evaluate(() => window.sizingHarness.get().getRowHeight())).toBe(26);
    // The documented refresh reads the new token.
    await page.evaluate(() => window.sizingHarness.get().refreshStyles());
    await frames(page);
    expect(await page.evaluate(() => window.sizingHarness.get().getRowHeight())).toBe(38);
    expect((await renderedHeights(page))[1]).toBe(38);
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

test('a failed theme change restores the previous theme and height', async ({ page }) => {
    await open(
        page,
        { theme: 'light', variable: 'even' },
        '.grid-container.next-grid-theme-dark { --next-grid-row-height: 32px; }',
    );
    const failure = await page.evaluate(() => {
        const harness = window.sizingHarness;
        const grid = harness.get();
        harness.failNextHeightCall();
        try {
            grid.setTheme('dark');
        } catch (error) {
            return { message: (error as Error).message, theme: grid.getTheme() };
        }
        return null;
    });
    expect(failure).toEqual({ message: 'height callback failed', theme: 'light' });
    const root = page.locator('#main .grid-container');
    await expect(root).toHaveClass(/next-grid-theme-light/);
    await expect(root).not.toHaveClass(/next-grid-theme-dark/);
    await frames(page);
    expect((await renderedHeights(page))[1]).toBe(26);

    await page.evaluate(() => window.sizingHarness.get().setTheme('dark'));
    await frames(page);
    expect((await renderedHeights(page))[1]).toBe(32);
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
    await open(page, { variable: 'even' });
    const work = await page.evaluate(() => {
        const harness = window.sizingHarness;
        const grid = harness.get();
        const before = harness.getRowHeightResetVersion();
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
        return { frames: count, heightResets: harness.getRowHeightResetVersion() - before };
    });
    expect(work).toEqual({ frames: 0, heightResets: 0 });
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

test('a deferred row height failure still renders a frame at the previous height', async ({
    page,
}) => {
    await open(page, { rows: 1_000, variable: 'even', trackFrames: true });
    const pageError = page.waitForEvent('pageerror');
    const before = await page.evaluate(() => {
        const harness = window.sizingHarness;
        const grid = harness.get();
        const rendered = harness.getRenderedFrames();
        const defer = (): void => {
            grid.removeEventListener('focusChanged', defer);
            harness.failNextHeightCall();
            grid.setRowHeight(40);
        };
        grid.addEventListener('focusChanged', defer);
        grid.setFocusedCell({ row: { displayIndex: 1 }, colId: 'id' });
        return { rendered, height: grid.getRowHeight() };
    });
    expect(before.height).toBe(26);
    expect((await pageError).message).toContain('height callback failed');
    await frames(page);
    expect(await page.evaluate(() => window.sizingHarness.getRenderedFrames())).toBeGreaterThan(
        before.rendered,
    );
    const heights = await renderedHeights(page);
    expect(heights[0]).toBe(60);
    expect(heights[1]).toBe(26);

    await page.evaluate(() => window.sizingHarness.get().setRowHeight(40));
    await frames(page);
    expect((await renderedHeights(page))[1]).toBe(40);
});

test('isSizingPending reports a change that waits for its layout', async ({ page }) => {
    await open(page, { rows: 1_000, variable: 'even' });
    const pageError = page.waitForEvent('pageerror');
    const busy = await page.evaluate(() => {
        const harness = window.sizingHarness;
        const grid = harness.get();
        const seen: boolean[] = [grid.isSizingPending()];
        const defer = (): void => {
            grid.removeEventListener('focusChanged', defer);
            harness.failNextHeightCall();
            grid.setDensity('compact');
            seen.push(grid.isSizingPending());
        };
        grid.addEventListener('focusChanged', defer);
        grid.setFocusedCell({ row: { displayIndex: 1 }, colId: 'id' });
        return { seen, density: grid.getDensity() };
    });
    expect(busy).toEqual({ seen: [false, true], density: 'compact' });
    expect((await pageError).message).toContain('height callback failed');
    await frames(page);
    // The failed layout returned the grid to the density it had.
    expect(
        await page.evaluate(() => {
            const grid = window.sizingHarness.get();
            return { pending: grid.isSizingPending(), density: grid.getDensity() };
        }),
    ).toEqual({ pending: false, density: 'default' });

    const detached = await page.evaluate(() => {
        const host = document.getElementById('main')!;
        const parent = host.parentElement!;
        host.remove();
        const grid = window.sizingHarness.get();
        grid.setRowHeight(null);
        grid.setDensity('compact');
        const pending = grid.isSizingPending();
        parent.prepend(host);
        return pending;
    });
    expect(detached).toBe(true);
    await expect
        .poll(() => page.evaluate(() => window.sizingHarness.get().isSizingPending()))
        .toBe(false);
    expect(await page.evaluate(() => window.sizingHarness.get().getRowHeight())).toBe(22);
});

test('a failed deferred theme change restores automatic color scheme tracking', async ({
    page,
}) => {
    await page.emulateMedia({ colorScheme: 'light' });
    await open(
        page,
        { theme: 'auto', variable: 'even' },
        `.grid-container.next-grid-theme-dark { --next-grid-row-height: 32px; }
        @media (prefers-color-scheme: dark) {
            .grid-container:not(.next-grid-theme-dark) { --next-grid-row-height: 36px; }
        }`,
    );
    const pageError = page.waitForEvent('pageerror');
    const deferredTheme = await page.evaluate(() => {
        const harness = window.sizingHarness;
        const grid = harness.get();
        const defer = (): void => {
            grid.removeEventListener('focusChanged', defer);
            harness.failNextHeightCall();
            grid.setTheme('dark');
        };
        grid.addEventListener('focusChanged', defer);
        grid.setFocusedCell({ row: { displayIndex: 1 }, colId: 'id' });
        return grid.getTheme();
    });
    expect(deferredTheme).toBe('dark');
    expect((await pageError).message).toContain('height callback failed');
    await frames(page);
    expect(await page.evaluate(() => window.sizingHarness.get().getTheme())).toBe('auto');
    await expect(page.locator('#main .grid-container')).not.toHaveClass(/next-grid-theme-dark/);
    expect((await renderedHeights(page))[1]).toBe(26);

    await page.emulateMedia({ colorScheme: 'dark' });
    await expect.poll(async () => (await renderedHeights(page))[1]).toBe(36);
});

test('a failed theme queued by a height callback restores the theme of the completed layout', async ({
    page,
}) => {
    await open(
        page,
        { theme: 'light', variable: 'even' },
        '.grid-container.next-grid-theme-dark { --next-grid-row-height: 32px; }',
    );
    const pageError = page.waitForEvent('pageerror');
    await page.evaluate(() => {
        const harness = window.sizingHarness;
        const grid = harness.get();
        const defer = (): void => {
            grid.removeEventListener('focusChanged', defer);
            harness.onNextHeightCall(() => {
                grid.setTheme('dark');
                requestAnimationFrame(() => harness.failNextHeightCall());
            });
            grid.setDensity('compact');
        };
        grid.addEventListener('focusChanged', defer);
        grid.setFocusedCell({ row: { displayIndex: 1 }, colId: 'id' });
    });
    expect((await pageError).message).toContain('height callback failed');
    await frames(page);
    expect(await page.evaluate(() => window.sizingHarness.get().getTheme())).toBe('light');
    const root = page.locator('#main .grid-container');
    await expect(root).toHaveClass(/next-grid-theme-light/);
    await expect(root).toHaveClass(/next-grid-density-compact/);
    expect((await renderedHeights(page))[1]).toBe(22);
});

test('a theme queued by a failing height callback is applied on the next frame', async ({
    page,
}) => {
    await open(
        page,
        { theme: 'light', variable: 'even' },
        '.grid-container.next-grid-theme-dark { --next-grid-row-height: 32px; }',
    );
    const failure = await page.evaluate(() => {
        const harness = window.sizingHarness;
        const grid = harness.get();
        harness.onNextHeightCall(() => {
            grid.setTheme('dark');
            throw new Error('height callback failed after changing theme');
        });
        try {
            grid.setDensity('compact');
        } catch (error) {
            return {
                message: (error as Error).message,
                density: grid.getDensity(),
                height: grid.getRowHeight(),
            };
        }
        return null;
    });
    expect(failure).toEqual({
        message: 'height callback failed after changing theme',
        density: 'default',
        height: 26,
    });
    await frames(page);
    await expect(page.locator('#main .grid-container')).toHaveClass(/next-grid-theme-dark/);
    expect((await renderedHeights(page))[1]).toBe(32);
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
        const root = document.querySelector('#main .grid-container')!;
        const snapshots: { height: number; compact: boolean }[] = [];
        grid.addEventListener('sortChanged', () => {
            for (const density of ['compact', 'default'] as const) {
                grid.setDensity(density);
                snapshots.push({
                    height: grid.getRowHeight(),
                    compact: root.classList.contains('next-grid-density-compact'),
                });
            }
        });
        grid.setSortModel([{ colId: 'name', direction: 'desc' }]);
        return snapshots;
    });
    expect(busy).toEqual([
        { height: 26, compact: true },
        { height: 26, compact: false },
    ]);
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

/** Heights of the rendered body rows by display index. */
async function renderedHeights(page: Page, target = 'main'): Promise<Record<number, number>> {
    return page.evaluate((id) => {
        const heights: Record<number, number> = {};
        const viewport = document.querySelector<HTMLElement>(`#${id} .grid-body-viewport`)!;
        for (const row of viewport.querySelectorAll<HTMLElement>('.grid-row[data-row-index]')) {
            if (row.style.display === 'none' || row.closest('.grid-pinned-rows')) continue;
            const height = row.getBoundingClientRect().height;
            if (height > 0) heights[Number(row.dataset.rowIndex)] = height;
        }
        return heights;
    }, target);
}

/** Distance between the tops of two rendered rows. */
async function rowDistance(page: Page, from: number, to: number): Promise<number> {
    return page.evaluate(
        ([first, second]) => {
            const top = (index: number): number =>
                document
                    .querySelector<HTMLElement>(`#main .grid-row[data-row-index="${index}"]`)!
                    .getBoundingClientRect().top;
            return top(second) - top(first);
        },
        [from, to],
    );
}

test('variable heights: getHeight rows keep their height, others take the new one', async ({
    page,
}) => {
    await open(page, { rows: 1_000, variable: 'even' });
    await page.evaluate(() =>
        window.sizingHarness.get().ensureRowVisible({ displayIndex: 301 }, 'start'),
    );
    await frames(page);
    expect((await topRow(page)).index).toBe(301);
    await page.evaluate(() => window.sizingHarness.get().setRowHeight(40));
    await frames(page);
    const top = await topRow(page);
    expect(top.index).toBe(301);
    expect(top.height).toBe(40);
    const heights = await renderedHeights(page);
    expect(Object.keys(heights).length).toBeGreaterThan(4);
    for (const [index, height] of Object.entries(heights))
        expect(height).toBe(Number(index) % 2 === 0 ? 60 : 40);
    expect(await page.evaluate(() => window.sizingHarness.get().getRowHeight())).toBe(40);
});

test('a smaller height keeps a partly scrolled top row at the same fraction', async ({ page }) => {
    const cases = [
        { variable: 'none', into: 30 },
        // One pixel of the row is left: the new offset must not round onto the next row.
        { variable: 'none', into: 39 },
        { variable: 'none', grouping: true, into: 39 },
        { variable: undefined, into: 39 },
    ] as const;
    for (const { variable, into, ...rest } of cases) {
        const label = `${variable ?? 'uniform'}${'grouping' in rest ? ' grouped' : ''} ${into}`;
        await open(page, {
            rows: 1_000,
            rowHeight: 40,
            variable,
            rowGrouping: 'grouping' in rest,
        });
        await page.evaluate(
            (offset) => {
                document.querySelector<HTMLElement>('#main .grid-body-viewport')!.scrollTop =
                    offset;
            },
            50 * 40 + into,
        );
        await frames(page);
        expect(await topRow(page), label).toEqual({ index: 50, offset: -into, height: 40 });
        await page.evaluate(() => window.sizingHarness.get().setRowHeight(18));
        await frames(page);
        const top = await topRow(page);
        expect(top.index, label).toBe(50);
        expect(top.height, label).toBe(18);
        expect(Math.abs(top.offset + (into / 40) * 18), label).toBeLessThanOrEqual(1);
    }
});

test('measured content rows are re-measured', async ({ page }) => {
    await open(page, { fullWidth: 'measured' });
    await create(page, { target: 'second', fullWidth: 'measured', density: 'compact' });
    // The content is twice the body row height, plus the row's own border.
    await expect
        .poll(async () => (await renderedHeights(page, 'second'))[1])
        .toBeGreaterThanOrEqual(44);
    const fresh = await renderedHeights(page, 'second');
    expect(fresh[0]).toBe(22);
    await expect.poll(async () => (await renderedHeights(page))[1]).toBe(fresh[1] - 44 + 52);
    await page.evaluate(() => window.sizingHarness.get().setDensity('compact'));
    await expect.poll(() => renderedHeights(page)).toEqual(fresh);
});

test('full-width default estimate follows', async ({ page }) => {
    await open(page, { fullWidth: 'estimate', variable: 'none' });
    expect((await renderedHeights(page))[1]).toBe(26);
    await page.evaluate(() => window.sizingHarness.get().setRowHeight(40));
    await frames(page);
    let heights = await renderedHeights(page);
    expect(heights[0]).toBe(40);
    expect(heights[1]).toBe(40);

    await create(page, { fullWidth: 'estimate80' });
    expect((await renderedHeights(page))[1]).toBe(80);
    await page.evaluate(() => window.sizingHarness.get().setRowHeight(40));
    await frames(page);
    heights = await renderedHeights(page);
    expect(heights[0]).toBe(40);
    expect(heights[1]).toBe(80);
});

test('detail rows keep their height', async ({ page }) => {
    await open(page, { detail: true });
    await page.evaluate(() =>
        window.sizingHarness.get().setDetailExpanded({ displayIndex: 0 }, true),
    );
    await frames(page);
    expect(await rowDistance(page, 0, 1)).toBe(26 + 90);
    await page.evaluate(() => window.sizingHarness.get().setRowHeight(40));
    await frames(page);
    expect((await renderedHeights(page))[1]).toBe(40);
    expect(await rowDistance(page, 0, 1)).toBe(40 + 90);
    expect(await rowDistance(page, 1, 2)).toBe(40);
});

test('a detail at the top keeps its pixel offset', async ({ page }) => {
    await open(page, { detail: true, rows: 300 });
    await page.evaluate(() =>
        window.sizingHarness.get().setDetailExpanded({ displayIndex: 50 }, true),
    );
    await frames(page);
    const masterTop = (): Promise<number> =>
        page.evaluate(() => {
            const viewport = document.querySelector<HTMLElement>('#main .grid-body-viewport')!;
            const row = viewport.querySelector<HTMLElement>('.grid-row[data-row-index="50"]')!;
            return row.getBoundingClientRect().top - viewport.getBoundingClientRect().top;
        });
    // The top edge is 30 px into the 90 px detail of row 50.
    await page.evaluate(() => {
        document.querySelector<HTMLElement>('#main .grid-body-viewport')!.scrollTop = 51 * 26 + 30;
    });
    await frames(page);
    expect(await masterTop()).toBe(-(26 + 30));
    await page.evaluate(() => window.sizingHarness.get().setRowHeight(40));
    await frames(page);
    expect(await masterTop()).toBe(-(40 + 30));
    await page.evaluate(() => window.sizingHarness.get().setRowHeight(18));
    await frames(page);
    expect(await masterTop()).toBe(-(18 + 30));
});

test('grouped client rows take the new height', async ({ page }) => {
    for (const variable of [undefined, 'even'] as const) {
        await open(page, { rowGrouping: true, rows: 300, variable });
        await page.evaluate(() =>
            window.sizingHarness.get().ensureRowVisible({ displayIndex: 51 }, 'start'),
        );
        await frames(page);
        expect((await topRow(page)).index).toBe(51);
        await page.evaluate(() => window.sizingHarness.get().setRowHeight(40));
        await frames(page);
        expect((await topRow(page)).index).toBe(51);
        const nodes = await page.evaluate(() => {
            const grid = window.sizingHarness.get();
            const result: Record<number, boolean> = {};
            for (let index = 0; index < 120; index++) {
                const node = grid.getDisplayedRowNode(index);
                result[index] = node?.kind === 'leaf' && (node.data as { id: number }).id % 2 === 0;
            }
            return result;
        });
        const heights = await renderedHeights(page);
        expect(Object.keys(heights).length).toBeGreaterThan(4);
        for (const [index, height] of Object.entries(heights))
            expect(height).toBe(variable === 'even' && nodes[Number(index)] ? 60 : 40);
    }
});

test('a change on grouped rows that fails after acceptance restores their heights', async ({
    page,
}) => {
    for (const variable of ['none', 'even'] as const) {
        await open(page, { rowGrouping: true, rows: 300, variable });
        await page.evaluate(() =>
            window.sizingHarness.get().ensureRowVisible({ displayIndex: 51 }, 'start'),
        );
        await frames(page);
        /** The height each rendered row should have with the given body row height. */
        const expected = (height: number): Promise<Record<number, number>> =>
            page.evaluate(
                ([base, even]) => {
                    const grid = window.sizingHarness.get();
                    const result: Record<number, number> = {};
                    const viewport = document.querySelector<HTMLElement>(
                        '#main .grid-body-viewport',
                    )!;
                    for (const row of viewport.querySelectorAll<HTMLElement>(
                        '.grid-row[data-row-index]',
                    )) {
                        if (row.style.display === 'none' || row.closest('.grid-pinned-rows'))
                            continue;
                        if (row.getBoundingClientRect().height === 0) continue;
                        const index = Number(row.dataset.rowIndex);
                        const node = grid.getDisplayedRowNode(index);
                        result[index] =
                            even && node?.kind === 'leaf' && node.data.id % 2 === 0 ? 60 : base;
                    }
                    return result;
                },
                [height, variable === 'even'] as const,
            );
        const before = await topRow(page);
        expect(before.index, variable).toBe(51);
        const result = await page.evaluate(() => {
            const grid = window.sizingHarness.get();
            window.sizingHarness.failAfterNextPresentation();
            let message: string | null = null;
            try {
                grid.setRowHeight(40);
            } catch (error) {
                message = (error as Error).message;
            }
            return { message, height: grid.getRowHeight() };
        });
        expect(result, variable).toEqual({
            message: 'presentation failed after commit',
            height: 26,
        });
        await frames(page);
        await frames(page);
        expect(await page.evaluate(() => window.sizingHarness.get().getRowHeight())).toBe(26);
        expect(
            await page.evaluate(() =>
                document
                    .querySelector<HTMLElement>('#main .grid-container')!
                    .style.getPropertyValue('--next-grid-row-height'),
            ),
            variable,
        ).toBe('26px');
        expect(await renderedHeights(page), variable).toEqual(await expected(26));
        expect((await topRow(page)).index, variable).toBe(51);

        await page.evaluate(() => window.sizingHarness.get().setRowHeight(40));
        await frames(page);
        expect(await page.evaluate(() => window.sizingHarness.get().getRowHeight())).toBe(40);
        expect(await renderedHeights(page), variable).toEqual(await expected(40));
        expect((await topRow(page)).index, variable).toBe(51);
    }
});

test('out of bounds with variable heights throws', async ({ page }) => {
    await open(page, { variable: 'none', rowHeightBounds: { minHeight: 20, maxHeight: 50 } });
    const result = await page.evaluate(() => {
        const grid = window.sizingHarness.get();
        let message: string | null = null;
        try {
            grid.setRowHeight(60);
        } catch (error) {
            message = (error as Error).message;
        }
        return {
            message,
            height: grid.getRowHeight(),
            inline: grid.getRowHeight() === 26,
            property: document
                .querySelector<HTMLElement>('#main .grid-container')!
                .style.getPropertyValue('--next-grid-row-height'),
        };
    });
    expect(result).toEqual({
        message: 'rowHeight is outside rowHeightBounds',
        height: 26,
        inline: true,
        property: '26px',
    });
    await frames(page);
    expect((await renderedHeights(page))[1]).toBe(26);
    // A later valid change still works: the rejected value was not stored.
    await page.evaluate(() => window.sizingHarness.get().setDensity('compact'));
    await frames(page);
    expect((await renderedHeights(page))[1]).toBe(22);
});

test('a failed change leaves the grid as it was and can be called again', async ({ page }) => {
    await open(page, { rows: 1_000, variable: 'even' });
    const failed = await page.evaluate(() => {
        const grid = window.sizingHarness.get();
        window.sizingHarness.failNextHeightCall();
        let message: string | null = null;
        try {
            grid.setRowHeight(40);
        } catch (error) {
            message = (error as Error).message;
        }
        return {
            message,
            height: grid.getRowHeight(),
            property: document
                .querySelector<HTMLElement>('#main .grid-container')!
                .style.getPropertyValue('--next-grid-row-height'),
        };
    });
    expect(failed.message).toContain('height callback failed');
    expect(failed).toMatchObject({ height: 26, property: '26px' });
    await frames(page);
    let heights = await renderedHeights(page);
    expect(heights[0]).toBe(60);
    expect(heights[1]).toBe(26);

    await page.evaluate(() => window.sizingHarness.get().setRowHeight(40));
    await frames(page);
    expect(await page.evaluate(() => window.sizingHarness.get().getRowHeight())).toBe(40);
    heights = await renderedHeights(page);
    expect(heights[0]).toBe(60);
    expect(heights[1]).toBe(40);
});

test('group expansion survives the hierarchy rebuild', async ({ page }) => {
    /** Group labels with their expansion, and the leaves, in display order. */
    async function outline(): Promise<string[]> {
        return page.evaluate(() => {
            const grid = window.sizingHarness.get();
            const lines: string[] = [];
            for (let index = 0; ; index++) {
                const node = grid.getDisplayedRowNode(index);
                if (!node) break;
                lines.push(
                    node.kind === 'group'
                        ? `${JSON.stringify(node.key)}:${node.expanded}`
                        : `${node.kind}:${index}`,
                );
            }
            return lines;
        });
    }
    for (const expandedDepth of ['all', 0] as const) {
        await open(page, { rowGrouping: true, rows: 300, variable: 'even', expandedDepth });
        // Flips the second group: collapses it under 'all', expands it under 0.
        await page.evaluate((expand) => {
            const grid = window.sizingHarness.get();
            const groups: number[] = [];
            for (let index = 0; index < 400; index++)
                if (grid.getDisplayedRowNode(index)?.kind === 'group') groups.push(index);
            const node = grid.getDisplayedRowNode(groups[1])!;
            grid.setGroupExpanded({ kind: 'node', key: node.key }, expand);
        }, expandedDepth === 0);
        await frames(page);
        const before = await outline();
        expect(before.filter((line) => line.endsWith(':false')).length).toBe(
            expandedDepth === 'all' ? 1 : 2,
        );
        const target = Math.min(40, before.length - 5);
        await page.evaluate(
            (index) =>
                window.sizingHarness.get().ensureRowVisible({ displayIndex: index }, 'start'),
            target,
        );
        await frames(page);
        const top = (await topRow(page)).index;
        await page.evaluate(() => window.sizingHarness.get().setRowHeight(40));
        await frames(page);
        expect(await outline()).toEqual(before);
        expect((await topRow(page)).index).toBe(top);
    }
});

test('grouping enabled after replacing flat rows takes the new height', async ({ page }) => {
    await open(page, { rows: 300, variable: 'even', teamColumn: true });
    await page.evaluate(() => {
        window.sizingHarness.replaceRows(300);
        window.sizingHarness.get().setRowGrouping({ columns: ['team'] });
        window.sizingHarness.get().expandAllGroups();
    });
    await frames(page);
    await page.evaluate(() => window.sizingHarness.get().setRowHeight(40));
    await frames(page);
    const evenLeaves = await page.evaluate(() => {
        const grid = window.sizingHarness.get();
        const result: Record<number, boolean> = {};
        for (let index = 0; index < 60; index++) {
            const node = grid.getDisplayedRowNode(index);
            result[index] = node?.kind === 'leaf' && (node.data as { id: number }).id % 2 === 0;
        }
        return result;
    });
    const heights = await renderedHeights(page);
    expect(Object.keys(heights).length).toBeGreaterThan(4);
    for (const [index, height] of Object.entries(heights))
        expect(height).toBe(evenLeaves[Number(index)] ? 60 : 40);
});

/** Heights of the rendered pinned rows of a region, in order, and the region's height. */
async function pinnedRegion(
    page: Page,
    region: 'top' | 'bottom',
    target = 'main',
): Promise<{ rows: number[]; height: number }> {
    return page.evaluate(
        ([id, name]) => {
            const wrapper = document.querySelector<HTMLElement>(`#${id} .grid-pinned-rows-${name}`);
            if (!wrapper) return { rows: [], height: 0 };
            const rows = [
                ...wrapper.querySelectorAll<HTMLElement>(
                    '.grid-pinned-rows-center-content [role=row]',
                ),
            ]
                .filter((row) => row.style.display !== 'none')
                .map((row) => row.getBoundingClientRect())
                .sort((a, b) => a.top - b.top)
                .map((rect) => rect.height);
            return { rows, height: wrapper.getBoundingClientRect().height };
        },
        [target, region],
    );
}

async function bodyHeight(page: Page, target = 'main'): Promise<number> {
    return page
        .locator(`#${target} .grid-body-viewport`)
        .evaluate((viewport) => viewport.getBoundingClientRect().height);
}

test('pinned top/bottom rows and totals take the new height and the body area shrinks accordingly', async ({
    page,
}) => {
    for (const scenario of [
        { rows: 300, pinned: true },
        { rows: 300, pinned: true, rowGrouping: true, pinnedTotals: true },
    ] satisfies SizingScenario[]) {
        await open(page, scenario);
        const bottomCount = scenario.pinnedTotals ? 2 : 1;
        expect(await pinnedRegion(page, 'top')).toEqual({ rows: [26, 26], height: 52 });
        expect(await pinnedRegion(page, 'bottom')).toEqual({
            rows: new Array(bottomCount).fill(26),
            height: 26 * bottomCount,
        });
        const body = await bodyHeight(page);
        // Row 101 at the top of the body, 10 px into it.
        await page.evaluate(() => {
            document.querySelector<HTMLElement>('#main .grid-body-viewport')!.scrollTop =
                101 * 26 + 10;
        });
        await frames(page);
        expect(await topRow(page)).toEqual({ index: 101, offset: -10, height: 26 });
        await page.evaluate(() => window.sizingHarness.get().setRowHeight(40));
        await frames(page);
        expect(await pinnedRegion(page, 'top')).toEqual({ rows: [40, 40], height: 80 });
        expect(await pinnedRegion(page, 'bottom')).toEqual({
            rows: new Array(bottomCount).fill(40),
            height: 40 * bottomCount,
        });
        expect(await bodyHeight(page)).toBeCloseTo(body - 14 * (2 + bottomCount), 0);
        const top = await topRow(page);
        expect(top.index).toBe(101);
        expect(top.height).toBe(40);
        // Pinned rows created after the change take the new height as well.
        await page.evaluate(() =>
            window.sizingHarness.get().setPinnedRows('top', [
                { id: 'late-a', data: { id: 3001, name: 'Late', team: 'Pinned', quarter: 'Q1' } },
                { id: 'late-b', data: { id: 3003, name: 'Late', team: 'Pinned', quarter: 'Q1' } },
                { id: 'late-c', data: { id: 3005, name: 'Late', team: 'Pinned', quarter: 'Q1' } },
            ]),
        );
        await frames(page);
        expect(await pinnedRegion(page, 'top')).toEqual({ rows: [40, 40, 40], height: 120 });
    }
});

test('pinned rows first created after a change take the new height', async ({ page }) => {
    await open(page, { rows: 300 });
    await page.evaluate(() => window.sizingHarness.get().setRowHeight(40));
    await frames(page);
    await page.evaluate(() =>
        window.sizingHarness
            .get()
            .setPinnedRows('bottom', [
                { id: 'late', data: { id: 3001, name: 'Late', team: 'Pinned', quarter: 'Q1' } },
            ]),
    );
    await frames(page);
    expect(await pinnedRegion(page, 'bottom')).toEqual({ rows: [40], height: 40 });
});

test('a size change that overruns the pinned budget clips the pinned rows like a resize', async ({
    page,
}) => {
    await open(page, { rows: 300, pinned: true });
    const clear = page.locator('#main .grid-rows-clear-pinned');
    await expect(clear).toBeHidden();
    // Three pinned rows of 150 px do not fit beside the minimum body height of a 430 px host.
    await page.evaluate(() => window.sizingHarness.get().setRowHeight(150));
    await frames(page);
    expect(await page.evaluate(() => window.sizingHarness.get().getRowHeight())).toBe(150);
    const top = await pinnedRegion(page, 'top');
    expect(top.rows).toEqual([150, 150]);
    expect(top.height).toBeLessThan(300);
    expect(await bodyHeight(page)).toBeGreaterThanOrEqual(79);
    await expect(clear).toBeVisible();
    // Returning to the height that fits restores the pinned rows in full.
    await page.evaluate(() => window.sizingHarness.get().setRowHeight(null));
    await frames(page);
    expect(await pinnedRegion(page, 'top')).toEqual({ rows: [26, 26], height: 52 });
    expect(await pinnedRegion(page, 'bottom')).toEqual({ rows: [26], height: 26 });
    await expect(clear).toBeHidden();
    // A grid created with the same height rejects the pins, as commands do.
    const message = await page.evaluate(() => {
        try {
            window.sizingHarness.create({
                target: 'second',
                rows: 300,
                pinned: true,
                rowHeight: 150,
            });
            return null;
        } catch (error) {
            return (error as Error).message;
        }
    });
    expect(message).toBe('Pinned rows exceed the available vertical budget');
});

test('pinned rows with getHeight keep their height across setRowData and setRowHeight', async ({
    page,
}) => {
    await open(page, { rows: 300, pinned: true, variable: 'even' });
    // Pinned ids 1000 and 1002 are even (60 px), 1001 is odd (body row height).
    expect(await pinnedRegion(page, 'top')).toEqual({ rows: [60, 60], height: 120 });
    expect(await pinnedRegion(page, 'bottom')).toEqual({ rows: [26], height: 26 });
    await page.evaluate(() => window.sizingHarness.replaceRows(300));
    await frames(page);
    expect(await pinnedRegion(page, 'top')).toEqual({ rows: [60, 60], height: 120 });
    await page.evaluate(() => window.sizingHarness.get().setRowHeight(40));
    await frames(page);
    expect(await pinnedRegion(page, 'top')).toEqual({ rows: [60, 60], height: 120 });
    expect(await pinnedRegion(page, 'bottom')).toEqual({ rows: [40], height: 40 });
});

test('client pivot rows take the new height, top pivot row kept', async ({ page }) => {
    for (const variable of [undefined, 'even'] as const) {
        await open(page, { rows: 600, pivot: true, pinnedTotals: true, variable });
        await page.evaluate(() => window.sizingHarness.get().expandAllGroups());
        await frames(page);
        expect(
            await page.evaluate(() => window.sizingHarness.get().getPivotCounts()!.pageRows),
        ).toBeGreaterThan(300);
        await page.evaluate(() =>
            window.sizingHarness.get().ensureRowVisible({ displayIndex: 151 }, 'start'),
        );
        await frames(page);
        expect(await topRow(page)).toMatchObject({ index: 151, height: 26 });
        const before = await page.evaluate(() =>
            JSON.stringify(window.sizingHarness.get().getDisplayedPivotNode(151)!.address),
        );
        await page.evaluate(() => window.sizingHarness.get().setRowHeight(40));
        await frames(page);
        const top = await topRow(page);
        expect(top).toMatchObject({ index: 151, height: 40 });
        expect(
            await page.evaluate(() =>
                JSON.stringify(window.sizingHarness.get().getDisplayedPivotNode(151)!.address),
            ),
        ).toBe(before);
        const heights = await renderedHeights(page);
        expect(Object.keys(heights).length).toBeGreaterThan(4);
        for (const height of Object.values(heights)) expect(height).toBe(40);
        expect(await pinnedRegion(page, 'bottom')).toEqual({ rows: [40], height: 40 });
        // Views built later (collapse, sort) keep the new height.
        await page.evaluate(() => window.sizingHarness.get().collapseAllGroups());
        await frames(page);
        for (const height of Object.values(await renderedHeights(page))) expect(height).toBe(40);
        // The source rows shown again after pivot take the new height too.
        await page.evaluate(() => window.sizingHarness.get().setPivot(false));
        await frames(page);
        const source = await renderedHeights(page);
        expect(Object.keys(source).length).toBeGreaterThan(4);
        for (const [index, height] of Object.entries(source))
            expect(height).toBe(variable === 'even' && Number(index) % 2 === 0 ? 60 : 40);
    }
});

test('a failed pivot change leaves the grid as it was and can be called again', async ({
    page,
}) => {
    // Before the geometry is accepted (getHeight throws) and after it (focus reconcile throws).
    for (const failure of ['failNextHeightCall', 'failNextFocusReconcile'] as const) {
        await open(page, {
            rows: 600,
            pivot: true,
            pinned: true,
            pinnedTotals: true,
            variable: 'even',
        });
        await page.evaluate(() => window.sizingHarness.get().expandAllGroups());
        await frames(page);
        await page.evaluate(() => {
            document.querySelector<HTMLElement>('#main .grid-body-viewport')!.scrollTop =
                151 * 26 + 10;
        });
        await frames(page);
        const before = await topRow(page);
        expect(before).toEqual({ index: 151, offset: -10, height: 26 });
        const result = await page.evaluate((name) => {
            const grid = window.sizingHarness.get();
            window.sizingHarness[name]();
            let message: string | null = null;
            try {
                grid.setRowHeight(40);
            } catch (cause) {
                message = (cause as Error).message;
            }
            return {
                message,
                height: grid.getRowHeight(),
                property: document
                    .querySelector<HTMLElement>('#main .grid-container')!
                    .style.getPropertyValue('--next-grid-row-height'),
            };
        }, failure);
        expect(result.message, failure).not.toBeNull();
        expect(result, failure).toMatchObject({ height: 26, property: '26px' });
        await frames(page);
        await frames(page);
        expect(await topRow(page), failure).toEqual(before);
        for (const height of Object.values(await renderedHeights(page)))
            expect(height, failure).toBe(26);
        expect(await pinnedRegion(page, 'bottom'), failure).toEqual({ rows: [26], height: 26 });

        await page.evaluate(() => window.sizingHarness.get().setRowHeight(40));
        await frames(page);
        expect(await topRow(page), failure).toMatchObject({ index: 151, height: 40 });
        for (const height of Object.values(await renderedHeights(page)))
            expect(height, failure).toBe(40);
        expect(await pinnedRegion(page, 'bottom'), failure).toEqual({ rows: [40], height: 40 });
        // The supplied pins, suspended under pivot, come back with the new height.
        await page.evaluate(() => window.sizingHarness.get().setPivot(false));
        await frames(page);
        expect(await pinnedRegion(page, 'top'), failure).toEqual({ rows: [60, 60], height: 120 });
        expect(await pinnedRegion(page, 'bottom'), failure).toEqual({ rows: [40], height: 40 });
    }
});

test('server pivot result rows take the new height', async ({ page }) => {
    await page.goto('/pivot-remote.html');
    await expect(page.locator('#status')).toHaveText('ready');
    await page.evaluate(async () => {
        const { grid, config } = await import('./pivot-remote.ts');
        grid.setPivot(config);
    });
    await expect(page.getByRole('button', { name: 'Expand Region 01' })).toBeVisible();
    await frames(page);
    const heightsOf = (): Promise<number[]> =>
        page.evaluate(() =>
            [...document.querySelectorAll<HTMLElement>('.grid-body-viewport .grid-row')]
                .filter((row) => row.style.display !== 'none')
                .map((row) => row.getBoundingClientRect().height)
                .filter((height) => height > 0),
        );
    const calls = await page.evaluate(
        async () => (await import('./pivot-remote.ts')).server.calls.length,
    );
    expect(new Set(await heightsOf())).toEqual(new Set([26]));
    await page.evaluate(async () => (await import('./pivot-remote.ts')).grid.setRowHeight(40));
    await frames(page);
    const after = await heightsOf();
    expect(after.length).toBeGreaterThan(2);
    expect(new Set(after)).toEqual(new Set([40]));
    const pinned = await page.evaluate(() =>
        [...document.querySelectorAll<HTMLElement>('.grid-pinned-rows-bottom [role=row]')]
            .map((row) => row.getBoundingClientRect().height)
            .filter((height) => height > 0),
    );
    expect(pinned.length).toBeGreaterThan(0);
    expect(new Set(pinned)).toEqual(new Set([40]));
    expect(
        await page.evaluate(async () => (await import('./pivot-remote.ts')).server.calls.length),
    ).toBe(calls);
});

/** The rendered body rows from the top: height and the text of the id cell (empty on groups). */
async function renderedRows(
    page: Page,
): Promise<{ index: number; id: string; height: number; loading: boolean }[]> {
    return page.evaluate(() => {
        const viewport = document.querySelector<HTMLElement>('#main .grid-body-viewport')!;
        return [...viewport.querySelectorAll<HTMLElement>('.grid-row[data-row-index]')]
            .filter((row) => row.style.display !== 'none' && !row.closest('.grid-pinned-rows'))
            .map((row) => ({
                index: Number(row.dataset.rowIndex),
                id: row.querySelector('.grid-cell[data-column-id="id"]')?.textContent ?? '',
                height: row.getBoundingClientRect().height,
                loading: row.querySelector('.grid-cell-loading') !== null,
            }))
            .filter((row) => row.height > 0)
            .sort((a, b) => a.index - b.index);
    });
}

/** Scrolls about `rows` rows down and waits until the rendered rows show loaded data. */
async function scrollToLoaded(page: Page, rows: number): Promise<void> {
    await page.evaluate((count) => {
        const viewport = document.querySelector<HTMLElement>('#main .grid-body-viewport')!;
        viewport.scrollTop = count * window.sizingHarness.get().getRowHeight() + 7;
    }, rows);
    await expect
        .poll(async () => {
            const rendered = await renderedRows(page);
            return rendered.length > 4 && rendered.every((row) => !row.loading);
        })
        .toBe(true);
    await frames(page);
}

function remoteRequests(page: Page): Promise<number> {
    return page.evaluate(() => window.sizingHarness.getRemoteRequests());
}

test('infinite rows: loaded blocks are not requested again', async ({ page }) => {
    for (const variable of [undefined, 'even'] as const) {
        const failure = `variable heights: ${variable ?? 'off'}`;
        await open(page, { remote: 'infinite', rows: 1_000, variable });
        await scrollToLoaded(page, 301);
        const before = await topRow(page);
        expect(before.index, failure).toBeGreaterThan(100);
        const requests = await remoteRequests(page);

        await page.evaluate(() => window.sizingHarness.get().setRowHeight(40));
        await frames(page);
        const after = await topRow(page);
        expect(after.index, failure).toBe(before.index);
        expect(after.offset / after.height, failure).toBeCloseTo(before.offset / before.height, 1);
        const rows = await renderedRows(page);
        expect(rows.length, failure).toBeGreaterThan(4);
        for (const row of rows) {
            expect(row.loading, failure).toBe(false);
            expect(row.height, failure).toBe(
                variable === 'even' && Number(row.id) % 2 === 0 ? 60 : 40,
            );
        }
        expect(await remoteRequests(page), failure).toBe(requests);

        // Rows loaded after the change, and from a new datasource, take the new height.
        await scrollToLoaded(page, 850);
        for (const row of await renderedRows(page))
            expect(row.height, failure).toBe(
                variable === 'even' && Number(row.id) % 2 === 0 ? 60 : 40,
            );
        await page.evaluate(() => window.sizingHarness.replaceDatasource(1_000));
        await scrollToLoaded(page, 120);
        for (const row of await renderedRows(page))
            expect(row.height, failure).toBe(
                variable === 'even' && Number(row.id) % 2 === 0 ? 60 : 40,
            );
    }
});

test('a scrolled server hierarchy takes a new datasource', async ({ page }) => {
    for (const variable of ['none', 'even'] as const) {
        await open(page, { remote: 'hierarchy', rows: 600, variable });
        await page.evaluate(() => {
            document.querySelector<HTMLElement>('#main .grid-body-viewport')!.scrollTop = 3000;
        });
        // Wait for the blocks under the new position, so some rows of the view are loaded and
        // others, further down, are not.
        await expect
            .poll(() =>
                topRow(page).then(
                    (row) => row.index,
                    () => -1,
                ),
            )
            .toBeGreaterThan(50);
        const error = await page.evaluate(() => {
            try {
                window.sizingHarness.replaceDatasource(600);
                return null;
            } catch (cause) {
                return (cause as Error).message;
            }
        });
        expect(error).toBeNull();
        // The rows of the new datasource load and render.
        await expect(page.locator('#main .grid-row[data-row-index="0"]')).toBeVisible();
    }
});

test('server hierarchy rows take the new height', async ({ page }) => {
    for (const variable of [undefined, 'none', 'even'] as const) {
        const failure = `variable heights: ${variable ?? 'off'}`;
        const expected = (id: string): number =>
            variable === 'even' && id !== '' && Number(id) % 2 === 0 ? 60 : 40;
        // Three teams of 334 rows: each team loads its leaves in blocks of 100.
        await open(page, { remote: 'hierarchy', rows: 1_002, variable });
        await scrollToLoaded(page, 40);
        const before = await topRow(page);
        expect(before.index, failure).toBeGreaterThan(10);
        const requests = await remoteRequests(page);

        await page.evaluate(() => window.sizingHarness.get().setRowHeight(40));
        await frames(page);
        const after = await topRow(page);
        expect(after.index, failure).toBe(before.index);
        // The top row keeps the same fraction of its height above the viewport.
        expect(
            Math.abs(after.offset - (before.offset / before.height) * after.height),
            failure,
        ).toBeLessThanOrEqual(1);
        const rows = await renderedRows(page);
        expect(rows.length, failure).toBeGreaterThan(4);
        for (const row of rows) expect(row.height, failure).toBe(expected(row.id));
        expect(await remoteRequests(page), failure).toBe(requests);

        // Leaves never loaded before the change, and a new datasource, use the new height.
        await scrollToLoaded(page, 666);
        const later = await renderedRows(page);
        for (const row of later) expect(row.height, failure).toBe(expected(row.id));
        // The new datasource is given at the top; keeping a scrolled top row of a variable-height
        // hierarchy across a datasource replacement is not what this test is about.
        await page.evaluate(() => {
            document.querySelector<HTMLElement>('#main .grid-body-viewport')!.scrollTop = 0;
        });
        await frames(page);
        await page.evaluate(() => window.sizingHarness.replaceDatasource(1_002));
        await scrollToLoaded(page, 20);
        for (const row of await renderedRows(page))
            expect(row.height, failure).toBe(expected(row.id));
    }
});

test('a failed change on server hierarchy rows leaves them as they were', async ({ page }) => {
    await open(page, { remote: 'hierarchy', rows: 1_002, variable: 'even' });
    await scrollToLoaded(page, 40);
    const before = await renderedRows(page);
    const top = await topRow(page);
    const requests = await remoteRequests(page);
    const message = await page.evaluate(() => {
        window.sizingHarness.failNextHeightCall();
        try {
            window.sizingHarness.get().setRowHeight(40);
            return null;
        } catch (error) {
            return (error as Error).message;
        }
    });
    expect(message).toContain('height callback failed');
    await frames(page);
    expect(await page.evaluate(() => window.sizingHarness.get().getRowHeight())).toBe(26);
    expect(await renderedRows(page)).toEqual(before);
    expect(await topRow(page)).toEqual(top);

    await page.evaluate(() => window.sizingHarness.get().setRowHeight(40));
    await frames(page);
    const rows = await renderedRows(page);
    expect(rows.length).toBeGreaterThan(4);
    for (const row of rows)
        expect(row.height).toBe(row.id !== '' && Number(row.id) % 2 === 0 ? 60 : 40);
    expect(await remoteRequests(page)).toBe(requests);
});
