import { expect, test } from '@playwright/test';
import type { ColumnStatePatch } from '../../src/types';

interface SurfaceSnapshot {
    readonly rowCount: number;
    readonly rowCapacity: number;
    readonly allocatedCells: number;
    readonly activeCells: number;
    readonly maxRowDelta: number;
    readonly maxHeaderDelta: number;
    readonly scrollTop: number;
    readonly lastRow: number;
    readonly lastCenterId: string;
    readonly centerWidth: number;
    readonly gutter: number;
    readonly pinBudgetExceeded: boolean;
    readonly pendingFrame: boolean;
}

declare global {
    interface Window {
        nextGridSurfacesPrototype: {
            snapshot(): SurfaceSnapshot;
            setRows(count: number): void;
            resize(width: number): void;
            setDirection(direction: 'ltr' | 'rtl'): void;
            setRowHeight(height: number): void;
            applyColumns(patch: Readonly<ColumnStatePatch>, count?: number): void;
            scrollToEnd(): void;
            unpinAll(): void;
            destroy(): void;
        };
    }
}

test.beforeEach(async ({ page }) => {
    await page.goto('/pinned-surfaces.html');
    await expect(page.locator('[data-testid="surfaces-ready"]')).toHaveText('ready');
});

test('column batches and empty rows keep a stable gutter and recover zero-center clips', async ({
    page,
}) => {
    const initial = await page.evaluate(() => window.nextGridSurfacesPrototype.snapshot());
    await page.evaluate(() =>
        window.nextGridSurfacesPrototype.applyColumns(
            {
                version: 1,
                columns: [
                    { colId: 'c1', pinned: 'start', width: 140 },
                    { colId: 'c2', isVisible: false },
                    { colId: 'c99', width: 160 },
                ],
            },
            0,
        ),
    );
    await expect
        .poll(() => page.evaluate(() => window.nextGridSurfacesPrototype.snapshot().activeCells))
        .toBe(0);
    expect(await page.evaluate(() => window.nextGridSurfacesPrototype.snapshot().gutter)).toBe(
        initial.gutter,
    );
    await page.evaluate(() => window.nextGridSurfacesPrototype.setRows(1000));
    await expect
        .poll(() => page.evaluate(() => window.nextGridSurfacesPrototype.snapshot().activeCells))
        .toBeGreaterThan(0);
    await page.evaluate(() => window.nextGridSurfacesPrototype.resize(100));
    await expect
        .poll(() =>
            page.evaluate(() => window.nextGridSurfacesPrototype.snapshot().pinBudgetExceeded),
        )
        .toBe(true);
    const clips = await page.evaluate(() => {
        const root = document.querySelector<HTMLElement>('#surfaces')!.getBoundingClientRect();
        return ['.grid-body-pinned-left', '.grid-body-pinned-right'].every((selector) => {
            const rect = document.querySelector<HTMLElement>(selector)!.getBoundingClientRect();
            return rect.width >= 0 && rect.left >= root.left - 1 && rect.right <= root.right + 1;
        });
    });
    expect(clips).toBe(true);
    await page.getByRole('button', { name: 'Unpin all columns' }).click();
    await expect
        .poll(() => page.evaluate(() => window.nextGridSurfacesPrototype.snapshot().centerWidth))
        .toBeGreaterThan(0);
});

test('synthetic touch forwarding preserves multi-touch and releases on cancellation', async ({
    page,
}) => {
    const results = await page.evaluate(() => {
        const target = document.querySelector<HTMLElement>('.grid-body-pinned-left')!;
        const fire = (type: string, points: readonly number[]): boolean => {
            // Desktop Firefox lacks Touch constructors; this tests handler logic, not native input.
            const touches = points.map((y, index) => ({
                identifier: index + 1,
                target,
                clientX: 30,
                clientY: y,
            }));
            const event = new Event(type, { bubbles: true, cancelable: true });
            Object.defineProperty(event, 'touches', { value: touches });
            return target.dispatchEvent(event);
        };
        fire('touchstart', [300]);
        const consumed = !fire('touchmove', [200]);
        const after = window.nextGridSurfacesPrototype.snapshot().scrollTop;
        fire('touchcancel', []);
        const canceled = fire('touchmove', [100]);
        fire('touchstart', [300, 320]);
        const multi = fire('touchmove', [200, 220]);
        return {
            consumed,
            after,
            canceled,
            multi,
            final: window.nextGridSurfacesPrototype.snapshot().scrollTop,
        };
    });
    expect(results).toEqual({
        consumed: true,
        after: 100,
        canceled: true,
        multi: true,
        final: 100,
    });
});

