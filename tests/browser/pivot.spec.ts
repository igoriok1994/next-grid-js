import { expect, test, type Page } from '@playwright/test';

for (const direction of ['ltr', 'rtl']) {
    for (const mode of ['fixed', 'fractional', 'scaled']) {
        test(`pivot scroll anchor follows expansion, sort and collapsed parent (${direction}/${mode})`, async ({
            page,
        }) => {
            await page.goto(
                `/pivot.html?initial&direction=${direction}${mode === 'fractional' ? '&heights' : ''}`,
            );
            await expect(page.locator('#status')).toHaveText('ready');
            const result = await page.evaluate(async (mode) => {
                const f = await import('./pivot.ts');
                f.recreate(undefined, {
                    rowData: Array.from({ length: 300 }, (_, i) => ({
                        id: `a${i}`,
                        group: `G${String(i).padStart(3, '0')}`,
                        key: 'Q1',
                        amount: i + 1,
                    })),
                    pivot: f.config,
                });
                const frame = (): Promise<void> =>
                    new Promise((resolve) =>
                        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
                    );
                await frame();
                const viewport = Reflect.get(
                    f.grid,
                    'viewportModel',
                ) as import('../../src/rendering/ViewportModel').ViewportModel;
                const surfaces = Reflect.get(
                    f.grid,
                    'surfaceCoordinator',
                ) as import('../../src/rendering/SurfaceCoordinator').SurfaceCoordinator;
                const commands = Reflect.get(
                    f.grid,
                    'commandPipeline',
                ) as import('../../src/grid/GridCommandPipeline').GridCommandPipeline<{
                    id: string;
                    group: string;
                    key: string;
                    amount: number;
                }>;
                if (mode === 'scaled') {
                    Reflect.set(viewport, 'maxPhysicalHeight', 5000);
                    f.grid.refreshRows();
                    await frame();
                }
                const ids = f.grid
                    .getState()
                    .columns.columns.filter((c) => c.colId.startsWith('["pivotColumn"'))
                    .map((c) => c.colId);
                for (const id of ids) f.grid.setColumnWidth(id, 800);
                await frame();
                let view = commands.getPivotView()!;
                surfaces.writeOffsets(80, 0);
                document.querySelector<HTMLElement>('.grid-body-viewport')!.scrollTop =
                    viewport.getPhysicalScrollTop(
                        view.getRowGeometry().offsetOf(120) + 13,
                        view.getCounts().pageRows,
                    );
                await frame();
                const old = view.getRowGeometry();
                const logical = viewport.getVerticalScrollState(
                    old.dataCount,
                    old,
                ).logicalScrollTop;
                const rank = old.slotAt(logical)!;
                const row = view.getRowAddress(rank)!;
                const intra = logical - old.offsetOf(rank);
                const keys = f.stats.keys,
                    values = f.stats.values;
                const deltas: number[] = [],
                    horizontal: number[] = [];
                const check = (
                    address: Readonly<import('../../src').PivotResultRowAddress>,
                    intra: number,
                ): void => {
                    view = commands.getPivotView()!;
                    const rank = view.getDisplayIndex(address);
                    if (rank === undefined)
                        throw new Error('Expected anchored result to remain on this page');
                    const expected = viewport.getPhysicalScrollTop(
                        view.getRowGeometry().offsetOf(rank) + intra,
                        view.getCounts().pageRows,
                    );
                    deltas.push(Math.abs(surfaces.getNativeOffsets().scrollTop - expected));
                    horizontal.push(Math.abs(surfaces.getViewportSnapshot().scrollLeft - 80));
                };
                f.grid.expandAllGroups();
                await frame();
                check(row, intra);
                f.grid.setSortModel([{ colId: ids[0], direction: 'desc' }]);
                await frame();
                check(row, intra);
                const totalRank = view.getDisplayIndex(row)! + 1;
                const total = view.getRowAddress(totalRank)!;
                if (total.key.totalKind !== 'groupTotal')
                    throw new Error('Missing terminal subtotal');
                document.querySelector<HTMLElement>('.grid-body-viewport')!.scrollTop =
                    viewport.getPhysicalScrollTop(
                        view.getRowGeometry().offsetOf(totalRank) + 13,
                        view.getCounts().pageRows,
                    );
                await frame();
                f.grid.collapseAllGroups();
                await frame();
                check(row, 0);
                f.grid.setPaginationState({ enabled: true, page: 1, pageSize: 100 });
                await frame();
                return {
                    deltas,
                    horizontal,
                    top: surfaces.getNativeOffsets().scrollTop,
                    keys: f.stats.keys - keys,
                    values: f.stats.values - values,
                    wrong: f.stats.wrongCallbacks,
                };
            }, mode);
            for (const delta of [...result.deltas, ...result.horizontal])
                expect(delta, JSON.stringify(result)).toBeLessThanOrEqual(1);
            expect(result.top).toBe(0);
            expect(result.keys).toBe(0);
            expect(result.values).toBe(0);
            expect(result.wrong).toBe(0);
        });
    }

    test(`pivot anchor survives one native repair and yields to a newer scroll (${direction})`, async ({
        page,
    }) => {
        await page.goto(`/pivot.html?initial&heights&direction=${direction}`);
        await expect(page.locator('#status')).toHaveText('ready');
        const result = await page.evaluate(async () => {
            const f = await import('./pivot.ts');
            f.recreate(undefined, {
                rowData: Array.from({ length: 300 }, (_, i) => ({
                    id: `a${i}`,
                    group: `G${String(i).padStart(3, '0')}`,
                    key: 'Q1',
                    amount: i + 1,
                })),
                pivot: f.config,
            });
            const frame = (): Promise<void> =>
                new Promise((resolve) =>
                    requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
                );
            await frame();
            const viewport = Reflect.get(
                f.grid,
                'viewportModel',
            ) as import('../../src/rendering/ViewportModel').ViewportModel;
            const surfaces = Reflect.get(
                f.grid,
                'surfaceCoordinator',
            ) as import('../../src/rendering/SurfaceCoordinator').SurfaceCoordinator;
            const commands = Reflect.get(
                f.grid,
                'commandPipeline',
            ) as import('../../src/grid/GridCommandPipeline').GridCommandPipeline<{
                id: string;
                group: string;
                key: string;
                amount: number;
            }>;
            const view = commands.getPivotView()!;
            const start = view.getRowGeometry().offsetOf(120) + 13;
            document.querySelector<HTMLElement>('.grid-body-viewport')!.scrollTop =
                viewport.getPhysicalScrollTop(start, view.getCounts().pageRows);
            await frame();
            const top = viewport.getVerticalScrollState(
                view.getCounts().pageRows,
                view.getRowGeometry(),
            ).logicalScrollTop;
            const rank = view.getRowGeometry().slotAt(top)!;
            const row = view.getRowAddress(rank)!;
            const intra = top - view.getRowGeometry().offsetOf(rank);
            const write = surfaces.writeOffsets;
            let failures = 0;
            surfaces.writeOffsets = (left, top): void => {
                if (!failures++) throw new Error('anchor write fault');
                write.call(surfaces, left, top);
            };
            const events = f.stats.events.filter((e) => e === 'pivotChanged').length;
            f.grid.expandAllGroups();
            surfaces.writeOffsets = write;
            await frame();
            await frame();
            const next = commands.getPivotView()!;
            const expected = viewport.getPhysicalScrollTop(
                next.getRowGeometry().offsetOf(next.getDisplayIndex(row)!) + intra,
                next.getCounts().pageRows,
            );
            const repairDelta = Math.abs(surfaces.getNativeOffsets().scrollTop - expected);
            const eventDelta = f.stats.events.filter((e) => e === 'pivotChanged').length - events;
            const presentation = Reflect.get(f.grid, 'presentation');
            const services = Reflect.get(presentation, 'services') as {
                validatePoolCapacity: (...args: unknown[]) => void;
            };
            const validate = services.validatePoolCapacity;
            services.validatePoolCapacity = (...args): void => {
                validate(...args);
                surfaces.writeOffsets(0, 100);
            };
            f.grid.collapseAllGroups();
            services.validatePoolCapacity = validate;
            await frame();
            return {
                repairDelta,
                eventDelta,
                failures,
                top: surfaces.getNativeOffsets().scrollTop,
            };
        });
        expect(result.repairDelta).toBeLessThanOrEqual(1);
        expect(result.eventDelta).toBe(1);
        expect(result.failures).toBe(1);
        expect(result.top).toBe(100);
        await expect(page.getByText('Unable to display rows', { exact: true })).toHaveCount(0);
    });
}

