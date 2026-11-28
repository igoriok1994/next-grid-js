import { expect, test } from '@playwright/test';
import type { ColumnGroupDef } from '../../src/types';

test.beforeEach(async ({ page }) => {
    await page.goto('/pinned-grid.html');
});
for (const direction of ['ltr', 'rtl'] as const) {
    test(`nested grouped headers share surfaces, geometry and accessible relationships (${direction})`, async ({
        page,
    }) => {
        expect(
            await page.evaluate(
                (direction) =>
                    window.nextGridPinnedFixture.create({ groups: true, pinned: true, direction }),
                direction,
            ),
        ).toBeNull();
        await expect(page.locator('.grid-header-group-row')).toHaveCount(9);
        await expect(
            page.locator('.grid-header-viewport .grid-header-group-row[role="row"]'),
        ).toHaveCount(3);
        await expect(page.locator('.grid-header-wrapper')).toHaveCSS('height', '120px');
        await expect(page.locator('.grid-header-viewport .grid-header-row')).toHaveAttribute(
            'aria-rowindex',
            '4',
        );
        await expect(
            page.locator('.grid-body-center-content .grid-row[data-row-index="0"]'),
        ).toHaveAttribute('aria-rowindex', '5');
        await expect(page.getByRole('grid')).toHaveAttribute('aria-rowcount', '1004');
        const relationships = await page
            .locator('.grid-header-cell[data-column-id="c3"]')
            .evaluate((node) =>
                (node.getAttribute('aria-labelledby') ?? '')
                    .split(' ')
                    .map((id) => node.ownerDocument.getElementById(id)?.textContent),
            );
        expect(relationships).toEqual(['All values', 'Details', 'Nested', 'Column 3']);
        const firstHeader = await page
            .locator('.grid-header-cell[data-column-id="c0"]')
            .boundingBox();
        const leafGroup = await page
            .locator('.grid-header-pinned-left .grid-header-group-cell[data-group-id="all"]')
            .boundingBox();
        expect(firstHeader).not.toBeNull();
        expect(leafGroup).not.toBeNull();
        expect(Math.abs(firstHeader!.x - leafGroup!.x)).toBeLessThanOrEqual(1);
        expect(Math.abs(firstHeader!.width - leafGroup!.width)).toBeLessThanOrEqual(1);
        const headerBottom = firstHeader!.y + firstHeader!.height;
        const row = await page
            .locator('.grid-body-pinned-left .grid-row[data-row-index="0"]')
            .boundingBox();
        expect(row).not.toBeNull();
        expect(Math.abs(headerBottom - row!.y)).toBeLessThanOrEqual(1);
        await page
            .getByRole('separator', { name: 'Resize Column 0', exact: true })
            .press(direction === 'ltr' ? 'ArrowRight' : 'ArrowLeft');
        await expect(page.locator('.grid-header-cell[data-column-id="c0"]')).toHaveCSS(
            'width',
            '110px',
        );
        await expect(
            page.locator('.grid-header-pinned-left .grid-header-group-cell[data-group-id="all"]'),
        ).toHaveCSS('width', '110px');
    });
}

test('group definitions are validated before permanent DOM and value callbacks', async ({
    page,
}) => {
    const result = await page.evaluate(() => {
        const cyclic: { groupId: string; children: unknown[] } = { groupId: 'cycle', children: [] };
        cyclic.children.push(cyclic);
        const cases: readonly unknown[] = [
            [{ groupId: 'c0', children: ['c1'] }],
            [{ groupId: 'g', children: ['missing'] }],
            [{ groupId: 'g', children: ['c0', 'c0'] }],
            [{ groupId: 'g', children: [] }],
            [cyclic],
        ];
        return cases.map((groupDefinitions) => {
            const error = window.nextGridPinnedFixture.create({
                groupDefinitions: groupDefinitions as readonly ColumnGroupDef[],
            });
            return {
                error,
                roots: document.querySelectorAll('#grid .grid-container').length,
                calls: window.nextGridPinnedFixture.calls,
            };
        });
    });
    for (const entry of result) {
        expect(entry.error).toMatch(/group|leaf/i);
        expect(entry.roots).toBe(0);
        expect(entry.calls).toBe(0);
    }
});