test('pinned RTL, nondefault row height and hidden first reveal stay aligned', async ({ page }) => {
    await page.evaluate(() => {
        window.nextGridSurfacesPrototype.setDirection('rtl');
        window.nextGridSurfacesPrototype.setRowHeight(48);
        window.nextGridSurfacesPrototype.scrollToEnd();
    });
    await expect
        .poll(
            async () =>
                (await page.evaluate(() => window.nextGridSurfacesPrototype.snapshot())).lastRow,
        )
        .toBe(999);
    const rtl = await page.evaluate(() => window.nextGridSurfacesPrototype.snapshot());
    expect(rtl.lastCenterId).toBe('c98');
    expect(rtl.maxRowDelta).toBeLessThanOrEqual(1);
    expect(rtl.maxHeaderDelta).toBeLessThanOrEqual(1);
    expect(
        await page
            .locator('.grid-body-pinned-left .grid-cell:visible')
            .first()
            .getAttribute('data-column-id'),
    ).toBe('c0');
    expect(
        await page
            .locator('.grid-body-pinned-right .grid-cell:visible')
            .first()
            .getAttribute('data-column-id'),
    ).toBe('c99');
    await page.evaluate(() => window.nextGridSurfacesPrototype.resize(0));
    await page.waitForTimeout(60);
    await page.evaluate(() => window.nextGridSurfacesPrototype.resize(100));
    await expect
        .poll(
            async () =>
                (await page.evaluate(() => window.nextGridSurfacesPrototype.snapshot()))
                    .pinBudgetExceeded,
        )
        .toBe(true);
    await page.getByRole('button', { name: 'Unpin all columns' }).click();
    await expect
        .poll(
            async () =>
                (await page.evaluate(() => window.nextGridSurfacesPrototype.snapshot()))
                    .pinBudgetExceeded,
        )
        .toBe(false);
});

test('wheel units, zoom preservation and boundary bubbling are explicit', async ({ page }) => {
    const result = await page.evaluate(() => {
        const target = document.querySelector<HTMLElement>('.grid-body-pinned-left')!;
        const viewport = document.querySelector<HTMLElement>('.grid-body-viewport')!;
        const fire = (options: WheelEventInit): boolean => {
            const event = new WheelEvent('wheel', { ...options, bubbles: true, cancelable: true });
            target.dispatchEvent(event);
            return event.defaultPrevented;
        };
        const line = fire({ deltaY: 2, deltaMode: 1 });
        const lineTop = viewport.scrollTop;
        const zoom = fire({ deltaY: 100, ctrlKey: true });
        const zoomTop = viewport.scrollTop;
        viewport.scrollTop = 0;
        const boundary = fire({ deltaY: -100 });
        const pageHeight = viewport.clientHeight;
        const page = fire({ deltaY: 1, deltaMode: 2 });
        return {
            line,
            lineTop,
            zoom,
            zoomTop,
            boundary,
            page,
            pageHeight,
            pageTop: viewport.scrollTop,
        };
    });
    expect(result.line).toBe(true);
    expect(result.lineTop).toBe(64);
    expect(result.zoom).toBe(false);
    expect(result.zoomTop).toBe(result.lineTop);
    expect(result.boundary).toBe(false);
    expect(result.page).toBe(true);
    expect(result.pageTop).toBe(result.pageHeight);
});

