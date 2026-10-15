import { expect, test, type Page } from '@playwright/test';

test.beforeEach(async ({ page }) => {
    await page.goto('/interaction-grid.html');
    await page.waitForFunction(() => window.nextGridInteractionFixture?.stats.frames.length > 1);
});

test('paused-clock pointer updates share one pending Grid frame and destroy cancels it', async ({
    page,
}) => {
    await page.evaluate(() =>
        window.nextGridInteractionFixture.create({
            lazy: true,
            rows: 1_000_000,
            cellSelection: { mode: 'range' },
        }),
    );
    await page.waitForFunction(() => window.nextGridInteractionFixture.stats.frames.length > 1);
    await page.clock.install();
    await page.clock.pauseAt(new Date(Date.now() + 1000));
    const start = await center(page, 0, 'c1');
    const edge = await page.evaluate(() => {
        const request = window.requestAnimationFrame.bind(window);
        const cancel = window.cancelAnimationFrame.bind(window);
        const pending = new Set<number>();
        let max = 0;
        window.requestAnimationFrame = (callback): number => {
            const id = request((time) => {
                pending.delete(id);
                callback(time);
            });
            pending.add(id);
            max = Math.max(max, pending.size);
            return id;
        };
        window.cancelAnimationFrame = (id): void => {
            pending.delete(id);
            cancel(id);
        };
        document.addEventListener(
            'phase4-schedule-probe',
            () => {
                window.requestAnimationFrame = request;
                window.cancelAnimationFrame = cancel;
                document.querySelector('#after')!.textContent = JSON.stringify({
                    max,
                    pending: pending.size,
                });
            },
            { once: true },
        );
        const body = document.querySelector<HTMLElement>('#grid .grid-body-viewport')!;
        const rect = body.getBoundingClientRect();
        return { x: rect.left + body.clientWidth - 20, y: rect.top + body.clientHeight - 1 };
    });
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(edge.x, edge.y, { steps: 20 });
    await page.clock.runFor(160);
    expect(
        await page.evaluate(
            () => document.querySelector<HTMLElement>('#grid .grid-body-viewport')!.scrollTop,
        ),
    ).toBeGreaterThan(0);
    await page.evaluate(() => {
        window.nextGridInteractionFixture.grid.destroy();
        document.dispatchEvent(new Event('phase4-schedule-probe'));
    });
    await page.mouse.up();
    expect(JSON.parse((await page.locator('#after').textContent())!)).toEqual({
        max: 1,
        pending: 0,
    });
});

test('release outside the grid commits the clamped endpoint without trapping page wheel', async ({
    page,
}) => {
    await page.evaluate(() => {
        window.nextGridInteractionFixture.create({ cellSelection: { mode: 'range' } });
        document.body.style.height = '2400px';
    });
    await page.waitForFunction(() => window.nextGridInteractionFixture.stats.frames.length > 1);
    const start = await center(page, 2, 'c1');
    const outside = await page.evaluate(() => {
        const rect = document.querySelector('#grid')!.getBoundingClientRect();
        return { x: rect.right + 40, y: rect.top + 220 };
    });
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(outside.x, outside.y, { steps: 6 });
    await page.mouse.wheel(0, 120);
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
    await page.mouse.up();
    await expect
        .poll(() =>
            page.evaluate(
                () => window.nextGridInteractionFixture.grid.getSelectionState().ranges.length,
            ),
        )
        .toBe(1);
    await expect(page.locator('#grid [role="grid"]')).not.toHaveClass(/grid-range-dragging/);
});

test('below-threshold release commits one combined click; Ctrl-add overflow is inert', async ({
    page,
}) => {
    await page.evaluate(() =>
        window.nextGridInteractionFixture.create({
            rows: 20,
            rowSelection: { mode: 'multiple' },
            cellSelection: { mode: 'range', maxRanges: 1 },
        }),
    );
    await page.waitForFunction(() => window.nextGridInteractionFixture.stats.frames.length > 1);
    const start = await center(page, 2, 'c1');
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(start.x + 1, start.y + 1);
    await page.mouse.up();
    await expect
        .poll(() =>
            page.evaluate(
                () => window.nextGridInteractionFixture.grid.getSelectionState().ranges.length,
            ),
        )
        .toBe(1);
    const before = await page.evaluate(() => ({
        state: window.nextGridInteractionFixture.grid.getSelectionState(),
        events: window.nextGridInteractionFixture.stats.events,
    }));
    expect(before.state.rowIds).toEqual(['2']);
    expect(before.events).toEqual(['selectionChanged', 'focusChanged', 'stateChanged']);
    const end = await center(page, 5, 'c3');
    await page.keyboard.down('Control');
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(end.x, end.y, { steps: 4 });
    await page.mouse.up();
    await page.keyboard.up('Control');
    expect(
        await page.evaluate(() => ({
            state: window.nextGridInteractionFixture.grid.getSelectionState(),
            events: window.nextGridInteractionFixture.stats.events,
        })),
    ).toEqual(before);
    await expect(page.locator('#grid [role="grid"]')).not.toHaveClass(/grid-range-dragging/);
});

