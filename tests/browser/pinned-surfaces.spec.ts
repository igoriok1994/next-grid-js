import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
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
    readonly nativeWidth: number;
    readonly nativeScrollLeft: number;
    readonly logicalScrollLeft: number;
    readonly protectedRightLane: number;
    readonly centerOrigin: number;
    readonly nativeCanvasWidth: number;
    readonly gutter: number;
    readonly pinBudgetExceeded: boolean;
    readonly pendingFrame: boolean;
    readonly kineticActive: boolean;
    readonly scheduledFrames: number;
    readonly renderedFrames: number;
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

test('queued notification of captured native offsets does not schedule a duplicate frame', async ({
    page,
}) => {
    await expect
        .poll(() => page.evaluate(() => window.nextGridSurfacesPrototype.snapshot().pendingFrame))
        .toBe(false);
    const before = await page.evaluate(() => {
        const before = window.nextGridSurfacesPrototype.snapshot().scheduledFrames;
        document.querySelector('.grid-body-viewport')!.dispatchEvent(new Event('scroll'));
        return before;
    });
    await page.waitForTimeout(60);
    expect(
        await page.evaluate(() => window.nextGridSurfacesPrototype.snapshot().scheduledFrames),
    ).toBe(before);
});

test('RTL starts at logical zero despite a reserved native gutter scroll inset', async ({
    page,
}) => {
    await page.evaluate(() => window.nextGridSurfacesPrototype.setDirection('rtl'));
    await page.waitForTimeout(60);
    const snapshot = await page.evaluate(() => window.nextGridSurfacesPrototype.snapshot());
    expect(Math.abs(snapshot.logicalScrollLeft)).toBeLessThanOrEqual(1);
    const native = await page.locator('.grid-body-viewport').evaluate((viewport) => {
        const before = viewport.scrollLeft;
        viewport.scrollLeft = 1e9;
        return { before, maximum: viewport.scrollLeft };
    });
    expect(Math.abs(native.before - native.maximum)).toBeLessThanOrEqual(1);
    expect(snapshot.maxHeaderDelta).toBeLessThanOrEqual(1);
});

test('pinned surfaces keep a center-facing divider without changing clips in LTR and RTL', async ({
    page,
}) => {
    for (const direction of ['ltr', 'rtl'] as const) {
        await page.evaluate(
            (direction) => window.nextGridSurfacesPrototype.setDirection(direction),
            direction,
        );
        await page.waitForTimeout(60);
        const dividers = await page.evaluate(() => {
            const center = document.querySelector('.grid-header-viewport')!.getBoundingClientRect();
            return [
                ...document.querySelectorAll<HTMLElement>(
                    '.grid-body-pinned-left, .grid-body-pinned-right, .grid-header-pinned-left, .grid-header-pinned-right',
                ),
            ].map((shell) => {
                const rect = shell.getBoundingClientRect();
                const divider = getComputedStyle(shell, '::after');
                return {
                    side: rect.left >= center.right - 1 ? 'right' : 'left',
                    width: divider.width,
                    content: divider.content,
                    left: divider.left,
                    right: divider.right,
                    pointerEvents: divider.pointerEvents,
                    color: divider.backgroundColor,
                    clientWidth: shell.clientWidth,
                    rectWidth: rect.width,
                };
            });
        });
        for (const divider of dividers) {
            expect(divider.content).toBe('""');
            expect(divider.width).toBe('1px');
            expect(divider.pointerEvents).toBe('none');
            expect(divider.color).toBe('rgb(170, 170, 170)');
            expect(divider.side === 'right' ? divider.left : divider.right).toBe('0px');
            expect(Math.abs(divider.clientWidth - divider.rectWidth)).toBeLessThanOrEqual(1);
        }
        await page.evaluate(() => window.nextGridSurfacesPrototype.scrollToEnd());
        await page.waitForTimeout(60);
        const snapshot = await page.evaluate(() => window.nextGridSurfacesPrototype.snapshot());
        expect(snapshot.maxHeaderDelta).toBeLessThanOrEqual(1);
        expect(snapshot.maxRowDelta).toBeLessThanOrEqual(1);
    }
});

