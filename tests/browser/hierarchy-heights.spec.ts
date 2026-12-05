import { expect, test } from '@playwright/test';

for (const noId of [false, true])
    test(`server hierarchy invalidates collapsed loaded rows without fetching and retires source epochs (noId=${noId})`, async ({
        page,
    }) => {
        await page.goto(`/hierarchy-heights.html?mode=remote&noid=${noId ? 1 : 0}`);
        await expect(page.locator('#status')).toHaveText('ready');
        const cell = page.locator('.grid-row[data-row-index="1"] [data-column-id="id"]');
        await expect(cell).toHaveText('r0');
        const saved = await page.evaluate(async () => {
            const app = await import('./hierarchy-heights.ts');
            const key = app.grid.getDisplayedRowNode(1)!.key;
            app.grid.collapseAllGroups();
            const before = {
                state: app.grid.getState(),
                requests: app.requests,
                calls: app.heightCalls(),
                events: app.modelEvents,
            };
            app.rows[0].height = 70.5;
            app.grid.resetRowHeights([{ kind: 'node', key }]);
            const after = {
                state: app.grid.getState(),
                requests: app.requests,
                calls: app.heightCalls(),
                events: app.modelEvents,
            };
            app.grid.expandAllGroups();
            return { key, before, after };
        });
        expect(saved.after.state).toEqual(saved.before.state);
        expect(saved.after.requests).toBe(saved.before.requests);
        expect(saved.after.calls).toBe(saved.before.calls + 1);
        expect(saved.after.events).toBe(saved.before.events);
        await expect(cell).toHaveText('r0');
        await expect
            .poll(() =>
                cell.locator('..').evaluate((element) => element.getBoundingClientRect().height),
            )
            .toBe(70.5);
        const requestsBefore = await page.evaluate(async () => {
            const app = await import('./hierarchy-heights.ts');
            const count = app.requests;
            app.grid.setDatasourceContext({ version: 2 });
            return count;
        });
        await expect
            .poll(async () =>
                page.evaluate(async () => (await import('./hierarchy-heights.ts')).requests),
            )
            .toBeGreaterThan(requestsBefore);
        await expect(cell).toHaveText('r0');
        // The old row stays on screen while the new context reloads, so the reset is retried
        // until the reloaded hierarchy knows the node.
        const reset = (): Promise<string> =>
            page.evaluate(async (key) => {
                const app = await import('./hierarchy-heights.ts');
                try {
                    app.grid.resetRowHeights([{ kind: 'node', key }]);
                    return '';
                } catch (cause) {
                    return String(cause);
                }
            }, saved.key);
        if (noId) await expect.poll(reset).toMatch(/epoch/i);
        else await expect.poll(reset).toBe('');
    });

