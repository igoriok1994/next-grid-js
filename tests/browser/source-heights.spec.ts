import { expect, test } from '@playwright/test';

for (const noId of [false, true])
    test(`loaded remote off-page heights reset without fetching holes (noId=${noId})`, async ({
        page,
    }) => {
        await page.goto(`/source-heights.html?mode=serverSide&noid=${Number(noId)}`);
        await expect(page.locator('#status')).toHaveText('ready');
        await expect(
            page.locator('.grid-row[data-row-index="0"] [data-column-id="id"]'),
        ).toHaveText('r0');
        await page.evaluate(async () =>
            (await import('./source-heights.ts')).grid.setPaginationState({
                enabled: true,
                page: 0,
                pageSize: 10,
            }),
        );
        await expect
            .poll(() =>
                page.locator('.grid-body-content').evaluate((element) => element.style.height),
            )
            .toBe('226px');
        const result = await page.evaluate(async () => {
            const fixture = await import('./source-heights.ts');
            const { grid } = fixture;
            const before = grid.getState();
            const reads = fixture.reads;
            const loaded = grid.getDatasourceState()!.loadedRows;
            let calls = fixture.callbacks;
            grid.resetRowHeights();
            const all = fixture.callbacks - calls;
            const address = fixture.heightAddresses.get('r40')!;
            fixture.heightOverrides.set(40, 125);
            calls = fixture.callbacks;
            grid.resetRowHeights([address]);
            const point = fixture.callbacks - calls;
            const after = grid.getState();
            return { address, all, loaded, point, before, after, reads: fixture.reads - reads };
        });
        expect(result.all).toBe(result.loaded);
        expect(result.point).toBe(1);
        expect(result.reads).toBe(0);
        expect(result.after).toEqual(result.before);
        if (noId) expect(result.address).toMatchObject({ kind: 'source', sourceIndex: 40 });
        else expect(result.address).toEqual({ rowId: 'r40' });
        await page.evaluate(async () =>
            (await import('./source-heights.ts')).grid.setPaginationState({
                enabled: true,
                page: 4,
                pageSize: 10,
            }),
        );
        await expect(
            page.locator('.grid-row[data-row-index="0"] [data-column-id="id"]'),
        ).toHaveText('r40');
        await expect
            .poll(() =>
                page
                    .locator('.grid-row[data-row-index="0"]')
                    .first()
                    .evaluate((element) => element.getBoundingClientRect().height),
            )
            .toBe(125);
        await page.evaluate(async () =>
            (await import('./source-heights.ts')).grid.setDatasourceContext('new epoch'),
        );
        await expect
            .poll(() =>
                page.evaluate(
                    async () =>
                        (await import('./source-heights.ts')).grid.getDatasourceState()!.loadedRows,
                ),
            )
            .toBeGreaterThan(0);
        const stale = await page.evaluate(async (address) => {
            await new Promise<void>((resolve) =>
                requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
            );
            const fixture = await import('./source-heights.ts');
            try {
                fixture.grid.resetRowHeights([address]);
                return '';
            } catch (cause) {
                return String(cause);
            }
        }, result.address);
        if (noId) expect(stale).toContain('Stale height source epoch');
        else expect(stale).toBe('');
    });

for (const noId of [false, true])
    test(`flat height native failure repairs without callback or event replay (noId=${noId})`, async ({
        page,
    }) => {
        await page.goto(`/source-heights.html?mode=client&noid=${Number(noId)}`);
        await expect(page.locator('#status')).toHaveText('ready');
        await page.locator('.grid-body-viewport').evaluate((element) => {
            element.scrollTop = 200;
        });
        const result = await page.evaluate(async () => {
            await new Promise<void>((resolve) =>
                requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
            );
            const fixture = await import('./source-heights.ts');
            let events = 0;
            fixture.grid.addEventListener('modelUpdated', () => events++);
            const before = fixture.callbacks;
            fixture.clientRows[0].height += 20;
            fixture.failNextSurfaceCommit();
            let message = '';
            try {
                fixture.grid.resetRowHeights();
            } catch (cause) {
                message = String(cause);
            }
            await new Promise<void>((resolve) =>
                requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
            );
            return {
                calls: fixture.callbacks - before,
                events,
                message,
                errors: fixture.errors,
                top: document.querySelector('.grid-body-viewport')!.scrollTop,
            };
        });
        expect(result.message).toContain('Injected flat height surface failure');
        expect(result.calls).toBe(100);
        expect(result.events).toBe(0);
        expect(result.errors).toHaveLength(1);
        expect(result.top).toBe(220);
    });