test('outer-right scrollbar lane is independent of pinning and logical direction', async ({
    page,
}) => {
    for (const direction of ['ltr', 'rtl'] as const) {
        for (const pins of ['both', 'start', 'end', 'none']) {
            await page.evaluate(
                ({ direction, pins }) => {
                    const api = window.nextGridSurfacesPrototype;
                    api.setDirection(direction);
                    api.applyColumns({
                        version: 1,
                        columns: [
                            {
                                colId: 'c0',
                                pinned: pins === 'both' || pins === 'start' ? 'start' : null,
                            },
                            {
                                colId: 'c99',
                                pinned: pins === 'both' || pins === 'end' ? 'end' : null,
                            },
                        ],
                    });
                },
                { direction, pins },
            );
            await page.waitForTimeout(50);
            const geometry = await page.evaluate(() => {
                const body = document.querySelector<HTMLElement>('.grid-body')!;
                const viewport = document.querySelector<HTMLElement>('.grid-body-viewport')!;
                const bodyRect = body.getBoundingClientRect();
                const viewportRect = viewport.getBoundingClientRect();
                const pins = ['.grid-body-pinned-left', '.grid-body-pinned-right'].map(
                    (selector) => {
                        const rect = document
                            .querySelector<HTMLElement>(selector)!
                            .getBoundingClientRect();
                        return { left: rect.left, right: rect.right, width: rect.width };
                    },
                );
                return {
                    bodyRight: bodyRect.right,
                    viewportRight: viewportRect.right,
                    direction: getComputedStyle(viewport).direction,
                    nativeRight: viewportRect.left + viewport.clientWidth,
                    pins,
                };
            });
            expect(geometry.viewportRight, `${direction}/${pins}`).toBeCloseTo(
                geometry.bodyRight,
                0,
            );
            expect(geometry.direction).toBe('ltr');
            for (const pin of geometry.pins.filter((pin) => pin.width > 0)) {
                expect(pin.right).toBeLessThanOrEqual(geometry.nativeRight + 1);
            }
        }
    }
});

test('outer-right geometry keeps first and final center columns reachable', async ({
    page,
}, testInfo) => {
    for (const direction of ['ltr', 'rtl'] as const) {
        await page.evaluate((direction) => {
            const api = window.nextGridSurfacesPrototype;
            api.resize(900);
            api.setDirection(direction);
            api.applyColumns({
                version: 1,
                columns: [
                    { colId: 'c0', width: 80.25 },
                    { colId: 'c99', width: 160.5 },
                ],
            });
        }, direction);
        await page.waitForTimeout(60);
        expect(
            await page
                .locator('.grid-body-center-content')
                .evaluate((node) => getComputedStyle(node).direction),
        ).toBe(direction);
        for (const endpoint of ['start', 'end']) {
            if (endpoint === 'end')
                await page.evaluate(() => window.nextGridSurfacesPrototype.scrollToEnd());
            await page.waitForTimeout(60);
            const result = await page.evaluate(
                ({ endpoint, direction }) => {
                    const viewport = document.querySelector<HTMLElement>('.grid-body-viewport')!;
                    const clip = document
                        .querySelector<HTMLElement>('.grid-header-viewport')!
                        .getBoundingClientRect();
                    const id = endpoint === 'start' ? 'c1' : 'c98';
                    const cell = document.querySelector<HTMLElement>(
                        `.grid-body-center-content .grid-cell[data-column-id="${id}"]`,
                    )!;
                    const rect = cell.getBoundingClientRect();
                    const leftEdge = (endpoint === 'start') === (direction === 'ltr');
                    return {
                        endpoint,
                        direction,
                        x: viewport.scrollLeft,
                        gutter: viewport.offsetWidth - viewport.clientWidth,
                        edge: leftEdge ? rect.left : rect.right,
                        expected: leftEdge ? clip.left : clip.right,
                        nativeRange: viewport.scrollWidth - viewport.clientWidth,
                        snapshot: window.nextGridSurfacesPrototype.snapshot(),
                    };
                },
                { endpoint, direction },
            );
            await testInfo.attach(`endpoint-${direction}-${endpoint}.json`, {
                body: JSON.stringify(result),
                contentType: 'application/json',
            });
            expect(Math.abs(result.edge - result.expected)).toBeLessThanOrEqual(1);
            expect(
                Math.abs(
                    result.nativeRange -
                        (result.snapshot.nativeCanvasWidth - result.snapshot.nativeWidth),
                ),
            ).toBeLessThanOrEqual(1);
            expect(result.snapshot.maxHeaderDelta).toBeLessThanOrEqual(1);
            expect(result.snapshot.maxRowDelta).toBeLessThanOrEqual(1);
        }
    }
});

