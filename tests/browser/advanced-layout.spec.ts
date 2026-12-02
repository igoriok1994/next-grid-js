import { expect, test } from '@playwright/test';

// Uncaught page errors must fail the regression even when its probe result still matches.
const pageErrors: string[] = [];
test.beforeEach(({ page }) => {
    pageErrors.length = 0;
    page.on('pageerror', (error) => pageErrors.push(error.message));
});
test.afterEach(() => {
    expect(pageErrors).toEqual([]);
});

test('future presentation reads live scrollbar style before attaching its probe', async ({
    page,
}) => {
    await page.goto('/advanced-layout.html');
    const result = await page.evaluate(async () => {
        const { verifyPresentationStyleReadOrder } = await import('./advanced-layout.ts');
        return verifyPresentationStyleReadOrder();
    });
    expect(result).toEqual({ readsWithProbe: 0, probes: 1, pageEnabled: true });
});

test('themed flat header keeps prepared geometry reusable across refresh', async ({ page }) => {
    await page.goto('/advanced-layout.html');
    const result = await page.evaluate(async () => {
        const { verifyThemedHeaderReuse } = await import('./advanced-layout.ts');
        return verifyThemedHeaderReuse();
    });
    expect(result).toEqual({ headerHeight: 42, probes: 0 });
});

test(
    'direct binding validates each rank once and never reads an out-of-range row',
    { tag: '@internal' },
    async ({ page }) => {
        await page.goto('/advanced-layout.html');
        const result = await page.evaluate(async () => {
            const { verifyDirectRowBinding } = await import('./advanced-layout.ts');
            return verifyDirectRowBinding();
        });
        expect(result).toEqual({ countReads: 3, rowReads: [0, 1], text: ['first', '', ''] });
    },
);

test(
    'sorted and paginated client rows resolve their source rank once when binding',
    { tag: '@internal' },
    async ({ page }) => {
        await page.goto('/advanced-layout.html');
        const result = await page.evaluate(async () => {
            const { verifyMappedRowBinding } = await import('./advanced-layout.ts');
            return verifyMappedRowBinding();
        });
        expect(result).toEqual({
            lookups: [0, 1],
            bound: [
                ['0', 'a'],
                ['1', 'b'],
            ],
        });
    },
);

test(
    'unchanged row ownership avoids rebuilding ids but still follows reorder and clipping',
    { tag: '@internal' },
    async ({ page }) => {
        await page.goto('/advanced-layout.html');
        const result = await page.evaluate(async () => {
            const { verifyRowOwnershipReuse } = await import('./advanced-layout.ts');
            return verifyRowOwnershipReuse();
        });
        expect(result).toEqual({ joins: 0, reordered: true, clipped: true });
    },
);

test(
    'plain text cells reuse text nodes across refresh, replacement and row recycling',
    { tag: '@internal' },
    async ({ page }) => {
        await page.goto('/advanced-layout.html');
        const result = await page.evaluate(async () => {
            const { verifyPlainTextReuse } = await import('./advanced-layout.ts');
            return verifyPlainTextReuse();
        });
        expect(result).toEqual({
            refreshed: true,
            replaced: true,
            formatted: ['1', '1', '2'],
            hiddenText: '',
            recycled: true,
        });
    },
);

test(
    'shared uniform geometry controls binding without per-row geometry calls',
    { tag: '@internal' },
    async ({ page }) => {
        await page.goto('/advanced-layout.html');
        const result = await page.evaluate(async () => {
            const { verifySharedUniformBinding } = await import('./advanced-layout.ts');
            return verifySharedUniformBinding();
        });
        expect(result).toEqual({
            calls: 0,
            layoutReads: 2,
            columnReads: 0,
            shared: true,
            placements: [
                [0, 13.5],
                [13.5, 13.5],
                [27, 13.5],
            ],
            fallback: [26, 26, 26],
        });
    },
);

test(
    'row height reset accepts fractions and keeps all row fragments aligned',
    { tag: '@internal' },
    async ({ page }) => {
        await page.goto('/advanced-layout.html');
        const result = await page.evaluate(async () => {
            const { verifyFractionalHeightReset } = await import('./advanced-layout.ts');
            return verifyFractionalHeightReset();
        });
        expect(result).toEqual({
            placements: [26, 13.5, 0.5, 26].map((height) => [
                [0, height],
                [height, height],
                [2 * height, height],
            ]),
            invalidRejected: 5,
            fragmentsAgree: true,
        });
    },
);

