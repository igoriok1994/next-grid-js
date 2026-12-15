import { expect, test } from '@playwright/test';

test('zero-height constructor is provisional and first reveal degrades/recover pins without authored mutation', async ({
    page,
}) => {
    await page.goto('/pinned-grid.html');
    expect(
        await page.evaluate(() => {
            const host = document.querySelector<HTMLElement>('#grid')!;
            host.style.width = '220px';
            host.style.height = '0px';
            return window.nextGridPinnedFixture.create({ pinned: true, groups: true });
        }),
    ).toBeNull();
    await expect(
        page.locator('.grid-cell[data-column-id], .grid-header-cell[data-column-id]'),
    ).toHaveCount(0);
    const state = await page.evaluate(() => window.nextGridPinnedFixture.grid.getColumnState());
    await page.evaluate(() => {
        document.querySelector<HTMLElement>('#grid')!.style.height = '500px';
    });
    await expect(
        page.getByRole('button', { name: 'Unpin all columns', exact: true }),
    ).toBeVisible();
    expect(await page.evaluate(() => window.nextGridPinnedFixture.grid.getColumnState())).toEqual(
        state,
    );
    await page.getByRole('button', { name: 'Unpin all columns', exact: true }).press('Enter');
    await expect(page.getByRole('button', { name: 'Unpin all columns', exact: true })).toBeHidden();
    expect(
        await page.evaluate(() =>
            window.nextGridPinnedFixture.grid
                .getColumnState()
                .columns.every((column) => column.pinned === null),
        ),
    ).toBe(true);
    await expect(
        page.locator('.grid-body-center-content .grid-cell[data-column-id="c0"]'),
    ).not.toHaveCount(0);
    await expect(
        page.locator('[data-grid-geometry-probe], [data-grid-presentation-probe]'),
    ).toHaveCount(0);
});

test.beforeEach(async ({ page }) => {
    await page.goto('/pinned-grid.html');
    await expect(page.locator('.grid-cell:visible').first()).toHaveText(/\d+:c\d+/);
});

test('foreign-document pinned controls use the host realm and release their DOM', async ({
    page,
}) => {
    expect(
        await page.evaluate(() =>
            window.nextGridPinnedFixture.create({ foreign: true, pinned: true }),
        ),
    ).toBeNull();
    const frame = page.frameLocator('#foreign-grid');
    const header = frame.locator('.grid-header-cell[data-column-id="c0"]');
    await expect(header).toBeVisible();
    await header.locator('.grid-header-label').click();
    await expect(header).toHaveAttribute('data-sort-direction', 'asc');
    const resize = frame.getByRole('separator', { name: 'Resize Column 0', exact: true });
    await resize.focus();
    await resize.press('ArrowRight');
    await expect
        .poll(() =>
            page.evaluate(
                () => window.nextGridPinnedFixture.grid.getColumnState().columns[0].width,
            ),
        )
        .toBe(110);
    expect(
        await frame.locator('.grid-container').evaluate((root) => {
            // Header icons are SVG; every node, HTML or SVG, must come from the host realm.
            const view = root.ownerDocument.defaultView!;
            return [root, ...root.querySelectorAll('*')].every(
                (node) => node instanceof view.HTMLElement || node instanceof view.SVGElement,
            );
        }),
    ).toBe(true);
    await page.evaluate(() => window.nextGridPinnedFixture.grid.destroy());
    await expect(frame.locator('.grid-container')).toHaveCount(0);
});