test('server hierarchy height changes preserve the fractional anchor and bounded end reachability', async ({
    page,
}) => {
    await page.goto('/hierarchy-heights.html?mode=remote&direction=rtl&hold-block');
    await expect(page.locator('#status')).toHaveText('ready');
    await expect(page.locator('.grid-row[data-row-index="1"] [data-column-id="id"]')).toHaveText(
        'r0',
    );
    await page.locator('.grid-body-viewport').evaluate((element) => {
        element.scrollTop = 150;
    });
    const anchor = page.locator('.grid-row [data-column-id="id"]').filter({ hasText: /^r7$/ });
    await expect(anchor).toBeVisible();
    await expect
        .poll(() =>
            page.evaluate(async () => (await import('./hierarchy-heights.ts')).hasHeldBlock()),
        )
        .toBe(true);
    const before = (await anchor.boundingBox())!.y;
    const mutation = await page.evaluate(async () => {
        const app = await import('./hierarchy-heights.ts');
        const before = app.grid.getState();
        const events = app.modelEvents;
        app.rows[0].height = 90.5;
        app.grid.resetRowHeights([{ rowId: 'r0' }]);
        const afterReset = app.modelEvents;
        app.releaseHeldBlock();
        return { before, events, afterReset };
    });
    expect(mutation.afterReset).toBe(mutation.events);
    await expect
        .poll(() => page.evaluate(async () => (await import('./hierarchy-heights.ts')).modelEvents))
        .toBeGreaterThan(mutation.events);
    await expect
        .poll(async () => Math.abs((await anchor.boundingBox())!.y - before))
        .toBeLessThanOrEqual(1);
    const after = await page.evaluate(async (events) => {
        const app = await import('./hierarchy-heights.ts');
        return { state: app.grid.getState(), sources: app.modelEventSources.slice(events) };
    }, mutation.events);
    expect(after.state).toEqual(mutation.before);
    // The held block is published after the height command, independently of it.
    expect(after.sources).toContain('datasource');
    expect(after.sources.filter((source) => source !== 'datasource')).toEqual([]);
    await page.locator('.grid-body-viewport').evaluate((element) => {
        element.scrollTop = 0;
    });
    await expect(page.locator('.grid-row[data-row-index="1"][role="row"]')).toHaveCSS(
        'height',
        '90.5px',
    );
    await page.locator('.grid-body-viewport').evaluate((element) => {
        element.scrollTop = element.scrollHeight;
    });
    await expect
        .poll(() =>
            page.evaluate(async () => {
                const app = await import('./hierarchy-heights.ts');
                const last = app.grid.getHierarchyCounts()!.pageNodes - 1;
                return (
                    document.querySelector(
                        `.grid-row[data-row-index="${last}"] [data-column-id="value"]`,
                    ) !== null
                );
            }),
        )
        .toBe(true);
    const bounds = await page.evaluate(
        async () => (await import('./hierarchy-heights.ts')).frames.at(-1)!.dom,
    );
    expect(bounds.allocatedRows).toBeLessThan(100);
});

test('server hierarchy publishes loaded pixels through its existing surfaces', async ({ page }) => {
    await page.goto('/hierarchy-heights.html?mode=remote');
    await expect(page.locator('#status')).toHaveText('ready');
    await expect
        .poll(() => page.locator('.grid-row [data-column-id="id"]').allTextContents())
        .toContain('r0');
    await expect
        .poll(() =>
            page.evaluate(async () => {
                const { grid } = await import('./hierarchy-heights.ts');
                const rows = Array.from(
                    document.querySelectorAll<HTMLElement>('.grid-row[data-row-index]'),
                )
                    .filter((element) => element.style.display !== 'none')
                    .map((element) => ({
                        element,
                        node: grid.getDisplayedRowNode(Number(element.dataset.rowIndex)),
                    }))
                    .filter((entry) => entry.node !== undefined);
                return (
                    rows.length > 0 &&
                    rows.every(({ element, node }) => {
                        const expected =
                            node!.kind === 'leaf'
                                ? node!.data.height
                                : node!.kind === 'aggregate'
                                  ? 15.5
                                  : 31.5;
                        return Math.abs(element.getBoundingClientRect().height - expected) < 0.01;
                    })
                );
            }),
        )
        .toBe(true);
});

test('server hierarchy resets heights once, repairs native failure and composes expansion atomically', async ({
    page,
}) => {
    await page.goto('/hierarchy-heights.html?mode=remote');
    await expect(page.locator('#status')).toHaveText('ready');
    const cell = page.locator('.grid-row[data-row-index="1"] [data-column-id="id"]');
    await expect(cell).toHaveText('r0');
    const reset = await page.evaluate(async () => {
        const app = await import('./hierarchy-heights.ts');
        const state = app.grid.getState();
        const calls = app.heightCalls();
        const events = app.modelEvents;
        app.rows[0].height = 80;
        app.failNextSurfaceCommit();
        let failure = false;
        try {
            app.grid.resetRowHeights([{ rowId: 'r0' }]);
        } catch {
            failure = true;
        }
        return { state, calls, events, failure };
    });
    expect(reset.failure).toBe(true);
    await expect
        .poll(() =>
            cell.locator('..').evaluate((element) => element.getBoundingClientRect().height),
        )
        .toBe(80);
    const result = await page.evaluate(async () => {
        const app = await import('./hierarchy-heights.ts');
        const after = {
            calls: app.heightCalls(),
            events: app.modelEvents,
            state: app.grid.getState(),
        };
        app.setHeightFailure(true);
        let rejected = false;
        try {
            app.grid.resetRowHeights([{ rowId: 'r0' }]);
        } catch {
            rejected = true;
        }
        app.setHeightFailure(false);
        app.grid.collapseAllGroups();
        app.grid.expandAllGroups();
        return { after, rejected };
    });
    expect(result.after.calls).toBe(reset.calls + 1);
    expect(result.after.events).toBe(reset.events);
    expect(result.after.state).toEqual(reset.state);
    expect(result.rejected).toBe(true);
    await expect(cell).toHaveText('r0');
    await expect
        .poll(() =>
            cell.locator('..').evaluate((element) => element.getBoundingClientRect().height),
        )
        .toBe(80);
});

