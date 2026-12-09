import { expect, test, type Page } from '@playwright/test';

const TRANSPARENT = 'rgba(0, 0, 0, 0)';
const BODY_CELL = '.grid-row[data-row-index="0"] .grid-cell[data-column-id="name"]';
const HEADER_CELL = '.grid-header-cell[data-column-id="name"]';

async function open(page: Page, options = ''): Promise<void> {
    await page.goto('/themes.html');
    await page.evaluate(async (source) => {
        const harness = await import('./themes.ts');
        harness.create(source ? (JSON.parse(source) as object) : {});
    }, options);
    await page.locator(BODY_CELL).waitFor();
}

/** Computed colors of the vertical dividers and of the tokens they default to. */
async function colors(page: Page): Promise<Record<string, string>> {
    return page.evaluate(
        (selectors) => {
            const container = document.querySelector<HTMLElement>('.grid-container')!;
            const probe = (property: string): string => {
                const node = document.createElement('div');
                node.style.borderRightStyle = 'solid';
                node.style.borderRightWidth = '1px';
                node.style.borderRightColor = `var(${property})`;
                container.append(node);
                const color = getComputedStyle(node).borderRightColor;
                node.remove();
                return color;
            };
            const cell = document.querySelector(selectors.cell)!;
            const header = document.querySelector(selectors.header)!;
            return {
                cell: getComputedStyle(cell).borderRightColor,
                header: getComputedStyle(header).borderRightColor,
                cellToken: probe('--next-grid-cell-border-color'),
                headerToken: probe('--next-grid-border-color'),
            };
        },
        { cell: BODY_CELL, header: HEADER_CELL },
    );
}

for (const scheme of ['light', 'dark'] as const) {
    test(`dividers keep today's colors by default in ${scheme}`, async ({ page }) => {
        await open(page);
        await page.evaluate((name) => {
            document.querySelector('.grid-container')!.classList.add(`next-grid-theme-${name}`);
        }, scheme);
        const result = await colors(page);
        expect(result.cell).toBe(result.cellToken);
        expect(result.header).toBe(result.headerToken);
        expect(result.cell).not.toBe(TRANSPARENT);
        expect(result.header).not.toBe(TRANSPARENT);
    });
}

test('transparent dividers remove vertical lines', async ({ page }) => {
    await open(page);
    await page.addStyleTag({
        content: `.grid-container {
            --next-grid-column-divider-color: transparent;
            --next-grid-header-column-divider-color: transparent;
        }`,
    });
    const result = await colors(page);
    expect(result.cell).toBe(TRANSPARENT);
    expect(result.header).toBe(TRANSPARENT);
});

test('pinned edge stays visible without column dividers', async ({ page }) => {
    await open(
        page,
        JSON.stringify({
            columnDefs: [
                { key: 'id', width: 80, pinned: 'start' },
                { key: 'name', width: 140 },
                { key: 'value', width: 140 },
            ],
        }),
    );
    await page.addStyleTag({
        content: `.grid-container {
            --next-grid-column-divider-color: transparent;
            --next-grid-header-column-divider-color: transparent;
        }`,
    });
    const edges = await page.evaluate(() =>
        ['.grid-header-pinned-left', '.grid-body-pinned-left'].map((selector) => {
            const edge = getComputedStyle(document.querySelector(selector)!, '::after');
            return { color: edge.backgroundColor, width: edge.width };
        }),
    );
    for (const edge of edges) {
        expect(edge.color).not.toBe(TRANSPARENT);
        expect(edge.width).toBe('1px');
    }
});
