import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

/** The story's own status; the grid's clipboard announcer is a status element too. */
const storyStatus = (page: Page): Locator =>
    page.getByRole('status').and(page.locator(':not(.grid-clipboard-status)'));

for (const theme of ['light', 'dark']) {
    test(`WP8 Server Pivot story (${theme})`, async ({ page }, info) => {
        await openStory(page, 'grid-pivot--server-pivot', theme);
        await expect(page.locator('html')).toHaveAttribute('data-next-grid-theme', theme);
        await expect(page.getByLabel('Server pivot status')).toHaveText('36 result groups');
        await page.getByRole('button', { name: 'Expand Region 01' }).click();
        await expect(page.getByText('Central', { exact: true }).last()).toBeVisible();
        await page.getByRole('button', { name: 'Show source rows' }).click();
        await expect(page.getByLabel('Server pivot status')).toHaveText('Source rows');
        await page.getByRole('button', { name: 'Show server pivot' }).click();
        await expect(page.getByLabel('Server pivot status')).toHaveText('36 result groups');
        await page.screenshot({
            path: info.outputPath(`server-pivot-${theme}.png`),
            fullPage: true,
        });
    });

    test(`WP8 Server Pivot Recovery story (${theme})`, async ({ page }, info) => {
        await page.setViewportSize({ width: 760, height: 680 });
        await openStory(page, 'grid-pivot--server-pivot-recovery', theme);
        await expect(page.locator('html')).toHaveAttribute('data-next-grid-theme', theme);
        const status = page.getByLabel('Server pivot status');
        await expect(status).toHaveText('Source rows · Temporary server outage');
        await page.getByRole('button', { name: 'Retry rows' }).click();
        await expect(status).toHaveText('36 result groups');
        await page.getByRole('button', { name: 'Hold refresh response' }).click();
        await expect(status).toHaveText('36 result groups · Loading server pivot');
        await expect(page.getByRole('treegrid')).toBeVisible();
        const release = page.getByRole('button', { name: 'Release response' });
        await expect(release).toBeInViewport({ ratio: 1 });
        await expect(release).toHaveCSS('color-scheme', theme);
        await expect(page.getByRole('button', { name: 'Retry rows' })).toBeDisabled();
        await page.screenshot({ path: info.outputPath(`server-pivot-loading-${theme}.png`) });
        await release.click();
        await expect(status).toHaveText('36 result groups');
        await page.getByRole('button', { name: 'Simulate failed refresh' }).click();
        await expect(status).toHaveText('36 result groups · Temporary server outage');
        await expect(page.getByRole('treegrid')).toHaveCount(1);
        await page.screenshot({ path: info.outputPath(`server-pivot-error-${theme}.png`) });
        await page.getByRole('button', { name: 'Retry rows' }).click();
        await expect(status).toHaveText('36 result groups');
        await page.screenshot({
            path: info.outputPath(`server-pivot-recovery-${theme}.png`),
            fullPage: true,
        });
    });
}

for (const theme of ['light', 'dark'])
    test(`WP7 Client Pivot story (${theme})`, async ({ page }, info) => {
        await page.setViewportSize({ width: 760, height: 680 });
        const errors: string[] = [];
        page.on('pageerror', (error) => errors.push(error.message));
        await openStory(page, 'grid-pivot--client-pivot', theme);
        await expect(page.getByRole('treegrid')).toHaveCount(1);
        await expect(page.getByLabel('Pivot results')).toContainText('96 sales');
        await page.getByLabel('Group by').selectOption('team');
        await page.getByRole('checkbox', { name: 'Totals', exact: true }).uncheck();
        const search = page.getByRole('searchbox', { name: 'Search sales' });
        await expect(search).toHaveCSS('color-scheme', theme);
        await expect(page.getByLabel('Group by')).toHaveCSS('color-scheme', theme);
        await search.fill('Americas');
        await expect(page.getByLabel('Pivot results')).toContainText('32 sales');
        await page.getByRole('button', { name: 'Expand all', exact: true }).click();
        const expanded = page.getByRole('button', { name: 'Collapse Americas', exact: true });
        await expect(expanded).toBeVisible();
        await page.getByRole('button', { name: 'Save state', exact: true }).click();
        await search.fill('No matching shipment');
        await expect(page.getByLabel('Pivot results')).toContainText('0 sales');
        await expect(page.getByText('No matching rows', { exact: true })).toBeVisible();
        await page.screenshot({ path: info.outputPath(`client-pivot-empty-${theme}.png`) });
        await page.getByRole('checkbox', { name: 'Pivot', exact: true }).uncheck();
        await expect(page.getByRole('grid')).toHaveCount(1);
        await page.getByLabel('Group by').selectOption('region');
        await page.getByRole('checkbox', { name: 'Totals', exact: true }).check();
        await search.fill('Europe');
        await page.getByRole('button', { name: 'Restore state', exact: true }).click();
        await expect(page.getByRole('treegrid')).toHaveCount(1);
        await expect(page.getByLabel('Group by')).toHaveValue('team');
        await expect(page.getByRole('checkbox', { name: 'Totals', exact: true })).not.toBeChecked();
        await expect(search).toHaveValue('Americas');
        await expect(expanded).toBeVisible();
        await expect(page.getByLabel('Pivot results')).toContainText('32 sales');
        await expect(page.getByText('No matching rows', { exact: true })).toHaveCount(0);
        await expect(page.locator('.grid-cell-error')).toHaveCount(0);
        await page.screenshot({
            path: info.outputPath(`client-pivot-${theme}.png`),
            fullPage: true,
        });
        await openStory(page, 'grid--basic', theme);
        await expect(page.getByRole('treegrid')).toHaveCount(0);
        expect(errors).toEqual([]);
    });

for (const story of ['pinned-rows-and-recovery', 'pinned-totals'])
    test(`WP5 Storybook same-document cleanup (${story})`, async ({ page }) => {
        await page.goto(`/?path=/story/grid-advanced-layout--${story}`);
        const preview = page.frameLocator('#storybook-preview-iframe');
        await expect(preview.locator('.grid-pinned-rows [role=row]')).toHaveCount(
            story === 'pinned-totals' ? 3 : 2,
        );
        const frame = page.frames().find((item) => item.url().includes('iframe.html'));
        if (!frame) throw new Error('Missing preview frame');
        await frame.evaluate(() => {
            Reflect.set(window, 'wp5StoryMarker', 'same-document');
            Reflect.set(window, 'wp5OldRegion', document.querySelector('.grid-pinned-rows'));
            Reflect.set(
                window,
                'wp5OldControl',
                document.querySelector('.grid-pinned-rows button'),
            );
        });
        await page
            .locator('a[href*="/story/grid-advanced-layout--full-width-fixed-height"]')
            .click();
        await expect(preview.locator('.grid-pinned-rows')).toHaveCount(0);
        const retired = await frame.evaluate(() => {
            const region = Reflect.get(window, 'wp5OldRegion') as HTMLElement;
            const button = Reflect.get(window, 'wp5OldControl') as HTMLButtonElement | null;
            const pressed = button?.getAttribute('aria-pressed');
            button?.click();
            return {
                marker: Reflect.get(window, 'wp5StoryMarker'),
                connected: region.isConnected,
                listenerRetired: button?.getAttribute('aria-pressed') === pressed,
            };
        });
        expect(retired).toEqual({
            marker: 'same-document',
            connected: false,
            listenerRetired: true,
        });
    });

for (const theme of ['light', 'dark'])
    for (const story of ['pinned-rows-and-recovery', 'pinned-totals'])
        test(`WP5 Storybook ${story} (${theme})`, async ({ page }, info) => {
            const errors: string[] = [];
            page.on('pageerror', (error) => errors.push(error.message));
            await openStory(page, `grid-advanced-layout--${story}`, theme);
            const pins = page.locator('.grid-pinned-rows [role=row]');
            await expect(pins).toHaveCount(story === 'pinned-totals' ? 3 : 2);
            if (story === 'pinned-totals') {
                await page.getByRole('button', { name: 'Move totals', exact: true }).click();
                await expect(pins).toHaveCount(3);
                await page.getByRole('button', { name: 'Collapse all', exact: true }).click();
                await expect(pins).toHaveCount(1);
                await page.getByRole('button', { name: 'Expand all', exact: true }).click();
                await expect(pins).toHaveCount(3);
                await page.getByRole('searchbox', { name: 'Search shipments' }).fill('North');
                await expect(pins).toHaveCount(2);
            } else {
                await page.getByRole('button', { name: 'Copy pinned amount', exact: true }).click();
                await expect(page.getByLabel('Pinned row status')).toHaveText('$1250.00');
                await page.getByRole('checkbox', { name: 'Narrow host' }).check();
                await expect(
                    page.getByRole('button', { name: 'Clear pinned rows', exact: true }),
                ).toBeVisible();
                await page.getByRole('button', { name: 'Clear pinned rows', exact: true }).click();
                await expect(pins).toHaveCount(0);
                await page.getByRole('checkbox', { name: 'Narrow host' }).uncheck();
            }
            await page.getByRole('button', { name: 'Clear pins', exact: true }).click();
            await expect(pins).toHaveCount(0);
            await page.getByRole('button', { name: 'Restore pins', exact: true }).click();
            await expect(pins).toHaveCount(2);
            await page.setViewportSize({ width: 375, height: 812 });
            expect(
                await page.evaluate(
                    () =>
                        Math.max(document.body.scrollWidth, document.documentElement.scrollWidth) <=
                        innerWidth,
                ),
            ).toBe(true);
            await page.screenshot({
                path: info.outputPath(`${story}-${theme}.png`),
                fullPage: true,
            });
            await openStory(page, 'grid-advanced-layout--variable-heights', theme);
            await expect(page.locator('.grid-pinned-rows')).toHaveCount(0);
            await openStory(page, `grid-advanced-layout--${story}`, theme);
            await expect(pins).toHaveCount(story === 'pinned-totals' ? 3 : 2);
            expect(errors).toEqual([]);
        });

for (const theme of ['light', 'dark'])
    for (const story of ['async-master-detail', 'nested-detail-grid'])
        test(`WP4 Storybook ${story} (${theme})`, async ({ page }, info) => {
            const errors: string[] = [];
            page.on('pageerror', (error) => errors.push(error.message));
            await openStory(page, `grid-advanced-layout--${story}`, theme);
            await page
                .getByRole('button', {
                    name: story === 'async-master-detail' ? 'Expand' : 'Expand shipment 1',
                    exact: true,
                })
                .click();
            const region = page.getByRole('region', { name: 'Details for row 1' });
            await expect(region).toBeVisible();
            if (story === 'async-master-detail') {
                const expand = region.getByRole('button', {
                    name: 'Show tracking events',
                    exact: true,
                });
                await expect(expand).toBeVisible();
                const before = (await region.boundingBox())!.height;
                await expand.click();
                await expect
                    .poll(async () => (await region.boundingBox())!.height)
                    .toBeGreaterThan(before + 30);
            } else
                await expect(
                    region.getByRole('grid', { name: 'Items for shipment 1' }),
                ).toBeVisible();
            await page.setViewportSize({ width: 375, height: 812 });
            await expect(region).toBeVisible();
            const collapse = page.getByRole('button', { name: 'Collapse', exact: true });
            await expect(collapse).toBeInViewport({ ratio: 1 });
            expect(
                await page.evaluate(
                    () =>
                        Math.max(document.body.scrollWidth, document.documentElement.scrollWidth) <=
                        window.innerWidth,
                ),
            ).toBe(true);
            await page.screenshot({
                path: info.outputPath(`${story}-${theme}-narrow.png`),
                fullPage: true,
            });
            await collapse.click();
            await expect(region).toHaveCount(0);
            expect(errors).toEqual([]);
        });

const fullWidthStories = [
    'full-width-rows',
    'full-width-fixed-height',
    'full-width-hierarchy',
    'full-width-lazy-source',
    'full-width-infinite-source',
    'full-width-rtl',
] as const;

for (const theme of ['light', 'dark'])
    test(`WP3 hierarchy toggles retain measured geometry (${theme})`, async ({ page }) => {
        await openStory(page, 'grid-advanced-layout--full-width-hierarchy', theme);
        const content = (id: number): Locator =>
            page.locator('.grid-row-content-shell:not([hidden])').filter({
                has: page.getByText(`Shipment ${id}: delivery exception`, { exact: true }),
            });
        await expect
            .poll(async () => (await content(1).boundingBox())?.height ?? 0)
            .toBeGreaterThan(100);
        for (let cycle = 0; cycle < 2; cycle++) {
            await page.getByRole('button', { name: 'Collapse North', exact: true }).click();
            await expect(
                page.getByRole('button', { name: 'Expand North', exact: true }),
            ).toBeVisible();
            await expect(content(1)).toHaveCount(0);
            await expect
                .poll(async () => (await content(8).boundingBox())?.height ?? 0)
                .toBeGreaterThan(100);
            await expect(page.getByRole('status', { name: 'Shipment summary' })).not.toContainText(
                'Error:',
            );
            await page.getByRole('button', { name: 'Expand North', exact: true }).click();
            await expect
                .poll(async () => (await content(1).boundingBox())?.height ?? 0)
                .toBeGreaterThan(100);
            await expect(page.getByRole('status', { name: 'Shipment summary' })).not.toContainText(
                'Error:',
            );
        }
    });

