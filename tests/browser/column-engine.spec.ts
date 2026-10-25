import { expect, test } from '@playwright/test';
import type { Grid } from '../../src/grid/Grid.ts';

test.beforeEach(async ({ page }) => {
    await page.goto('/column-engine.html');
    await expect(page.locator('.grid-cell:visible').first()).toHaveText(/\d+:\d+/);
    await page.waitForTimeout(80);
    await page.evaluate(() =>
        document.addEventListener(
            'pointerdown',
            (event) => Reflect.set(window, 'columnPointerId', event.pointerId),
            true,
        ),
    );
});

test('mutation callbacks stay dormant through normal rendering, sorting and column transactions', async ({
    page,
}) => {
    const result = await page.evaluate(async () => {
        const fixture = window.nextGridColumnFixture;
        const ProductionGrid = fixture.grid.constructor as typeof Grid;
        fixture.grid.destroy();
        let mutations = 0;
        const fail = (): never => {
            mutations++;
            throw new Error('Unexpected mutation callback');
        };
        const rows = [
            Object.freeze({ value: 3 }),
            Object.freeze({ value: 1 }),
            Object.freeze({ value: 2 }),
        ];
        const grid = new ProductionGrid<{ value: number }>({
            container: document.querySelector<HTMLElement>('#grid')!,
            rowData: rows,
            columnDefs: [
                {
                    key: 'value',
                    colId: 'value',
                    cellDataType: 'number',
                    isSortable: true,
                    isFilterable: true,
                    isEditable: true,
                    valueParser: fail,
                    valueValidator: fail,
                    valueSetter: fail,
                    valueEquals: fail,
                    editor: fail,
                },
            ],
        });
        try {
            grid.setSortModel([{ colId: 'value', direction: 'asc' }]);
            grid.setColumnWidth('value', 200);
            grid.setFocusedCell({ row: { displayIndex: 0 }, colId: 'value' });
            await new Promise<void>((resolve) =>
                requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
            );
            return {
                mutations,
                original: rows.map((row) => row.value),
                text: document.querySelector('.grid-row[data-row-index="0"] .grid-cell')
                    ?.textContent,
                controls: document.querySelectorAll(
                    '.grid-cell input, .grid-cell textarea, .grid-cell select',
                ).length,
            };
        } finally {
            grid.destroy();
        }
    });
    expect(result).toEqual({
        mutations: 0,
        original: [3, 1, 2],
        text: '1',
        controls: 0,
    });
    await expect(page.locator('.grid-container')).toHaveCount(0);
});

test('production DOM exposes inactive pin shells and a center wrapper for one native owner', async ({
    page,
}) => {
    const result = await page.evaluate(() => window.nextGridColumnFixture.inspectSurfaceShells());
    expect(result.exposed).toHaveLength(9);
    expect(result.hiddenPins).toBe(4);
    expect(result.centerParent).toBe('grid-body-content');
    await expect(page.locator('.grid-cell:visible').first()).toHaveText(/\d+:\d+/);
});

test('surface coordinator synchronizes captured offsets without size reads or its own scheduler', async ({
    page,
}) => {
    const result = await page.evaluate(() => {
        const harness = window.nextGridColumnFixture.createSurfaceHarness();
        const { coordinator, dom, columns } = harness;
        const metrics = { ...harness.metrics, nativeHeight: dom.bodyViewport.clientHeight };
        const guard = metrics.nativeGutter > 0 ? 0 : 16;
        const candidate = columns.prepareReflow({
            availableWidth: metrics.nativeWidth - guard,
            minCenterWidth: 80,
            isMeasurable: true,
            direction: 'ltr',
        });
        if (candidate) columns.commitPrepared(candidate);
        try {
            coordinator.commitLayout(columns.getLayoutSnapshot(), metrics, 4000);
            dom.bodyViewport.scrollLeft = 100;
            dom.bodyViewport.scrollTop = 200;
            const descriptors = new Map<
                string,
                { prototype: object; descriptor: PropertyDescriptor }
            >();
            let sizeReads = 0;
            const offsetReads = { scrollLeft: 0, scrollTop: 0 };
            const originalRaf = window.requestAnimationFrame;
            let requested = 0;
            window.requestAnimationFrame = (): number => {
                requested++;
                return 0;
            };
            for (const key of ['clientWidth', 'clientHeight', 'offsetWidth', 'offsetHeight']) {
                const prototype = key.startsWith('client')
                    ? Element.prototype
                    : HTMLElement.prototype;
                const descriptor = Object.getOwnPropertyDescriptor(prototype, key);
                if (!descriptor?.get) throw new Error(`Missing metric ${key}`);
                descriptors.set(key, { prototype, descriptor });
                Object.defineProperty(prototype, key, {
                    ...descriptor,
                    get(): number {
                        sizeReads++;
                        throw new Error('Offsets must not measure layout');
                    },
                });
            }
            for (const key of ['scrollLeft', 'scrollTop'] as const) {
                const descriptor = Object.getOwnPropertyDescriptor(Element.prototype, key);
                if (!descriptor?.get) throw new Error(`Missing offset ${key}`);
                descriptors.set(key, { prototype: Element.prototype, descriptor });
                Object.defineProperty(Element.prototype, key, {
                    ...descriptor,
                    get(this: Element): number {
                        offsetReads[key]++;
                        return descriptor.get!.call(this) as number;
                    },
                });
            }
            try {
                coordinator.captureOffsets();
                const offsets = coordinator.getNativeOffsets();
                return {
                    sizeReads,
                    offsetReads,
                    requested,
                    offsets,
                    frozen: Object.isFrozen(offsets),
                    header: dom.headerContent.style.transform,
                    start: dom.bodyPinnedStartContent.style.transform,
                    end: dom.bodyPinnedEndContent.style.transform,
                    clip: dom.bodyCenterContent.style.clip,
                    expectedRightClip: 1200 - 100 - (metrics.nativeWidth - guard - 200),
                };
            } finally {
                window.requestAnimationFrame = originalRaf;
                for (const [key, { prototype, descriptor }] of descriptors)
                    Object.defineProperty(prototype, key, descriptor);
            }
        } finally {
            harness.destroy();
        }
    });
    expect(result.sizeReads).toBe(0);
    expect(result.offsetReads).toEqual({ scrollLeft: 1, scrollTop: 1 });
    expect(result.requested).toBe(0);
    expect(result.offsets).toEqual({ scrollLeft: 100, scrollTop: 200 });
    expect(result.frozen).toBe(true);
    expect(result.header).toBe('translateX(-100px)');
    expect(result.start).toBe('translate(0px, -200px)');
    expect(result.end).toBe('translate(0px, -200px)');
    expect(result.clip).toBe(`rect(0px, ${1200 - result.expectedRightClip}px, 4000px, 100px)`);
});

