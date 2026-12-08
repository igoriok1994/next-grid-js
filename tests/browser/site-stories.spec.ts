import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

// Smoke test of the site Storybook's production build (`npm run build-storybook:site`). The
// production build can break where the development server does not, so every entry of the
// built index is opened here.

interface IndexEntry {
    readonly id: string;
    readonly type: 'story' | 'docs';
    readonly title: string;
    readonly name: string;
}

async function builtEntries(page: Page): Promise<IndexEntry[]> {
    const response = await page.request.get('/index.json');
    expect(response.ok()).toBe(true);
    const index = (await response.json()) as { entries: Record<string, IndexEntry> };
    return Object.values(index.entries);
}

function collectErrors(page: Page): string[] {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => {
        if (message.type() === 'error') errors.push(message.text());
    });
    return errors;
}

test('every site story renders a styled grid without errors', async ({ page }) => {
    test.setTimeout(600_000);
    const entries = (await builtEntries(page)).filter((entry) => entry.type === 'story');
    expect(entries.length).toBeGreaterThan(0);
    for (const entry of entries) {
        await test.step(`${entry.title} / ${entry.name}`, async () => {
            const errors = collectErrors(page);
            await page.goto(`/iframe.html?id=${entry.id}&viewMode=story`);
            const grid = page.locator('#storybook-root .grid-container').first();
            await expect(grid).toBeVisible();
            // Without the stylesheet the container keeps its default block layout.
            await expect(grid).toHaveCSS('display', 'flex');
            await expect(page.locator('#storybook-root [role="row"]').first()).toBeVisible();
            await expect(page.locator('body')).not.toHaveClass(/sb-show-errordisplay/);
            expect(errors, entry.id).toEqual([]);
            page.removeAllListeners('pageerror');
            page.removeAllListeners('console');
        });
    }
});

test('docs pages render', async ({ page }) => {
    const entries = (await builtEntries(page)).filter((entry) => entry.type === 'docs');
    expect(entries.map((entry) => entry.id)).toContain('introduction--docs');
    for (const entry of entries) {
        const errors = collectErrors(page);
        await page.goto(`/iframe.html?id=${entry.id}&viewMode=docs`);
        await expect(page.locator('#storybook-docs h1').first()).toBeVisible();
        expect(errors, entry.id).toEqual([]);
        page.removeAllListeners('pageerror');
        page.removeAllListeners('console');
    }
});

for (const theme of ['light', 'dark'] as const)
    test(`the theme toolbar switches the grid (${theme})`, async ({ page }) => {
        await page.goto(
            `/iframe.html?id=getting-started--basic-grid&viewMode=story&globals=theme:${theme}`,
        );
        await expect(page.locator('html')).toHaveAttribute('data-next-grid-theme', theme);
        await expect(page.locator('#storybook-root .grid-container')).toBeVisible();
    });

test('the Code panel shows the example source', async ({ page }) => {
    await page.goto('/?path=/story/getting-started--basic-grid');
    await page.getByRole('tab', { name: 'Code' }).click();
    await expect(page.getByText("from 'next-grid-js'").first()).toBeVisible();
});
