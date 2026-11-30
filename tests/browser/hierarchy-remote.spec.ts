import { test, expect, type Page } from '@playwright/test';
import { encodeHierarchyKey } from '../../src/data/hierarchy/HierarchyKey.ts';
import type { RemoteRowsResult } from '../../src/data/remote/RemoteTypes';

async function replyManualServer(
    page: Page,
    requestId: number,
    count: number,
    generation?: number,
): Promise<void> {
    const request = await page.evaluate(
        ({ id, generation }) =>
            window.nextGridInteractionFixture
                .serverStats()
                .requests.find(
                    (request) =>
                        request.requestId === id &&
                        (generation === undefined || request.generation === generation),
                ),
        { id: requestId, generation },
    );
    if (!request) throw new Error(`Missing server request ${requestId}`);
    const root = !request.groupKeys?.length;
    const base = request.groupKeys?.[0] === encodeHierarchyKey('North') ? 0 : 100;
    const result: RemoteRowsResult<{ id: number; value: number }> = {
        startRow: request.startRow,
        rowCount: { kind: 'final', count: root ? 2 : count },
        nodes: root
            ? ['North', 'South'].slice(request.startRow, request.endRow).map((label) => ({
                  kind: 'group',
                  key: encodeHierarchyKey(label),
                  label,
                  childCount: { kind: 'final', count },
              }))
            : Array.from(
                  { length: Math.max(0, Math.min(request.endRow, count) - request.startRow) },
                  (_, offset) => ({
                      kind: 'leaf',
                      data: { id: base + request.startRow + offset, value: base },
                  }),
              ),
    };
    await page.evaluate(
        ({ requestId, result, generation }) =>
            window.nextGridInteractionFixture.resolveServerHierarchy(requestId, result, generation),
        { requestId, result, generation },
    );
}

async function replyDemandedParent(
    page: Page,
    parent: string | null,
    count: number,
    replied: Set<number>,
): Promise<void> {
    const segment = parent === null ? undefined : encodeHierarchyKey(parent);
    const matches = (
        request: ReturnType<
            typeof window.nextGridInteractionFixture.serverStats
        >['requests'][number],
    ): boolean =>
        !request.aborted &&
        !replied.has(request.requestId) &&
        (parent === null ? !request.groupKeys?.length : request.groupKeys?.[0] === segment);
    await expect
        .poll(
            async () =>
                (
                    await page.evaluate(() => window.nextGridInteractionFixture.serverStats())
                ).requests.filter(matches).length,
        )
        .toBeGreaterThan(0);
    const requests = (
        await page.evaluate(() => window.nextGridInteractionFixture.serverStats())
    ).requests.filter(matches);
    for (const request of requests) {
        replied.add(request.requestId);
        await replyManualServer(page, request.requestId, count);
    }
}

test.describe('component render boundary', () => {
    test.beforeEach(async ({ page }) => {
        await page.goto('/hierarchy-renderer.html');
        await page.waitForFunction(() => window.nextGridHierarchyRenderer !== undefined);
    });

    test('shared renderer preserves sparse/loading/error/evicted leaf boundaries without synthetic T', async ({
        page,
    }) => {
        const first = page.locator('.grid-row[data-row-index="0"]');
        await expect(first).toHaveAttribute('data-node-kind', 'sparse');
        await page.evaluate(() => {
            const f = window.nextGridHierarchyRenderer;
            f.demand(0, 1);
            f.root();
        });
        await expect
            .poll(() => page.evaluate(() => window.nextGridHierarchyRenderer.paint().errors))
            .toEqual([]);
        await expect(first.locator('.grid-group-label')).toHaveText('North');
        await expect(first.locator('[data-column-id="amount"]')).toHaveText('');
        await page.evaluate(() => {
            const f = window.nextGridHierarchyRenderer;
            f.expand(0);
            f.demand(1, 2);
            f.paint();
        });
        const leaf = page.locator('.grid-row[data-row-index="1"]');
        await expect(leaf).toHaveAttribute('data-node-kind', 'sparse');
        await expect(leaf.locator('.grid-cell-loading')).toHaveCount(3);
        await expect(leaf).toContainText('Loading...');
        await expect(leaf.locator('.grid-group-toggle')).toHaveCount(0);
        await expect(leaf).not.toHaveAttribute('data-source-index');
        await page.evaluate(() => window.nextGridHierarchyRenderer.children('North'));
        await expect
            .poll(() =>
                page.evaluate(() => {
                    window.nextGridHierarchyRenderer.paint();
                    return document.querySelector(
                        '.grid-row[data-row-index="1"] [data-column-id="id"]',
                    )?.textContent;
                }),
            )
            .toBe('North-1');
        await expect(leaf).toHaveAttribute('data-node-kind', 'leaf');
        await expect(leaf.locator('.grid-cell-loading')).toHaveCount(0);
        await expect(
            page.locator('.grid-row[data-row-index="3"] [data-column-id="amount"]'),
        ).toHaveText('$30');
        await page.evaluate(() => {
            const f = window.nextGridHierarchyRenderer;
            f.expand(4);
            f.demand(5, 6);
            f.children('South');
        });
        await expect
            .poll(() =>
                page.evaluate(() => {
                    window.nextGridHierarchyRenderer.paint();
                    return document.querySelector(
                        '.grid-row[data-row-index="5"] [data-column-id="id"]',
                    )?.textContent;
                }),
            )
            .toBe('South-1');
        await expect(leaf).toHaveAttribute('data-node-kind', 'leaf');
        await expect(leaf).not.toHaveClass(/grid-row-synthetic/);
        await expect(leaf).not.toHaveAttribute('data-source-index');
        await expect(leaf.locator('[data-column-id="amount"]')).toHaveText('');
        const before = await page.evaluate(() => window.nextGridHierarchyRenderer.stats());
        expect(before.allocatedRows).toBe(10);
        const widths = await page.evaluate(() => window.nextGridHierarchyRenderer.sample());
        expect(widths.every((width) => width > 0)).toBe(true);
        await page.evaluate(() => {
            const f = window.nextGridHierarchyRenderer;
            f.demand(1, 2);
            f.fail();
        });
        await expect
            .poll(() =>
                page.evaluate(() => {
                    window.nextGridHierarchyRenderer.paint();
                    return document.querySelector('.grid-row[data-row-index="1"]')?.textContent;
                }),
            )
            .toContain('Unable to load');
        await expect(leaf.locator('.grid-cell-data-error')).toHaveCount(3);
        const after = await page.evaluate(() => window.nextGridHierarchyRenderer.stats());
        expect(after.allocatedRows).toBe(before.allocatedRows);
        expect(after.allocatedCells).toBe(before.allocatedCells);
        await page.evaluate(() => window.nextGridHierarchyRenderer.destroy());
        await expect(page.locator('.grid-row')).toHaveCount(0);
        expect(await page.evaluate(() => window.nextGridHierarchyRenderer.stats().destroys)).toBe(
            1,
        );
    });

    test('shared renderer keeps an estimated-empty expansion affordance without fetching on render or measure', async ({
        page,
    }) => {
        await page.evaluate(() => {
            const f = window.nextGridHierarchyRenderer;
            f.demand(0, 1);
            f.root(true);
        });
        await expect
            .poll(() => page.evaluate(() => window.nextGridHierarchyRenderer.paint().errors))
            .toEqual([]);
        const first = page.locator('.grid-row[data-row-index="0"]');
        await expect(first.locator('.grid-group-toggle')).toBeVisible();
        await expect(first).toHaveAttribute('aria-expanded', 'false');
        await page.evaluate(() => {
            const f = window.nextGridHierarchyRenderer;
            f.expand(0);
            f.paint();
            f.sample();
        });
        await expect(first).toHaveAttribute('aria-expanded', 'true');
        expect(await page.evaluate(() => window.nextGridHierarchyRenderer.stats().requests)).toBe(
            1,
        );
        await page.evaluate(() => window.nextGridHierarchyRenderer.demand(0, 0));
        expect(await page.evaluate(() => window.nextGridHierarchyRenderer.stats().requests)).toBe(
            2,
        );
        await page.evaluate(() => window.nextGridHierarchyRenderer.destroy());
    });
});

