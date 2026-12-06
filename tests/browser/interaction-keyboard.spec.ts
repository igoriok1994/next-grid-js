import { expect, test } from '@playwright/test';

test.beforeEach(async ({ page }) => {
    await page.goto('/interaction-grid.html');
    await page.waitForFunction(() => window.nextGridInteractionFixture?.stats.frames.length > 1);
});

test('queued menu recovery never overrides a footer control chosen after the transaction', async ({
    page,
}) => {
    await page.evaluate(() => {
        const f = window.nextGridInteractionFixture;
        f.create({ rows: 100 });
        f.grid.setPaginationState({ enabled: true, page: 0, pageSize: 20 });
    });
    const next = page.getByRole('button', { name: 'Next page', exact: true });
    await expect(next).toBeVisible();
    await page.evaluate(() => window.nextGridInteractionFixture.grid.setFocusedHeader('c1'));
    await expect(page.getByRole('grid')).toHaveAttribute('aria-activedescendant', /headers/);
    await page.keyboard.press('Shift+F10');
    await expect(page.getByRole('menu')).toBeVisible();
    await page.evaluate(() => {
        const f = window.nextGridInteractionFixture;
        f.grid.addEventListener('focusChanged', () =>
            document.querySelector<HTMLButtonElement>('#grid [aria-label="Next page"]')!.focus(),
        );
        f.grid.setColumnVisibility('c1', false);
    });
    await page.evaluate(
        () =>
            new Promise<void>((resolve) =>
                requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
            ),
    );
    await expect(next).toBeFocused();
    await expect(page.getByRole('grid')).not.toHaveAttribute('aria-activedescendant');
});

test('keyboard Tab exits directly, reverse Tab reenters and restores the logical cell', async ({
    page,
}) => {
    const root = page.locator('#grid [role="grid"]');
    await page.locator('#before').focus();
    await page.keyboard.press('Tab');
    await expect(root).toBeFocused();
    await page.evaluate(() =>
        window.nextGridInteractionFixture.grid.setFocusedCell({
            row: { displayIndex: 7 },
            colId: 'c3',
        }),
    );
    await page.keyboard.press('Tab');
    expect(
        await page.evaluate(() => ({
            id: document.activeElement?.id,
            className: document.activeElement?.className,
        })),
    ).toEqual({ id: 'after', className: '' });
    await expect(page.locator('#after')).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(root).toBeFocused();
    expect(
        await page.evaluate(() => window.nextGridInteractionFixture.grid.getFocusPosition()),
    ).toEqual({ kind: 'cell', rowId: '7', displayIndex: 7, colId: 'c3' });
    await page.keyboard.press('Shift+Tab');
    await expect(page.locator('#before')).toBeFocused();
});

for (const direction of ['ltr', 'rtl'] as const) {
    test(`keyboard navigation covers header, physical arrows and current-page bounds (${direction})`, async ({
        page,
    }) => {
        await page.evaluate(
            (direction) =>
                window.nextGridInteractionFixture.create({
                    direction,
                    pinned: true,
                    groups: true,
                    rows: 100,
                    columns: 20,
                    rowHeight: 37,
                }),
            direction,
        );
        await page.evaluate(() =>
            window.nextGridInteractionFixture.grid.setFocusedCell({
                row: { displayIndex: 0 },
                colId: 'c3',
            }),
        );
        await page.keyboard.press('ArrowUp');
        await expect
            .poll(() =>
                page.evaluate(() => window.nextGridInteractionFixture.grid.getFocusPosition()),
            )
            .toEqual({ kind: 'header', colId: 'c3' });
        await page.keyboard.press('ArrowRight');
        await expect
            .poll(() =>
                page.evaluate(() => {
                    const focus = window.nextGridInteractionFixture.grid.getFocusPosition();
                    return focus && focus.kind !== 'fullWidth' ? focus.colId : null;
                }),
            )
            .toBe(direction === 'ltr' ? 'c4' : 'c2');
        await page.keyboard.press('Home');
        await page.keyboard.press('ArrowDown');
        await expect
            .poll(() =>
                page.evaluate(() => window.nextGridInteractionFixture.grid.getFocusPosition()),
            )
            .toEqual({ kind: 'cell', rowId: '0', displayIndex: 0, colId: 'c0' });
        const step = await page
            .locator('#grid .grid-body-viewport')
            .evaluate((node) => Math.max(1, Math.floor(node.clientHeight / 37) - 1));
        await page.keyboard.press('PageDown');
        await expect
            .poll(() =>
                page.evaluate(() => window.nextGridInteractionFixture.grid.getFocusPosition()),
            )
            .toEqual({ kind: 'cell', rowId: String(step), displayIndex: step, colId: 'c0' });
        await page.evaluate(() =>
            window.nextGridInteractionFixture.grid.setPaginationState({
                enabled: true,
                page: 2,
                pageSize: 10,
            }),
        );
        await page.keyboard.press('Control+End');
        await expect
            .poll(() =>
                page.evaluate(() => window.nextGridInteractionFixture.grid.getFocusPosition()),
            )
            .toEqual({ kind: 'cell', rowId: '29', displayIndex: 9, colId: 'c19' });
        await page.keyboard.press('ArrowDown');
        expect(
            await page.evaluate(
                () => window.nextGridInteractionFixture.grid.getPaginationState().page,
            ),
        ).toBe(2);
        await page.keyboard.press('Control+Home');
        await expect
            .poll(() =>
                page.evaluate(() => window.nextGridInteractionFixture.grid.getFocusPosition()),
            )
            .toEqual({ kind: 'cell', rowId: '20', displayIndex: 0, colId: 'c0' });
    });
}

