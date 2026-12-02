import { expect, test, type Page } from '@playwright/test';

/**
 * Localized UI, ARIA and value texts through `localeText` (Phase 9 WP4), on the public package
 * entries: `src` by default, the installed archive under `npm run test:package`.
 */

type Locale = 'en' | 'ru' | 'resolver' | 'long';

async function mount(
    page: Page,
    locale: Locale,
    extra: { rows?: number; grouped?: boolean; rtl?: boolean; editable?: boolean } = {},
): Promise<void> {
    await page.evaluate(
        ({ locale, extra }) => {
            const { Grid, ru } = window.nextGridPackage;
            const state = window as unknown as { localeGrid?: { destroy(): void } };
            state.localeGrid?.destroy();
            const rows = Array.from({ length: extra.rows ?? 120 }, (_, index) => ({
                id: `r${index}`,
                team: index % 2 ? 'North' : 'South',
                name: `Name ${index}`,
                amount: index,
            }));
            type Row = (typeof rows)[number];
            const long = 'Очень длинный переведённый текст, который не помещается в одну строку';
            const localeText =
                locale === 'ru'
                    ? ru
                    : locale === 'resolver'
                      ? (key: string): string | undefined =>
                            key === 'overlayEmpty' ? 'Keine Zeilen' : undefined
                      : locale === 'long'
                        ? {
                              ...ru,
                              footerRowRange: `${long} {first}–{last} / {total}`,
                              footerPageOf: `${long} {page} / {pageCount}`,
                              footerRowsPerPage: long,
                              ariaColumnMenu: `${long} {column}`,
                          }
                        : undefined;
            state.localeGrid = new Grid<Row>({
                container: document.querySelector<HTMLElement>('#grid')!,
                rowData: rows,
                getRowId: (row: Row): string => row.id,
                columnDefs: [
                    { colId: 'team', key: 'team', name: 'Team' },
                    { colId: 'name', key: 'name', name: 'Name', isSortable: true },
                    {
                        colId: 'amount',
                        key: 'amount',
                        name: 'Amount',
                        cellDataType: 'number',
                        isEditable: extra.editable ?? false,
                    },
                ],
                clipboard: {},
                ...(extra.grouped
                    ? {
                          rowGrouping: { columns: ['team'] },
                          valueColumns: [{ colId: 'amount', aggFunc: 'sum' }],
                          defaultExpandedDepth: 'all' as const,
                          groupTotals: true,
                          grandTotal: true,
                      }
                    : {
                          initialState: {
                              version: 1,
                              pagination: { enabled: true, page: 0, pageSize: 25 },
                          },
                      }),
                ...(extra.rtl ? { direction: 'rtl' as const } : {}),
                ...(extra.editable ? { cellSelection: { mode: 'range' as const } } : {}),
                ...(localeText ? { localeText } : {}),
            } as never);
        },
        { locale, extra },
    );
}

/** Header height, and whether the body ends where the footer starts, inside the grid. */
const layout = (page: Page): Promise<{ header: number; bodyMeetsFooter: boolean }> =>
    page.evaluate(() => {
        const box = (selector: string): DOMRect =>
            document.querySelector(`#grid ${selector}`)!.getBoundingClientRect();
        const body = box('.grid-body-viewport');
        const footer = box('.grid-footer-wrapper');
        const grid = box('.grid-container');
        return {
            header: box('.grid-header').height,
            bodyMeetsFooter:
                Math.abs(body.bottom - footer.top) <= 1 && footer.bottom <= grid.bottom + 1,
        };
    });

test.beforeEach(async ({ page }) => {
    await page.goto('/package-entries.html');
    await page.waitForFunction(() => Boolean(window.nextGridPackage));
});

test('a Russian grid shows Russian footer, menus and accessible names', async ({ page }) => {
    await mount(page, 'ru');
    await expect(page.getByRole('grid', { name: 'Таблица данных' })).toBeVisible();
    await expect(page.locator('#grid .grid-pagination-range')).toHaveText('Строки 1–25 из 120');
    await expect(page.locator('#grid .grid-pagination-page')).toHaveText('Страница 1 из 5');
    await expect(page.getByRole('button', { name: 'Следующая страница' })).toBeVisible();
    await expect(page.getByRole('combobox', { name: 'Строк на странице' })).toBeVisible();
    await page.getByRole('button', { name: 'Меню столбца Name' }).click();
    await expect(page.getByRole('menuitem')).toContainText([
        'Сортировать по возрастанию',
        'Сортировать по убыванию',
    ]);
    await page.keyboard.press('Escape');
    await page
        .locator('#grid .grid-row[data-row-index="1"] .grid-cell[data-column-id="name"]')
        .click({ button: 'right' });
    await expect(page.getByRole('menu', { name: 'Действия с ячейкой' })).toBeVisible();
    await expect(page.getByRole('menuitem')).toHaveText([
        'Копировать ячейку',
        'Копировать строку',
        'Вставить',
    ]);
});

test('Russian labels reach total rows and the group column', async ({ page }) => {
    await mount(page, 'ru', { grouped: true, rows: 6 });
    await expect(page.getByRole('columnheader', { name: 'Группа' })).toBeVisible();
    await expect(page.locator('#grid')).toContainText('Общий итог');
    await expect(page.locator('#grid')).toContainText('Итого: North');
    await expect(page.getByRole('button', { name: 'Свернуть North' })).toBeVisible();
});