test('client pivot height reset updates the result geometry without publishing source rows', async ({
    page,
}) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto('/pivot.html');
    const result = await page.evaluate(async () => {
        const f = await import('./pivot.ts');
        let resultHeight = 39;
        f.recreate(undefined, {
            rowData: f.data.slice(0, 2),
            variableRowHeights: {
                getHeight: (params) =>
                    params.kind === 'synthetic' && params.node.kind === 'pivotResult'
                        ? resultHeight
                        : 55,
            },
        });
        f.grid.setPivot({
            ...f.config,
            rowGroupColumns: [],
            groupTotals: false,
            columnTotals: false,
            rowTotals: false,
        });
        const canvas = document.querySelector<HTMLElement>('.grid-body-content')!;
        const before = canvas.style.height;
        const state = f.snapshot();
        f.stats.events.length = 0;
        resultHeight = 70;
        f.grid.resetRowHeights();
        return {
            before,
            after: canvas.style.height,
            sameState: JSON.stringify(state) === JSON.stringify(f.snapshot()),
            rows: f.grid.getPivotCounts()?.pageRows,
            events: f.stats.events,
        };
    });
    expect(result).toEqual({ before: '39px', after: '70px', sameState: true, rows: 1, events: [] });
    await expect(page.locator('.grid-row[data-node-kind=pivotResult][role=row]')).toHaveCSS(
        'height',
        '70px',
    );
    expect(errors).toEqual([]);
});

for (const kind of ['rowId', 'source', 'node'] as const) {
    test(`client pivot accepts an addressed source height reset (${kind})`, async ({ page }) => {
        await page.goto(kind === 'source' ? '/pivot.html?noId' : '/pivot.html');
        const result = await page.evaluate(async (kind) => {
            const f = await import('./pivot.ts');
            let height = 55;
            let measuredAddress: import('../../src').RowHeightAddress | undefined;
            const measured: string[] = [];
            f.recreate(undefined, {
                rowData: f.data.slice(0, 2),
                variableRowHeights: {
                    getHeight: (params) => {
                        if (params.kind !== 'data') return 39;
                        measured.push(params.data.id);
                        measuredAddress = params.address;
                        return params.data.id === 'r0' ? height : 55;
                    },
                },
            });
            let address: import('../../src').RowHeightAddress = { rowId: 'r0' };
            if (kind === 'node') {
                f.grid.setRowGrouping({ columns: ['group'] });
                f.grid.expandAllGroups();
                address = { kind: 'node', key: f.grid.getDisplayedRowNode(1)!.key };
            } else if (kind === 'source') {
                const selection = f.grid.getSelectionState();
                if (selection.version === 3 || selection.rowIdentity.kind !== 'generated')
                    throw new Error('Missing source epoch');
                address = {
                    kind: 'source',
                    sourceIndex: 0,
                    dataEpoch: selection.rowIdentity.dataEpoch,
                };
            }
            f.grid.setPivot({ ...f.config, rowGroupColumns: [], rowTotals: false });
            const canvas = document.querySelector<HTMLElement>('.grid-body-content')!;
            const before = canvas.style.height;
            const state = f.snapshot();
            const reset = (addresses: readonly import('../../src').RowHeightAddress[]): string => {
                try {
                    f.grid.resetRowHeights(addresses);
                    return '';
                } catch (error) {
                    return String(error);
                }
            };
            height = 3;
            const rejected = reset([address]);
            height = 71;
            measured.length = 0;
            f.stats.events.length = 0;
            const error = reset([address]);
            const after = {
                error,
                height: canvas.style.height,
                measured: measured.slice(),
                address: measuredAddress,
                events: f.stats.events.slice(),
                state: f.snapshot(),
            };
            const ambiguous = reset([{ displayIndex: 0 }]);
            const stale =
                'kind' in address && address.kind === 'source'
                    ? reset([{ ...address, dataEpoch: 'stale' }])
                    : undefined;
            f.grid.setPivot(false);
            return { before, state, rejected, ambiguous, stale, address, after };
        }, kind);
        expect(result.rejected).toMatch(/height.*bounds/i);
        expect(result.ambiguous).toMatch(/display index/i);
        if (kind === 'source') expect(result.stale).toMatch(/stale.*epoch/i);
        expect(result.after).toEqual({
            error: '',
            height: result.before,
            measured: ['r0'],
            address: result.address,
            events: [],
            state: result.state,
        });
        const cell = page.getByRole('gridcell', { name: 'r0', exact: true }).first();
        await expect(cell.locator('..')).toHaveCSS('height', '71px');
    });
}