test('static groups split after leaf moves, hide and pin, and reconstruct after state restore', async ({
    page,
}) => {
    expect(
        await page.evaluate(() => window.nextGridPinnedFixture.create({ groups: true })),
    ).toBeNull();
    const saved = await page.evaluate(() => window.nextGridPinnedFixture.grid.getState());
    await page.evaluate(() => window.nextGridPinnedFixture.grid.moveColumn('c3', 0));
    await expect(
        page.locator('.grid-header-viewport .grid-header-group-cell[data-group-id="nested"]'),
    ).toHaveCount(2);
    await page.evaluate(() => window.nextGridPinnedFixture.grid.setColumnPinned('c3', 'start'));
    await expect(
        page.locator('.grid-header-pinned-left .grid-header-group-cell[data-group-id="nested"]'),
    ).toHaveCSS('width', '100px');
    await page.evaluate(() => {
        const f = window.nextGridPinnedFixture;
        f.grid.setColumnVisibility('c3', false);
        f.grid.setColumnVisibility('c4', false);
    });
    await expect(page.locator('.grid-header-group-cell[data-group-id="nested"]')).toHaveCount(0);
    await page.evaluate((saved) => window.nextGridPinnedFixture.grid.applyState(saved), saved);
    await expect(
        page.locator('.grid-header-viewport .grid-header-group-cell[data-group-id="nested"]'),
    ).toHaveCount(1);
    await expect(
        page.locator('.grid-header-viewport .grid-header-group-cell[data-group-id="nested"]'),
    ).toHaveCSS('width', '200px');
    expect(await page.evaluate(() => window.nextGridPinnedFixture.grid.getState())).toEqual(saved);
    await page.locator('.grid-header-group-cell[data-group-id="nested"]').click();
    expect(await page.evaluate(() => window.nextGridPinnedFixture.grid.getSortModel())).toEqual([]);
    await page.locator('.grid-header-cell[data-column-id="c3"] .grid-header-label').click();
    await expect(page.locator('.grid-header-cell[data-column-id="c3"]')).toHaveAttribute(
        'aria-sort',
        'ascending',
    );
});

test('definitions are copied and empty forests allocate no group DOM', async ({ page }) => {
    expect(
        await page.evaluate(() => {
            const groupDefinitions: ColumnGroupDef[] = [
                { groupId: 'static', name: 'Original', children: ['c0', 'c1'] },
            ];
            const error = window.nextGridPinnedFixture.create({ groupDefinitions });
            groupDefinitions[0] = { groupId: 'changed', name: 'Changed', children: ['c99'] };
            window.nextGridPinnedFixture.grid.setColumnWidth('c0', 110);
            return error;
        }),
    ).toBeNull();
    await expect(page.locator('.grid-header-group-cell[data-group-id="static"]')).toHaveText(
        'Original',
    );
    await expect(page.locator('.grid-header-group-cell[data-group-id="static"]')).toHaveCSS(
        'width',
        '210px',
    );
    expect(
        await page.evaluate(() => window.nextGridPinnedFixture.create({ groupDefinitions: [] })),
    ).toBeNull();
    await expect(page.locator('.grid-header-group-row, .grid-header-group-cell')).toHaveCount(0);
    await expect(page.locator('.grid-header-wrapper')).toHaveCSS('height', '30px');
});