test(
    'hierarchy anchor capture and restore use committed geometry instead of the default height',
    { tag: '@internal' },
    async ({ page }) => {
        await page.goto('/advanced-layout.html');
        const result = await page.evaluate(async () => {
            const { verifyHierarchyAnchorGeometry } = await import('./advanced-layout.ts');
            return verifyHierarchyAnchorGeometry();
        });
        expect(result).toEqual({ capturedIndex: 1, intraRow: 15, restoredTop: 55 });
    },
);

test(
    'scroll compensation writes only changed row transforms',
    { tag: '@internal' },
    async ({ page }) => {
        await page.goto('/advanced-layout.html');
        const result = await page.evaluate(async () => {
            const { verifyRowLayoutWrites } = await import('./advanced-layout.ts');
            return verifyRowLayoutWrites();
        });
        expect(result).toEqual({
            height: 0,
            display: 0,
            transform: 3,
            positions: [1, 14.5, 28],
            recycledTransforms: [
                'translateY(-1px) translateZ(0px)',
                'translateY(12.5px) translateZ(0px)',
                'translateY(26px) translateZ(0px)',
            ],
        });
    },
);

test('uniform data refresh reuses presentation but host width and height changes remeasure', async ({
    page,
}) => {
    await page.goto('/advanced-layout.html');
    const result = await page.evaluate(async () => {
        const { verifyPresentationReuse } = await import('./advanced-layout.ts');
        return verifyPresentationReuse();
    });
    expect(result.unchanged).toBe(0);
    expect(result.widthChanged).toBeGreaterThan(0);
    expect(result.heightChanged).toBeGreaterThan(0);
});

test(
    'disabled layout avoids indexed row binding and unused detail hooks',
    { tag: '@internal' },
    async ({ page }) => {
        await page.goto('/advanced-layout.html');
        const result = await page.evaluate(async () => {
            const { verifyDisabledLayoutWork } = await import('./advanced-layout.ts');
            return verifyDisabledLayoutWork();
        });
        expect(result.fixedFrames).toBeGreaterThan(0);
        expect(result.fixedGeometryFrames).toBe(result.fixedFrames);
        expect(result.indexedFrames).toBeGreaterThan(0);
        expect(result.indexedGeometryFrames).toBe(result.indexedFrames);
        expect(result.detailCalls).toBe(0);
        expect(result.geometryMismatches).toBe(0);
    },
);

test(
    'row binding resolves geometry once per row and preserves fractional placement',
    { tag: '@internal' },
    async ({ page }) => {
        await page.goto('/advanced-layout.html');
        const result = await page.evaluate(async () => {
            const { verifyRowGeometryBinding } = await import('./advanced-layout.ts');
            return verifyRowGeometryBinding();
        });
        expect(result).toEqual({
            lookups: 3,
            placements: [
                [0, 13.5],
                [13.5, 13.5],
                [27, 13.5],
            ],
            errors: 0,
            detailGeometryChecks: 0,
        });
    },
);

test('WP0 safety rejects oversized construction with cleanup and mixed detail addresses', async ({
    page,
}) => {
    await page.goto('/advanced-layout.html?detail=1');
    await expect(page.locator('.grid-row[data-row-index="0"]').first()).toBeVisible();
    const result = await page.evaluate(async () => {
        const { verifyWp0LayoutSafety } = await import('./advanced-layout.ts');
        return verifyWp0LayoutSafety();
    });
    expect(result).toEqual({ rejected: true, empty: true, unchanged: true });
});