for (const theme of ['light', 'dark']) {
    for (const story of fullWidthStories)
        test(`WP3 Storybook ${story} (${theme})`, async ({ page, request }, info) => {
            const errors: string[] = [];
            page.on('pageerror', (error) => errors.push(error.message));
            const index = await request.get('/index.json');
            const catalog = (await index.json()) as { entries: Record<string, unknown> };
            const id = `grid-advanced-layout--${story}`;
            expect(catalog.entries[id]).toBeDefined();
            await page.goto(`/iframe.html?id=${id}&viewMode=story&globals=theme:${theme}`);
            const content = page.locator('.grid-row-content-shell:not([hidden])').filter({
                has: page.getByText('Shipment 1: delivery exception', { exact: true }),
            });
            await expect(content).toBeVisible();
            const documents = content.getByRole('button', { name: 'Show documents', exact: true });
            await expect(documents).toBeVisible({ timeout: 5000 });
            let before = 0;
            await expect
                .poll(async () => {
                    before = (await content.boundingBox())?.height ?? 0;
                    return before;
                })
                .toBeGreaterThan(0);
            await documents.click();
            await expect(
                content.getByText('Compliance certificate', { exact: true }),
            ).toBeVisible();
            if (story === 'full-width-fixed-height') {
                await expect.poll(async () => (await content.boundingBox())!.height).toBe(before);
                expect(
                    await content.evaluate((node) => node.scrollHeight > node.clientHeight),
                ).toBe(true);
            } else {
                await expect
                    .poll(async () => (await content.boundingBox())!.height)
                    .toBeGreaterThan(before + 35);
            }
            await page.getByRole('button', { name: 'Select exception', exact: true }).click();
            await expect(page.getByRole('status', { name: 'Shipment summary' })).toContainText(
                '1 selected',
            );
            await page.getByRole('button', { name: 'Focus exception', exact: true }).click();
            const contentId = await content.getAttribute('id');
            if (!contentId) throw new Error('Missing full-width cell identity');
            await expect(page.locator('.grid-interaction-root')).toHaveAttribute(
                'aria-activedescendant',
                contentId,
            );
            await page.getByRole('button', { name: 'Recalculate heights', exact: true }).click();
            await expect(page.getByRole('status', { name: 'Shipment summary' })).not.toContainText(
                'Error:',
            );
            if (story === 'full-width-rows') {
                await page.getByRole('button', { name: 'Save view', exact: true }).click();
                await page.getByRole('checkbox', { name: 'Compact view', exact: true }).check();
                await page.getByRole('button', { name: 'Restore view', exact: true }).click();
                await page.setViewportSize({ width: 375, height: 812 });
                await expect
                    .poll(() =>
                        page
                            .locator('.grid-container')
                            .evaluate((node) => node.getBoundingClientRect().right),
                    )
                    .toBeLessThanOrEqual(375);
                await page.screenshot({
                    path: info.outputPath(`full-width-${theme}-mobile.png`),
                    fullPage: true,
                });
                await page.setViewportSize({ width: 1280, height: 800 });
                await page.getByRole('checkbox', { name: 'Compact view', exact: true }).uncheck();
                await content.getByRole('button', { name: 'Mark reviewed', exact: true }).click();
                await expect(
                    page.locator('.grid-row[data-row-index="0"] [data-column-id="product"]'),
                ).toHaveText('Shipment 1');
            }
            await page.getByRole('button', { name: 'Reload shipments', exact: true }).click();
            await expect(content).toBeVisible();
            await expect(page.getByRole('status', { name: 'Shipment summary' })).not.toContainText(
                'Error:',
            );
            await page.screenshot({
                path: info.outputPath(`${story}-${theme}.png`),
                fullPage: true,
            });
            await page.goto(
                '/iframe.html?id=grid-advanced-layout--variable-heights&viewMode=story',
            );
            await expect(page.locator('.grid-container')).toHaveCount(1);
            await expect(page.locator('.grid-row-content-shell')).toHaveCount(0);
            expect(errors).toEqual([]);
        });
}

for (const story of ['full-width-rows', 'async-master-detail', 'nested-detail-grid']) {
    test(`${story === 'full-width-rows' ? 'WP3' : 'WP4'} Storybook same-document cleanup (${story})`, async ({
        page,
    }) => {
        await page.addInitScript(() => {
            const Native = window.ResizeObserver;
            const targets = new Set<Element>();
            window.ResizeObserver = class extends Native {
                private readonly owned = new Set<Element>();
                override observe(target: Element, options?: ResizeObserverOptions): void {
                    if (target.classList.contains('grid-row-content-inner')) {
                        targets.add(target);
                        this.owned.add(target);
                    }
                    super.observe(target, options);
                }
                override unobserve(target: Element): void {
                    targets.delete(target);
                    this.owned.delete(target);
                    super.unobserve(target);
                }
                override disconnect(): void {
                    for (const target of this.owned) targets.delete(target);
                    this.owned.clear();
                    super.disconnect();
                }
            };
            Reflect.set(window, 'wp3StoryTargets', (): number => targets.size);
        });
        await page.goto(`/?path=/story/grid-advanced-layout--${story}`);
        const preview = page.frameLocator('#storybook-preview-iframe');
        if (story !== 'full-width-rows') {
            await preview
                .getByRole('button', {
                    name: story === 'async-master-detail' ? 'Expand' : 'Expand shipment 1',
                    exact: true,
                })
                .click();
            if (story === 'nested-detail-grid')
                await expect(
                    preview.getByRole('grid', { name: 'Items for shipment 1' }),
                ).toBeVisible();
            else
                await expect(
                    preview.getByRole('button', { name: 'Show tracking events' }),
                ).toBeVisible();
        }
        await expect(
            preview
                .locator('.grid-row-content-shell:not([hidden]) .grid-row-content-inner')
                .first(),
        ).toBeVisible();
        const frame = page.frames().find((item) => item.url().includes('iframe.html'));
        if (!frame) throw new Error('Missing preview frame');
        await expect
            .poll(() =>
                frame.evaluate(() => (Reflect.get(window, 'wp3StoryTargets') as () => number)()),
            )
            .toBeGreaterThan(0);
        await frame.evaluate(() => {
            Reflect.set(window, 'wp3StoryMarker', 'same-document');
            Reflect.set(
                window,
                'wp3OldStoryRoot',
                document.querySelector(
                    '.grid-row-content-shell:not([hidden]) .grid-row-content-inner',
                ),
            );
        });
        await page
            .locator('a[href*="/story/grid-advanced-layout--full-width-fixed-height"]')
            .click();
        await expect(preview.locator('.grid-container')).toHaveCount(1);
        await expect
            .poll(() =>
                frame.evaluate(() => (Reflect.get(window, 'wp3StoryTargets') as () => number)()),
            )
            .toBe(0);
        expect(
            await frame.evaluate(() => {
                const old = Reflect.get(window, 'wp3OldStoryRoot') as HTMLElement;
                return {
                    marker: Reflect.get(window, 'wp3StoryMarker'),
                    connected: old.isConnected,
                    children: old.childElementCount,
                };
            }),
        ).toEqual({ marker: 'same-document', connected: false, children: 0 });
    });
}

test.describe('Storybook development watcher', () => {
    test('trace resources do not reload the preview between stories', async ({ page }) => {
        const reloads: string[] = [];
        page.on('websocket', (socket) => {
            socket.on('framereceived', ({ payload }) => {
                const message: unknown = JSON.parse(String(payload));
                if (
                    typeof message === 'object' &&
                    message !== null &&
                    'type' in message &&
                    message.type === 'full-reload'
                )
                    reloads.push(String(payload));
            });
        });
        for (const story of ['state-restore', 'generated-uuid']) {
            await openStory(page, `grid-interaction--${story}`);
            await page.locator('.grid-row[data-row-index="2"] .grid-row-checkbox').check();
            await expect(page.locator('.next-grid-interaction-summary')).toContainText(
                '1 row selected',
            );
        }
        expect(reloads).toEqual([]);
    });
});

for (const theme of ['light', 'dark']) {
    for (const direction of ['ltr', 'rtl']) {
        test(`stabilization ${direction} live scroll recovery and cleanup (${theme})`, async ({
            page,
            request,
        }, info) => {
            const id = `grid-stabilization--${direction === 'rtl' ? 'rtl-' : ''}scroll-and-live-updates`;
            const index = await request.get('/index.json');
            expect(index.ok()).toBe(true);
            const catalog = (await index.json()) as { entries: Record<string, unknown> };
            expect(catalog.entries[id]).toBeDefined();
            const errors: string[] = [];
            page.on('pageerror', (error) => errors.push(error.message));
            await page.addInitScript((): void => {
                const active = new Set<number>();
                let created = 0;
                let cleared = 0;
                const set = window.setInterval;
                const clear = window.clearInterval;
                Object.defineProperty(window, 'setInterval', {
                    configurable: true,
                    writable: true,
                    value: (handler: TimerHandler, delay?: number, ...args: unknown[]): number => {
                        const id = Reflect.apply(set, window, [handler, delay, ...args]) as number;
                        if (typeof handler === 'function' && handler.name === 'publishLiveRows') {
                            active.add(id);
                            created++;
                        }
                        return id;
                    },
                });
                Object.defineProperty(window, 'clearInterval', {
                    configurable: true,
                    writable: true,
                    value: (id?: number): void => {
                        if (id !== undefined && active.delete(id)) cleared++;
                        Reflect.apply(clear, window, [id]);
                    },
                });
                Reflect.set(window, '__stabilizationTimers', {
                    snapshot: (): object => ({ active: active.size, created, cleared }),
                });
            });
            const timers = (): Promise<{ active: number; created: number; cleared: number }> =>
                page.evaluate(() =>
                    (
                        Reflect.get(window, '__stabilizationTimers') as {
                            snapshot(): { active: number; created: number; cleared: number };
                        }
                    ).snapshot(),
                );
            await openStory(page, id, theme);
            const status = page.getByRole('status', { name: 'Live diagnostics' });
            const updates = async (): Promise<number> =>
                Number((await status.textContent())?.match(/(\d+) updates/)?.[1] ?? -1);
            await expect(status).toContainText('100000 rows');
            await expect(status).toContainText('1000 columns');
            await expect.poll(async () => (await timers()).active).toBe(1);
            const first = page.locator(
                '.grid-body-center-content .grid-row[data-row-index="0"] [data-column-id="c1"]',
            );
            const target = page.locator(
                '.grid-body-center-content .grid-row[data-row-index="2"] [data-column-id="c2"]',
            );
            const initial = await first.textContent();
            const start = await first.boundingBox();
            const end = await target.boundingBox();
            if (!start || !end) throw new Error('Expected live selection targets');
            const count = await updates();
            await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
            await page.mouse.down();
            await expect.poll(updates).toBeGreaterThan(count + 1);
            await expect(first).not.toHaveText(initial!);
            await page.mouse.move(end.x + end.width / 2, end.y + end.height / 2, { steps: 5 });
            await page.mouse.up();
            await expect
                .poll(() => page.locator('.grid-body-center-content .grid-cell-selected').count())
                .toBeGreaterThan(1);
            await page.getByLabel('Live updates', { exact: true }).uncheck();
            await page.getByLabel('Frame load (ms)', { exact: true }).fill('4');
            const viewport = page.locator('.grid-body-viewport');
            const oldLeft = await viewport.evaluate((element) => element.scrollLeft);
            const box = await viewport.boundingBox();
            if (!box) throw new Error('Expected native viewport');
            await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
            await page.mouse.wheel(direction === 'rtl' ? -800 : 800, 0);
            await expect
                .poll(() => viewport.evaluate((element) => element.scrollLeft))
                .not.toBe(oldLeft);
            await expect
                .poll(() =>
                    page.evaluate(() => {
                        const cells = [
                            ...document.querySelectorAll<HTMLElement>(
                                '.grid-body-center-content .grid-row[data-row-index="0"] .grid-cell',
                            ),
                        ];
                        const deltas = cells.flatMap((cell) => {
                            const header = document.querySelector<HTMLElement>(
                                `.grid-header-viewport .grid-header-cell[data-column-id="${cell.dataset.columnId}"]`,
                            );
                            return header
                                ? [
                                      Math.abs(
                                          header.getBoundingClientRect().left -
                                              cell.getBoundingClientRect().left,
                                      ),
                                  ]
                                : [];
                        });
                        return deltas.length ? Math.max(...deltas) : Number.MAX_VALUE;
                    }),
                )
                .toBeLessThanOrEqual(1);
            await page.getByRole('button', { name: 'Fail source', exact: true }).click();
            await expect(status).toContainText('Simulated datasource failure');
            await page.getByRole('button', { name: 'Recover', exact: true }).click();
            await expect(status).toContainText('healthy');
            const created = (await timers()).created;
            await page.getByRole('button', { name: 'Refresh', exact: true }).click();
            await expect.poll(async () => (await timers()).created).toBe(created + 1);
            await expect.poll(async () => (await timers()).active).toBe(1);
            await page.getByLabel('Pinned columns', { exact: true }).uncheck();
            await page.getByLabel('Pinned columns', { exact: true }).check();
            expect(await page.locator('.grid-row').count()).toBeLessThan(150);
            expect(await page.locator('.grid-cell').count()).toBeLessThan(1500);
            await page.screenshot({
                path: info.outputPath(`stabilization-${direction}-${theme}-desktop.png`),
            });
            await page.setViewportSize({ width: 760, height: 680 });
            await page.screenshot({
                path: info.outputPath(`stabilization-${direction}-${theme}.png`),
            });
            expect(
                await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
            ).toBe(true);
            await page.setViewportSize({ width: 390, height: 844 });
            await page.screenshot({
                path: info.outputPath(`stabilization-${direction}-${theme}-mobile.png`),
            });
            expect(
                await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
            ).toBe(true);
            await page.getByRole('button', { name: 'Destroy', exact: true }).click();
            await expect(page.locator('.grid-container')).toHaveCount(0);
            await expect.poll(async () => (await timers()).active).toBe(0);
            const final = await timers();
            expect(final.cleared).toBe(final.created);
            expect(errors).toEqual([]);
        });
    }
}