for (const direction of ['ltr', 'rtl'] as const) {
    test(`group pool remains bounded and allocation-free through scaled scrolling (${direction})`, async ({
        page,
    }) => {
        expect(
            await page.evaluate(
                (direction) =>
                    window.nextGridPinnedFixture.create({
                        groups: true,
                        pinned: true,
                        lazy: true,
                        direction,
                    }),
                direction,
            ),
        ).toBeNull();
        const result = await page.evaluate(async (direction) => {
            const f = window.nextGridPinnedFixture;
            const viewport = document.querySelector<HTMLElement>('.grid-body-viewport')!;
            await new Promise<void>((resolve) =>
                requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
            );
            const count = document.querySelectorAll('.grid-header-group-cell').length;
            const create = Document.prototype.createElement;
            let allocations = 0;
            Document.prototype.createElement = function (
                tag: string,
                options?: ElementCreationOptions,
            ): HTMLElement {
                allocations++;
                return create.call(this, tag, options);
            };
            try {
                for (let index = 1; index <= 12; index++) {
                    viewport.scrollTop = index * 200;
                    viewport.scrollLeft =
                        direction === 'ltr' ? index * 500 : viewport.scrollWidth - index * 500;
                    await new Promise<void>((resolve) =>
                        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
                    );
                }
                viewport.scrollTop = viewport.scrollHeight;
                viewport.scrollLeft = direction === 'ltr' ? viewport.scrollWidth : 0;
                await new Promise<void>((resolve) =>
                    requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
                );
                const frame = f.frames.at(-1)!;
                const headers = Array.from(
                    document.querySelectorAll<HTMLElement>('.grid-header-group-cell'),
                );
                const unused = headers.filter((node) => !node.dataset.groupId);
                const allIds = Array.from(document.querySelectorAll('[id]')).map((node) => node.id);
                const validRefs = Array.from(
                    document.querySelectorAll('[aria-owns], [aria-labelledby]'),
                ).every((node) =>
                    ['aria-owns', 'aria-labelledby'].every((name) =>
                        (node.getAttribute(name) ?? '')
                            .split(' ')
                            .filter(Boolean)
                            .every((id) => !!document.getElementById(id)),
                    ),
                );
                return {
                    allocations,
                    count,
                    after: headers.length,
                    bound: frame.dom.allocatedHeaders * 3,
                    active: frame.dom.activeHeaderGroups,
                    final: frame.rowRange.last,
                    stale: unused.filter(
                        (node) => node.id || node.textContent || node.hasAttribute('role'),
                    ).length,
                    unique: new Set(allIds).size === allIds.length,
                    validRefs,
                };
            } finally {
                Document.prototype.createElement = create;
            }
        }, direction);
        expect(result.allocations).toBe(0);
        expect(result.after).toBe(result.count);
        expect(result.count).toBeLessThanOrEqual(result.bound);
        expect(result.active).toBeGreaterThan(0);
        expect(result.final).toBe(999_999);
        expect(result.stale).toBe(0);
        expect(result.unique).toBe(true);
        expect(result.validRefs).toBe(true);
        const header = await page.locator('.grid-header-cell[data-column-id="c98"]').boundingBox();
        const cell = await page
            .locator('.grid-row[data-row-index="999999"] .grid-cell[data-column-id="c98"]')
            .boundingBox();
        expect(header).not.toBeNull();
        expect(cell).not.toBeNull();
        expect(Math.abs(header!.x - cell!.x)).toBeLessThanOrEqual(1);
        const group = page.locator(
            '.grid-header-viewport .grid-header-group-cell[data-group-id="all"]',
        );
        await expect(group).toHaveCSS('width', '9800px');
    });
}

test('fractional group row token, hidden reveal and narrow recovery use final shell geometry', async ({
    page,
}) => {
    await page.evaluate(() => {
        const host = document.querySelector<HTMLElement>('#grid')!;
        host.style.display = 'none';
    });
    expect(
        await page.evaluate(() =>
            window.nextGridPinnedFixture.create({ groups: true, pinned: true }),
        ),
    ).toBeNull();
    await page.evaluate(() => {
        document
            .querySelector<HTMLElement>('.grid-container')!
            .style.setProperty('--next-grid-header-row-height', '30.5px');
        document.querySelector<HTMLElement>('#grid')!.style.display = '';
    });
    await expect(page.locator('.grid-header-wrapper')).toHaveCSS('height', '122px');
    for (const selector of [
        '.grid-header-viewport',
        '.grid-header-pinned-left',
        '.grid-header-pinned-right',
    ]) {
        await expect(page.locator(`${selector} .grid-header-row`)).toHaveCSS('height', '30.5px');
    }
    await page.evaluate(() =>
        document
            .querySelector<HTMLElement>('.grid-container')!
            .style.setProperty('--next-grid-header-row-height', '38px'),
    );
    await expect(page.locator('.grid-header-wrapper')).toHaveCSS('height', '152px');
    await expect(
        page.locator('.grid-header-pinned-right .grid-header-group-row').first(),
    ).toHaveCSS('height', '38px');
    const state = await page.evaluate(() => window.nextGridPinnedFixture.grid.getColumnState());
    await page.evaluate(() => {
        document.querySelector<HTMLElement>('#grid')!.style.width = '180px';
    });
    await expect(page.getByRole('button', { name: 'Unpin all columns' })).toBeVisible();
    expect(await page.evaluate(() => window.nextGridPinnedFixture.grid.getColumnState())).toEqual(
        state,
    );
    await page.getByRole('button', { name: 'Unpin all columns' }).press('Enter');
    await expect(page.locator('.grid-header-pinned-right')).toBeHidden();
    await expect(
        page.locator('.grid-header-viewport .grid-header-group-cell[data-group-id="all"]'),
    ).toHaveCSS('width', '10000px');
});