for (const surface of [
    '.grid-body-pinned-left',
    '.grid-body-pinned-right',
    '.grid-header-pinned-left',
    '.grid-header-pinned-right',
]) {
    test(`native boundary wheel scrolls the page over ${surface}`, async ({ page }, testInfo) => {
        await page.evaluate(() => {
            document.body.style.minHeight = '3000px';
            window.nextGridSurfacesPrototype.scrollToEnd();
        });
        await expect
            .poll(() => page.evaluate(() => window.nextGridSurfacesPrototype.snapshot().lastRow))
            .toBe(999);
        const read = (): Promise<{ pageY: number; top: number; left: number }> =>
            page.evaluate(() => {
                const viewport = document.querySelector<HTMLElement>('.grid-body-viewport')!;
                return {
                    pageY: window.scrollY,
                    top: viewport.scrollTop,
                    left: viewport.scrollLeft,
                };
            });
        await page.locator(surface).hover();
        const end = await read();
        await page.locator(surface).evaluate((target) => {
            target.addEventListener(
                'wheel',
                (event) => {
                    const viewport = document.querySelector<HTMLElement>('.grid-body-viewport')!;
                    Reflect.set(window, 'boundaryWheel', {
                        prevented: event.defaultPrevented,
                        top: viewport.scrollTop,
                        left: viewport.scrollLeft,
                        maxTop: viewport.scrollHeight - viewport.clientHeight,
                        maxLeft: viewport.scrollWidth - viewport.clientWidth,
                        pageHeight: document.documentElement.scrollHeight,
                        pageClientHeight: document.documentElement.clientHeight,
                    });
                },
                { once: true },
            );
        });
        await page.mouse.wheel(100, 100);
        await page.waitForTimeout(100);
        await testInfo.attach('boundary-wheel-diagnostic.json', {
            body: JSON.stringify({
                end,
                wheel: await page.evaluate(() => Reflect.get(window, 'boundaryWheel')),
                after: await read(),
            }),
            contentType: 'application/json',
        });
        await expect.poll(async () => (await read()).pageY).toBeGreaterThan(end.pageY);
        const afterEnd = await read();
        expect(afterEnd.top).toBe(end.top);
        expect(afterEnd.left).toBe(end.left);

        await page.evaluate(() => {
            const viewport = document.querySelector<HTMLElement>('.grid-body-viewport')!;
            viewport.scrollTop = 0;
            viewport.scrollLeft = 0;
            window.scrollTo(0, 10);
        });
        await expect.poll(async () => (await read()).pageY).toBe(10);
        await page.locator(surface).hover();
        const start = await read();
        expect(start.pageY).toBe(10);
        await page.mouse.wheel(0, -100);
        await expect.poll(async () => (await read()).pageY).toBeLessThan(start.pageY);
        const afterStart = await read();
        expect(afterStart.top).toBe(0);
        expect(afterStart.left).toBe(0);
        await testInfo.attach('native-parent-scroll.json', {
            body: JSON.stringify({ end, afterEnd, start, afterStart }),
            contentType: 'application/json',
        });
    });

    test(`native diagonal wheel is atomic per event over ${surface}`, async ({
        page,
    }, testInfo) => {
        await page.evaluate(() => {
            document.body.style.minHeight = '3000px';
            document.body.style.minWidth = '2400px';
        });
        const samples: unknown[] = [];
        for (const blockedAxis of ['x', 'y'] as const) {
            const before = await page.evaluate((axis) => {
                const viewport = document.querySelector<HTMLElement>('.grid-body-viewport')!;
                const maxX = viewport.scrollWidth - viewport.clientWidth;
                const maxY = viewport.scrollHeight - viewport.clientHeight;
                viewport.scrollLeft = axis === 'x' ? maxX : 200;
                viewport.scrollTop = axis === 'y' ? maxY : 200;
                return { top: viewport.scrollTop, left: viewport.scrollLeft };
            }, blockedAxis);
            await page.locator(surface).hover();
            await page.mouse.wheel(100, 100);
            await expect
                .poll(() =>
                    page.evaluate((axis) => {
                        const viewport =
                            document.querySelector<HTMLElement>('.grid-body-viewport')!;
                        return axis === 'x' ? viewport.scrollTop : viewport.scrollLeft;
                    }, blockedAxis),
                )
                .toBeGreaterThan(blockedAxis === 'x' ? before.top : before.left);
            // Allow any default page scroll to arrive before asserting whole-event consumption.
            await page.waitForTimeout(100);
            const after = await page.evaluate(() => {
                const viewport = document.querySelector<HTMLElement>('.grid-body-viewport')!;
                return {
                    top: viewport.scrollTop,
                    left: viewport.scrollLeft,
                    pageX: window.scrollX,
                    pageY: window.scrollY,
                };
            });
            expect(blockedAxis === 'x' ? after.left : after.top).toBe(
                blockedAxis === 'x' ? before.left : before.top,
            );
            expect(after.pageX).toBe(0);
            expect(after.pageY).toBe(0);
            samples.push({ blockedAxis, before, after });
        }
        await testInfo.attach('native-diagonal-boundaries.json', {
            body: JSON.stringify(samples),
            contentType: 'application/json',
        });
    });
}

