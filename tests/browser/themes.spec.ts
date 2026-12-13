import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

import type { HarnessOptions } from './harness/themes.ts';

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

test('border tokens set below the container still recolor the vertical lines', async ({ page }) => {
    await open(page);
    await page.addStyleTag({
        content: `.grid-cell { --next-grid-cell-border-color: rgb(255, 0, 0); }
        .grid-header-cell { --next-grid-border-color: rgb(255, 0, 0); }`,
    });
    const result = await colors(page);
    expect(result.cell).toBe('rgb(255, 0, 0)');
    expect(result.header).toBe('rgb(255, 0, 0)');
});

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

type Preset = 'slate' | 'jade' | 'fjord';

interface Scenario {
    /** Presets whose CSS is appended after the base stylesheet, in this order. */
    themes?: Preset[];
    options?: HarnessOptions;
    /** Classes of the `#scope` wrapper around the grid host. */
    scope?: string;
    /** Classes of the document element. */
    root?: string;
    /** Application CSS appended after the themes. */
    appCss?: string;
}

/** Loads the page, the themes and the app CSS, then builds the grid (theme CSS goes first). */
async function setup(page: Page, scenario: Scenario = {}): Promise<void> {
    await page.goto('/themes.html');
    await page.evaluate(
        async (input) => {
            const harness = await import('./themes.ts');
            if (input.root) document.documentElement.className = input.root;
            if (input.scope) document.querySelector('#scope')!.className = input.scope;
            for (const name of input.themes) await harness.applyTheme(name);
            if (input.appCss) {
                const style = document.createElement('style');
                style.textContent = input.appCss;
                document.head.append(style);
            }
            harness.create(JSON.parse(input.options) as object);
        },
        {
            themes: scenario.themes ?? [],
            options: JSON.stringify(scenario.options ?? {}),
            scope: scenario.scope ?? '',
            root: scenario.root ?? '',
            appCss: scenario.appCss ?? '',
        },
    );
    await page.locator(BODY_CELL).waitFor();
}

/** What a theme declares for `--next-grid-focus-color` in each scheme. */
async function focusColors(page: Page, name: Preset): Promise<{ light: string; dark: string }> {
    return page.evaluate(async (preset) => {
        const harness = await import('./themes.ts');
        const tokens = await harness.themeTokens(preset);
        return { light: tokens.light['focus-color']!, dark: tokens.dark['focus-color']! };
    }, name);
}

async function token(page: Page, property: string): Promise<string> {
    return page.evaluate(
        (name) =>
            getComputedStyle(document.querySelector('.grid-container')!)
                .getPropertyValue(name)
                .trim()
                .toLowerCase(),
        property,
    );
}

const FOCUS = '--next-grid-focus-color';

test.describe('theme scheme resolution', () => {
    for (const scheme of ['light', 'dark'] as const) {
        test(`page-wide theme follows theme: '${scheme}'`, async ({ page }) => {
            await setup(page, { themes: ['jade'], options: { theme: scheme } });
            const expected = await focusColors(page, 'jade');
            expect(expected.light).not.toBe(expected.dark);
            expect(await token(page, FOCUS)).toBe(expected[scheme]);
        });

        test(`page-wide theme follows the ${scheme} OS preference in auto`, async ({ page }) => {
            await page.emulateMedia({ colorScheme: scheme });
            await setup(page, { themes: ['jade'], options: { theme: 'auto' } });
            const expected = await focusColors(page, 'jade');
            expect(await token(page, FOCUS)).toBe(expected[scheme]);
        });
    }

    test('ancestor scheme class picks the theme palette', async ({ page }) => {
        await page.emulateMedia({ colorScheme: 'light' });
        await setup(page, {
            themes: ['jade'],
            root: 'next-grid-theme-dark',
            options: { theme: 'auto' },
        });
        const expected = await focusColors(page, 'jade');
        expect(await token(page, FOCUS)).toBe(expected.dark);
    });

    test('ancestor light class beats a dark OS preference', async ({ page }) => {
        await page.emulateMedia({ colorScheme: 'dark' });
        await setup(page, {
            themes: ['jade'],
            root: 'next-grid-theme-light',
            options: { theme: 'auto' },
        });
        const expected = await focusColors(page, 'jade');
        expect(await token(page, FOCUS)).toBe(expected.light);
    });
});