test('nonfinite future metrics reject a mixed grouped transaction before any commit', async ({
    page,
}) => {
    expect(
        await page.evaluate(() =>
            window.nextGridPinnedFixture.create({ groups: true, pinned: true }),
        ),
    ).toBeNull();
    const result = await page.evaluate(() => {
        const f = window.nextGridPinnedFixture;
        const pipeline = Reflect.get(f.grid, 'commandPipeline') as {
            getVersions(): unknown;
            getRowModel(): object;
        };
        const model = pipeline.getRowModel();
        const mapping = Reflect.get(model, 'displayMapping');
        const state = JSON.stringify(f.grid.getState());
        const versions = JSON.stringify(pipeline.getVersions());
        const root = document.querySelector<HTMLElement>('.grid-container')!;
        const dom = root.innerHTML;
        const descriptor = Object.getOwnPropertyDescriptor(Element.prototype, 'clientHeight')!;
        f.clear();
        Object.defineProperty(Element.prototype, 'clientHeight', {
            ...descriptor,
            get(this: Element): number {
                return this.closest('[data-grid-presentation-probe]')
                    ? NaN
                    : (descriptor.get!.call(this) as number);
            },
        });
        let error = '';
        try {
            f.grid.applyState({
                version: 2,
                columns: {
                    ...f.grid.getColumnState(),
                    columns: f.grid
                        .getColumnState()
                        .columns.map((column) => ({ ...column, width: 110 })),
                },
                sort: [{ colId: 'c0', direction: 'asc' }],
                pagination: { enabled: true, page: 0, pageSize: 10 },
            });
        } catch (cause) {
            error = cause instanceof Error ? cause.message : String(cause);
        } finally {
            Object.defineProperty(Element.prototype, 'clientHeight', descriptor);
        }
        return {
            error,
            state: state === JSON.stringify(f.grid.getState()),
            versions: versions === JSON.stringify(pipeline.getVersions()),
            mapping:
                model === pipeline.getRowModel() &&
                mapping === Reflect.get(model, 'displayMapping'),
            dom: dom === root.innerHTML,
            events: f.trace.length,
            probes: document.querySelectorAll('[data-grid-presentation-probe]').length,
        };
    });
    expect(result.error).toMatch(/finite/i);
    expect(result).toMatchObject({
        state: true,
        versions: true,
        mapping: true,
        dom: true,
        events: 0,
        probes: 0,
    });
});

test('destroy releases group identities, references and queued frames', async ({ page }) => {
    expect(
        await page.evaluate(() =>
            window.nextGridPinnedFixture.create({ groups: true, pinned: true }),
        ),
    ).toBeNull();
    const result = await page.evaluate(async () => {
        const f = window.nextGridPinnedFixture;
        const groupNodes = Array.from(document.querySelectorAll('.grid-header-group-cell'));
        const owners = Array.from(document.querySelectorAll('.grid-header-group-row'));
        document.querySelector<HTMLElement>('.grid-body-viewport')!.scrollTop = 1500;
        f.grid.destroy();
        f.clear();
        await new Promise<void>((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        );
        return {
            roots: document.querySelectorAll('#grid .grid-container').length,
            frames: f.frames.length,
            attached: [...groupNodes, ...owners].filter((node) => node.isConnected).length,
            stale: groupNodes.filter(
                (node) =>
                    node.id ||
                    node.textContent ||
                    node.hasAttribute('role') ||
                    node.hasAttribute('data-group-id'),
            ).length,
        };
    });
    expect(result).toEqual({ roots: 0, frames: 0, attached: 0, stale: 0 });
});

test('group binding reads no DOM geometry and an unchanged frame performs no group writes', async ({
    page,
}) => {
    expect(
        await page.evaluate(() =>
            window.nextGridPinnedFixture.create({ groups: true, pinned: true }),
        ),
    ).toBeNull();
    const result = await page.evaluate(async () => {
        const f = window.nextGridPinnedFixture;
        await new Promise<void>((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        );
        const renderer = Reflect.get(f.grid, 'groupHeaderRenderer') as {
            render: (...args: unknown[]) => unknown;
        };
        const render = renderer.render;
        const rect = Element.prototype.getBoundingClientRect;
        let reads = 0;
        let writes = 0;
        const observer = new MutationObserver((records) => {
            writes += records.length;
        });
        for (const row of document.querySelectorAll('.grid-header-group-row'))
            observer.observe(row, {
                attributes: true,
                childList: true,
                subtree: true,
                characterData: true,
            });
        renderer.render = function (...args): unknown {
            Element.prototype.getBoundingClientRect = function (): DOMRect {
                reads++;
                throw new Error('Group binding read geometry');
            };
            try {
                return render.apply(this, args);
            } finally {
                Element.prototype.getBoundingClientRect = rect;
            }
        };
        try {
            const frameCoordinator = Reflect.get(f.grid, 'frameCoordinator') as object;
            const frame = Reflect.get(frameCoordinator, 'renderFrame') as () => void;
            frame.call(frameCoordinator);
            await Promise.resolve();
            writes += observer.takeRecords().length;
            return { reads, writes };
        } finally {
            observer.disconnect();
            renderer.render = render;
        }
    });
    expect(result).toEqual({ reads: 0, writes: 0 });
});