for (const theme of ['light', 'dark']) {
    for (const story of [
        'multi-level-grouping',
        'aggregation-scopes',
        'group-and-grand-totals',
        'hierarchy-selection',
        'state-restore',
        'rtl-pinned-hierarchy',
    ]) {
        test(`named hierarchy ${story} supports loaded selection, filtering and full restore (${theme})`, async ({
            page,
        }, testInfo) => {
            const errors: string[] = [];
            page.on('pageerror', (error) => errors.push(error.message));
            await openStory(page, `grid-hierarchy--${story}`, theme);
            const root = page.getByRole('treegrid');
            const initial = await root.getAttribute('aria-rowcount');
            await page.getByRole('button', { name: 'Save state', exact: true }).click();
            await page.getByRole('button', { name: 'Expand all', exact: true }).click();
            await page.getByRole('button', { name: 'Select visible data', exact: true }).click();
            await expect(storyStatus(page)).toContainText('600 selected');
            await page.getByRole('button', { name: 'Clear selection', exact: true }).click();
            await expect(storyStatus(page)).toContainText('0 selected');
            await page.getByRole('button', { name: 'Autosize', exact: true }).click();
            await page.getByRole('button', { name: 'Collapse all', exact: true }).click();
            await page.getByRole('searchbox', { name: 'Search sales' }).fill('no sales match this');
            await expect(page.getByText('No matching rows', { exact: true })).toBeVisible();
            await page.getByRole('button', { name: 'Restore', exact: true }).click();
            await expect(root).toHaveAttribute('aria-rowcount', initial!);
            await expect(page.getByRole('searchbox', { name: 'Search sales' })).toHaveValue('');
            await expect(page.getByText('No matching rows', { exact: true })).toBeHidden();
            await page.setViewportSize({ width: 760, height: 680 });
            await page.screenshot({
                path: testInfo.outputPath(`hierarchy-${story}-narrow-${theme}.png`),
            });
            expect(
                await page.evaluate(
                    () => document.documentElement.scrollWidth <= window.innerWidth,
                ),
            ).toBe(true);
            expect(errors).toEqual([]);
        });
    }

    test(`healthy server hierarchy story keeps real controls through query and restore (${theme})`, async ({
        page,
    }, testInfo) => {
        const errors: string[] = [];
        page.on('pageerror', (error) => errors.push(error.message));
        await openStory(page, 'grid-hierarchy--server-groups', theme);
        await expect(
            page
                .locator('.grid-group-label')
                .filter({ hasText: /^Americas$/ })
                .first(),
        ).toBeVisible();
        await page.getByRole('button', { name: 'Save state', exact: true }).click();
        await page.getByRole('button', { name: 'Expand all', exact: true }).click();
        await expect(
            page
                .locator('.grid-group-label')
                .filter({ hasText: /^Enterprise$/ })
                .first(),
        ).toBeVisible();
        await page.getByRole('button', { name: 'Expand all', exact: true }).click();
        await expect(page.locator('.grid-row[data-node-kind="leaf"]').first()).toBeVisible();
        await page
            .getByRole('searchbox', { name: 'Search server sales' })
            .fill('no sales match this');
        await expect(page.getByText('No matching rows', { exact: true })).toBeVisible();
        await page.getByRole('button', { name: 'Restore', exact: true }).click();
        await expect(page.getByRole('searchbox', { name: 'Search server sales' })).toHaveValue('');
        await expect(
            page
                .locator('.grid-group-label')
                .filter({ hasText: /^Americas$/ })
                .first(),
        ).toBeVisible();
        await page.getByRole('button', { name: 'Refresh', exact: true }).click();
        await expect(
            page
                .locator('.grid-group-label')
                .filter({ hasText: /^Americas$/ })
                .first(),
        ).toBeVisible();
        await page.setViewportSize({ width: 760, height: 680 });
        await page.screenshot({
            path: testInfo.outputPath(`server-hierarchy-narrow-${theme}.png`),
        });
        expect(
            await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
        ).toBe(true);
        expect(errors).toEqual([]);
    });

    test(`hierarchical project portfolio keeps rich editable leaves and bounded narrow layout (${theme})`, async ({
        page,
    }, testInfo) => {
        const errors: string[] = [];
        page.on('pageerror', (error) => errors.push(error.message));
        await page.goto(
            `/iframe.html?id=grid-showcase--hierarchical-project-portfolio&viewMode=story&globals=theme:${theme}`,
        );
        await expect(page.getByRole('treegrid', { name: 'Project portfolio' })).toBeVisible();
        await expect(page.locator('.next-grid-showcase-badge').first()).toBeVisible();
        await expect(page.locator('.next-grid-showcase-progress').first()).toBeVisible();
        await page.screenshot({ path: testInfo.outputPath(`portfolio-hierarchy-${theme}.png`) });
        await page.getByRole('button', { name: 'Collapse all', exact: true }).click();
        await expect(page.getByRole('treegrid')).toHaveAttribute('aria-rowcount', '7');
        await page.getByRole('button', { name: 'Expand all', exact: true }).click();
        await expect(page.locator('.next-grid-showcase-badge').first()).toBeVisible();
        await page.locator('.grid-body-viewport').evaluate((element) => {
            element.scrollLeft = element.scrollWidth;
        });
        const leaf = page
            .locator('.grid-body-center-content .grid-row[data-node-kind="leaf"]')
            .first();
        await leaf.locator('[data-column-id="budget"]').dblclick();
        await expect(page.locator('.grid-editor input')).toBeVisible();
        await page.locator('.grid-editor input').fill('1000');
        await page.keyboard.press('Enter');
        await expect(leaf.locator('[data-column-id="budget"]')).toHaveText('$1,000');
        await page.getByRole('button', { name: 'Undo', exact: true }).click();
        await expect(leaf.locator('[data-column-id="budget"]')).not.toHaveText('$1,000');
        await page.locator('.grid-body-viewport').evaluate((element) => {
            element.scrollLeft = 0;
        });
        await page.setViewportSize({ width: 760, height: 680 });
        await page.screenshot({
            path: testInfo.outputPath(`portfolio-hierarchy-narrow-${theme}.png`),
        });
        await page
            .getByRole('searchbox', { name: 'Search projects' })
            .fill('no project matches this');
        await expect(page.getByText('No matching rows', { exact: true })).toBeVisible();
        await page.locator('.grid-body-viewport').evaluate((element) => {
            element.scrollLeft = element.scrollWidth;
        });
        await expect(
            page.locator(
                '.grid-body-center-content .grid-row[data-row-index="0"] [data-column-id="progress"]',
            ),
        ).toHaveText('');
        expect(
            await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
        ).toBe(true);
        expect(errors).toEqual([]);
    });

    test(`hierarchical project portfolio retains the native right edge during a forwarded wheel (${theme})`, async ({
        page,
    }) => {
        await page.setViewportSize({ width: 800, height: 680 });
        await page.goto(
            `/iframe.html?id=grid-showcase--hierarchical-project-portfolio&viewMode=story&globals=theme:${theme}`,
        );
        const grid = page.getByRole('treegrid', { name: 'Project portfolio' });
        await expect(grid.locator('.next-grid-showcase-badge').first()).toBeVisible();
        const viewport = grid.locator('.grid-body-viewport');
        await viewport.evaluate(
            (node) =>
                new Promise<void>((resolve) => {
                    node.addEventListener('scroll', () => resolve(), { once: true });
                    node.scrollLeft = node.scrollWidth - node.clientWidth - 80;
                }),
        );

        const forwarded = await viewport.evaluate((node) => {
            const pinned = node.parentElement!.querySelector('.grid-body-pinned-left')!;
            const start = node.scrollLeft;
            // The browser can reach the right edge before the pending native scroll event runs.
            // Set past the edge and let the browser clamp it, including with hidden scrollbars.
            node.scrollLeft = node.scrollWidth;
            const nativeLeft = node.scrollLeft;
            pinned.dispatchEvent(
                new WheelEvent('wheel', { deltaY: 70, bubbles: true, cancelable: true }),
            );
            return { start, nativeLeft, left: node.scrollLeft, top: node.scrollTop };
        });
        expect(forwarded.nativeLeft).toBeGreaterThan(forwarded.start);
        expect(forwarded).toMatchObject({ left: forwarded.nativeLeft, top: 70 });
        const settled = await viewport.evaluate(
            (node) =>
                new Promise<number>((resolve) => {
                    requestAnimationFrame(() =>
                        requestAnimationFrame(() => resolve(node.scrollLeft)),
                    );
                }),
        );
        expect(settled).toBe(forwarded.nativeLeft);

        const box = (await viewport.boundingBox())!;
        await page.mouse.move(box.x + box.width * 0.7, box.y + box.height / 2);
        await page.mouse.wheel(-120, 0);
        await expect
            .poll(() => viewport.evaluate((node) => node.scrollLeft))
            .toBeLessThan(forwarded.nativeLeft);
    });

    test(`server hierarchy story retries root and child failures with authoritative totals (${theme})`, async ({
        page,
    }) => {
        const errors: string[] = [];
        page.on('pageerror', (error) => errors.push(error.message));
        await page.goto(
            `/iframe.html?id=grid-hierarchy--server-failures-and-retry&viewMode=story&globals=theme:${theme}`,
        );
        await expect(page.getByRole('treegrid')).toBeVisible();
        await expect(page.locator('.grid-cell-data-error').first()).toBeVisible();
        await page.getByRole('combobox', { name: 'Server failure' }).selectOption('none');
        await page.getByRole('button', { name: 'Retry failed rows', exact: true }).click();
        await expect(
            page
                .locator('.grid-group-label')
                .filter({ hasText: /^Americas$/ })
                .first(),
        ).toBeVisible();
        await page.getByRole('combobox', { name: 'Server failure' }).selectOption('children');
        await page.getByRole('button', { name: 'Expand all', exact: true }).click();
        await expect(page.locator('.grid-cell-data-error').first()).toBeVisible();
        await page.getByRole('combobox', { name: 'Server failure' }).selectOption('none');
        await page.getByRole('button', { name: 'Retry failed rows', exact: true }).click();
        await expect(page.locator('.grid-cell-data-error')).toHaveCount(0);
        await expect(
            page
                .locator('.grid-group-label')
                .filter({ hasText: /^Enterprise$/ })
                .first(),
        ).toBeVisible();
        await page.getByRole('button', { name: 'Expand all', exact: true }).click();
        await expect(page.locator('.grid-row[data-node-kind="leaf"]').first()).toBeVisible();
        await expect(page.locator('.remote-hierarchy-diagnostics')).toContainText('loaded');
        expect(errors).toEqual([]);
    });

    test(`hierarchy aggregation scope and totals controls use the committed projection (${theme})`, async ({
        page,
    }) => {
        await openStory(page, 'grid-hierarchy--grouped-sales', theme);
        const expandedCount = await page.getByRole('treegrid').getAttribute('aria-rowcount');
        await page.getByRole('checkbox', { name: 'Group totals', exact: true }).uncheck();
        await expect
            .poll(async () =>
                Number(await page.getByRole('treegrid').getAttribute('aria-rowcount')),
            )
            .toBeLessThan(Number(expandedCount));
        await page.getByRole('checkbox', { name: 'Group totals', exact: true }).check();
        await expect(page.getByRole('treegrid')).toHaveAttribute('aria-rowcount', expandedCount!);
        await page.getByRole('searchbox', { name: 'Search sales' }).fill('Product 1');
        const amount = page.locator(
            '.grid-body-center-content .grid-row[data-row-index="0"] [data-column-id="revenue"]',
        );
        const filtered = await amount.textContent();
        const count = await page.getByRole('treegrid').getAttribute('aria-rowcount');
        await page.getByRole('combobox', { name: 'Aggregation scope' }).selectOption('all');
        await expect(amount).not.toHaveText(filtered!);
        await expect(page.getByRole('treegrid')).toHaveAttribute('aria-rowcount', count!);
        await page.getByRole('checkbox', { name: 'Grand total', exact: true }).uncheck();
        await expect(page.getByRole('treegrid')).toHaveAttribute(
            'aria-rowcount',
            String(Number(count) - 1),
        );
        await page.getByRole('button', { name: 'Save state', exact: true }).click();
        await page.getByRole('combobox', { name: 'Aggregation scope' }).selectOption('filtered');
        await page.getByRole('checkbox', { name: 'Grand total', exact: true }).check();
        await page.getByRole('button', { name: 'Restore', exact: true }).click();
        await expect(page.getByRole('combobox', { name: 'Aggregation scope' })).toHaveValue('all');
        await expect(
            page.getByRole('checkbox', { name: 'Grand total', exact: true }),
        ).not.toBeChecked();
        await expect(amount).not.toHaveText(filtered!);
    });
}

