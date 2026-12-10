import { expect, test } from '@playwright/test';
import type { GridCommandPipeline } from '../../src/grid/GridCommandPipeline';
import type { GridPresentationCoordinator } from '../../src/grid/GridPresentationCoordinator';
import type { Row } from './harness/layout-integration';

for (const direction of ['ltr', 'rtl']) {
    test(`WP11 measured layout combines spans, detail, row/column pins and pages (${direction})`, async ({
        page,
    }) => {
        await page.goto(`/layout-integration.html?${direction}`);
        const root = page.getByRole('grid', { name: 'WP11 parent', exact: true });
        await expect(root).toBeVisible();
        await expect(page.locator('[aria-rowspan="2"]')).toHaveCount(1);
        await page.evaluate(async () => {
            const f = await import('./layout-integration.ts');
            f.grid.setDetailExpanded({ rowId: 'r6' }, true);
        });
        await expect(page.getByRole('grid', { name: 'WP11 child' })).toBeVisible();
        const result = await page.evaluate(async () => {
            const f = await import('./layout-integration.ts');
            f.grid.setPaginationState({ enabled: true, page: 1, pageSize: 20 });
            const suppressed = f.grid.getCellSpanState();
            const pageBounds = [
                f.grid.getRowAddress(19) !== null,
                f.grid.getRowAddress(20) === null,
            ];
            f.grid.setPaginationState({ enabled: true, page: 0, pageSize: 20 });
            return { suppressed, pageBounds, active: f.grid.getCellSpanState().active };
        });
        expect(result.pageBounds).toEqual([true, true]);
        expect(result.suppressed.suppressed).toEqual([{ spanId: 'shipment', reason: 'page' }]);
        expect(result.active).toEqual(['shipment']);
        await page.evaluate(async () => {
            const f = await import('./layout-integration.ts');
            f.grid.setDetailExpanded({ rowId: 'r6' }, false);
            f.grid.setPaginationState({ enabled: false, page: 0, pageSize: 20 });
            f.grid.ensureCellVisible({ row: { rowId: 'r159' }, colId: 'value' });
        });
        await expect(
            page.locator('.grid-body-viewport .grid-row[data-source-index="159"]'),
        ).toBeVisible();
        const limits = await page.evaluate(() => ({
            owners: document.querySelectorAll(
                '#grid > .grid-container > .grid-interaction-root > .grid-body-wrapper .grid-body-viewport',
            ).length,
            shells: document.querySelectorAll('.grid-row, .grid-row-content-shell').length,
            cells: document.querySelectorAll('.grid-cell').length,
        }));
        expect(limits.owners).toBe(1);
        expect(limits.shells).toBeLessThanOrEqual(4096);
        expect(limits.cells).toBeLessThanOrEqual(262144);
    });
}

for (const failure of ['height', 'classification'] as const) {
    test(`WP11 late ${failure} failure rolls mixed v5 state and native offsets back`, async ({
        page,
    }) => {
        await page.goto('/layout-integration.html');
        await expect(page.locator('[aria-rowspan="2"]')).toHaveCount(1);
        const result = await page.evaluate(async (failure) => {
            const f = await import('./layout-integration.ts');
            f.grid.ensureCellVisible({ row: { rowId: 'r40' }, colId: 'value' });
            const before = f.grid.getState();
            const spans = f.grid.getCellSpanState();
            const pins = [f.grid.getPinnedRows('top'), f.grid.getPinnedRows('bottom')];
            const viewport = document.querySelector<HTMLElement>('.grid-body-viewport')!;
            const offset = [viewport.scrollLeft, viewport.scrollTop];
            f.stats.events.length = 0;
            f.setFailures(failure === 'height', failure === 'classification');
            let message = '';
            try {
                f.grid.applyState({
                    ...before,
                    columns: {
                        ...before.columns,
                        columns: before.columns.columns.map((c) => ({ ...c, width: c.width + 10 })),
                    },
                    quickFilter: 'Product',
                });
            } catch (error) {
                message = String(error);
            } finally {
                f.setFailures(false, false);
            }
            return {
                message,
                before,
                after: f.grid.getState(),
                spans,
                nextSpans: f.grid.getCellSpanState(),
                pins,
                nextPins: [f.grid.getPinnedRows('top'), f.grid.getPinnedRows('bottom')],
                offset,
                nextOffset: [viewport.scrollLeft, viewport.scrollTop],
                events: [...f.stats.events],
            };
        }, failure);
        expect(result.message).toContain(`WP11 ${failure} failure`);
        expect(result.after).toEqual(result.before);
        expect(result.nextSpans).toEqual(result.spans);
        expect(result.nextPins).toEqual(result.pins);
        expect(result.nextOffset).toEqual(result.offset);
        expect(result.events).toEqual([]);
    });
}

