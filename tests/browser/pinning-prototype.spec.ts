import { expect, test } from '@playwright/test';

interface PrototypeSnapshot {
    rowElementCount: number;
    maxRowElementCount: number;
    centerCellCount: number;
    maxCenterCellCount: number;
    firstVisibleRow: number;
    lastVisibleRow: number;
    firstVisibleCenterColumn: number;
    lastVisibleCenterColumn: number;
    lastRowIndex: number;
    lastCenterColumnIndex: number;
    leftDelta: number;
    rightDelta: number;
    headerLeftDelta: number;
    headerRightDelta: number;
    headerTopDelta: number;
    scrollTop: number;
    scrollLeft: number;
    maxScrollTop: number;
    maxScrollLeft: number;
}

declare global {
    interface Window {
        nextGridPinningPrototype: {
            getSnapshot(): PrototypeSnapshot;
            scrollToEnd(): Promise<PrototypeSnapshot>;
        };
    }
}

test('keeps one-row sticky pinning aligned with bounded center virtualization', async ({ page }) => {
    await page.goto('/pinning-prototype.html');

    await expect(page.locator('[data-testid="prototype-ready"]')).toHaveText('ready');
    const scrollOwners = await page.locator('body *').evaluateAll((elements) =>
        elements
            .filter((element) => {
                const style = getComputedStyle(element);
                return ['auto', 'scroll'].includes(style.overflowX) ||
                    ['auto', 'scroll'].includes(style.overflowY);
            })
            .map((element) => element.className),
    );
    expect(scrollOwners).toEqual(['prototype-viewport']);
    await expect(page.locator('.prototype-header')).toHaveCSS('transform', 'none');

    const initial = await page.evaluate(() => window.nextGridPinningPrototype.getSnapshot());
    expect(initial.rowElementCount).toBeGreaterThan(0);
    expect(initial.rowElementCount).toBeLessThanOrEqual(initial.maxRowElementCount);
    expect(initial.centerCellCount).toBeLessThanOrEqual(initial.maxCenterCellCount);
    expect(Math.abs(initial.leftDelta)).toBeLessThanOrEqual(1);
    expect(Math.abs(initial.rightDelta)).toBeLessThanOrEqual(1);
    expect(Math.abs(initial.headerLeftDelta)).toBeLessThanOrEqual(1);
    expect(Math.abs(initial.headerRightDelta)).toBeLessThanOrEqual(1);
    expect(Math.abs(initial.headerTopDelta)).toBeLessThanOrEqual(1);

    const final = await page.evaluate(() => window.nextGridPinningPrototype.scrollToEnd());
    expect(final.scrollTop).toBeGreaterThanOrEqual(final.maxScrollTop - 1);
    expect(final.scrollLeft).toBeGreaterThanOrEqual(final.maxScrollLeft - 1);
    expect(final.lastVisibleRow).toBe(final.lastRowIndex);
    expect(final.lastVisibleCenterColumn).toBe(final.lastCenterColumnIndex);
    expect(final.rowElementCount).toBeLessThanOrEqual(final.maxRowElementCount);
    expect(final.centerCellCount).toBeLessThanOrEqual(final.maxCenterCellCount);
    expect(Math.abs(final.leftDelta)).toBeLessThanOrEqual(1);
    expect(Math.abs(final.rightDelta)).toBeLessThanOrEqual(1);
    expect(Math.abs(final.headerLeftDelta)).toBeLessThanOrEqual(1);
    expect(Math.abs(final.headerRightDelta)).toBeLessThanOrEqual(1);
    expect(Math.abs(final.headerTopDelta)).toBeLessThanOrEqual(1);

    const rowCount = await page.locator('.prototype-row').count();
    const distinctRowContainers = await page
        .locator('.prototype-row [data-row-index]')
        .evaluateAll((cells) => new Set(cells.map((cell) => cell.parentElement)).size);
    expect(distinctRowContainers).toBe(rowCount);
});