for (const story of ['path-tree', 'nested-tree']) {
    for (const theme of ['light', 'dark']) {
        test(`hierarchy autosize keeps one pinned seam after collapse and expand (${story}/${theme})`, async ({
            page,
        }, testInfo) => {
            const errors: string[] = [];
            page.on('pageerror', (error) => errors.push(error.message));
            await openStory(page, `grid-hierarchy--${story}`, theme);
            for (const command of ['Collapse all', 'Expand all', 'Collapse all', 'Expand all']) {
                await page.getByRole('button', { name: command, exact: true }).click();
                await page.getByRole('button', { name: 'Autosize', exact: true }).click();
                await page.evaluate(
                    () =>
                        new Promise<void>((resolve) =>
                            requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
                        ),
                );
                const geometry = await page.evaluate(() => {
                    const root = document.querySelector('.grid-container')!;
                    const body = root.querySelector('.grid-body-pinned-left')!;
                    const header = root.querySelector(
                        '.grid-header-pinned-left .grid-header-cell',
                    )!;
                    return {
                        edge: body.getBoundingClientRect().right,
                        headerEdge: header.getBoundingClientRect().right,
                        cells: Array.from(
                            body.querySelectorAll('.grid-row[data-row-index] .grid-cell'),
                            (cell) => cell.getBoundingClientRect().right,
                        ),
                        centerEdge: root
                            .querySelector('.grid-body-center-content')!
                            .getBoundingClientRect().left,
                    };
                });
                await testInfo.attach(`seam-${command}`, {
                    body: JSON.stringify(geometry, null, 2),
                    contentType: 'application/json',
                });
                expect(errors).toEqual([]);
                expect(geometry.cells.length).toBeGreaterThan(0);
                expect(geometry.headerEdge).toBeCloseTo(geometry.edge, 1);
                expect(geometry.centerEdge).toBeCloseTo(geometry.edge, 1);
                await page.screenshot({ path: testInfo.outputPath(`autosize-${command}.png`) });
                for (const cell of geometry.cells) expect(cell).toBeCloseTo(geometry.edge, 1);
            }
        });
    }
}

for (const theme of ['light', 'dark']) {
    for (const story of ['grouped-sales', 'rtl-grouped-sales', 'path-tree', 'nested-tree']) {
        test(`hierarchy showcase ${story} supports controls and restore (${theme})`, async ({
            page,
        }, testInfo) => {
            const errors: string[] = [];
            page.on('pageerror', (error) => errors.push(error.message));
            await openStory(page, `grid-hierarchy--${story}`, theme);
            const root = page.locator('[role="treegrid"]');
            const initial = await root.getAttribute('aria-rowcount');
            await page.getByRole('button', { name: 'Save state', exact: true }).click();
            await page.getByRole('button', { name: 'Expand all', exact: true }).click();
            await expect
                .poll(async () => Number(await root.getAttribute('aria-rowcount')))
                .toBeGreaterThan(Number(initial));
            await page.getByRole('button', { name: 'Collapse all', exact: true }).click();
            await expect(root).toHaveAttribute('aria-rowcount', '5');
            await page.getByRole('button', { name: 'Expand all', exact: true }).click();
            await expect(root).toHaveAttribute('aria-rowcount', '632');
            await expect(
                page.locator('.grid-group-label').filter({ hasText: /^Product \d+ total$/ }),
            ).toHaveCount(0);
            await page.getByRole('searchbox', { name: 'Search sales' }).fill('no sales match this');
            await expect(page.getByText('No matching rows', { exact: true })).toBeVisible();
            await page.getByRole('button', { name: 'Restore', exact: true }).click();
            await expect(root).toHaveAttribute('aria-rowcount', initial!);
            await expect(page.getByRole('searchbox', { name: 'Search sales' })).toHaveValue('');
            await expect(page.getByText('No matching rows', { exact: true })).toBeHidden();
            await page.getByRole('button', { name: 'Autosize', exact: true }).click();
            await expect(page.locator('.grid-column-measurement')).toHaveCount(0);
            await page.screenshot({ path: testInfo.outputPath(`hierarchy-${story}-${theme}.png`) });
            expect(errors).toEqual([]);
        });
    }
}

test('editing validated inventory commits raw values and contains invalid drafts', async ({
    page,
}) => {
    await openStory(page, 'grid-editing--validated-inventory');
    const quantity = page.locator('.grid-row[data-row-index="0"] [data-column-id="quantity"]');
    await quantity.dblclick();
    const input = page.locator('.grid-editor input');
    await input.fill('-1');
    await page.keyboard.press('Enter');
    await expect(page.locator('.grid-editor-error')).toContainText('Quantity must be');
    await input.fill('8');
    await page.keyboard.press('Enter');
    await expect(quantity).toHaveText('8');
    await expect(page.locator('.grid-row[data-row-index="0"] [data-column-id="total"]')).toHaveText(
        '$20.00',
    );
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(quantity).toHaveText('1');
    await page.locator('.grid-row[data-row-index="0"] [data-column-id="id"]').dblclick();
    await expect(page.locator('.grid-editor')).toHaveCount(0);
});

test('editing custom and legacy editors retain native controls and dispose on column hide', async ({
    page,
}) => {
    await openStory(page, 'grid-editing--custom-editors');
    await page.locator('.grid-row[data-row-index="0"] [data-column-id="status"]').dblclick();
    await page.locator('.grid-editor select').selectOption('Hold');
    await page.keyboard.press('Enter');
    await expect(
        page.locator('.grid-row[data-row-index="0"] [data-column-id="status"]'),
    ).toHaveText('Hold');
    await page.locator('.grid-row[data-row-index="0"] [data-column-id="product"]').dblclick();
    await page.locator('.grid-editor textarea').fill('Custom product');
    await page.keyboard.press('Control+Enter');
    await expect(
        page.locator('.grid-row[data-row-index="0"] [data-column-id="product"]'),
    ).toHaveText('Custom product');
    await page.locator('.grid-row[data-row-index="0"] [data-column-id="status"]').dblclick();
    await page.getByRole('checkbox', { name: 'Status column', exact: true }).uncheck();
    await expect(page.locator('.grid-editor')).toHaveCount(0);
    await expect(page.locator('.next-grid-editing-resources')).toContainText('0 editors active');
});

test('editing bulk work uses TSV, one history group and repeat-pattern fill', async ({ page }) => {
    await openStory(page, 'grid-editing--clipboard-fill-history');
    await page.getByRole('textbox', { name: 'TSV', exact: true }).fill('7\n8\n9');
    await page.getByRole('button', { name: 'Apply TSV', exact: true }).click();
    const quantity = (index: number): ReturnType<Page['locator']> =>
        page.locator(`.grid-row[data-row-index="${index}"] [data-column-id="quantity"]`);
    await expect(quantity(0)).toHaveText('7');
    await expect(quantity(2)).toHaveText('9');
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(quantity(0)).toHaveText('1');
    await expect(quantity(2)).toHaveText('3');
    await page.getByRole('button', { name: 'Fill first 3', exact: true }).click();
    await expect(quantity(2)).toHaveText('1');
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(quantity(2)).toHaveText('3');
});

test('editing transactions expose immutable add/remove and grouped async flush', async ({
    page,
}) => {
    await openStory(page, 'grid-editing--transactions');
    await page.getByRole('button', { name: 'Add row', exact: true }).click();
    await expect(page.locator('.next-grid-editing-summary')).toContainText('101 rows');
    await page.getByRole('button', { name: 'Queue updates', exact: true }).click();
    await page.getByRole('button', { name: 'Flush updates', exact: true }).click();
    await expect(
        page.locator('.grid-row[data-row-index="0"] [data-column-id="quantity"]'),
    ).toHaveText('25');
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(
        page.locator('.grid-row[data-row-index="0"] [data-column-id="quantity"]'),
    ).toHaveText('1');
    await page.locator('.grid-row[data-row-index="0"] .grid-row-checkbox').check();
    await page.getByRole('button', { name: 'Remove selected', exact: true }).click();
    await expect(page.locator('.next-grid-editing-summary')).toContainText('100 rows');
});

test('editing queued demo updates disable for removed IDs and recover through undo/reset', async ({
    page,
}) => {
    await openStory(page, 'grid-editing--transactions');
    const queue = page.getByRole('button', { name: 'Queue updates', exact: true });
    await page.locator('.grid-row[data-row-index="0"] .grid-row-checkbox').check();
    await page.getByRole('button', { name: 'Remove selected', exact: true }).click();
    await expect(queue).toBeDisabled();
    await expect(queue).toHaveAttribute('title', /Rows 1 and 2/);
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(queue).toBeEnabled();
    await queue.click();
    await expect(page.locator('.next-grid-editing-message')).toContainText('applied batch');
    await expect(
        page.locator('.grid-row[data-row-index="0"] [data-column-id="quantity"]'),
    ).toHaveText('25');
    await page.getByRole('checkbox', { name: 'Select all filtered rows', exact: true }).check();
    await page.getByRole('button', { name: 'Remove selected', exact: true }).click();
    await expect(queue).toBeDisabled();
    await page.getByRole('button', { name: 'Reset data', exact: true }).click();
    await expect(queue).toBeEnabled();
    await queue.click();
    await expect(page.locator('.next-grid-editing-message')).toContainText('applied batch');
});

for (const theme of ['light', 'dark'] as const) {
    test(`editing custom textarea has a centered unclipped first line (${theme})`, async ({
        page,
    }, info) => {
        await openStory(page, 'grid-editing--custom-editors', theme);
        await page.locator('.grid-row[data-row-index="4"] [data-column-id="product"]').dblclick();
        const editor = page.locator('.grid-editor textarea');
        const metrics = await editor.evaluate((element) => {
            const css = getComputedStyle(element);
            const height = element.getBoundingClientRect().height;
            const probe = element.ownerDocument.createElement('div');
            probe.textContent = 'Hg';
            Object.assign(probe.style, { position: 'fixed', visibility: 'hidden', font: css.font });
            element.ownerDocument.body.appendChild(probe);
            const line = probe.getBoundingClientRect().height;
            probe.remove();
            const top = parseFloat(css.borderTopWidth) + parseFloat(css.paddingTop);
            return {
                centerError: Math.abs(top + line / 2 - height / 2),
                fits: element.scrollHeight <= element.clientHeight,
            };
        });
        expect(metrics.centerError).toBeLessThanOrEqual(1);
        expect(metrics.fits).toBe(true);
        await info.attach(`custom-editor-${theme}`, {
            body: await page.screenshot(),
            contentType: 'image/png',
        });
        await editor.fill('Aligned product');
        await page.keyboard.press('Control+Enter');
        await expect(
            page.locator('.grid-row[data-row-index="4"] [data-column-id="product"]'),
        ).toHaveText('Aligned product');
    });
}

for (const theme of ['light', 'dark'] as const) {
    test(`showcase portfolio formats and edits badges, progress and raw budget (${theme})`, async ({
        page,
    }, info) => {
        await page.goto(
            `/iframe.html?id=grid-showcase--project-portfolio&viewMode=story&globals=theme:${theme}`,
        );
        await expect(
            page.getByRole('grid', { name: 'Project portfolio', exact: true }),
        ).toHaveCount(1, { timeout: 5000 });
        const cell = (key: string): ReturnType<Page['locator']> =>
            page.locator(`.grid-row[data-row-index="0"] [data-column-id="${key}"]`);
        await expect(cell('department').locator('.next-grid-showcase-badge')).toHaveText(
            'Engineering',
        );
        await expect(cell('progress').getByRole('progressbar')).toHaveAttribute(
            'aria-valuenow',
            '68',
        );
        expect(
            await page
                .locator('.next-grid-showcase-progress > span:last-child')
                .evaluateAll((labels) =>
                    labels.every((label) => label.scrollWidth <= label.clientWidth),
                ),
        ).toBe(true);
        await cell('budget').dblclick();
        const budget = page.getByRole('textbox', { name: 'Budget', exact: true });
        await expect(budget).toHaveValue('125000.25');
        await page.keyboard.press('Enter');
        await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeDisabled();
        await cell('department').dblclick();
        await page
            .getByRole('combobox', { name: 'Department', exact: true })
            .selectOption('Marketing');
        await page.keyboard.press('Enter');
        await expect(cell('department').locator('.next-grid-showcase-badge')).toHaveText(
            'Marketing',
        );
        await page.getByRole('button', { name: 'Undo', exact: true }).click();
        await expect(cell('department').locator('.next-grid-showcase-badge')).toHaveText(
            'Engineering',
        );
        await cell('progress').dblclick();
        const slider = page.getByRole('slider', { name: 'Completion', exact: true });
        await slider.press('Home');
        for (let step = 0; step < 5; step++) await slider.press('ArrowRight');
        await expect(page.locator('.next-grid-showcase-range-editor output')).toHaveText('5%');
        await page.keyboard.press('Enter');
        await expect(cell('progress').getByRole('progressbar')).toHaveAttribute(
            'aria-valuenow',
            '5',
        );
        await page.getByRole('button', { name: 'Undo', exact: true }).click();
        await expect(cell('progress').getByRole('progressbar')).toHaveAttribute(
            'aria-valuenow',
            '68',
        );
        await cell('status').dblclick();
        await page.getByRole('combobox', { name: 'Status', exact: true }).selectOption('Complete');
        await page.keyboard.press('Enter');
        await expect(cell('status').locator('.next-grid-showcase-badge')).toHaveText('Complete');
        await page.getByRole('button', { name: 'Undo', exact: true }).click();
        await cell('budget').dblclick();
        await budget.fill('-1');
        await page.keyboard.press('Enter');
        await expect(page.locator('.grid-editor-error')).toHaveText(
            'Budget must be a nonnegative number',
        );
        await budget.fill('140500.5');
        await page.keyboard.press('Enter');
        await expect(cell('budget')).toHaveText('$140,501');
        await page.getByRole('button', { name: 'Undo', exact: true }).click();
        await expect(cell('budget')).toHaveText('$125,000');
        await info.attach(`portfolio-${theme}`, {
            body: await page.screenshot(),
            contentType: 'image/png',
        });
        await page
            .getByRole('combobox', { name: 'Department filter', exact: true })
            .selectOption('Finance');
        await expect(page.locator('.next-grid-story-status')).toHaveText('40 projects');
        const departments = page.locator('.grid-cell[data-column-id="department"]');
        await expect(departments.first()).toHaveText('Finance');
        expect(new Set(await departments.allTextContents())).toEqual(new Set(['Finance']));
    });
}

