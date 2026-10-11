import { expect, test } from '@playwright/test';
import type { RowAddress, CellAddress, ScrollAlignment } from '../../src/types';

test.beforeEach(async ({ page }) => {
    await page.goto('/interaction-grid.html');
    await expect(page.locator('.grid-row[data-row-index="0"]').first()).toBeVisible();
});

for (const direction of ['ltr', 'rtl'] as const) {
    test(`ensure scaled endpoints and center/pins without moving outer page (${direction})`, async ({
        page,
    }) => {
        await page.evaluate(
            (dir) =>
                window.nextGridInteractionFixture.create({
                    lazy: true,
                    rows: 1_000_000,
                    columns: 1000,
                    rowHeight: 57,
                    pinned: true,
                    groups: true,
                    direction: dir,
                }),
            direction,
        );
        await expect(page.locator('.grid-row[data-row-index="0"]').first()).toBeVisible();
        const outer = await page.evaluate(() => window.scrollY);
        expect(
            await page.evaluate(() =>
                window.nextGridInteractionFixture.grid.ensureCellVisible(
                    { row: { displayIndex: 999999 }, colId: 'c998' },
                    'end',
                ),
            ),
        ).toBe(true);
        const cell = page.locator(
            '.grid-row[data-row-index="999999"] .grid-cell[data-column-id="c998"]',
        );
        await expect(cell).toHaveText('999999:c998');
        const geometry = await cell.evaluate((element) => {
            const rect = element.getBoundingClientRect();
            const body = document.querySelector<HTMLElement>('.grid-body-viewport')!;
            const bounds = body.getBoundingClientRect();
            return {
                bottom: rect.bottom,
                top: rect.top,
                bodyBottom: bounds.top + body.clientHeight,
                bodyTop: bounds.top,
                scrollTop: body.scrollTop,
                max: body.scrollHeight - body.clientHeight,
            };
        });
        expect(Math.abs(geometry.scrollTop - geometry.max)).toBeLessThanOrEqual(1);
        expect(geometry.bottom).toBeLessThanOrEqual(geometry.bodyBottom + 1);
        expect(geometry.top).toBeGreaterThanOrEqual(geometry.bodyTop - 1);
        const left = await page.locator('.grid-body-viewport').evaluate((body) => body.scrollLeft);
        expect(
            await page.evaluate(() =>
                window.nextGridInteractionFixture.grid.ensureColumnVisible('c0'),
            ),
        ).toBe(true);
        expect(await page.locator('.grid-body-viewport').evaluate((body) => body.scrollLeft)).toBe(
            left,
        );
        expect(
            await page.evaluate(() =>
                window.nextGridInteractionFixture.grid.ensureCellVisible(
                    { row: { displayIndex: 0 }, colId: 'c1' },
                    'start',
                ),
            ),
        ).toBe(true);
        await expect(
            page.locator('.grid-row[data-row-index="0"] .grid-cell[data-column-id="c1"]'),
        ).toHaveText('0:c1');
        expect(await page.evaluate(() => window.scrollY)).toBe(outer);
        expect(
            (await page.evaluate(() => window.nextGridInteractionFixture.stats)).reads,
        ).toBeLessThan(100);
    });
}

test('nearest unchanged visibility does not reprocess, rebind, emit or schedule another frame', async ({
    page,
}) => {
    const before = await page.evaluate(() => window.nextGridInteractionFixture.stats);
    expect(
        await page.evaluate(() => {
            const api = window.nextGridInteractionFixture.grid;
            const observer = new MutationObserver((): void => undefined);
            observer.observe(document.querySelector('.grid-container')!, {
                attributes: true,
                subtree: true,
                attributeFilter: ['style'],
            });
            const coordinator = Reflect.get(api, 'surfaceCoordinator') as {
                synchronizeOffsets(): void;
            };
            const synchronize = coordinator.synchronizeOffsets;
            let synchronizations = 0;
            coordinator.synchronizeOffsets = (): void => {
                synchronizations++;
                synchronize.call(coordinator);
            };
            const accepted =
                api.ensureRowVisible({ displayIndex: 0 }) &&
                api.ensureColumnVisible('c0') &&
                api.ensureCellVisible({ row: { displayIndex: 0 }, colId: 'c0' });
            const styleWrites = observer.takeRecords().length;
            observer.disconnect();
            coordinator.synchronizeOffsets = synchronize;
            return { accepted, styleWrites, synchronizations };
        }),
    ).toEqual({ accepted: true, styleWrites: 0, synchronizations: 0 });
    await page.evaluate(
        () =>
            new Promise<void>((resolve) =>
                requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
            ),
    );
    const after = await page.evaluate(() => window.nextGridInteractionFixture.stats);
    expect(after).toEqual(before);
});

