import { expect, test, type Locator, type Page } from '@playwright/test';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

/**
 * The Angular adapter's component (Angular plan A1) on the public entries: `src` by default, the
 * installed archives under `npm run test:package`. Creation timing (D6), inputs and outputs
 * (D3, D3a), updates and the host height.
 */

/**
 * Waits for the fixture through `evaluate`: in Firefox, `waitForFunction` on a page with zone.js
 * (which replaces `Promise`) can resolve before the predicate holds.
 */
async function ready(page: Page): Promise<void> {
    await expect
        .poll(() => page.evaluate(() => Boolean(window.angularAdapter)), { timeout: 20_000 })
        .toBe(true);
}

test.beforeEach(async ({ page }) => {
    await page.goto('/angular-adapter.html');
    await ready(page);
});

const cell = (page: Page, row: number, colId: string): Locator =>
    page.locator(`#app .grid-row[data-row-index="${row}"] [data-column-id="${colId}"]`);
const rowsShown = (page: Page): Locator => page.locator('#app .grid-row[data-row-index]');

/** Base inputs built in the page: plain columns over `count` rows. */
async function renderBase(
    page: Page,
    count = 5,
    extra: Record<string, unknown> = {},
): Promise<void> {
    await page.evaluate(
        ([count, extra]) => {
            const f = window.angularAdapter;
            const w = window as unknown as Record<string, unknown>;
            w.columns ??= [
                { colId: 'name', key: 'name', name: 'Name', isSortable: true },
                { colId: 'score', key: 'score', name: 'Score', isSortable: true },
            ];
            w.getRowId ??= (row: { id: string }): string => row.id;
            f.render({
                columnDefs: w.columns,
                rowData: f.rows(count),
                getRowId: w.getRowId,
                ...extra,
            });
        },
        [count, extra] as const,
    );
}

test('declares an input per grid option and an output per grid event', async ({ page }) => {
    const { declared, expected, outputEvents } = await page.evaluate(() => {
        const f = window.angularAdapter;
        return { declared: f.declared(), expected: f.expected(), outputEvents: f.outputEvents() };
    });
    expect(declared).toEqual(expected);
    // Outputs drop the `on` prefix; the `error` event is `gridError`.
    for (const [output, event] of Object.entries(outputEvents))
        expect(event).toBe(output === 'gridError' ? 'error' : output);
});

test('creates the grid after the first render, updates it and destroys it', async ({ page }) => {
    await renderBase(page);
    await expect(cell(page, 0, 'name')).toHaveText('Name 0');
    await expect(rowsShown(page)).toHaveCount(5);
    const state = await page.evaluate(() => {
        const f = window.angularAdapter;
        const grid = f.grid();
        f.render({
            columnDefs: (window as unknown as Record<string, unknown>).columns,
            rowData: f.rows(3, 1),
            getRowId: (window as unknown as Record<string, unknown>).getRowId,
        });
        return {
            ready: f.events.filter((item) => item.output === 'gridReady').length,
            readyIsGrid: f.events.find((item) => item.output === 'gridReady')?.event === grid,
            same: f.grid() === grid,
            containers: document.querySelectorAll('#app .grid-container').length,
        };
    });
    expect(state).toEqual({ ready: 1, readyIsGrid: true, same: true, containers: 1 });
    await expect(rowsShown(page)).toHaveCount(3);
    await expect(cell(page, 0, 'score')).toHaveText('10');
    const after = await page.evaluate(() => {
        const f = window.angularAdapter;
        const host = document.querySelector('#app next-grid')!;
        f.unmount();
        return { grid: f.grid(), containers: host.querySelectorAll('.grid-container').length };
    });
    expect(after).toEqual({ grid: null, containers: 0 });
});

test('inputs changed before the first render reach the grid at creation', async ({ page }) => {
    const created = await page.evaluate(() => {
        const f = window.angularAdapter;
        const columns = [{ colId: 'name', key: 'name', name: 'Name' }];
        f.setInputs({ columnDefs: columns, rowData: f.rows(2) });
        f.setInputs({ columnDefs: columns, rowData: f.rows(4), rowHeight: 40 });
        const before = f.grid();
        f.app.tick();
        return { before, created: f.grid() !== null };
    });
    expect(created.before).toBeNull();
    expect(created.created).toBe(true);
    await expect(rowsShown(page)).toHaveCount(4);
    // `rowHeight` is read at creation: it was set before it, so it applies without a warning.
    await expect(page.locator('#app .grid-row[data-row-index="0"]')).toHaveCSS('height', '40px');
});