test('showcase portfolio reaches and edits its last row with bounded recycled DOM', async ({
    page,
}) => {
    await openStory(page, 'grid-showcase--project-portfolio');
    await expect(page.locator('.next-grid-story-status')).toHaveText('240 projects', {
        timeout: 3000,
    });
    const rows = page.locator('.grid-body-center-content .grid-row[role="row"]');
    expect(await rows.count()).toBeLessThan(64);
    await page.locator('.grid-body-viewport').evaluate((element) => {
        element.scrollTop = element.scrollHeight;
    });
    const project = page.locator('.grid-row[data-row-index="239"] [data-column-id="project"]');
    await expect(project).toContainText('PRJ-240');
    await expect(project).toContainText('API observability');
    await project.dblclick();
    await page.locator('.grid-editor input').fill('Last portfolio project');
    await page.keyboard.press('Enter');
    await expect(project).toContainText('Last portfolio project');
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(project).toContainText('API observability');
    expect(await rows.count()).toBeLessThan(64);
    await page.getByRole('button', { name: 'Reset', exact: true }).click();
    await expect(page.locator('.next-grid-story-status')).toHaveText('240 projects');
});

test('showcase portfolio stays within a mobile viewport and exposes native editors', async ({
    page,
}, info) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openStory(page, 'grid-showcase--project-portfolio', 'dark');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
    );
    await expect(page.getByRole('grid', { name: 'Project portfolio', exact: true })).toBeVisible();
    const project = page.locator('.grid-row[data-row-index="0"] [data-column-id="project"]');
    await project.dblclick();
    await page.locator('.grid-editor input').fill('Mobile project');
    await page.keyboard.press('Enter');
    await expect(project).toContainText('Mobile project');
    await info.attach('portfolio-mobile', {
        body: await page.screenshot(),
        contentType: 'image/png',
    });
});

test('editing direct requests acknowledge external updates without claiming local writes', async ({
    page,
}) => {
    await openStory(page, 'grid-editing--direct-requests');
    const quantity = page.locator('.grid-row[data-row-index="0"] [data-column-id="quantity"]');
    await quantity.dblclick();
    await page.locator('.grid-editor input').fill('12');
    await page.keyboard.press('Enter');
    await expect(quantity).toHaveText('12');
    await expect(page.locator('.next-grid-editing-message')).toContainText('Accepted request');
    await page.getByRole('checkbox', { name: 'Accept requests', exact: true }).uncheck();
    await quantity.dblclick();
    await page.locator('.grid-editor input').fill('20');
    await page.keyboard.press('Enter');
    await expect(quantity).toHaveText('12');
    await expect(page.locator('.next-grid-editing-message')).toContainText('Declined request');
});

for (const theme of ['light', 'dark'] as const) {
    test(`editing renderer controls, lifecycle and combined state work in ${theme} theme`, async ({
        page,
    }, info) => {
        await openStory(page, 'grid-editing--renderer-lifecycle', theme);
        const first = page.locator('.grid-row[data-row-index="0"] input.next-grid-stock-control');
        await first.uncheck();
        await expect(first).not.toBeChecked();
        await page.getByRole('button', { name: 'Undo', exact: true }).click();
        await expect(first).toBeChecked();
        await page.getByRole('checkbox', { name: 'Stock column', exact: true }).uncheck();
        await expect(page.locator('input.next-grid-stock-control')).toHaveCount(0);
        await expect(page.locator('.next-grid-editing-resources')).toContainText(
            '0 renderers active',
        );
        await page.getByRole('checkbox', { name: 'Stock column', exact: true }).check();
        await expect(page.locator('input.next-grid-stock-control').first()).toBeVisible();
        await page
            .locator('.next-grid-story')
            .screenshot({ path: info.outputPath(`editing-${theme}.png`) });
    });
}

async function openStory(page: Page, id: string, theme = 'light'): Promise<void> {
    await page.goto(`/iframe.html?id=${id}&viewMode=story&globals=theme:${theme}`);
    await expect(page.locator('.grid-container')).toHaveCount(1);
    await expect(page.locator('.grid-row[role="row"][data-row-index="0"]')).toBeVisible();
}

for (const theme of ['light', 'dark'] as const) {
    test(`WP12 Row And Column Spans (${theme})`, async ({ page }, info) => {
        await page.setViewportSize({ width: 760, height: 680 });
        await openStory(page, 'grid-advanced-layout--row-and-column-spans', theme);
        const grid = page.getByRole('grid', { name: 'Shipment spans' });
        const anchor = grid.getByRole('gridcell', {
            name: 'Confirm loading window with the dispatch team',
        });
        await expect(anchor).toHaveAttribute('aria-rowspan', '3');
        await expect(anchor).toHaveAttribute('aria-colspan', '2');
        await expect(
            grid.getByRole('gridcell', { name: 'Freight' }).and(grid.locator('[aria-rowspan="3"]')),
        ).toHaveCount(1);
        const bounds = (await anchor.boundingBox())!;
        await anchor.dblclick({ position: { x: bounds.width - 20, y: bounds.height - 20 } });
        const editor = anchor.locator('input');
        await expect(editor).toHaveCSS('color-scheme', theme);
        await editor.fill('Dispatch confirmed for 08:00');
        await page.screenshot({
            path: info.outputPath(`row-and-column-spans-editor-${theme}.png`),
        });
        await editor.press('Enter');
        const edited = grid.getByRole('gridcell', { name: 'Dispatch confirmed for 08:00' });
        await expect(edited).toHaveAttribute('aria-rowspan', '3');
        await page.getByRole('button', { name: 'Filter out shipment 2' }).click();
        const status = page.getByLabel('Span status');
        await expect(status).toHaveText('Spans suspended · rowMissing');
        await expect(grid.locator('[aria-rowspan]')).toHaveCount(0);
        await page.getByRole('button', { name: 'Clear filter' }).click();
        await expect(edited).toHaveAttribute('aria-colspan', '2');
        const invalid = page.getByRole('button', { name: 'Try span across pinned edge' });
        await expect(invalid).toBeInViewport({ ratio: 1 });
        await invalid.click();
        await expect(status).toContainText('ineligible (partition)');
        await expect(edited).toHaveAttribute('aria-rowspan', '3');
        await page.screenshot({ path: info.outputPath(`row-and-column-spans-${theme}.png`) });
    });

    test(`WP12 Shipment Operations (${theme})`, async ({ page }, info) => {
        await page.setViewportSize({ width: 760, height: 680 });
        await openStory(page, 'grid-advanced-layout--shipment-operations', theme);
        const grid = page.getByRole('grid', { name: 'Shipment operations' });
        const anchor = grid.locator('[aria-rowspan="3"][aria-colspan="2"]');
        await expect(anchor).toBeVisible();
        await expect(grid.getByText('Shift brief', { exact: true })).toBeVisible();
        await expect(grid.getByText('Handoff', { exact: true })).toBeVisible();
        await expect(grid.getByText('Dock notice', { exact: false })).toBeVisible();
        const toggle = page.getByRole('button', { name: 'Toggle shipment 1 detail' });
        await expect(toggle).toBeInViewport({ ratio: 1 });
        await expect(toggle).toHaveCSS('color-scheme', theme);
        await toggle.focus();
        await toggle.press('Enter');
        await expect(toggle).toHaveAttribute('aria-expanded', 'true');
        const detail = grid.getByRole('region', { name: 'Details for row 1' });
        await expect(detail).toContainText('Inspect the seal');
        await expect(anchor).toHaveCount(0);
        await expect(page.getByLabel('Dispatch status')).toContainText('Shared window paused');
        await page.screenshot({ path: info.outputPath(`shipment-operations-detail-${theme}.png`) });
        await toggle.press('Space');
        await expect(toggle).toHaveAttribute('aria-expanded', 'false');
        await expect(detail).toHaveCount(0);
        await expect(anchor).toBeVisible();
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
            true,
        );
        await page.screenshot({ path: info.outputPath(`shipment-operations-${theme}.png`) });
    });

    test(`Column Spans clips its anchor and recovers from column changes (${theme})`, async ({
        page,
    }) => {
        await page.setViewportSize({ width: 1050, height: 800 });
        await openStory(page, 'grid-advanced-layout--column-spans', theme);
        const anchor = page.locator('.grid-row[data-row-index="0"] [data-column-id="dispatch"]');
        await expect(anchor).toHaveAttribute('aria-colspan', '6');
        await page.getByRole('button', { name: 'Scroll to end column' }).click();
        await expect
            .poll(() => page.locator('.grid-body-viewport').evaluate((node) => node.scrollLeft))
            .toBeGreaterThan(100);
        await expect(anchor).toHaveAttribute('aria-colspan', '6');
        await page.getByRole('button', { name: 'Hide packing' }).click();
        await expect(page.locator('.grid-body [aria-colspan]')).toHaveCount(0);
        await page.getByRole('button', { name: 'Restore packing' }).click();
        await expect(anchor).toHaveAttribute('aria-colspan', '6');
        await page.getByRole('button', { name: 'Move carrier before packing' }).click();
        await expect(page.locator('.grid-body [aria-colspan]')).toHaveCount(0);
        await page.getByRole('button', { name: 'Restore column order' }).click();
        await expect(anchor).toHaveAttribute('aria-colspan', '6');
    });

    test(`Column Span Interactions edits, selects, copies and fills through the anchor (${theme})`, async ({
        page,
    }) => {
        await openStory(page, 'grid-advanced-layout--column-span-interactions', theme);
        const first = page.locator('.grid-row[data-row-index="0"] [data-column-id="dispatch"]');
        const second = page.locator('.grid-row[data-row-index="1"] [data-column-id="dispatch"]');
        await page.getByRole('button', { name: 'Edit shipment note' }).click();
        await first.locator('input').fill('Updated loading window');
        await first.locator('input').press('Enter');
        await expect(first).toHaveText('Updated loading window');
        await page.getByRole('button', { name: 'Select shipment note' }).click();
        await expect(first).toHaveAttribute('aria-selected', 'true');
        await page.getByRole('button', { name: 'Copy selection' }).click();
        await expect(storyStatus(page)).toHaveText('Updated loading window');
        await page.getByRole('button', { name: 'Fill next shipment' }).click();
        await expect(second).toHaveText('Updated loading window');
        await page.getByRole('button', { name: 'Try invalid span' }).click();
        await expect(storyStatus(page)).toHaveText('Invalid span rejected');
        await expect(first).toHaveAttribute('aria-colspan', '6');
    });
}

test('editing typed values and computed setters preserve raw contracts and conditional read-only rules', async ({
    page,
}) => {
    await openStory(page, 'grid-editing--validated-inventory');
    await page.locator('.grid-row[data-row-index="0"] [data-column-id="total"]').dblclick();
    await page.locator('.grid-editor input').fill('10');
    await page.keyboard.press('Enter');
    await expect(page.locator('.grid-row[data-row-index="0"] [data-column-id="price"]')).toHaveText(
        '$10.00',
    );
    await page.locator('.grid-row[data-row-index="4"] [data-column-id="price"]').dblclick();
    await expect(page.locator('.grid-editor')).toHaveCount(0);
    await page.locator('.grid-row[data-row-index="0"] [data-column-id="available"]').dblclick();
    await page.locator('.grid-editor select').selectOption('false');
    await page.keyboard.press('Enter');
    await expect(
        page.locator('.grid-row[data-row-index="0"] [data-column-id="available"]'),
    ).toHaveText('false');
    await page.locator('.grid-body-viewport').evaluate((element) => {
        element.scrollLeft = element.scrollWidth;
    });
    await page.locator('.grid-row[data-row-index="0"] [data-column-id="received"]').dblclick();
    await page.locator('.grid-editor input').fill('2027-01-12');
    await page.keyboard.press('Enter');
    await expect(
        page.locator('.grid-row[data-row-index="0"] [data-column-id="received"]'),
    ).toHaveText('2027-01-12');
    await page.locator('.grid-row[data-row-index="0"] [data-column-id="updated"]').dblclick();
    await page.locator('.grid-editor input').fill('2027-01-12T09:30:00Z');
    await page.keyboard.press('Enter');
    await expect(
        page.locator('.grid-row[data-row-index="0"] [data-column-id="updated"]'),
    ).toHaveText('2027-01-12T09:30:00.000Z');
});