test('keyboard header sort and additive sort run exactly one existing command', async ({
    page,
}) => {
    await page.evaluate(() => window.nextGridInteractionFixture.grid.setFocusedHeader('c0'));
    await page.keyboard.press('Enter');
    await expect
        .poll(() => page.evaluate(() => window.nextGridInteractionFixture.grid.getSortModel()))
        .toEqual([{ colId: 'c0', direction: 'asc' }]);
    await page.evaluate(() => window.nextGridInteractionFixture.grid.setFocusedHeader('c1'));
    await page.keyboard.press('Shift+Space');
    await expect
        .poll(() => page.evaluate(() => window.nextGridInteractionFixture.grid.getSortModel()))
        .toEqual([
            { colId: 'c0', direction: 'asc' },
            { colId: 'c1', direction: 'asc' },
        ]);
    expect(
        await page.evaluate(
            () =>
                window.nextGridInteractionFixture.stats.events.filter(
                    (type) => type === 'sortChanged',
                ).length,
        ),
    ).toBe(2);
});

test('keyboard opens menu from the root logical anchor and Escape returns to navigation', async ({
    page,
}) => {
    const root = page.locator('#grid [role="grid"]');
    await page.evaluate(() => window.nextGridInteractionFixture.grid.setFocusedHeader('c4'));
    await page.keyboard.press('Alt+ArrowDown');
    const menu = page.locator('#grid .grid-column-menu');
    await expect(menu).toBeVisible();
    await expect(menu).toHaveAttribute('data-column-id', 'c4');
    await expect(menu.locator('button:enabled').first()).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(root).toBeFocused();
    await page.keyboard.press('Shift+F10');
    await expect(menu).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(root).toBeFocused();
});

test('keyboard F2 cycles only active header controls and delegates resize and reorder', async ({
    page,
}) => {
    await page.evaluate(() => window.nextGridInteractionFixture.create({ controls: true }));
    await page.evaluate(() => window.nextGridInteractionFixture.grid.setFocusedHeader('c2'));
    await expect(page.locator('#grid [role="grid"]')).toHaveAttribute(
        'aria-activedescendant',
        /cell-/,
    );
    const header = page.locator('#grid .grid-header-cell[data-column-id="c2"]');
    await page.keyboard.press('F2');
    await expect(header.locator('[data-header-control="reorder"]')).toBeFocused();
    await page.keyboard.press('ArrowRight');
    await expect
        .poll(() =>
            page.evaluate(
                () => window.nextGridInteractionFixture.grid.getColumnState().columns[3].colId,
            ),
        )
        .toBe('c2');
    await expect(header.locator('[data-header-control="reorder"]')).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(header.locator('[data-header-control="resize"]')).toBeFocused();
    const width = await page.evaluate(
        () =>
            window.nextGridInteractionFixture.grid
                .getColumnState()
                .columns.find((column) => column.colId === 'c2')!.width,
    );
    await page.keyboard.press('ArrowRight');
    await expect
        .poll(() =>
            page.evaluate(
                () =>
                    window.nextGridInteractionFixture.grid
                        .getColumnState()
                        .columns.find((column) => column.colId === 'c2')!.width,
            ),
        )
        .toBe(width + 10);
    // The width change rebinds the header in the next frame; focus returns to the handle then.
    await expect(header.locator('[data-header-control="resize"]')).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(header.locator('[data-header-control="menu"]')).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(header.locator('[data-header-control="reorder"]')).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(header.locator('[data-header-control="menu"]')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.locator('#grid [role="grid"]')).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.locator('#after')).toBeFocused();
});