test.describe('theme scope', () => {
    test('scoped look wins over a page-wide theme', async ({ page }) => {
        await setup(page, { themes: ['jade', 'fjord'], scope: 'next-grid-look-fjord' });
        const fjord = await focusColors(page, 'fjord');
        const jade = await focusColors(page, 'jade');
        expect(await token(page, FOCUS)).toBe(fjord.light);
        expect(await token(page, FOCUS)).not.toBe(jade.light);
    });

    test('a scoped look applies in its dark scheme', async ({ page }) => {
        await setup(page, {
            themes: ['jade', 'fjord'],
            scope: 'next-grid-look-fjord',
            options: { theme: 'dark' },
        });
        expect(await token(page, FOCUS)).toBe((await focusColors(page, 'fjord')).dark);
    });

    test('look-default shows the base tokens', async ({ page }) => {
        await setup(page, { themes: ['jade'], scope: 'next-grid-look-default' });
        expect(await token(page, FOCUS)).toBe('#1a73e8');
        expect(await token(page, '--next-grid-row-height')).toBe('26px');
    });

    test('a theme is inert for a grid in another look', async ({ page }) => {
        await setup(page, { themes: ['jade'], scope: 'next-grid-look-fjord' });
        const jade = await focusColors(page, 'jade');
        expect(await token(page, FOCUS)).not.toBe(jade.light);
        expect(await token(page, FOCUS)).toBe('#1a73e8');
    });
});

test.describe('application overrides', () => {
    const OVERRIDE = '#123456';

    test('a plain rule loaded after the theme wins', async ({ page }) => {
        await setup(page, {
            themes: ['jade'],
            appCss: `.grid-container { ${FOCUS}: ${OVERRIDE}; }`,
        });
        expect(await token(page, FOCUS)).toBe(OVERRIDE);
    });

    test('a plain rule wins in the OS dark preference', async ({ page }) => {
        await page.emulateMedia({ colorScheme: 'dark' });
        await setup(page, {
            themes: ['jade'],
            appCss: `.grid-container { ${FOCUS}: ${OVERRIDE}; }`,
        });
        expect(await token(page, FOCUS)).toBe(OVERRIDE);
    });

    test('a scheme-scoped rule wins under an ancestor scheme class', async ({ page }) => {
        await setup(page, {
            themes: ['jade'],
            root: 'next-grid-theme-dark',
            appCss: `.next-grid-theme-dark .grid-container { ${FOCUS}: ${OVERRIDE}; }`,
        });
        expect(await token(page, FOCUS)).toBe(OVERRIDE);
    });

    test('a rule on the scheme class of the container wins with the theme option', async ({
        page,
    }) => {
        await setup(page, {
            themes: ['jade'],
            options: { theme: 'dark' },
            appCss: `.grid-container.next-grid-theme-dark { ${FOCUS}: ${OVERRIDE}; }`,
        });
        expect(await token(page, FOCUS)).toBe(OVERRIDE);
    });

    test('a plain rule loses to the scheme class set by the theme option', async ({ page }) => {
        // Documents the contract: the option's class on the container outranks a plain rule,
        // for the base stylesheet and for a theme alike.
        await setup(page, {
            themes: ['jade'],
            options: { theme: 'dark' },
            appCss: `.grid-container { ${FOCUS}: ${OVERRIDE}; }`,
        });
        expect(await token(page, FOCUS)).not.toBe(OVERRIDE);
    });
});

