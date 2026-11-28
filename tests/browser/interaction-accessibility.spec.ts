import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { auditGridAccessibility } from './harness/accessibility-audit';

async function scan(page: Page, info: TestInfo): Promise<void> {
    const audit = await auditGridAccessibility(page);
    await info.attach('axe-results', {
        body: JSON.stringify(audit.raw, null, 2),
        contentType: 'application/json',
    });
    await info.attach('scoped-axe-limitations', {
        body: JSON.stringify(audit.limitations, null, 2),
        contentType: 'application/json',
    });
    expect(audit.unexpected).toEqual([]);
    // Incomplete rules remain in the attached report; neither this nor DOM checks proves AT announcements.
}

test.beforeEach(async ({ page }) => {
    await page.goto('/interaction-grid.html');
    await page.waitForFunction(() => window.nextGridInteractionFixture?.stats.frames.length > 1);
});

test('external labelled-by names the one composite root; conflicting or blank labels reject before DOM creation', async ({
    page,
}, info) => {
    await page.evaluate(() => {
        const label = document.createElement('h2');
        label.id = 'inventory-label';
        label.textContent = 'Inventory';
        document.querySelector('#before')!.before(label);
        window.nextGridInteractionFixture.create({ ariaLabelledBy: 'inventory-label' });
    });
    await expect(page.getByRole('grid', { name: 'Inventory', exact: true })).toHaveCount(1);
    await scan(page, info);
    for (const options of [
        { ariaLabel: 'Conflict', ariaLabelledBy: 'inventory-label' },
        { ariaLabel: '   ' },
        { ariaLabelledBy: '' },
    ]) {
        const message = await page.evaluate((options) => {
            try {
                window.nextGridInteractionFixture.create(options);
                return '';
            } catch (error) {
                return error instanceof Error ? error.message : String(error);
            }
        }, options);
        expect(message).toMatch(/ariaLabel|ariaLabelledBy/);
        await expect(page.locator('#grid .grid-container')).toHaveCount(0);
    }
});

test('scoped scanner explanation rejects a pinned cell whose explicit row owner was lost', async ({
    page,
}) => {
    await page.evaluate(() => window.nextGridInteractionFixture.create({ rows: 5, pinned: true }));
    await page.waitForFunction(() => window.nextGridInteractionFixture.stats.frames.length > 1);
    await page.evaluate(() => {
        const root = document.querySelector('#grid [role="grid"]')!;
        const cell = root.querySelector<HTMLElement>('.grid-body-pinned-left [role="gridcell"]')!;
        const row = [...root.querySelectorAll('[role="row"][aria-owns]')].find((row) =>
            row.getAttribute('aria-owns')!.split(' ').includes(cell.id),
        )!;
        row.setAttribute(
            'aria-owns',
            row
                .getAttribute('aria-owns')!
                .split(' ')
                .filter((id) => id !== cell.id)
                .join(' '),
        );
    });
    const audit = await auditGridAccessibility(page);
    expect(audit.unexpected.some((failure) => failure.rule === 'aria-required-children')).toBe(
        true,
    );
});

test('scoped scanner explanation rejects a scroll viewport without the root keyboard entry', async ({
    page,
}) => {
    await page.evaluate(() => {
        document.querySelector<HTMLElement>('#grid [role="grid"]')!.tabIndex = -1;
    });
    const audit = await auditGridAccessibility(page);
    expect(audit.unexpected.some((failure) => failure.rule === 'scrollable-region-focusable')).toBe(
        true,
    );
});

test('visual frame keeps auxiliary UI outside the single named navigation grid', async ({
    page,
}) => {
    const root = page.getByRole('grid', { name: 'Interaction grid' });
    await expect(root).toHaveClass(/grid-interaction-root/);
    const structure = await root.evaluate((root) => {
        const frame = root.closest('.grid-container')!;
        return {
            ownsBody: root.contains(frame.querySelector('.grid-body-viewport')),
            ownsHeader: root.contains(frame.querySelector('.grid-header')),
            ownsFooter: root.contains(frame.querySelector('.grid-footer-wrapper')),
            ownsStatus: root.contains(frame.querySelector('.grid-overlay-wrapper')),
            outerRole: frame.getAttribute('role'),
            tabIndex: root.getAttribute('tabindex'),
        };
    });
    expect(structure).toEqual({
        ownsBody: true,
        ownsHeader: true,
        ownsFooter: false,
        ownsStatus: false,
        outerRole: null,
        tabIndex: '0',
    });
});