for (const mode of ['group', 'tree', 'nested'])
    for (const direction of ['ltr', 'rtl']) {
        test(`explicit height reset is address-scoped and geometry-only (${mode}, ${direction})`, async ({
            page,
        }) => {
            await page.goto(`/hierarchy-heights.html?direction=${direction}&mode=${mode}`);
            await expect(page.locator('#status')).toHaveText('ready');
            const result = await page.evaluate(async () => {
                const fixture = await import('./hierarchy-heights.ts');
                const { grid, rows } = fixture;
                let events = 0;
                grid.addEventListener('modelUpdated', () => events++);
                const before = grid.getState();
                rows[0].height = 80;
                grid.resetRowHeights([{ rowId: 'r0' }]);
                const after = grid.getState();
                fixture.setHeightFailure(true);
                let rejected = false;
                try {
                    grid.resetRowHeights([{ rowId: 'r0' }]);
                } catch {
                    rejected = true;
                }
                fixture.setHeightFailure(false);
                return { events, before, after, rejected };
            });
            expect(result.events).toBe(0);
            expect(result.after).toEqual(result.before);
            expect(result.rejected).toBe(true);
            await expect
                .poll(() =>
                    page
                        .locator('.grid-row[data-row-index="1"]')
                        .first()
                        .evaluate((element) => element.getBoundingClientRect().height),
                )
                .toBe(80);
        });
        test(`client height query changes and state restore bind current identities (${mode}, ${direction})`, async ({
            page,
        }) => {
            await page.goto(`/hierarchy-heights.html?direction=${direction}&mode=${mode}`);
            await page.waitForFunction(
                () => document.querySelector('#status')?.textContent !== 'loading',
            );
            expect(await page.locator('#status').textContent()).toBe('ready');
            const saved = await page.evaluate(async () => {
                const { grid } = await import('./hierarchy-heights.ts');
                const state = grid.getState();
                grid.setSortModel([{ colId: 'team', direction: 'desc' }]);
                grid.setFilterModel({ team: { type: 'text', operator: 'equals', value: 'G3' } });
                return state;
            });
            await expect
                .poll(() =>
                    page.evaluate(
                        async () =>
                            (await import('./hierarchy-heights.ts')).grid.getHierarchyCounts()!
                                .pageNodes,
                    ),
                )
                .toBe(33);
            await expect(
                page.locator('.grid-row[data-row-index="1"] [data-column-id="id"]'),
            ).toHaveText('r90');
            const validate = async (): Promise<void> => {
                const comparisons = await page.evaluate(async () => {
                    const { grid } = await import('./hierarchy-heights.ts');
                    return Array.from(
                        document.querySelectorAll<HTMLElement>('.grid-row[data-row-index]'),
                    )
                        .filter((element) => element.style.display !== 'none')
                        .map((element) => {
                            const node = grid.getDisplayedRowNode(
                                Number(element.dataset.rowIndex),
                            )!;
                            const expected =
                                node.kind === 'leaf' || (node.kind === 'tree' && node.hasData)
                                    ? node.data.height
                                    : node.kind === 'aggregate'
                                      ? 15.5
                                      : 31.5;
                            return { actual: element.getBoundingClientRect().height, expected };
                        });
                });
                expect(comparisons.length).toBeGreaterThan(0);
                for (const value of comparisons)
                    expect(value.actual).toBeCloseTo(value.expected, 3);
            };
            await validate();
            await page.evaluate(async (state) => {
                const { grid } = await import('./hierarchy-heights.ts');
                grid.applyState(state);
            }, saved);
            await expect
                .poll(() =>
                    page.evaluate(
                        async () =>
                            (await import('./hierarchy-heights.ts')).grid.getHierarchyCounts()!
                                .pageNodes,
                    ),
                )
                .toBe(193);
            await expect(
                page.locator('.grid-row[data-row-index="1"] [data-column-id="id"]'),
            ).toHaveText('r0');
            await validate();
        });

        test(`client height presentation repairs once without callback replay (${mode}, ${direction})`, async ({
            page,
        }) => {
            await page.goto(`/hierarchy-heights.html?direction=${direction}&mode=${mode}`);
            await page.waitForFunction(
                () => document.querySelector('#status')?.textContent !== 'loading',
            );
            expect(await page.locator('#status').textContent()).toBe('ready');
            await page.evaluate(async () => {
                const { grid } = await import('./hierarchy-heights.ts');
                grid.ensureCellVisible({ row: { rowId: 'r80' }, colId: 'id' }, 'end');
            });
            const cell = page
                .locator('.grid-cell[data-column-id="id"]')
                .filter({ hasText: /^r80$/ });
            await expect(cell).toBeVisible();
            const top = (await cell.boundingBox())!.y;
            const mutation = await page.evaluate(async () => {
                const app = await import('./hierarchy-heights.ts');
                const before = app.heightCalls();
                const frame = app.frames.at(-1)!.frame;
                const events = app.modelEvents;
                app.failNextSurfaceCommit();
                app.grid.applyRowTransaction({
                    update: [{ rowId: 'r0', data: { ...app.rows[0], height: 80 } }],
                });
                return { before, frame, events, count: app.grid.getHierarchyCounts()!.pageNodes };
            });
            await expect
                .poll(async () => Math.abs((await cell.boundingBox())!.y - top))
                .toBeLessThanOrEqual(1);
            await expect
                .poll(() =>
                    page.evaluate(async () => {
                        const app = await import('./hierarchy-heights.ts');
                        return app.frames.at(-1)!.frame;
                    }),
                )
                .toBeGreaterThan(mutation.frame);
            const after = await page.evaluate(async () => {
                const app = await import('./hierarchy-heights.ts');
                const row = app.grid.getDisplayedRowNode(1)!;
                return {
                    callbacks: app.heightCalls(),
                    events: app.modelEvents,
                    height:
                        row.kind === 'leaf' || (row.kind === 'tree' && row.hasData)
                            ? row.data.height
                            : null,
                };
            });
            expect(after.callbacks).toBe(mutation.before + mutation.count);
            expect(after.events).toBe(mutation.events + 1);
            expect(after.height).toBe(80);
        });

        test(`client hierarchy pixel heights share pins, endpoints and page windows (${mode}, ${direction})`, async ({
            page,
        }) => {
            await page.goto(`/hierarchy-heights.html?direction=${direction}&mode=${mode}`);
            await page.waitForFunction(
                () => document.querySelector('#status')?.textContent !== 'loading',
            );
            expect(await page.locator('#status').textContent()).toBe('ready');
            const row = page.locator('.grid-row[data-row-index="1"] [data-column-id="id"]');
            await expect(row).toBeVisible();
            const initial = await page.evaluate(async () => {
                const app = await import('./hierarchy-heights.ts');
                const fragments = Array.from(
                    document.querySelectorAll<HTMLElement>('.grid-row[data-row-index="1"]'),
                ).map((e) => {
                    const rect = e.getBoundingClientRect();
                    return { top: rect.top, height: rect.height };
                });
                return {
                    fragments,
                    count: app.grid.getHierarchyCounts()!.pageNodes,
                    callbacks: app.heightCalls(),
                };
            });
            expect(initial.count).toBe(193);
            expect(initial.fragments).toHaveLength(3);
            for (const fragment of initial.fragments) {
                expect(fragment.height).toBeCloseTo(13.5, 3);
                expect(fragment.top).toBeCloseTo(initial.fragments[0].top, 3);
            }
            await page.locator('.grid-body-viewport').evaluate((e) => {
                e.scrollTop = e.scrollHeight;
            });
            await expect(
                page.locator('.grid-row[data-row-index="192"] [data-column-id="value"]'),
            ).toBeVisible();
            const end = await page.evaluate(async () => {
                const app = await import('./hierarchy-heights.ts');
                return { callbacks: app.heightCalls(), dom: app.frames.at(-1)!.dom };
            });
            expect(end.callbacks).toBe(initial.callbacks);
            expect(end.dom.allocatedRows).toBeLessThan(100);
            await page.evaluate(async () => {
                const { grid } = await import('./hierarchy-heights.ts');
                grid.collapseAllGroups();
            });
            await expect
                .poll(() =>
                    page.evaluate(
                        async () =>
                            (await import('./hierarchy-heights.ts')).grid.getHierarchyCounts()!
                                .pageNodes,
                    ),
                )
                .toBe(7);
            await page.evaluate(async () => {
                const { grid } = await import('./hierarchy-heights.ts');
                grid.expandAllGroups();
            });
            await expect
                .poll(() =>
                    page.evaluate(
                        async () =>
                            (await import('./hierarchy-heights.ts')).grid.getHierarchyCounts()!
                                .pageNodes,
                    ),
                )
                .toBe(193);
            await page.evaluate(async () => {
                const { grid } = await import('./hierarchy-heights.ts');
                grid.setPaginationState({ enabled: true, page: 1, pageSize: 5 });
            });
            await expect
                .poll(() =>
                    page.evaluate(
                        async () =>
                            (await import('./hierarchy-heights.ts')).grid.getHierarchyCounts()!
                                .pageNodes,
                    ),
                )
                .toBe(5);
            await expect(
                page.locator('.grid-row[data-row-index="0"] [data-column-id="id"]'),
            ).toHaveText('r4');
            expect(
                await page
                    .locator('.grid-row[data-row-index="0"]')
                    .first()
                    .evaluate((e) => e.getBoundingClientRect().height),
            ).toBeCloseTo(13.5, 3);
        });

        test(`client hierarchy height updates preserve scroll anchor and reject callback failures (${mode}, ${direction})`, async ({
            page,
        }) => {
            await page.goto(`/hierarchy-heights.html?direction=${direction}&mode=${mode}`);
            await page.waitForFunction(
                () => document.querySelector('#status')?.textContent !== 'loading',
            );
            expect(await page.locator('#status').textContent()).toBe('ready');
            await page.evaluate(async () => {
                const { grid } = await import('./hierarchy-heights.ts');
                grid.ensureCellVisible({ row: { rowId: 'r80' }, colId: 'id' }, 'end');
            });
            const cell = page
                .locator('.grid-cell[data-column-id="id"]')
                .filter({ hasText: /^r80$/ });
            await expect(cell).toBeVisible();
            const top = (await cell.boundingBox())!.y;
            const update = await page.evaluate(async () => {
                const app = await import('./hierarchy-heights.ts');
                const viewport = document.querySelector('.grid-body-viewport')!;
                const before = { state: app.grid.getState(), top: viewport.scrollTop };
                app.setHeightFailure(true);
                let error = '';
                try {
                    app.grid.applyRowTransaction({
                        update: [{ rowId: 'r0', data: { ...app.rows[0], height: 80 } }],
                    });
                } catch (cause) {
                    error = String(cause);
                }
                const after = { state: app.grid.getState(), top: viewport.scrollTop };
                app.setHeightFailure(false);
                app.grid.applyRowTransaction({
                    update: [{ rowId: 'r0', data: { ...app.rows[0], height: 80 } }],
                });
                return { before, after, error };
            });
            expect(update.error).toContain('Height callback rejected');
            expect(update.after).toEqual(update.before);
            await expect
                .poll(async () => Math.abs((await cell.boundingBox())!.y - top))
                .toBeLessThanOrEqual(1);
            await expect
                .poll(() =>
                    page.evaluate(async () => {
                        const { frames } = await import('./hierarchy-heights.ts');
                        return frames.at(-1)?.rowRange.first;
                    }),
                )
                .toBeGreaterThan(0);
        });
    }