test('surface coordinator preserves logical offsets in RTL and clamps through the same captured path', async ({
    page,
}) => {
    const result = await page.evaluate(() => {
        const harness = window.nextGridColumnFixture.createSurfaceHarness();
        const { coordinator, columns, dom } = harness;
        const metrics = { ...harness.metrics, nativeHeight: dom.bodyViewport.clientHeight };
        const guard = metrics.nativeGutter > 0 ? 0 : 16;
        try {
            const candidate = columns.prepareReflow({
                availableWidth: metrics.nativeWidth - guard,
                minCenterWidth: 80,
                isMeasurable: true,
                direction: 'rtl',
            });
            if (candidate) columns.commitPrepared(candidate);
            coordinator.commitLayout(columns.getLayoutSnapshot(), metrics, 4000, true);
            const initial = coordinator.getViewportSnapshot();
            const initialNative = coordinator.getNativeOffsets();
            coordinator.writeOffsets(80, 300);
            const logical = coordinator.getViewportSnapshot();
            dom.gridContainer.parentElement!.style.width = '620px';
            const resizedWidth = dom.bodyViewport.clientWidth;
            coordinator.commitLayout(
                columns.getLayoutSnapshot(),
                { ...metrics, nativeWidth: resizedWidth },
                4000,
            );
            const resized = coordinator.getViewportSnapshot();
            const positions = {
                start: dom.bodyPinnedStart.style.left,
                end: dom.bodyPinnedEnd.style.left,
                startSide: dom.bodyPinnedStart.dataset.physicalSide,
                endSide: dom.bodyPinnedEnd.dataset.physicalSide,
                nativeDirection: dom.bodyViewport.style.direction,
            };
            return {
                initial,
                initialNative,
                logical,
                resized,
                positions,
                expectedMax: 1200 - (metrics.nativeWidth - guard - 200),
                expectedStart: resizedWidth - guard - 80,
            };
        } finally {
            harness.destroy();
        }
    });
    expect(result.initial.scrollLeft, JSON.stringify(result)).toBe(0);
    expect(result.initialNative.scrollLeft).toBe(result.expectedMax);
    expect(result.logical.scrollLeft).toBe(80);
    expect(result.logical.scrollTop).toBe(300);
    expect(result.resized.scrollLeft).toBe(80);
    expect(result.positions).toEqual({
        start: `${result.expectedStart}px`,
        end: '0px',
        startSide: 'right',
        endSide: 'left',
        nativeDirection: 'ltr',
    });
});