test('client pivot preserves expanded grouped detail through resize', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto('/pivot.html');
    const result = await page.evaluate(async () => {
        const f = await import('./pivot.ts');
        f.recreate(undefined, {
            rowData: f.data.slice(0, 2),
            detail: {
                isMaster: () => true,
                measureHeight: false,
                renderer: ({ data }) => {
                    const element = document.createElement('div');
                    element.textContent = `Detail ${data.id}`;
                    return { element, destroy(): void {} };
                },
            },
        });
        f.grid.setRowGrouping({ columns: ['group'] });
        f.grid.expandAllGroups();
        f.grid.setDetailExpanded({ rowId: 'r0' }, true);
        const frame = (): Promise<void> =>
            new Promise((resolve) =>
                requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
            );
        await frame();
        const before = f.grid.getDetailState();
        f.enter();
        await frame();
        const suspended = f.grid.getDetailState();
        const host = document.querySelector<HTMLElement>('#grid')!;
        host.style.width = '650px';
        await frame();
        const resized = f.grid.getDetailState();
        const detailWhilePivoted = host.textContent?.includes('Detail r0');
        f.grid.setPivot(false);
        return {
            before,
            suspended,
            resized,
            detailWhilePivoted,
            restored: f.grid.getDetailState(),
        };
    });
    expect(result.before.expanded).toMatchObject([{ kind: 'node', key: { kind: 'data' } }]);
    expect(result.suspended).toEqual(result.before);
    expect(result.resized).toEqual(result.before);
    expect(result.restored).toEqual(result.before);
    expect(result.detailWhilePivoted).toBe(false);
    await expect(page.getByText('Detail r0', { exact: true })).toBeVisible();
    expect(errors).toEqual([]);
});

test('client pivot addressed height reset clears the measured height of a collapsed detail', async ({
    page,
}) => {
    await page.goto('/pivot.html');
    const bodyHeight = await page.evaluate(async () => {
        const f = await import('./pivot.ts');
        f.recreate(undefined, {
            rowData: f.data.slice(0, 2),
            detail: {
                isMaster: () => true,
                estimatedHeight: 200,
                renderer: () => {
                    const element = document.createElement('div');
                    element.style.height = '72px';
                    element.textContent = 'Measured detail';
                    return { element, destroy(): void {} };
                },
            },
        });
        const height = parseFloat(
            document.querySelector<HTMLElement>('.grid-body-content')!.style.height,
        );
        f.grid.setDetailExpanded({ rowId: 'r0' }, true);
        return height;
    });
    await expect(page.getByText('Measured detail')).toBeVisible();
    const canvas = page.locator('.grid-body-content');
    await expect
        .poll(async () => {
            const current = await canvas.evaluate((element) => parseFloat(element.style.height));
            return current > bodyHeight && current < bodyHeight + 150;
        })
        .toBe(true);
    const result = await page.evaluate(async () => {
        const f = await import('./pivot.ts');
        const canvas = document.querySelector<HTMLElement>('.grid-body-content')!;
        const height = (): number => parseFloat(canvas.style.height);
        const measured = height();
        f.grid.setDetailExpanded({ rowId: 'r0' }, false);
        const collapsed = height();
        f.grid.setDetailExpanded({ rowId: 'r0' }, true);
        const reopened = height();
        f.grid.setDetailExpanded({ rowId: 'r0' }, false);
        f.enter();
        const pivotHeight = height();
        f.grid.resetRowHeights([{ rowId: 'r0' }]);
        const afterReset = height();
        f.grid.setPivot(false);
        f.grid.setDetailExpanded({ rowId: 'r0' }, true);
        return { measured, reopened, pivotHeight, afterReset, added: height() - collapsed };
    });
    expect(result.reopened).toBe(result.measured);
    expect(result.afterReset).toBe(result.pivotHeight);
    expect(result.added).toBe(200);
});