for (const noId of [false, true])
    test(`flat off-page height reset preserves page/filter and validates source epochs (noId=${noId})`, async ({
        page,
    }) => {
        await page.goto(`/source-heights.html?mode=client&noid=${Number(noId)}`);
        await expect(page.locator('#status')).toHaveText('ready');
        const result = await page.evaluate(async () => {
            const fixture = await import('./source-heights.ts');
            const { grid, clientRows } = fixture;
            grid.setPaginationState({ enabled: true, page: 0, pageSize: 10 });
            grid.setFilterModel({ id: { type: 'text', operator: 'equals', value: 'r0' } });
            let events = 0;
            grid.addEventListener('modelUpdated', () => events++);
            const before = grid.getState();
            let calls = fixture.callbacks;
            grid.resetRowHeights();
            const all = fixture.callbacks - calls;
            const address = fixture.heightAddresses.get('r40')!;
            clientRows[40].height = 100;
            calls = fixture.callbacks;
            grid.resetRowHeights([address]);
            const point = fixture.callbacks - calls;
            const after = grid.getState();
            const geometryEvents = events;
            grid.setFilterModel({});
            grid.setPaginationState({ enabled: true, page: 4, pageSize: 10 });
            return { all, point, address, before, after, geometryEvents };
        });
        expect(result.all).toBe(100);
        expect(result.point).toBe(1);
        expect(result.geometryEvents).toBe(0);
        expect(result.after).toEqual(result.before);
        if (noId)
            expect(result.address).toMatchObject({
                kind: 'source',
                sourceIndex: 40,
                dataEpoch: expect.any(String),
            });
        else expect(result.address).toEqual({ rowId: 'r40' });
        await expect(
            page.locator('.grid-row[data-row-index="0"] [data-column-id="id"]'),
        ).toHaveText('r40');
        await expect
            .poll(() =>
                page
                    .locator('.grid-row[data-row-index="0"]')
                    .first()
                    .evaluate((element) => element.getBoundingClientRect().height),
            )
            .toBe(100);
        const rejected = await page.evaluate(async () => {
            const fixture = await import('./source-heights.ts');
            fixture.clientRows[60].height = 1;
            const before = fixture.grid.getState();
            let message = '';
            try {
                fixture.grid.resetRowHeights();
            } catch (cause) {
                message = String(cause);
            }
            fixture.clientRows[60].height = 13.5;
            return { before, after: fixture.grid.getState(), message };
        });
        expect(rejected.message).toContain('bounds');
        expect(rejected.after).toEqual(rejected.before);
        const stale = await page.evaluate(async (address) => {
            const fixture = await import('./source-heights.ts');
            fixture.grid.setRowData(fixture.clientRows.map((row) => ({ ...row })));
            try {
                fixture.grid.resetRowHeights([address]);
                return '';
            } catch (cause) {
                return String(cause);
            }
        }, result.address);
        if (noId) expect(stale).toContain('Stale height source epoch');
        else expect(stale).toBe('');
    });

for (const narrow of [false, true])
    test(`external allocation-limit growth clips the admitted viewport and recovers on resize (narrow=${narrow})`, async ({
        page,
    }) => {
        await page.goto('/source-heights.html');
        await expect(page.locator('#status')).toHaveText('ready');
        await page.locator('#grid').evaluate((element, narrow) => {
            element.style.height = '60000px';
            if (narrow) element.style.width = '100px';
        }, narrow);
        await expect(page.locator('.grid-container')).toHaveClass(/grid-layout-limited/);
        expect(
            await page.locator('.grid-body-viewport').evaluate((element) => element.clientHeight),
        ).toBeLessThan(280);
        expect(await page.locator('.grid-row').count()).toBeLessThan(250);
        expect(
            await page.evaluate(async () => (await import('./source-heights.ts')).errors),
        ).toHaveLength(1);
        await page.locator('#grid').evaluate((element) => {
            element.style.height = '280px';
            element.style.width = '720px';
        });
        await expect(page.locator('.grid-container')).not.toHaveClass(/grid-layout-limited/);
        await expect(
            page.locator('.grid-row[data-row-index="0"] [data-column-id="id"]'),
        ).toHaveText('r0');
    });