test('surface coordinator rejects invalid geometry before writes and releases node references on destroy', async ({
    page,
}) => {
    const result = await page.evaluate(() => {
        const harness = window.nextGridColumnFixture.createSurfaceHarness();
        const { coordinator, columns, dom } = harness;
        try {
            const before = dom.gridContainer.outerHTML;
            let invalid = '';
            let destroyed = '';
            try {
                coordinator.commitLayout(
                    columns.getLayoutSnapshot(),
                    {
                        nativeWidth: -1,
                        nativeHeight: 220,
                        nativeGutter: 18,
                        nativeScrollInset: 0,
                        overlayGuard: 16,
                    },
                    4000,
                );
            } catch (error) {
                invalid = String(error);
            }
            const unchanged = before === dom.gridContainer.outerHTML;
            coordinator.destroy();
            coordinator.destroy();
            const released = Reflect.get(coordinator, 'dom') === null;
            try {
                coordinator.captureOffsets();
            } catch (error) {
                destroyed = String(error);
            }
            return { unchanged, invalid, destroyed, released };
        } finally {
            harness.destroy();
        }
    });
    expect(result.unchanged).toBe(true);
    expect(result.released).toBe(true);
    expect(result.invalid).toMatch(/nativeWidth/);
    expect(result.destroyed).toMatch(/destroyed/);
});

test('measured constructor rejects the final pin budget before grid DOM or value callbacks exist', async ({
    page,
}) => {
    const before = await page.locator('.grid-container').count();
    const rejected = await page.evaluate(() =>
        window.nextGridColumnFixture.attemptPinnedConstructor(180),
    );
    expect(rejected.error).toMatch(/pin budget/);
    expect(rejected.children).toBe(0);
    expect(rejected.probes).toBe(0);
    expect(rejected.callbacks).toBe(0);
    await expect(page.locator('.grid-container')).toHaveCount(before);
    const accepted = await page.evaluate(() =>
        window.nextGridColumnFixture.attemptPinnedConstructor(600),
    );
    expect(accepted.error).toBe('');
    expect(accepted.children).toBe(0);
    expect(accepted.probes).toBe(0);
    expect(accepted.callbacks).toBe(1);
});

test('constructor gutter calibration respects borders, logical RTL and hidden hosts without retained probes', async ({
    page,
}) => {
    for (const direction of ['ltr', 'rtl'] as const) {
        const metrics = await page.evaluate(
            (direction) =>
                window.nextGridColumnFixture.captureConstructionMetrics(600, false, direction),
            direction,
        );
        expect(metrics.direction).toBe(direction);
        expect(metrics.isMeasurable).toBe(true);
        expect(metrics.nativeWidth + metrics.nativeGutter).toBe(598);
        expect(metrics.nativeGutter).toBeGreaterThanOrEqual(0);
        expect(metrics.nativeScrollInset).toBeGreaterThanOrEqual(0);
        expect(metrics.nativeScrollInset).toBeLessThanOrEqual(metrics.nativeGutter);
        expect(metrics.horizontalGutter).toBeGreaterThanOrEqual(0);
        expect(metrics.overlayGuard).toBe(metrics.nativeGutter > 0 ? 0 : 16);
        expect(metrics.availableWidth).toBe(metrics.nativeWidth - metrics.overlayGuard);
    }
    for (const [width, hidden] of [
        [0, false],
        [600, true],
    ] as const) {
        const metrics = await page.evaluate(
            ({ width, hidden }) =>
                window.nextGridColumnFixture.captureConstructionMetrics(width, hidden),
            { width, hidden },
        );
        expect(metrics.isMeasurable).toBe(false);
        expect(metrics.availableWidth).toBe(0);
    }
    await expect(page.locator('[data-grid-geometry-probe]')).toHaveCount(0);
});

test('constructor calibration removes temporary resources when a native metric read throws', async ({
    page,
}) => {
    const result = await page.evaluate(() => {
        const descriptor = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetWidth');
        if (!descriptor?.get) throw new Error('Missing native offsetWidth descriptor');
        let message = '';
        let reads = 0;
        Object.defineProperty(HTMLElement.prototype, 'offsetWidth', {
            ...descriptor,
            get(this: HTMLElement): number {
                if (this.dataset.gridGeometryProbe === 'viewport') {
                    reads++;
                    throw new Error('Injected native metric failure');
                }
                return descriptor.get!.call(this) as number;
            },
        });
        try {
            window.nextGridColumnFixture.captureConstructionMetrics(600);
        } catch (error) {
            message = error instanceof Error ? error.message : String(error);
        } finally {
            Object.defineProperty(HTMLElement.prototype, 'offsetWidth', descriptor);
        }
        return {
            message,
            reads,
            probes: document.querySelectorAll('[data-grid-geometry-probe]').length,
        };
    });
    expect(result).toEqual({ message: 'Injected native metric failure', reads: 1, probes: 0 });
});