test('client pivot height reset retains the result scroll anchor after a rejected height', async ({
    page,
}) => {
    await page.goto('/pivot.html');
    const result = await page.evaluate(async () => {
        const f = await import('./pivot.ts');
        document.querySelector<HTMLElement>('#grid')!.style.height = '160px';
        let resultHeight = 50;
        f.recreate(undefined, {
            variableRowHeights: {
                getHeight: ({ kind }) => (kind === 'synthetic' ? resultHeight : 55),
            },
        });
        f.grid.setPivot({ ...f.config, groupTotals: false, columnTotals: false, rowTotals: false });
        const frame = (): Promise<void> =>
            new Promise((resolve) =>
                requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
            );
        await frame();
        const viewport = document.querySelector<HTMLElement>('.grid-body-viewport')!;
        const canvas = document.querySelector<HTMLElement>('.grid-body-content')!;
        viewport.scrollTop = 52;
        await frame();
        const before = { height: canvas.style.height, top: viewport.scrollTop };
        resultHeight = 4;
        let rejected = false;
        try {
            f.grid.resetRowHeights();
        } catch (error) {
            rejected = error instanceof Error && /height.*bounds/.test(error.message);
        }
        const afterRejected = { height: canvas.style.height, top: viewport.scrollTop };
        resultHeight = 70;
        f.grid.resetRowHeights();
        await frame();
        return {
            before,
            rejected,
            afterRejected,
            after: { height: canvas.style.height, top: viewport.scrollTop },
        };
    });
    expect(result).toEqual({
        before: { height: '300px', top: 52 },
        rejected: true,
        afterRejected: { height: '300px', top: 52 },
        after: { height: '420px', top: 72 },
    });
});

test('empty, explicit-total and all-filtered pivot schemas bind without fabricated cells', async ({
    page,
}) => {
    await page.goto('/pivot.html?initial');
    await expect(page.locator('#status')).toHaveText('ready');
    const empty = await page.evaluate(async () => {
        const f = await import('./pivot.ts');
        f.recreate(undefined, {
            rowData: [],
            pivot: { ...f.config, rowTotals: false, columnTotals: false, groupTotals: false },
        });
        return f.grid.getPivotCounts();
    });
    expect(empty).toMatchObject({ sourceRows: 0, matchingRows: 0, pageRows: 0, resultColumns: 0 });
    await expect(page.locator('.grid-cell[role=gridcell]')).toHaveCount(0);
    const total = await page.evaluate(async () => {
        const f = await import('./pivot.ts');
        f.grid.setPivot(f.config);
        return { counts: f.grid.getPivotCounts(), node: f.grid.getDisplayedPivotNode(0) };
    });
    expect(total.counts).toMatchObject({ sourceRows: 0, pageRows: 1, resultColumns: 1 });
    expect(total.node?.address.key.totalKind).toBe('grandTotal');
    const filtered = await page.evaluate(async () => {
        const f = await import('./pivot.ts');
        f.recreate(undefined, {
            rowData: f.data,
            pivot: { ...f.config, rowTotals: false, columnTotals: false, groupTotals: false },
        });
        f.grid.setFilterModel({ group: { type: 'text', operator: 'equals', value: 'missing' } });
        return f.grid.getPivotCounts();
    });
    expect(filtered).toMatchObject({
        sourceRows: 120,
        matchingRows: 0,
        pageRows: 0,
        resultColumns: 4,
    });
    await expect(page.locator('.grid-cell[role=gridcell]')).toHaveCount(0);
});

test('pivot formatter failure remains cell-local and recovers on refresh', async ({ page }) => {
    await page.goto('/pivot.html?initial');
    await expect(page.locator('#status')).toHaveText('ready');
    await page.evaluate(async () => {
        const f = await import('./pivot.ts');
        f.stats.failFormatter = true;
        f.grid.refreshRows();
    });
    await expect(page.locator('.grid-cell-error').first()).toBeVisible();
    await expect(page.getByText('Unable to display rows', { exact: true })).toHaveCount(0);
    await page.evaluate(async () => {
        const f = await import('./pivot.ts');
        f.stats.failFormatter = false;
        f.grid.refreshRows();
    });
    await expect(page.locator('.grid-cell-error')).toHaveCount(0);
    expect(await page.evaluate(async () => (await import('./pivot.ts')).stats.wrongCallbacks)).toBe(
        0,
    );
});

test('client pivot schema change prunes the prior range and rejects an explicit foreign restore', async ({
    page,
}) => {
    await page.goto('/pivot.html?initial');
    const result = await page.evaluate(async () => {
        const { grid, config, snapshot } = await import('./pivot.ts');
        const first = grid.getDisplayedPivotNode(0)!;
        const colId = snapshot().columns.columns.find((column) =>
            column.colId.startsWith('["pivotColumn"'),
        )!.colId;
        const cell = {
            row: first.address,
            column: { kind: 'pivotColumn' as const, schemaKey: first.address.key.schemaKey, colId },
        };
        const selected = grid.setPivotCellRange(cell, cell);
        const before = snapshot();
        grid.setPivot({ ...config, pivotColumns: ['id'] });
        const after = snapshot();
        let rejection: string | undefined;
        try {
            grid.applyState({ ...after, selection: before.selection });
        } catch (error) {
            rejection = error instanceof Error ? error.message : String(error);
        }
        return {
            selected,
            newSchema:
                after.pivot.enabled && after.pivot.schema.schemaKey !== cell.column.schemaKey,
            selection: after.selection,
            rejection,
            preserved: JSON.stringify(after) === JSON.stringify(snapshot()),
        };
    });
    expect(result).toEqual({
        selected: true,
        newSchema: true,
        selection: { version: 3, ranges: [] },
        rejection: 'Result selection belongs to a foreign schema',
        preserved: true,
    });
});