test('a component destroyed before its first render creates no grid', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(String(error)));
    const result = await page.evaluate(async () => {
        const f = window.angularAdapter;
        f.destroyBeforeRender();
        f.app.tick();
        for (let frame = 0; frame < 3; frame++)
            await new Promise((done) => requestAnimationFrame(done));
        return {
            containers: document.querySelectorAll('.grid-container').length,
            ready: f.events.filter((item) => item.output === 'gridReady').length,
        };
    });
    expect(result).toEqual({ containers: 0, ready: 0 });
    expect(errors).toEqual([]);
});

test('a parent sees the grid through gridReady, not in ngAfterViewInit', async ({ page }) => {
    const log = await page.evaluate(() => {
        const f = window.angularAdapter;
        f.mountParent();
        return [...f.parentLog];
    });
    expect(log).toContain('parent ngAfterViewInit: grid null');
    expect(log).toContain('gridReady: same grid true');
    expect(log.indexOf('parent ngAfterViewInit: grid null')).toBeLessThan(
        log.indexOf('gridReady: same grid true'),
    );
    await expect(rowsShown(page)).toHaveCount(3);
    // A template binding updates the grid through the setter.
    await page.evaluate(() => window.angularAdapter.setParentRows(6));
    await expect(rowsShown(page)).toHaveCount(6);
    await page.evaluate(() => window.angularAdapter.unmountParent());
    await expect(page.locator('#app .grid-container')).toHaveCount(0);
});

test('a height on the next-grid element is the height of the grid', async ({ page }) => {
    const heights = await page.evaluate(() => {
        const f = window.angularAdapter;
        const host = f.mountStyled('height: 250px', {
            columnDefs: [{ colId: 'name', key: 'name', name: 'Name' }],
            rowData: f.rows(50),
        });
        return {
            display: getComputedStyle(host).display,
            host: host.getBoundingClientRect().height,
            grid: host.querySelector('.grid-container')!.getBoundingClientRect().height,
        };
    });
    expect(heights).toEqual({ display: 'block', host: 250, grid: 250 });
});

test('a construction-only input change warns once and keeps the grid', async ({ page }) => {
    await renderBase(page);
    const warnings: string[] = [];
    page.on('console', (message) => {
        if (message.type() === 'warning') warnings.push(message.text());
    });
    const same = await page.evaluate(() => {
        const f = window.angularAdapter;
        const w = window as unknown as Record<string, unknown>;
        const grid = f.grid();
        const rowData = f.rows();
        for (const height of [30, 34])
            f.render({ columnDefs: w.columns, rowData, getRowId: w.getRowId, rowHeight: height });
        // A new literal equal to the previous one is no change.
        for (let index = 0; index < 2; index++)
            f.render({
                columnDefs: w.columns,
                rowData,
                getRowId: w.getRowId,
                rowHeight: 34,
                rowSelection: { mode: 'multiple' },
            });
        return f.grid() === grid;
    });
    expect(same).toBe(true);
    await expect.poll(() => warnings.length).toBe(2);
    expect(warnings[0]).toContain('next-grid-angular: "rowHeight"');
    expect(warnings[1]).toContain('"rowSelection"');
});

test('outputs emit grid events in the zone-free application', async ({ page }) => {
    await renderBase(page);
    const emitted = await page.evaluate(() => {
        const f = window.angularAdapter;
        f.events.length = 0;
        f.grid()!.setSortModel([{ colId: 'score', direction: 'desc' }]);
        return f.events.map((item) => item.output);
    });
    expect(emitted).toContain('sortChanged');
    await expect(cell(page, 0, 'score')).toHaveText('40');
});

// `npm run test:package` builds tests/package-consumer/app/angular.js with webpack and the Angular
// linker on the installed archive.
const webpackBundle = process.env.NEXTGRID_PACKAGE_DIR
    ? join(process.env.NEXTGRID_PACKAGE_DIR, 'webpack-dist', 'angular.js')
    : null;

test('the installed adapter linked by webpack renders its grid', async ({ page }) => {
    test.skip(!webpackBundle || !existsSync(webpackBundle), 'only on a webpack package build');
    const errors: string[] = [];
    page.on('console', (message) => {
        if (message.type() === 'error') errors.push(message.text());
    });
    page.on('pageerror', (error) => errors.push(error.message));
    // A page without fixtures: the bundle brings its own Angular.
    await page.goto('/angular-webpack.html');
    // A classic script from the fixture server, which may serve the consumer directory.
    await page.addScriptTag({
        url: `/@fs/${webpackBundle!.replaceAll('\\', '/')}`,
    });
    await expect
        .poll(() =>
            page.evaluate(() => Boolean((window as { angularWebpack?: unknown }).angularWebpack)),
        )
        .toBe(true);
    await expect(page.locator('#app .grid-row[data-row-index]')).toHaveCount(2);
    expect(errors).toEqual([]);
});