test('native motion samples and logical ARIA ownership are recorded', async ({
    page,
}, testInfo) => {
    await page.evaluate(() => {
        const samples: SurfaceSnapshot[] = [];
        Object.defineProperty(window, 'surfaceMotion', { value: samples, configurable: true });
        const sample = (): void => {
            if (
                samples.length >= 600 ||
                (samples.length >= 40 && Reflect.get(window, 'surfaceMotionComplete') === true)
            )
                return;
            samples.push(window.nextGridSurfacesPrototype.snapshot());
            requestAnimationFrame(sample);
        };
        requestAnimationFrame(sample);
    });
    await page.locator('.grid-body-viewport').hover();
    for (let n = 0; n < 8; n++) {
        await page.mouse.wheel(60, 90);
        await page.waitForTimeout(20);
    }
    await page.evaluate(() => Reflect.set(window, 'surfaceMotionComplete', true));
    await page.waitForTimeout(800);
    const samples = await page.evaluate(
        () => (window as unknown as { surfaceMotion: SurfaceSnapshot[] }).surfaceMotion,
    );
    await testInfo.attach('motion.json', {
        body: JSON.stringify(samples),
        contentType: 'application/json',
    });
    expect(samples.length).toBeGreaterThanOrEqual(40);
    expect(samples.length).toBeLessThanOrEqual(600);
    expect(samples.some((s) => s.scrollTop > 0)).toBe(true);
    expect(Math.max(...samples.map((s) => s.maxRowDelta))).toBeLessThanOrEqual(1);
    expect(Math.max(...samples.map((s) => s.maxHeaderDelta))).toBeLessThanOrEqual(1);
    const ownership = await page.evaluate(() => {
        const rows = Array.from(
            document.querySelectorAll<HTMLElement>('.grid-body-viewport [role="row"]'),
        );
        return rows
            .filter((r) => r.style.display !== 'none')
            .every((r) => {
                const ids = (r.getAttribute('aria-owns') ?? '').split(' ');
                return (
                    ids.length > 2 &&
                    new Set(ids).size === ids.length &&
                    ids.every(
                        (id) => document.getElementById(id)?.getAttribute('role') === 'gridcell',
                    ) &&
                    ids[0].endsWith('-c0') &&
                    ids[ids.length - 1]?.endsWith('-c99')
                );
            });
    });
    expect(ownership).toBe(true);
});

test('separate surfaces share one native owner, aligned geometry and bounded recycling', async ({
    page,
}, testInfo) => {
    const initial = await page.evaluate(() => window.nextGridSurfacesPrototype.snapshot());
    expect(initial.maxRowDelta).toBeLessThanOrEqual(1);
    expect(initial.maxHeaderDelta).toBeLessThanOrEqual(1);
    const owners = await page.locator('#surfaces *').evaluateAll((elements) =>
        elements
            .filter((element) => {
                const css = getComputedStyle(element);
                return (
                    ['auto', 'scroll'].includes(css.overflowX) ||
                    ['auto', 'scroll'].includes(css.overflowY)
                );
            })
            .map((element) => element.className),
    );
    expect(owners).toEqual(['grid-body-viewport']);
    await page.evaluate(() => {
        const allNodes = new Set(document.querySelectorAll('#surfaces *'));
        Object.defineProperty(window, 'surfaceBaselineNodes', {
            value: allNodes,
            configurable: true,
        });
    });
    const samples: SurfaceSnapshot[] = [];
    for (const [x, y] of [
        [400, 630],
        [100, -190],
        [500, 800],
        [-700, -1200],
    ]) {
        await page.locator('.grid-body-viewport').hover();
        await page.mouse.wheel(x, y);
        await page.waitForTimeout(80);
        samples.push(await page.evaluate(() => window.nextGridSurfacesPrototype.snapshot()));
    }
    expect(Math.max(...samples.map((s) => s.maxRowDelta))).toBeLessThanOrEqual(1);
    expect(Math.max(...samples.map((s) => s.maxHeaderDelta))).toBeLessThanOrEqual(1);
    expect(
        await page.evaluate(() => {
            const nodes = (window as unknown as { surfaceBaselineNodes: Set<Element> })
                .surfaceBaselineNodes;
            return Array.from(document.querySelectorAll('#surfaces *')).every((node) =>
                nodes.has(node),
            );
        }),
    ).toBe(true);
    await page.evaluate(() => window.nextGridSurfacesPrototype.scrollToEnd());
    await expect
        .poll(
            async () =>
                (await page.evaluate(() => window.nextGridSurfacesPrototype.snapshot())).lastRow,
        )
        .toBe(999);
    const final = await page.evaluate(() => window.nextGridSurfacesPrototype.snapshot());
    expect(final.lastCenterId).toBe('c98');
    expect(final.allocatedCells).toBe(initial.allocatedCells);
    expect(final.maxRowDelta).toBeLessThanOrEqual(1);
    await testInfo.attach('selected-surfaces-samples.json', {
        body: JSON.stringify({ initial, samples, final }),
        contentType: 'application/json',
    });
});