for (const direction of ['ltr', 'rtl'] as const) {
    test(`all pinned wrappers forward wheel modes through one owner (${direction})`, async ({
        page,
    }) => {
        expect(
            await page.evaluate(
                (direction) => window.nextGridPinnedFixture.create({ pinned: true, direction }),
                direction,
            ),
        ).toBeNull();
        const results = await page.evaluate(async () => {
            const f = window.nextGridPinnedFixture;
            const coordinator = Reflect.get(f.grid, 'surfaceCoordinator') as {
                writeOffsets(x: number, y: number): void;
                getViewportSnapshot(): {
                    scrollLeft: number;
                    scrollTop: number;
                    width: number;
                    height: number;
                };
                getGeometry(): { maxScrollX: number };
                getNativeOffsets(): { scrollLeft: number; scrollTop: number };
            };
            const viewport = document.querySelector<HTMLElement>('.grid-body-viewport')!;
            const rowHeight = document
                .querySelector<HTMLElement>('.grid-row[role="row"]')!
                .getBoundingClientRect().height;
            const settle = async (): Promise<void> => {
                for (let i = 0; i < 4; i++)
                    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
            };
            const results: boolean[] = [];
            const writePhysical = (x: number, y: number): void =>
                coordinator.writeOffsets(
                    document.querySelector<HTMLElement>('.grid-container')!.dir === 'rtl'
                        ? coordinator.getGeometry().maxScrollX - x
                        : x,
                    y,
                );
            for (const selector of [
                '.grid-body-pinned-left',
                '.grid-body-pinned-right',
                '.grid-header-pinned-left',
                '.grid-header-pinned-right',
            ]) {
                const surface = document.querySelector<HTMLElement>(selector)!;
                for (const deltaMode of [0, 1, 2]) {
                    writePhysical(100, 100);
                    await settle();
                    const before = coordinator.getNativeOffsets();
                    const bounds = coordinator.getViewportSnapshot();
                    const event = new WheelEvent('wheel', {
                        bubbles: true,
                        cancelable: true,
                        deltaMode,
                        deltaX: 1,
                        deltaY: 1,
                    });
                    surface.dispatchEvent(event);
                    const after = coordinator.getNativeOffsets();
                    results.push(
                        event.defaultPrevented &&
                            Math.abs(
                                after.scrollLeft -
                                    before.scrollLeft -
                                    (deltaMode === 2
                                        ? bounds.width
                                        : deltaMode === 1
                                          ? rowHeight
                                          : 1),
                            ) <= 1 &&
                            Math.abs(
                                after.scrollTop -
                                    before.scrollTop -
                                    (deltaMode === 2
                                        ? bounds.height
                                        : deltaMode === 1
                                          ? rowHeight
                                          : 1),
                            ) <= 1,
                    );
                    await settle();
                    const frames = f.frames.length;
                    viewport.dispatchEvent(new Event('scroll'));
                    await settle();
                    results.push(f.frames.length === frames);
                }
                for (const modifier of ['ctrlKey', 'metaKey']) {
                    const before = coordinator.getViewportSnapshot();
                    const event = new WheelEvent('wheel', {
                        bubbles: true,
                        cancelable: true,
                        deltaY: 100,
                        [modifier]: true,
                    });
                    surface.dispatchEvent(event);
                    results.push(
                        !event.defaultPrevented &&
                            coordinator.getViewportSnapshot().scrollTop === before.scrollTop,
                    );
                }
                const maxY = viewport.scrollHeight - viewport.clientHeight;
                writePhysical(100, maxY);
                const diagonal = new WheelEvent('wheel', {
                    bubbles: true,
                    cancelable: true,
                    deltaX: 10,
                    deltaY: 10,
                });
                surface.dispatchEvent(diagonal);
                results.push(
                    diagonal.defaultPrevented &&
                        coordinator.getNativeOffsets().scrollLeft === 110 &&
                        coordinator.getNativeOffsets().scrollTop === maxY,
                );
                writePhysical(coordinator.getGeometry().maxScrollX, maxY);
                const boundary = new WheelEvent('wheel', {
                    bubbles: true,
                    cancelable: true,
                    deltaX: 10,
                    deltaY: 10,
                });
                surface.dispatchEvent(boundary);
                results.push(!boundary.defaultPrevented);
            }
            return results;
        });
        expect(results).toHaveLength(40);
        expect(results).toEqual(Array.from({ length: 40 }, () => true));
    });
}

test('pinned sizing and visibility failures reject atomically and remove measurement DOM', async ({
    page,
}) => {
    expect(
        await page.evaluate(() =>
            window.nextGridPinnedFixture.create({ pinned: true, longHeader: true }),
        ),
    ).toBeNull();
    const results = await page.evaluate(() => {
        const f = window.nextGridPinnedFixture;
        const pipeline = Reflect.get(f.grid, 'commandPipeline') as {
            getVersions(): unknown;
            getRowModel(): object;
        };
        const reject = (action: () => void, pattern: RegExp): boolean => {
            const state = JSON.stringify(f.grid.getState());
            const versions = JSON.stringify(pipeline.getVersions());
            const row = pipeline.getRowModel();
            const mapping = Reflect.get(row, 'displayMapping');
            const dom = document.querySelector('.grid-container')!.innerHTML;
            f.clear();
            let error = '';
            try {
                action();
            } catch (cause) {
                error = cause instanceof Error ? cause.message : String(cause);
            }
            return (
                pattern.test(error) &&
                state === JSON.stringify(f.grid.getState()) &&
                versions === JSON.stringify(pipeline.getVersions()) &&
                row === pipeline.getRowModel() &&
                mapping === Reflect.get(row, 'displayMapping') &&
                dom === document.querySelector('.grid-container')!.innerHTML &&
                f.trace.length === 0 &&
                document.querySelectorAll(
                    '.grid-column-measurement, [data-grid-presentation-probe], [data-grid-geometry-probe]',
                ).length === 0
            );
        };
        const results = [
            reject(() => f.grid.setColumnWidth('c0', 900), /pin.*budget/i),
            reject(() => f.grid.autoSizeColumns(['c0']), /pin.*budget/i),
            reject(() => f.grid.sizeColumnsToFit(['c0']), /visible and unpinned/i),
        ];
        f.grid.applyColumnStatePatch({
            version: 1,
            columns: [{ colId: 'c1', pinned: 'start', isVisible: false, width: 800 }],
        });
        results.push(reject(() => f.grid.setColumnVisibility('c1', true), /pin.*budget/i));
        f.grid.applyColumnStatePatch({
            version: 1,
            columns: [
                { colId: 'c1', isVisible: true, width: 100 },
                { colId: 'c0', pinned: null },
            ],
        });
        results.push(
            f.grid.getColumnState().columns[1].isVisible &&
                f.grid.getColumnState().columns[0].pinned === null,
        );
        return results;
    });
    expect(results).toEqual([true, true, true, true, true]);
    expect(
        await page.evaluate(() => {
            const f = window.nextGridPinnedFixture;
            if (f.create({ pinned: true }) !== null) return false;
            f.grid.setColumnWidth('c0', 500);
            f.grid.setColumnFlex('c0', 1);
            const pipeline = Reflect.get(f.grid, 'commandPipeline') as { getRowModel(): object };
            const model = pipeline.getRowModel();
            const mapping = Reflect.get(model, 'displayMapping');
            f.clear();
            f.grid.autoSizeColumns(['c0']);
            const column = f.grid.getColumnState().columns[0];
            return (
                column.pinned === 'start' &&
                column.flex === null &&
                column.width >= 40 &&
                column.width < 500 &&
                f.calls === 200 &&
                pipeline.getRowModel() === model &&
                Reflect.get(model, 'displayMapping') === mapping &&
                document.querySelectorAll('.grid-column-measurement').length === 0
            );
        }),
    ).toBe(true);
});