test('detail beside the last page item never increases pagination or semantic row counts', async ({
    page,
}) => {
    await page.goto('/advanced-layout.html?detail=1&paged=1');
    await expect(page.locator('#grid .grid-interaction-root')).toHaveAttribute(
        'aria-rowcount',
        '2',
    );
    await expect(page.locator('.grid-pagination-range')).toHaveText('Rows 1-1 of 1000');
    await page.locator('#expand-detail').click();
    await expect(page.getByRole('region', { name: 'Details for row 1' })).toHaveText(
        'Loaded detail',
    );
    await expect(page.locator('#grid .grid-interaction-root')).toHaveAttribute(
        'aria-rowcount',
        '2',
    );
    await expect(page.locator('.grid-pagination-range')).toHaveText('Rows 1-1 of 1000');
    await page.getByRole('button', { name: 'Next page', exact: true }).click();
    await expect(page.getByRole('region', { name: 'Details for row 1' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Previous page', exact: true }).click();
    await expect(page.getByRole('region', { name: 'Details for row 1' })).toHaveText(
        'Loaded detail',
    );
    await expect(page.locator('#status')).toHaveText('2/1');
});

test('failed detail has a stable error until explicit collapse and expansion', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto('/advanced-layout.html?detail=1&throwDetail=1');
    await page.locator('#expand-detail').click();
    const detail = page.getByRole('region', { name: 'Details for row 1' });
    await expect(detail).toHaveText('Unable to load details');
    await expect(page.locator('#status')).toHaveText('1/0');
    await page.locator('#focus').click();
    await page.keyboard.press('ArrowDown');
    await expect(page.locator('#status')).toHaveText('1/0');
    await page.locator('#collapse-detail').click();
    await page.locator('#expand-detail').click();
    await expect(page.locator('#status')).toHaveText('2/0');
    expect(errors).toEqual([]);
});

test('API collapse reconciles focused child before removing its DOM', async ({ page }) => {
    await page.goto('/advanced-layout.html?detail=1&nestedDetail=1');
    await page.locator('#expand-detail').click();
    const child = page.getByRole('grid', { name: 'Detail items' });
    await child.getByText('Item 1', { exact: true }).click();
    await page
        .locator('#collapse-detail')
        .evaluate((element) => (element as HTMLButtonElement).click());
    await expect(child).toHaveCount(0);
    await expect(page.locator('.grid-detail-toggle[data-row-index="0"]')).toBeFocused();
});

test('master toggle owns its detail region and unhandled Escape returns to it', async ({
    page,
}) => {
    await page.goto('/advanced-layout.html?detail=1&nestedDetail=1');
    const toggle = page.locator('.grid-detail-toggle[data-row-index="0"]');
    await expect(toggle).toHaveAttribute('aria-label', 'Expand details for row 1');
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    const detail = page.getByRole('region', { name: 'Details for row 1' });
    await expect(toggle).toHaveAttribute(
        'aria-controls',
        (await detail.getAttribute('id')) as string,
    );
    const child = page.getByRole('grid', { name: 'Detail items' });
    await child.getByText('Item 1', { exact: true }).click();
    await page.keyboard.press('Escape');
    await expect(toggle).toBeFocused();
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(toggle).not.toHaveAttribute('aria-controls');
    await expect(child).toHaveCount(0);
});

test('focused detail retirement returns to the root without scrolling the master back', async ({
    page,
}) => {
    await page.goto('/advanced-layout.html?detail=1&nestedDetail=1');
    await page.locator('#expand-detail').click();
    const child = page.getByRole('grid', { name: 'Detail items' });
    await child.getByText('Item 1', { exact: true }).click();
    const viewport = page
        .locator('#grid > .grid-container > .grid-interaction-root .grid-body-viewport')
        .first();
    await viewport.evaluate((element) => {
        element.scrollTop = 4000;
    });
    await expect(child).toHaveCount(0);
    const root = page.locator('#grid > .grid-container > .grid-interaction-root');
    await expect(root).toBeFocused();
    await expect(root).not.toHaveAttribute('aria-activedescendant');
    expect(await viewport.evaluate((element) => element.scrollTop)).toBe(4000);
});

test('Escape consumed by a nested control is not handled by the parent', async ({ page }) => {
    await page.goto('/advanced-layout.html?detail=1&nestedDetail=1');
    await page.locator('#expand-detail').click();
    const child = page.getByRole('grid', { name: 'Detail items' });
    await child.getByText('Item 1', { exact: true }).click();
    await child.evaluate((element) => {
        element.addEventListener('keydown', (event) => {
            if ((event as KeyboardEvent).key === 'Escape') event.preventDefault();
        });
    });
    await page.keyboard.press('Escape');
    await expect(child).toBeFocused();
});

test('collapsed detail disposes ignored-abort completion without remounting', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto('/advanced-layout.html?detail=1&gateDetail=1');
    await page.locator('#expand-detail').click();
    await expect(page.locator('#status')).toHaveText('Waiting');
    await page.locator('#collapse-detail').click();
    await expect(page.getByRole('region', { name: 'Details for row 1' })).toHaveCount(0);
    await page.locator('#resolve-detail').click();
    await expect(page.locator('#status')).toHaveText('1/1');
    await expect(page.getByRole('region', { name: 'Details for row 1' })).toHaveCount(0);
    expect(errors).toEqual([]);
});

test('nested Grid retains keyboard ownership and is destroyed with the detail', async ({
    page,
}) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto('/advanced-layout.html?detail=1&nestedDetail=1');
    await page.locator('#expand-detail').click();
    const child = page.getByRole('grid', { name: 'Detail items' });
    await expect(child).toBeVisible();
    await child.getByText('Item 1', { exact: true }).click();
    await expect(child).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect
        .poll(() =>
            child.evaluate((element) => {
                const id = element.getAttribute('aria-activedescendant');
                return id
                    ? document.getElementById(id)?.closest<HTMLElement>('.grid-row')?.dataset
                          .rowIndex
                    : null;
            }),
        )
        .toBe('1');
    await page.locator('#collapse-detail').click();
    await expect(child).toHaveCount(0);
    await page.locator('#check-child').click();
    await expect(page.locator('#child-state')).toHaveText('destroyed');
    expect(errors).toEqual([]);
});