test('WP11 late preparation failure rolls back pivot, columns, details and selection together', async ({
    page,
}) => {
    await page.goto('/layout-integration.html');
    const result = await page.evaluate(async () => {
        const f = await import('./layout-integration.ts');
        const { grid } = f;

        grid.setPivot({
            rowGroupColumns: ['team'],
            pivotColumns: ['status'],
            measures: [{ measureId: 'sum', colId: 'value', aggFunc: 'sum' }],
        });
        const initial = grid.getPivotState();
        const node = grid.getDisplayedPivotNode(0);
        const colId = grid
            .getColumnState()
            .columns.find((column) => column.colId.startsWith('["pivotColumn"'))?.colId;
        if (!initial.enabled || !node || !colId) throw new Error('Missing pivot result fixture');
        grid.setColumnWidth(colId, 460);
        const cell = {
            row: node.address,
            column: { kind: 'pivotColumn' as const, schemaKey: initial.schema.schemaKey, colId },
        };
        if (!grid.setPivotCellRange(cell, cell)) throw new Error('Missing pivot range');
        const target = {
            ...grid.getState(),
            details: { version: 1 as const, expanded: [{ rowId: 'r12' }] },
        };

        grid.setPivot(false);
        grid.setDetailExpanded({ rowId: 'r6' }, true);
        grid.setRowSelected({ rowId: 'r2' }, true);
        grid.applyRowTransaction({
            update: [{ rowId: 'r40', data: { ...f.data()[40], value: 900 } }],
        });
        grid.ensureCellVisible({ row: { rowId: 'r40' }, colId: 'value' });
        const commands = Reflect.get(grid, 'commandPipeline') as GridCommandPipeline<Row>;
        const presentation = Reflect.get(grid, 'presentation') as GridPresentationCoordinator<Row>;
        const viewport = f.host.querySelector<HTMLElement>('.grid-body-viewport')!;
        const snapshot = (): {
            state: ReturnType<typeof grid.getState>;
            history: ReturnType<typeof grid.getHistoryState>;
            versions: ReturnType<typeof commands.getVersions>;
            offsets: number[];
        } => ({
            state: grid.getState(),
            history: grid.getHistoryState(),
            versions: commands.getVersions(),
            offsets: [viewport.scrollLeft, viewport.scrollTop],
        });
        const before = snapshot();
        const rows = commands.getRowModel();
        const spans = commands.getSpanProjection();
        const pins = commands.getPinnedRowsSnapshot();
        const acceptedView = commands.getPivotView();
        const prepare = presentation.prepare;
        let preparedDetails;
        let preparedWidth;
        presentation.prepare = function (
            ...args: Parameters<typeof prepare>
        ): ReturnType<typeof prepare> {
            const commit = prepare.apply(this, args);
            preparedDetails = commit.detailChange?.state;
            preparedWidth = args[0].layout.center.columns.find(
                (column) => column.colId === colId,
            )?.width;
            throw new Error('WP11 late combined geometry preparation failure');
        };
        let failure = '';
        f.stats.events.length = 0;
        try {
            grid.applyState(target);
        } catch (error) {
            failure = String(error);
        } finally {
            presentation.prepare = prepare;
        }
        const after = snapshot();
        const events = [...f.stats.events];
        const retained =
            commands.getRowModel() === rows &&
            commands.getSpanProjection() === spans &&
            commands.getPinnedRowsSnapshot() === pins &&
            commands.getPivotView() === acceptedView;
        grid.applyState(target);
        const restored = grid.getState();
        return {
            before,
            after,
            events,
            retained,
            failure,
            preparedDetails,
            preparedWidth,
            target,
            restored,
        };
    });
    expect(result.failure).toContain('WP11 late combined geometry preparation failure');
    expect(result.preparedDetails).toEqual(result.target.details);
    expect(result.preparedWidth).toBe(460);
    expect(result.before.offsets[1]).toBeGreaterThan(0);
    expect(result.before.history.undoCount).toBeGreaterThan(0);
    expect(result.after).toEqual(result.before);
    expect(result.retained).toBe(true);
    expect(result.events).toEqual([]);
    for (const key of ['pivot', 'columns', 'details', 'selection'] as const) {
        expect(result.restored[key]).not.toEqual(result.before.state[key]);
        expect(result.restored[key]).toEqual(result.target[key]);
    }
});

