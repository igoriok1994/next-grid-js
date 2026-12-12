import { expect, test, type Page, type Locator } from '@playwright/test';

const scenes = [
    ['orders', 'Orders', 'orders', 'ORD-080'],
    ['support-queue', 'Support queue', 'tickets', 'TKT-080'],
    ['team-capacity', 'Team capacity', 'people', 'EMP-080'],
    ['budget-planner', 'Budget planner', 'budgets', 'BUD-080'],
    ['release-control', 'Release control', 'releases', 'REL-080'],
] as const;

for (const theme of ['light', 'dark']) {
    for (const story of ['interaction-states', 'rtl-interaction-states']) {
        test(`theme matrix ${story} preserves editors, local themes and status states (${theme})`, async ({
            page,
        }) => {
            await page.setViewportSize({ width: 1440, height: 1000 });
            await page.goto(
                `/iframe.html?id=grid-themes--${story}&viewMode=story&globals=theme:${theme}`,
            );
            const main = page.getByRole('grid', { name: 'Theme interaction matrix', exact: true });
            await expect(main.locator('.grid-cell-selected').first()).toBeVisible();
            await expect(main.locator('.grid-header-checkbox:visible')).toHaveJSProperty(
                'indeterminate',
                true,
            );
            await expect(
                page
                    .getByRole('grid', { name: 'Loading', exact: true })
                    .locator('.grid-cell-loading')
                    .first(),
            ).toBeVisible();
            await expect(
                page
                    .getByRole('grid', { name: 'Data error', exact: true })
                    .locator('.grid-cell-data-error')
                    .first(),
            ).toBeVisible();
            await expect(
                page
                    .getByRole('grid', { name: 'Formatter error', exact: true })
                    .locator('.grid-cell-error')
                    .first(),
            ).toBeVisible();
            await expect(page.getByLabel('Unavailable preset')).toBeDisabled();
            const local = page.getByLabel('Grid theme', { exact: true });
            await local.selectOption(theme === 'light' ? 'Dark' : 'Light');
            await expect(main).toHaveCSS('color-scheme', theme === 'light' ? 'dark' : 'light');
            const badge = main.locator('.grid-row[data-row-index="0"] .next-grid-showcase-badge');
            await expect(badge).toHaveCSS(
                'color',
                theme === 'light' ? 'rgb(125, 224, 180)' : 'rgb(23, 104, 71)',
                { timeout: 1500 },
            );
            await page.getByLabel('Interaction state', { exact: true }).selectOption('Editing');
            await expect(main.locator('.grid-editor select')).toBeVisible();
            await main.locator('.grid-editor select').selectOption('Paid');
            await page.keyboard.press('Enter');
            await page.getByLabel('Interaction state', { exact: true }).selectOption('Invalid');
            await expect(main.locator('.grid-editor-invalid')).toBeVisible();
            await expect(main.locator('.grid-editor input')).toHaveValue('-1');
            await page.keyboard.press('Escape');
            await local.selectOption('Page theme');
            await expect(main).toHaveCSS('color-scheme', theme);
        });
    }
}
async function open(page: Page, story: string, name: string, theme = 'light'): Promise<void> {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(
        `/iframe.html?id=grid-showcase--${story}&viewMode=story&globals=theme:${theme}`,
    );
    await expect(page.getByRole('grid', { name, exact: true })).toHaveCount(1);
    await expect(
        page.locator('.grid-row[data-row-index="0"] [role="gridcell"]').first(),
    ).toBeVisible();
}
function cell(page: Page, key: string, index = 0): Locator {
    return page.locator(`.grid-row[data-row-index="${index}"] [data-column-id="${key}"]`);
}
async function edit(page: Page, key: string, value: string): Promise<void> {
    await cell(page, key).dblclick();
    await page.locator('.grid-editor input').fill(value);
    await page.keyboard.press('Enter');
}
async function undo(page: Page): Promise<void> {
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
}