test('keyboard ignores composition, prevented keys, browser modifiers and editable targets', async ({
    page,
}) => {
    await page.evaluate(() => window.nextGridInteractionFixture.grid.setFocusedHeader('c2'));
    const result = await page.evaluate(() => {
        const root = document.querySelector<HTMLElement>('#grid [role="grid"]')!;
        const ignored = [
            new KeyboardEvent('keydown', {
                key: 'Enter',
                bubbles: true,
                cancelable: true,
                isComposing: true,
            }),
            new KeyboardEvent('keydown', {
                key: 'ArrowDown',
                bubbles: true,
                cancelable: true,
                keyCode: 229,
            }),
            new KeyboardEvent('keydown', {
                key: 'Enter',
                bubbles: true,
                cancelable: true,
                ctrlKey: true,
            }),
            new KeyboardEvent('keydown', {
                key: '+',
                bubbles: true,
                cancelable: true,
                ctrlKey: true,
            }),
            new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }),
        ];
        ignored.at(-1)!.preventDefault();
        const before = window.nextGridInteractionFixture.stats.events.length;
        for (const event of ignored) root.dispatchEvent(event);
        const input = document.createElement('input');
        root.append(input);
        input.focus();
        const editable = new KeyboardEvent('keydown', {
            key: 'ArrowDown',
            bubbles: true,
            cancelable: true,
        });
        input.dispatchEvent(editable);
        const after = window.nextGridInteractionFixture.stats.events.length;
        input.remove();
        return {
            before,
            after,
            ignored: ignored.map((event) => event.defaultPrevented),
            editable: editable.defaultPrevented,
        };
    });
    expect(result.after).toBe(result.before);
    expect(result.ignored).toEqual([false, false, false, false, true]);
    expect(result.editable).toBe(false);
    await page.evaluate(() => window.nextGridInteractionFixture.grid.setFocusedHeader('c2'));
    await page.keyboard.press('ArrowDown');
    await expect
        .poll(() =>
            page.evaluate(() => window.nextGridInteractionFixture.grid.getFocusPosition()?.kind),
        )
        .toBe('cell');
});

test('keyboard native resize and reorder ignore composition and modified browser shortcuts', async ({
    page,
}) => {
    await page.evaluate(() => window.nextGridInteractionFixture.create({ controls: true }));
    const result = await page.evaluate(() => {
        const f = window.nextGridInteractionFixture;
        const before = f.grid.getColumnState();
        const header = document.querySelector('#grid .grid-header-cell[data-column-id="c2"]')!;
        const events: boolean[] = [];
        for (const kind of ['resize', 'reorder']) {
            const target = header.querySelector<HTMLElement>(`[data-header-control="${kind}"]`)!;
            target.focus();
            for (const init of [
                { isComposing: true },
                { keyCode: 229 },
                { ctrlKey: true },
                { metaKey: true },
                { altKey: true },
            ]) {
                const event = new KeyboardEvent('keydown', {
                    key: 'ArrowRight',
                    bubbles: true,
                    cancelable: true,
                    ...init,
                });
                target.dispatchEvent(event);
                events.push(event.defaultPrevented);
            }
        }
        return { before, after: f.grid.getColumnState(), events };
    });
    expect(result.after).toEqual(result.before);
    expect(result.events).toEqual(Array(10).fill(false));
});