test('retained destroyed pivot releases source rows and accepted result views', async ({
    page,
    browserName,
}) => {
    await page.goto('/pivot.html');
    await expect(page.locator('#status')).toHaveText('ready');
    const hadView = await page.evaluate(async () => {
        const fixture = await import('./pivot.ts');
        const Constructor = fixture.grid.constructor as typeof import('../../src').Grid;
        fixture.grid.destroy();
        const row = { id: 'retention', group: 'A', key: 'Q1', amount: 1 };
        const grid = new Constructor({
            container: document.querySelector<HTMLElement>('#grid')!,
            rowData: [row],
            columnDefs: [{ key: 'group' }, { key: 'key' }, { key: 'amount' }],
            pivot: fixture.config,
        });
        await new Promise<void>((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        );
        const hadView = Reflect.get(Reflect.get(grid, 'rowRenderer'), 'activePivot') !== null;
        grid.destroy();
        Reflect.set(window, 'retiredPivot', { grid, row: new WeakRef(row) });
        return hadView;
    });
    expect(hadView).toBe(true);
    expect(
        await page.evaluate(() =>
            Reflect.get(
                Reflect.get(Reflect.get(window, 'retiredPivot').grid, 'rowRenderer'),
                'activePivot',
            ),
        ),
    ).toBeNull();
    if (browserName === 'chromium') {
        const session = await page.context().newCDPSession(page);
        await session.send('HeapProfiler.collectGarbage');
        await session.send('HeapProfiler.collectGarbage');
        expect(
            await page.evaluate(() => Boolean(Reflect.get(window, 'retiredPivot').row.deref())),
        ).toBe(false);
        await session.detach();
    }
    expect(
        await page.evaluate(() => Reflect.get(window, 'retiredPivot').grid.getPivotCounts()),
    ).toBeNull();
    await expect(page.locator('.grid-container')).toHaveCount(0);
});

for (const direction of ['ltr', 'rtl']) {
    test(`client pivot binds shared pools and headers through public entry/expansion/exit ${direction}`, async ({
        page,
    }) => {
        await page.goto(`/pivot.html?direction=${direction}`);
        await expect(page.locator('#status')).toHaveText('ready');
        const before = await page.evaluate(async () => {
            const f = await import('./pivot.ts');
            f.enter();
            return { counts: f.grid.getPivotCounts(), keys: f.stats.keys, values: f.stats.values };
        });
        expect(before.counts?.pageRows).toBe(7);
        await expect(page.locator('[role=treegrid]')).toHaveCount(1);
        await expect(page.locator('.grid-header-group-cell:visible')).toHaveCount(5);
        await expect(page.locator('.grid-row[data-node-kind=pivotResult][role=row]')).toHaveCount(
            7,
        );
        await expect(page.locator('.grid-row[data-node-kind=pivotResult]')).toHaveCount(21);
        expect(
            await page.evaluate(async () => (await import('./pivot.ts')).stats.wrongCallbacks),
        ).toBe(0);
        await page
            .locator('.grid-row[role=row][data-row-index="0"] .grid-group-toggle:visible')
            .click();
        await expect
            .poll(async () =>
                page.evaluate(
                    async () => (await import('./pivot.ts')).grid.getPivotCounts()?.pageRows,
                ),
            )
            .toBe(8);
        const after = await page.evaluate(async () => {
            const f = await import('./pivot.ts');
            return {
                keys: f.stats.keys,
                values: f.stats.values,
                node: f.grid.getDisplayedPivotNode(1),
            };
        });
        expect(after.keys).toBe(before.keys);
        expect(after.values).toBe(before.values);
        expect(after.node?.address.key.totalKind).toBe('groupTotal');
        await page.evaluate(async () => (await import('./pivot.ts')).grid.setPivot(false));
        await expect(page.locator('[role=grid]')).toHaveCount(1);
        await expect(page.locator('.grid-header-group-cell:visible')).toHaveCount(0);
        await expect(page.locator('.grid-cell[data-column-id=amount]').first()).not.toHaveText('');
    });
}

test('client pivot leaf headers fit the grouped clip on entry, restore and exit', async ({
    page,
}) => {
    await page.goto('/pivot.html?initial');
    await expect(page.locator('#status')).toHaveText('ready');
    const viewport = page.locator('.grid-header-viewport');
    const leafRow = viewport.locator('.grid-header-row');
    const groupRow = viewport.locator('.grid-header-group-row:not([hidden])').first();
    const assertGroupedHeader = async (): Promise<void> => {
        await expect(groupRow).toHaveCSS('height', '30px');
        await expect(leafRow).toHaveCSS('height', '30px');
        await expect(viewport).toHaveCSS('height', '60px');
        const visibleHeight = await leafRow.evaluate((row) => {
            const clip = row.closest('.grid-header-viewport')!;
            const clipTop = clip.getBoundingClientRect().top;
            const { top, bottom } = row.getBoundingClientRect();
            return Math.min(bottom, clipTop + clip.clientHeight) - Math.max(top, clipTop);
        });
        expect(visibleHeight).toBeGreaterThanOrEqual(29); // The viewport has a 1px bottom border.
    };
    await assertGroupedHeader();
    const saved = await page.evaluate(async () => (await import('./pivot.ts')).snapshot());
    await page.evaluate(async () => (await import('./pivot.ts')).grid.setPivot(false));
    await expect(groupRow).toHaveCount(0);
    await expect(viewport).toHaveCSS('height', '30px');
    await page.evaluate(
        async (state) => (await import('./pivot.ts')).grid.applyState(state),
        saved,
    );
    await assertGroupedHeader();
});

test('client constructor, v5 restore, result focus/range/copy and domain history use the production owners', async ({
    page,
}) => {
    await page.goto('/pivot.html?initial&heights&pins');
    await expect(page.locator('#status')).toHaveText('ready');
    await expect(page.locator('.grid-pinned-rows-top [role=row]')).toHaveCount(0);
    await expect(page.locator('.grid-pinned-rows-bottom [role=row]')).toHaveCount(1);
    const result = await page.evaluate(async () => {
        const f = await import('./pivot.ts');
        const state = f.snapshot();
        const first = f.grid.getDisplayedPivotNode(0)!;
        const id = state.columns.columns.find((column) =>
            column.colId.startsWith('["pivotColumn"'),
        )!.colId;
        const cell = {
            row: first.address,
            column: {
                kind: 'pivotColumn' as const,
                schemaKey: first.address.key.schemaKey,
                colId: id,
            },
        };
        const focus = f.grid.setFocusedPivotCell(cell);
        const range = f.grid.setPivotCellRange(cell, cell);
        const text = f.grid.getClipboardText();
        const raw = f.grid.getClipboardText({ raw: true });
        const selected = f.grid.getSelectionState();
        const saved = f.snapshot();
        f.grid.setPivot(false);
        f.grid.applyState(saved);
        const restored = f.snapshot();
        f.grid.applyCellChanges([
            { cell: { row: { rowId: 'r0' }, colId: 'amount' }, newValue: 100 },
        ]);
        const undo = f.grid.undo();
        const redo = f.grid.redo();
        return {
            focus,
            range,
            text,
            raw,
            selected,
            restored,
            saved,
            undo: undo.status,
            redo: redo.status,
            counts: f.grid.getPivotCounts(),
            wrong: f.stats.wrongCallbacks,
        };
    });
    expect(result.focus).toBe(true);
    expect(result.range).toBe(true);
    expect(result.text).toBe('$550');
    expect(result.raw).toBe('550');
    expect(result.selected.version).toBe(3);
    expect(result.restored).toEqual(result.saved);
    expect(result.undo).toBe('applied');
    expect(result.redo).toBe('applied');
    expect(result.counts?.bodyRows).toBe(6);
    expect(result.wrong).toBe(0);
    await expect(page.locator('.grid-cell.grid-cell-error')).toHaveCount(0);
});

for (const direction of ['ltr', 'rtl']) {
    test(`result layout, source filters, atomic rejection and read-only clipboard ${direction}`, async ({
        page,
    }) => {
        await page.goto(`/pivot.html?initial&direction=${direction}`);
        await expect(page.locator('#status')).toHaveText('ready');
        const result = await page.evaluate(async () => {
            const f = await import('./pivot.ts');
            const original = f.snapshot();
            const columns = original.columns.columns.filter((column) =>
                column.colId.startsWith('["pivotColumn"'),
            );
            const first = columns[0].colId;
            f.grid.setColumnWidth(first, 190);
            f.grid.setColumnPinned(first, 'end');
            f.grid.moveColumn(first, original.columns.columns.length - 1);
            f.grid.setColumnVisibility(columns[1].colId, false);
            const layout = f.snapshot();
            f.grid.setFilterModel({
                group: { type: 'text', operator: 'equals', value: 'Group 0' },
            });
            const filtered = f.grid.getPivotCounts();
            f.grid.setFilterModel({});
            const node = f.grid.getDisplayedPivotNode(0)!;
            const cell = {
                row: node.address,
                column: {
                    kind: 'pivotColumn' as const,
                    schemaKey: node.address.key.schemaKey,
                    colId: first,
                },
            };
            f.grid.setFocusedPivotCell(cell);
            f.grid.setPivotCellRange(cell, cell);
            const before = f.snapshot();
            let reads = 0;
            Object.defineProperty(navigator, 'clipboard', {
                configurable: true,
                value: {
                    readText: async (): Promise<string> => {
                        reads++;
                        return '999';
                    },
                },
            });
            const pasted = await f.grid.pasteFromClipboard();
            const deleted = f.grid.deleteSelectedCells();
            let rejected = false;
            try {
                f.grid.setPivotColumnLimit(1);
            } catch {
                rejected = true;
            }
            const after = f.snapshot();
            f.grid.applyState(original);
            return {
                layout,
                first,
                filtered,
                reads,
                pasted: pasted?.status,
                deleted: deleted?.status,
                rejected,
                before,
                after,
                restored: f.snapshot(),
                original,
                wrong: f.stats.wrongCallbacks,
            };
        });
        expect(
            result.layout.columns.columns.find((column) => column.colId === result.first),
        ).toMatchObject({ width: 190, pinned: 'end' });
        expect(result.filtered).toMatchObject({ matchingRows: 20, pageRows: 2 });
        expect(result.reads).toBe(0);
        expect(result.pasted).toBe('readonly');
        expect(result.deleted).toBe('readonly');
        expect(result.rejected).toBe(true);
        expect(result.after).toEqual(result.before);
        expect(result.restored).toEqual(result.original);
        expect(result.wrong).toBe(0);
        await expect(page.locator('.grid-cell.grid-cell-error')).toHaveCount(0);
    });
}

test('late aggregate failure retains source history and accepted result in the real Grid', async ({
    page,
}) => {
    await page.goto('/pivot.html?initial');
    await expect(page.locator('#status')).toHaveText('ready');
    const result = await page.evaluate(async () => {
        const f = await import('./pivot.ts');
        f.grid.setPivot({
            ...f.config,
            measures: [{ measureId: 'sales', colId: 'amount', aggFunc: 'guardedSum' }],
        });
        const before = f.snapshot();
        const history = f.grid.getHistoryState();
        const events = f.stats.events.length;
        let rejected = false;
        try {
            f.grid.applyRowTransaction({
                update: [{ rowId: f.data[0].id, data: { ...f.data[0], amount: -1 } }],
            });
        } catch {
            rejected = true;
        }
        const after = f.snapshot();
        const currentHistory = f.grid.getHistoryState();
        const eventDelta = f.stats.events.length - events;
        f.grid.setPivot(false);
        return { rejected, before, after, history, currentHistory, eventDelta };
    });
    expect(result.rejected).toBe(true);
    expect(result.after).toEqual(result.before);
    expect(result.currentHistory).toEqual(result.history);
    expect(result.eventDelta).toBe(0);
    await expect(
        page.locator('.grid-row[role=row][data-row-index="0"] .grid-cell[data-column-id=amount]'),
    ).toHaveText('1');
});

test('real keyboard navigation and repeated pivot lifecycles retain bounded pools', async ({
    page,
}) => {
    await page.goto('/pivot.html?initial&pins');
    await expect(page.locator('#status')).toHaveText('ready');
    await page.locator('.grid-row[role=row][data-row-index="0"] .grid-cell').nth(1).click();
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Shift+ArrowRight');
    const input = await page.evaluate(async () => {
        const f = await import('./pivot.ts');
        return { focus: f.grid.getFocusPosition(), selection: f.grid.getSelectionState() };
    });
    expect(input.focus?.kind).toBe('pivotResult');
    expect(input.selection.version).toBe(3);
    const result = await page.evaluate(async () => {
        const f = await import('./pivot.ts');
        const capacities: number[] = [];
        for (let i = 0; i < 10; i++) {
            f.recreate();
            f.grid.expandAllGroups();
            f.grid.collapseAllGroups();
            f.grid.clearPinnedRows();
            f.grid.setPivot(false);
            await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
            capacities.push(document.querySelectorAll('.grid-cell').length);
        }
        return {
            capacities,
            roots: document.querySelectorAll('.grid-container').length,
            pins: f.grid.getPinnedRows('top').length,
            wrong: f.stats.wrongCallbacks,
        };
    });
    expect(new Set(result.capacities).size).toBe(1);
    expect(result.roots).toBe(1);
    expect(result.pins).toBe(0);
    expect(result.wrong).toBe(0);
});

test('pivot result focus paints from an unfocused state and reaches a pinned pivot total', async ({
    page,
}) => {
    await page.goto('/pivot.html?initial&heights&pins');
    await expect(page.locator('#status')).toHaveText('ready');
    await expect(page.locator('.grid-pinned-rows-bottom [role=row]')).toHaveCount(1);
    await expect(page.locator('.grid-focus-active')).toHaveCount(0);
    const focused = await page.evaluate(async () => {
        const f = await import('./pivot.ts');
        const first = f.grid.getDisplayedPivotNode(0)!;
        const colId = f
            .snapshot()
            .columns.columns.find((column) => column.colId.startsWith('["pivotColumn"'))!.colId;
        return f.grid.setFocusedPivotCell({
            row: first.address,
            column: { kind: 'pivotColumn', schemaKey: first.address.key.schemaKey, colId },
        });
    });
    expect(focused).toBe(true);
    // Before the fix hasBodyFocus ignored pivot positions, so no cell was ever painted.
    await expect(page.locator('.grid-body-viewport .grid-focus-active')).toHaveCount(1);
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.evaluate(async () => {
        const f = await import('./pivot.ts');
        const root = document.querySelector<HTMLElement>('.grid-interaction-root')!;
        root.focus();
        const last = f.grid.getPivotCounts()!.pageRows - 1;
        const node = f.grid.getDisplayedPivotNode(last)!;
        const colId = f
            .snapshot()
            .columns.columns.find((column) => column.colId.startsWith('["pivotColumn"'))!.colId;
        f.grid.setFocusedPivotCell({
            row: node.address,
            column: { kind: 'pivotColumn', schemaKey: node.address.key.schemaKey, colId },
        });
    });
    await page.keyboard.press('ArrowDown');
    await expect(page.locator('.grid-pinned-rows-bottom .grid-focus-active')).toHaveCount(1);
    expect(errors).toEqual([]);
});

test('source full-width focus is suspended and restored without becoming pivot content', async ({
    page,
}) => {
    await page.goto('/pivot.html?fullWidth');
    await expect(page.locator('#status')).toHaveText('ready');
    const result = await page.evaluate(async () => {
        const f = await import('./pivot.ts');
        f.grid.setFocusedFullWidthRow({ rowId: 'r0' });
        const original = f.grid.getFocusPosition();
        f.enter();
        const pivotFocus = f.grid.getFocusPosition();
        f.grid.setPivot(false);
        return { original, pivotFocus, restored: f.grid.getFocusPosition() };
    });
    expect(result.original?.kind).toBe('fullWidth');
    expect(result.pivotFocus?.kind).not.toBe('fullWidth');
    expect(result.restored).toEqual(result.original);
    await expect(page.getByText('Source full-width row', { exact: true })).toBeVisible();
});

test('client pivot copies a focused pinned total with or without a body range', async ({
    page,
}) => {
    await page.goto('/pivot.html?pins');
    const result = await page.evaluate(async () => {
        const { grid, enter, snapshot } = await import('./pivot.ts');
        let total: import('../../src').RegionTotalAddress | undefined;
        grid.addEventListener('pinnedRowsChanged', (event) => {
            total = event.pinnedRows.bottom.find((row) => row.kind === 'pinnedTotal');
        });
        enter();
        if (!total) throw new Error('Missing projected grand total');
        const colId = snapshot().columns.columns.find((column) =>
            column.colId.startsWith('["pivotColumn"'),
        )!.colId;
        const row = grid.getDisplayedPivotNode(0)!.address;
        const cell = {
            row,
            column: { kind: 'pivotColumn' as const, schemaKey: row.key.schemaKey, colId },
        };
        const focused = grid.setFocusedRegionCell(total, colId);
        const raw = grid.getClipboardText({ raw: true });
        const formatted = grid.getClipboardText();
        grid.setPivotCellRange(cell, cell);
        const body = grid.getClipboardText({ raw: true });
        const range = grid.getSelectionState();
        grid.setFocusedRegionCell(total, colId);
        const pinnedWithRange = grid.getClipboardText({ raw: true });
        const keptRange = JSON.stringify(grid.getSelectionState()) === JSON.stringify(range);
        return { focused, raw, formatted, body, pinnedWithRange, keptRange };
    });
    expect(result).toEqual({
        focused: true,
        raw: '1770',
        formatted: '$1770',
        body: '550',
        pinnedWithRange: '1770',
        keptRange: true,
    });
});

test('client pivot height reset moves focus off a clipped pinned total', async ({ page }) => {
    await page.goto('/pivot.html?pins');
    const result = await page.evaluate(async () => {
        const f = await import('./pivot.ts');
        let pinnedHeight = 40;
        f.recreate(undefined, {
            variableRowHeights: {
                getHeight: (params) =>
                    params.kind === 'synthetic' && params.region ? pinnedHeight : 39,
            },
        });
        let total: import('../../src').RegionTotalAddress | undefined;
        f.grid.addEventListener('pinnedRowsChanged', (event) => {
            total = event.pinnedRows.bottom.find((row) => row.kind === 'pinnedTotal');
        });
        f.enter();
        if (!total) throw new Error('Missing projected grand total');
        const colId = f
            .snapshot()
            .columns.columns.find((column) => column.colId.startsWith('["pivotColumn"'))!.colId;
        document.querySelector<HTMLElement>('.grid-interaction-root')!.focus();
        const focused = f.grid.setFocusedRegionCell(total, colId);
        const before = f.grid.getClipboardText({ raw: true });
        pinnedHeight = 10_000;
        f.grid.resetRowHeights();
        const after = f.grid.getFocusPosition();
        let copied: string | null;
        try {
            copied = f.grid.getClipboardText({ raw: true });
        } catch (error) {
            copied = String(error);
        }
        return { before, focused, after, copied, colId };
    });
    expect(result.focused).toBe(true);
    expect(result.before).toBe('1770');
    expect(result.after).toMatchObject({
        kind: 'pivotResult',
        cell: { column: { colId: result.colId } },
    });
    expect(result.copied).toBe('550');
    await expect(page.locator('.grid-body-viewport .grid-focus-active')).toHaveCount(1);
});

test('pinned rows replaced in pivot are the rows after the exit', async ({ page }) => {
    await page.goto('/pivot.html?pins');
    const result = await page.evaluate(async () => {
        const f = await import('./pivot.ts');
        const events: string[] = [];
        f.grid.addEventListener('pinnedRowsChanged', () => events.push('pinnedRowsChanged'));
        f.enter();
        const row = { id: 'new', data: { id: 'new', group: 'New', key: 'Q2', amount: 1 } };
        f.grid.setPinnedRows('top', [row]);
        const inPivot = f.grid.getPinnedRows('top').map((pin) => pin.id);
        f.grid.setPivot(false);
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
        return {
            inPivot,
            after: f.grid.getPinnedRows('top').map((pin) => pin.id),
            shown: document.querySelectorAll('.grid-pinned-rows-top [role=row]').length,
        };
    });
    expect(result).toEqual({ inPivot: ['new'], after: ['new'], shown: 1 });
});

test('pinned totals changed in pivot are the totals after the exit', async ({ page }) => {
    await page.goto('/pivot.html?pins');
    const result = await page.evaluate(async () => {
        const f = await import('./pivot.ts');
        const frame = (): Promise<void> =>
            new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
        const bottom = (): number =>
            document.querySelectorAll('.grid-pinned-rows-bottom [role=row]').length;
        f.grid.setHierarchyOptions({
            rowGrouping: { columns: ['group'] },
            valueColumns: [{ colId: 'amount', aggFunc: 'sum' }],
            grandTotal: true,
        });
        await frame();
        const before = bottom();
        f.enter();
        f.grid.setPinnedTotals(false);
        const inPivot = f.grid.getState().pinnedTotals;
        f.grid.setPivot(false);
        await frame();
        return { before, inPivot, after: f.grid.getState().pinnedTotals, shown: bottom() };
    });
    expect(result).toEqual({ before: 1, inPivot: false, after: false, shown: 0 });
});

test('pinned rows replaced in pivot are no row change', async ({ page }) => {
    await page.goto('/pivot.html?pins');
    const result = await page.evaluate(async () => {
        const f = await import('./pivot.ts');
        f.enter();
        const events: string[] = [];
        f.grid.addEventListener('modelUpdated', () => events.push('modelUpdated'));
        f.grid.addEventListener('pinnedRowsChanged', () => events.push('pinnedRowsChanged'));
        const row = { id: 'new', data: { id: 'new', group: 'New', key: 'Q2', amount: 1 } };
        f.grid.setPinnedRows('top', [row]);
        return events;
    });
    // The rows on screen and the pinned rows the events describe are the pivot's.
    expect(result).toEqual([]);
});

async function staleHierarchyCells(page: Page, pins: boolean): Promise<Record<string, number>> {
    await page.goto(pins ? '/pivot.html?pins' : '/pivot.html');
    return page.evaluate(async () => {
        const f = await import('./pivot.ts');
        const frame = (): Promise<void> =>
            new Promise((resolve) =>
                requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
            );
        const stale = (): number =>
            [...document.querySelectorAll<HTMLElement>('#grid .grid-cell')].filter(
                (cell) =>
                    cell.classList.contains('grid-hierarchy-cell') ||
                    cell.style.getPropertyValue('--next-grid-hierarchy-level') !== '',
            ).length;
        f.enter();
        f.grid.expandAllGroups();
        await frame();
        const pivoted = stale();
        f.grid.setPivot(false);
        await frame();
        const unpivoted = stale();
        f.grid.setRowGrouping({ columns: ['group'] });
        f.grid.expandAllGroups();
        await frame();
        const grouped = stale();
        f.grid.setRowGrouping(false);
        await frame();
        return { pivoted, unpivoted, grouped, ungrouped: stale() };
    });
}

for (const pins of [false, true])
    test(`leaving pivot and grouping clears the hierarchy indent from reused cells${pins ? ' with pinned rows' : ''}`, async ({
        page,
    }) => {
        const result = await staleHierarchyCells(page, pins);
        expect(result.pivoted).toBeGreaterThan(0);
        expect(result.grouped).toBeGreaterThan(0);
        expect(result).toMatchObject({ unpivoted: 0, ungrouped: 0 });
    });

test('pivot enters after source grouping was turned off', async ({ page }) => {
    await page.goto('/pivot.html');
    const result = await page.evaluate(async () => {
        const f = await import('./pivot.ts');
        f.grid.setRowGrouping({ columns: ['group'] });
        f.grid.setRowGrouping(false);
        f.enter();
        const enabled = f.grid.getPivotState().enabled;
        f.grid.setPivot(false);
        return { enabled, mode: f.grid.getState().hierarchy?.mode ?? 'flat' };
    });
    expect(result).toEqual({ enabled: true, mode: 'flat' });
});