test('async detail expands pixels without changing data row count and disposes on collapse', async ({
    page,
}) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto('/advanced-layout.html?detail=1');
    const root = page.locator('.grid-interaction-root');
    await expect(root).toHaveAttribute('aria-rowcount', '1001');
    await page.locator('#expand-detail').click();
    const detail = page.getByRole('region', { name: 'Details for row 1' });
    await expect(detail).toHaveText('Loaded detail');
    await expect(detail).toHaveCSS('height', '160px');
    await expect(root).toHaveAttribute('aria-rowcount', '1001');
    const second = page.locator('.grid-body-center-content > .grid-row[data-row-index="1"]');
    await expect
        .poll(() =>
            second.evaluate((element) => new DOMMatrix(getComputedStyle(element).transform).m42),
        )
        .toBe(186);
    await page.locator('#collapse-detail').click();
    await expect(detail).toHaveCount(0);
    await expect(page.locator('#status')).toHaveText('1/1');
    await expect
        .poll(() =>
            second.evaluate((element) => new DOMMatrix(getComputedStyle(element).transform).m42),
        )
        .toBe(26);
    expect(errors).toEqual([]);
});

test('full-width factory error stays isolated and is not retried on horizontal scroll', async ({
    page,
}) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto('/advanced-layout.html?fullWidth=1&throwFullWidth=1');
    const failure = page
        .locator('.grid-row-content-shell')
        .filter({ hasText: 'Unable to display row' });
    await expect(failure).toHaveCount(1);
    const before = await page.locator('#lifecycle').textContent();
    await page.locator('.grid-body-viewport').evaluate((element) => {
        element.scrollLeft = 300;
    });
    await expect
        .poll(() => page.locator('.grid-body-viewport').evaluate((element) => element.scrollLeft))
        .toBe(300);
    expect(await page.locator('#lifecycle').textContent()).toBe(before);
    expect(errors).toEqual([]);
});

test('full-width shell spans pins once, stays horizontally fixed and disposes offscreen content', async ({
    page,
}) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto('/advanced-layout.html?fullWidth=1');
    const content = page.locator('.grid-row-content-shell').filter({ hasText: 'Order review #7' });
    await expect(content).toBeVisible();
    await expect(page.getByRole('button', { name: 'Inspect 7', exact: true })).toHaveCount(1);
    await expect(content).toHaveCSS('height', '120px');
    await expect(content).toHaveAttribute('aria-colspan', '3');
    const contentId = await content.getAttribute('id');
    const owner = page.locator('.grid-body-center-content > .grid-row[data-row-index="6"]');
    await expect(owner).toHaveAttribute('aria-owns', contentId!);
    await expect(page.locator('.grid-interaction-root')).toHaveAttribute('aria-rowcount', '1001');
    const shells = await page.locator('.grid-row-content-shell').count();
    expect(
        await content.evaluate((element) => {
            const rect = element.getBoundingClientRect();
            return [rect.left + 5, rect.right - 5].every(
                (x) =>
                    document
                        .elementFromPoint(x, rect.top + 5)
                        ?.closest('.grid-row-content-shell') === element,
            );
        }),
    ).toBe(true);
    const before = await content.boundingBox();
    expect(before!.width).toBeGreaterThan(850);
    const viewport = page.locator('.grid-body-viewport');
    const counts = await page.locator('#lifecycle').textContent();
    await viewport.evaluate((element) => {
        element.scrollLeft = 400;
    });
    await expect
        .poll(async () => Math.abs((await content.boundingBox())!.x - before!.x))
        .toBeLessThan(1);
    expect(await page.locator('#lifecycle').textContent()).toBe(counts);
    await viewport.evaluate((element) => {
        element.scrollTop = 4000;
    });
    await expect(page.getByRole('button', { name: 'Inspect 7', exact: true })).toHaveCount(0);
    await expect(page.locator('.grid-row-content-shell')).toHaveCount(shells);
    await expect
        .poll(async () => Number((await page.locator('#lifecycle').textContent())!.split('/')[1]))
        .toBeGreaterThan(0);
    expect(errors).toEqual([]);
});