test('editing TSV quotes, multiple ranges and nullable clear stay atomic', async ({ page }) => {
    await openStory(page, 'grid-editing--clipboard-fill-history');
    await page.getByRole('combobox', { name: 'Target column' }).selectOption('note');
    await page
        .getByRole('textbox', { name: 'TSV', exact: true })
        .fill('"First\tline"\n"Second\nline"\nThird');
    await page.getByRole('button', { name: 'Apply TSV', exact: true }).click();
    await expect(page.locator('.grid-row[data-row-index="0"] [data-column-id="note"]')).toHaveText(
        'First\tline',
    );
    await expect(page.locator('.grid-row[data-row-index="1"] [data-column-id="note"]')).toHaveText(
        'Second\nline',
    );
    await page.getByRole('button', { name: 'Delete values', exact: true }).click();
    await expect(page.locator('.grid-row[data-row-index="0"] [data-column-id="note"]')).toHaveText(
        '',
    );
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(page.locator('.grid-row[data-row-index="0"] [data-column-id="note"]')).toHaveText(
        'First\tline',
    );
    await page.getByRole('checkbox', { name: 'Multiple ranges' }).check();
    await expect(page.locator('.next-grid-editing-summary')).toContainText('2 ranges');
    await page.getByRole('button', { name: 'Preview TSV', exact: true }).click();
    await expect(page.getByRole('textbox', { name: 'TSV', exact: true })).not.toHaveValue('');
});

test('editing multiple-range control reflects the committed selection after a new target preset', async ({
    page,
}) => {
    await openStory(page, 'grid-editing--clipboard-fill-history');
    const multiple = page.getByRole('checkbox', { name: 'Multiple ranges', exact: true });
    await multiple.check();
    await expect(page.locator('.next-grid-editing-summary')).toContainText('2 ranges');
    await page.getByRole('combobox', { name: 'Target column' }).selectOption('note');
    await expect(page.locator('.next-grid-editing-summary')).toContainText('1 ranges');
    expect(await multiple.isChecked()).toBe(false);
});

test('editing custom currency parser keeps raw precision independent of display formatting', async ({
    page,
}) => {
    await openStory(page, 'grid-editing--validated-inventory');
    const price = page.locator('.grid-row[data-row-index="0"] [data-column-id="price"]');
    await price.dblclick();
    await page.locator('.grid-editor input').fill('$4.257');
    await page.keyboard.press('Enter');
    await page.evaluate(
        () =>
            new Promise<void>((resolve) =>
                requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
            ),
    );
    expect(await price.textContent()).toBe('$4.26');
    await price.dblclick();
    await expect(page.locator('.grid-editor input')).toHaveValue('4.257');
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(price).toHaveText('$2.50');
});

for (const theme of ['light', 'dark'] as const)
    for (const story of [
        'validated-inventory',
        'custom-editors',
        'clipboard-fill-history',
        'transactions',
        'direct-requests',
        'renderer-lifecycle',
        'rtl-workflow',
    ])
        test(`editing story ${story} has usable controls and no runtime errors (${theme})`, async ({
            page,
        }) => {
            const errors: string[] = [];
            page.on('pageerror', (error) => errors.push(error.message));
            await openStory(page, `grid-editing--${story}`, theme);
            await expect(page.locator('.next-grid-editing-summary')).toContainText(
                story === 'direct-requests' ? '1000000 rows' : '100 rows',
            );
            await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeDisabled();
            await expect(
                page.getByRole('grid', { name: 'Editable inventory', exact: true }),
            ).toHaveCount(1);
            await expect(page.locator('html')).toHaveAttribute('data-next-grid-theme', theme);
            if (story === 'rtl-workflow') {
                await page.getByRole('button', { name: 'Fill first 3', exact: true }).click();
                await expect(
                    page.locator('.grid-row[data-row-index="2"] [data-column-id="quantity"]'),
                ).toHaveText('1');
            }
            expect(errors).toEqual([]);
        });

test('editing bulk toolbar and grid fit a narrow viewport without overlap', async ({
    page,
}, info) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openStory(page, 'grid-editing--clipboard-fill-history', 'dark');
    const geometry = await page.locator('.next-grid-editing-story').evaluate((element) => {
        const grid = element.querySelector<HTMLElement>('.grid-container')!.getBoundingClientRect();
        const toolbar = element
            .querySelector<HTMLElement>('.next-grid-story-toolbar')!
            .getBoundingClientRect();
        const detail = element
            .querySelector<HTMLElement>('.next-grid-editing-detail')!
            .getBoundingClientRect();
        return {
            left: grid.left,
            right: grid.right,
            height: grid.height,
            afterToolbar: grid.top >= toolbar.bottom - 1,
            beforeDetail: grid.bottom <= detail.top + 1,
            width: document.documentElement.scrollWidth,
        };
    });
    expect(geometry.left).toBeGreaterThanOrEqual(0);
    expect(geometry.right).toBeLessThanOrEqual(390);
    expect(geometry.width).toBeLessThanOrEqual(390);
    expect(geometry.height).toBeGreaterThan(130);
    expect(geometry.afterToolbar && geometry.beforeDetail).toBe(true);
    await page
        .locator('.next-grid-editing-story')
        .screenshot({ path: info.outputPath('editing-bulk-mobile.png') });
});

test('interaction keyboard story navigates and exits the composite without selection overhead', async ({
    page,
}) => {
    await openStory(page, 'grid-interaction--keyboard-navigation');
    const root = page.getByRole('grid', { name: 'Inventory', exact: true });
    await root.focus();
    await page.keyboard.press('Control+End');
    await expect(root).toHaveAttribute('aria-activedescendant', /.+/);
    await expect(
        page.locator('.grid-row[data-row-index="999"] [data-column-id="total"]'),
    ).toBeVisible();
    await expect(page.locator('.next-grid-interaction-summary')).toContainText(
        '0 rows selected | 0 ranges',
    );
    await expect(root.locator('input[type="checkbox"]')).toHaveCount(0);
    await page.keyboard.press('Tab');
    await expect(page.getByRole('button', { name: 'After grid', exact: true })).toBeFocused();
});

for (const [story, single] of [
    ['single-rows', true],
    ['multiple-rows', false],
    ['pinned-checkboxes', false],
] as const) {
    test(`interaction ${story} uses real row membership and header scope`, async ({ page }) => {
        await openStory(page, `grid-interaction--${story}`);
        const checkbox = (index: number): ReturnType<Page['locator']> =>
            page.locator(`.grid-row[data-row-index="${index}"] .grid-row-checkbox`);
        await checkbox(2).check();
        await checkbox(3).check();
        await expect(checkbox(2)).toBeChecked({ checked: !single });
        await expect(checkbox(3)).toBeChecked();
        await expect(page.locator('.next-grid-interaction-summary')).toContainText(
            single ? '1 row selected' : '2 rows selected',
        );
        const header = page.getByRole('checkbox', { name: 'Select all filtered rows' });
        if (single) await expect(header).toBeDisabled();
        else {
            await expect(header).toHaveAttribute('aria-checked', 'mixed');
            await header.check();
            await expect(page.locator('.next-grid-interaction-summary')).toContainText(
                '1000 rows selected',
            );
        }
    });
}

test('interaction stable restore, generated reset and duplicate rejection are inspectable', async ({
    page,
}) => {
    await openStory(page, 'grid-interaction--state-restore');
    await page.locator('.grid-row[data-row-index="2"] .grid-row-checkbox').check();
    await page.getByRole('button', { name: 'Save state', exact: true }).click();
    await page.getByRole('button', { name: 'Clear selection', exact: true }).click();
    await expect(page.locator('.next-grid-interaction-summary')).toContainText('0 rows selected');
    await page.getByRole('button', { name: 'Restore state', exact: true }).click();
    await expect(page.locator('.next-grid-interaction-summary')).toContainText('1 row selected');
    await page.locator('.grid-row[data-row-index="2"] [data-column-id="product"]').click();
    await expect(page.locator('.next-grid-interaction-summary')).toContainText('1 range');
    await page.getByRole('button', { name: 'Save state', exact: true }).click();
    await page.getByRole('button', { name: 'Duplicate IDs', exact: true }).click();
    await expect(page.locator('.next-grid-interaction-message')).toContainText('Duplicate row ID');
    await expect(page.locator('.next-grid-interaction-summary')).toContainText('1 range');
    await openStory(page, 'grid-interaction--generated-uuid');
    await page.locator('.grid-row[data-row-index="2"] .grid-row-checkbox').check();
    await page.getByRole('button', { name: 'Save state', exact: true }).click();
    await page.getByRole('button', { name: 'Refresh rows', exact: true }).click();
    await page.getByRole('button', { name: 'Restore state', exact: true }).click();
    await expect(page.locator('.next-grid-interaction-summary')).toContainText(
        '0 rows selected | 0 ranges',
    );
});

const interactionStories = [
    'keyboard-navigation',
    'single-rows',
    'multiple-rows',
    'pinned-checkboxes',
    'end-checkboxes',
    'cell-ranges',
    'pinned-grouped-rtl',
    'key-identity',
    'composite-identity',
    'generated-index',
    'generated-uuid',
    'state-restore',
    'duplicate-diagnostics',
    'retained-hidden-rows',
    'paged-rows',
    'direct-lazy',
    'unavailable-rows',
    'empty-and-errors',
    'zero-center-recovery',
];

for (const [story, count] of [
    ['client-stress', 100_000],
    ['direct-stress', 1_000_000],
] as const) {
    test(`interaction stress story ${story} reaches scaled endpoints with bounded DOM`, async ({
        page,
    }) => {
        await page.goto(`/iframe.html?id=grid-interaction--${story}&viewMode=story`);
        const root = page.getByRole('grid', { name: 'Inventory', exact: true });
        await expect(root).toHaveAttribute('aria-rowcount', String(count + 3));
        await expect(root).toHaveAttribute('aria-colcount', '1001');
        await root.focus();
        await page.keyboard.press('Control+End');
        await expect(
            page.locator(`.grid-row[data-row-index="${count - 1}"] [data-column-id="total"]`),
        ).toHaveText('$448.00');
        expect(await page.locator('.grid-cell').count()).toBeLessThan(2000);
        expect(await page.locator('.grid-header-cell').count()).toBeLessThan(32);
        await page.getByRole('button', { name: 'Clear selection', exact: true }).click();
    });
}
for (const theme of ['light', 'dark']) {
    for (const story of interactionStories)
        test(`interaction story ${story} renders without runtime errors (${theme})`, async ({
            page,
        }) => {
            const errors: string[] = [];
            page.on('pageerror', (error) => errors.push(error.message));
            await page.goto(
                `/iframe.html?id=grid-interaction--${story}&viewMode=story&globals=theme:${theme}`,
            );
            await expect(page.getByRole('grid', { name: 'Inventory', exact: true })).toHaveCount(1);
            await expect(page.locator('.next-grid-interaction-summary')).toContainText(
                '0 rows selected | 0 ranges',
            );
            if (story === 'empty-and-errors')
                await expect(page.locator('.grid-overlay-wrapper')).toHaveAttribute(
                    'data-overlay-state',
                    'empty',
                );
            else if (story === 'zero-center-recovery')
                await expect(page.getByRole('button', { name: 'Unpin all columns' })).toBeVisible();
            else
                await expect(
                    page.locator('.grid-row[role="row"][data-row-index="0"]'),
                ).toBeVisible();
            expect(errors).toEqual([]);
        });

    test(`interaction grouped RTL selection layout fits desktop and mobile (${theme})`, async ({
        page,
    }, info) => {
        await openStory(page, 'grid-interaction--pinned-grouped-rtl', theme);
        await page.locator('.grid-row[data-row-index="2"] .grid-row-checkbox').check();
        await expect(page.locator('.next-grid-interaction-summary')).toContainText(
            '1 row selected',
        );
        await info.attach(`interaction-${theme}-desktop`, {
            body: await page.screenshot(),
            contentType: 'image/png',
        });
        await page.setViewportSize({ width: 390, height: 844 });
        await expect
            .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
            .toBeLessThanOrEqual(390);
        const overflow = await page
            .locator(
                '.next-grid-story-toolbar button, .next-grid-story-control, .next-grid-interaction-summary',
            )
            .evaluateAll((nodes) =>
                nodes.some(
                    (node) =>
                        node.getBoundingClientRect().right > 390 ||
                        node.scrollWidth > node.clientWidth + 1,
                ),
            );
        expect(overflow).toBe(false);
        await expect(page.getByRole('button', { name: 'Unpin all columns' })).toBeVisible();
        await page.getByRole('button', { name: 'Unpin all columns' }).click();
        await expect(page.locator('.grid-header-cell[data-column-id="product"]')).toBeVisible();
        await info.attach(`interaction-${theme}-mobile`, {
            body: await page.screenshot(),
            contentType: 'image/png',
        });
    });
}