test('reverse Ctrl drag adds and Shift drag replaces only the active cohort', async ({ page }) => {
    await page.evaluate(() =>
        window.nextGridInteractionFixture.create({ cellSelection: { mode: 'range' } }),
    );
    await page.waitForFunction(() => window.nextGridInteractionFixture.stats.frames.length > 1);
    const first = await center(page, 1, 'c0');
    await page.mouse.click(first.x, first.y);
    const start = await center(page, 5, 'c3');
    const end = await center(page, 3, 'c1');
    await page.keyboard.down('Control');
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(end.x, end.y, { steps: 4 });
    await page.mouse.up();
    await page.keyboard.up('Control');
    await expect
        .poll(() =>
            page.evaluate(
                () => window.nextGridInteractionFixture.grid.getSelectionState().ranges.length,
            ),
        )
        .toBe(2);
    const added = await page.evaluate(() =>
        window.nextGridInteractionFixture.grid.getSelectionState(),
    );
    expect(added.ranges[1].rows).toEqual({ kind: 'ids', rowIds: ['3', '4', '5'] });
    expect(added.ranges[1].colIds).toEqual(['c1', 'c2', 'c3']);
    const extended = await center(page, 7, 'c4');
    await page.keyboard.down('Shift');
    await page.mouse.move(end.x, end.y);
    await page.mouse.down();
    await page.mouse.move(extended.x, extended.y, { steps: 4 });
    await expect(
        page.locator('#grid .grid-row[data-row-index="1"] .grid-cell[data-column-id="c0"]'),
    ).toHaveClass(/grid-cell-selected/);
    await expect(
        page.locator('#grid .grid-row[data-row-index="3"] .grid-cell[data-column-id="c1"]'),
    ).not.toHaveClass(/grid-cell-selected/);
    await page.mouse.up();
    await page.keyboard.up('Shift');
    await expect
        .poll(() =>
            page.evaluate(
                () => window.nextGridInteractionFixture.grid.getSelectionState().ranges[1].rows,
            ),
        )
        .toEqual({ kind: 'ids', rowIds: ['5', '6', '7'] });
    const state = await page.evaluate(() =>
        window.nextGridInteractionFixture.grid.getSelectionState(),
    );
    expect(state.ranges[0]).toEqual(added.ranges[0]);
    expect(state.ranges[1].rangeId).toBe(added.ranges[1].rangeId);
    expect(state.ranges[1].colIds).toEqual(['c3', 'c4']);
});

for (const cause of ['blur', 'lostcapture', 'data', 'column', 'destroy'] as const) {
    test(`drag cancellation discards preview and capture (${cause})`, async ({ page }) => {
        await page.evaluate(() =>
            window.nextGridInteractionFixture.create({ cellSelection: { mode: 'range' } }),
        );
        await page.waitForFunction(() => window.nextGridInteractionFixture.stats.frames.length > 1);
        const start = await center(page, 2, 'c1');
        const end = await center(page, 4, 'c3');
        await page.evaluate(() => {
            const root = document.querySelector<HTMLElement>('#grid [role="grid"]')!;
            root.addEventListener(
                'pointerdown',
                (event) => {
                    root.dataset.probePointerId = String(event.pointerId);
                },
                { once: true },
            );
        });
        await page.mouse.move(start.x, start.y);
        await page.mouse.down();
        await page.mouse.move(end.x, end.y, { steps: 4 });
        await expect(page.locator('#grid [role="grid"]')).toHaveClass(/grid-range-dragging/);
        await page.evaluate((cause) => {
            const f = window.nextGridInteractionFixture;
            const root = document.querySelector<HTMLElement>('#grid [role="grid"]')!;
            if (cause === 'blur') window.dispatchEvent(new Event('blur'));
            if (cause === 'lostcapture') {
                const id = Number(root.dataset.probePointerId);
                if (!Number.isSafeInteger(id) || !root.hasPointerCapture(id))
                    throw new Error('Expected real pointer capture');
                root.releasePointerCapture(id);
            }
            if (cause === 'data') f.grid.setRowData([{ id: 9, value: 1 }]);
            if (cause === 'column') f.grid.setColumnVisibility('c2', false);
            if (cause === 'destroy') f.grid.destroy();
        }, cause);
        if (cause === 'lostcapture') await page.mouse.move(end.x + 1, end.y + 1);
        await page.mouse.up();
        if (cause === 'destroy') await expect(page.locator('#grid [role="grid"]')).toHaveCount(0);
        else {
            await expect(page.locator('#grid [role="grid"]')).not.toHaveClass(
                /grid-range-dragging/,
            );
            expect(
                await page.evaluate(
                    () => window.nextGridInteractionFixture.grid.getSelectionState().ranges,
                ),
            ).toEqual([]);
        }
    });
}