test('pinned mixed restore, page window, refresh and empty views share row mapping and final geometry', async ({
    page,
}) => {
    expect(
        await page.evaluate(() => window.nextGridPinnedFixture.create({ pinned: true })),
    ).toBeNull();
    const result = await page.evaluate(async () => {
        const f = window.nextGridPinnedFixture;
        const rows = Array.from({ length: 1000 }, (_, index) => ({ index, value: 1000 - index }));
        f.grid.setRowData(rows);
        const settle = async (): Promise<void> => {
            for (let i = 0; i < 4; i++)
                await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
        };
        await settle();
        const pipeline = Reflect.get(f.grid, 'commandPipeline') as {
            getRowModel(): {
                getRow(index: number): object | undefined;
                getTotalRowCount(): number;
            };
        };
        f.clear();
        f.grid.applyState({
            version: 2,
            columns: {
                ...f.grid.getColumnState(),
                columns: f.grid.getColumnState().columns.map((column) => ({
                    ...column,
                    width: 110,
                    isVisible: column.colId !== 'c1',
                })),
            },
            sort: [{ colId: 'c0', direction: 'asc' }],
            filters: { c0: { type: 'number', operator: 'lessThanOrEqual', value: 20 } },
            pagination: { enabled: true, page: 1, pageSize: 5 },
        });
        const mixedTrace = [...f.trace];
        await settle();
        const model = pipeline.getRowModel();
        const mapping = Reflect.get(model, 'displayMapping');
        const text = (id: string): string | null =>
            document.querySelector(`.grid-row[data-row-index="0"] [data-column-id="${id}"]`)
                ?.textContent ?? null;
        const first = [text('c0'), text('c99')];
        const sourceIdentity = model.getRow(0) === rows[994];
        f.clear();
        f.grid.setPaginationState({ enabled: true, page: 3, pageSize: 5 });
        const pageTrace = [...f.trace];
        await settle();
        const sameMapping = Reflect.get(pipeline.getRowModel(), 'displayMapping') === mapping;
        const lastPage = [text('c0'), text('c99')];
        rows[999].value = 200;
        f.grid.refreshRows();
        await settle();
        const refreshed = pipeline.getRowModel().getTotalRowCount() === 19;
        f.grid.setFilterModel({ c0: { type: 'number', operator: 'equals', value: 0 } });
        await settle();
        const noMatch = document
            .querySelector('.grid-overlay-wrapper')
            ?.getAttribute('data-overlay-state');
        f.grid.setRowData([]);
        await settle();
        const empty = document
            .querySelector('.grid-overlay-wrapper')
            ?.getAttribute('data-overlay-state');
        const viewport = document.querySelector<HTMLElement>('.grid-body-viewport')!;
        const finalGeometry =
            viewport.clientHeight > 0 &&
            viewport.scrollTop === 0 &&
            document.querySelectorAll('.grid-row[role="row"]:not([style*="display: none"])')
                .length === 0;
        return {
            mixedTrace,
            pageTrace,
            first,
            sourceIdentity,
            sameMapping: mapping !== null && sameMapping,
            lastPage,
            refreshed,
            noMatch,
            empty,
            finalGeometry,
            probes: document.querySelectorAll(
                '[data-grid-presentation-probe], [data-grid-geometry-probe]',
            ).length,
        };
    });
    expect(result).toEqual({
        mixedTrace: ['column', 'state', 'model'],
        pageTrace: ['state', 'model'],
        first: ['994:c0', '994:c99'],
        sourceIdentity: true,
        sameMapping: true,
        lastPage: ['984:c0', '984:c99'],
        refreshed: true,
        noMatch: 'noMatch',
        empty: 'empty',
        finalGeometry: true,
        probes: 0,
    });
});

for (const direction of ['ltr', 'rtl'] as const) {
    test(`pinned pointer reorder stays in its surface without native autoscroll (${direction})`, async ({
        page,
    }) => {
        expect(
            await page.evaluate(
                (direction) => window.nextGridPinnedFixture.create({ pinned: true, direction }),
                direction,
            ),
        ).toBeNull();
        await page.evaluate(() =>
            window.nextGridPinnedFixture.grid.applyColumnStatePatch({
                version: 1,
                columns: [{ colId: 'c1', pinned: 'start' }],
            }),
        );
        const source = page.getByRole('button', { name: 'Move Column 0', exact: true });
        const from = await source.boundingBox();
        const to = await page
            .locator('.grid-header-pinned-left [data-column-id="c1"]')
            .boundingBox();
        if (!from || !to) throw new Error('Pinned reorder anchors missing');
        const beforeScroll = await page
            .locator('.grid-body-viewport')
            .evaluate((node) => node.scrollLeft);
        await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
        await page.mouse.down();
        await page.mouse.move(
            direction === 'ltr' ? to.x + to.width - 10 : to.x + 10,
            from.y + from.height / 2,
        );
        await expect(page.locator('.grid-column-drop-indicator')).toBeVisible();
        await page.mouse.up();
        await expect
            .poll(() =>
                page.evaluate(() =>
                    window.nextGridPinnedFixture.grid
                        .getColumnState()
                        .columns.slice(0, 2)
                        .map((column) => column.colId),
                ),
            )
            .toEqual(['c1', 'c0']);
        expect(await page.locator('.grid-body-viewport').evaluate((node) => node.scrollLeft)).toBe(
            beforeScroll,
        );
        expect(
            await page.evaluate(() =>
                window.nextGridPinnedFixture.grid
                    .getColumnState()
                    .columns.filter((column) => column.colId === 'c0' || column.colId === 'c1')
                    .every((column) => column.pinned === 'start'),
            ),
        ).toBe(true);
    });
}