test('keyboard control and menu recovery use logical IDs after pin, hide and recycle', async ({
    page,
}) => {
    await page.evaluate(() =>
        window.nextGridInteractionFixture.create({ controls: true, columns: 100 }),
    );
    await page.evaluate(() => window.nextGridInteractionFixture.grid.setFocusedHeader('c2'));
    await page.keyboard.press('F2');
    await page.evaluate(() =>
        window.nextGridInteractionFixture.grid.setColumnPinned('c2', 'start'),
    );
    const activeHeader = (): Promise<string | null> =>
        page.evaluate(
            () =>
                document.activeElement?.closest<HTMLElement>('.grid-header-cell')?.dataset
                    .columnId ?? null,
        );
    await expect.poll(activeHeader).toBe('c2');
    await page.evaluate(() =>
        window.nextGridInteractionFixture.grid.setColumnVisibility('c2', false),
    );
    await expect.poll(activeHeader).toBe('c0');
    await page.keyboard.press('Escape');
    await expect(page.locator('#grid [role="grid"]')).toBeFocused();
    await page.evaluate(() => window.nextGridInteractionFixture.grid.setFocusedHeader('c4'));
    await page.keyboard.press('Alt+ArrowDown');
    await expect(page.locator('.grid-column-menu')).toBeVisible();
    await page.evaluate(() =>
        window.nextGridInteractionFixture.grid.setColumnVisibility('c4', false),
    );
    await expect(page.locator('.grid-column-menu')).toBeHidden();
    await expect(page.locator('#grid [role="grid"]')).toBeFocused();
    expect(
        await page.evaluate(() => {
            const focus = window.nextGridInteractionFixture.grid.getFocusPosition();
            return focus && focus.kind !== 'fullWidth' ? focus.colId : null;
        }),
    ).toBe('c5');
    await page.evaluate(() => window.nextGridInteractionFixture.grid.setFocusedHeader('c3'));
    await page.keyboard.press('F2');
    await page.evaluate(() => {
        window.nextGridInteractionFixture.grid.ensureColumnVisible('c99', 'end');
        document.querySelector<HTMLButtonElement>('#after')!.focus();
    });
    await expect(page.locator('#after')).toBeFocused();
    await page.waitForFunction(
        () => !!document.querySelector('#grid .grid-header-cell[data-column-id="c99"]'),
    );
    await expect(page.locator('#after')).toBeFocused();
});

test('keyboard parks owned control focus before synchronous pinned surface hiding', async ({
    page,
}) => {
    await page.evaluate(() => {
        const f = window.nextGridInteractionFixture;
        f.create({ controls: true, columns: 100 });
        f.grid.setColumnPinned('c2', 'start');
        f.grid.setFocusedHeader('c2');
    });
    await page.keyboard.press('F2');
    await expect(
        page.locator(
            '.grid-header-pinned-left [data-column-id="c2"] [data-header-control="reorder"]',
        ),
    ).toBeFocused();
    const result = await page.evaluate(() => {
        const f = window.nextGridInteractionFixture;
        const root = document.querySelector<HTMLElement>('#grid [role="grid"]')!;
        const attempts: string[] = [];
        root.addEventListener(
            'focus',
            () => {
                for (const command of [
                    (): void => f.grid.clearRowSelection(),
                    (): void => f.grid.destroy(),
                ]) {
                    try {
                        command();
                        attempts.push('accepted');
                    } catch (error) {
                        attempts.push((error as Error).message);
                    }
                }
            },
            { once: true },
        );
        f.grid.setColumnVisibility('c2', false);
        return {
            parked: document.activeElement === root,
            hidden:
                getComputedStyle(document.querySelector('.grid-header-pinned-left')!).display ===
                'none',
            attempts,
        };
    });
    expect(result.hidden).toBe(true);
    expect(result.parked).toBe(true);
    expect(result.attempts).toHaveLength(2);
    expect(result.attempts.every((message) => message.includes('Cannot mutate grid during'))).toBe(
        true,
    );
    await expect
        .poll(() =>
            page.evaluate(
                () =>
                    document.activeElement?.closest<HTMLElement>('.grid-header-cell')?.dataset
                        .columnId ?? null,
            ),
        )
        .toBe('c0');
});