test.describe('production server hierarchy', () => {
    test.beforeEach(async ({ page }) => {
        await page.goto('/interaction-grid.html');
        await page.waitForFunction(() => window.nextGridInteractionFixture !== undefined);
    });

    test('root and child transport failures retry without authored availability events', async ({
        page,
    }) => {
        const errors: string[] = [];
        page.on('pageerror', (error) => errors.push(error.message));
        const replied = new Set<number>();
        await page.evaluate(() =>
            window.nextGridInteractionFixture.createServerHierarchy({ manual: true, maxBlocks: 3 }),
        );
        await expect
            .poll(() =>
                page.evaluate(
                    () => window.nextGridInteractionFixture.serverStats().requests.length,
                ),
            )
            .toBe(1);
        const root = await page.evaluate(
            () => window.nextGridInteractionFixture.serverStats().requests[0],
        );
        replied.add(root.requestId);
        await page.evaluate(
            (id) => window.nextGridInteractionFixture.rejectServerHierarchy(id, 'root offline'),
            root.requestId,
        );
        await expect(page.locator('.grid-cell-data-error').first()).toBeVisible();
        const authored = (): Promise<string[]> =>
            page.evaluate(() =>
                window.nextGridInteractionFixture.stats.events.filter(
                    (type) => type === 'stateChanged' || type === 'hierarchyChanged',
                ),
            );
        expect(await authored()).toEqual([]);
        await page.evaluate(() => window.nextGridInteractionFixture.grid.retryFailedRows());
        await replyDemandedParent(page, null, 2, replied);
        const group = page.locator(
            '.grid-body-pinned-left .grid-row[data-row-index="0"] .grid-group-label',
        );
        await expect(group).toHaveText('North');
        expect(await authored()).toEqual([]);
        await page.evaluate(() => {
            const grid = window.nextGridInteractionFixture.grid;
            grid.setGroupExpanded({ kind: 'node', key: grid.getDisplayedRowNode(0)!.key }, true);
        });
        const before = await authored();
        await expect
            .poll(() =>
                page.evaluate(
                    () => window.nextGridInteractionFixture.serverStats().requests.length,
                ),
            )
            .toBe(3);
        const child = await page.evaluate(
            () => window.nextGridInteractionFixture.serverStats().requests.at(-1)!,
        );
        replied.add(child.requestId);
        await page.evaluate(
            (id) => window.nextGridInteractionFixture.rejectServerHierarchy(id, 'child offline'),
            child.requestId,
        );
        await expect(
            page
                .locator(
                    '.grid-body-center-content .grid-row[data-row-index="1"] .grid-cell-data-error',
                )
                .first(),
        ).toBeVisible();
        expect(await authored()).toEqual(before);
        await page.evaluate(() => window.nextGridInteractionFixture.grid.retryFailedRows());
        await replyDemandedParent(page, 'North', 2, replied);
        await expect(
            page.locator(
                '.grid-body-center-content .grid-row[data-row-index="1"] [data-column-id="id"]',
            ),
        ).toHaveText('0');
        await expect(page.locator('.grid-cell-data-error')).toHaveCount(0);
        expect(await authored()).toEqual(before);
        expect(errors).toEqual([]);
    });

    test('out-of-order siblings and ignored collapsed response cannot resurrect retired rows or events', async ({
        page,
    }) => {
        const errors: string[] = [];
        page.on('pageerror', (error) => errors.push(error.message));
        const replied = new Set<number>();
        await page.evaluate(() =>
            window.nextGridInteractionFixture.createServerHierarchy({ manual: true, maxBlocks: 3 }),
        );
        await replyDemandedParent(page, null, 2, replied);
        await expect(
            page.locator('.grid-body-pinned-left .grid-row[data-row-index="0"] .grid-group-label'),
        ).toHaveText('North');
        await page.evaluate(() => window.nextGridInteractionFixture.grid.expandAllGroups());
        await expect
            .poll(() =>
                page.evaluate(
                    () => window.nextGridInteractionFixture.serverStats().requests.length,
                ),
            )
            .toBe(3);
        const north = (
            await page.evaluate(() => window.nextGridInteractionFixture.serverStats().requests)
        ).find((request) => request.groupKeys?.[0] === encodeHierarchyKey('North'))!;
        await replyDemandedParent(page, 'South', 2, replied);
        await expect(
            page.locator(
                '.grid-body-center-content .grid-row[data-row-index="5"] [data-column-id="id"]',
            ),
        ).toHaveText('100');
        await page.evaluate(() => {
            const grid = window.nextGridInteractionFixture.grid;
            grid.setGroupExpanded({ kind: 'node', key: grid.getDisplayedRowNode(0)!.key }, false);
        });
        await expect
            .poll(() =>
                page.evaluate(
                    (id) =>
                        window.nextGridInteractionFixture
                            .serverStats()
                            .requests.find((request) => request.requestId === id)?.aborted,
                    north.requestId,
                ),
            )
            .toBe(true);
        // Collapse can queue an availability frame; it is not caused by the late reply.
        await page.evaluate(
            () =>
                new Promise<void>((resolve) =>
                    requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
                ),
        );
        const snapshot = (): Promise<{
            events: string[];
            versions: unknown;
            pending: number | null;
        }> =>
            page.evaluate(() => {
                const fixture = window.nextGridInteractionFixture;
                const pipeline = Reflect.get(fixture.grid, 'commandPipeline') as {
                    getVersions(): unknown;
                    getRowModel(): { getPendingDatasourceRevision(): number | null };
                };
                return {
                    events: [...fixture.stats.events],
                    versions: pipeline.getVersions(),
                    pending: pipeline.getRowModel().getPendingDatasourceRevision(),
                };
            });
        const before = await snapshot();
        expect(before.pending).toBeNull();
        await replyManualServer(page, north.requestId, 2);
        await page.evaluate(
            () =>
                new Promise<void>((resolve) =>
                    requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
                ),
        );
        expect(
            await page.evaluate(
                () => window.nextGridInteractionFixture.grid.getHierarchyCounts()?.visibleNodes,
            ),
        ).toBe(6);
        await expect(
            page.locator(
                '.grid-body-center-content .grid-row[data-row-index="2"] [data-column-id="id"]',
            ),
        ).toHaveText('100');
        expect(await snapshot()).toEqual(before);
        await page.evaluate(() => {
            const grid = window.nextGridInteractionFixture.grid;
            grid.setGroupExpanded({ kind: 'node', key: grid.getDisplayedRowNode(0)!.key }, true);
        });
        replied.add(north.requestId);
        await replyDemandedParent(page, 'North', 2, replied);
        await expect(
            page.locator(
                '.grid-body-center-content .grid-row[data-row-index="1"] [data-column-id="id"]',
            ),
        ).toHaveText('0');
        await expect(
            page.locator(
                '.grid-body-center-content .grid-row[data-row-index="5"] [data-column-id="id"]',
            ),
        ).toHaveText('100');
        expect(
            await page.evaluate(() =>
                window.nextGridInteractionFixture.stats.events.filter(
                    (type) => type === 'sortChanged' || type === 'filterChanged',
                ),
            ),
        ).toEqual([]);
        expect(errors).toEqual([]);
    });

    test('query, context, mode and destroy reject late hierarchy envelopes through the shared owner', async ({
        page,
    }) => {
        const errors: string[] = [];
        page.on('pageerror', (error) => errors.push(error.message));
        const replied = new Set<number>();
        await page.evaluate(() =>
            window.nextGridInteractionFixture.createServerHierarchy({ manual: true, maxBlocks: 3 }),
        );
        await replyDemandedParent(page, null, 2, replied);
        await expect(
            page.locator('.grid-body-pinned-left .grid-row[data-row-index="0"] .grid-group-label'),
        ).toHaveText('North');
        await page.evaluate(() => {
            const grid = window.nextGridInteractionFixture.grid;
            const row = { kind: 'node' as const, key: grid.getDisplayedRowNode(0)!.key };
            grid.setFocusedDisplayCell({ row, colId: '__next_grid_group__' });
            grid.setGroupExpanded(row, true);
        });
        await expect
            .poll(() =>
                page.evaluate(
                    () => window.nextGridInteractionFixture.serverStats().requests.length,
                ),
            )
            .toBe(2);
        const child = await page.evaluate(
            () => window.nextGridInteractionFixture.serverStats().requests.at(-1)!,
        );
        await page.evaluate(() => window.nextGridInteractionFixture.grid.setQuickFilter('fresh'));
        await expect
            .poll(() =>
                page.evaluate(
                    () => window.nextGridInteractionFixture.serverStats().requests.length,
                ),
            )
            .toBe(3);
        expect(
            await page.evaluate(
                (id) =>
                    window.nextGridInteractionFixture
                        .serverStats()
                        .requests.find((request) => request.requestId === id)?.aborted,
                child.requestId,
            ),
        ).toBe(true);
        await replyManualServer(page, child.requestId, 2, child.generation);
        expect(
            await page.evaluate(() =>
                window.nextGridInteractionFixture.grid.getDisplayedRowNode(0),
            ),
        ).toBeUndefined();
        await page.evaluate(() =>
            window.nextGridInteractionFixture.grid.setDatasourceContext({ tenant: 'new' }),
        );
        await expect
            .poll(() =>
                page.evaluate(
                    () => window.nextGridInteractionFixture.serverStats().requests.length,
                ),
            )
            .toBe(4);
        const requests = await page.evaluate(
            () => window.nextGridInteractionFixture.serverStats().requests,
        );
        expect(requests[2].aborted).toBe(true);
        expect(requests[3].generation).toBeGreaterThan(requests[2].generation);
        await replyManualServer(page, requests[2].requestId, 2, requests[2].generation);
        await page.evaluate(() =>
            window.nextGridInteractionFixture.grid.setHierarchyOptions(false),
        );
        await expect(page.getByRole('grid')).toBeVisible();
        await expect(page.locator('[data-column-id="__next_grid_group__"]')).toHaveCount(0);
        await expect
            .poll(() =>
                page.evaluate(
                    () => window.nextGridInteractionFixture.serverStats().requests.length,
                ),
            )
            .toBe(5);
        expect(
            await page.evaluate(
                (target) =>
                    window.nextGridInteractionFixture
                        .serverStats()
                        .requests.find(
                            (request) =>
                                request.requestId === target.requestId &&
                                request.generation === target.generation,
                        )?.aborted,
                requests[3],
            ),
        ).toBe(true);
        await replyManualServer(page, requests[3].requestId, 2, requests[3].generation);
        const flat = await page.evaluate(
            () => window.nextGridInteractionFixture.serverStats().requests.at(-1)!,
        );
        await page.evaluate(
            (request) =>
                window.nextGridInteractionFixture.resolveServerHierarchy(
                    request.requestId,
                    {
                        startRow: request.startRow,
                        rowCount: { kind: 'final', count: 2 },
                        rows: [
                            { id: 0, value: 0 },
                            { id: 1, value: 1 },
                        ].slice(request.startRow, request.endRow),
                    },
                    request.generation,
                ),
            flat,
        );
        await expect(
            page.locator(
                '.grid-body-center-content .grid-row[data-row-index="0"] [data-column-id="id"]',
            ),
        ).toHaveText('0');
        expect(
            await page.evaluate(() => {
                const focus = window.nextGridInteractionFixture.grid.getFocusPosition();
                return focus && focus.kind !== 'fullWidth' ? focus.colId : null;
            }),
        ).not.toBe('__next_grid_group__');
        expect(
            await page.evaluate(() => window.nextGridInteractionFixture.serverStats().destroys),
        ).toBe(0);
        await page.evaluate(() => window.nextGridInteractionFixture.grid.refreshRows());
        await expect
            .poll(() =>
                page.evaluate(
                    () => window.nextGridInteractionFixture.serverStats().requests.length,
                ),
            )
            .toBe(6);
        const last = await page.evaluate(
            () => window.nextGridInteractionFixture.serverStats().requests.at(-1)!,
        );
        await page.evaluate(() => window.nextGridInteractionFixture.grid.destroy());
        const before = await page.evaluate(() => ({
            events: window.nextGridInteractionFixture.stats.events,
            frames: window.nextGridInteractionFixture.stats.frames.length,
        }));
        await page.evaluate(
            (request) =>
                window.nextGridInteractionFixture.resolveServerHierarchy(
                    request.requestId,
                    {
                        startRow: request.startRow,
                        rowCount: { kind: 'final', count: 2 },
                        rows: [
                            { id: 90, value: 90 },
                            { id: 91, value: 91 },
                        ],
                    },
                    request.generation,
                ),
            last,
        );
        await page.evaluate(
            () =>
                new Promise<void>((resolve) =>
                    requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
                ),
        );
        await expect(page.locator('#grid .grid-container')).toHaveCount(0);
        expect(
            await page.evaluate(() => ({
                events: window.nextGridInteractionFixture.stats.events,
                frames: window.nextGridInteractionFixture.stats.frames.length,
            })),
        ).toEqual(before);
        expect(
            await page.evaluate(() => window.nextGridInteractionFixture.serverStats().destroys),
        ).toBe(1);
        expect(errors).toEqual([]);
    });

    test('remote holes never copy or write partially and real native editors issue controlled leaf requests', async ({
        page,
    }) => {
        const errors: string[] = [];
        page.on('pageerror', (error) => errors.push(error.message));
        const replied = new Set<number>();
        await page.evaluate(() =>
            window.nextGridInteractionFixture.createServerHierarchy({
                manual: true,
                editable: true,
                clipboard: true,
                maxBlocks: 3,
            }),
        );
        await replyDemandedParent(page, null, 2, replied);
        await expect(
            page.locator('.grid-body-pinned-left .grid-row[data-row-index="0"] .grid-group-label'),
        ).toHaveText('North');
        await page.evaluate(() => {
            const grid = window.nextGridInteractionFixture.grid;
            grid.setGroupExpanded({ kind: 'node', key: grid.getDisplayedRowNode(0)!.key }, true);
        });
        await expect
            .poll(() =>
                page.evaluate(
                    () => window.nextGridInteractionFixture.serverStats().requests.length,
                ),
            )
            .toBe(2);
        const hole = await page.evaluate(async () => {
            const f = window.nextGridInteractionFixture;
            const grid = f.grid;
            grid.setCellRange(
                {
                    row: { kind: 'node', key: grid.getDisplayedRowNode(0)!.key },
                    colId: '__next_grid_group__',
                },
                { row: { kind: 'node', key: grid.getDisplayedRowNode(3)!.key }, colId: 'value' },
            );
            const before = f.serverStats().requests.length;
            let message = '';
            try {
                await grid.copyToClipboard();
            } catch (error) {
                message = error instanceof Error ? error.message : String(error);
            }
            return { message, before, after: f.serverStats().requests.length };
        });
        expect(hole).toEqual({ message: 'Clipboard row unavailable', before: 2, after: 2 });
        await replyDemandedParent(page, 'North', 2, replied);
        const cell = page.locator(
            '.grid-body-center-content .grid-row[data-row-index="1"] [data-column-id="value"]',
        );
        await expect(cell).toHaveText('0');
        const mixed = await page.evaluate(() => {
            const f = window.nextGridInteractionFixture;
            const before = f.serverStats().edits.length;
            const result = f.grid.applyCellChanges([
                { cell: { row: { displayIndex: 1 }, colId: 'value' }, newValue: 7 },
                { cell: { row: { displayIndex: 3 }, colId: 'value' }, newValue: 8 },
            ]);
            return { status: result.status, before, after: f.serverStats().edits.length };
        });
        expect(mixed).toEqual({ status: 'unavailable', before: 0, after: 0 });
        await cell.dblclick();
        await expect(page.locator('.grid-editor input')).toBeVisible();
        await page.locator('.grid-editor input').fill('77');
        await page.keyboard.press('Enter');
        await expect(page.locator('.grid-editor')).toHaveCount(0);
        const result = await page.evaluate(() => ({
            edits: window.nextGridInteractionFixture.serverStats().edits,
            requests: window.nextGridInteractionFixture.serverStats().requests.length,
            node: window.nextGridInteractionFixture.grid.getDisplayedRowNode(1),
        }));
        expect(result.edits).toHaveLength(1);
        expect(result.edits[0].changes[0]).toMatchObject({
            rowId: '0',
            oldValue: 0,
            newValue: 77,
            colId: 'value',
        });
        expect(result.node).toMatchObject({ kind: 'leaf', data: { id: 0, value: 0 } });
        expect(result.requests).toBe(2);
        expect(errors).toEqual([]);
    });

    test('production child count shrink/grow preserves evicted focus, then falls back to the deleted node parent', async ({
        page,
    }) => {
        const errors: string[] = [];
        page.on('pageerror', (error) => errors.push(error.message));
        const replied = new Set<number>();
        await page.evaluate(() =>
            window.nextGridInteractionFixture.createServerHierarchy({
                manual: true,
                blockSize: 20,
                maxBlocks: 2,
            }),
        );
        await replyDemandedParent(page, null, 40, replied);
        await expect(
            page.locator('.grid-body-pinned-left .grid-row[data-row-index="0"] .grid-group-label'),
        ).toHaveText('North');
        await page.evaluate(() => window.nextGridInteractionFixture.grid.expandAllGroups());
        await replyDemandedParent(page, 'North', 40, replied);
        await expect(
            page.locator(
                '.grid-body-center-content .grid-row[data-row-index="1"] [data-column-id="id"]',
            ),
        ).toHaveText('0');
        const viewport = page.locator('.grid-body-viewport');
        await viewport.evaluate((element) => {
            element.scrollTop = element.scrollHeight;
        });
        await replyDemandedParent(page, 'South', 40, replied);
        await expect(
            page.locator(
                '.grid-body-center-content .grid-row[data-row-index="82"] [data-column-id="id"]',
            ),
        ).toHaveText('139');
        await page.evaluate(() => {
            const grid = window.nextGridInteractionFixture.grid;
            grid.setFocusedCell(
                { row: { rowId: '139' }, colId: 'value' },
                { focusDom: false, ensureVisible: false },
            );
            grid.setRowSelected({ rowId: '139' }, true);
        });
        await viewport.evaluate((element) => {
            element.scrollTop = 0;
        });
        await replyDemandedParent(page, 'North', 40, replied);
        await expect
            .poll(() =>
                page.evaluate(() => window.nextGridInteractionFixture.grid.getFocusPosition()),
            )
            .toEqual({ kind: 'cell', rowId: '139', displayIndex: 82, colId: 'value' });
        await expect
            .poll(() =>
                page.evaluate(
                    () => window.nextGridInteractionFixture.grid.getSelectionState().rowIds,
                ),
            )
            .toEqual([]);
        await viewport.evaluate((element) => {
            element.scrollTop = element.scrollHeight;
        });
        await replyDemandedParent(page, 'South', 20, replied);
        await expect
            .poll(() =>
                page.evaluate(
                    () => window.nextGridInteractionFixture.grid.getHierarchyCounts()?.visibleNodes,
                ),
            )
            .toBe(65);
        await expect
            .poll(() =>
                page.evaluate(() => window.nextGridInteractionFixture.grid.getFocusPosition()),
            )
            .toMatchObject({
                kind: 'cell',
                displayIndex: 42,
                colId: '__next_grid_group__',
                node: { kind: 'node', key: { path: [encodeHierarchyKey('South')] } },
            });
        await viewport.evaluate((element) => {
            element.scrollTop = 0;
        });
        await replyDemandedParent(page, 'North', 40, replied);
        await viewport.evaluate((element) => {
            element.scrollTop = element.scrollHeight;
        });
        await replyDemandedParent(page, 'South', 40, replied);
        await expect
            .poll(() =>
                page.evaluate(
                    () => window.nextGridInteractionFixture.grid.getHierarchyCounts()?.visibleNodes,
                ),
            )
            .toBe(85);
        await viewport.evaluate((element) => {
            element.scrollTop = element.scrollHeight;
        });
        await replyDemandedParent(page, 'South', 40, replied);
        await expect(
            page.locator(
                '.grid-body-center-content .grid-row[data-row-index="82"] [data-column-id="id"]',
            ),
        ).toHaveText('139');
        expect(
            await page.evaluate(
                () => window.nextGridInteractionFixture.grid.getSelectionState().rowIds,
            ),
        ).toEqual([]);
        expect(errors).toEqual([]);
    });
    test('production Grid shares its scheduler, pinned rows, hierarchy commands and remote leaf source', async ({
        page,
    }) => {
        const errors: string[] = [];
        page.on('pageerror', (error) => errors.push(error.message));
        await page.evaluate(() => window.nextGridInteractionFixture.createServerHierarchy());
        await expect(page.getByRole('treegrid')).toBeVisible();
        const row = page.locator('.grid-body-pinned-left .grid-row[data-row-index="0"]');
        await expect(row.locator('.grid-group-label')).toHaveText('North');
        await row.locator('.grid-group-toggle').click();
        await expect(
            page.locator(
                '.grid-body-center-content .grid-row[data-row-index="1"] [data-column-id="id"]',
            ),
        ).toHaveText('0');
        await expect(
            page.locator(
                '.grid-body-center-content .grid-row[data-row-index="4"] [data-column-id="id"]',
            ),
        ).toHaveText('$3');
        const requests = await page.evaluate(
            () => window.nextGridInteractionFixture.serverStats().requests.length,
        );
        await page.evaluate(() =>
            window.nextGridInteractionFixture.grid.setHierarchyOptions({
                rowGrouping: { columns: ['value'], autoColumn: { pinned: 'start', width: 200 } },
                valueColumns: [{ colId: 'id', aggFunc: 'sum' }],
                groupTotals: true,
                grandTotal: true,
                aggregateFormatter: ({ value }): string => `EUR ${value}`,
            }),
        );
        await expect(
            page.locator(
                '.grid-body-center-content .grid-row[data-row-index="4"] [data-column-id="id"]',
            ),
        ).toHaveText('EUR 3');
        expect(
            await page.evaluate(
                () => window.nextGridInteractionFixture.serverStats().requests.length,
            ),
        ).toBe(requests);
        await expect(page.getByRole('treegrid')).toHaveAttribute('aria-rowcount', '8');
        const counts = await page.evaluate(() =>
            window.nextGridInteractionFixture.grid.getHierarchyCounts(),
        );
        expect(counts?.sourceRows).toBe(null);
        expect(counts?.eligibleRows).toBe(null);
        expect(counts?.visibleNodes).toBe(7);
        await page.evaluate(() => window.nextGridInteractionFixture.grid.setQuickFilter('missing'));
        await expect(page.getByText('No matching rows', { exact: true })).toBeVisible();
        await page.evaluate(() => window.nextGridInteractionFixture.grid.setQuickFilter(''));
        await expect(row.locator('.grid-group-label')).toHaveText('North');
        expect(errors).toEqual([]);
        await page.evaluate(() => window.nextGridInteractionFixture.grid.destroy());
        expect(
            await page.evaluate(() => window.nextGridInteractionFixture.serverStats().destroys),
        ).toBe(1);
        await expect(page.locator('.grid-row')).toHaveCount(0);
    });
    test('loaded export keeps the cached rows of a collapsed group', async ({ page }) => {
        await page.evaluate(() => window.nextGridInteractionFixture.createServerHierarchy());
        const row = page.locator('.grid-body-pinned-left .grid-row[data-row-index="0"]');
        await expect(row.locator('.grid-group-label')).toHaveText('North');
        await row.locator('.grid-group-toggle').click();
        await expect(
            page.locator(
                '.grid-body-center-content .grid-row[data-row-index="1"] [data-column-id="id"]',
            ),
        ).toHaveText('0');
        await row.locator('.grid-group-toggle').click();
        await expect(
            page.locator(
                '.grid-body-center-content .grid-row[data-row-index="1"] [data-column-id="id"]',
            ),
        ).not.toHaveText('0');
        const outcome = await page.evaluate(async () => {
            const grid = window.nextGridInteractionFixture.grid;
            // The rows the remote store still holds, read through the grid internals.
            const view = (
                Reflect.get(grid, 'commandPipeline') as {
                    getHierarchyView(): {
                        getEligibleSourceIndices(): Iterable<number>;
                        getSourceRow(sourceIndex: number): { id: number } | undefined;
                    };
                }
            ).getHierarchyView();
            const cached = Array.from(view.getEligibleSourceIndices())
                .sort((left, right) => left - right)
                .map((sourceIndex) => view.getSourceRow(sourceIndex)!.id);
            const result = await grid.exportData({ format: 'json' });
            const rows = JSON.parse(result.text) as Record<string, unknown>[];
            const group = Object.keys(rows[0] ?? {}).find((key) => key !== 'id' && key !== 'value');
            return {
                cached,
                exported: rows.map((entry) => entry.id),
                groups: rows.map((entry) => (group ? entry[group] : undefined)),
            };
        });
        // No leaf row is displayed, yet every cached row is exported with its group path.
        expect(outcome.cached.length).toBeGreaterThan(0);
        expect(outcome.exported).toEqual(outcome.cached);
        expect(outcome.groups.every((path) => Array.isArray(path) && path.length > 0)).toBe(true);
    });
    test('constructor restores the effective source mode and accepted expansion, not only the option defaults', async ({
        page,
    }) => {
        const errors: string[] = [];
        page.on('pageerror', (error) => errors.push(error.message));
        await page.evaluate(() =>
            window.nextGridInteractionFixture.createServerHierarchy({
                initialState: { version: 4, hierarchy: { mode: 'flat' } },
            }),
        );
        await expect(page.getByRole('grid')).toBeVisible();
        await expect(
            page.locator(
                '.grid-body-center-content .grid-row[data-row-index="0"] [data-column-id="id"]',
            ),
        ).toHaveText('0');
        expect(
            await page.evaluate(() => window.nextGridInteractionFixture.grid.getHierarchyCounts()),
        ).toBe(null);
        await page.evaluate(() => window.nextGridInteractionFixture.createServerHierarchy());
        const first = page.locator('.grid-body-pinned-left .grid-row[data-row-index="0"]');
        await expect(first.locator('.grid-group-label')).toHaveText('North');
        await first.locator('.grid-group-toggle').click();
        await expect(
            page.locator(
                '.grid-body-center-content .grid-row[data-row-index="1"] [data-column-id="id"]',
            ),
        ).toHaveText('0');
        await page.evaluate(() => {
            const f = window.nextGridInteractionFixture;
            f.createServerHierarchy({ initialState: f.grid.getState() });
        });
        await expect(
            page.locator(
                '.grid-body-center-content .grid-row[data-row-index="1"] [data-column-id="id"]',
            ),
        ).toHaveText('0');
        await expect(first).toHaveAttribute('role', 'presentation');
        await expect(first.locator('.grid-group-toggle')).toHaveAttribute('aria-expanded', 'true');
        await expect(
            page.locator('.grid-body-center-content .grid-row[data-row-index="0"]'),
        ).toHaveAttribute('aria-expanded', 'true');
        expect(errors).toEqual([]);
    });
    test('production API accepts server metadata before its scheduled frame without a second publication path', async ({
        page,
    }) => {
        const result = await page.evaluate(async () => {
            const f = window.nextGridInteractionFixture;
            f.createServerHierarchy();
            for (let turn = 0; turn < 20; turn++) await Promise.resolve();
            const node = f.grid.getDisplayedRowNode(0)!;
            const counts = f.grid.getHierarchyCounts();
            f.grid.setGroupExpanded({ kind: 'node', key: node.key }, true);
            return { kind: node.kind, counts };
        });
        expect(result.kind).toBe('group');
        expect(result.counts?.visibleNodes).toBe(3);
        await expect(
            page.locator(
                '.grid-body-center-content .grid-row[data-row-index="1"] [data-column-id="id"]',
            ),
        ).toHaveText('0');
    });
    test('constructor metadata cap bounds accepted server rows and runtime increase retries the demanded range', async ({
        page,
    }) => {
        await page.evaluate(() =>
            window.nextGridInteractionFixture.createServerHierarchy({ metadataLimit: 8 }),
        );
        const north = page.locator('.grid-body-pinned-left .grid-row[data-row-index="0"]');
        await expect(north.locator('.grid-group-label')).toHaveText('North');
        await north.locator('.grid-group-toggle').click();
        const leaf = page.locator(
            '.grid-body-center-content .grid-row[data-row-index="1"] [data-column-id="id"]',
        );
        await expect(leaf).toHaveClass(/grid-cell-data-error/);
        await expect(north.locator('.grid-group-label')).toHaveText('North');
        await page.evaluate(() => {
            const grid = window.nextGridInteractionFixture.grid;
            grid.setHierarchyMetadataLimit(12);
            grid.retryFailedRows();
        });
        await expect(leaf).toHaveText('0');
        await expect(leaf).not.toHaveClass(/grid-cell-data-error/);
    });

    test('production metadata pressure retains groups and recovers demanded errors after raising the runtime budget', async ({
        page,
    }) => {
        const errors: string[] = [];
        page.on('pageerror', (error) => errors.push(error.message));
        await page.evaluate(() => window.nextGridInteractionFixture.createServerHierarchy());
        const north = page.locator('.grid-body-pinned-left .grid-row[data-row-index="0"]');
        await expect(north.locator('.grid-group-label')).toHaveText('North');
        await north.locator('.grid-group-toggle').click();
        const leaf = page.locator(
            '.grid-body-center-content .grid-row[data-row-index="1"] [data-column-id="id"]',
        );
        await expect(leaf).toHaveText('0');
        await north.locator('.grid-group-toggle').click();
        expect(
            await page.evaluate(() =>
                window.nextGridInteractionFixture.grid.setHierarchyMetadataLimit(8),
            ),
        ).toBe(true);
        await north.locator('.grid-group-toggle').click();
        await expect(leaf).toHaveClass(/grid-cell-data-error/);
        await expect(north.locator('.grid-group-label')).toHaveText('North');
        await page.evaluate(() => {
            const grid = window.nextGridInteractionFixture.grid;
            grid.setHierarchyMetadataLimit(12);
            grid.retryFailedRows();
        });
        await expect(leaf).toHaveText('0');
        await expect(leaf).not.toHaveClass(/grid-cell-data-error/);
        await expect(
            page.locator(
                '.grid-body-center-content .grid-row[data-row-index="4"] [data-column-id="id"]',
            ),
        ).toHaveText('$3');
        expect(errors).toEqual([]);
    });

    test('production generated selection cannot alias a reclaimed source slot before its scheduled bind', async ({
        page,
    }) => {
        const errors: string[] = [];
        page.on('pageerror', (error) => errors.push(error.message));
        await page.evaluate(() =>
            window.nextGridInteractionFixture.createServerHierarchy({
                generated: true,
                retainHiddenSelection: true,
                holdSouth: true,
            }),
        );
        const north = page.locator('.grid-body-pinned-left .grid-row[data-row-index="0"]');
        await expect(north.locator('.grid-group-label')).toHaveText('North');
        await north.locator('.grid-group-toggle').click();
        await expect(
            page.locator(
                '.grid-body-center-content .grid-row[data-row-index="1"] [data-column-id="id"]',
            ),
        ).toHaveText('0');
        const oldId = await page.evaluate(() => {
            const grid = window.nextGridInteractionFixture.grid;
            const north = grid.getDisplayedRowNode(0)!;
            const south = grid.getDisplayedRowNode(5)!;
            grid.setRowSelected({ displayIndex: 1 }, true);
            const oldId = grid.getSelectionState().rowIds[0];
            if (oldId === undefined) throw new Error('Expected selected North identity');
            grid.setGroupExpanded({ kind: 'node', key: south.key }, true);
            grid.setGroupExpanded({ kind: 'node', key: north.key }, false);
            return oldId;
        });
        await expect
            .poll(() =>
                page.evaluate(
                    () =>
                        window.nextGridInteractionFixture
                            .serverStats()
                            .requests.filter(
                                (request) =>
                                    request.groupKeys?.length === 1 && request.startRow === 2,
                            ).length,
                ),
            )
            .toBe(2);
        // Complete the prior collapse frame, not the held South response tested below.
        await expect
            .poll(() =>
                page.evaluate(() => {
                    const f = window.nextGridInteractionFixture;
                    const pipeline = Reflect.get(f.grid, 'commandPipeline') as {
                        getRowModel(): { getPendingDatasourceRevision(): number | null };
                    };
                    return {
                        rowIds: f.grid.getSelectionState().rowIds,
                        pending: pipeline.getRowModel().getPendingDatasourceRevision(),
                    };
                }),
            )
            .toEqual({ rowIds: [], pending: null });
        const result = await page.evaluate(async (southSegment) => {
            const f = window.nextGridInteractionFixture;
            const grid = f.grid;
            const framesBefore = f.stats.frames.length;
            const before = grid.getSelectionState();
            grid.setHierarchyMetadataLimit(8);
            grid.setHierarchyMetadataLimit(100);
            for (const request of f
                .serverStats()
                .requests.filter((request) => request.groupKeys?.[0] === southSegment)) {
                f.resolveServerHierarchy(request.requestId, {
                    startRow: request.startRow,
                    nodes: Array.from(
                        { length: Math.min(request.endRow, 3) - request.startRow },
                        (_, offset) => ({
                            kind: 'leaf' as const,
                            data: { id: 10 + request.startRow + offset, value: 10 },
                        }),
                    ),
                    rowCount: { kind: 'final', count: 3 },
                    parentAggregate: { revision: 'South', status: 'complete', values: { id: 33 } },
                });
            }
            for (let turn = 0; turn < 30; turn++) await Promise.resolve();
            const leaf = grid.getDisplayedRowNode(2)!;
            if (leaf.kind !== 'leaf') throw new Error('Expected accepted South leaf');
            const preCommand = grid.getSelectionState();
            const framesBeforeCommand = f.stats.frames.length;
            const changed = grid.setRowSelected({ displayIndex: 2 }, true);
            return {
                framesBefore,
                framesBeforeCommand,
                before,
                preCommand,
                changed,
                id: leaf.rowId,
                data: leaf.data.id,
                selected: grid.getSelectionState().rowIds,
                identity: grid.getSelectionState().rowIdentity,
            };
        }, encodeHierarchyKey('South'));
        expect(result.framesBeforeCommand).toBe(result.framesBefore);
        expect(result.before.rowIds).toEqual([]);
        expect(result.preCommand).toEqual(result.before);
        expect(result.changed).toBe(true);
        expect(result.id).not.toBe(oldId);
        expect(result.data).toBe(10);
        expect(result.selected).toEqual([result.id]);
        expect(result.identity).not.toEqual(result.before.rowIdentity);
        await expect(
            page.locator(
                '.grid-body-center-content .grid-row[data-row-index="2"] [data-column-id="id"]',
            ),
        ).toHaveText('10');
        expect(
            await page.evaluate(
                () => window.nextGridInteractionFixture.grid.getSelectionState().rowIds,
            ),
        ).toEqual([result.id]);
        expect(errors).toEqual([]);
    });
    test('production source handoff keeps the shared hierarchy renderer and destroys the remote datasource once', async ({
        page,
    }) => {
        const errors: string[] = [];
        page.on('pageerror', (error) => errors.push(error.message));
        await page.evaluate(() => window.nextGridInteractionFixture.createServerHierarchy());
        const group = page.locator('.grid-body-pinned-left .grid-row[data-row-index="0"]');
        await expect(group.locator('.grid-group-label')).toHaveText('North');
        await page.evaluate(() =>
            window.nextGridInteractionFixture.grid.setRowData([{ id: 99, value: 42 }]),
        );
        await expect(group.locator('.grid-group-label')).toHaveText('42');
        await group.locator('.grid-group-toggle').click();
        await expect(
            page.locator(
                '.grid-body-center-content .grid-row[data-row-index="1"] [data-column-id="id"]',
            ),
        ).toHaveText('99');
        expect(
            await page.evaluate(
                () => window.nextGridInteractionFixture.grid.getHierarchyCounts()?.sourceRows,
            ),
        ).toBe(1);
        expect(
            await page.evaluate(() => window.nextGridInteractionFixture.serverStats().destroys),
        ).toBe(1);
        await page.evaluate(() => window.nextGridInteractionFixture.grid.destroy());
        expect(
            await page.evaluate(() => window.nextGridInteractionFixture.serverStats().destroys),
        ).toBe(1);
        expect(errors).toEqual([]);
    });
});