test('RTL keyboard reorder uses visual arrow direction and retains pin state', async ({ page }) => {
    expect(
        await page.evaluate(() =>
            window.nextGridPinnedFixture.create({ pinned: true, direction: 'rtl' }),
        ),
    ).toBeNull();
    await page.evaluate(() =>
        window.nextGridPinnedFixture.grid.applyColumnStatePatch({
            version: 1,
            columns: [{ colId: 'c1', pinned: 'start' }],
        }),
    );
    const handle = page.getByRole('button', { name: 'Move Column 0', exact: true });
    await handle.press('ArrowLeft');
    await expect
        .poll(() =>
            page.evaluate(() =>
                window.nextGridPinnedFixture.grid
                    .getColumnState()
                    .columns.slice(0, 2)
                    .map((column) => column.colId),
            ),
        )
        .toEqual(['c1', 'c0']);
    await handle.press('ArrowRight');
    await expect
        .poll(() =>
            page.evaluate(() =>
                window.nextGridPinnedFixture.grid
                    .getColumnState()
                    .columns.slice(0, 2)
                    .map((column) => column.colId),
            ),
        )
        .toEqual(['c0', 'c1']);
    expect(
        await page.evaluate(
            () => window.nextGridPinnedFixture.grid.getColumnState().columns[0].pinned,
        ),
    ).toBe('start');
});

test('header offset diagnostics count horizontal writes but not vertical-only frames', async ({
    page,
}) => {
    await page.evaluate(() => {
        window.nextGridPinnedFixture.clear();
        document.querySelector<HTMLElement>('.grid-body-viewport')!.scrollLeft = 120;
    });
    await expect
        .poll(() =>
            page.evaluate(() =>
                window.nextGridPinnedFixture.frames.reduce(
                    (sum, frame) => sum + frame.writes.headerOffset,
                    0,
                ),
            ),
        )
        .toBeGreaterThan(0);
    await page.evaluate(() => {
        window.nextGridPinnedFixture.clear();
        document.querySelector<HTMLElement>('.grid-body-viewport')!.scrollTop = 100;
    });
    await expect
        .poll(() => page.evaluate(() => window.nextGridPinnedFixture.frames.length))
        .toBeGreaterThan(0);
    expect(
        await page.evaluate(() =>
            window.nextGridPinnedFixture.frames.every((frame) => frame.writes.headerOffset === 0),
        ),
    ).toBe(true);
});

test('production pins share row identity and keep the native scrollbar at the outer edge', async ({
    page,
}) => {
    expect(
        await page.evaluate(() => window.nextGridPinnedFixture.create({ pinned: true })),
    ).toBeNull();
    await expect(
        page.locator(
            '.grid-body-pinned-right .grid-row[data-row-index="0"] [data-column-id="c99"]',
        ),
    ).toHaveText('0:c99');
    const result = await page.evaluate(() => {
        const body = document.querySelector<HTMLElement>('.grid-body')!;
        const viewport = document.querySelector<HTMLElement>('.grid-body-viewport')!;
        const end = document.querySelector<HTMLElement>('.grid-body-pinned-right')!;
        const owners = [
            ...document.querySelectorAll<HTMLElement>('.grid-body-center-content [role="row"]'),
        ].filter((row) => row.style.display !== 'none');
        return {
            right: body.getBoundingClientRect().right - viewport.getBoundingClientRect().right,
            lane: viewport.getBoundingClientRect().right - end.getBoundingClientRect().right,
            ownership:
                owners.length > 0 &&
                owners.every((row) =>
                    (row.getAttribute('aria-owns') ?? '')
                        .split(' ')
                        .every(
                            (id) =>
                                document.getElementById(id)?.getAttribute('role') === 'gridcell',
                        ),
                ),
            nativeOwners: [...document.querySelectorAll<HTMLElement>('.grid-container *')].filter(
                (node) => getComputedStyle(node).overflowY === 'scroll',
            ).length,
        };
    });
    expect(result.right).toBe(0);
    expect(result.lane).toBeGreaterThan(0);
    expect(result.ownership).toBe(true);
    expect(result.nativeOwners).toBe(1);
    await expect(
        page.locator('.grid-fake-scroll-horizontal, .grid-fake-scroll-vertical'),
    ).toHaveCount(0);
});

