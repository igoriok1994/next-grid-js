import { expect, test, type Locator } from '@playwright/test';

/**
 * The Vue, Svelte and Angular examples (`examples/`) as browser fixtures, on the sources by default and on
 * the installed archives under `npm run test:package`, which also builds them as an application
 * would.
 */

for (const framework of ['vue', 'svelte', 'angular'] as const) {
    test(`the ${framework} example renders components and follows its state`, async ({ page }) => {
        const errors: string[] = [];
        page.on('pageerror', (error) => errors.push(error.message));
        page.on('console', (message) => {
            if (message.type() === 'error' || message.type() === 'warning')
                errors.push(message.text());
        });
        await page.goto(`/example-${framework}.html`);
        const app = page.locator('#app');
        const header = (name: string): Locator =>
            app.getByRole('columnheader', { name, exact: true });
        await expect(header('Status')).toBeVisible();
        const status = app.locator(
            '.grid-row[data-row-index="0"] [data-column-id="status"] .status',
        );
        await expect(status).toHaveText('Pending');
        await expect(status).toHaveCSS('color', 'rgb(37, 99, 235)');
        // Context changes reach the renderers.
        await app.getByRole('button', { name: 'Change accent' }).click();
        await expect(status).toHaveCSS('color', 'rgb(22, 163, 74)');
        // Removing a column keeps the others.
        await expect(header('Total')).toBeVisible();
        await app.getByRole('button', { name: 'Remove Total column' }).click();
        await expect(header('Total')).toHaveCount(0);
        await expect(header('Customer')).toBeVisible();
        // The API through the component and an event prop.
        await app.getByRole('button', { name: 'Sort by customer' }).click();
        await expect(app.getByRole('list', { name: 'Events' })).toContainText(
            'sortChanged: customer asc',
        );
        // A component editor commits on change.
        await app.locator('.grid-row[data-row-index="0"] [data-column-id="status"]').dblclick();
        const select = app.getByRole('combobox', { name: 'Status' });
        await expect(select).toBeVisible();
        await select.selectOption('Refunded');
        await expect(select).toHaveCount(0);
        await expect(status).toHaveText('Refunded');
        expect(errors).toEqual([]);
    });
}