test('a component that fails to destroy does not keep the others alive', async ({ page }) => {
    test.skip(Boolean(process.env.NEXTGRID_PACKAGE_DIR), 'the host is internal: source runs only');
    await page.goto('/angular-adapter.html');
    await ready(page);
    const result = await page.evaluate(() => window.angularAdapter.destroyAllAfterFailure());
    expect(result).toEqual({ error: 'destroy failed', size: 0, alive: 0 });
});

test('server markup has no grid and hydrates without warnings', async ({ page }) => {
    // `/angular-ssr` is rendered by Angular's server renderer in the fixture server.
    const html = await (await page.request.get('/angular-ssr')).text();
    expect(html).toContain('<next-grid');
    expect(html).toContain('ng-state');
    expect(html).not.toContain('grid-container');

    const messages: string[] = [];
    page.on('console', (message) => {
        if (message.type() === 'error' || message.type() === 'warning')
            messages.push(message.text());
        else if (message.text().startsWith('Angular hydrated')) messages.push(message.text());
    });
    await page.goto('/angular-ssr');
    await expect
        .poll(() => page.evaluate(() => window.angularSsr?.hasGrid() ?? false), {
            timeout: 20_000,
        })
        .toBe(true);
    await expect(page.locator('.grid-container')).toHaveCount(1);
    await expect(page.locator('.badge')).toHaveCount(3);
    // The server's static content is kept, not rendered again.
    await expect(page.locator('#title')).toHaveCount(1);
    await page.evaluate(() => window.angularSsr.destroy());
    await expect(page.locator('.grid-container')).toHaveCount(0);
    // Hydrated, not rendered again; the link in the message names the Angular version.
    expect(messages).toEqual([
        expect.stringMatching(
            /^Angular hydrated 2 component\(s\) and 5 node\(s\), 0 component\(s\) were skipped\./,
        ),
    ]);
});