test.describe('font family', () => {
    for (const look of ['default', 'slate'] as const) {
        test(`${look} font stack supports inheritance and explicit overrides`, async ({ page }) => {
            await setup(page, {
                themes: look === 'slate' ? ['slate'] : [],
                appCss: `
                    #grid { font-family: Georgia, serif; }
                    .page-font .grid-container { font-family: inherit; }
                    .custom-font .grid-container {
                        --next-grid-font-family: 'Courier New', monospace;
                    }
                `,
            });

            const host = page.locator('#grid');
            const cell = page.locator(BODY_CELL);
            const family = (): Promise<string> =>
                cell.evaluate((element) =>
                    getComputedStyle(element).fontFamily.replace(/["']/g, ''),
                );
            const systemStack = 'Segoe UI, system-ui, sans-serif';
            expect(await family()).toBe(look === 'slate' ? `Inter, ${systemStack}` : systemStack);

            await host.evaluate((element) => element.classList.add('page-font'));
            await expect(cell).toHaveCSS(
                'font-family',
                await host.evaluate((element) => getComputedStyle(element).fontFamily),
            );

            await host.evaluate((element) => element.classList.replace('page-font', 'custom-font'));
            expect(await family()).toBe('Courier New, monospace');
        });
    }
});

test.describe('theme geometry', () => {
    async function heights(page: Page): Promise<{ row: number; header: number }> {
        return page.evaluate(
            (headerSelector) => ({
                row: document
                    .querySelector<HTMLElement>('.grid-row[data-row-index="0"]')!
                    .getBoundingClientRect().height,
                header: document.querySelector<HTMLElement>(headerSelector)!.getBoundingClientRect()
                    .height,
            }),
            HEADER_CELL,
        );
    }

    test('theme sets geometry', async ({ page }) => {
        await setup(page, { themes: ['slate'] });
        expect(await heights(page)).toEqual({ row: 36, header: 38 });
    });

    test('compact under a theme', async ({ page }) => {
        await setup(page, { themes: ['slate'], options: { density: 'compact' } });
        expect(await heights(page)).toEqual({ row: 30, header: 32 });
    });

    test('explicit rowHeight wins under a theme', async ({ page }) => {
        await setup(page, { themes: ['slate'], options: { rowHeight: 44 } });
        expect((await heights(page)).row).toBe(44);
    });

    test('look-default keeps the base geometry', async ({ page }) => {
        await setup(page, { themes: ['slate'], scope: 'next-grid-look-default' });
        expect(await heights(page)).toEqual({ row: 26, header: 30 });
    });
});

test.describe('no theme, no change', () => {
    const declared = [
        ...new Set(
            readFileSync('src/styles/tokens.scss', 'utf8').match(/--next-grid-[a-z0-9-]+(?=:)/g),
        ),
    ];

    async function snapshot(page: Page): Promise<Record<string, string>> {
        return page.evaluate((names) => {
            const style = getComputedStyle(document.querySelector('.grid-container')!);
            return Object.fromEntries(
                names.map((name) => [name, style.getPropertyValue(name).trim()]),
            );
        }, declared);
    }

    for (const scheme of ['light', 'dark'] as const) {
        test(`a grid in look-default matches a page without themes in ${scheme}`, async ({
            page,
        }) => {
            const options: HarnessOptions = { theme: scheme };
            await setup(page, { options });
            const plain = await snapshot(page);
            expect(Object.keys(plain).length).toBeGreaterThan(60);
            await setup(page, {
                themes: ['slate', 'jade', 'fjord'],
                scope: 'next-grid-look-default',
                options,
            });
            expect(await snapshot(page)).toEqual(plain);
        });
    }

    test('a themed page changes the tokens, so the comparison can fail', async ({ page }) => {
        await setup(page);
        const plain = await snapshot(page);
        await setup(page, { themes: ['jade'] });
        expect(await snapshot(page)).not.toEqual(plain);
    });
});

test('forced colors keep focus and selection', async ({ page }) => {
    await page.emulateMedia({ forcedColors: 'active' });
    await setup(page, {
        themes: ['jade'],
        options: { selectRows: true },
    });
    await page.locator(BODY_CELL).click();
    // Focus and selection classes arrive with the next frame, which a busy runner can delay.
    await expect(page.locator('.grid-cell.grid-focus-active')).toHaveCount(1);
    await expect(page.locator('.grid-row.grid-row-selected .grid-cell').first()).toBeVisible();
    const result = await page.evaluate(() => {
        const focused = document.querySelector('.grid-cell.grid-focus-active')!;
        const selected = document.querySelector('.grid-row.grid-row-selected .grid-cell')!;
        const outline = getComputedStyle(focused);
        return {
            outlineColor: outline.outlineColor,
            outlineStyle: outline.outlineStyle,
            outlineWidth: outline.outlineWidth,
            selectedBackground: getComputedStyle(selected).backgroundColor,
            selectedColor: getComputedStyle(selected).color,
        };
    });
    expect(result.outlineStyle).not.toBe('none');
    expect(result.outlineWidth).not.toBe('0px');
    expect(result.outlineColor).not.toBe(TRANSPARENT);
    expect(result.selectedBackground).not.toBe(TRANSPARENT);
    expect(result.selectedColor).not.toBe(TRANSPARENT);
});