test('pin and unpin retain visible cell/control identity without reformatting', async ({
    page,
}) => {
    const result = await page.evaluate(async () => {
        const f = window.nextGridPinnedFixture;
        const cell = document.querySelector<HTMLElement>(
            '.grid-row[data-row-index="0"] [data-column-id="c0"]',
        )!;
        const handle = document.querySelector<HTMLElement>(
            '.grid-header-cell[data-column-id="c0"] .grid-column-reorder-handle',
        )!;
        const frame = (): Promise<void> =>
            new Promise((resolve) =>
                requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
            );
        f.clear();
        f.grid.applyColumnStatePatch({
            version: 1,
            columns: [
                { colId: 'c0', pinned: 'start' },
                { colId: 'c1', pinned: 'end' },
            ],
        });
        await frame();
        const pinned =
            cell.closest('.grid-body-pinned-left') !== null &&
            handle.closest('.grid-header-pinned-left') !== null;
        const pinCalls = f.calls;
        f.clear();
        f.grid.applyColumnStatePatch({
            version: 1,
            columns: [
                { colId: 'c0', pinned: null },
                { colId: 'c1', pinned: null },
            ],
        });
        await frame();
        return {
            pinned,
            pinCalls,
            unpinCalls: f.calls,
            cellRetained:
                cell ===
                document.querySelector(
                    '.grid-body-center-content .grid-row[data-row-index="0"] [data-column-id="c0"]',
                ),
            handleRetained:
                handle ===
                document.querySelector(
                    '.grid-header-content [data-column-id="c0"] .grid-column-reorder-handle',
                ),
            trace: f.trace,
        };
    });
    expect(result).toEqual({
        pinned: true,
        pinCalls: 0,
        unpinCalls: 0,
        cellRetained: true,
        handleRetained: true,
        trace: ['column', 'state'],
    });
});

for (const direction of ['ltr', 'rtl'] as const) {
    test(`production lazy final row and center column align with both pins (${direction})`, async ({
        page,
    }) => {
        expect(
            await page.evaluate(
                (direction) =>
                    window.nextGridPinnedFixture.create({ pinned: true, lazy: true, direction }),
                direction,
            ),
        ).toBeNull();
        await page.evaluate((direction) => {
            const viewport = document.querySelector<HTMLElement>('.grid-body-viewport')!;
            viewport.scrollTop = viewport.scrollHeight;
            viewport.scrollLeft = direction === 'rtl' ? 0 : viewport.scrollWidth;
        }, direction);
        const end = page.locator(
            '.grid-body-pinned-right .grid-row[data-row-index="999999"] [data-column-id="c99"]',
        );
        await expect(end).toHaveText('999999:c99');
        const last = page.locator(
            '.grid-body-center-content .grid-row[data-row-index="999999"] [data-column-id="c98"]',
        );
        await expect(last).toHaveText('999999:c98');
        const cell = await last.boundingBox();
        const header = await page
            .locator('.grid-header-content [data-column-id="c98"]')
            .boundingBox();
        if (!cell || !header) throw new Error('Final center geometry missing');
        await expect(page.locator('.grid-header-viewport')).toHaveCSS('direction', 'ltr', {
            timeout: 1000,
        });
        expect(Math.abs(cell.x - header.x)).toBeLessThanOrEqual(1);
        const bounds = await page.locator('.grid-header-viewport').boundingBox();
        if (!bounds) throw new Error('Missing center clip');
        expect(cell.x).toBeGreaterThanOrEqual(bounds.x - 1);
        expect(cell.x + cell.width).toBeLessThanOrEqual(bounds.x + bounds.width + 1);
        expect(await page.locator('.grid-row').count()).toBeLessThan(150);
        expect(
            await page
                .locator('[data-grid-geometry-probe], [data-grid-presentation-probe]')
                .count(),
        ).toBe(0);
    });
}

for (const direction of ['ltr', 'rtl'] as const) {
    for (const hidden of [false, true]) {
        test(`external ${hidden ? 'hidden reveal' : 'shrink'} preserves pins with keyboard recovery (${direction})`, async ({
            page,
        }) => {
            await page.evaluate((hidden) => {
                document.querySelector<HTMLElement>('#grid')!.style.display = hidden ? 'none' : '';
            }, hidden);
            expect(
                await page.evaluate(
                    (direction) => window.nextGridPinnedFixture.create({ pinned: true, direction }),
                    direction,
                ),
            ).toBeNull();
            await page.evaluate(async () => {
                for (let i = 0; i < 4; i++)
                    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
                window.nextGridPinnedFixture.clear();
            });
            await page.evaluate(() => {
                const host = document.querySelector<HTMLElement>('#grid')!;
                host.style.width = '140px';
                host.style.display = '';
            });
            const recovery = page.getByRole('button', { name: 'Unpin all columns', exact: true });
            await expect(recovery).toBeVisible();
            expect(await page.evaluate(() => [...window.nextGridPinnedFixture.trace])).toEqual([]);
            await expect(page.locator('.grid-header-viewport')).toHaveCSS('width', '0px');
            expect(
                await page.evaluate(
                    () =>
                        window.nextGridPinnedFixture.grid
                            .getColumnState()
                            .columns.filter((column) => column.pinned).length,
                ),
            ).toBe(2);
            await recovery.press('Enter');
            await expect(recovery).toBeHidden();
            expect(
                await page.evaluate(() =>
                    window.nextGridPinnedFixture.grid
                        .getColumnState()
                        .columns.every((column) => column.pinned === null),
                ),
            ).toBe(true);
            await expect(page.locator('.grid-cell:visible').first()).toHaveText(/\d+:c\d+/);
        });
    }
}