test('outer-right zero-center recovery retains logical ownership', async ({ page }) => {
    await page.evaluate(() => window.nextGridSurfacesPrototype.resize(100));
    await expect
        .poll(() => page.evaluate(() => window.nextGridSurfacesPrototype.snapshot().centerWidth))
        .toBe(0);
    const zero = await page.evaluate(() => {
        const viewport = document.querySelector<HTMLElement>('.grid-body-viewport')!;
        const rows = Array.from(
            document.querySelectorAll<HTMLElement>('.grid-body-center-content [role="row"]'),
        ).filter((row) => row.style.display !== 'none');
        return {
            range: viewport.scrollWidth - viewport.clientWidth,
            activeCenter: document.querySelectorAll(
                '.grid-body-center-content .grid-cell[data-column-id]',
            ).length,
            rows: rows.length,
            owners: rows.every((row) =>
                (row.getAttribute('aria-owns') ?? '')
                    .split(' ')
                    .filter(Boolean)
                    .every((id) => document.getElementById(id)),
            ),
        };
    });
    expect(zero.range).toBe(0);
    expect(zero.activeCenter).toBe(0);
    expect(zero.rows).toBeGreaterThan(0);
    expect(zero.owners).toBe(true);
    await page.getByRole('button', { name: 'Unpin all columns' }).click();
    await expect
        .poll(() => page.evaluate(() => window.nextGridSurfacesPrototype.snapshot().centerWidth))
        .toBeGreaterThan(0);
    await page.evaluate(() => {
        const api = window.nextGridSurfacesPrototype;
        api.resize(900);
        api.applyColumns({
            version: 1,
            columns: Array.from({ length: 100 }, (_, index) => ({
                colId: `c${index}`,
                isVisible: index === 0 || index === 99,
                pinned: index === 0 ? 'start' : index === 99 ? 'end' : null,
            })),
        });
    });
    await page.waitForTimeout(60);
    expect(
        await page
            .locator('.grid-body-viewport')
            .evaluate((node) => node.scrollWidth - node.clientWidth),
    ).toBe(0);
    await page.evaluate(() =>
        window.nextGridSurfacesPrototype.applyColumns({
            version: 1,
            columns: [
                { colId: 'c0', isVisible: false },
                { colId: 'c99', isVisible: false },
            ],
        }),
    );
    await expect
        .poll(() => page.evaluate(() => window.nextGridSurfacesPrototype.snapshot().activeCells))
        .toBe(0);
    expect(
        await page
            .locator('.grid-body-viewport')
            .evaluate((node) => node.scrollWidth - node.clientWidth),
    ).toBe(0);
});

test('outer-right lane stays uncovered and classic native scrollbar accepts mouse input', async ({
    page,
}, testInfo) => {
    const rect = await page.locator('.grid-body-viewport').evaluate((node) => {
        const viewport = node as HTMLElement;
        const rect = viewport.getBoundingClientRect();
        const gutter = viewport.offsetWidth - viewport.clientWidth;
        return {
            x: rect.right - Math.max(1, gutter / 2),
            y: rect.top + node.clientHeight * 0.7,
            gutter,
            hit: document.elementFromPoint(
                rect.right - Math.max(1, gutter / 2),
                rect.top + node.clientHeight * 0.7,
            )?.className,
        };
    });
    expect(rect.hit).not.toMatch(/pinned/);
    if (rect.gutter === 0) {
        const snapshot = await page.evaluate(() => window.nextGridSurfacesPrototype.snapshot());
        expect(snapshot.protectedRightLane).toBe(16);
        testInfo.annotations.push({
            type: 'limitation',
            description:
                'Native thumb input Not run: zero-gutter engine; geometry is not physical overlay-control evidence.',
        });
        await testInfo.attach('native-lane-input.json', {
            body: JSON.stringify({
                rect,
                status: 'Not run',
                reason: 'zero measured gutter',
                snapshot,
            }),
            contentType: 'application/json',
        });
        return;
    }
    expect(rect.hit, JSON.stringify(rect)).toBe('grid-body-viewport');
    await page.mouse.click(rect.x, rect.y);
    await expect
        .poll(() => page.evaluate(() => window.nextGridSurfacesPrototype.snapshot().scrollTop))
        .toBeGreaterThan(0);
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    const snapshot = await page.evaluate(() => window.nextGridSurfacesPrototype.snapshot());
    expect(snapshot.maxRowDelta).toBeLessThanOrEqual(1);
    await testInfo.attach('native-lane-input.json', {
        body: JSON.stringify({ rect, snapshot }),
        contentType: 'application/json',
    });
});

