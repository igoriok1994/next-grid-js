import { expect, test } from '@playwright/test';

test.beforeEach(async ({ page }) => {
    await page.goto('/surface-rows.html');
    await expect(page.locator('.grid-cell[data-column-id]').first()).toHaveText(/\d+:c\d+/);
});

test('one logical pool binds three row fragments with unique cells and one ARIA owner', async ({
    page,
}) => {
    const result = await page.evaluate(() => {
        const f = window.nextGridSurfaceRows;
        f.clear();
        const stats = f.render();
        const rows = [
            ...document.querySelectorAll<HTMLElement>('.grid-body-center-content .grid-row'),
        ];
        return {
            pinned: document.querySelectorAll(
                '.grid-body-pinned-content .grid-cell[data-column-id]',
            ).length,
            logicalRows: f.pool.getActiveRowCount(),
            allocated: f.pool.getAllocatedCellCount(),
            fragments: document.querySelectorAll('.grid-row').length,
            reads: f.rowReads,
            calls: f.calls,
            owners: rows.every(
                (row) =>
                    row.getAttribute('role') === 'row' &&
                    row.getAttribute('aria-owns')?.split(' ').length === 4,
            ),
            unique:
                new Set([...document.querySelectorAll('[id]')].map((node) => node.id)).size ===
                document.querySelectorAll('[id]').length,
            owned: rows.every((row) =>
                row
                    .getAttribute('aria-owns')
                    ?.split(' ')
                    .every(
                        (id) => document.getElementById(id)?.getAttribute('role') === 'gridcell',
                    ),
            ),
            stats,
        };
    });
    expect(result.pinned).toBe(6);
    expect(result.fragments).toBe(9);
    expect(result.logicalRows).toBe(3);
    expect(result.allocated).toBe(12);
    expect(result.reads).toBe(3);
    expect(result.calls).toBe(0);
    expect(result.owners).toBe(true);
    expect(result.unique).toBe(true);
    expect(result.owned).toBe(true);
    expect(result.stats.cellContentWrites).toBe(0);
});

test('retained cells cross surfaces without reformatting and steady range changes allocate no DOM', async ({
    page,
}) => {
    const result = await page.evaluate(() => {
        const f = window.nextGridSurfaceRows;
        const retained = document.querySelector<HTMLElement>(
            '.grid-body-center-content [data-column-id="c1"]',
        )!;
        f.clear();
        f.apply({ version: 1, columns: [{ colId: 'c1', pinned: 'start' }] });
        f.render({ first: 0, last: 2 }, { first: 0, last: 0 });
        const moved = retained.closest('.grid-body-pinned-left') !== null;
        const calls = f.calls;
        const create = document.createElement;
        let allocations = 0;
        document.createElement = function <K extends keyof HTMLElementTagNameMap>(
            tag: K,
            options?: ElementCreationOptions,
        ): HTMLElementTagNameMap[K] {
            allocations++;
            return create.call(this, tag, options) as HTMLElementTagNameMap[K];
        };
        try {
            for (const first of [20, 200, 997, 0])
                f.render({ first, last: first + 2 }, { first: 3, last: 3 });
        } finally {
            document.createElement = create;
        }
        return {
            moved,
            calls,
            allocations,
            allocated: f.pool.getAllocatedCellCount(),
            rows: f.pool.getActiveRowCount(),
        };
    });
    expect(result.moved).toBe(true);
    expect(result.calls).toBe(0);
    expect(result.allocations).toBe(0);
    expect(result.allocated).toBe(12);
    expect(result.rows).toBe(3);
});

