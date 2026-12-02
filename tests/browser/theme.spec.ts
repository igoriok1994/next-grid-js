import { expect, test, type Page } from '@playwright/test';

/**
 * Themes, density and forced colors (Phase 9 WP5), on the public package entries: `src` by
 * default, the installed archive under `npm run test:package`.
 */

test.beforeEach(async ({ page }) => {
    await page.goto('/package-entries.html');
    await page.waitForFunction(() => Boolean(window.nextGridPackage));
});

/** A grid whose `broken` column throws for row 1, or an infinite source that always fails. */
async function mountErrors(page: Page, kind: 'value' | 'data'): Promise<void> {
    await page.evaluate((kind) => {
        const { Grid } = window.nextGridPackage;
        const container = document.querySelector<HTMLElement>('#grid')!;
        type Row = { id: string; name: string };
        const columnDefs = [
            { colId: 'name', key: 'name' as const, name: 'Name' },
            {
                colId: 'broken',
                name: 'Broken',
                valueGetter: ({ data }: { data: Row }): string => {
                    if (data.id === 'r1') throw new Error('Broken value');
                    return data.name;
                },
            },
        ];
        (window as unknown as { themeGrid: unknown }).themeGrid =
            kind === 'value'
                ? new Grid<Row>({
                      container,
                      columnDefs,
                      getRowId: (row: Row): string => row.id,
                      rowData: [0, 1, 2].map((index) => ({ id: `r${index}`, name: `N${index}` })),
                  })
                : new Grid<Row>({
                      container,
                      columnDefs: columnDefs.slice(0, 1),
                      rowModelType: 'infinite',
                      remoteOptions: {
                          initialRowCount: { kind: 'known', count: 3 },
                          blockSize: 3,
                          prefetchBlocks: 0,
                      },
                      datasource: {
                          getRows: (): Promise<never> => Promise.reject(new Error('Offline')),
                      },
                  } as never);
    }, kind);
}

const outline = (page: Page, selector: string): Promise<string> =>
    page
        .locator(selector)
        .first()
        .evaluate((element) => {
            const style = getComputedStyle(element);
            return `${style.outlineStyle} ${style.outlineWidth} ${style.outlineColor}`;
        });

test('forced colors keep error cells marked with a Mark outline', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'Forced colors emulation is Chromium-only');
    await page.emulateMedia({ forcedColors: 'active' });
    // The system Mark color as this browser resolves it.
    const mark = await page.evaluate(() => {
        const probe = document.createElement('span');
        probe.style.color = 'Mark';
        document.body.append(probe);
        const color = getComputedStyle(probe).color;
        probe.remove();
        return color;
    });
    await mountErrors(page, 'value');
    await expect(page.locator('#grid .grid-cell-error')).toHaveCount(1);
    expect(await outline(page, '#grid .grid-cell-error')).toBe(`solid 2px ${mark}`);
    await mountErrors(page, 'data');
    await expect(page.locator('#grid .grid-cell-data-error').first()).toBeVisible();
    expect(await outline(page, '#grid .grid-cell-data-error')).toBe(`solid 2px ${mark}`);
});

type GridHandle = {
    destroy(): void;
    setTheme(theme: string): void;
    getTheme(): string;
};

async function mountGrid(page: Page, options: Record<string, unknown>): Promise<void> {
    await page.evaluate((options) => {
        const { Grid } = window.nextGridPackage;
        const state = window as unknown as { themeGrid?: GridHandle };
        state.themeGrid?.destroy();
        const rows = Array.from({ length: 300 }, (_, index) => ({ id: `r${index}`, n: index }));
        state.themeGrid = new Grid<(typeof rows)[number]>({
            container: document.querySelector<HTMLElement>('#grid')!,
            rowData: rows,
            getRowId: (row: { id: string }): string => row.id,
            columnDefs: [{ colId: 'n', key: 'n', name: 'N' }],
            initialState: { version: 1, pagination: { enabled: true, page: 0, pageSize: 100 } },
            ...options,
        } as never) as unknown as GridHandle;
    }, options);
}

/** Row, header and footer control heights, and the offset between rows 0 and 5. */
const sizes = (page: Page): Promise<Record<string, number>> =>
    page.evaluate(() => {
        const box = (selector: string): DOMRect =>
            document.querySelector(`#grid ${selector}`)!.getBoundingClientRect();
        return {
            row: box('.grid-row[data-row-index="0"]').height,
            rowOffset:
                box('.grid-row[data-row-index="5"]').top - box('.grid-row[data-row-index="0"]').top,
            header: box('.grid-header').height,
            control: box('.grid-pagination-button').height,
        };
    });