test('nonzero nearest and oversized column are idempotent after native binding', async ({
    page,
}) => {
    expect(
        await page.evaluate(() =>
            window.nextGridInteractionFixture.grid.ensureCellVisible(
                { row: { displayIndex: 50 }, colId: 'c10' },
                'center',
            ),
        ),
    ).toBe(true);
    await expect(
        page.locator('.grid-row[data-row-index="50"] .grid-cell[data-column-id="c10"]'),
    ).toBeVisible();
    const before = await page.evaluate(() => window.nextGridInteractionFixture.stats);
    for (let repeat = 0; repeat < 3; repeat++)
        expect(
            await page.evaluate(() =>
                window.nextGridInteractionFixture.grid.ensureCellVisible({
                    row: { displayIndex: 50 },
                    colId: 'c10',
                }),
            ),
        ).toBe(true);
    await page.evaluate(
        () =>
            new Promise<void>((resolve) =>
                requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
            ),
    );
    expect(await page.evaluate(() => window.nextGridInteractionFixture.stats)).toEqual(before);
    await page.evaluate(() => window.nextGridInteractionFixture.grid.setColumnWidth('c10', 1000));
    await expect(page.locator('.grid-header-cell[data-column-id="c10"]')).toHaveCSS(
        'width',
        '1000px',
    );
    expect(
        await page.evaluate(() =>
            window.nextGridInteractionFixture.grid.ensureColumnVisible('c10', 'start'),
        ),
    ).toBe(true);
    await page.evaluate(
        () =>
            new Promise<void>((resolve) =>
                requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
            ),
    );
    const scroll = await page
        .locator('.grid-body-viewport')
        .evaluate((element) => element.scrollLeft);
    for (let repeat = 0; repeat < 3; repeat++)
        expect(
            await page.evaluate(() =>
                window.nextGridInteractionFixture.grid.ensureColumnVisible('c10'),
            ),
        ).toBe(true);
    expect(
        await page.locator('.grid-body-viewport').evaluate((element) => element.scrollLeft),
    ).toBe(scroll);
});

test('all alignments use actual grouped body/footer height and preserve paging/processing state', async ({
    page,
}) => {
    await page.evaluate(() => {
        const fixture = window.nextGridInteractionFixture;
        fixture.create({ groups: true, rowHeight: 37 });
        fixture.grid.setPaginationState({ enabled: true, page: 3, pageSize: 100 });
    });
    await expect(page.locator('.grid-row[data-row-index="0"]').first()).toHaveAttribute(
        'data-source-index',
        '300',
    );
    const state = await page.evaluate(() => window.nextGridInteractionFixture.grid.getState());
    for (const alignment of ['start', 'center', 'end', 'nearest'] as const) {
        expect(
            await page.evaluate(
                (align: ScrollAlignment) =>
                    window.nextGridInteractionFixture.grid.ensureRowVisible(
                        { displayIndex: 50 },
                        align,
                    ),
                alignment,
            ),
        ).toBe(true);
        await expect(page.locator('.grid-row[data-row-index="50"]').first()).toBeVisible();
        expect(
            await page.evaluate(() => window.nextGridInteractionFixture.grid.getState()),
        ).toEqual(state);
    }
    expect(
        await page.evaluate(() =>
            window.nextGridInteractionFixture.grid.ensureRowVisible({ rowId: '1' }),
        ),
    ).toBe(false);
    expect(
        await page.evaluate(() =>
            window.nextGridInteractionFixture.grid.ensureRowVisible({ rowId: '350' }),
        ),
    ).toBe(true);
});

