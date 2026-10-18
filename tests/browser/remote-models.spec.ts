import { expect, test, type Page, type Locator } from '@playwright/test';

async function open(page: Page, story: string, theme = 'light'): Promise<void> {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`/iframe.html?id=grid-remote--${story}&viewMode=story&globals=theme:${theme}`);
    await expect(page.getByRole('grid')).toBeVisible();
    await expect(cell(page, 'id')).not.toHaveText(/Loading|Unable|^$/);
}
function cell(page: Page, id: string, row = 0): Locator {
    return page.locator(`.grid-row[data-row-index="${row}"] [data-column-id="${id}"]`);
}
async function bottom(page: Page): Promise<void> {
    await page.locator('.grid-body-viewport').evaluate((element) => {
        element.scrollTop = element.scrollHeight;
    });
}
async function diagnostic(page: Page): Promise<Record<string, number | string>> {
    return JSON.parse((await page.locator('.remote-diagnostics').textContent()) ?? '{}') as Record<
        string,
        number | string
    >;
}

test('infinite million endpoints keep DOM, cache and request bounds', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await open(page, 'infinite');
    await expect(cell(page, 'id')).toHaveText('R-0');
    await bottom(page);
    await expect(cell(page, 'id', 999999)).toHaveText('R-999999');
    const metrics = await diagnostic(page);
    expect(metrics.loadedRows).toBeLessThanOrEqual(300);
    expect(metrics.pendingRequests).toBeLessThanOrEqual(2);
    expect(await page.locator('.grid-cell').count()).toBeLessThan(400);
    expect(errors).toEqual([]);
    await test.info().attach('remote-endpoint-metrics', {
        body: JSON.stringify(metrics),
        contentType: 'application/json',
    });
});

test('estimated horizon expands to a final exact count without loading holes', async ({ page }) => {
    await open(page, 'estimated');
    await expect(page.getByRole('grid')).toHaveAttribute('aria-rowcount', '-1');
    for (let i = 0; i < 20; i++) {
        await bottom(page);
        await expect.poll(async () => (await diagnostic(page)).pendingRequests).toBe(0);
        if ((await diagnostic(page)).countKind === 'final') break;
    }
    await bottom(page);
    await expect(cell(page, 'id', 1374)).toHaveText('R-1374');
    await expect(page.getByRole('grid')).toHaveAttribute('aria-rowcount', '1376');
    expect((await diagnostic(page)).countKind).toBe('final');
});

test('server query models, pagination cache reuse and context replacement', async ({ page }) => {
    await open(page, 'server-side');
    await page.getByRole('button', { name: 'Sort descending', exact: true }).click();
    await expect(cell(page, 'id')).toHaveText('R-4999');
    await page.getByRole('searchbox', { name: 'Search remote rows' }).fill('Sensor 42');
    await expect(cell(page, 'id')).toHaveText('R-4942');
    await expect(page.locator('.remote-request')).toContainText('Sensor 42');
    await page.getByRole('button', { name: 'Save state', exact: true }).click();
    await page.getByRole('searchbox', { name: 'Search remote rows' }).fill('Sensor 123');
    await expect(cell(page, 'id')).toHaveText('R-4123');
    await page.getByRole('button', { name: 'Restore state', exact: true }).click();
    await expect(cell(page, 'id')).toHaveText('R-4942');
    await page.getByRole('searchbox', { name: 'Search remote rows' }).fill('');
    await expect(cell(page, 'id')).toHaveText('R-4999');
    await expect.poll(async () => (await diagnostic(page)).pendingRequests).toBe(0);
    const requests = (await diagnostic(page)).requests;
    await page.getByRole('button', { name: 'Next page', exact: true }).click();
    await expect(cell(page, 'id')).toHaveText('R-4974');
    expect((await diagnostic(page)).requests).toBe(requests);
    await page.getByRole('combobox', { name: 'Tenant' }).selectOption('B');
    await expect(cell(page, 'id')).toHaveText('B-R-4974');
});