const background = (page: Page): Promise<string> =>
    page
        .locator('#grid .grid-container')
        .evaluate((element) => getComputedStyle(element).backgroundColor);

test('the theme option sets the theme, and setTheme switches it without remounting', async ({
    page,
}) => {
    await mountGrid(page, { theme: 'dark' });
    const container = page.locator('#grid .grid-container');
    await expect(container).toHaveClass(/next-grid-theme-dark/);
    expect(await background(page)).toBe('rgb(32, 32, 32)');
    await page.evaluate(() => {
        document.querySelector('#grid .grid-body-viewport')!.scrollTop = 400;
    });
    await page.waitForTimeout(50);
    const scrollTop = await page.evaluate(() => {
        // Mark the container to tell a theme switch from a remount.
        document.querySelector<HTMLElement>('#grid .grid-container')!.dataset.mark = 'kept';
        return document.querySelector('#grid .grid-body-viewport')!.scrollTop;
    });
    await page.evaluate(() =>
        (window as unknown as { themeGrid: GridHandle }).themeGrid.setTheme('light'),
    );
    await expect(container).not.toHaveClass(/next-grid-theme-dark/);
    await expect(container).toHaveClass(/next-grid-theme-light/);
    expect(await background(page)).toBe('rgb(255, 255, 255)');
    const after: { scrollTop: number; mark: string | undefined; theme: string } =
        await page.evaluate(() => ({
            scrollTop: document.querySelector('#grid .grid-body-viewport')!.scrollTop,
            mark: document.querySelector<HTMLElement>('#grid .grid-container')!.dataset.mark,
            theme: (window as unknown as { themeGrid: GridHandle }).themeGrid.getTheme(),
        }));
    expect(after).toEqual({ scrollTop, mark: 'kept', theme: 'light' });
    await page.evaluate(() =>
        (window as unknown as { themeGrid: GridHandle }).themeGrid.setTheme('auto'),
    );
    await expect(container).not.toHaveClass(/next-grid-theme-(light|dark)/);
});

test('invalid themes and densities fail', async ({ page }) => {
    const errors = await page.evaluate(() => {
        const { Grid } = window.nextGridPackage;
        const container = document.createElement('div');
        document.body.append(container);
        const attempt = (run: () => void): string => {
            try {
                run();
                return 'ok';
            } catch (error) {
                return (error as Error).message;
            }
        };
        const base = { container, rowData: [], columnDefs: [] };
        const result = [
            attempt(() => new Grid({ ...base, theme: 'blue' } as never)),
            attempt(() => new Grid({ ...base, density: 'tight' } as never)),
            attempt(() => new Grid({ ...base, headerRowHeight: 0 })),
            attempt(() => new Grid(base).setTheme('blue' as never)),
        ];
        container.remove();
        return result;
    });
    expect(errors).toEqual([
        'Grid theme must be auto, light or dark',
        'Grid density must be default or compact',
        'Grid headerRowHeight must be a positive finite number',
        'Grid theme must be auto, light or dark',
    ]);
});

test('default and compact densities size rows, header and controls, and geometry matches', async ({
    page,
}) => {
    await mountGrid(page, {});
    expect(await sizes(page)).toEqual({ row: 26, rowOffset: 130, header: 30, control: 26 });
    await mountGrid(page, { density: 'compact' });
    expect(await sizes(page)).toEqual({ row: 22, rowOffset: 110, header: 26, control: 22 });
});

test('rowHeight, headerRowHeight and a user token win over the density', async ({ page }) => {
    await mountGrid(page, { density: 'compact', rowHeight: 30, headerRowHeight: 40 });
    expect(await sizes(page)).toMatchObject({ row: 30, rowOffset: 150, header: 40 });
    await page.addStyleTag({ content: '.grid-container { --next-grid-header-row-height: 34px; }' });
    await mountGrid(page, { density: 'compact' });
    expect(await sizes(page)).toMatchObject({ row: 22, header: 34 });
    await mountGrid(page, { density: 'compact', headerRowHeight: 40 });
    expect(await sizes(page)).toMatchObject({ header: 40 });
});