test('keyboard passive header recycling recovers to the root without chasing scroll', async ({
    page,
}) => {
    await page.evaluate(() =>
        window.nextGridInteractionFixture.create({ controls: true, columns: 100 }),
    );
    await page.evaluate(() => window.nextGridInteractionFixture.grid.setFocusedHeader('c3'));
    await page.keyboard.press('F2');
    await expect(
        page.locator('[data-column-id="c3"] [data-header-control="reorder"]'),
    ).toBeFocused();
    await page.evaluate(() => {
        const viewport = document.querySelector<HTMLElement>('#grid .grid-body-viewport')!;
        viewport.scrollLeft = viewport.scrollWidth;
        viewport.dispatchEvent(new Event('scroll'));
    });
    await page.waitForFunction(
        () => !!document.querySelector('#grid .grid-header-cell[data-column-id="c99"]'),
    );
    await expect(page.locator('#grid [role="grid"]')).toBeFocused();
    expect(
        await page.evaluate(() => window.nextGridInteractionFixture.grid.getFocusPosition()),
    ).toEqual({ kind: 'header', colId: 'c3' });
    expect(
        await page.locator('#grid .grid-body-viewport').evaluate((node) => node.scrollLeft),
    ).toBeGreaterThan(8000);
});

test('keyboard native menu shortcuts ignore composition', async ({ page }) => {
    const result = await page.evaluate(() => {
        const trigger = document.querySelector<HTMLElement>(
            '#grid [data-column-id="c2"] [data-header-control="menu"]',
        )!;
        trigger.focus();
        const composing = new KeyboardEvent('keydown', {
            key: 'ArrowDown',
            altKey: true,
            isComposing: true,
            bubbles: true,
            cancelable: true,
        });
        trigger.dispatchEvent(composing);
        return {
            handled: composing.defaultPrevented,
            hidden: document.querySelector<HTMLElement>('.grid-column-menu')!.hidden,
        };
    });
    expect(result).toEqual({ handled: false, hidden: true });
});

test('keyboard editable native header descendants keep their own arrow keys', async ({ page }) => {
    await page.evaluate(() => window.nextGridInteractionFixture.create({ controls: true }));
    const editable = await page.evaluate(() => {
        const f = window.nextGridInteractionFixture;
        const handle = document.querySelector(
            '#grid [data-column-id="c2"] [data-header-control="resize"]',
        )!;
        const input = document.createElement('input');
        handle.append(input);
        input.focus();
        const before = f.grid.getColumnState();
        const key = new KeyboardEvent('keydown', {
            key: 'ArrowRight',
            bubbles: true,
            cancelable: true,
        });
        input.dispatchEvent(key);
        return { before, after: f.grid.getColumnState(), handled: key.defaultPrevented };
    });
    expect(editable.after).toEqual(editable.before);
    expect(editable.handled).toBe(false);
});

test('keyboard menu recovery never overrides external focus chosen during its focus event', async ({
    page,
}) => {
    await page.evaluate(() => window.nextGridInteractionFixture.grid.setFocusedHeader('c4'));
    await page.keyboard.press('Alt+ArrowDown');
    await expect(page.locator('.grid-column-menu')).toBeVisible();
    await page.evaluate(() => {
        const grid = window.nextGridInteractionFixture.grid;
        grid.addEventListener('focusChanged', () =>
            document.querySelector<HTMLButtonElement>('#after')!.focus(),
        );
        grid.setColumnVisibility('c4', false);
    });
    await expect(page.locator('.grid-column-menu')).toBeHidden();
    await expect(page.locator('#after')).toBeFocused();
});