test('steady preview uses bounded existing nodes without per-cell rect reads or formatting', async ({
    page,
}) => {
    await page.evaluate(() =>
        window.nextGridInteractionFixture.create({ rows: 100, cellSelection: { mode: 'range' } }),
    );
    await page.waitForFunction(() => window.nextGridInteractionFixture.stats.frames.length > 1);
    const start = await center(page, 2, 'c1');
    const end = await center(page, 8, 'c3');
    const before = await page.evaluate(() => {
        const stats = { nodes: 0, cells: 0 };
        const create = Document.prototype.createElement;
        Document.prototype.createElement = function (
            ...args: Parameters<Document['createElement']>
        ): HTMLElement {
            stats.nodes++;
            return create.apply(this, args);
        };
        const rect = Element.prototype.getBoundingClientRect;
        Element.prototype.getBoundingClientRect = function (): DOMRect {
            if (this.classList.contains('grid-cell')) stats.cells++;
            return rect.call(this);
        };
        document.addEventListener(
            'phase4-probe',
            () => {
                Document.prototype.createElement = create;
                Element.prototype.getBoundingClientRect = rect;
                document.querySelector('#after')!.textContent = JSON.stringify(stats);
            },
            { once: true },
        );
        return window.nextGridInteractionFixture.stats.values;
    });
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(end.x, end.y, { steps: 12 });
    await expect(page.locator('#grid .grid-cell-selected').first()).toBeVisible();
    expect(await page.evaluate(() => window.nextGridInteractionFixture.stats.values)).toBe(before);
    await page.keyboard.press('Escape');
    await page.mouse.up();
    await page.evaluate(() => document.dispatchEvent(new Event('phase4-probe')));
    expect(JSON.parse((await page.locator('#after').textContent())!)).toEqual({
        nodes: 0,
        cells: 0,
    });
});