test('mixed column/filter/page restore preserves gutter across empty and overflowing views', async ({
    page,
}) => {
    const geometry = (): Promise<{ width: number; gutter: number }> =>
        page.locator('.grid-body-viewport').evaluate((node) => ({
            width: node.clientWidth,
            gutter: (node as HTMLElement).offsetWidth - node.clientWidth,
        }));
    const before = await geometry();
    await page.evaluate(() => {
        const f = window.nextGridColumnFixture;
        f.clear();
        const columns = f.grid.getColumnState();
        f.grid.applyState({
            version: 2,
            columns: {
                ...columns,
                columns: columns.columns.map((c) => (c.colId === 'c0' ? { ...c, width: 200 } : c)),
            },
            filters: { c0: { type: 'number', operator: 'greaterThan', value: 2000 } },
            pagination: { enabled: true, page: 0, pageSize: 25 },
        });
    });
    await expect(page.locator('.grid-cell:visible')).toHaveCount(0);
    expect(await geometry()).toEqual(before);
    expect(await page.evaluate(() => window.nextGridColumnFixture.trace)).toEqual([
        'columnStateChanged',
        'filterChanged',
        'paginationChanged',
        'stateChanged',
        'modelUpdated',
    ]);
    await page.evaluate(() =>
        window.nextGridColumnFixture.grid.applyState({
            version: 2,
            filters: {},
            pagination: { enabled: true, page: 0, pageSize: 1000 },
        }),
    );
    await expect(page.locator('.grid-cell:visible').first()).toBeVisible();
    expect(await geometry()).toEqual(before);
    await expect(page.locator('.grid-header-cell[data-column-id="c1"]')).toHaveCSS('left', '200px');
});

test('autosize measures current fonts and sort adornments with bounded DOM and no direct-row prefetch', async ({
    page,
}, testInfo) => {
    const result = await page.evaluate(() => {
        const f = window.nextGridColumnFixture;
        f.grid.setRowData([]);
        f.grid.setSortModel([{ colId: 'c0', direction: 'asc' }]);
        f.grid.autoSizeColumns(['c0']);
        const initial = f.grid.getColumnState().columns[0].width;
        const root = document.querySelector<HTMLElement>('.grid-container')!;
        root.style.setProperty('--next-grid-font-family', 'monospace');
        root.style.setProperty('--next-grid-font-size-header', '24px');
        f.grid.autoSizeColumns(['c0']);
        const larger = f.grid.getColumnState().columns[0].width;
        let maximumNodes = 0;
        let sourceCalls = 0;
        f.grid.setSortModel([]);
        f.grid.setRowSource({
            getRowCount: (): number => 1000,
            getRow: (): undefined => {
                sourceCalls++;
                const holder = document.querySelector('.grid-column-measurement');
                if (holder)
                    maximumNodes = Math.max(maximumNodes, holder.querySelectorAll('*').length);
                return undefined;
            },
        });
        sourceCalls = 0;
        f.clear();
        const start = performance.now();
        f.grid.autoSizeColumns(['c0', 'c999']);
        const elapsed = performance.now() - start;
        return {
            initial,
            larger,
            sourceCalls,
            maximumNodes,
            calls: f.calls,
            elapsed,
            nodes: document.querySelectorAll('.grid-column-measurement').length,
        };
    });
    expect(result.larger).toBeGreaterThan(result.initial);
    expect(result.sourceCalls).toBe(400);
    expect(result.calls).toBe(0);
    expect(result.maximumNodes).toBeLessThanOrEqual(205);
    expect(result.nodes).toBe(0);
    await testInfo.attach('autosize-header-only.json', {
        body: JSON.stringify(result),
        contentType: 'application/json',
    });
});

test('lost capture, host reflow, double resize and reorder destruction cancel owned gestures', async ({
    page,
}) => {
    const handle = page.getByRole('separator', { name: 'Resize Column 0' });
    const startDrag = async (): Promise<void> => {
        const bounds = await handle.boundingBox();
        if (!bounds) throw new Error('Missing resize handle');
        await page.mouse.move(bounds.x + 3, bounds.y + 10);
        await page.mouse.down();
        await page.mouse.move(bounds.x + 33, bounds.y + 10);
    };
    await startDrag();
    await handle.evaluate((node) =>
        node.releasePointerCapture(Number(Reflect.get(window, 'columnPointerId'))),
    );
    await page.mouse.up();
    expect(
        await page.evaluate(
            () => window.nextGridColumnFixture.grid.getColumnState().columns[0].width,
        ),
    ).toBe(120);
    await startDrag();
    await page.locator('#grid').evaluate((node) => {
        (node as HTMLElement).style.width = '550px';
    });
    await expect(page.locator('.grid-column-resize-guide')).toBeHidden();
    await page.mouse.up();
    expect(
        await page.evaluate(
            () => window.nextGridColumnFixture.grid.getColumnState().columns[0].width,
        ),
    ).toBe(120);
    await page.evaluate(() => window.nextGridColumnFixture.clear());
    await handle.dblclick();
    expect(await page.evaluate(() => window.nextGridColumnFixture.calls)).toBe(400);
    expect(await page.evaluate(() => window.nextGridColumnFixture.grid.getSortModel())).toEqual([]);
    const move = page.getByRole('button', { name: 'Move Column 0', exact: true });
    const bounds = await move.boundingBox();
    if (!bounds) throw new Error('Missing move handle');
    await page.mouse.move(bounds.x + 3, bounds.y + 10);
    await page.mouse.down();
    await page.mouse.move(bounds.x + 45, bounds.y + 10);
    await expect(page.locator('.grid-column-drag-preview')).toBeVisible();
    await page.evaluate(() => window.nextGridColumnFixture.grid.destroy());
    await page.mouse.up();
    await expect(page.locator('#grid *')).toHaveCount(0);
});