for (const theme of ['light', 'dark'] as const) {
    test(`sorted-header contrast (${theme})`, async ({ page }, info) => {
        await page.evaluate((theme) => {
            document
                .querySelector('#grid .grid-container')!
                .classList.add(`next-grid-theme-${theme}`);
            window.nextGridInteractionFixture.grid.setSortModel([
                { colId: 'c1', direction: 'asc' },
            ]);
        }, theme);
        await expect(
            page.locator('#grid [role="columnheader"][data-column-id="c1"]'),
        ).toHaveAttribute('aria-sort', 'ascending');
        const results = await new AxeBuilder({ page })
            .include('#grid')
            .withRules(['color-contrast'])
            .analyze();
        await info.attach('axe-contrast', {
            body: JSON.stringify(results, null, 2),
            contentType: 'application/json',
        });
        expect(results.violations).toEqual([]);
    });
    test(`accessible grouped/pinned selection and sorted headers (${theme})`, async ({
        page,
    }, info) => {
        await page.evaluate((theme) => {
            const f = window.nextGridInteractionFixture;
            f.create({
                pinned: true,
                groups: true,
                rows: 30,
                rowSelection: {
                    mode: 'multiple',
                    showCheckbox: true,
                    checkboxPlacement: 'selectionColumn',
                },
                cellSelection: { mode: 'range' },
            });
            document
                .querySelector('#grid .grid-container')!
                .classList.add(`next-grid-theme-${theme}`);
            f.grid.setSortModel([{ colId: 'c1', direction: 'asc' }]);
            f.grid.setRowSelected({ rowId: '29' }, true);
            f.grid.setCellRange(
                { row: { displayIndex: 0 }, colId: 'c0' },
                { row: { displayIndex: 1 }, colId: 'c2' },
            );
            f.grid.setFocusedCell({ row: { displayIndex: 0 }, colId: 'c1' });
        }, theme);
        const root = page.getByRole('grid', { name: 'Interaction grid' });
        await expect(root).toHaveAttribute('aria-activedescendant', /cell-0-/);
        await expect(root).toHaveAttribute('aria-multiselectable', 'true');
        await expect(
            page.locator('#grid [data-column-id="c1"][role="columnheader"]'),
        ).toHaveAttribute('aria-sort', 'ascending');
        await expect(
            page.getByRole('checkbox', { name: 'Select all filtered rows' }),
        ).toHaveAttribute('aria-checked', 'mixed');
        await scan(page, info);
    });
}

for (const state of ['empty', 'no-match', 'unavailable', 'error', 'all-hidden'] as const) {
    test(`accessible edge state (${state})`, async ({ page }, info) => {
        await page.evaluate((state) => {
            const f = window.nextGridInteractionFixture;
            f.create({
                rows: state === 'empty' ? 0 : 30,
                lazy: state === 'unavailable',
                unavailable: state === 'unavailable',
                formatterError: state === 'error',
                pinned: true,
                cellSelection: { mode: 'range' },
            });
            if (state === 'no-match') f.grid.setQuickFilter('missing text');
            if (state === 'all-hidden')
                for (let index = 0; index < 20; index++)
                    f.grid.setColumnVisibility(`c${index}`, false);
        }, state);
        await page.waitForFunction(() => window.nextGridInteractionFixture.stats.frames.length > 1);
        const root = page.getByRole('grid', { name: 'Interaction grid' });
        await root.focus();
        await expect(root).toBeFocused();
        await scan(page, info);
    });
}

test('accessible recovery and open menu retain a named composite and native controls', async ({
    page,
}, info) => {
    await page.evaluate(() => {
        const f = window.nextGridInteractionFixture;
        f.create({
            pinned: true,
            groups: true,
            rowSelection: {
                mode: 'multiple',
                showCheckbox: true,
                checkboxPlacement: 'selectionColumn',
            },
        });
        document.querySelector<HTMLElement>('#grid')!.style.width = '120px';
    });
    const recovery = page.getByRole('button', { name: 'Unpin all columns' });
    await expect(recovery).toBeVisible();
    await recovery.focus();
    await scan(page, info);
    await recovery.click();
    await page.evaluate(() => {
        document.querySelector<HTMLElement>('#grid')!.style.width = '640px';
    });
    await page.waitForFunction(
        () => (window.nextGridInteractionFixture.stats.frames.at(-1)?.viewport.width ?? 0) > 400,
    );
    expect(
        await page.evaluate(() => window.nextGridInteractionFixture.grid.setFocusedHeader('c1')),
    ).toBe(true);
    await expect(page.getByRole('grid')).toHaveAttribute('aria-activedescendant', /header/);
    await page.keyboard.press('Shift+F10');
    await expect(page.getByRole('menu')).toBeVisible();
    await scan(page, info);
});

test('composite root keyboard scrolls both axes and native viewport adds no second Tab stop', async ({
    page,
}, info) => {
    await page.evaluate(() =>
        window.nextGridInteractionFixture.create({ lazy: true, rows: 1000, columns: 1000 }),
    );
    await page.waitForFunction(() => window.nextGridInteractionFixture.stats.frames.length > 1);
    const root = page.getByRole('grid', { name: 'Interaction grid' });
    await root.focus();
    await page.keyboard.press('Control+End');
    await expect(root).toHaveAttribute('aria-activedescendant', /cell-999-/);
    const scroll = await page.evaluate(() => {
        const viewport = document.querySelector<HTMLElement>('#grid .grid-body-viewport')!;
        return {
            x: viewport.scrollLeft,
            y: viewport.scrollTop,
            page: window.scrollY,
            tab: viewport.tabIndex,
        };
    });
    expect(scroll.x).toBeGreaterThan(0);
    expect(scroll.y).toBeGreaterThan(0);
    expect(scroll.page).toBe(0);
    expect(scroll.tab).toBe(-1);
    await scan(page, info);
    await page.keyboard.press('Tab');
    await expect(page.locator('#after')).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(root).toBeFocused();
});