test('showcase Orders edits quantities, discounts and statuses through one computed total', async ({
    page,
}) => {
    await open(page, 'orders', 'Orders');
    await expect(cell(page, 'total')).toHaveText('$269.10');
    await edit(page, 'quantity', '3');
    await expect(cell(page, 'total')).toHaveText('$403.65');
    await edit(page, 'discount', '20');
    await expect(cell(page, 'total')).toHaveText('$358.80');
    await undo(page);
    await expect(cell(page, 'total')).toHaveText('$403.65');
    await undo(page);
    await expect(cell(page, 'total')).toHaveText('$269.10');
    await page.getByRole('button', { name: 'Redo', exact: true }).click();
    await expect(cell(page, 'total')).toHaveText('$403.65');
    await undo(page);
    await edit(page, 'quantity', '-1');
    await expect(page.locator('.grid-editor-error')).toContainText('Quantity');
    await page.keyboard.press('Escape');
    await cell(page, 'payment').dblclick();
    await page.locator('.grid-editor select').selectOption('Paid');
    await page.keyboard.press('Enter');
    await expect(cell(page, 'payment')).toHaveText('Paid');
    await edit(page, 'price', '200.25');
    await expect(cell(page, 'total')).toHaveText('$360.45');
    await cell(page, 'price').dblclick();
    await expect(page.locator('.grid-editor input')).toHaveValue('200.25');
    await page.keyboard.press('Escape');
    await undo(page);
    await expect(cell(page, 'total')).toHaveText('$269.10');
    await cell(page, 'delivery').dblclick();
    await page.locator('.grid-editor select').selectOption('Delivered');
    await page.keyboard.press('Enter');
    await expect(cell(page, 'delivery')).toHaveText('Delivered');
    await undo(page);
    await expect(cell(page, 'delivery')).toHaveText('Processing');
});

test('showcase Support Queue closes current filtered tickets and releases retired native actions', async ({
    page,
}) => {
    await open(page, 'support-queue', 'Support queue');
    await expect(cell(page, 'sla')).toContainText('overdue');
    const action = page.getByRole('button', { name: 'Close TKT-001', exact: true });
    await action.evaluate((element) => Reflect.set(window, 'retiredShowcaseAction', element));
    await action.click();
    await expect(cell(page, 'status')).toHaveText('Closed');
    await expect(action).toBeDisabled();
    await undo(page);
    await expect(cell(page, 'status')).toHaveText('Open');
    await page
        .getByRole('searchbox', { name: 'Search tickets', exact: true })
        .fill('Invoice mismatch');
    await page.getByRole('button', { name: 'Close TKT-002', exact: true }).click();
    await expect(cell(page, 'status')).toHaveText('Closed');
    await page.getByRole('button', { name: 'Reset', exact: true }).click();
    await expect(page.locator('.next-grid-showcase-message')).toHaveText('');
    await page.evaluate(() => {
        const old = Reflect.get(window, 'retiredShowcaseAction');
        if (old instanceof HTMLButtonElement) old.click();
        Reflect.deleteProperty(window, 'retiredShowcaseAction');
    });
    await expect(page.locator('.next-grid-showcase-message')).toHaveText('');
    await expect(cell(page, 'status')).toHaveText('Open');
    await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeDisabled();
    await cell(page, 'assignee').dblclick();
    await page.locator('.grid-editor select').selectOption('Sam Patel');
    await page.keyboard.press('Enter');
    await expect(cell(page, 'assignee')).toContainText('Sam Patel');
});

test('showcase Team Capacity recalculates overload and validates weekly hours', async ({
    page,
}) => {
    await open(page, 'team-capacity', 'Team capacity');
    await expect(cell(page, 'name').locator('.next-grid-showcase-avatar')).toHaveText('MC');
    await expect(cell(page, 'load')).toContainText('120%');
    await expect(cell(page, 'load').locator('[data-tone]')).toHaveAttribute('data-tone', 'rose');
    await edit(page, 'allocated', '24');
    await expect(cell(page, 'load')).toContainText('60%');
    await expect(cell(page, 'load').locator('[data-tone]')).toHaveAttribute('data-tone', 'green');
    await undo(page);
    await expect(cell(page, 'load')).toContainText('120%');
    await edit(page, 'capacity', '0');
    await expect(page.locator('.grid-editor-error')).toContainText('Capacity');
    await page.keyboard.press('Escape');
    await page
        .getByRole('combobox', { name: 'Department filter', exact: true })
        .selectOption('Finance');
    await expect(cell(page, 'department')).toHaveText('Finance');
});