test('WP11 removing a master while its child editor owns focus disposes the child and returns focus', async ({
    page,
}) => {
    await page.goto('/layout-integration.html');
    await page.evaluate(async () =>
        (await import('./layout-integration.ts')).grid.setDetailExpanded({ rowId: 'r6' }, true),
    );
    const child = page.getByRole('grid', { name: 'WP11 child' });
    await expect(child.getByRole('gridcell', { name: 'Edit child' })).toBeVisible();
    const started = await page.evaluate(async () =>
        (await import('./layout-integration.ts')).child!.startEditing({
            row: { rowId: 'child' },
            colId: 'value',
        }),
    );
    expect(started).toBe(true);
    await expect(child.locator('.grid-editor input')).toBeFocused();
    await page.evaluate(async () =>
        (await import('./layout-integration.ts')).grid.applyRowTransaction({ remove: ['r6'] }),
    );
    await expect(page.getByRole('grid', { name: 'WP11 child' })).toHaveCount(0);
    await expect(page.getByRole('grid', { name: 'WP11 parent', exact: true })).toBeFocused();
    expect(
        await page.evaluate(
            async () => (await import('./layout-integration.ts')).stats.childDisposals,
        ),
    ).toBe(1);
});

test('client pivot suspends source detail and full-width measurements through resize', async ({
    page,
}) => {
    const uncaught: string[] = [];
    page.on('pageerror', (error) => uncaught.push(error.message));
    await page.goto('/layout-integration.html');
    await expect(page.getByText('Content r8', { exact: true })).toBeVisible();
    const result = await page.evaluate(async () => {
        const { grid, host, stats } = await import('./layout-integration.ts');
        const frame = (): Promise<void> =>
            new Promise((resolve) =>
                requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
            );
        grid.setPivot({
            pivotColumns: ['status'],
            rowGroupColumns: [],
            measures: [{ measureId: 'sum', colId: 'value', aggFunc: 'sum' }],
        });
        await frame();
        host.style.width = '760px';
        await frame();
        return {
            rows: grid.getPivotCounts()?.pageRows,
            paintedRows: host.querySelectorAll('.grid-body-center-content .grid-row[role=row]')
                .length,
            errors: stats.errors,
        };
    });
    expect(result).toEqual({ rows: 1, paintedRows: 1, errors: [] });
    expect(uncaught).toEqual([]);
    await page.evaluate(async () => (await import('./layout-integration.ts')).grid.setPivot(false));
    await expect(page.getByText('Content r8', { exact: true })).toBeVisible();
});

test('client pivot returns DOM focus to the parent before retiring a focused detail child', async ({
    page,
}) => {
    await page.goto('/layout-integration.html');
    await page.evaluate(async () =>
        (await import('./layout-integration.ts')).grid.setDetailExpanded({ rowId: 'r6' }, true),
    );
    const child = page.getByRole('grid', { name: 'WP11 child' });
    await expect(child.getByRole('gridcell', { name: 'Edit child' })).toBeVisible();
    const started = await page.evaluate(async () =>
        (await import('./layout-integration.ts')).child!.startEditing({
            row: { rowId: 'child' },
            colId: 'value',
        }),
    );
    expect(started).toBe(true);
    await expect(child.locator('.grid-editor input')).toBeFocused();
    await page.evaluate(async () => {
        const { grid } = await import('./layout-integration.ts');
        grid.setPivot({
            pivotColumns: ['status'],
            rowGroupColumns: [],
            measures: [{ measureId: 'sum', colId: 'value', aggFunc: 'sum' }],
        });
    });
    await expect(child).toHaveCount(0);
    await expect(page.locator('#grid > .grid-container > .grid-interaction-root')).toBeFocused();
    expect(
        await page.evaluate(
            async () => (await import('./layout-integration.ts')).stats.childDisposals,
        ),
    ).toBe(1);
});