for (const zone of [false, true])
    test.describe(`component renderers and editors (${zone ? 'zone.js' : 'zoneless'})`, () => {
        test.beforeEach(async ({ page }) => {
            await page.goto(`/angular-adapter.html${zone ? '?zone=1' : ''}`);
            await ready(page);
            expect(await page.evaluate(() => window.angularAdapter.zoneMode)).toBe(zone);
            await page.evaluate(() => window.angularAdapter.mountRenderers());
            await expect(cell(page, 0, 'score').locator('.badge')).toHaveText('P:0');
        });

        test('renderer content is in the frame that mounts it', async ({ page }) => {
            const frames = await page.evaluate(async () => {
                const f = window.angularAdapter;
                f.frames.length = 0;
                const viewport = document.querySelector<HTMLElement>('#app .grid-body-viewport')!;
                for (let step = 0; step < 5; step++) {
                    viewport.scrollTop += 600;
                    await new Promise((done) => requestAnimationFrame(() => setTimeout(done)));
                }
                return f.frames;
            });
            expect(frames.length).toBeGreaterThan(0);
            for (const frame of frames) expect(frame.filled).toBe(frame.cells);
            // Recycling keeps the components bounded by the visible cells.
            const live = await page.evaluate(() => window.angularAdapter.counts.renderers);
            const cells = await page.locator('#app .next-grid-angular-cell').count();
            expect(live).toBe(cells);
        });

        test('a renderer resolves the parent provider and updates the parent', async ({ page }) => {
            await cell(page, 0, 'score').locator('.badge-button').click();
            // The signal shows in both applications; the plain field needs zone.js.
            await expect(page.locator('#count')).toHaveText('1');
            if (zone) await expect(page.locator('#plain')).toHaveText('1');
        });

        test('AsyncPipe in a renderer updates without a grid frame', async ({ page }) => {
            const result = await page.evaluate(async () => {
                const f = window.angularAdapter;
                const next = (): Promise<void> =>
                    new Promise((done) => requestAnimationFrame(() => setTimeout(done, 20)));
                await next();
                const before = f.frames.length;
                f.app.injector.get(f.Clicks).values.next('live');
                await next();
                await next();
                return {
                    frames: f.frames.length - before,
                    text: document.querySelector('#app .async')?.textContent,
                };
            });
            expect(result).toEqual({ frames: 0, text: 'live' });
        });

        test('scrolling without new rows starts no change detection', async ({ page }) => {
            const ticks = await page.evaluate(async () => {
                const f = window.angularAdapter;
                const viewport = document.querySelector<HTMLElement>('#app .grid-body-viewport')!;
                const next = (): Promise<void> =>
                    new Promise((done) => requestAnimationFrame(() => setTimeout(done, 20)));
                await next();
                f.ticks.count = 0;
                const mounted = f.counts.renderers;
                for (let step = 0; step < 5; step++) {
                    viewport.scrollTop += 1;
                    await next();
                }
                const result = { ticks: f.ticks.count, mounted: f.counts.renderers - mounted };
                // The control: real work still ticks, so zero above is not a dead counter.
                f.requestTick();
                await next();
                return { ...result, control: f.ticks.count > result.ticks };
            });
            expect(ticks).toEqual({ ticks: 0, mounted: 0, control: true });
        });

        test('a component editor gets focus, resolves the provider and commits', async ({
            page,
        }) => {
            const input = page.locator('#app .score-editor');
            const start = (row: number): Promise<unknown> =>
                page.evaluate(
                    (row) =>
                        window.angularAdapter.rendererGrid()!.startEditing({
                            row: { displayIndex: row },
                            colId: 'score',
                        }),
                    row,
                );
            await start(1);
            await expect(input).toBeFocused();
            await expect(page.locator('#app .editor-prefix')).toHaveText('P:');
            await input.fill('77');
            await input.press('Enter');
            await expect(input).toHaveCount(0);
            await expect(cell(page, 1, 'score').locator('.badge')).toHaveText('P:77');
            // The component commits by itself.
            await start(2);
            await expect(input).toBeFocused();
            await input.fill('5');
            await input.press('F2');
            await expect(input).toHaveCount(0);
            await expect(cell(page, 2, 'score').locator('.badge')).toHaveText('P:5');
            const counts = await page.evaluate(() => ({ ...window.angularAdapter.counts }));
            expect(counts.editors).toBe(0);
            // Editors are created inside the Angular zone of a zone.js application.
            expect(counts.editorsInZone).toBe(zone ? 2 : 0);
        });

        test('destroying the parent destroys every component', async ({ page }) => {
            await page.evaluate(() =>
                window.angularAdapter.rendererGrid()!.startEditing({
                    row: { displayIndex: 0 },
                    colId: 'score',
                }),
            );
            await expect(page.locator('#app .score-editor')).toBeFocused();
            const counts = await page.evaluate(() => {
                const f = window.angularAdapter;
                f.unmountRenderers();
                return { ...f.counts, grid: f.rendererGrid() };
            });
            expect(counts).toMatchObject({ renderers: 0, editors: 0, grid: null });
        });
    });

for (const zone of [false, true])
    test.describe(`zones (${zone ? 'zone.js' : 'zoneless'})`, () => {
        test.beforeEach(async ({ page }) => {
            await page.goto(`/angular-adapter.html${zone ? '?zone=1' : ''}`);
            await ready(page);
            expect(await page.evaluate(() => window.angularAdapter.zoneMode)).toBe(zone);
        });

        test('scrolling a grid without component renderers starts no tick', async ({ page }) => {
            await renderBase(page, 500);
            const result = await page.evaluate(async () => {
                const f = window.angularAdapter;
                const viewport = document.querySelector<HTMLElement>('#app .grid-body-viewport')!;
                const next = (): Promise<void> =>
                    new Promise((done) => requestAnimationFrame(() => setTimeout(done, 20)));
                await next();
                f.ticks.count = 0;
                const top = viewport.scrollTop;
                for (let step = 0; step < 5; step++) {
                    viewport.scrollTop += 400;
                    await next();
                }
                const result = { ticks: f.ticks.count, scrolled: viewport.scrollTop > top };
                // The control: real work still ticks, so zero above is not a dead counter.
                f.requestTick();
                await next();
                return { ...result, control: f.ticks.count > result.ticks };
            });
            expect(result).toEqual({ ticks: 0, scrolled: true, control: true });
        });

        test('an output subscriber runs inside the Angular zone', async ({ page }) => {
            await renderBase(page);
            const emitted = await page.evaluate(() => {
                const f = window.angularAdapter;
                f.events.length = 0;
                f.grid()!.setSortModel([{ colId: 'score', direction: 'desc' }]);
                return f.events.find((item) => item.output === 'sortChanged')?.inZone;
            });
            // A zoneless application has no Angular zone to enter.
            expect(emitted).toBe(zone);
        });
    });