test('late future-metric failure leaves live DOM, mapping, versions, scroll and events untouched', async ({
    page,
}) => {
    const result = await page.evaluate(() => {
        const f = window.nextGridPinnedFixture;
        const pipeline = Reflect.get(f.grid, 'commandPipeline') as {
            getVersions(): unknown;
            getRowModel(): object;
        };
        const model = pipeline.getRowModel();
        const mapping = Reflect.get(model, 'displayMapping') as unknown;
        const state = JSON.stringify(f.grid.getState());
        const versions = JSON.stringify(pipeline.getVersions());
        const root = document.querySelector<HTMLElement>('.grid-container')!;
        const dom = root.innerHTML;
        const viewport = document.querySelector<HTMLElement>('.grid-body-viewport')!;
        const offsets = [viewport.scrollLeft, viewport.scrollTop];
        const descriptor = Object.getOwnPropertyDescriptor(Element.prototype, 'clientHeight')!;
        f.clear();
        Object.defineProperty(Element.prototype, 'clientHeight', {
            ...descriptor,
            get(this: Element): number {
                if (this.closest('[data-grid-presentation-probe]'))
                    throw new Error('Injected future metric failure');
                return descriptor.get!.call(this) as number;
            },
        });
        let error = '';
        try {
            f.grid.applyState({
                version: 2,
                columns: {
                    ...f.grid.getColumnState(),
                    columns: f.grid.getColumnState().columns.map((column) => ({
                        ...column,
                        width: 110,
                        pinned: column.colId === 'c0' ? 'start' : null,
                    })),
                },
                sort: [{ colId: 'c0', direction: 'asc' }],
                pagination: { enabled: true, page: 0, pageSize: 10 },
            });
        } catch (cause) {
            error = cause instanceof Error ? cause.message : String(cause);
        } finally {
            Object.defineProperty(Element.prototype, 'clientHeight', descriptor);
        }
        return {
            error,
            state: state === JSON.stringify(f.grid.getState()),
            versions: versions === JSON.stringify(pipeline.getVersions()),
            mapping:
                model === pipeline.getRowModel() &&
                mapping === Reflect.get(model, 'displayMapping'),
            dom: dom === root.innerHTML,
            offsets: offsets[0] === viewport.scrollLeft && offsets[1] === viewport.scrollTop,
            trace: f.trace,
            probes: document.querySelectorAll(
                '[data-grid-geometry-probe], [data-grid-presentation-probe]',
            ).length,
        };
    });
    expect(result).toEqual({
        error: 'Injected future metric failure',
        state: true,
        versions: true,
        mapping: true,
        dom: true,
        offsets: true,
        trace: [],
        probes: 0,
    });
});

test('rejected measured construction releases its permanent shell and probe before callbacks', async ({
    page,
}) => {
    const result = await page.evaluate(() => {
        const descriptor = Object.getOwnPropertyDescriptor(Element.prototype, 'clientHeight')!;
        Object.defineProperty(Element.prototype, 'clientHeight', {
            ...descriptor,
            get(this: Element): number {
                if (this.closest('[data-grid-presentation-probe]'))
                    throw new Error('Injected constructor metric failure');
                return descriptor.get!.call(this) as number;
            },
        });
        let error: string | null;
        try {
            error = window.nextGridPinnedFixture.create({ pinned: true });
        } finally {
            Object.defineProperty(Element.prototype, 'clientHeight', descriptor);
        }
        return {
            error,
            children: document.querySelector('#grid')!.childElementCount,
            calls: window.nextGridPinnedFixture.calls,
            probes: document.querySelectorAll(
                '[data-grid-presentation-probe], [data-grid-geometry-probe]',
            ).length,
        };
    });
    expect(result).toEqual({
        error: 'Injected constructor metric failure',
        children: 0,
        calls: 0,
        probes: 0,
    });
    expect(
        await page.evaluate(() => window.nextGridPinnedFixture.create({ pinned: true })),
    ).toBeNull();
    await expect(page.locator('.grid-body-pinned-right [data-column-id="c99"]').first()).toHaveText(
        /\d+:c99/,
    );
});

test('real wheel over a pinned boundary scrolls the parent page', async ({ page }) => {
    expect(
        await page.evaluate(() => window.nextGridPinnedFixture.create({ pinned: true })),
    ).toBeNull();
    await page.evaluate(() => {
        document.body.style.minHeight = '2500px';
        const viewport = document.querySelector<HTMLElement>('.grid-body-viewport')!;
        viewport.scrollTop = viewport.scrollHeight;
        window.scrollTo(0, 0);
    });
    await expect(
        page.locator(
            '.grid-body-pinned-right .grid-row[data-row-index="999"] [data-column-id="c99"]',
        ),
    ).toHaveText('999:c99');
    const box = await page.locator('.grid-body-pinned-right').boundingBox();
    if (!box) throw new Error('Missing pinned boundary');
    await page.mouse.move(box.x + box.width / 2, box.y + 100);
    await page.mouse.wheel(0, 220);
    await expect
        .poll(() => page.evaluate(() => window.scrollY), { timeout: 5000 })
        .toBeGreaterThan(0);
});

test('steady production scrolling creates no DOM nodes or measurement shells', async ({ page }) => {
    expect(
        await page.evaluate(() => window.nextGridPinnedFixture.create({ pinned: true })),
    ).toBeNull();
    const result = await page.evaluate(async () => {
        const viewport = document.querySelector<HTMLElement>('.grid-body-viewport')!;
        const original = Document.prototype.createElement;
        let created = 0;
        Document.prototype.createElement = function (
            tagName: string,
            options?: ElementCreationOptions,
        ): HTMLElement {
            created++;
            return original.call(this, tagName, options);
        };
        try {
            for (let index = 1; index <= 8; index++) {
                viewport.scrollTop = index * 200;
                viewport.scrollLeft = index * 100;
                await new Promise<void>((resolve) =>
                    requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
                );
            }
            return {
                created,
                probes: document.querySelectorAll(
                    '[data-grid-geometry-probe], [data-grid-presentation-probe]',
                ).length,
            };
        } finally {
            Document.prototype.createElement = original;
        }
    });
    expect(result).toEqual({ created: 0, probes: 0 });
});