test.describe('remote structural scroll anchors', () => {
    test.beforeEach(async ({ page }) => {
        await page.goto('/interaction-grid.html');
        await page.waitForFunction(() => window.nextGridInteractionFixture !== undefined);
        await page.evaluate(() =>
            window.nextGridInteractionFixture.createServerHierarchy({
                anchor: true,
                rowHeight: 37,
            }),
        );
    });
    for (const direction of ['ltr', 'rtl'] as const)
        test(`refinement preserves a sparse sibling and intra-row offset, then a removed child falls back to its parent (${direction})`, async ({
            page,
        }) => {
            const errors: string[] = [];
            page.on('pageerror', (error) => errors.push(error.message));
            if (direction === 'rtl')
                await page.evaluate(() =>
                    window.nextGridInteractionFixture.createServerHierarchy({
                        anchor: true,
                        rowHeight: 37,
                        direction: 'rtl',
                    }),
                );
            const viewport = page.locator('.grid-body-viewport');
            await viewport.evaluate((element) => {
                element.scrollTop = 95 * 37 + 7;
            });
            await expect
                .poll(() =>
                    page.evaluate(
                        () =>
                            window.nextGridInteractionFixture.stats.frames.at(-1)?.viewport
                                .scrollTop,
                    ),
                )
                .toBe(95 * 37 + 7);
            await page.evaluate(() => window.nextGridInteractionFixture.resolveServerAnchor(80));
            await expect
                .poll(() => viewport.evaluate((element) => element.scrollTop))
                .toBe(110 * 37 + 7);
            const group = page.locator(
                '.grid-body-pinned-left .grid-row[data-row-index="110"] .grid-group-label',
            );
            await expect(group).toHaveText('Group 95');
            const offset = await page.evaluate(
                () =>
                    document
                        .querySelector('.grid-body-pinned-left .grid-row[data-row-index="110"]')!
                        .getBoundingClientRect().top -
                    document.querySelector('.grid-body-viewport')!.getBoundingClientRect().top,
            );
            expect(offset).toBeCloseTo(-7, 0);
            await viewport.evaluate((element) => {
                element.scrollTop = 111 * 37 + 7;
            });
            await expect
                .poll(() =>
                    page.evaluate(
                        () =>
                            window.nextGridInteractionFixture.stats.frames.at(-1)?.viewport
                                .scrollTop,
                    ),
                )
                .toBe(111 * 37 + 7);
            await expect
                .poll(() =>
                    page.evaluate(() =>
                        window.nextGridInteractionFixture
                            .serverStats()
                            .requests.some(
                                (request) =>
                                    request.groupKeys?.[0] === JSON.stringify(['number', 95]),
                            ),
                    ),
                )
                .toBe(true);
            await page.evaluate(() =>
                window.nextGridInteractionFixture.resolveServerAnchor(0, {
                    parent: 95,
                    childCount: 0,
                }),
            );
            await expect
                .poll(() => viewport.evaluate((element) => element.scrollTop))
                .toBe(110 * 37 + 7);
            await expect(group).toHaveText('Group 95');
            expect(errors).toEqual([]);
            await page.screenshot({
                path: test.info().outputPath(`remote-anchor-${direction}.png`),
            });
        });
    test('an off-page anchor cannot navigate pagination and an authoritative shrink clamps the current page', async ({
        page,
    }) => {
        await page.evaluate(() =>
            window.nextGridInteractionFixture.grid.setPaginationState({
                enabled: true,
                page: 1,
                pageSize: 100,
            }),
        );
        const viewport = page.locator('.grid-body-viewport');
        await viewport.evaluate((element) => {
            element.scrollTop = 25 * 37 + 7;
        });
        await expect
            .poll(() =>
                page.evaluate(
                    () => window.nextGridInteractionFixture.stats.frames.at(-1)?.viewport.scrollTop,
                ),
            )
            .toBe(25 * 37 + 7);
        const frames = await page.evaluate(
            () => window.nextGridInteractionFixture.stats.frames.length,
        );
        await page.evaluate(() =>
            window.nextGridInteractionFixture.resolveServerAnchor(120, { childCount: 100 }),
        );
        await expect
            .poll(() =>
                page.evaluate(
                    () => window.nextGridInteractionFixture.grid.getHierarchyCounts()?.visibleNodes,
                ),
            )
            .toBe(2200);
        await expect
            .poll(() => page.evaluate(() => window.nextGridInteractionFixture.stats.frames.length))
            .toBeGreaterThan(frames);
        await expect
            .poll(() =>
                page.evaluate(
                    () => window.nextGridInteractionFixture.stats.frames.at(-1)?.viewport.scrollTop,
                ),
            )
            .toBe(25 * 37 + 7);
        expect(
            await page.evaluate(
                () => window.nextGridInteractionFixture.grid.getState().pagination.page,
            ),
        ).toBe(1);
        await page.evaluate(() =>
            window.nextGridInteractionFixture.resolveServerAnchor(100, { rootCount: 20 }),
        );
        // The earlier in-flight root range cannot overwrite the newer accepted final count.
        await expect
            .poll(() =>
                page.evaluate(() => {
                    const state = window.nextGridInteractionFixture.grid.getDatasourceState();
                    return (
                        state?.rowModelType === 'serverSide' &&
                        state.blocks.some(
                            (block) => block.startRow === 100 && block.status === 'error',
                        )
                    );
                }),
            )
            .toBe(true);
        expect(
            await page.evaluate(
                () => window.nextGridInteractionFixture.grid.getState().pagination.page,
            ),
        ).toBe(1);
        await page.evaluate(() => {
            window.nextGridInteractionFixture.grid.retryFailedRows();
            window.nextGridInteractionFixture.resolveServerAnchor(100, { rootCount: 20 });
        });
        await expect
            .poll(() =>
                page.evaluate(
                    () => window.nextGridInteractionFixture.grid.getState().pagination.page,
                ),
            )
            .toBe(0);
        const scroll = await viewport.evaluate((element) => ({
            top: element.scrollTop,
            max: element.scrollHeight - element.clientHeight,
        }));
        expect(scroll.top).toBeLessThanOrEqual(scroll.max);
    });
    test('new user scroll intent after an accepted response wins over the prior bound anchor', async ({
        page,
    }) => {
        const viewport = page.locator('.grid-body-viewport');
        await viewport.evaluate((element) => {
            element.scrollTop = 95 * 37 + 7;
        });
        await expect
            .poll(() =>
                page.evaluate(
                    () => window.nextGridInteractionFixture.stats.frames.at(-1)?.viewport.scrollTop,
                ),
            )
            .toBe(95 * 37 + 7);
        await page.evaluate(async () => {
            window.nextGridInteractionFixture.resolveServerAnchor(80);
            for (let turn = 0; turn < 20; turn++) await Promise.resolve();
            const element = document.querySelector<HTMLElement>('.grid-body-viewport')!;
            element.scrollTop = 50 * 37 + 3;
            element.dispatchEvent(new Event('scroll'));
        });
        await expect
            .poll(() =>
                page.evaluate(
                    () => window.nextGridInteractionFixture.stats.frames.at(-1)?.viewport.scrollTop,
                ),
            )
            .toBe(50 * 37 + 3);
        await page.evaluate(() => window.nextGridInteractionFixture.grid.setQuickFilter('fresh'));
        await expect
            .poll(() =>
                page.evaluate(
                    () => window.nextGridInteractionFixture.stats.frames.at(-1)?.viewport.scrollTop,
                ),
            )
            .toBe(0);
    });
    test('million-root scaled refinement preserves the anchor with native-pixel precision and bounded demand/DOM', async ({
        page,
    }) => {
        await page.evaluate(() =>
            window.nextGridInteractionFixture.createServerHierarchy({
                anchor: true,
                anchorCount: 1_000_000,
                rowHeight: 37,
            }),
        );
        const viewport = page.locator('.grid-body-viewport');
        await viewport.evaluate((element) => {
            const logicalMax = 1_000_000 * 37 - element.clientHeight;
            const physicalMax = element.scrollHeight - element.clientHeight;
            element.scrollTop = ((500_095 * 37 + 7) / logicalMax) * physicalMax;
        });
        await expect
            .poll(() =>
                page.evaluate(
                    () =>
                        window.nextGridInteractionFixture.stats.frames.at(-1)?.rowRange.first ?? 0,
                ),
            )
            .toBeGreaterThan(499_000);
        const before = await viewport.evaluate((element) => {
            const physicalMax = element.scrollHeight - element.clientHeight;
            const logical =
                (element.scrollTop / physicalMax) * (1_000_000 * 37 - element.clientHeight);
            const index = Math.floor(logical / 37);
            return {
                index,
                intra: logical - index * 37,
                block: Math.floor(index / 20) * 20,
                physicalMax,
                height: element.clientHeight,
            };
        });
        await page.evaluate(
            (start) =>
                window.nextGridInteractionFixture.resolveServerAnchor(start, {
                    rootCount: 1_000_000,
                }),
            before.block,
        );
        const index = before.index + before.index - before.block;
        const expected =
            ((index * 37 + before.intra) / (1_000_020 * 37 - before.height)) * before.physicalMax;
        await expect
            .poll(() =>
                viewport.evaluate(
                    (element, target) => Math.abs(element.scrollTop - target),
                    expected,
                ),
            )
            .toBeLessThanOrEqual(1);
        await expect(
            page.locator(
                `.grid-body-pinned-left .grid-row[data-row-index="${index}"] .grid-group-label`,
            ),
        ).toHaveText(`Group ${before.index}`);
        const offset = await page
            .locator(`.grid-body-pinned-left .grid-row[data-row-index="${index}"]`)
            .evaluate(
                (element) =>
                    element.getBoundingClientRect().top -
                    document.querySelector('.grid-body-viewport')!.getBoundingClientRect().top,
            );
        const logicalPixel = (1_000_020 * 37 - before.height) / before.physicalMax;
        expect(Math.abs(offset + before.intra)).toBeLessThanOrEqual(logicalPixel + 1);
        const bounds = await page.evaluate(() => ({
            rows: window.nextGridInteractionFixture.stats.frames.at(-1)!.dom.allocatedRows,
            requests: window.nextGridInteractionFixture.serverStats().requests.length,
        }));
        expect(bounds.rows).toBeLessThanOrEqual(Math.ceil(before.height / 37) + 17);
        expect(bounds.requests).toBeLessThanOrEqual(Math.ceil(before.height / 37) + 20);
        await page.screenshot({ path: test.info().outputPath('remote-anchor-million.png') });
    });
    test('eviction across expanded parents preserves skeleton ranks, source identity and the restored scroll anchor on revisit', async ({
        page,
    }) => {
        const viewport = page.locator('.grid-body-viewport');
        await viewport.evaluate((element) => {
            element.scrollTop = 95 * 37 + 7;
        });
        await expect
            .poll(() =>
                page.evaluate(
                    () => window.nextGridInteractionFixture.stats.frames.at(-1)?.viewport.scrollTop,
                ),
            )
            .toBe(95 * 37 + 7);
        await page.evaluate(() => window.nextGridInteractionFixture.resolveServerAnchor(80));
        await expect
            .poll(() => viewport.evaluate((element) => element.scrollTop))
            .toBe(110 * 37 + 7);
        await expect
            .poll(() =>
                page.evaluate(() =>
                    window.nextGridInteractionFixture
                        .serverStats()
                        .requests.some(
                            (request) => request.groupKeys?.[0] === JSON.stringify(['number', 99]),
                        ),
                ),
            )
            .toBe(true);
        await page.evaluate(() => {
            for (const parent of [95, 96, 97, 98, 99])
                window.nextGridInteractionFixture.resolveServerAnchor(0, { parent });
        });
        await expect(
            page.locator(
                '.grid-body-center-content .grid-row[data-row-index="111"] [data-column-id="id"]',
            ),
        ).toHaveText('95000');
        const before = await page.evaluate(() => {
            const grid = window.nextGridInteractionFixture.grid;
            const node = grid.getDisplayedRowNode(111);
            if (node?.kind !== 'leaf') throw new Error('Expected real loaded leaf');
            return {
                key: node.key,
                sourceIndex: node.sourceIndex,
                generation: grid.getDatasourceState()?.generation,
            };
        });
        await viewport.evaluate((element) => {
            element.scrollTop = 30 * 37 + 7;
        });
        await expect
            .poll(() =>
                page.evaluate(
                    () => window.nextGridInteractionFixture.stats.frames.at(-1)?.viewport.scrollTop,
                ),
            )
            .toBe(30 * 37 + 7);
        await page.evaluate(() => window.nextGridInteractionFixture.resolveServerAnchor(20));
        await expect
            .poll(() => viewport.evaluate((element) => element.scrollTop))
            .toBe(40 * 37 + 7);
        await expect
            .poll(() =>
                page.evaluate(
                    () =>
                        window.nextGridInteractionFixture.grid.getHierarchyCounts()?.loadedDataRows,
                ),
            )
            .toBe(0);
        await viewport.evaluate((element) => {
            element.scrollTop = 130 * 37 + 7;
        });
        await expect
            .poll(() =>
                page.evaluate(
                    () => window.nextGridInteractionFixture.stats.frames.at(-1)?.viewport.scrollTop,
                ),
            )
            .toBe(130 * 37 + 7);
        const cell = page.locator(
            '.grid-body-center-content .grid-row[data-row-index="131"] [data-column-id="id"]',
        );
        await expect(cell).toHaveClass(/grid-cell-loading/);
        expect(
            await page.evaluate(() =>
                window.nextGridInteractionFixture.grid.getDisplayedRowNode(131),
            ),
        ).toBe(undefined);
        await page.evaluate(() =>
            window.nextGridInteractionFixture.resolveServerAnchor(0, { parent: 95 }),
        );
        await expect(cell).toHaveText('95000');
        const after = await page.evaluate(() => {
            const grid = window.nextGridInteractionFixture.grid;
            const node = grid.getDisplayedRowNode(131);
            if (node?.kind !== 'leaf') throw new Error('Expected reloaded real leaf');
            return {
                key: node.key,
                sourceIndex: node.sourceIndex,
                generation: grid.getDatasourceState()?.generation,
            };
        });
        expect(after).toEqual(before);
        expect(await viewport.evaluate((element) => element.scrollTop)).toBe(130 * 37 + 7);
    });
});