test('a resolver answers keys and English fills the rest', async ({ page }) => {
    await mount(page, 'resolver', { rows: 0 });
    await expect(page.locator('#grid')).toContainText('Keine Zeilen');
    await expect(page.getByRole('grid', { name: 'Data grid' })).toBeVisible();
});

test('long translations wrap the footer and the body makes room for it', async ({ page }) => {
    await mount(page, 'en');
    const english = await layout(page);
    expect(english.bodyMeetsFooter).toBe(true);
    await mount(page, 'long');
    await expect(page.locator('#grid .grid-pagination-range')).toContainText('Очень длинный');
    // The footer wraps (flex-wrap), the measured layout gives it the room: no overlap, and the
    // header keeps its height.
    await expect
        .poll(() => layout(page))
        .toEqual({ header: english.header, bodyMeetsFooter: true });
});

test('a right-to-left Russian grid keeps its footer and menus inside the grid', async ({
    page,
}) => {
    await mount(page, 'ru', { rtl: true });
    await expect(page.locator('#grid .grid-pagination-range')).toHaveText('Строки 1–25 из 120');
    await page.getByRole('button', { name: 'Меню столбца Name' }).click();
    await expect(page.getByRole('menu')).toBeVisible();
    const inside = await page.evaluate(() => {
        const grid = document.querySelector('#grid')!.getBoundingClientRect();
        const menu = document.querySelector('[role="menu"]')!.getBoundingClientRect();
        const footer = document.querySelector('#grid .grid-footer')!;
        const box = footer.getBoundingClientRect();
        return {
            menu: menu.left >= grid.left - 1 && menu.right <= grid.right + 1,
            footer: box.left >= grid.left - 1 && box.right <= grid.right + 1,
            direction: getComputedStyle(footer).direction,
            // The first-page glyph |< is mirrored, so it points toward the first page.
            arrows: getComputedStyle(footer.querySelector('.grid-pagination-button')!).transform,
        };
    });
    expect(inside).toEqual({
        menu: true,
        footer: true,
        direction: 'rtl',
        arrows: 'matrix(-1, 0, 0, 1, 0, 0)',
    });
});

test('Russian live regions and descriptions: overlay, clipboard and editor errors', async ({
    page,
}) => {
    await mount(page, 'ru', { rows: 0 });
    const overlay = page
        .locator('#grid [aria-live]')
        .filter({ hasText: 'Нет строк для отображения' });
    await expect(overlay).toHaveAttribute('role', 'status');
    await mount(page, 'ru', { rows: 5, editable: true });
    // The headless browsers deny clipboard writes; the announcement is what is checked.
    await page.evaluate(() =>
        Object.defineProperty(navigator, 'clipboard', {
            configurable: true,
            value: { writeText: () => Promise.resolve(), readText: () => Promise.resolve('X') },
        }),
    );
    const status = page.locator('#grid .grid-clipboard-status');
    const native = (type: 'copy' | 'paste', text = ''): Promise<void> =>
        page.evaluate(
            ({ type, text }) => {
                const event = new ClipboardEvent(type, {
                    bubbles: true,
                    cancelable: true,
                    clipboardData: new DataTransfer(),
                });
                event.clipboardData!.setData('text/plain', text);
                const root = document.querySelector<HTMLElement>('#grid .grid-interaction-root')!;
                // The grid handles clipboard events while it has focus.
                root.focus();
                root.dispatchEvent(event);
            },
            { type, text },
        );
    const grid = (): Promise<void> =>
        page.evaluate(() => {
            const state = window as unknown as {
                localeGrid: { setCellRange(a: unknown, b: unknown): void };
            };
            state.localeGrid.setCellRange(
                { row: { displayIndex: 0 }, colId: 'team' },
                { row: { displayIndex: 1 }, colId: 'name' },
            );
        });
    await grid();
    await native('copy');
    await expect(status).toHaveText(/^Скопировано 4 ячейки/);
    await expect(status).toHaveAttribute('aria-live', 'polite');
    await page.evaluate(() => {
        const state = window as unknown as { localeGrid: { setFocusedCell(cell: unknown): void } };
        state.localeGrid.setFocusedCell({ row: { displayIndex: 0 }, colId: 'team' });
    });
    await native('paste', 'X');
    await expect(status).toHaveText('Ничего не вставлено: Ячейка доступна только для чтения');
    // An invalid edit describes its error in Russian.
    await page.evaluate(() => {
        const state = window as unknown as { localeGrid: { startEditing(cell: unknown): void } };
        state.localeGrid.startEditing({ row: { displayIndex: 0 }, colId: 'amount' });
    });
    const input = page.locator('#grid .grid-editor input');
    await expect(input).toBeFocused();
    await input.fill('abc');
    await input.press('Enter');
    await expect(input).toHaveAttribute('aria-invalid', 'true');
    const description = await input.evaluate((node) =>
        node
            .getAttribute('aria-describedby')!
            .split(' ')
            .map((id) => document.getElementById(id)?.textContent)
            .join(' '),
    );
    expect(description).toMatch(/Ожидается значение типа/);
});