async function center(page: Page, row: number, col: string): Promise<{ x: number; y: number }> {
    const box = await page
        .locator(`#grid .grid-row[data-row-index="${row}"] .grid-cell[data-column-id="${col}"]`)
        .boundingBox();
    if (!box) throw new Error('Missing drag endpoint');
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

for (const direction of ['ltr', 'rtl'] as const) {
    test(`desktop drag previews across pins, commits once and preserves independent rows (${direction})`, async ({
        page,
    }) => {
        await page.evaluate((direction) => {
            const f = window.nextGridInteractionFixture;
            f.create({
                direction,
                pinned: true,
                groups: true,
                rows: 100,
                rowSelection: {
                    mode: 'multiple',
                    showCheckbox: true,
                    checkboxPlacement: 'selectionColumn',
                },
                cellSelection: { mode: 'range' },
            });
            f.grid.setRowSelected({ rowId: '3' }, true);
        }, direction);
        await page.waitForFunction(() => window.nextGridInteractionFixture.stats.frames.length > 1);
        const before = await page.evaluate(() => ({
            state: window.nextGridInteractionFixture.grid.getSelectionState(),
            events: window.nextGridInteractionFixture.stats.events.length,
        }));
        const start = await center(page, 1, 'c0');
        const end = await center(page, 4, 'c19');
        await page.mouse.move(start.x, start.y);
        await page.mouse.down();
        await page.mouse.move(end.x, end.y, { steps: 6 });
        await expect(page.locator('#grid .grid-cell-selected').first()).toBeVisible();
        expect(
            await page.evaluate(() => window.nextGridInteractionFixture.grid.getSelectionState()),
        ).toEqual(before.state);
        expect(
            await page.evaluate(() => window.nextGridInteractionFixture.stats.events.length),
        ).toBe(before.events);
        await page.mouse.up();
        await expect
            .poll(() =>
                page.evaluate(
                    () => window.nextGridInteractionFixture.grid.getSelectionState().ranges.length,
                ),
            )
            .toBe(1);
        const result = await page.evaluate(
            (offset) => ({
                state: window.nextGridInteractionFixture.grid.getSelectionState(),
                events: window.nextGridInteractionFixture.stats.events.slice(offset),
            }),
            before.events,
        );
        expect(result.state.rowIds).toEqual(['3']);
        expect(result.state.ranges[0].rows).toEqual({ kind: 'ids', rowIds: ['1', '2', '3', '4'] });
        expect(result.state.ranges[0].colIds).toHaveLength(20);
        expect(result.events).toEqual(['selectionChanged', 'focusChanged', 'stateChanged']);
        await expect(page.locator('#grid .grid-selection-column.grid-cell-selected')).toHaveCount(
            0,
        );
    });
}

test('Escape cancels preview and its synthetic click without clearing committed ranges', async ({
    page,
}) => {
    await page.evaluate(() => {
        const f = window.nextGridInteractionFixture;
        f.create({ cellSelection: { mode: 'range' } });
        f.grid.setCellRange(
            { row: { displayIndex: 0 }, colId: 'c0' },
            { row: { displayIndex: 1 }, colId: 'c1' },
        );
    });
    await page.waitForFunction(() => window.nextGridInteractionFixture.stats.frames.length > 1);
    const before = await page.evaluate(() => ({
        state: window.nextGridInteractionFixture.grid.getSelectionState(),
        events: window.nextGridInteractionFixture.stats.events.length,
    }));
    const start = await center(page, 3, 'c1');
    const end = await center(page, 5, 'c3');
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(end.x, end.y, { steps: 4 });
    await expect(page.locator('#grid [role="grid"]')).toHaveClass(/grid-range-dragging/);
    await page.keyboard.press('Escape');
    await page.mouse.up();
    await expect(page.locator('#grid [role="grid"]')).not.toHaveClass(/grid-range-dragging/);
    expect(
        await page.evaluate(() => window.nextGridInteractionFixture.grid.getSelectionState()),
    ).toEqual(before.state);
    expect(await page.evaluate(() => window.nextGridInteractionFixture.stats.events.length)).toBe(
        before.events,
    );
});

test('a newer API selection cancels the stale drag and survives release', async ({ page }) => {
    await page.evaluate(() =>
        window.nextGridInteractionFixture.create({ cellSelection: { mode: 'range' } }),
    );
    await page.waitForFunction(() => window.nextGridInteractionFixture.stats.frames.length > 1);
    const start = await center(page, 1, 'c1');
    const end = await center(page, 5, 'c3');
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(end.x, end.y, { steps: 4 });
    await expect(page.locator('#grid [role="grid"]')).toHaveClass(/grid-range-dragging/);
    const expected = await page.evaluate(() => {
        const f = window.nextGridInteractionFixture;
        f.grid.setCellRange(
            { row: { displayIndex: 8 }, colId: 'c0' },
            { row: { displayIndex: 8 }, colId: 'c0' },
        );
        return f.grid.getSelectionState();
    });
    await page.mouse.up();
    await expect(page.locator('#grid [role="grid"]')).not.toHaveClass(/grid-range-dragging/);
    expect(
        await page.evaluate(() => window.nextGridInteractionFixture.grid.getSelectionState()),
    ).toEqual(expected);
});

test('edge drag scrolls the sole owner on both axes with bounded DOM and no preview events', async ({
    page,
}) => {
    await page.evaluate(() =>
        window.nextGridInteractionFixture.create({
            lazy: true,
            rows: 1_000_000,
            columns: 1000,
            cellSelection: { mode: 'range' },
        }),
    );
    await page.waitForFunction(() => window.nextGridInteractionFixture.stats.frames.length > 1);
    const start = await center(page, 0, 'c0');
    const edge = await page.evaluate(() => {
        const body = document.querySelector<HTMLElement>('#grid .grid-body-viewport')!;
        const rect = body.getBoundingClientRect();
        return { x: rect.left + body.clientWidth - 1, y: rect.top + body.clientHeight - 1 };
    });
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(edge.x, edge.y, { steps: 5 });
    await page.waitForFunction(() => {
        const body = document.querySelector<HTMLElement>('#grid .grid-body-viewport')!;
        return body.scrollTop > 0 && body.scrollLeft > 0;
    });
    expect(await page.evaluate(() => window.nextGridInteractionFixture.stats.events)).toEqual([]);
    expect(await page.locator('#grid .grid-row').count()).toBeLessThan(150);
    expect(await page.locator('#grid .grid-cell').count()).toBeLessThan(2000);
    await page.mouse.up();
    await expect
        .poll(() =>
            page.evaluate(
                () => window.nextGridInteractionFixture.grid.getSelectionState().ranges.length,
            ),
        )
        .toBe(1);
    const state = await page.evaluate(() =>
        window.nextGridInteractionFixture.grid.getSelectionState(),
    );
    expect(state.ranges[0].rows.kind).toBe('sourceIntervals');
    expect(JSON.stringify(state).length).toBeLessThan(2000);
});
