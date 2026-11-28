import { expect, test } from '@playwright/test';
import type { SourceFixtureGrid as Grid } from './harness/SourceFixtureGrid';
import type { RowRenderer } from '../../src/rendering/RowRenderer.ts';
import type { ViewportModel } from '../../src/rendering/ViewportModel.ts';
import type { GridCommandPipeline } from '../../src/grid/GridCommandPipeline.ts';

interface Row {
    index: number;
}
interface Probe {
    grid: Grid<Row>;
    viewport: HTMLElement;
    renderer: RowRenderer<Row>;
    model: ViewportModel;
    pipeline: GridCommandPipeline<Row>;
    errors: string[];
    points: { move: number; up: number };
    capturePointer: (event: PointerEvent) => void;
}
declare global {
    interface Window {
        rowRasterProbe?: Probe;
    }
}

for (const pixelRatio of [1, 1.25, 2]) {
    test.describe(`row rasterization DPR ${pixelRatio}`, () => {
        test.use({ deviceScaleFactor: pixelRatio });
        for (const direction of ['ltr', 'rtl'] as const) {
            test(`scaled compensation stays pixel-aligned and shared across ${direction} surfaces`, async ({
                page,
            }) => {
                await page.goto('/column-engine.html');
                await expect(page.locator('.grid-cell:visible').first()).toBeVisible();
                await page.evaluate((direction) => {
                    const Constructor = window.nextGridColumnFixture.grid
                        .constructor as typeof Grid;
                    window.nextGridColumnFixture.grid.destroy();
                    const host = document.querySelector<HTMLElement>('#grid')!;
                    Object.assign(host.style, { width: '900px', height: '500px' });
                    const errors: string[] = [];
                    const points = { move: NaN, up: NaN };
                    const capturePointer = (event: PointerEvent): void => {
                        if (event.type === 'pointermove') points.move = event.clientY;
                        else points.up = event.clientY;
                    };
                    document.addEventListener('pointermove', capturePointer, true);
                    document.addEventListener('pointerup', capturePointer, true);
                    const grid = new Constructor<Row>({
                        container: host,
                        direction,
                        rowHeight: 26,
                        columnDefs: Array.from({ length: 1000 }, (_, index) => ({
                            key: 'index',
                            colId: `c${index}`,
                            width: 100,
                            pinned: index === 0 ? 'start' : index === 999 ? 'end' : null,
                        })),
                        rowSource: {
                            getRowCount: (): number => 1_000_000,
                            getRow: (index): Row => ({ index }),
                            getRowId: (row): string => String(row.index),
                        },
                        cellSelection: { mode: 'range' },
                        onError: (event): number => errors.push(event.message),
                    });
                    window.rowRasterProbe = {
                        grid,
                        errors,
                        points,
                        capturePointer,
                        viewport: host.querySelector<HTMLElement>('.grid-body-viewport')!,
                        renderer: Reflect.get(grid, 'rowRenderer') as RowRenderer<Row>,
                        model: Reflect.get(grid, 'viewportModel') as ViewportModel,
                        pipeline: Reflect.get(grid, 'commandPipeline') as GridCommandPipeline<Row>,
                    };
                }, direction);
                try {
                    const viewport = page.locator('.grid-body-viewport');
                    const bounds = await viewport.boundingBox();
                    if (!bounds) throw new Error('Missing rasterization viewport');
                    await page.mouse.move(bounds.x + 350, bounds.y + 200);
                    await page.mouse.wheel(0, 100);
                    await expect
                        .poll(() => viewport.evaluate((element) => element.scrollTop))
                        .toBeGreaterThan(0);
                    await page.evaluate(async () => {
                        for (let i = 0; i < 3; i++)
                            await new Promise<void>((resolve) =>
                                requestAnimationFrame(() => resolve()),
                            );
                    });
                    const snapshot = async (): Promise<{
                        ratio: number;
                        scroll: import('../../src').VerticalScrollState;
                        expectedOffset: number;
                        rows: {
                            index: number;
                            offset: number;
                            top: number;
                            bottom: number;
                            start: number | undefined;
                            end: number | undefined;
                            current: boolean;
                        }[];
                        viewport: { top: number; bottom: number };
                        errors: string[];
                        dom: { rows: number; cells: number };
                    }> =>
                        page.evaluate(() => {
                            const p = window.rowRasterProbe!;
                            const rowCount = p.pipeline.getDisplayedRowCount();
                            const scroll = p.model.getVerticalScrollState(rowCount);
                            const ratio = window.devicePixelRatio;
                            const expectedOffset =
                                Math.round(
                                    (scroll.physicalScrollTop - scroll.logicalScrollTop) * ratio,
                                ) / ratio;
                            const viewport = p.viewport.getBoundingClientRect();
                            return {
                                ratio,
                                scroll,
                                expectedOffset,
                                rows: [...p.renderer.getActiveRows()]
                                    .map(([index, slot]) => ({
                                        index,
                                        offset: slot.top - index * 26,
                                        top: slot.element.getBoundingClientRect().top,
                                        bottom: slot.element.getBoundingClientRect().bottom,
                                        start: slot.fragments?.start.getBoundingClientRect().top,
                                        end: slot.fragments?.end.getBoundingClientRect().top,
                                        current: p.renderer.isBindingCurrent(
                                            p.pipeline.getRowModel(),
                                            index,
                                            'c0',
                                            scroll,
                                            p.model.getRowGeometry(rowCount),
                                        ),
                                    }))
                                    .sort((a, b) => a.index - b.index),
                                viewport: {
                                    top: viewport.top,
                                    bottom: viewport.top + p.viewport.clientHeight,
                                },
                                errors: [...p.errors],
                                dom: {
                                    rows: document.querySelectorAll('.grid-row').length,
                                    cells: document.querySelectorAll('.grid-cell').length,
                                },
                            };
                        });
                    const scrolled = await snapshot();
                    expect(scrolled.ratio).toBe(pixelRatio);
                    expect(scrolled.scroll.logicalScrollTop).toBeGreaterThan(
                        scrolled.scroll.physicalScrollTop,
                    );
                    expect(scrolled.rows.length).toBeGreaterThan(0);
                    for (const row of scrolled.rows) {
                        expect(Math.abs(row.offset - scrolled.expectedOffset)).toBeLessThan(1e-7);
                        expect(row.current).toBe(true);
                        expect(Math.abs(row.top - row.start!)).toBeLessThanOrEqual(1);
                        expect(Math.abs(row.top - row.end!)).toBeLessThanOrEqual(1);
                    }
                    expect(scrolled.dom.rows).toBeLessThan(160);
                    expect(scrolled.dom.cells).toBeLessThan(1200);
                    expect(scrolled.errors).toEqual([]);
                    const target = scrolled.rows.find(
                        (row) =>
                            row.top > scrolled.viewport.top + 60 &&
                            row.bottom < scrolled.viewport.bottom - 60,
                    )!;
                    for (const side of [-1, 1]) {
                        await page.evaluate(() => window.rowRasterProbe!.grid.clearSelection());
                        const anchor = await page
                            .locator(
                                `.grid-row[data-row-index="${target.index - 1}"] .grid-cell[data-column-id="c1"]`,
                            )
                            .boundingBox();
                        const boundary = await page
                            .locator(
                                `.grid-row[data-row-index="${target.index}"] .grid-cell[data-column-id="c1"]`,
                            )
                            .boundingBox();
                        if (!anchor || !boundary)
                            throw new Error('Missing rasterized selection cells');
                        const x = boundary.x + boundary.width / 2;
                        let targetY = boundary.y + side * 0.15;
                        await page.mouse.move(x, targetY);
                        // Some engines quantize pointer coordinates to whole CSS pixels.
                        const delivered = await page.evaluate(
                            () => window.rowRasterProbe!.points.move,
                        );
                        if ((delivered - boundary.y) * side <= 0)
                            targetY = boundary.y + side * 1.15;
                        await page.mouse.move(x, anchor.y + anchor.height / 2);
                        await page.mouse.down();
                        try {
                            await page.mouse.move(x, targetY, { steps: 3 });
                            await page.evaluate(async () => {
                                for (let i = 0; i < 3; i++)
                                    await new Promise<void>((resolve) =>
                                        requestAnimationFrame(() => resolve()),
                                    );
                            });
                        } finally {
                            await page.mouse.up();
                        }
                        const actual = await page.evaluate(() => window.rowRasterProbe!.points);
                        expect((actual.up - boundary.y) * side).toBeGreaterThan(0);
                        await test.info().attach('pointer-boundary', {
                            contentType: 'application/json',
                            body: JSON.stringify({
                                side,
                                boundary: boundary.y,
                                requested: targetY,
                                actual,
                            }),
                        });
                        await expect
                            .poll(() =>
                                page.evaluate(() => {
                                    const focus =
                                        window.rowRasterProbe!.grid.getSelectionState().ranges[0]
                                            ?.focus;
                                    return !focus || focus.kind === 'node'
                                        ? -1
                                        : focus.kind === 'id'
                                          ? Number(focus.rowId)
                                          : focus.sourceIndex;
                                }),
                            )
                            .toBe(target.index + (side < 0 ? -1 : 0));
                    }
                    await page.evaluate(() => window.rowRasterProbe!.grid.clearSelection());
                    await page.evaluate(() =>
                        window.rowRasterProbe!.grid.ensureColumnVisible('c500', 'start'),
                    );
                    await page.evaluate(async () => {
                        for (let i = 0; i < 3; i++)
                            await new Promise<void>((resolve) =>
                                requestAnimationFrame(() => resolve()),
                            );
                    });
                    expect((await snapshot()).scroll).toEqual(scrolled.scroll);
                    await page.evaluate(() =>
                        window.rowRasterProbe!.grid.ensureRowVisible(
                            { displayIndex: 999_999 },
                            'end',
                        ),
                    );
                    await expect(
                        page.locator(
                            '.grid-body-center-content .grid-row[data-row-index="999999"]',
                        ),
                    ).toBeVisible();
                    const last = await snapshot();
                    expect(
                        Math.abs(last.rows.at(-1)!.bottom - last.viewport.bottom),
                    ).toBeLessThanOrEqual(1);
                    await page.evaluate(() =>
                        window.rowRasterProbe!.grid.ensureRowVisible({ displayIndex: 0 }, 'start'),
                    );
                    await expect
                        .poll(async () => (await snapshot()).scroll.physicalScrollTop)
                        .toBe(0);
                    const first = await snapshot();
                    expect(Math.abs(first.rows[0].top - first.viewport.top)).toBeLessThanOrEqual(1);
                    expect(first.errors).toEqual([]);
                    await page.evaluate(async () => {
                        const p = window.rowRasterProbe!;
                        p.grid.setRowSource({
                            getRowCount: (): number => 1000,
                            getRow: (index): Row => ({ index }),
                            getRowId: (row): string => String(row.index),
                        });
                        for (let i = 0; i < 3; i++)
                            await new Promise<void>((resolve) =>
                                requestAnimationFrame(() => resolve()),
                            );
                        p.viewport.scrollTop = 100;
                        for (let i = 0; i < 3; i++)
                            await new Promise<void>((resolve) =>
                                requestAnimationFrame(() => resolve()),
                            );
                    });
                    const unscaled = await snapshot();
                    expect(unscaled.scroll.logicalScrollTop).toBe(
                        unscaled.scroll.physicalScrollTop,
                    );
                    expect(unscaled.rows.every((row) => row.offset === 0 && row.current)).toBe(
                        true,
                    );
                    expect(unscaled.errors).toEqual([]);
                } finally {
                    await page.evaluate(() => {
                        const capture = window.rowRasterProbe?.capturePointer;
                        if (capture) {
                            document.removeEventListener('pointermove', capture, true);
                            document.removeEventListener('pointerup', capture, true);
                        }
                        window.rowRasterProbe?.grid.destroy();
                        delete window.rowRasterProbe;
                    });
                }
            });
        }
    });
}