test('controlled production continuation uses the grid frame, cancels and releases retained input nodes', async ({
    page,
}) => {
    expect(
        await page.evaluate(() => window.nextGridPinnedFixture.create({ pinned: true })),
    ).toBeNull();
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
        Reflect.set(window, 'productionTouch', fire);
        fire('touchstart', 300);
    });
    await page.clock.runFor(20);
    await page.evaluate(() => {
        const fire = Reflect.get(window, 'productionTouch') as (type: string, y?: number) => void;
        fire('touchmove', 260);
        fire('touchend');
    });
    const released = await page.locator('.grid-body-viewport').evaluate((node) => node.scrollTop);
    await page.clock.runFor(64);
    expect(
        await page.locator('.grid-body-viewport').evaluate((node) => node.scrollTop),
    ).toBeGreaterThan(released);
    await page.evaluate(() =>
        document.body.dispatchEvent(new WheelEvent('wheel', { bubbles: true, ctrlKey: true })),
    );
    await page.clock.runFor(32);
    const stopped = await page.locator('.grid-body-viewport').evaluate((node) => node.scrollTop);
    await page.clock.runFor(2000);
    expect(await page.locator('.grid-body-viewport').evaluate((node) => node.scrollTop)).toBe(
        stopped,
    );
    await page.evaluate(() => {
        const f = window.nextGridPinnedFixture;
        f.grid.destroy();
        f.clear();
        const fire = Reflect.get(window, 'productionTouch') as (type: string, y?: number) => void;
        fire('touchstart', 300);
        fire('touchmove', 200);
        fire('touchend');
    });
    await page.clock.runFor(2000);
    expect(await page.evaluate(() => window.nextGridPinnedFixture.frames.length)).toBe(0);
    await expect(page.locator('#grid *')).toHaveCount(0);
});

test('forwarded pinned touch starts from live native offsets while a scroll event is pending', async ({
    page,
}) => {
    expect(
        await page.evaluate(() => window.nextGridPinnedFixture.create({ pinned: true })),
    ).toBeNull();
    const viewport = page.locator('.grid-body-viewport');
    const result = await viewport.evaluate((node) => {
        const target = node.parentElement!.querySelector<HTMLElement>('.grid-body-pinned-left')!;
        const fire = (type: string, y?: number): void => {
            const point = { identifier: 7, clientX: 50, clientY: y ?? 200 };
            const event = new Event(type, { bubbles: true, cancelable: true });
            Object.defineProperty(event, 'touches', { value: y === undefined ? [] : [point] });
            Object.defineProperty(event, 'changedTouches', { value: [point] });
            target.dispatchEvent(event);
        };
        // The horizontal write's scroll event has not been delivered when the touch moves.
        node.scrollLeft = node.scrollWidth;
        const nativeLeft = node.scrollLeft;
        fire('touchstart', 300);
        fire('touchmove', 240);
        fire('touchend');
        return { nativeLeft, left: node.scrollLeft, top: node.scrollTop };
    });
    expect(result.nativeLeft).toBeGreaterThan(0);
    expect(result).toEqual({ nativeLeft: result.nativeLeft, left: result.nativeLeft, top: 60 });
    await viewport.evaluate(
        () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    );
    expect(await viewport.evaluate((node) => node.scrollLeft)).toBe(result.nativeLeft);
});

test('pin-disabled grids own no document input hooks; pin transitions and destroy release them', async ({
    page,
}) => {
    const result = await page.evaluate(async () => {
        window.nextGridPinnedFixture.grid.destroy();
        const listeners = new Map<string, Set<EventListenerOrEventListenerObject>>();
        const add = document.addEventListener;
        const remove = document.removeEventListener;
        document.addEventListener = function (
            type: string,
            listener: EventListenerOrEventListenerObject,
            options?: boolean | AddEventListenerOptions,
        ): void {
            if (['wheel', 'touchstart', 'touchcancel'].includes(type)) {
                if (!listeners.has(type)) listeners.set(type, new Set());
                listeners.get(type)!.add(listener);
            }
            add.call(this, type, listener, options);
        };
        document.removeEventListener = function (
            type: string,
            listener: EventListenerOrEventListenerObject,
            options?: boolean | EventListenerOptions,
        ): void {
            listeners.get(type)?.delete(listener);
            remove.call(this, type, listener, options);
        };
        const count = (): number => [...listeners.values()].reduce((sum, set) => sum + set.size, 0);
        const frame = (): Promise<void> =>
            new Promise((resolve) =>
                requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
            );
        try {
            const f = window.nextGridPinnedFixture;
            const error = f.create();
            const disabled = count();
            f.grid.applyColumnStatePatch({
                version: 1,
                columns: [{ colId: 'c0', pinned: 'start' }],
            });
            await frame();
            const enabled = count();
            f.grid.applyColumnStatePatch({ version: 1, columns: [{ colId: 'c0', pinned: null }] });
            await frame();
            const unpinned = count();
            f.grid.applyColumnStatePatch({
                version: 1,
                columns: [{ colId: 'c0', pinned: 'start' }],
            });
            await frame();
            f.grid.destroy();
            return { error, disabled, enabled, unpinned, destroyed: count() };
        } finally {
            document.addEventListener = add;
            document.removeEventListener = remove;
        }
    });
    expect(result).toEqual({ error: null, disabled: 0, enabled: 3, unpinned: 0, destroyed: 0 });
});