test('ensure cancels controlled pinned continuation through its existing owner, not native inertia', async ({
    page,
}) => {
    await page.evaluate(() => window.nextGridInteractionFixture.create({ pinned: true }));
    await page.clock.install();
    await page.clock.pauseAt(new Date(Date.now() + 1000));
    await page.clock.runFor(32);
    await page.evaluate(() => {
        const target = document.querySelector<HTMLElement>('.grid-body-pinned-left')!;
        const fire = (type: string, y?: number): void => {
            const point = { identifier: 1, clientX: 50, clientY: y ?? 200 };
            const event = new Event(type, { bubbles: true, cancelable: true });
            Object.defineProperty(event, 'touches', { value: y === undefined ? [] : [point] });
            Object.defineProperty(event, 'changedTouches', { value: [point] });
            target.dispatchEvent(event);
        };
        Reflect.set(window, 'interactionTouch', fire);
        fire('touchstart', 300);
    });
    await page.clock.runFor(20);
    await page.evaluate(() => {
        const fire = Reflect.get(window, 'interactionTouch') as (type: string, y?: number) => void;
        fire('touchmove', 260);
        fire('touchend');
    });
    const released = await page.locator('.grid-body-viewport').evaluate((node) => node.scrollTop);
    await page.clock.runFor(64);
    expect(
        await page.locator('.grid-body-viewport').evaluate((node) => node.scrollTop),
    ).toBeGreaterThan(released);
    expect(
        await page.evaluate(() =>
            window.nextGridInteractionFixture.grid.ensureRowVisible(
                { displayIndex: 100 },
                'center',
            ),
        ),
    ).toBe(true);
    await page.clock.runFor(32);
    const stopped = await page.locator('.grid-body-viewport').evaluate((node) => node.scrollTop);
    await page.clock.runFor(2000);
    expect(await page.locator('.grid-body-viewport').evaluate((node) => node.scrollTop)).toBe(
        stopped,
    );
    // Synthetic contact proves cancellation of our continuation, not real touch/page handoff.
});

test('false/invalid/unavailable/hidden targets never change scroll, and hidden host recovers on reveal', async ({
    page,
}) => {
    await page.evaluate(() =>
        window.nextGridInteractionFixture.create({
            lazy: true,
            unavailable: true,
            rows: 1_000_000,
        }),
    );
    await expect
        .poll(() => page.evaluate(() => window.nextGridInteractionFixture.stats.frames.length))
        .toBeGreaterThan(0);
    expect(
        await page.evaluate(() =>
            window.nextGridInteractionFixture.grid.ensureRowVisible({ displayIndex: 999999 }),
        ),
    ).toBe(false);
    const failures = await page.evaluate(() => {
        const api = window.nextGridInteractionFixture.grid;
        const messages: string[] = [];
        for (const invoke of [
            (): boolean => api.ensureRowVisible({ displayIndex: -1 }),
            (): boolean =>
                api.ensureRowVisible({ displayIndex: 0, rowId: '0' } as unknown as RowAddress),
            (): boolean => api.ensureColumnVisible('missing'),
            (): boolean =>
                api.ensureCellVisible({
                    row: { displayIndex: 0 },
                    colId: 'c0',
                    extra: 1,
                } as unknown as CellAddress),
            (): boolean => api.ensureRowVisible({ displayIndex: 0 }, 'bad' as ScrollAlignment),
        ]) {
            try {
                invoke();
            } catch (error) {
                messages.push(String(error));
            }
        }
        return messages;
    });
    expect(failures).toHaveLength(5);
    await page.evaluate(() => window.nextGridInteractionFixture.create({ pinned: true }));
    await expect(page.locator('.grid-row[data-row-index="0"]').first()).toBeVisible();
    await page.evaluate(() => {
        document.querySelector<HTMLElement>('#grid')!.style.width = '100px';
    });
    await expect(
        page.getByRole('button', { name: 'Unpin all columns', exact: true }),
    ).toBeVisible();
    expect(
        await page.evaluate(() => window.nextGridInteractionFixture.grid.ensureColumnVisible('c1')),
    ).toBe(false);
    await page.evaluate(() => {
        document.querySelector<HTMLElement>('#grid')!.style.display = 'none';
    });
    expect(
        await page.evaluate(() =>
            window.nextGridInteractionFixture.grid.ensureCellVisible({
                row: { displayIndex: 500 },
                colId: 'c1',
            }),
        ),
    ).toBe(false);
    await page.evaluate(() => {
        const host = document.querySelector<HTMLElement>('#grid')!;
        host.style.display = '';
        host.style.width = '640px';
    });
    await expect(page.getByRole('button', { name: 'Unpin all columns', exact: true })).toBeHidden();
    await expect
        .poll(() =>
            page.evaluate(
                () => window.nextGridInteractionFixture.stats.frames.at(-1)?.viewport.width ?? 0,
            ),
        )
        .toBeGreaterThan(400);
    const reveal = await page.evaluate(() => {
        const grid = window.nextGridInteractionFixture.grid;
        const body = document.querySelector<HTMLElement>('.grid-body-viewport')!;
        return {
            accepted: grid.ensureCellVisible({ row: { displayIndex: 500 }, colId: 'c1' }),
            metrics: Reflect.get(grid, 'committedMetrics') as unknown,
            calibration: Reflect.get(grid, 'calibration') as unknown,
            width: body.clientWidth,
            height: body.clientHeight,
        };
    });
    expect(reveal.accepted, JSON.stringify(reveal)).toBe(true);
    await expect(page.locator('.grid-row[data-row-index="500"]').first()).toBeVisible();
});