test('pinned errors deduplicate, pooled release resets every fragment, and destroy clears retained nodes', async ({
    page,
}) => {
    const result = await page.evaluate(() => {
        const f = window.nextGridSurfaceRows;
        f.fail(true);
        f.invalidate();
        const errors = f.render().errors.length;
        const repeated = f.render().errors.length;
        const retained = document.querySelector<HTMLElement>(
            '.grid-body-pinned-left [data-column-id="c0"]',
        )!;
        f.fail(false);
        f.render({ first: 30, last: 32 });
        const reset =
            !retained.hasAttribute('aria-invalid') &&
            !retained.classList.contains('grid-cell-error');
        const fragments = [...document.querySelectorAll<HTMLElement>('.grid-row')];
        f.destroy();
        f.destroy();
        return {
            errors,
            repeated,
            reset,
            nodes: document.querySelectorAll('.grid-row,.grid-cell').length,
            released: fragments.every(
                (node) => !node.hasAttribute('aria-owns') && !node.hasAttribute('data-row-index'),
            ),
            cells: f.pool.getAllocatedCellCount(),
        };
    });
    expect(result.errors).toBe(3);
    expect(result.repeated).toBe(0);
    expect(result.reset).toBe(true);
    expect(result.nodes).toBe(0);
    expect(result.released).toBe(true);
    expect(result.cells).toBe(0);
});

test('shared fragments use scaled row coordinates and RTL short-center alignment', async ({
    page,
}) => {
    const result = await page.evaluate(() => {
        const f = window.nextGridSurfaceRows;
        f.apply({
            version: 1,
            columns: Array.from({ length: 7 }, (_, i) => ({
                colId: `c${i + 2}`,
                isVisible: false,
            })),
        });
        const candidate = f.columns.prepareReflow({
            availableWidth: 580,
            minCenterWidth: 80,
            isMeasurable: true,
            direction: 'rtl',
        });
        if (candidate) f.columns.commitPrepared(candidate);
        f.render(
            { first: 997, last: 999 },
            { first: 0, last: 0 },
            { logicalScrollTop: 31904, physicalScrollTop: 1000 },
            380,
        );
        return {
            left: document.querySelector<HTMLElement>(
                '.grid-body-center-content [data-column-id="c1"]',
            )!.style.left,
            fragments: [
                ...document.querySelectorAll<HTMLElement>('.grid-row[data-row-index="997"]'),
            ].map((row) => row.style.transform),
            indices: [
                ...document.querySelectorAll('.grid-row[data-row-index="997"] [aria-colindex]'),
            ].map((cell) => cell.getAttribute('aria-colindex')),
        };
    });
    expect(result.left).toBe('280px');
    expect(result.fragments).toEqual(Array(3).fill('translateY(1000px) translateZ(0px)'));
    expect(new Set(result.indices)).toEqual(new Set(['1', '2', '3']));
});

test('height-only reflow retains cell ownership and zero-center rows still own pinned cells', async ({
    page,
}) => {
    const result = await page.evaluate(() => {
        const f = window.nextGridSurfaceRows;
        const retained = document.querySelector('.grid-body-pinned-left [data-column-id="c0"]');
        f.clear();
        f.setRowHeight(47);
        const stats = f.render();
        const heights = [...document.querySelectorAll<HTMLElement>('.grid-row')].map(
            (row) => row.style.height,
        );
        const calls = f.calls;
        const contentWrites = stats.cellContentWrites;
        f.render(undefined, { first: 0, last: -1 }, undefined, 0);
        const owners = [
            ...document.querySelectorAll<HTMLElement>('.grid-body-center-content [role="row"]'),
        ];
        return {
            heights,
            calls,
            contentWrites,
            retained:
                document.querySelector('.grid-body-pinned-left [data-column-id="c0"]') === retained,
            owned: owners.map((row) =>
                (row.getAttribute('aria-owns') ?? '')
                    .split(' ')
                    .map((id) => document.getElementById(id)?.dataset.columnId),
            ),
            active: f.pool.getActiveCellCount(),
        };
    });
    expect(result.heights).toEqual(Array(9).fill('47px'));
    expect(result.calls).toBe(0);
    expect(result.contentWrites).toBe(0);
    expect(result.retained).toBe(true);
    expect(result.owned).toEqual(Array(3).fill(['c0', 'c9']));
    expect(result.active).toBe(6);
});

