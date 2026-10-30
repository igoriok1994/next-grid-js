import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import type { Grid } from '../../src/grid/Grid.ts';
import type { GridRenderDiagnostics } from '../../src/types.ts';

interface ProfileRow {
    id: number;
    value: number;
}

interface ScrollProfile {
    grid: Grid<ProfileRow>;
    host: HTMLElement;
    viewport: HTMLElement;
    initialOffsets: { left: number; top: number };
    state: {
        callbacks: number;
        frames: Readonly<GridRenderDiagnostics>[];
        stages: Record<string, number[]>;
        allocations: number;
        semanticWrites: number;
        errors: string[];
        restores: Array<() => void>;
    };
}

declare global {
    interface Window {
        nextGridStabilizationScrollProfile?: ScrollProfile;
    }
}

async function releaseProfile(page: Page): Promise<void> {
    if (page.isClosed()) return;
    await page.evaluate(() => {
        const profile = window.nextGridStabilizationScrollProfile;
        if (!profile) return;
        try {
            for (const restore of profile.state.restores.splice(0).reverse()) restore();
        } finally {
            try {
                profile.grid.destroy();
            } finally {
                delete window.nextGridStabilizationScrollProfile;
            }
        }
    });
}

for (const direction of ['ltr', 'rtl'] as const) {
    for (const axis of ['horizontal', 'vertical'] as const) {
        test(`stabilization scroll profile: 100k x 1000, ${direction}, ${axis}`, async ({
            page,
            browser,
        }, info) => {
            await page.setViewportSize({ width: 1280, height: 720 });
            await page.goto('/column-engine.html');
            await expect(page.locator('.grid-cell:visible').first()).toBeVisible();
            try {
                await page.evaluate(async (direction) => {
                    const Constructor = window.nextGridColumnFixture.grid
                        .constructor as typeof Grid;
                    window.nextGridColumnFixture.grid.destroy();
                    const host = document.querySelector<HTMLElement>('#grid')!;
                    Object.assign(host.style, { width: '900px', height: '480px' });
                    const state: ScrollProfile['state'] = {
                        callbacks: 0,
                        frames: [],
                        stages: {},
                        allocations: 0,
                        semanticWrites: 0,
                        errors: [],
                        restores: [],
                    };
                    const grid = new Constructor<ProfileRow>({
                        container: host,
                        direction,
                        rowData: Array.from({ length: 100_000 }, (_, id) => ({ id, value: id })),
                        columnDefs: Array.from({ length: 1000 }, (_, index) => ({
                            key: 'value',
                            colId: `c${index}`,
                            name: `Column ${index}`,
                            width: 100,
                            pinned: index === 0 ? 'start' : index === 999 ? 'end' : null,
                            valueGetter: ({ data }): number => {
                                state.callbacks++;
                                return data.value;
                            },
                        })),
                        diagnostics: { onFrame: (frame): number => state.frames.push(frame) },
                        onError: (event): number => state.errors.push(event.message),
                    });
                    const viewport = host.querySelector<HTMLElement>('.grid-body-viewport');
                    if (!viewport) {
                        grid.destroy();
                        throw new Error('Missing profile viewport');
                    }
                    const profile: ScrollProfile = {
                        grid,
                        host,
                        viewport,
                        initialOffsets: { left: 0, top: 0 },
                        state,
                    };
                    window.nextGridStabilizationScrollProfile = profile;
                    viewport.scrollLeft = (viewport.scrollWidth - viewport.clientWidth) / 2;
                    viewport.scrollTop = 3000;
                    await new Promise<void>((resolve) =>
                        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
                    );
                    profile.initialOffsets = { left: viewport.scrollLeft, top: viewport.scrollTop };
                    state.callbacks = 0;
                    state.frames.length = 0;
                    const root = host.querySelector<HTMLElement>('.grid-interaction-root')!;
                    const setAttribute = root.setAttribute;
                    root.setAttribute = new Proxy(setAttribute, {
                        apply(target, receiver, args: unknown[]): unknown {
                            if (
                                typeof args[0] === 'string' &&
                                ['role', 'aria-rowcount', 'aria-colcount'].includes(args[0])
                            )
                                state.semanticWrites++;
                            return Reflect.apply(target, receiver, args);
                        },
                    });
                    state.restores.push(() => {
                        root.setAttribute = setAttribute;
                    });
                    const wrap = (owner: object, method: string, label: string): void => {
                        const original: unknown = Reflect.get(owner, method);
                        if (typeof original !== 'function')
                            throw new Error(`Missing profile owner: ${label}`);
                        const timings: number[] = [];
                        state.stages[label] = timings;
                        Reflect.set(owner, method, function (this: unknown, ...args: unknown[]) {
                            const started = performance.now();
                            try {
                                return Reflect.apply(original, this, args);
                            } finally {
                                timings.push(performance.now() - started);
                            }
                        });
                        state.restores.push(() => {
                            Reflect.set(owner, method, original);
                        });
                    };
                    for (const [field, method, label] of [
                        ['surfaceCoordinator', 'captureOffsets', 'offset-capture-inclusive'],
                        ['surfaceCoordinator', 'synchronizeOffsets', 'surface-sync'],
                        ['columnModel', 'getVisibleRange', 'column-range'],
                        ['columnModel', 'getMaxVisibleColumnCount', 'column-capacity'],
                        ['rowRenderer', 'render', 'row-render-inclusive'],
                        ['headerRenderer', 'render', 'header-render'],
                        ['presentation', 'prepare', 'prepare-presentation'],
                    ]) {
                        const owner: unknown = Reflect.get(grid, field);
                        if (owner === null || typeof owner !== 'object')
                            throw new Error(`Missing profile owner: ${field}`);
                        wrap(owner, method, label);
                    }
                    const create = document.createElement;
                    document.createElement = new Proxy(create, {
                        apply(target, receiver, args: unknown[]): unknown {
                            state.allocations++;
                            return Reflect.apply(target, receiver, args);
                        },
                    });
                    state.restores.push(() => {
                        document.createElement = create;
                    });
                }, direction);
                const box = await page.locator('.grid-body-viewport').boundingBox();
                if (!box) throw new Error('Missing viewport bounds');
                await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
                for (let step = 0; step < 24; step++) {
                    await page.mouse.wheel(
                        axis === 'horizontal' ? (direction === 'rtl' ? -300 : 300) : 0,
                        axis === 'vertical' ? 300 : 0,
                    );
                    await page.waitForTimeout(35);
                }
                await page.waitForTimeout(100);
                const report = await page.evaluate(() => {
                    const { host, viewport, state, initialOffsets } =
                        window.nextGridStabilizationScrollProfile!;
                    const p95 = (values: readonly number[]): number =>
                        [...values].sort((a, b) => a - b)[
                            Math.max(0, Math.ceil(values.length * 0.95) - 1)
                        ] ?? 0;
                    return {
                        rowCount: 100_000,
                        columnCount: 1000,
                        host: [900, 480],
                        viewport: [innerWidth, innerHeight],
                        mode: 'client',
                        selection: false,
                        pins: 'start/end',
                        frameCount: state.frames.length,
                        frameP95Ms: p95(state.frames.map((frame) => frame.renderDurationMs)),
                        frameMaxMs: Math.max(
                            0,
                            ...state.frames.map((frame) => frame.renderDurationMs),
                        ),
                        callbacks: state.callbacks,
                        createdElements: state.allocations,
                        semanticWrites: state.semanticWrites,
                        dom: {
                            rows: host.querySelectorAll('.grid-row').length,
                            cells: host.querySelectorAll('.grid-cell').length,
                        },
                        stages: Object.fromEntries(
                            Object.entries(state.stages).map(([key, values]) => [
                                key,
                                {
                                    calls: values.length,
                                    p95Ms: p95(values),
                                    totalMs: values.reduce((sum, value) => sum + value, 0),
                                },
                            ]),
                        ),
                        initialOffsets,
                        finalOffsets: { left: viewport.scrollLeft, top: viewport.scrollTop },
                        errors: state.errors,
                        scope: 'Instrumented inclusive JS stages under actual Playwright wheel input; not presented FPS/input latency/compositor drift. Wrapper overhead is included.',
                    };
                });
                await info.attach('wide-scroll-profile', {
                    body: JSON.stringify({
                        direction,
                        axis,
                        browser: browser.version(),
                        ...report,
                    }),
                    contentType: 'application/json',
                });
                expect(report.errors).toEqual([]);
                expect(report.viewport).toEqual([1280, 720]);
                expect(report.frameCount).toBeGreaterThan(0);
                expect(report.callbacks).toBeGreaterThan(0);
                expect(report.createdElements).toBe(0);
                expect(report.stages['prepare-presentation'].calls).toBe(0);
                expect(report.dom.rows).toBeLessThan(150);
                expect(report.dom.cells).toBeLessThan(1200);
                const key = axis === 'horizontal' ? 'left' : 'top';
                expect(report.finalOffsets[key]).not.toBe(report.initialOffsets[key]);
            } finally {
                await releaseProfile(page);
            }
            await expect(page.locator('.grid-container')).toHaveCount(0);
        });
    }
}