test('showcase Budget Planner updates variance, handles zero plans and rejects negative expenses', async ({
    page,
}) => {
    await open(page, 'budget-planner', 'Budget planner');
    await expect(cell(page, 'variance')).toHaveText('+$12,500');
    await expect(cell(page, 'variance').locator('[data-tone]')).toHaveAttribute(
        'data-tone',
        'rose',
    );
    await edit(page, 'actual', '90000');
    await expect(cell(page, 'variance')).toHaveText('-$10,000');
    await expect(cell(page, 'used')).toContainText('90%');
    await undo(page);
    await expect(cell(page, 'variance')).toHaveText('+$12,500');
    await edit(page, 'planned', '0');
    await expect(cell(page, 'used')).toContainText('Unplanned');
    await edit(page, 'actual', '-3');
    await expect(page.locator('.grid-editor-error')).toContainText('nonnegative');
    await page.keyboard.press('Escape');
});

test('showcase Release Control toggles native flags, edits rollout and dates with undo/reset', async ({
    page,
}) => {
    await open(page, 'release-control', 'Release control');
    const flag = page.getByRole('checkbox', { name: 'Enable flag REL-001', exact: true });
    await expect(flag).not.toBeChecked();
    await flag.focus();
    await page.keyboard.press('Space');
    await expect(flag).toBeChecked();
    await undo(page);
    await expect(flag).not.toBeChecked();
    await cell(page, 'rollout').dblclick();
    const slider = page.getByRole('slider', { name: 'Rollout', exact: true });
    await slider.press('End');
    await page.keyboard.press('Enter');
    await expect(cell(page, 'rollout')).toContainText('100%');
    await undo(page);
    await expect(cell(page, 'rollout')).toContainText('35%');
    await edit(page, 'target', '2026-11-04');
    await expect(cell(page, 'target')).toHaveText('Nov 4, 2026');
    await page.getByRole('button', { name: 'Reset', exact: true }).click();
    await expect(flag).not.toBeChecked();
    await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeDisabled();
    await page.locator('.grid-body-viewport').evaluate((node) => {
        node.scrollTop = node.scrollHeight;
    });
    const lastFlag = page.getByRole('checkbox', { name: 'Enable flag REL-080', exact: true });
    await expect(lastFlag).toBeChecked();
    await lastFlag.evaluate((element) => Reflect.set(window, 'retiredShowcaseFlag', element));
    await lastFlag.uncheck();
    await expect(lastFlag).not.toBeChecked();
    await undo(page);
    await expect(lastFlag).toBeChecked();
    await page.getByRole('button', { name: 'Reset', exact: true }).click();
    // Reset retires the old renderer in the next grid frame, not synchronously. Until then a
    // click is rejected as stale; once it is retired, the old control must do nothing.
    await expect
        .poll(() =>
            page.evaluate(() => {
                const old = Reflect.get(window, 'retiredShowcaseFlag');
                return old instanceof HTMLInputElement && old.isConnected;
            }),
        )
        .toBe(false);
    await page.evaluate(() => {
        const old = Reflect.get(window, 'retiredShowcaseFlag');
        if (old instanceof HTMLInputElement) old.click();
        Reflect.deleteProperty(window, 'retiredShowcaseFlag');
    });
    await expect(page.locator('.next-grid-showcase-message')).toHaveText('');
    await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeDisabled();
});