for (const mode of ['direct', 'infinite', 'serverSide', 'viewport'])
    test(`${mode} callback failure holds its token and reset recovers without a source scan`, async ({
        page,
    }) => {
        await page.goto(`/source-heights.html?mode=${mode}`);
        await expect(page.locator('#status')).toHaveText('ready');
        await expect
            .poll(() =>
                page
                    .locator('.grid-row[data-row-index="0"]')
                    .first()
                    .evaluate((element) => element.getBoundingClientRect().height),
            )
            .toBe(13.5);
        await page.evaluate(async () => {
            (await import('./source-heights.ts')).setFailure(true);
            document.querySelector('.grid-body-viewport')!.scrollTop = 3_000_000;
        });
        await expect(
            page.getByText('Unable to prepare row heights', { exact: true }),
        ).toBeVisible();
        const capture = async (): Promise<{ callbacks: number; errors: number }> =>
            page.evaluate(async () => {
                await new Promise<void>((resolve) =>
                    requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
                );
                const fixture = await import('./source-heights.ts');
                return { callbacks: fixture.callbacks, errors: fixture.errors.length };
            });
        const blocked = await capture();
        expect(blocked.errors).toBeGreaterThan(0);
        expect(await capture()).toEqual(blocked);
        const calls = await page.evaluate(async () => {
            const fixture = await import('./source-heights.ts');
            fixture.setFailure(false);
            const before = fixture.callbacks;
            fixture.grid.resetRowHeights();
            return fixture.callbacks - before;
        });
        expect(calls).toBeLessThan(1000);
        await expect(
            page.getByText('Unable to prepare row heights', { exact: true }),
        ).not.toBeVisible();
    });

for (const mode of ['direct', 'infinite', 'serverSide', 'viewport'])
    test(`${mode} million variable heights prepare bounded demand and reach the scaled final row`, async ({
        page,
    }) => {
        await page.goto(`/source-heights.html?mode=${mode}`);
        await expect(page.locator('#status')).toHaveText('ready');
        const before = await page.evaluate(async () => {
            const fixture = await import('./source-heights.ts');
            return { reads: fixture.reads, callbacks: fixture.callbacks };
        });
        expect(before.reads).toBeLessThan(1000);
        expect(before.callbacks).toBeLessThan(200);
        await expect
            .poll(() =>
                page
                    .locator('.grid-row[data-row-index="0"]')
                    .first()
                    .evaluate((element) => element.getBoundingClientRect().height),
            )
            .toBe(13.5);
        await page.locator('.grid-body-viewport').evaluate((element) => {
            element.scrollTop = element.scrollHeight;
        });
        await expect(
            page.locator('.grid-row[data-row-index="999999"] [data-column-id="id"]'),
        ).toHaveText('r999999');
        await expect
            .poll(() =>
                page
                    .locator('.grid-row[data-row-index="999999"]')
                    .first()
                    .evaluate((element) => element.getBoundingClientRect().height),
            )
            .toBe(34.5);
        expect(await page.locator('.grid-cell').count()).toBeLessThan(500);
        const callbacks = await page.evaluate(
            async () => (await import('./source-heights.ts')).callbacks,
        );
        expect(callbacks - before.callbacks).toBeLessThan(200);
        const accepted = await page.evaluate(async () => {
            return (await import('./source-heights.ts')).grid.ensureRowVisible(
                { displayIndex: 555_555 },
                'end',
            );
        });
        if (mode === 'direct') expect(accepted).toBe(true);
        else {
            // Remote address navigation remains loaded-only; native demand loads the range first.
            expect(accepted).toBe(false);
            await page.locator('.grid-body-viewport').evaluate((element) => {
                element.scrollTop =
                    (555_555 / 1_000_000) * (element.scrollHeight - element.clientHeight);
            });
        }
        const target = page.locator('.grid-row[data-row-index="555555"]').first();
        await expect
            .poll(() => target.evaluate((element) => element.getBoundingClientRect().height))
            .toBe(500);
        expect(
            await page.evaluate(async () =>
                (await import('./source-heights.ts')).grid.ensureRowVisible(
                    { displayIndex: 555_555 },
                    'end',
                ),
            ),
        ).toBe(true);
        await expect
            .poll(async () => {
                const bottom = await target.evaluate(
                    (element) => element.getBoundingClientRect().bottom,
                );
                const viewportBottom = await page
                    .locator('.grid-body-viewport')
                    .evaluate((element) => {
                        const rect = element.getBoundingClientRect();
                        return rect.top + element.clientHeight;
                    });
                return Math.abs(bottom - viewportBottom);
                // At this 16m native canvas Chromium admits only even scrollTop values near 8.9m.
                // A 1px native rounding error scales by ~1.625; shared/render-transform rounding adds <=1px.
                // This is endpoint precision, not permission for independent surface drift.
            })
            .toBeLessThanOrEqual(3);
    });