test('outer-right zero-gutter probe reserves its lane without implying native control evidence', async ({
    page,
}) => {
    await page.locator('.grid-body-viewport').evaluate((node) => {
        node.style.scrollbarWidth = 'none';
    });
    await page.evaluate(() => window.nextGridSurfacesPrototype.resize(900));
    await page.waitForTimeout(60);
    const result = await page.evaluate(() => {
        const viewport = document.querySelector<HTMLElement>('.grid-body-viewport')!;
        const rect = viewport.getBoundingClientRect();
        const pin = document
            .querySelector<HTMLElement>('.grid-body-pinned-right')!
            .getBoundingClientRect();
        const snapshot = window.nextGridSurfacesPrototype.snapshot();
        return {
            gutter: viewport.offsetWidth - viewport.clientWidth,
            rightGap: rect.right - pin.right,
            protectedHit: document.elementFromPoint(rect.right - 8, rect.top + 40)?.className,
            snapshot,
        };
    });
    expect(result.gutter).toBe(0);
    expect(result.rightGap).toBeCloseTo(16, 0);
    expect(result.protectedHit).not.toMatch(/pinned/);
    expect(result.snapshot.protectedRightLane).toBe(16);
    await page.evaluate(() => window.nextGridSurfacesPrototype.scrollToEnd());
    await expect
        .poll(() => page.evaluate(() => window.nextGridSurfacesPrototype.snapshot().lastCenterId))
        .toBe('c98');
});

test('outer-right RTL short center content and physical kinetic offsets are consistent', async ({
    page,
}) => {
    await page.evaluate(() => {
        const api = window.nextGridSurfacesPrototype;
        api.setDirection('rtl');
        api.applyColumns({
            version: 1,
            columns: Array.from({ length: 100 }, (_, index) => ({
                colId: `c${index}`,
                isVisible: index === 0 || index === 41 || index === 99,
            })),
        });
    });
    await page.waitForTimeout(60);
    const short = await page.evaluate(() => {
        const cell = document
            .querySelector<HTMLElement>('.grid-body-center-content [data-column-id="c41"]')!
            .getBoundingClientRect();
        const clip = document
            .querySelector<HTMLElement>('.grid-header-viewport')!
            .getBoundingClientRect();
        return {
            delta: Math.abs(cell.right - clip.right),
            snapshot: window.nextGridSurfacesPrototype.snapshot(),
        };
    });
    expect(short.delta).toBeLessThanOrEqual(1);
    expect(short.snapshot.nativeScrollLeft).toBe(0);
    await page.evaluate(() => {
        const api = window.nextGridSurfacesPrototype;
        api.applyColumns({
            version: 1,
            columns: Array.from({ length: 100 }, (_, index) => ({
                colId: `c${index}`,
                isVisible: true,
            })),
        });
        api.setDirection('rtl');
    });
    await prepareKineticClock(page);
    await flingPinned(page, -40, 40);
    const released = await page.evaluate(() => window.nextGridSurfacesPrototype.snapshot());
    await page.clock.runFor(64);
    const moving = await page.evaluate(() => window.nextGridSurfacesPrototype.snapshot());
    expect(moving.nativeScrollLeft).toBeLessThan(released.nativeScrollLeft);
    expect(moving.logicalScrollLeft).toBeLessThan(released.logicalScrollLeft);
    expect(moving.kineticActive).toBe(true);
    expect(moving.maxHeaderDelta).toBeLessThanOrEqual(1);
    expect(moving.maxRowDelta).toBeLessThanOrEqual(1);
    expect(moving.scheduledFrames - moving.renderedFrames).toBe(1);
});