for (const [story, name, noun, lastId] of scenes) {
    for (const theme of ['light', 'dark'])
        test(`showcase ${story} renders readable bounded cells in ${theme}`, async ({
            page,
        }, info) => {
            const errors: string[] = [];
            page.on('pageerror', (error): void => {
                errors.push(error.message);
            });
            await open(page, story, name, theme);
            await expect(page.locator('.next-grid-story-status')).toHaveText(`80 ${noun}`);
            expect(
                await page.locator('.grid-body-center-content .grid-row[role="row"]').count(),
            ).toBeLessThan(64);
            expect(await page.locator('.next-grid-showcase-badge').count()).toBeGreaterThan(0);
            expect(
                await page
                    .locator('.next-grid-showcase-progress > span:last-child')
                    .evaluateAll((labels) =>
                        labels.every((label) => label.scrollWidth <= label.clientWidth),
                    ),
            ).toBe(true);
            await info.attach(`${story}-${theme}`, {
                body: await page.screenshot(),
                contentType: 'image/png',
            });
            expect(errors).toEqual([]);
        });
    test(`showcase ${story} filters, resets and reaches its last logical row`, async ({ page }) => {
        await open(page, story, name);
        const filter = page.locator('.next-grid-story-toolbar > select');
        const value = await filter.locator('option').nth(1).getAttribute('value');
        await filter.selectOption(value!);
        const filteredCount =
            story === 'support-queue'
                ? 20
                : story.includes('planner') || story === 'team-capacity'
                  ? 16
                  : 27;
        await expect(page.locator('.next-grid-story-status')).toHaveText(
            `${filteredCount} ${noun}`,
        );
        const key =
            story === 'orders'
                ? 'payment'
                : story === 'support-queue'
                  ? 'priority'
                  : story === 'release-control'
                    ? 'environment'
                    : 'department';
        await expect(cell(page, key)).toHaveText(value!);
        await page.getByRole('button', { name: 'Reset', exact: true }).click();
        await expect(page.locator('.next-grid-story-status')).toHaveText(`80 ${noun}`);
        await page.getByRole('searchbox').fill(value!);
        await expect(page.locator('.next-grid-story-status')).toHaveText(
            `${filteredCount} ${noun}`,
        );
        await page.getByRole('button', { name: 'Reset', exact: true }).click();
        await expect(page.getByRole('searchbox')).toHaveValue('');
        await expect(page.locator('.next-grid-story-status')).toHaveText(`80 ${noun}`);
        await page.locator('.grid-body-viewport').evaluate((node) => {
            node.scrollTop = node.scrollHeight;
        });
        await expect(
            page.locator('.grid-body-pinned-left .grid-row[data-row-index="79"]'),
        ).toContainText(lastId);
    });
    test(`showcase ${story} fits mobile without an outer horizontal scroll`, async ({
        page,
    }, info) => {
        await open(page, story, name, 'dark');
        await page.setViewportSize({ width: 390, height: 844 });
        await page.evaluate(
            () =>
                new Promise<void>((resolve) =>
                    requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
                ),
        );
        await expect(page.getByRole('grid', { name, exact: true })).toBeVisible();
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
            true,
        );
        await info.attach(`${story}-mobile`, {
            body: await page.screenshot(),
            contentType: 'image/png',
        });
    });
}

test('WP7 theme, density, direction and locale switch on one grid', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(
        '/iframe.html?id=grid-themes--theme-and-density&viewMode=story&globals=theme:light',
    );
    const container = page.locator('.grid-container');
    await expect(container).toHaveCount(1);
    await expect(page.getByText('Rows 1-50 of 200')).toBeVisible();
    await page.getByLabel('Locale', { exact: true }).selectOption('ru');
    await expect(page.getByText('Строки 1–50 из 200')).toBeVisible();
    await expect(page.getByRole('combobox', { name: 'Строк на странице' })).toBeVisible();
    await page.getByLabel('Density', { exact: true }).selectOption('compact');
    await expect(container).toHaveClass(/next-grid-density-compact/);
    await page.getByLabel('Direction', { exact: true }).selectOption('rtl');
    await expect(container).toHaveAttribute('dir', 'rtl');
    // Every option survives the remounts the others cause.
    await expect(page.getByText('Строки 1–50 из 200')).toBeVisible();
    await expect(container).toHaveClass(/next-grid-density-compact/);
    await page.getByLabel('Color scheme', { exact: true }).selectOption('dark');
    await expect(container).toHaveClass(/next-grid-theme-dark/);
    // Row height changes on the live grid: the same container takes the new height.
    const live = await container.elementHandle();
    await page.getByLabel('Row height', { exact: true }).selectOption('40');
    await expect(page.getByText(/^Row height 40px/)).toBeVisible();
    expect(await container.evaluate((element, before) => element === before, live)).toBe(true);
    await expect(container).toHaveCount(1);
    expect(errors).toEqual([]);
});