test('one header pool retains controls and sort state across pinned ownership changes', async ({
    page,
}) => {
    const initial = await page.evaluate(() => {
        const f = window.nextGridSurfaceRows;
        f.renderHeaders(undefined, undefined, [{ colId: 'c1', direction: 'asc' }]);
        return document.querySelectorAll(
            '.grid-header-pinned-left [data-column-id],.grid-header-pinned-right [data-column-id]',
        ).length;
    });
    expect(initial).toBe(2);
    const result = await page.evaluate(() => {
        const f = window.nextGridSurfaceRows;
        const retained = document.querySelector<HTMLElement>(
            '.grid-header-viewport [data-column-id="c1"]',
        )!;
        const control = retained.querySelector('.grid-column-resize-handle');
        f.apply({ version: 1, columns: [{ colId: 'c1', pinned: 'start' }] });
        f.renderHeaders({ first: 0, last: 0 }, 700, [{ colId: 'c1', direction: 'asc' }]);
        const owner = document.querySelector<HTMLElement>(
            '.grid-header-viewport .grid-header-row',
        )!;
        const ids = (owner.getAttribute('aria-owns') ?? '').split(' ');
        const moved = retained.closest('.grid-header-pinned-left') !== null;
        const sort = retained.getAttribute('aria-sort');
        const sameControl = retained.querySelector('.grid-column-resize-handle') === control;
        const owned = ids.map((id) => document.getElementById(id)?.dataset.columnId);
        const create = document.createElement;
        let allocations = 0;
        document.createElement = function <K extends keyof HTMLElementTagNameMap>(
            tag: K,
            options?: ElementCreationOptions,
        ): HTMLElementTagNameMap[K] {
            allocations++;
            return create.call(this, tag, options) as HTMLElementTagNameMap[K];
        };
        try {
            for (const first of [3, 5, 0]) f.renderHeaders({ first, last: first });
        } finally {
            document.createElement = create;
        }
        const unique =
            new Set([...document.querySelectorAll('[id]')].map((node) => node.id)).size ===
            document.querySelectorAll('[id]').length;
        const nodes = [...document.querySelectorAll<HTMLElement>('.grid-header-cell')];
        f.destroy();
        return {
            moved,
            sort,
            sameControl,
            owned,
            allocations,
            unique,
            removed: nodes.every(
                (node) => !node.isConnected && !node.hasAttribute('aria-colindex') && !node.id,
            ),
        };
    });
    expect(result.moved).toBe(true);
    expect(result.sort).toBe('ascending');
    expect(result.sameControl).toBe(true);
    expect(result.owned).toEqual(['c0', 'c1', 'c2', 'c9']);
    expect(result.allocations).toBe(0);
    expect(result.unique).toBe(true);
    expect(result.removed).toBe(true);
});

test('shared header RTL geometry follows canvas changes and zero-center ownership', async ({
    page,
}) => {
    const result = await page.evaluate(() => {
        const f = window.nextGridSurfaceRows;
        f.apply({
            version: 1,
            columns: Array.from({ length: 7 }, (_, i) => ({
                colId: `c${i + 2}`,
                isVisible: false,
            })),
        });
        const candidate = f.columns.prepareReflow({
            availableWidth: 580,
            minCenterWidth: 80,
            isMeasurable: true,
            direction: 'rtl',
        });
        if (candidate) f.columns.commitPrepared(candidate);
        f.renderHeaders({ first: 0, last: 0 }, 380);
        const cell = document.querySelector<HTMLElement>(
            '.grid-header-viewport [data-column-id="c1"]',
        )!;
        const first = cell.style.left;
        const version = f.columns.getLayoutSnapshot().layoutVersion;
        f.renderHeaders({ first: 0, last: 0 }, 400);
        const second = cell.style.left;
        const unchangedVersion = f.columns.getLayoutSnapshot().layoutVersion === version;
        f.renderHeaders({ first: 0, last: -1 }, 0);
        const row = document.querySelector<HTMLElement>('.grid-header-viewport .grid-header-row')!;
        const owned = (row.getAttribute('aria-owns') ?? '')
            .split(' ')
            .map((id) => document.getElementById(id)?.dataset.columnId);
        return {
            first,
            second,
            unchangedVersion,
            owned,
            reset: !cell.id && !cell.hasAttribute('aria-colindex') && cell.style.display === 'none',
        };
    });
    expect(result.first).toBe('280px');
    expect(result.second).toBe('300px');
    expect(result.unchangedVersion).toBe(true);
    expect(result.owned).toEqual(['c0', 'c9']);
    expect(result.reset).toBe(true);
});

