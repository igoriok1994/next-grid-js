import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

async function readOrder(page: Page): Promise<number[]> {
    return page.locator('#grid .grid-body-viewport').evaluate((owner) =>
        (owner.getAttribute('aria-owns') ?? '')
            .split(' ')
            .filter(Boolean)
            .map((id) => {
                const row = owner.ownerDocument.getElementById(id);
                if (!row || row.getAttribute('role') !== 'row' || !owner.contains(row))
                    throw new Error('Stale or foreign logical row owner');
                return Number(row.dataset.rowIndex);
            }),
    );
}

test('logical row ownership clears and recovers through sort, viewport recycling, all-hidden and data replacement', async ({
    page,
}) => {
    await page.goto('/interaction-grid.html');
    await page.waitForFunction(() => window.nextGridInteractionFixture?.stats.frames.length > 1);
    await page.evaluate(() =>
        window.nextGridInteractionFixture.create({
            rows: 100,
            groups: true,
            pinned: true,
            cellSelection: { mode: 'range' },
        }),
    );
    await page.waitForFunction(() => window.nextGridInteractionFixture.stats.frames.length > 1);
    const assertRange = async (): Promise<void> => {
        const range = await page.evaluate(
            () => window.nextGridInteractionFixture.stats.frames.at(-1)!.rowRange,
        );
        expect(await readOrder(page)).toEqual(
            Array.from(
                { length: Math.max(0, range.last - range.first + 1) },
                (_, index) => index + range.first,
            ),
        );
    };
    await assertRange();
    await page.evaluate(() =>
        window.nextGridInteractionFixture.grid.ensureRowVisible({ displayIndex: 99 }, 'end'),
    );
    await expect.poll(() => readOrder(page).then((order) => order.at(-1))).toBe(99);
    await assertRange();
    await page.evaluate(() =>
        window.nextGridInteractionFixture.grid.setSortModel([{ colId: 'c0', direction: 'asc' }]),
    );
    await expect.poll(() => readOrder(page).then((order) => order[0])).toBe(0);
    await assertRange();
    await page.evaluate(() => {
        for (let i = 0; i < 20; i++)
            window.nextGridInteractionFixture.grid.setColumnVisibility(`c${i}`, false);
    });
    await expect.poll(() => readOrder(page)).toEqual([]);
    await expect(page.locator('#grid .grid-interaction-root [role="row"]')).toHaveCount(0);
    const values = await page.evaluate(() => window.nextGridInteractionFixture.stats.values);
    await page.evaluate(() =>
        document.querySelector('#grid .grid-body-viewport')!.dispatchEvent(new Event('scroll')),
    );
    expect(await page.evaluate(() => window.nextGridInteractionFixture.stats.values)).toBe(values);
    await page.evaluate(() => {
        for (let i = 0; i < 20; i++)
            window.nextGridInteractionFixture.grid.setColumnVisibility(`c${i}`, true);
    });
    await expect.poll(() => readOrder(page).then((order) => order[0])).toBe(0);
    await assertRange();
    await page.evaluate(() => window.nextGridInteractionFixture.grid.setRowData([]));
    await expect.poll(() => readOrder(page)).toEqual([]);
    await page.evaluate(() =>
        window.nextGridInteractionFixture.grid.setRowData(
            Array.from({ length: 5 }, (_, id) => ({ id, value: 5 - id })),
        ),
    );
    await expect.poll(() => readOrder(page)).toEqual([0, 1, 2, 3, 4]);
    await page.evaluate(() => {
        const owner = document.querySelector('#grid .grid-body-viewport')!;
        window.nextGridInteractionFixture.grid.destroy();
        document.querySelector('#after')!.textContent = owner.hasAttribute('aria-owns')
            ? 'stale'
            : 'cleared';
    });
    await expect(page.locator('#after')).toHaveText('cleared');
});

test('body rowgroup owns pooled logical rows in display order, never allocation order', async ({
    page,
    browserName,
}, info) => {
    await page.goto('/interaction-grid.html');
    await page.waitForFunction(() => window.nextGridInteractionFixture?.stats.frames.length > 1);
    await page.evaluate(() =>
        window.nextGridInteractionFixture.create({
            rows: 3,
            pinned: true,
            groups: true,
            rowSelection: {
                mode: 'multiple',
                showCheckbox: true,
                checkboxPlacement: 'selectionColumn',
            },
            cellSelection: { mode: 'range' },
        }),
    );
    await page.waitForFunction(() => window.nextGridInteractionFixture.stats.frames.length > 1);
    const owner = page.locator('#grid .grid-body-viewport');
    await expect(owner).toHaveAttribute('role', 'rowgroup');
    const order = await owner.evaluate((element) =>
        (element.getAttribute('aria-owns') ?? '')
            .split(' ')
            .filter(Boolean)
            .map((id) => {
                const row = element.ownerDocument.getElementById(id);
                if (!row || row.getAttribute('role') !== 'row')
                    throw new Error('Stale logical row ownership');
                return Number(row.dataset.rowIndex);
            }),
    );
    expect(order).toEqual([0, 1, 2]);
    if (browserName === 'chromium') {
        // CDP supplements the cross-engine DOM contract; it is not screen-reader evidence.
        const session = await page.context().newCDPSession(page);
        const tree = await session.send('Accessibility.getFullAXTree');
        await info.attach('chromium-native-ax', {
            body: JSON.stringify(tree, null, 2),
            contentType: 'application/json',
        });
        const nodes = new Map(tree.nodes.map((node) => [node.nodeId, node]));
        const grid = tree.nodes.find((node) => node.role?.value === 'grid')!;
        const rows: string[] = [];
        const seen = new Set<string>();
        const visit = (id: string): void => {
            if (seen.has(id)) return;
            seen.add(id);
            const node = nodes.get(id);
            if (node?.role?.value === 'row') rows.push(id);
            for (const child of node?.childIds ?? []) visit(child);
        };
        visit(grid.nodeId);
        const actual: number[] = [];
        for (const id of rows) {
            const row = nodes.get(id)!;
            if (!row.backendDOMNodeId) continue;
            const { node } = await session.send('DOM.describeNode', {
                backendNodeId: row.backendDOMNodeId,
            });
            const attr = node.attributes?.indexOf('data-row-index') ?? -1;
            if (attr >= 0) actual.push(Number(node.attributes![attr + 1]));
        }
        expect(actual).toEqual(order);
        await session.detach();
    }
});