test('sampled autosize supports hidden/offscreen columns, clamps widths and rolls back callback failures', async ({
    page,
}) => {
    const sample = await page.evaluate(() => {
        const f = window.nextGridColumnFixture;
        f.grid.setColumnFlex('c0', 1);
        f.grid.setColumnVisibility('c999', false);
        f.clear();
        let maximumNodes = 0;
        const originalBounds = Element.prototype.getBoundingClientRect;
        Element.prototype.getBoundingClientRect = function (this: Element): DOMRect {
            const holder = this.closest('.grid-column-measurement');
            if (holder) maximumNodes = Math.max(maximumNodes, holder.querySelectorAll('*').length);
            return originalBounds.call(this);
        };
        try {
            f.grid.autoSizeColumns(['c0', 'c999']);
        } finally {
            Element.prototype.getBoundingClientRect = originalBounds;
        }
        return {
            calls: f.calls,
            columns: f.grid
                .getColumnState()
                .columns.filter((c) => ['c0', 'c999'].includes(c.colId)),
            measurementNodes: document.querySelectorAll('.grid-column-measurement').length,
            maximumNodes,
            trace: f.trace,
        };
    });
    expect(sample.calls).toBe(800);
    expect(sample.columns[0].flex).toBe(null);
    expect(sample.columns[0].width).toBeGreaterThanOrEqual(80);
    expect(sample.columns[0].width).toBeLessThanOrEqual(220);
    expect(sample.columns[1].isVisible).toBe(false);
    expect(sample.measurementNodes).toBe(0);
    expect(sample.maximumNodes).toBeGreaterThan(200);
    expect(sample.maximumNodes).toBeLessThanOrEqual(205);
    expect(sample.trace).toEqual(['columnStateChanged', 'stateChanged']);
    await page.waitForTimeout(80);
    const rollback = await page.evaluate(() => {
        const f = window.nextGridColumnFixture;
        const before = JSON.stringify(f.grid.getState());
        f.clear();
        f.fail(true, 'c999');
        let rejected = false;
        try {
            f.grid.autoSizeColumns(['c0', 'c999']);
        } catch {
            rejected = true;
        }
        f.fail(false);
        return {
            rejected,
            unchanged: JSON.stringify(f.grid.getState()) === before,
            nodes: document.querySelectorAll('.grid-column-measurement').length,
            trace: f.trace,
        };
    });
    expect(rollback).toEqual({ rejected: true, unchanged: true, nodes: 0, trace: ['error'] });
    const guarded = await page.evaluate(() => {
        const f = window.nextGridColumnFixture;
        f.clear();
        f.mutate(true);
        const before = JSON.stringify(f.grid.getState());
        let guarded = false;
        try {
            f.grid.autoSizeColumns(['c0']);
        } catch (error) {
            guarded = error instanceof Error && error.message.includes('value processing');
        } finally {
            f.mutate(false);
        }
        return {
            guarded,
            unchanged: before === JSON.stringify(f.grid.getState()),
            nodes: document.querySelectorAll('.grid-column-measurement').length,
        };
    });
    expect(guarded).toEqual({ guarded: true, unchanged: true, nodes: 0 });
});

test('flex reflow preserves authored state, fit freezes targets and infeasible fit is atomic', async ({
    page,
}) => {
    await page.evaluate(() => {
        const f = window.nextGridColumnFixture;
        f.grid.applyColumnStatePatch({
            version: 1,
            columns: f.grid
                .getColumnState()
                .columns.slice(2)
                .map((c) => ({ colId: c.colId, isVisible: false })),
        });
        f.grid.setColumnFlex('c1', 1);
    });
    await page.waitForTimeout(80);
    const before = await page.evaluate(() =>
        JSON.stringify(window.nextGridColumnFixture.grid.getColumnState()),
    );
    await page.locator('#grid').evaluate((e) => {
        (e as HTMLElement).style.width = '500px';
    });
    await expect
        .poll(() =>
            page
                .locator('.grid-header-cell[data-column-id="c1"]')
                .evaluate((e) => e.getBoundingClientRect().width),
        )
        .toBeGreaterThan(300);
    expect(
        await page.evaluate(() =>
            JSON.stringify(window.nextGridColumnFixture.grid.getColumnState()),
        ),
    ).toBe(before);
    await page.evaluate(() => window.nextGridColumnFixture.grid.sizeColumnsToFit());
    expect(
        await page.evaluate(
            () => window.nextGridColumnFixture.grid.getColumnState().columns[1].flex,
        ),
    ).toBe(null);
    await page.waitForTimeout(60);
    const unchanged = await page.evaluate(() => {
        const f = window.nextGridColumnFixture;
        const before = JSON.stringify(f.grid.getState());
        f.clear();
        f.grid.sizeColumnsToFit(['c0']);
        return { unchanged: before === JSON.stringify(f.grid.getState()), trace: f.trace };
    });
    expect(unchanged).toEqual({ unchanged: true, trace: [] });
    await page.locator('#grid').evaluate((e) => {
        (e as HTMLElement).style.width = '1000px';
    });
    await page.waitForTimeout(80);
    const failed = await page.evaluate(() => {
        const f = window.nextGridColumnFixture;
        const before = JSON.stringify(f.grid.getState());
        try {
            f.grid.sizeColumnsToFit(['c0']);
            return false;
        } catch {
            return before === JSON.stringify(f.grid.getState());
        }
    });
    expect(failed).toBe(true);
});