test('shared row and header binding do not read layout or schedule independent frames', async ({
    page,
}) => {
    const result = await page.evaluate(() => {
        const f = window.nextGridSurfaceRows;
        f.renderHeaders();
        const width = Object.getOwnPropertyDescriptor(Element.prototype, 'clientWidth')!;
        const rect = Element.prototype.getBoundingClientRect;
        const raf = window.requestAnimationFrame;
        const style = window.getComputedStyle;
        const forbidden = (): never => {
            throw new Error('Unexpected layout read or frame during binding');
        };
        Object.defineProperty(Element.prototype, 'clientWidth', {
            configurable: true,
            get: forbidden,
        });
        Element.prototype.getBoundingClientRect = forbidden;
        window.requestAnimationFrame = forbidden;
        window.getComputedStyle = forbidden;
        try {
            f.clear();
            const stats = f.render();
            f.renderHeaders();
            return { writes: stats.cellContentWrites, calls: f.calls, rows: f.rowReads };
        } finally {
            Object.defineProperty(Element.prototype, 'clientWidth', width);
            Element.prototype.getBoundingClientRect = rect;
            window.requestAnimationFrame = raf;
            window.getComputedStyle = style;
        }
    });
    expect(result).toEqual({ writes: 0, calls: 0, rows: 3 });
});

test('footer recovery works by keyboard without pagination and releases retained listeners', async ({
    page,
}) => {
    await page.evaluate(() => window.nextGridSurfaceRows.renderRecovery(true));
    const button = page.getByRole('button', { name: 'Unpin all columns' });
    await expect(button).toBeVisible();
    await expect(page.locator('.grid-pagination-navigation')).toBeHidden();
    await expect(page.locator('.grid-pagination-summary')).toBeHidden();
    await button.focus();
    await button.press('Enter');
    expect(await page.evaluate(() => window.nextGridSurfaceRows.recoveries)).toBe(1);
    expect(
        await page.evaluate(() =>
            window.nextGridSurfaceRows.columns
                .getColumnState()
                .columns.every((column) => column.pinned === null),
        ),
    ).toBe(true);
    await expect(page.locator('.grid-footer-wrapper')).toBeHidden();
    const cleanup = await page.evaluate(() => {
        const f = window.nextGridSurfaceRows;
        f.renderRecovery(true);
        const button = document.querySelector<HTMLButtonElement>('.grid-columns-unpin-all')!;
        f.destroy();
        document.querySelector('.grid-footer')!.appendChild(button);
        button.click();
        return {
            calls: f.recoveries,
            hidden: document.querySelector<HTMLElement>('.grid-footer-wrapper')!.hidden,
        };
    });
    expect(cleanup).toEqual({ calls: 1, hidden: true });
});

test('future geometry accounts for header, wrapped pagination and recovery before live binding', async ({
    page,
}) => {
    for (const width of [600, 280]) {
        await page.locator('#grid').evaluate((host, width) => {
            (host as HTMLElement).style.width = `${width}px`;
        }, width);
        for (const [enabled, recovery] of [
            [false, false],
            [true, false],
            [false, true],
            [true, true],
        ]) {
            const result = await page.evaluate(
                ({ enabled, recovery }) =>
                    window.nextGridSurfaceRows.futureGeometry(enabled, recovery),
                { enabled, recovery },
            );
            expect(result.predictedHeight).toBe(result.actualHeight);
            expect(result.predictedWidth).toBe(result.actualWidth);
            expect(result.leaked).toBe(0);
        }
    }
});
