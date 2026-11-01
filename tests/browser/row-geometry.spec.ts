import { expect, test, type Locator } from '@playwright/test';

test.use({ deviceScaleFactor: 1.25 });

for (const direction of ['ltr', 'rtl'] as const)
    for (const height of [13.5, 26])
        test(`uniform consumers agree at DPR1.25, height${height}, ${direction}`, async ({
            page,
        }) => {
            await page.goto(`/row-geometry.html?height=${height}&direction=${direction}`);
            await expect(
                page.locator('.grid-row[data-row-index="0"] [data-column-id="value"]'),
            ).toBeVisible();
            await page.evaluate(async () => {
                const { grid } = await import('./row-geometry.ts');
                grid.ensureCellVisible({ row: { rowId: '999' }, colId: 'value' }, 'end');
            });
            const cell = (row: number, col: string): Locator =>
                page.locator(`.grid-row[data-row-index="${row}"] [data-column-id="${col}"]`);
            await expect(cell(999, 'value')).toBeVisible();
            await cell(998, 'id').click();
            await page.keyboard.press(direction === 'ltr' ? 'Shift+ArrowRight' : 'Shift+ArrowLeft');
            await page.keyboard.press('Shift+ArrowDown');
            await expect
                .poll(() => page.locator('.grid-cell[aria-selected="true"]').count())
                .toBe(4);
            await expect(cell(999, 'value').locator('.grid-fill-handle')).toBeVisible();
            const geometry = await page.evaluate(() => {
                const row = document
                    .querySelector('.grid-row[data-row-index="999"] [data-column-id="value"]')!
                    .closest('.grid-row')!
                    .getBoundingClientRect();
                const pin = document
                    .querySelector('.grid-row[data-row-index="999"] [data-column-id="id"]')!
                    .closest('.grid-row')!
                    .getBoundingClientRect();
                const viewport = document
                    .querySelector('.grid-body-viewport')!
                    .getBoundingClientRect();
                return {
                    height: row.height,
                    pinHeight: pin.height,
                    topDelta: pin.top - row.top,
                    visible: row.bottom > viewport.top && row.top < viewport.bottom,
                };
            });
            expect(geometry.height).toBeCloseTo(height, 4);
            expect(geometry.pinHeight).toBeCloseTo(height, 4);
            expect(geometry.topDelta).toBeCloseTo(0, 4);
            expect(geometry.visible).toBe(true);
            await page.evaluate(async () => {
                const { grid } = await import('./row-geometry.ts');
                grid.startEditing({ row: { rowId: '999' }, colId: 'value' });
            });
            const editor = cell(999, 'value').locator('.grid-editor');
            await expect(editor.locator('input')).toBeFocused();
            const box = await editor.boundingBox();
            const rowBox = await cell(999, 'value').boundingBox();
            expect(box!.y).toBeGreaterThanOrEqual(rowBox!.y - 0.5);
            expect(box!.y + box!.height).toBeLessThanOrEqual(rowBox!.y + rowBox!.height + 0.5);
            await editor.locator('input').fill('123');
            await page.keyboard.press('Enter');
            await expect(cell(999, 'value')).toHaveText('123');
            const bodyHeight = await page
                .locator('.grid-body-viewport')
                .evaluate((e) => e.clientHeight);
            await page.keyboard.press('PageUp');
            await expect
                .poll(() =>
                    page.evaluate(async () => {
                        const { grid } = await import('./row-geometry.ts');
                        const position = grid.getFocusPosition();
                        return position?.kind === 'cell' ? position.displayIndex : null;
                    }),
                )
                .toBe(999 - Math.max(1, Math.floor(bodyHeight / height) - 1));
            await page.keyboard.press('PageDown');
            await expect
                .poll(() =>
                    page.evaluate(async () => {
                        const { grid } = await import('./row-geometry.ts');
                        const position = grid.getFocusPosition();
                        return position?.kind === 'cell' ? position.displayIndex : null;
                    }),
                )
                .toBe(999);
            await page.locator('#grid').evaluate((e) => (e.style.height = '0px'));
            await expect
                .poll(() =>
                    page.evaluate(async () => {
                        const { frames } = await import('./row-geometry.ts');
                        return frames.at(-1)?.rowRange;
                    }),
                )
                .toEqual({ first: 0, last: -1 });
            await page.locator('#grid').evaluate((e) => (e.style.height = '240px'));
            await expect
                .poll(() => page.locator('.grid-body-viewport').evaluate((e) => e.clientHeight))
                .toBeGreaterThan(0);
            await expect
                .poll(() =>
                    page.evaluate(async () => {
                        const { grid } = await import('./row-geometry.ts');
                        return grid.ensureCellVisible(
                            { row: { rowId: '0' }, colId: 'value' },
                            'start',
                        );
                    }),
                )
                .toBe(true);
            await expect(cell(0, 'value')).toBeVisible();
        });