test('removing the top logical row anchors to the surviving successor', async ({ page }) => {
    await page.goto('/advanced-layout.html');
    await page.locator('.grid-row[data-row-index="0"]').first().waitFor();
    const viewport = page.locator('.grid-body-viewport');
    await viewport.evaluate((element) => {
        element.scrollTop = 2000;
    });
    await expect(
        page.locator('.grid-body-center-content > .grid-row[data-row-index="31"]'),
    ).toBeVisible();
    await page.locator('#remove-anchor').click();
    await expect.poll(() => viewport.evaluate((element) => element.scrollTop)).toBe(1976);
    await expect(
        page.locator('.grid-body-center-content > .grid-row[data-row-index="31"]'),
    ).toContainText('row 33');
});

test('pointer focus resolves the visible variable row after deep scrolling', async ({ page }) => {
    await page.goto('/advanced-layout.html');
    await page.locator('.grid-row[data-row-index="0"]').first().waitFor();
    await page.locator('.grid-body-viewport').evaluate((element) => {
        element.scrollTop = 700;
    });
    await page.getByText('Even row 13', { exact: true }).click();
    const root = page.locator('.grid-interaction-root');
    await expect(root).toBeFocused();
    await expect
        .poll(() =>
            root.evaluate((element) => {
                const id = element.getAttribute('aria-activedescendant');
                return id
                    ? document.getElementById(id)?.closest<HTMLElement>('.grid-row')?.dataset
                          .rowIndex
                    : null;
            }),
        )
        .toBe('12');
});

test('height changes above the viewport preserve native scroll anchor', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto('/advanced-layout.html');
    const viewport = page.locator('.grid-body-viewport');
    await page.locator('.grid-row[data-row-index="0"]').first().waitFor();
    await viewport.evaluate((element) => {
        element.scrollTop = 2000;
    });
    await expect(
        page.locator('.grid-body-center-content > .grid-row[data-row-index="30"]'),
    ).toBeVisible();
    const before = await viewport.evaluate((element) => element.scrollTop);
    await page.locator('#grow').click();
    await expect.poll(() => viewport.evaluate((element) => element.scrollTop)).toBe(before + 78);
    expect(errors).toEqual([]);
});

test('PageDown targets a pixel page and retains a visible bound focus cell', async ({ page }) => {
    await page.goto('/advanced-layout.html');
    await page.locator('#focus').click();
    const root = page.locator('.grid-interaction-root');
    await expect(root).toBeFocused();
    const height = await page
        .locator('.grid-body-viewport')
        .evaluate((element) => element.clientHeight);
    let remaining = Math.max(26, height - 26);
    let expected = 0;
    while (remaining >= 26 + (expected % 4) * 26) {
        remaining -= 26 + (expected % 4) * 26;
        expected++;
    }
    await page.keyboard.press('PageDown');
    await expect
        .poll(async () =>
            root.evaluate((element) => {
                const id = element.getAttribute('aria-activedescendant');
                return id
                    ? document.getElementById(id)?.closest<HTMLElement>('.grid-row')?.dataset
                          .rowIndex
                    : null;
            }),
        )
        .toBe(String(expected));
});

test('client variable heights follow prepared sort/filter and rejected source candidates', async ({
    page,
}) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto('/advanced-layout.html');
    const first = page.locator('.grid-body-center-content > .grid-row[data-row-index="0"]');
    await expect(first).toHaveCSS('height', '26px');
    await page.locator('#reverse').click();
    await expect(first).toHaveCSS('height', '104px');
    await expect(first).toContainText('row 1000');
    await page.locator('#filter').click();
    await expect(first).toContainText('row 1000');
    await page.locator('#invalid').click();
    await expect(page.locator('#status')).toHaveText('Rejected');
    await expect(first).toContainText('row 1000');
    await expect(first).toHaveCSS('height', '104px');
    expect(errors).toEqual([]);
});