test('pointer and keyboard reorder use stable IDs, cancel cleanly and support edge autoscroll', async ({
    page,
}) => {
    const move = page.getByRole('button', { name: 'Move Column 0', exact: true });
    await page.evaluate(() => window.nextGridColumnFixture.clear());
    await move.press('ArrowRight');
    await expect(page.locator('.grid-header-cell[data-column-id="c0"]')).toHaveCSS('left', '120px');
    expect(await page.evaluate(() => window.nextGridColumnFixture.calls)).toBe(0);
    await move.press('ArrowLeft');
    await expect(page.locator('.grid-header-cell[data-column-id="c0"]')).toHaveCSS('left', '0px');
    await page.evaluate(() => window.nextGridColumnFixture.clear());
    const source = await move.boundingBox();
    const target = await page.locator('.grid-header-cell[data-column-id="c2"]').boundingBox();
    if (!source || !target) throw new Error('Reorder anchors missing');
    await page.mouse.move(source.x + 6, source.y + 6);
    await page.mouse.down();
    await page.mouse.move(target.x + target.width - 15, source.y + 6);
    await expect(page.locator('.grid-column-drag-preview')).toBeVisible();
    expect(
        await page.evaluate(
            () => window.nextGridColumnFixture.grid.getColumnState().columns[0].colId,
        ),
    ).toBe('c0');
    await expect
        .poll(async () => {
            const indicator = await page.locator('.grid-column-drop-indicator').boundingBox();
            return indicator ? Math.abs(indicator.x - (target.x + target.width)) : Infinity;
        })
        .toBeLessThanOrEqual(2);
    await page.mouse.up();
    await expect
        .poll(() =>
            page.evaluate(() =>
                window.nextGridColumnFixture.grid
                    .getColumnState()
                    .columns.slice(0, 3)
                    .map((c) => c.colId),
            ),
        )
        .toEqual(['c1', 'c2', 'c0']);
    expect(await page.evaluate(() => window.nextGridColumnFixture.grid.getSortModel())).toEqual([]);
    await expect(page.locator('.grid-column-drag-preview')).toBeHidden();
    const box = await move.boundingBox();
    if (!box) throw new Error('Moved anchor missing');
    const before = await page.evaluate(() =>
        JSON.stringify(window.nextGridColumnFixture.grid.getColumnState()),
    );
    await page.mouse.move(box.x + 6, box.y + 6);
    await page.mouse.down();
    await page.mouse.move(box.x + 60, box.y + 6);
    await page.keyboard.press('Escape');
    await page.mouse.up();
    expect(
        await page.evaluate(() =>
            JSON.stringify(window.nextGridColumnFixture.grid.getColumnState()),
        ),
    ).toBe(before);
    await page.mouse.move(box.x + 6, box.y + 6);
    await page.mouse.down();
    const viewport = await page.locator('.grid-body-viewport').boundingBox();
    if (!viewport) throw new Error('Viewport missing');
    await page.mouse.move(viewport.x + viewport.width - 3, box.y + 6);
    await expect
        .poll(() => page.locator('.grid-body-viewport').evaluate((e) => e.scrollLeft))
        .toBeGreaterThan(400);
    await expect(page.locator('.grid-column-drag-preview')).toBeVisible();
    await page.mouse.up();
    await expect(page.locator('.grid-column-drag-preview')).toBeHidden();
    expect(
        await page.evaluate(() =>
            window.nextGridColumnFixture.grid
                .getColumnState()
                .columns.findIndex((c) => c.colId === 'c0'),
        ),
    ).toBeGreaterThan(3);
    expect(
        await page.evaluate(() => {
            try {
                window.nextGridColumnFixture.grid.moveColumn('c7', 0);
                return false;
            } catch {
                return true;
            }
        }),
    ).toBe(true);
});