test('remote headers and menus delegate sorting and column filters to the datasource', async ({
    page,
}) => {
    await open(page, 'server-side');
    await expect(page.locator('.grid-header-group-cell').first()).toBeVisible();
    const header = page.locator('.grid-header-cell[data-column-id="value"]');
    await header.locator('.grid-header-label').click();
    await expect(header).toHaveAttribute('aria-sort', 'ascending', { timeout: 5000 });
    await expect(page.getByRole('grid')).toBeFocused();
    await page.keyboard.press('Control+Home');
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await expect(page.getByRole('grid')).toHaveAttribute(
        'aria-activedescendant',
        (await header.getAttribute('id'))!,
    );
    await page.keyboard.press('Enter');
    await expect(header).toHaveAttribute('aria-sort', 'descending');
    await expect(cell(page, 'id')).toHaveText('R-4999');
    await page.getByRole('button', { name: 'Column menu for Reading', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Sort ascending', exact: true }).click();
    await expect(cell(page, 'id')).toHaveText('R-0');
    await page.getByRole('button', { name: 'West region', exact: true }).click();
    await expect(cell(page, 'id')).toHaveText('R-0');
    await expect(page.locator('.remote-request')).toContainText('"operator":"equals"');
});

test('row-only remote Ctrl+A selects the loaded cohort rather than the remote total', async ({
    page,
}) => {
    await open(page, 'row-selection');
    await cell(page, 'value').click();
    await page.keyboard.press('ControlOrMeta+a');
    await expect.poll(async () => Number((await diagnostic(page)).selected)).toBe(100);
    await expect(
        page.getByRole('checkbox', { name: 'Select all loaded rows', exact: true }),
    ).toBeChecked();
    expect((await diagnostic(page)).requests).toBe(1);
});

test('remote datasource replacement, count shrink and no-match restore the exact page geometry', async ({
    page,
}) => {
    await open(page, 'server-side');
    await page.getByRole('button', { name: 'Replace datasource', exact: true }).click();
    await expect(cell(page, 'id')).toHaveText('new-R-0');
    await page.getByRole('button', { name: 'Next page', exact: true }).click();
    await expect(cell(page, 'id')).toHaveText('new-R-25');
    await page.getByRole('button', { name: 'Shrink to 13', exact: true }).click();
    await expect(cell(page, 'id')).toHaveText('new-R-0');
    await expect(page.locator('.grid-pagination-range')).toHaveText('Rows 1-13 of 13');
    await expect(page.getByRole('grid')).toHaveAttribute('aria-rowcount', '15');
    await page.getByRole('searchbox', { name: 'Search remote rows' }).fill('no-such-sensor');
    await expect(page.getByText('No matching rows', { exact: true })).toBeVisible();
    await page.getByRole('searchbox', { name: 'Search remote rows' }).fill('');
    await expect(cell(page, 'id')).toHaveText('new-R-0');
});

test('unloaded clipboard commands return unavailable without fetching their address', async ({
    page,
}) => {
    await open(page, 'infinite');
    const before = (await diagnostic(page)).requests;
    await page.getByRole('button', { name: 'Probe unloaded clipboard', exact: true }).click();
    await expect(page.locator('.remote-message')).toHaveText(
        'Copy: unavailable; paste: unavailable',
    );
    expect((await diagnostic(page)).requests).toBe(before);
    await expect(cell(page, 'id')).toHaveText('R-0');
});

test('terminal and invalid partial responses preserve rows and recover explicitly', async ({
    page,
}) => {
    await page.goto('/iframe.html?id=grid-remote--failures&viewMode=story');
    await expect(cell(page, 'id')).toHaveText('Unable to load');
    await expect(page.locator('.grid-cell-data-error').first()).toBeVisible();
    const before = (await diagnostic(page)).requests;
    await page.getByRole('button', { name: 'Retry failed rows', exact: true }).click();
    await expect
        .poll(async () => Number((await diagnostic(page)).requests))
        .toBeGreaterThan(Number(before));
    await page.getByRole('combobox', { name: 'Response mode' }).selectOption('partial');
    await page.getByRole('button', { name: 'Refresh', exact: true }).click();
    await expect(page.locator('.remote-diagnostics')).toContainText('error');
    await page.getByRole('combobox', { name: 'Response mode' }).selectOption('healthy');
    await page.getByRole('button', { name: 'Retry failed rows', exact: true }).click();
    await expect(cell(page, 'id')).toHaveText('R-0');
    await expect(cell(page, 'id')).not.toHaveAttribute('aria-busy');
    await expect(page.locator('.grid-cell-data-error')).toHaveCount(0);
    await page.getByRole('combobox', { name: 'Response mode' }).selectOption('network');
    await page.getByRole('button', { name: 'Refresh', exact: true }).click();
    await expect(cell(page, 'id')).toHaveText('Unable to load');
    await page.getByRole('button', { name: 'Use local rows', exact: true }).click();
    await expect(cell(page, 'id')).toHaveText('local');
    await expect(
        page.locator('.grid-cell-data-error, .grid-cell-loading, .grid-cell[aria-busy]'),
    ).toHaveCount(0);
});

test('loaded-only selection and controlled edit requests never mutate remote cache', async ({
    page,
}) => {
    await open(page, 'server-side');
    await page.getByRole('checkbox', { name: 'Select all loaded rows', exact: true }).check();
    expect(Number((await diagnostic(page)).selected)).toBeLessThanOrEqual(300);
    await cell(page, 'value').dblclick();
    await expect(page.locator('.remote-diagnostics')).toContainText('"editSession":"value"', {
        timeout: 5000,
    });
    await page.locator('.grid-editor input').fill('777');
    await page.keyboard.press('Enter');
    await expect(page.locator('.remote-message')).toContainText('requested');
    await expect(cell(page, 'value')).toHaveText('0');
    await page.getByRole('button', { name: 'Apply requested change', exact: true }).click();
    await expect(cell(page, 'value')).toHaveText('777');
});

test('live viewport coalesces bursts, changes ranges and disconnects in the same document', async ({
    page,
}) => {
    await open(page, 'live-viewport');
    await page.getByRole('button', { name: 'Pause', exact: true }).click();
    const before = Number((await diagnostic(page)).frames);
    await page.getByRole('button', { name: 'Burst 1000', exact: true }).click();
    await expect(cell(page, 'value')).toHaveText('999');
    expect(Number((await diagnostic(page)).frames) - before).toBeLessThanOrEqual(3);
    await test.info().attach('live-burst-metrics', {
        body: JSON.stringify({ before, after: await diagnostic(page), pushes: 1000 }),
        contentType: 'application/json',
    });
    await bottom(page);
    await expect(cell(page, 'id', 999999)).toHaveText('R-999999');
    await page.getByRole('button', { name: 'Destroy', exact: true }).click();
    await expect(page.getByRole('grid')).toHaveCount(0);
    await expect(page.locator('.remote-message')).toHaveText('Disconnected: 1');
    await page.getByRole('button', { name: 'Late push', exact: true }).click();
    await expect(page.getByRole('grid')).toHaveCount(0);
});

test('ignored-abort out-of-order query results cannot replace newest rows', async ({ page }) => {
    await open(page, 'server-side');
    await page.getByRole('checkbox', { name: 'Hold responses' }).check();
    await page.getByRole('checkbox', { name: 'Ignore abort' }).check();
    await page.getByRole('searchbox', { name: 'Search remote rows' }).fill('Sensor 123');
    await expect(page.locator('.remote-request')).toContainText('Sensor 123');
    await page.getByRole('searchbox', { name: 'Search remote rows' }).fill('Sensor 456');
    await expect(page.locator('.remote-request')).toContainText('Sensor 456');
    await page.getByRole('button', { name: 'Release newest', exact: true }).click();
    await expect(cell(page, 'id')).toHaveText('R-456');
    await page.getByRole('button', { name: 'Release all', exact: true }).click();
    await expect(cell(page, 'id')).toHaveText('R-456');
});

test('same-document remote create/destroy detaches ignored-abort callbacks and pending frames', async ({
    page,
}) => {
    await open(page, 'infinite');
    await page.getByRole('button', { name: 'Destroy', exact: true }).click();
    const result = await page.evaluate(async () => {
        const { Grid } = await import('../../src/index.ts');
        const originalDocument = document;
        const signals: AbortSignal[] = [];
        const complete: (() => void)[] = [];
        let destroyed = 0;
        let frames = 0;
        for (let index = 0; index < 5; index++) {
            const host = document.createElement('div');
            Object.assign(host.style, { width: '500px', height: '300px' });
            document.body.append(host);
            const grid = new Grid<{ id: string }>({
                container: host,
                columnDefs: [{ key: 'id' }],
                rowModelType: 'infinite',
                remoteOptions: { initialRowCount: { kind: 'known', count: 10 }, prefetchBlocks: 0 },
                datasource: {
                    getRows: (request): Promise<{ startRow: number; rows: { id: string }[] }> => {
                        signals.push(request.signal);
                        return new Promise((resolve) =>
                            complete.push(() =>
                                resolve({
                                    startRow: request.startRow,
                                    rows: Array.from(
                                        { length: request.endRow - request.startRow },
                                        (_, offset) => ({ id: String(request.startRow + offset) }),
                                    ),
                                }),
                            ),
                        );
                    },
                    destroy: (): void => {
                        destroyed++;
                    },
                },
                diagnostics: {
                    onFrame: (): void => {
                        frames++;
                    },
                },
            });
            grid.destroy();
            host.remove();
        }
        const before = frames;
        complete.forEach((settle) => settle());
        await Promise.resolve();
        await Promise.resolve();
        await new Promise<void>((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        );
        return {
            destroyed,
            aborted: signals.every((signal) => signal.aborted),
            requested: signals.length,
            before,
            after: frames,
            grids: document.querySelectorAll('.grid-container').length,
            sameDocument: document === originalDocument,
        };
    });
    expect(result.destroyed).toBe(5);
    expect(result.requested).toBeGreaterThanOrEqual(5);
    expect(result.aborted).toBe(true);
    expect(result.after).toBe(result.before);
    expect(result.grids).toBe(0);
    expect(result.sameDocument).toBe(true);
});

for (const [story, theme, width] of [
    ['wide', 'light', 1280],
    ['rtl-server-side', 'dark', 700],
] as const) {
    test(`${story} native scrolling and screenshot ${theme}`, async ({ page }, info) => {
        await open(page, story, theme);
        await page.setViewportSize({ width, height: 800 });
        await bottom(page);
        const last = story === 'wide' ? 999999 : 24;
        await expect(cell(page, 'id', last)).not.toHaveText(/Loading|Unable|^$/);
        if (story === 'wide') {
            await page.locator('.grid-body-viewport').evaluate((element) => {
                element.scrollLeft = element.scrollWidth;
            });
            await expect(
                page.locator('.grid-row[data-row-index="999999"] [data-column-id="c999"]'),
            ).toHaveText('999999:999');
        }
        expect(await page.locator('.grid-cell').count()).toBeLessThan(1200);
        await page.screenshot({ path: info.outputPath(`${story}-${theme}.png`), fullPage: true });
    });
}