for (const direction of ['ltr', 'rtl'] as const) {
    test(`keyboard large lazy navigation stays bounded at the final scaled row (${direction})`, async ({
        page,
    }) => {
        await page.evaluate(
            (direction) =>
                window.nextGridInteractionFixture.create({
                    direction,
                    lazy: true,
                    rows: 1_000_000,
                    columns: 1000,
                    rowHeight: 57,
                    pinned: true,
                    groups: true,
                }),
            direction,
        );
        await page.locator('#before').focus();
        await page.keyboard.press('Tab');
        await page.keyboard.press('Control+End');
        await expect
            .poll(() =>
                page.evaluate(() => window.nextGridInteractionFixture.grid.getFocusPosition()),
            )
            .toEqual({ kind: 'cell', rowId: '999999', displayIndex: 999999, colId: 'c999' });
        await expect(page.locator('#grid [role="grid"]')).toHaveAttribute(
            'aria-activedescendant',
            /cell-/,
        );
        const stats = await page.evaluate(() => {
            const f = window.nextGridInteractionFixture;
            const root = document.querySelector('#grid [role="grid"]')!;
            const target = document.getElementById(root.getAttribute('aria-activedescendant')!)!;
            return {
                reads: f.stats.reads,
                ids: f.stats.ids,
                dom: f.stats.frames.at(-1)!.dom,
                owned: root.contains(target),
                colId: target.dataset.columnId,
            };
        });
        expect(stats.reads).toBeLessThan(2000);
        expect(stats.ids).toBeLessThan(500);
        expect(stats.dom.allocatedRows).toBeLessThan(100);
        expect(stats.dom.allocatedCells).toBeLessThan(1000);
        expect(stats.owned).toBe(true);
        expect(stats.colId).toBe('c999');
    });
}

test('keyboard queues an offscreen header menu only through the owned grid frame', async ({
    page,
}) => {
    const queued = await page.evaluate(() => {
        const f = window.nextGridInteractionFixture;
        f.create({ columns: 100 });
        const focused = f.grid.setFocusedHeader('c95');
        const root = document.querySelector<HTMLElement>('#grid [role="grid"]')!;
        const event = new KeyboardEvent('keydown', {
            key: 'ArrowDown',
            altKey: true,
            bubbles: true,
            cancelable: true,
        });
        root.dispatchEvent(event);
        return { focused, focus: f.grid.getFocusPosition(), handled: event.defaultPrevented };
    });
    expect(queued).toEqual({
        focused: true,
        focus: { kind: 'header', colId: 'c95' },
        handled: true,
    });
    await expect(page.locator('.grid-column-menu')).toBeVisible();
    await expect(page.locator('.grid-column-menu')).toHaveAttribute('data-column-id', 'c95');
    await page.keyboard.press('Escape');
    await page.evaluate(() => {
        const f = window.nextGridInteractionFixture;
        f.grid.setFocusedHeader('c1');
        const root = document.querySelector<HTMLElement>('#grid [role="grid"]')!;
        root.dispatchEvent(
            new KeyboardEvent('keydown', {
                key: 'ArrowDown',
                altKey: true,
                bubbles: true,
                cancelable: true,
            }),
        );
        document.querySelector<HTMLButtonElement>('#after')!.focus();
    });
    await expect(page.locator('#after')).toBeFocused();
    await page.waitForFunction(
        () => !!document.querySelector('#grid .grid-header-cell[data-column-id="c1"]'),
    );
    await expect(page.locator('.grid-column-menu')).toBeHidden();
    await expect(page.locator('#after')).toBeFocused();
});

test('keyboard disabled header actions and selection shortcuts remain unhandled', async ({
    page,
}) => {
    const result = await page.evaluate(() => {
        const f = window.nextGridInteractionFixture;
        f.create({ noMenu: true, noSort: true, controls: false });
        f.grid.setFocusedHeader('c2');
        const root = document.querySelector<HTMLElement>('#grid [role="grid"]')!;
        const state = JSON.stringify(f.grid.getState());
        const events = f.stats.events.length;
        const keys: KeyboardEventInit[] = [
            { key: 'Enter' },
            { key: ' ' },
            { key: 'F2' },
            { key: 'ArrowDown', altKey: true },
            { key: 'F10', shiftKey: true },
            { key: 'a', ctrlKey: true },
            { key: ' ', ctrlKey: true },
        ];
        const prevented = keys.map((key) => {
            const event = new KeyboardEvent('keydown', { ...key, bubbles: true, cancelable: true });
            root.dispatchEvent(event);
            return event.defaultPrevented;
        });
        return {
            prevented,
            unchanged:
                state === JSON.stringify(f.grid.getState()) && events === f.stats.events.length,
            focus: f.grid.getFocusPosition(),
        };
    });
    expect(result).toEqual({
        prevented: Array(7).fill(false),
        unchanged: true,
        focus: { kind: 'header', colId: 'c2' },
    });
    await expect(
        page.locator('.grid-column-menu, [data-header-control]:not([hidden])'),
    ).toHaveCount(0);
});