test('outer-right reflow preserves logical position and page-wheel uses center width', async ({
    page,
}) => {
    for (const direction of ['ltr', 'rtl'] as const) {
        await page.evaluate((direction) => {
            const api = window.nextGridSurfacesPrototype;
            api.resize(900);
            api.setRows(1000);
            api.setDirection(direction);
            const target = document.querySelector<HTMLElement>('.grid-body-pinned-left')!;
            target.dispatchEvent(
                new WheelEvent('wheel', {
                    deltaX: direction === 'rtl' ? -1 : 1,
                    deltaMode: 2,
                    bubbles: true,
                    cancelable: true,
                }),
            );
        }, direction);
        await page.waitForTimeout(60);
        const before = await page.evaluate(() => window.nextGridSurfacesPrototype.snapshot());
        expect(
            Math.abs(Math.abs(before.logicalScrollLeft) - before.centerWidth),
        ).toBeLessThanOrEqual(1);
        await page.evaluate(() =>
            window.nextGridSurfacesPrototype.applyColumns(
                {
                    version: 1,
                    columns: [
                        { colId: 'c0', width: 140 },
                        { colId: 'c99', isVisible: false },
                    ],
                },
                1,
            ),
        );
        await page.waitForTimeout(60);
        const after = await page.evaluate(() => window.nextGridSurfacesPrototype.snapshot());
        expect(Math.abs(after.logicalScrollLeft - before.logicalScrollLeft)).toBeLessThanOrEqual(1);
        expect(after.maxHeaderDelta).toBeLessThanOrEqual(1);
        await page.evaluate(() => window.nextGridSurfacesPrototype.resize(500));
        await page.waitForTimeout(60);
        expect(
            Math.abs(
                (await page.evaluate(() => window.nextGridSurfacesPrototype.snapshot()))
                    .logicalScrollLeft - before.logicalScrollLeft,
            ),
        ).toBeLessThanOrEqual(1);
        await page.evaluate(() =>
            window.nextGridSurfacesPrototype.applyColumns(
                {
                    version: 1,
                    columns: [
                        { colId: 'c0', width: 80, isVisible: true },
                        { colId: 'c99', isVisible: true },
                    ],
                },
                1000,
            ),
        );
    }
});

async function prepareKineticClock(page: Page): Promise<void> {
    await page.clock.install();
    await page.clock.pauseAt(new Date(Date.now() + 1000));
    await page.clock.runFor(32);
}

async function flingPinned(page: Page, dx = 0, dy = 40): Promise<void> {
    await page.evaluate(() => {
        const target = document.querySelector<HTMLElement>('.grid-body-pinned-left')!;
        const fire = (type: string, points: readonly { x: number; y: number }[]): void => {
            const event = new Event(type, { bubbles: true, cancelable: true });
            const touches = points.map((point, index) => ({
                identifier: index + 1,
                clientX: point.x,
                clientY: point.y,
            }));
            Object.defineProperty(event, 'touches', { value: touches });
            target.dispatchEvent(event);
        };
        Reflect.set(window, 'kineticTouch', fire);
        fire('touchstart', [{ x: 100, y: 300 }]);
    });
    await page.clock.runFor(20);
    await page.evaluate(
        ({ dx, dy }) => {
            const fire = Reflect.get(window, 'kineticTouch') as (
                type: string,
                points: readonly { x: number; y: number }[],
            ) => void;
            fire('touchmove', [{ x: 100 - dx, y: 300 - dy }]);
            fire('touchend', []);
        },
        { dx, dy },
    );
}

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