test('interaction lazy placeholder, empty/filter/error and page-retention recovery use production commands', async ({
    page,
}) => {
    await openStory(page, 'grid-interaction--unavailable-rows');
    const bodyCheckbox = page.locator('.grid-row[data-row-index="2"] .grid-row-checkbox');
    await expect(bodyCheckbox).toBeDisabled();
    await page.getByRole('button', { name: 'Load rows', exact: true }).click();
    await expect(bodyCheckbox).toBeEnabled();
    await page.getByRole('button', { name: 'Last row', exact: true }).click();
    await expect(page.locator('.next-grid-interaction-summary')).toContainText(
        'Row 1000000, Total',
    );
    await page.goto('/iframe.html?id=grid-interaction--empty-and-errors&viewMode=story');
    await expect(page.getByRole('button', { name: 'Last row', exact: true })).toBeDisabled();
    await page.getByRole('button', { name: 'Load rows', exact: true }).click();
    await page.getByRole('button', { name: 'No matches', exact: true }).click();
    await expect(page.locator('.grid-overlay-wrapper')).toHaveAttribute(
        'data-overlay-state',
        'noMatch',
    );
    await expect(page.getByRole('button', { name: 'Last row', exact: true })).toBeDisabled();
    await page.getByRole('button', { name: 'Clear filters', exact: true }).click();
    await page.getByRole('button', { name: 'Fail formatter', exact: true }).click();
    await expect(
        page.locator('.grid-row[data-row-index="2"] [data-column-id="total"]'),
    ).toHaveAttribute('aria-invalid', 'true');
    await page.getByRole('button', { name: 'Recover formatter', exact: true }).click();
    await expect(
        page.locator('.grid-row[data-row-index="2"] [data-column-id="total"]'),
    ).not.toHaveAttribute('aria-invalid');
    for (const retained of [false, true]) {
        await openStory(
            page,
            `grid-interaction--${retained ? 'retained-hidden-rows' : 'paged-rows'}`,
        );
        await page.locator('.grid-row[data-row-index="2"] .grid-row-checkbox').check();
        await page.getByRole('button', { name: 'Next page', exact: true }).click();
        await expect(page.locator('.next-grid-interaction-summary')).toContainText(
            retained ? '1 row selected' : '0 rows selected',
        );
        await page.getByRole('button', { name: 'Last row', exact: true }).click();
        await expect(page.locator('.next-grid-interaction-summary')).toContainText('Row 25, Total');
    }
});

for (const theme of ['light', 'dark']) {
    for (const direction of ['ltr', 'rtl']) {
        test(`nested group story retains leaf controls and labels in ${direction}/${theme}`, async ({
            page,
        }, testInfo) => {
            const errors: string[] = [];
            page.on('pageerror', (error) => errors.push(error.message));
            await openStory(
                page,
                direction === 'ltr' ? 'grid-columns--grouped' : 'grid-columns--rtl-grouped',
                theme,
            );
            await expect(page.locator('.grid-header-wrapper')).toHaveCSS('height', '90px');
            await expect(page.locator('.grid-header-viewport .grid-header-group-row')).toHaveCount(
                2,
            );
            const total = page.locator('.grid-header-cell[data-column-id="total"]');
            expect(
                await total.evaluate((node) =>
                    (node.getAttribute('aria-labelledby') ?? '')
                        .split(' ')
                        .map((id) => document.getElementById(id)?.textContent),
                ),
            ).toEqual(['Inventory', 'Valuation', 'Total']);
            await page.getByRole('button', { name: 'Save state', exact: true }).click();
            await page.getByRole('checkbox', { name: 'Total', exact: true }).uncheck();
            await expect(
                page.locator(
                    '.grid-header-pinned-right .grid-header-group-cell[data-group-id="valuation"]',
                ),
            ).toHaveCount(0);
            await page.getByRole('button', { name: 'Restore', exact: true }).click();
            await expect(
                page.locator(
                    '.grid-header-pinned-right .grid-header-group-cell[data-group-id="valuation"]',
                ),
            ).toHaveText('Valuation');
            await total.locator('.grid-header-label').click();
            await expect(total).toHaveAttribute('aria-sort', 'ascending');
            await page
                .getByRole('separator', { name: 'Resize Total', exact: true })
                .press(direction === 'ltr' ? 'ArrowRight' : 'ArrowLeft');
            await expect(
                page.locator(
                    '.grid-header-pinned-right .grid-header-group-cell[data-group-id="valuation"]',
                ),
            ).toHaveCSS('width', '170px');
            await page.getByRole('button', { name: 'Restore', exact: true }).click();
            await testInfo.attach(`groups-${direction}-${theme}.png`, {
                body: await page.screenshot(),
                contentType: 'image/png',
            });
            await page.setViewportSize({ width: 375, height: 812 });
            await expect
                .poll(() =>
                    page
                        .locator('.grid-container')
                        .evaluate((node) => node.getBoundingClientRect().right),
                )
                .toBeLessThanOrEqual(375);
            await testInfo.attach(`groups-${direction}-${theme}-mobile.png`, {
                body: await page.screenshot(),
                contentType: 'image/png',
            });
            expect(errors).toEqual([]);
        });
    }
}

test('single and multi-sort stories update recycled headers', async ({ page }) => {
    await openStory(page, 'grid--basic');
    const id = page.locator('.grid-header-cell[data-column-index="0"]');
    await id.click();
    await expect(id).toHaveAttribute('data-sort-direction', 'asc');
    await id.click();
    await expect(id).toHaveAttribute('data-sort-direction', 'desc');
    await expect(
        page.locator('.grid-row[data-row-index="0"] .grid-cell[data-column-index="0"]'),
    ).toHaveText('100');
    await openStory(page, 'grid--multi-sort');
    await expect(page.locator('.grid-header-cell[data-column-index="4"]')).toHaveAttribute(
        'data-sort-priority',
        '1',
    );
    const secondary = page.locator('.grid-header-cell[data-column-index="0"]');
    await expect(secondary).toHaveAttribute('data-sort-priority', '2');
    await secondary.click({ modifiers: ['Shift'] });
    await expect(secondary).not.toHaveAttribute('data-sort-direction', 'desc');
});

test('column state story demonstrates legacy constructor, partial patch and full restore with computed defaults', async ({
    page,
}) => {
    await openStory(page, 'grid-columns--state-transactions');
    const id = page.locator('.grid-row[data-row-index="0"] [data-column-id="id"]');
    await expect(id).toHaveText('1000');
    await expect(page.locator('.grid-row[data-row-index="0"] [data-column-id="total"]')).toHaveText(
        '$620.00',
    );
    await page.getByRole('button', { name: 'Apply column patch', exact: true }).click();
    await expect(page.locator('.grid-header-cell[data-column-id="quantity"]')).toHaveCount(0);
    await expect(page.locator('.grid-header-cell[data-column-id="name"]')).toHaveCSS(
        'width',
        '180px',
    );
    await page.locator('.grid-header-cell[data-column-id="id"] .grid-header-label').click();
    await expect(id).toHaveText('1');
    await page.getByRole('button', { name: 'Restore legacy state', exact: true }).click();
    await expect(id).toHaveText('1000');
    await expect(page.locator('.grid-header-cell[data-column-id="quantity"]')).toHaveCount(0);
    await expect(page.locator('.grid-header-cell[data-column-id="name"]')).toHaveCSS(
        'width',
        '180px',
    );
    await page.getByRole('button', { name: 'Restore', exact: true }).click();
    await expect(page.locator('.grid-header-cell[data-column-id="quantity"]')).toHaveCount(1);
    await expect(page.getByRole('combobox', { name: 'Product width' })).toHaveValue('flex');
    await expect(storyStatus(page)).toBeEmpty();
});

test('filter stories apply, clear, and restore state', async ({ page }) => {
    await openStory(page, 'grid-filtering--api-pipeline');
    await page.getByRole('button', { name: 'Apply', exact: true }).click();
    await expect(page.locator('.next-grid-story-status')).not.toHaveText('80 rows');
    await page.getByRole('button', { name: 'Clear', exact: true }).click();
    await expect(page.locator('.next-grid-story-status')).toHaveText('80 rows');
    await openStory(page, 'grid-filtering--initial-state');
    const original = await page.locator('.next-grid-story-status').textContent();
    await page.getByRole('button', { name: 'Clear', exact: true }).click();
    await expect(page.locator('.next-grid-story-status')).toHaveText('80 rows');
    await page.getByRole('button', { name: 'Restore', exact: true }).click();
    await expect(page.locator('.next-grid-story-status')).toHaveText(original ?? '');
});

test('the Excel-only footer story shows one button and names the file by function', async ({
    page,
}) => {
    await openStory(page, 'grid-pagination--footer-excel-export');
    await expect(page.locator('.grid-export-format')).toHaveCount(0);
    const button = page.getByRole('button', { name: 'Export Excel', exact: true });
    await expect(button.locator('svg.grid-export-icon-sheet')).toHaveCount(1);
    const [download] = await Promise.all([page.waitForEvent('download'), button.click()]);
    expect(download.suggestedFilename()).toMatch(/^members-filtered-\d{4}-\d{2}-\d{2}\.xlsx$/);
});

test('the footer export story downloads every row, not only the current page', async ({ page }) => {
    await openStory(page, 'grid-pagination--footer-export');
    await expect(page.locator('.grid-pagination-page')).toHaveText('Page 1 of 6');
    const [download] = await Promise.all([
        page.waitForEvent('download'),
        page.getByRole('button', { name: 'Export', exact: true }).click(),
    ]);
    expect(download.suggestedFilename()).toBe('members.csv');
    const text = await (await import('node:fs/promises')).readFile(await download.path(), 'utf8');
    // A header and 137 records, each ending with CRLF.
    expect(
        text
            .replace(/^\uFEFF/, '')
            .trimEnd()
            .split('\r\n'),
    ).toHaveLength(138);
    await page.getByRole('button', { name: 'Count CSV rows (API)' }).click();
    await expect(storyStatus(page)).toHaveText(/^137 rows in export-\d{4}-\d{2}-\d{2}-\d{4}\.csv$/);
});

test('footer navigation, custom page size, empty and no-match stories work', async ({ page }) => {
    await openStory(page, 'grid-pagination--footer-navigation');
    await page.getByRole('button', { name: 'Next page', exact: true }).click();
    await expect(page.locator('.grid-pagination-page')).toHaveText('Page 2 of 6');
    await page.getByRole('button', { name: 'Custom 17', exact: true }).click();
    await expect(page.getByRole('combobox', { name: 'Rows per page' })).toHaveValue('17');
    await expect(page.locator('.grid-pagination-page')).toHaveText('Page 3 of 9');
    await page.getByRole('button', { name: 'Disable', exact: true }).click();
    await expect(page.locator('.grid-footer-wrapper')).toBeHidden();
    await page.goto('/iframe.html?id=grid-pagination--empty-and-no-match&viewMode=story');
    await expect(page.locator('.grid-overlay-wrapper')).toHaveAttribute(
        'data-overlay-state',
        'empty',
    );
    await page.getByRole('button', { name: 'No matches', exact: true }).click();
    await expect(page.locator('.grid-overlay-wrapper')).toHaveAttribute(
        'data-overlay-state',
        'noMatch',
    );
    await page.getByRole('button', { name: 'Show rows', exact: true }).click();
    await expect(page.locator('.grid-overlay-wrapper')).not.toHaveClass(/visible/);
});

test('formatter error story recovers and retains a usable grid', async ({ page }) => {
    await openStory(page, 'grid--cell-error');
    await expect(page.locator('.grid-cell-error')).toHaveCount(1);
    await page.getByRole('button', { name: 'Recover', exact: true }).click();
    await expect(page.locator('.grid-cell-error')).toHaveCount(0);
    await expect(
        page.locator('.grid-row[data-row-index="0"] .grid-cell[data-column-index="1"]'),
    ).toHaveText('User 1');
    await page.getByRole('button', { name: 'Fail', exact: true }).click();
    await expect(page.locator('.grid-cell-error')).toHaveCount(1);
});