test('production continuation cancels on input, external scroll and committed model transitions', async ({
    page,
}) => {
    await page.clock.install();
    await page.clock.pauseAt(new Date(Date.now() + 1000));
    for (const reason of [
        'outside-touch',
        'multi-touch',
        'touchcancel',
        'wheel',
        'external-scroll',
        'columns',
        'rows',
        'pagination',
        'unpin',
    ]) {
        expect(
            await page.evaluate(() => window.nextGridPinnedFixture.create({ pinned: true })),
        ).toBeNull();
        await page.clock.runFor(32);
        await page.evaluate(() => {
            const target = document.querySelector<HTMLElement>('.grid-body-pinned-right')!;
            const fire = (type: string, y?: number, multi = false): void => {
                const point = { identifier: 1, clientX: 50, clientY: y ?? 200 };
                const event = new Event(type, { bubbles: true, cancelable: true });
                Object.defineProperty(event, 'touches', {
                    value:
                        y === undefined
                            ? []
                            : multi
                              ? [point, { ...point, identifier: 2 }]
                              : [point],
                });
                Object.defineProperty(event, 'changedTouches', { value: [point] });
                target.dispatchEvent(event);
            };
            Reflect.set(window, 'productionCancelTouch', fire);
            fire('touchstart', 300);
        });
        await page.clock.runFor(20);
        await page.evaluate(() => {
            const fire = Reflect.get(window, 'productionCancelTouch') as (
                type: string,
                y?: number,
            ) => void;
            fire('touchmove', 260);
            fire('touchend');
        });
        const active = (): Promise<boolean> =>
            page.evaluate(() =>
                (
                    Reflect.get(window.nextGridPinnedFixture.grid, 'pinnedInput') as {
                        isActive(): boolean;
                    }
                ).isActive(),
            );
        expect(await active(), `release before ${reason}`).toBe(true);
        await page.evaluate((reason) => {
            const f = window.nextGridPinnedFixture;
            if (reason === 'outside-touch')
                document.body.dispatchEvent(new Event('touchstart', { bubbles: true }));
            else if (reason === 'touchcancel')
                document.body.dispatchEvent(new Event('touchcancel', { bubbles: true }));
            else if (reason === 'multi-touch')
                (
                    Reflect.get(window, 'productionCancelTouch') as (
                        type: string,
                        y: number,
                        multi: boolean,
                    ) => void
                )('touchstart', 200, true);
            else if (reason === 'wheel')
                document.body.dispatchEvent(
                    new WheelEvent('wheel', { bubbles: true, metaKey: true }),
                );
            else if (reason === 'external-scroll') {
                const viewport = document.querySelector<HTMLElement>('.grid-body-viewport')!;
                viewport.scrollTop += 10;
                viewport.dispatchEvent(new Event('scroll'));
            } else if (reason === 'columns') f.grid.setColumnWidth('c0', 110);
            else if (reason === 'rows') f.grid.refreshRows();
            else if (reason === 'pagination')
                f.grid.setPaginationState({ enabled: true, page: 0, pageSize: 10 });
            else
                f.grid.applyColumnStatePatch({
                    version: 1,
                    columns: [
                        { colId: 'c0', pinned: null },
                        { colId: 'c99', pinned: null },
                    ],
                });
        }, reason);
        expect(await active(), reason).toBe(false);
        await page.clock.runFor(64);
        const stopped = await page
            .locator('.grid-body-viewport')
            .evaluate((node) => ({ top: node.scrollTop, left: node.scrollLeft }));
        const frames = await page.evaluate(() => window.nextGridPinnedFixture.frames.length);
        await page.clock.runFor(2000);
        expect(
            await page
                .locator('.grid-body-viewport')
                .evaluate((node) => ({ top: node.scrollTop, left: node.scrollLeft })),
            reason,
        ).toEqual(stopped);
        expect(await page.evaluate(() => window.nextGridPinnedFixture.frames.length), reason).toBe(
            frames,
        );
    }
});

test('public setColumnPinned uses the atomic pipeline and rejects invalid pins without effects', async ({
    page,
}) => {
    const result = await page.evaluate(async () => {
        const f = window.nextGridPinnedFixture;
        f.grid.setSortModel([{ colId: 'c0', direction: 'asc' }]);
        await new Promise<void>((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        );
        const pipeline = Reflect.get(f.grid, 'commandPipeline') as {
            getVersions(): unknown;
            getRowModel(): object;
        };
        const model = pipeline.getRowModel();
        const mapping = Reflect.get(model, 'displayMapping') as unknown;
        f.clear();
        f.grid.setColumnPinned('c1', 'end');
        await new Promise<void>((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        );
        const accepted = {
            pin: f.grid.getColumnState().columns[1].pinned,
            trace: [...f.trace],
            calls: f.calls,
            mapping: mapping !== null && mapping === Reflect.get(model, 'displayMapping'),
        };
        const state = JSON.stringify(f.grid.getState());
        const versions = JSON.stringify(pipeline.getVersions());
        f.clear();
        let failures = 0;
        for (const args of [
            ['missing', 'start'],
            ['c1', 'left'],
        ] as const) {
            try {
                Reflect.apply(f.grid.setColumnPinned, f.grid, args);
            } catch {
                failures++;
            }
        }
        return {
            accepted,
            failures,
            unchanged:
                state === JSON.stringify(f.grid.getState()) &&
                versions === JSON.stringify(pipeline.getVersions()),
            trace: f.trace,
            calls: f.calls,
        };
    });
    expect(result).toEqual({
        accepted: { pin: 'end', trace: ['column', 'state'], calls: 0, mapping: true },
        failures: 2,
        unchanged: true,
        trace: [],
        calls: 0,
    });
});