test('controlled kinetic continuation uses the existing frame and stops on destroy', async ({
    page,
}) => {
    await page.addInitScript(() => {
        const listeners = new Map<string, Set<EventListenerOrEventListenerObject>>();
        const add = document.addEventListener.bind(document);
        const remove = document.removeEventListener.bind(document);
        Reflect.set(window, 'kineticDocumentListeners', listeners);
        Object.defineProperty(document, 'addEventListener', {
            value(
                type: string,
                listener: EventListenerOrEventListenerObject,
                options?: boolean | AddEventListenerOptions,
            ): void {
                if (['touchstart', 'touchcancel', 'wheel'].includes(type)) {
                    const key = `${type}:${typeof options === 'boolean' ? options : (options?.capture ?? false)}`;
                    if (!listeners.has(key)) listeners.set(key, new Set());
                    listeners.get(key)!.add(listener);
                }
                add(type, listener, options);
            },
        });
        Object.defineProperty(document, 'removeEventListener', {
            value(
                type: string,
                listener: EventListenerOrEventListenerObject,
                options?: boolean | EventListenerOptions,
            ): void {
                const key = `${type}:${typeof options === 'boolean' ? options : (options?.capture ?? false)}`;
                listeners.get(key)?.delete(listener);
                remove(type, listener, options);
            },
        });
    });
    await page.reload();
    await expect(page.locator('[data-testid="surfaces-ready"]')).toHaveText('ready');
    await prepareKineticClock(page);
    await flingPinned(page);
    const released = await page.evaluate(() => window.nextGridSurfacesPrototype.snapshot());
    await page.clock.runFor(64);
    const moving = await page.evaluate(() => window.nextGridSurfacesPrototype.snapshot());
    expect(moving.scrollTop).toBeGreaterThan(released.scrollTop);
    expect(moving.kineticActive).toBe(true);
    expect(moving.scheduledFrames - moving.renderedFrames).toBe(1);
    expect(moving.maxRowDelta).toBeLessThanOrEqual(1);
    expect(moving.maxHeaderDelta).toBeLessThanOrEqual(1);
    expect(moving.allocatedCells).toBe(released.allocatedCells);
    const listenerCount = (): Promise<number> =>
        page.evaluate(() => {
            const listeners = Reflect.get(window, 'kineticDocumentListeners') as Map<
                string,
                Set<unknown>
            >;
            return [...listeners.values()].reduce((sum, set) => sum + set.size, 0);
        });
    const listenersBefore = await listenerCount();
    expect(listenersBefore).toBeGreaterThanOrEqual(3);
    await page.evaluate(() => window.nextGridSurfacesPrototype.destroy());
    expect(await listenerCount()).toBe(listenersBefore - 3);
    const destroyed = await page.evaluate(() => window.nextGridSurfacesPrototype.snapshot());
    await page.evaluate(() => {
        const fire = Reflect.get(window, 'kineticTouch') as (
            type: string,
            points: readonly { x: number; y: number }[],
        ) => void;
        fire('touchstart', [{ x: 100, y: 300 }]);
    });
    await page.clock.runFor(20);
    await page.evaluate(() => {
        const fire = Reflect.get(window, 'kineticTouch') as (
            type: string,
            points: readonly { x: number; y: number }[],
        ) => void;
        fire('touchmove', [{ x: 100, y: 100 }]);
        fire('touchend', []);
    });
    await page.clock.runFor(2000);
    expect(await page.locator('#surfaces *').count()).toBe(0);
    expect(
        (await page.evaluate(() => window.nextGridSurfacesPrototype.snapshot())).pendingFrame,
    ).toBe(false);
    expect(
        (await page.evaluate(() => window.nextGridSurfacesPrototype.snapshot())).kineticActive,
    ).toBe(false);
    expect((await page.evaluate(() => window.nextGridSurfacesPrototype.snapshot())).scrollTop).toBe(
        destroyed.scrollTop,
    );
});

test('controlled kinetic axes clamp independently without moving the page', async ({ page }) => {
    await prepareKineticClock(page);
    await page.evaluate(() => {
        document.body.style.minHeight = '3000px';
        const viewport = document.querySelector<HTMLElement>('.grid-body-viewport')!;
        viewport.scrollTop = viewport.scrollHeight - viewport.clientHeight - 20;
    });
    await page.clock.runFor(32);
    await flingPinned(page, 40, 40);
    const released = await page.locator('.grid-body-viewport').evaluate((element) => ({
        x: element.scrollLeft,
        y: element.scrollTop,
    }));
    await page.clock.runFor(96);
    const moving = await page.locator('.grid-body-viewport').evaluate((element) => ({
        x: element.scrollLeft,
        y: element.scrollTop,
    }));
    expect(moving.y).toBe(released.y);
    expect(moving.x).toBeGreaterThan(released.x);
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    await page.clock.runFor(2000);
    const final = await page.evaluate(() => window.nextGridSurfacesPrototype.snapshot());
    expect(final.kineticActive).toBe(false);
    expect(final.pendingFrame).toBe(false);
    expect(final.maxRowDelta).toBeLessThanOrEqual(1);
});