test('retained identity survives width/order changes without content callbacks', async ({
    page,
}) => {
    const before = await page.evaluate(() => {
        const cells = Array.from(
            document.querySelectorAll('.grid-row[data-row-index="0"] .grid-cell'),
        );
        Object.defineProperty(window, 'retainedColumnCells', { value: cells, configurable: true });
        window.nextGridColumnFixture.clear();
        window.nextGridColumnFixture.grid.setColumnWidth('c0', 160);
        return cells.length;
    });
    await page.waitForTimeout(80);
    let result = await page.evaluate(() => ({
        calls: window.nextGridColumnFixture.calls,
        trace: window.nextGridColumnFixture.trace,
        writes: window.nextGridColumnFixture.frames.map((f) => f.writes),
    }));
    expect(result.calls).toBe(0);
    expect(result.trace).toEqual(['columnStateChanged', 'stateChanged']);
    expect(result.writes.some((w) => w.cellLayout > 0)).toBe(true);
    expect(result.writes.every((w) => w.cellContent === 0)).toBe(true);
    expect(before).toBeGreaterThan(0);
    await page.evaluate(() => {
        window.nextGridColumnFixture.clear();
        window.nextGridColumnFixture.grid.applyColumnStatePatch({
            version: 1,
            applyOrder: true,
            columns: [{ colId: 'c1' }, { colId: 'c0' }],
        });
    });
    await page.waitForTimeout(80);
    result = await page.evaluate(() => ({
        calls: window.nextGridColumnFixture.calls,
        trace: window.nextGridColumnFixture.trace,
        writes: window.nextGridColumnFixture.frames.map((f) => f.writes),
    }));
    expect(result.calls).toBe(0);
    const identity = await page.evaluate(() => {
        const prior = (window as unknown as { retainedColumnCells: Element[] }).retainedColumnCells;
        const current = Array.from(
            document.querySelectorAll(
                '.grid-row[data-row-index="0"] .grid-cell:where([data-column-id])',
            ),
        );
        return current.every(
            (cell) =>
                prior.includes(cell) &&
                cell.textContent?.startsWith(`${cell.getAttribute('data-column-id')!.slice(1)}:`),
        );
    });
    expect(identity).toBe(true);
    await page.locator('.grid-header-cell[data-column-id="c1"]').click();
    expect(await page.evaluate(() => window.nextGridColumnFixture.grid.getSortModel())).toEqual([
        { colId: 'c1', direction: 'asc' },
    ]);
});

test('hidden active columns retain processing; full restore and constructor restore order', async ({
    page,
}) => {
    await page.evaluate(() => {
        const grid = window.nextGridColumnFixture.grid;
        grid.setFilterModel({ c0: { type: 'number', operator: 'greaterThan', value: 100 } });
        grid.setSortModel([{ colId: 'c0', direction: 'asc' }]);
        window.nextGridColumnFixture.clear();
        grid.applyColumnStatePatch({
            version: 1,
            columns: grid
                .getColumnState()
                .columns.map((c) => ({ colId: c.colId, isVisible: false })),
        });
    });
    await expect(page.locator('.grid-cell:visible')).toHaveCount(0);
    expect(await page.locator('.grid-row[data-row-index]').count()).toBeGreaterThan(0);
    expect(
        await page.evaluate(
            () =>
                window.nextGridColumnFixture.frames[window.nextGridColumnFixture.frames.length - 1]
                    .dom.activeRows,
        ),
    ).toBeGreaterThan(0);
    expect(await page.evaluate(() => window.nextGridColumnFixture.calls)).toBe(0);
    expect(await page.evaluate(() => window.nextGridColumnFixture.trace)).toEqual([
        'columnStateChanged',
        'stateChanged',
    ]);
    await page.evaluate(() => {
        const grid = window.nextGridColumnFixture.grid;
        grid.applyColumnStatePatch({
            version: 1,
            applyOrder: true,
            columns: [
                { colId: 'c2', isVisible: true },
                { colId: 'c1', isVisible: true },
            ],
        });
        window.nextGridColumnFixture.restoreConstructor();
    });
    await expect(page.locator('.grid-header-cell[data-column-id="c2"]')).toHaveCSS('left', '0px');
    expect(await page.evaluate(() => window.nextGridColumnFixture.grid.getState().version)).toBe(4);
    expect(
        await page.evaluate(() => window.nextGridColumnFixture.grid.getState().hierarchy),
    ).toEqual({ mode: 'flat' });
    expect(await page.evaluate(() => window.nextGridColumnFixture.grid.getSortModel())).toEqual([
        { colId: 'c0', direction: 'asc' },
    ]);
});