test('WP11 ordinary and full-width reuse keeps one content owner', async ({ page }) => {
    await page.goto('/layout-integration.html');
    await expect(
        page.locator('.grid-row-content-inner').filter({ hasText: 'Content r8' }),
    ).toHaveCount(1);
    await page.evaluate(async () => (await import('./layout-integration.ts')).replaceMaster(false));
    await expect(
        page.locator('.grid-body-viewport .grid-row[data-source-index="8"] .grid-cell').first(),
    ).toBeVisible();
    await expect(
        page.locator('.grid-row-content-inner').filter({ hasText: 'Content r8' }),
    ).toHaveCount(0);
    await page.evaluate(async () => (await import('./layout-integration.ts')).replaceMaster(true));
    await expect(
        page.locator('.grid-row-content-inner').filter({ hasText: 'Content r8' }),
    ).toHaveCount(1);
});

test.describe('body row height token', () => {
    const tokenCss = '.grid-container { --next-grid-row-height: 40px; }';

    test('row height follows the token when rowHeight is not set', async ({ page }) => {
        await page.goto('/layout-integration.html');
        const result = await page.evaluate(
            async (css) => (await import('./layout-integration.ts')).plainRowGeometry({}, css),
            tokenCss,
        );
        expect(result.token).toBe('40px');
        expect(result.steps).toEqual([40, 40]);
        expect(result.heights).toEqual([40, 40, 40]);
        expect(result.content).toBe(160 * 40);
        expect(result.lastVisible).toBe(true);
        expect(result.lastHeight).toBe(40);
    });

    test('explicit rowHeight wins over the token', async ({ page }) => {
        await page.goto('/layout-integration.html');
        const result = await page.evaluate(
            async (css) =>
                (await import('./layout-integration.ts')).plainRowGeometry({ rowHeight: 30 }, css),
            tokenCss,
        );
        expect(result.token).toBe('30px');
        expect(result.steps).toEqual([30, 30]);
        expect(result.heights).toEqual([30, 30, 30]);
        expect(result.content).toBe(160 * 30);
        expect(result.lastVisible).toBe(true);
    });

    for (const [density, height] of [
        ['compact', 22],
        ['default', 26],
    ] as const) {
        test(`${density} keeps ${height}px without a theme`, async ({ page }) => {
            await page.goto('/layout-integration.html');
            const result = await page.evaluate(
                async (density) =>
                    (await import('./layout-integration.ts')).plainRowGeometry({ density }),
                density,
            );
            expect(result.token).toBe(`${height}px`);
            expect(result.steps).toEqual([height, height]);
            expect(result.content).toBe(160 * height);
            expect(result.lastVisible).toBe(true);
        });
    }

    test('compact reads the token set for the compact frame', async ({ page }) => {
        await page.goto('/layout-integration.html');
        const result = await page.evaluate(
            async (css) =>
                (await import('./layout-integration.ts')).plainRowGeometry(
                    { density: 'compact' },
                    css,
                ),
            `${tokenCss} .grid-container.next-grid-density-compact { --next-grid-row-height: 30px; }`,
        );
        expect(result.token).toBe('30px');
        expect(result.steps).toEqual([30, 30]);
        expect(result.content).toBe(160 * 30);
    });

    test('a token that is not a pixel length falls back to the density height', async ({
        page,
    }) => {
        await page.goto('/layout-integration.html');
        const result = await page.evaluate(
            async (css) => (await import('./layout-integration.ts')).plainRowGeometry({}, css),
            '.grid-container { --next-grid-row-height: 2.5rem; }',
        );
        expect(result.token).toBe('26px');
        expect(result.steps).toEqual([26, 26]);
        expect(result.content).toBe(160 * 26);
    });

    test('per-row heights win over the token', async ({ page }) => {
        await page.goto('/layout-integration.html');
        const result = await page.evaluate(
            async (css) =>
                (await import('./layout-integration.ts')).plainRowGeometry(
                    {
                        variableRowHeights: {
                            getHeight: (params) =>
                                params.kind === 'data' && params.sourceIndex === 0 ? 50 : undefined,
                        },
                    },
                    css,
                ),
            tokenCss,
        );
        expect(result.steps).toEqual([50, 40]);
        expect(result.heights).toEqual([50, 40, 40]);
        expect(result.content).toBe(50 + 159 * 40);
        expect(result.lastVisible).toBe(true);
        expect(result.lastHeight).toBe(40);
    });
});