test('controlled kinetic motion cancels on every input and layout ownership transition', async ({
    page,
}) => {
    await prepareKineticClock(page);
    for (const reason of [
        'new-touch',
        'outside-touch',
        'multi-touch',
        'touchcancel',
        'wheel',
        'outside-wheel',
        'external-scroll',
        'resize',
        'rows',
        'columns',
        'direction',
        'row-height',
        'programmatic',
        'recovery',
    ]) {
        await page.evaluate(() => {
            document.querySelector<HTMLElement>('.grid-body-viewport')!.scrollTop = 200;
        });
        await page.clock.runFor(32);
        await flingPinned(page);
        expect(
            (await page.evaluate(() => window.nextGridSurfacesPrototype.snapshot())).kineticActive,
            `release before ${reason}`,
        ).toBe(true);
        await page.evaluate((reason) => {
            const api = window.nextGridSurfacesPrototype;
            const root = document.querySelector<HTMLElement>('.grid-container')!;
            if (reason === 'new-touch')
                root.dispatchEvent(new Event('touchstart', { bubbles: true }));
            else if (reason === 'outside-touch')
                document.body.dispatchEvent(new Event('touchstart', { bubbles: true }));
            else if (reason === 'multi-touch') {
                const fire = Reflect.get(window, 'kineticTouch') as (
                    type: string,
                    points: readonly { x: number; y: number }[],
                ) => void;
                fire('touchstart', [
                    { x: 100, y: 300 },
                    { x: 120, y: 300 },
                ]);
            } else if (reason === 'touchcancel')
                root.dispatchEvent(new Event('touchcancel', { bubbles: true }));
            else if (reason === 'wheel')
                root.dispatchEvent(new WheelEvent('wheel', { bubbles: true, ctrlKey: true }));
            else if (reason === 'outside-wheel')
                document.body.dispatchEvent(new WheelEvent('wheel', { bubbles: true }));
            else if (reason === 'external-scroll') {
                const viewport = document.querySelector<HTMLElement>('.grid-body-viewport')!;
                viewport.scrollTop += 10;
                viewport.dispatchEvent(new Event('scroll'));
            } else if (reason === 'resize') api.resize(800);
            else if (reason === 'rows') api.setRows(1000);
            else if (reason === 'columns')
                api.applyColumns({ version: 1, columns: [{ colId: 'c1', width: 150 }] });
            else if (reason === 'direction') api.setDirection('rtl');
            else if (reason === 'row-height') api.setRowHeight(48);
            else if (reason === 'programmatic') api.scrollToEnd();
            else api.unpinAll();
        }, reason);
        expect(
            (await page.evaluate(() => window.nextGridSurfacesPrototype.snapshot())).kineticActive,
            reason,
        ).toBe(false);
        await page.clock.runFor(64);
        const stopped = await page.evaluate(() => window.nextGridSurfacesPrototype.snapshot());
        await page.clock.runFor(2000);
        const later = await page.evaluate(() => window.nextGridSurfacesPrototype.snapshot());
        expect(later.scrollTop, reason).toBe(stopped.scrollTop);
        expect(later.pendingFrame, reason).toBe(false);
        expect(later.scheduledFrames, reason).toBe(stopped.scheduledFrames);
    }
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
        ).filter((r) => r.style.display !== 'none');
        return (
            rows.length > 0 &&
            rows.every((r) => {
                const ids = (r.getAttribute('aria-owns') ?? '').split(' ');
                return (
                    ids.length > 2 &&
                    new Set(ids).size === ids.length &&
                    ids.every(
                        (id) => document.getElementById(id)?.getAttribute('role') === 'gridcell',
                    ) &&
                    document.getElementById(ids[0])?.dataset.columnId === 'c0' &&
                    document.getElementById(ids[ids.length - 1])?.dataset.columnId === 'c99'
                );
            })
        );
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