test('mixed failure rolls back scroll and columns; schema and pin budget reject atomically', async ({
    page,
}) => {
    const result = await page.evaluate(() => {
        const f = window.nextGridColumnFixture;
        const before = f.grid.getState();
        const viewport = document.querySelector<HTMLElement>('.grid-body-viewport')!;
        viewport.scrollTop = 250;
        f.clear();
        f.fail(true);
        let rejected = false;
        try {
            f.grid.applyState({
                version: 2,
                columns: {
                    ...before.columns,
                    columns: before.columns.columns.map((c) => ({ ...c, width: 200 })),
                },
                sort: [{ colId: 'c0', direction: 'asc' }],
            });
        } catch {
            rejected = true;
        }
        f.fail(false);
        return {
            rejected,
            unchanged: JSON.stringify(before) === JSON.stringify(f.grid.getState()),
            scroll: viewport.scrollTop,
            trace: f.trace,
        };
    });
    expect(result).toEqual({ rejected: true, unchanged: true, scroll: 250, trace: ['error'] });
    const invalid = await page.evaluate(() => {
        const f = window.nextGridColumnFixture;
        f.clear();
        const before = JSON.stringify(f.grid.getState());
        let failures = 0;
        for (const action of [
            (): void => f.grid.applyState({ version: 2, columns: { version: 1, columns: [] } }),
            (): void =>
                f.grid.applyColumnStatePatch({
                    version: 1,
                    columns: f.grid
                        .getColumnState()
                        .columns.map((column) => ({ colId: column.colId, pinned: 'start' })),
                }),
            (): void => f.grid.setColumnWidth('c0', 10),
        ]) {
            try {
                action();
            } catch {
                failures++;
            }
        }
        return {
            failures,
            unchanged: before === JSON.stringify(f.grid.getState()),
            calls: f.calls,
            trace: f.trace,
        };
    });
    expect(invalid).toEqual({ failures: 3, unchanged: true, calls: 0, trace: [] });
});

test('horizontal clamp and no-op snapshots leave no stale final cells', async ({ page }) => {
    await page.evaluate(() => {
        document.querySelector<HTMLElement>('.grid-body-viewport')!.scrollLeft = 10_000;
    });
    await page.waitForTimeout(60);
    await page.evaluate(() => {
        const grid = window.nextGridColumnFixture.grid;
        grid.applyColumnStatePatch({
            version: 1,
            columns: grid
                .getColumnState()
                .columns.slice(3)
                .map((c) => ({ colId: c.colId, isVisible: false })),
        });
    });
    await expect
        .poll(() => page.locator('.grid-body-viewport').evaluate((e) => e.scrollLeft))
        .toBe(0);
    await expect(page.locator('.grid-header-cell:visible')).toHaveCount(3);
    await page.evaluate(() => {
        const f = window.nextGridColumnFixture;
        f.clear();
        f.grid.applyColumnState(f.grid.getColumnState());
    });
    await page.waitForTimeout(50);
    expect(await page.evaluate(() => window.nextGridColumnFixture.trace)).toEqual([]);
    expect(await page.evaluate(() => window.nextGridColumnFixture.frames.length)).toBe(0);
});

test('resize guide commits once, keyboard clamps, Escape/cancel and destroy clean capture', async ({
    page,
}) => {
    const handle = page.getByRole('separator', { name: 'Resize Column 0' });
    const box = await handle.boundingBox();
    if (!box) throw new Error('Resize handle missing');
    await page.evaluate(() => window.nextGridColumnFixture.clear());
    await page.mouse.move(box.x + box.width / 2, box.y + 10);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 50, box.y + 10);
    await expect(page.locator('.grid-column-resize-guide')).toBeVisible();
    expect(
        await page.evaluate(
            () => window.nextGridColumnFixture.grid.getColumnState().columns[0].width,
        ),
    ).toBe(120);
    await page.mouse.up();
    await expect(handle).toHaveAttribute('aria-valuenow', '170');
    expect(await page.evaluate(() => window.nextGridColumnFixture.trace)).toEqual([
        'columnStateChanged',
        'stateChanged',
    ]);
    expect(await page.evaluate(() => window.nextGridColumnFixture.calls)).toBe(0);
    expect(await page.evaluate(() => window.nextGridColumnFixture.grid.getSortModel())).toEqual([]);
    await handle.press('ArrowRight');
    await expect(handle).toHaveAttribute('aria-valuenow', '180');
    await handle.press('Shift+ArrowLeft');
    await expect(handle).toHaveAttribute('aria-valuenow', '179');
    await handle.press('End');
    await expect(handle).toHaveAttribute('aria-valuenow', '220');
    await handle.press('Home');
    await expect(handle).toHaveAttribute('aria-valuenow', '80');
    const start = await handle.boundingBox();
    if (!start) throw new Error('Resize handle missing after Home');
    await page.mouse.move(start.x + 3, start.y + 10);
    await page.mouse.down();
    await page.mouse.move(start.x + 53, start.y + 10);
    await page.keyboard.press('Escape');
    await page.mouse.up();
    expect(
        await page.evaluate(
            () => window.nextGridColumnFixture.grid.getColumnState().columns[0].width,
        ),
    ).toBe(80);
    await expect(page.locator('.grid-column-resize-guide')).toBeHidden();
    await page.mouse.move(start.x + 3, start.y + 10);
    await page.mouse.down();
    await handle.dispatchEvent('pointercancel', {
        pointerId: await page.evaluate(() => Number(Reflect.get(window, 'columnPointerId'))),
    });
    await page.mouse.up();
    await expect(page.locator('.grid-column-resize-guide')).toBeHidden();
    await page.mouse.move(start.x + 3, start.y + 10);
    await page.mouse.down();
    await page.evaluate(() => window.nextGridColumnFixture.grid.destroy());
    await page.mouse.up();
    await expect(page.locator('#grid *')).toHaveCount(0);
});