for (const direction of ['ltr', 'rtl'] as const) {
    test(`keyboard queued F2 enters only the newly bound logical header (${direction})`, async ({
        page,
    }) => {
        await page.evaluate((direction) => {
            const f = window.nextGridInteractionFixture;
            f.create({ columns: 100, controls: true, direction });
            f.grid.setFocusedHeader('c95');
            document
                .querySelector('#grid [role="grid"]')!
                .dispatchEvent(
                    new KeyboardEvent('keydown', { key: 'F2', bubbles: true, cancelable: true }),
                );
        }, direction);
        await expect(
            page.locator('.grid-header-cell[data-column-id="c95"] [data-header-control="reorder"]'),
        ).toBeFocused();
        await page.keyboard.press('Escape');
        await expect(page.locator('#grid [role="grid"]')).toBeFocused();
        await page.evaluate(() => {
            const f = window.nextGridInteractionFixture;
            f.grid.setFocusedHeader('c1');
            document
                .querySelector('#grid [role="grid"]')!
                .dispatchEvent(
                    new KeyboardEvent('keydown', { key: 'F2', bubbles: true, cancelable: true }),
                );
            document.querySelector<HTMLButtonElement>('#after')!.focus();
        });
        await page.waitForFunction(
            () => !!document.querySelector('.grid-header-cell[data-column-id="c1"]'),
        );
        await expect(page.locator('#after')).toBeFocused();
    });
}

test('keyboard queued menu recovery is cancelled by an outside nonfocusable pointer intent', async ({
    page,
}) => {
    await page.evaluate(() => window.nextGridInteractionFixture.grid.setFocusedHeader('c4'));
    await page.keyboard.press('Alt+ArrowDown');
    await expect(page.locator('.grid-column-menu')).toBeVisible();
    await page.evaluate(() => {
        window.nextGridInteractionFixture.grid.setColumnVisibility('c4', false);
        // Deterministic notification of outside pointer intent between cancellation and binding;
        // this does not claim native pointer focus behavior or touch handoff.
        document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    });
    await page.waitForFunction(
        () => !document.querySelector('.grid-header-cell[data-column-id="c4"]'),
    );
    await expect(page.locator('.grid-column-menu')).toBeHidden();
    expect(
        await page.evaluate(() =>
            document.querySelector('#grid [role="grid"]')!.contains(document.activeElement),
        ),
    ).toBe(false);
});

for (const colId of ['c2', 'c95']) {
    test(`keyboard menu provider failure is delivered once without frame retries (${colId})`, async ({
        page,
    }) => {
        const pageErrors: string[] = [];
        page.on('pageerror', (error) => pageErrors.push(error.message));
        await page.goto('/pinned-grid.html');
        await page.waitForFunction(() => window.nextGridPinnedFixture?.frames.length > 1);
        expect(
            await page.evaluate(() =>
                window.nextGridPinnedFixture.create({ menu: 'throwProvider' }),
            ),
        ).toBeNull();
        await page.waitForFunction(() => window.nextGridPinnedFixture.frames.length > 1);
        const result = await page.evaluate(async (colId) => {
            const f = window.nextGridPinnedFixture;
            const state = f.grid.getState();
            f.grid.setFocusedHeader(colId);
            const root = document.querySelector<HTMLElement>('#grid [role="grid"]')!;
            const event = new KeyboardEvent('keydown', {
                key: 'ArrowDown',
                altKey: true,
                bubbles: true,
                cancelable: true,
            });
            root.dispatchEvent(event);
            await new Promise<void>((resolve) =>
                requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
            );
            return {
                handled: event.defaultPrevented,
                errors: f.errors.map((error) => ({
                    operation: error.operation,
                    colId: error.colId,
                })),
                unchanged: JSON.stringify(f.grid.getState()) === JSON.stringify(state),
            };
        }, colId);
        expect(result).toEqual({
            handled: true,
            errors: [{ operation: 'columnMenuProvider', colId }],
            unchanged: true,
        });
        await expect(page.locator('.grid-column-menu')).toBeHidden();
        await expect(page.locator('#grid [role="grid"]')).toBeFocused();
        expect(pageErrors).toEqual([]);
    });
}