test('native wheel over pins forwards to center, and scaled final rows remain reachable', async ({
    page,
}) => {
    await page.locator('.grid-body-pinned-left').hover();
    await page.mouse.wheel(0, 600);
    await expect
        .poll(
            async () =>
                (await page.evaluate(() => window.nextGridSurfacesPrototype.snapshot())).scrollTop,
        )
        .toBeGreaterThan(0);
    await page.evaluate(() => {
        window.nextGridSurfacesPrototype.setRows(1_000_000);
        window.nextGridSurfacesPrototype.scrollToEnd();
    });
    await expect
        .poll(
            async () =>
                (await page.evaluate(() => window.nextGridSurfacesPrototype.snapshot())).lastRow,
        )
        .toBe(999_999);
    const snapshot = await page.evaluate(() => window.nextGridSurfacesPrototype.snapshot());
    expect(snapshot.maxRowDelta).toBeLessThanOrEqual(1);
    expect(snapshot.maxHeaderDelta).toBeLessThanOrEqual(1);
    expect(snapshot.rowCapacity).toBeLessThan(100);
});

test('stable gutter, external narrow recovery, RTL and destruction retain shared ownership', async ({
    page,
}) => {
    const initial = await page.evaluate(() => window.nextGridSurfacesPrototype.snapshot());
    await page.evaluate(() => window.nextGridSurfacesPrototype.setRows(1));
    await expect
        .poll(
            async () =>
                (await page.evaluate(() => window.nextGridSurfacesPrototype.snapshot())).rowCount,
        )
        .toBe(1);
    const short = await page.evaluate(() => window.nextGridSurfacesPrototype.snapshot());
    expect(short.gutter).toBe(initial.gutter);
    expect(short.centerWidth).toBe(initial.centerWidth);
    await page.evaluate(() => window.nextGridSurfacesPrototype.resize(100));
    await expect
        .poll(
            async () =>
                (await page.evaluate(() => window.nextGridSurfacesPrototype.snapshot()))
                    .pinBudgetExceeded,
        )
        .toBe(true);
    await page.getByRole('button', { name: 'Unpin all columns' }).click();
    await expect
        .poll(
            async () =>
                (await page.evaluate(() => window.nextGridSurfacesPrototype.snapshot()))
                    .pinBudgetExceeded,
        )
        .toBe(false);
    await page.evaluate(() => {
        window.nextGridSurfacesPrototype.resize(900);
        window.nextGridSurfacesPrototype.setRows(1000);
        window.nextGridSurfacesPrototype.setDirection('rtl');
        window.nextGridSurfacesPrototype.scrollToEnd();
    });
    await expect
        .poll(
            async () =>
                (await page.evaluate(() => window.nextGridSurfacesPrototype.snapshot())).lastRow,
        )
        .toBe(999);
    expect(
        (await page.evaluate(() => window.nextGridSurfacesPrototype.snapshot())).maxHeaderDelta,
    ).toBeLessThanOrEqual(1);
    await page.evaluate(() => window.nextGridSurfacesPrototype.destroy());
    await expect(page.locator('#surfaces *')).toHaveCount(0);
    expect(
        (await page.evaluate(() => window.nextGridSurfacesPrototype.snapshot())).pendingFrame,
    ).toBe(false);
});