for (const theme of ['light', 'dark']) {
    for (const direction of ['ltr', 'rtl']) {
        test(`production pinned story supports ${direction} controls and recovery in ${theme}`, async ({
            page,
        }, testInfo) => {
            const errors: string[] = [];
            page.on('pageerror', (error) => errors.push(error.message));
            await openStory(
                page,
                direction === 'rtl'
                    ? 'grid-columns--rtl-pinned-surfaces'
                    : 'grid-columns--pinned-surfaces',
                theme,
            );
            await expect(page.getByRole('combobox', { name: 'Pin ID', exact: true })).toHaveValue(
                'start',
            );
            await expect(
                page.getByRole('combobox', { name: 'Pin Total', exact: true }),
            ).toHaveValue('end');
            await expect(page.locator('.grid-header-pinned-right')).toBeVisible();
            await page.getByRole('button', { name: 'Save state', exact: true }).click();
            await page
                .getByRole('combobox', { name: 'Pin Total', exact: true })
                .selectOption('none');
            await expect(page.locator('.grid-header-pinned-right')).toBeHidden();
            await page.getByRole('button', { name: 'Restore', exact: true }).click();
            await expect(
                page.getByRole('combobox', { name: 'Pin Total', exact: true }),
            ).toHaveValue('end');
            await expect(page.locator('.grid-header-pinned-right')).toBeVisible();
            await testInfo.attach(`pins-${direction}-${theme}.png`, {
                body: await page.screenshot(),
                contentType: 'image/png',
            });
            await page.getByRole('checkbox', { name: 'Narrow host' }).check();
            const recovery = page.getByRole('button', { name: 'Unpin all columns', exact: true });
            await expect(recovery).toBeVisible();
            await recovery.focus();
            await recovery.press('Enter');
            await expect(recovery).toBeHidden();
            await expect(page.getByRole('combobox', { name: 'Pin ID', exact: true })).toHaveValue(
                'none',
            );
            await expect(
                page.getByRole('combobox', { name: 'Pin Total', exact: true }),
            ).toHaveValue('none');
            await page.getByRole('checkbox', { name: 'Narrow host' }).uncheck();
            await page.getByRole('button', { name: 'Restore', exact: true }).click();
            await page.setViewportSize({ width: 375, height: 812 });
            await expect
                .poll(() =>
                    page
                        .locator('.grid-container')
                        .evaluate((node) => node.getBoundingClientRect().right),
                )
                .toBeLessThanOrEqual(375);
            await expect(page.locator('.grid-row[role="row"][data-row-index="0"]')).toBeVisible();
            await expect(storyStatus(page)).toBeEmpty();
            await testInfo.attach(`pins-${direction}-${theme}-mobile.png`, {
                body: await page.screenshot(),
                contentType: 'image/png',
            });
            expect(errors).toEqual([]);
        });
    }
    test(`combined client stress story renders in ${theme} theme`, async ({ page }, testInfo) => {
        const errors: string[] = [];
        page.on('pageerror', (error) => errors.push(error.message));
        await openStory(page, 'grid--client-wide', theme);
        await expect(page.locator('html')).toHaveAttribute('data-next-grid-theme', theme);
        await expect(page.locator('.grid-pagination-page')).toHaveText('Page 1 of 200');
        await page.getByRole('button', { name: 'Last page', exact: true }).click();
        await expect(page.locator('.grid-pagination-page')).toHaveText('Page 200 of 200');
        expect(await page.locator('.grid-cell').count()).toBeLessThan(1_000);
        const desktop = await page.locator('.grid-container').boundingBox();
        expect(desktop).not.toBeNull();
        expect(desktop!.x).toBeGreaterThanOrEqual(0);
        expect(desktop!.x + desktop!.width).toBeLessThanOrEqual(1280);
        await testInfo.attach(`client-wide-${theme}.png`, {
            body: await page.screenshot(),
            contentType: 'image/png',
        });
        await page.setViewportSize({ width: 375, height: 812 });
        await expect
            .poll(async () => {
                const box = await page.locator('.grid-container').boundingBox();
                return box !== null && box.x >= 0 && box.x + box.width <= 375;
            })
            .toBe(true);
        await expect(page.getByRole('button', { name: 'First page', exact: true })).toBeVisible();
        const footerDoesNotOverlap = await page.locator('.grid-footer').evaluate((footer) => {
            const rects = Array.from(
                footer.querySelectorAll(
                    '.grid-pagination-button, .grid-pagination-page, .grid-pagination-range, .grid-pagination-page-size',
                ),
                (element) => element.getBoundingClientRect(),
            );
            return rects.every((left, index) =>
                rects
                    .slice(index + 1)
                    .every(
                        (right) =>
                            left.right <= right.left + 1 ||
                            right.right <= left.left + 1 ||
                            left.bottom <= right.top + 1 ||
                            right.bottom <= left.top + 1,
                    ),
            );
        });
        expect(footerDoesNotOverlap).toBe(true);
        await testInfo.attach(`client-wide-${theme}-mobile.png`, {
            body: await page.screenshot(),
            contentType: 'image/png',
        });
        expect(errors).toEqual([]);
    });
}

test('switching stories releases the previous grid observer', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.addInitScript(() => {
        const OriginalObserver = window.ResizeObserver;
        const active = new Set<ResizeObserver>();
        let created = 0;
        class TrackingObserver extends OriginalObserver {
            observe(target: Element, options?: ResizeObserverOptions): void {
                if (target.classList.contains('grid-body-viewport') && !active.has(this)) {
                    active.add(this);
                    created++;
                }
                super.observe(target, options);
            }
            disconnect(): void {
                active.delete(this);
                super.disconnect();
            }
        }
        window.ResizeObserver = TrackingObserver;
        Reflect.set(window, 'nextGridStoryObservers', () => ({ active: active.size, created }));
    });
    await page.goto('/?path=/story/grid--basic');
    const preview = page.frameLocator('#storybook-preview-iframe');
    await expect(preview.locator('.grid-container')).toHaveCount(1);
    const frame = page.frames().find((item) => item.url().includes('iframe.html'));
    if (!frame) throw new Error('Missing Storybook preview frame');
    await expect
        .poll(() =>
            frame.evaluate(
                () =>
                    (
                        Reflect.get(window, 'nextGridStoryObservers') as () => { active: number }
                    ).call(window).active,
            ),
        )
        .toBe(1);
    await frame.evaluate(() => {
        Reflect.set(window, 'nextGridLifecycleMarker', 'same-document');
    });
    await page.locator('a[href*="/story/grid--multi-sort"]').click();
    await expect(preview.locator('.grid-header-cell[data-sort-priority="2"]')).toHaveCount(1);
    await expect
        .poll(() =>
            frame.evaluate(
                () =>
                    (
                        Reflect.get(window, 'nextGridStoryObservers') as () => { active: number }
                    ).call(window).active,
            ),
        )
        .toBe(1);
    const counts = await frame.evaluate(() =>
        (
            Reflect.get(window, 'nextGridStoryObservers') as () => {
                active: number;
                created: number;
            }
        ).call(window),
    );
    expect(counts.created).toBeGreaterThan(1);
    expect(await frame.evaluate(() => Reflect.get(window, 'nextGridLifecycleMarker'))).toBe(
        'same-document',
    );
    expect(errors).toEqual([]);
});

for (const theme of ['light', 'dark']) {
    test(`shared custom header menu uses theme tokens, capabilities and error presentation (${theme})`, async ({
        page,
    }, testInfo) => {
        const errors: string[] = [];
        page.on('pageerror', (error) => errors.push(error.message));
        await openStory(page, 'grid-columns--header-menus', theme);
        await page.getByRole('button', { name: 'Column menu for ID', exact: true }).click();
        await expect(page.getByRole('menuitem', { name: 'Pin end', exact: true })).toBeDisabled();
        await expect(
            page.getByRole('menuitem', { name: 'Unavailable action', exact: true }),
        ).toBeDisabled();
        const popup = page.getByRole('menu');
        expect(await popup.evaluate((node) => getComputedStyle(node).backgroundColor)).toBe(
            theme === 'dark' ? 'rgb(32, 32, 32)' : 'rgb(255, 255, 255)',
        );
        await testInfo.attach(`menu-${theme}-desktop.png`, {
            body: await page.screenshot(),
            contentType: 'image/png',
        });
        await page.getByRole('menuitem', { name: 'Fail custom action', exact: true }).click();
        await expect(storyStatus(page)).toHaveText('Custom action failed');
        await page.getByRole('button', { name: 'Column menu for ID', exact: true }).click();
        await page.getByRole('menuitem', { name: 'Hide with custom action', exact: true }).click();
        await expect(page.locator('.grid-header-cell[data-column-id="id"]')).toHaveCount(0);
        await page.setViewportSize({ width: 375, height: 812 });
        await page.getByRole('button', { name: 'Column menu for Product', exact: true }).click();
        const bounds = await popup.evaluate((node) => {
            const menu = node.getBoundingClientRect();
            const root = node.parentElement!.getBoundingClientRect();
            return (
                menu.left >= root.left &&
                menu.right <= root.right &&
                menu.top >= root.top &&
                menu.bottom <= root.bottom
            );
        });
        expect(bounds).toBe(true);
        await testInfo.attach(`menu-${theme}-mobile.png`, {
            body: await page.screenshot(),
            contentType: 'image/png',
        });
        await openStory(page, 'grid-columns--without-menus', theme);
        await expect(page.locator('.grid-column-menu, .grid-column-menu-trigger')).toHaveCount(0);
        expect(errors).toEqual([]);
    });
    test(`header right-click opens the complete getMenuItems list (${theme})`, async ({ page }) => {
        const errors: string[] = [];
        page.on('pageerror', (error) => errors.push(error.message));
        await openStory(page, 'grid-columns--custom-menu-items', theme);
        await page
            .locator('.grid-header-cell[data-column-id="name"] .grid-header-label')
            .click({ button: 'right' });
        const menu = page.getByRole('menu');
        await expect(menu.getByRole('menuitem')).toHaveText([
            'Hide "Product" (custom)',
            'Sort A to Z',
            'Sort Z to A',
            'Remove sort',
            'Pin start',
            'Pin end',
            'Unpin',
        ]);
        await expect(menu.getByRole('separator')).toHaveCount(2);
        await menu.getByRole('menuitem', { name: 'Sort Z to A', exact: true }).click();
        await expect(menu).toHaveCount(0);
        await expect(page.locator('.grid-header-cell[data-column-id="name"]')).toHaveAttribute(
            'aria-sort',
            'descending',
        );
        expect(errors).toEqual([]);
    });
    test(`cell right-click opens the body menu without moving focus (${theme})`, async ({
        page,
    }) => {
        const errors: string[] = [];
        page.on('pageerror', (error) => errors.push(error.message));
        await openStory(page, 'grid-columns--custom-menu-items', theme);
        const target = page.locator(
            '.grid-row[data-row-index="2"] .grid-cell[data-column-id="name"]',
        );
        await target.click({ button: 'right', position: { x: 20, y: 10 } });
        const menu = page.getByRole('menu');
        await expect(menu.getByRole('menuitem')).toHaveText([
            'Copy cell',
            'Copy row',
            'Paste',
            'Copy with headers',
            'Show target',
            'Hide this column',
        ]);
        // No column of this story is editable.
        await expect(menu.getByRole('menuitem', { name: 'Paste' })).toBeDisabled();
        await expect(target).toHaveClass(/grid-menu-target/);
        await menu.getByRole('menuitem', { name: 'Show target', exact: true }).click();
        await expect(storyStatus(page)).toContainText('column name');
        await expect(target).not.toHaveClass(/grid-menu-target/);
        expect(errors).toEqual([]);
    });
    test(`column controls, full restore and responsive sizing work in ${theme} theme`, async ({
        page,
    }, testInfo) => {
        const errors: string[] = [];
        page.on('pageerror', (error) => errors.push(error.message));
        await openStory(page, 'grid-columns--interactive', theme);
        await expect(page.getByRole('separator', { name: 'Resize Quantity' })).toHaveCount(0);
        await page.getByRole('button', { name: 'Save state', exact: true }).click();
        await page.getByRole('checkbox', { name: 'Total', exact: true }).uncheck();
        await expect(page.locator('.grid-header-cell[data-column-id="total"]')).toHaveCount(0);
        await page.getByRole('button', { name: 'Move Product', exact: true }).press('ArrowLeft');
        await expect(page.locator('.grid-header-cell[data-column-id="name"]')).toHaveCSS(
            'left',
            '0px',
        );
        await page.getByRole('button', { name: 'Restore', exact: true }).click();
        await expect(page.getByRole('checkbox', { name: 'Total', exact: true })).toBeChecked();
        await expect(page.locator('.grid-header-cell[data-column-id="id"]')).toHaveCSS(
            'left',
            '0px',
        );
        await page.getByRole('button', { name: 'Fit', exact: true }).click();
        await expect(page.getByRole('combobox', { name: 'Product width' })).toHaveValue('fixed');
        await expect(storyStatus(page)).toBeEmpty();
        await page.getByRole('button', { name: 'Autosize', exact: true }).click();
        await expect(storyStatus(page)).toBeEmpty();
        await expect(page.locator('.grid-column-measurement')).toHaveCount(0);
        await testInfo.attach(`columns-${theme}.png`, {
            body: await page.screenshot(),
            contentType: 'image/png',
        });
        await page.setViewportSize({ width: 375, height: 812 });
        await expect
            .poll(() =>
                page
                    .locator('.grid-container')
                    .evaluate((node) => node.getBoundingClientRect().right),
            )
            .toBeLessThanOrEqual(375);
        await page.getByRole('button', { name: 'Fit', exact: true }).click();
        await expect(storyStatus(page)).toBeEmpty();
        await testInfo.attach(`columns-${theme}-mobile.png`, {
            body: await page.screenshot(),
            contentType: 'image/png',
        });
        expect(errors).toEqual([]);
    });
}

test('WP6 React adapter story: context, column changes, ref and remount', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => {
        if (message.type() === 'error' || message.type() === 'warning') errors.push(message.text());
    });
    await openStory(page, 'adapters-react--component-renderers');
    const status = page
        .locator(
            '.grid-row[data-row-index="0"] [data-column-id="status"] .next-grid-react-cell > span',
        )
        .first();
    await expect(status).toHaveCSS('border-top-color', 'rgb(37, 99, 235)');
    await page.getByRole('button', { name: 'Change accent (context)' }).click();
    await expect(status).toHaveCSS('border-top-color', 'rgb(22, 163, 74)');
    await page.getByRole('button', { name: 'Sort by total (ref)' }).click();
    await expect(page.getByRole('list', { name: 'Events' })).toContainText(
        'sortChanged: total desc',
    );
    await page.getByRole('button', { name: 'Remove Total column' }).click();
    await expect(page.getByRole('columnheader', { name: 'Total' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Remount (new key)' }).click();
    await expect(page.locator('.grid-container')).toHaveCount(1);
    await expect(status).toBeVisible();
    expect(errors).toEqual([]);
});
