import { expect, test, type Locator } from '@playwright/test';
import type { ColumnDef } from '../../src/types';

declare global {
    interface Window {
        presentation: {
            calls: number;
            update(): void;
            edit(): boolean;
            processing(): number[];
        };
    }
}

/**
 * Logical gaps between the rendered text and the inline edges of the content box: `start` is the
 * gap on the reading start side, `end` the gap on the reading end side.
 */
function textGaps(element: Locator): Promise<{ start: number; end: number }> {
    return element.evaluate((el) => {
        const range = el.ownerDocument.createRange();
        range.selectNodeContents(el);
        const text = range.getBoundingClientRect();
        const box = el.getBoundingClientRect();
        const style = getComputedStyle(el);
        const left = text.left - (box.left + parseFloat(style.paddingLeft));
        const right = box.right - parseFloat(style.paddingRight) - text.right;
        return style.direction === 'rtl'
            ? { start: right, end: left }
            : { start: left, end: right };
    });
}

/** One renderer kind: instances created, still not destroyed, and destroyed more than once. */
type Summary = { created: number; live: number; destroyedTwice: number };
type Counts = { body: Summary; pinned: Summary };

test.beforeEach(async ({ page }) => {
    await page.goto('/package-entries.html');
    await page.waitForFunction(() => Boolean(window.nextGridPackage));
});

test('supplied pins receive data callbacks, synthetic groups and totals do not', async ({
    page,
}) => {
    await page.evaluate(() => {
        type Row = { team: string; amount: number };
        new window.nextGridPackage.Grid<Row>({
            container: document.querySelector<HTMLElement>('#grid')!,
            columnDefs: [
                { key: 'team', cellClass: 'team-cell' },
                {
                    key: 'amount',
                    cellDataType: 'number',
                    cellClass: ({ data }): string => {
                        if (!data) throw new Error('Synthetic row passed to cellClass');
                        return data.team === 'Pin' ? 'supplied' : 'regular';
                    },
                },
            ],
            getRowId: (row): string => row.team,
            rowData: [
                { team: 'A', amount: 1 },
                { team: 'B', amount: 2 },
            ],
            rowGrouping: { columns: ['team'] },
            defaultExpandedDepth: 'all',
            grandTotal: true,
            pinnedTotals: { grand: 'bottom', placement: 'copy' },
            pinnedRows: { top: [{ id: 'pin', data: { team: 'Pin', amount: 3 } }] },
        });
    });
    await expect(page.locator('.grid-pinned-rows-top .supplied')).toHaveCSS('text-align', 'end');
    await expect(page.locator('.regular')).toHaveCount(2);
    await expect(page.locator('.grid-pinned-rows-bottom .team-cell')).toHaveCount(1);
    await expect(
        page.locator('.grid-pinned-rows-bottom .grid-cell[data-column-id="amount"]'),
    ).toHaveCSS('text-align', 'end');
    await expect(page.locator('.grid-cell-error')).toHaveCount(0);
});

test('contains a class callback error in the affected cell', async ({ page }) => {
    await page.evaluate(() => {
        new window.nextGridPackage.Grid<{ amount: number }>({
            container: document.querySelector<HTMLElement>('#grid')!,
            rowData: [{ amount: -1 }, { amount: 2 }],
            columnDefs: [
                {
                    key: 'amount',
                    cellClass: ({ data }): string => {
                        if (data.amount < 0) throw new Error('Class failed');
                        return 'positive';
                    },
                },
            ],
        });
    });
    await expect(page.locator('.grid-cell-error')).toHaveCount(1);
    await expect(page.locator('.positive')).toHaveText('2');
});

for (const direction of ['ltr', 'rtl'] as const) {
    test(`recycles classes and updates alignment without processing in ${direction}`, async ({
        page,
    }) => {
        await page.evaluate((direction) => {
            type Row = { amount: number; name: string };
            let comparisons = 0;
            let filters = 0;
            let calls = 0;
            const name: ColumnDef<Row> = { key: 'name', align: 'center' };
            const amount: ColumnDef<Row> = {
                key: 'amount',
                cellDataType: 'number',
                isEditable: true,
                isSortable: true,
                isFilterable: true,
                comparator: ({ dataA, dataB }) => {
                    comparisons++;
                    return dataA.amount - dataB.amount;
                },
                filterPredicate: () => {
                    filters++;
                    return true;
                },
                formatter: ({ value }) => `#${value}`,
                headerClass: ['old-title grid-focus-active', 'old-title'],
                cellClass: ({ data, colId, value, formattedValue }) => {
                    calls++;
                    if (
                        colId !== 'amount' ||
                        data.amount !== value ||
                        formattedValue !== `#${value}`
                    )
                        throw new Error('Wrong class callback arguments');
                    return data.amount < 100
                        ? 'early grid-cell-error next-grid-theme-dark'
                        : 'late';
                },
            };
            const grid = new window.nextGridPackage.Grid<Row>({
                container: document.querySelector<HTMLElement>('#grid')!,
                columnDefs: [name, amount],
                direction,
                rowData: Array.from({ length: 500 }, (_, amount) => ({ amount, name: 'Item' })),
            });
            grid.setSortModel([{ colId: 'amount', direction: 'asc' }]);
            grid.setFilterModel({ amount: { type: 'number', operator: 'greaterThan', value: -1 } });
            window.presentation = {
                get calls(): number {
                    return calls;
                },
                processing: (): number[] => [comparisons, filters],
                edit: (): boolean =>
                    grid.startEditing({ row: { displayIndex: 0 }, colId: 'amount' }),
                update: (): void =>
                    grid.setColumnDefs([
                        name,
                        {
                            ...amount,
                            align: 'start',
                            headerClass: 'new-title',
                            cellClass: ['new-cell'],
                        },
                    ]),
            };
        }, direction);
        const header = page.locator('.grid-header-cell[data-column-id="amount"]');
        const cells = page.locator('.grid-body .grid-cell[data-column-id="amount"]');
        const first = page.locator(
            '.grid-row[data-row-index="0"] .grid-cell[data-column-id="amount"]',
        );
        await expect(first).toHaveClass(/early/);
        await expect(first).toHaveCSS('text-align', 'end');
        await expect(first).toHaveCSS('font-variant-numeric', /tabular-nums/);
        await expect(header).toHaveCSS('text-align', 'end');
        // Real text positions, not only the computed property: the numbers sit at the reading end.
        const nameCell = page.locator('.grid-body .grid-cell[data-column-id="name"]').first();
        const label = header.locator('.grid-header-label');
        let gaps = await textGaps(first);
        expect(gaps.end).toBeLessThanOrEqual(1);
        expect(gaps.start).toBeGreaterThan(20);
        gaps = await textGaps(nameCell);
        expect(Math.abs(gaps.start - gaps.end)).toBeLessThanOrEqual(2);
        const headerBox = await header.boundingBox();
        const labelBox = await label.evaluate((el) => {
            const range = el.ownerDocument.createRange();
            range.selectNodeContents(el);
            const rect = range.getBoundingClientRect();
            return { left: rect.left, right: rect.right };
        });
        const labelStart =
            direction === 'ltr'
                ? labelBox.left - headerBox!.x
                : headerBox!.x + headerBox!.width - labelBox.right;
        const labelEnd = headerBox!.width - labelStart - (labelBox.right - labelBox.left);
        expect(labelStart).toBeGreaterThan(labelEnd);
        await expect(header).toHaveClass(/old-title/);
        await expect(header).not.toHaveClass(/grid-focus-active/);
        await expect(
            page.locator('.grid-body .grid-cell[data-column-id="name"]').first(),
        ).toHaveCSS('text-align', 'center');
        await expect(
            page.locator('.grid-body .grid-cell:is(.grid-cell-error,.next-grid-theme-dark)'),
        ).toHaveCount(0);
        const viewport = page.locator('.grid-body-viewport');
        const calls = await page.evaluate(() => window.presentation.calls);
        await viewport.evaluate(async (el) => {
            el.dispatchEvent(new Event('scroll'));
            await new Promise<void>((resolve) =>
                requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
            );
        });
        expect(await page.evaluate(() => window.presentation.calls)).toBe(calls);
        await viewport.evaluate((el) => {
            el.scrollTop = el.scrollHeight;
        });
        await expect(cells.first()).toHaveClass(/late/);
        await expect(page.locator('.grid-body .early')).toHaveCount(0);
        await viewport.evaluate((el) => {
            el.scrollTop = 0;
        });
        await expect(first).toHaveClass(/early/);
        await page.evaluate(() => window.presentation.edit());
        await expect(page.locator('.grid-editor input')).toHaveCSS('text-align', 'end');
        await page.keyboard.press('Escape');
        const before = await page.evaluate(() => window.presentation.processing());
        expect(before.every((count) => count > 0)).toBe(true);
        await page.evaluate(() => window.presentation.update());
        await expect(header).toHaveClass(/new-title/);
        await expect(header).toHaveCSS('text-align', 'start');
        await expect(first).toHaveClass(/new-cell/);
        await expect(first).toHaveCSS('text-align', 'start');
        gaps = await textGaps(first);
        expect(gaps.start).toBeLessThanOrEqual(1);
        expect(gaps.end).toBeGreaterThan(20);
        await expect(page.locator('.old-title,.early,.late')).toHaveCount(0);
        expect(await page.evaluate(() => window.presentation.processing())).toEqual(before);
    });
}

test('auto-size measures number columns with the rendered digit styles', async ({ page }) => {
    await page.evaluate(() => {
        // Widen tabular digits the way a font with distinct tabular figures would. A probe
        // without the rendered styles would measure narrower text and the sized cells would clip.
        const style = document.createElement('style');
        style.textContent = '.grid-tabular-numeric { letter-spacing: 6px; }';
        document.head.appendChild(style);
        type Row = { id: string; amount: number };
        const grid = new window.nextGridPackage.Grid<Row>({
            container: document.querySelector<HTMLElement>('#grid')!,
            columnDefs: [{ key: 'amount', name: '1234567', cellDataType: 'number', width: 40 }],
            getRowId: (row): string => row.id,
            rowData: [
                { id: 'a', amount: 1111111111 },
                { id: 'b', amount: 8888888888 },
            ],
        });
        grid.autoSizeColumns(['amount']);
    });
    const cells = page.locator('.grid-cell[data-column-id="amount"]');
    await expect(cells).toHaveCount(2);
    for (const element of [
        ...(await cells.all()),
        page.locator('.grid-header-cell[data-column-id="amount"] .grid-header-label'),
    ])
        expect(await element.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
});

test('horizontal scrolling recycles header classes and alignment across many columns', async ({
    page,
}) => {
    const ALIGNS = ['start', 'center', 'end'] as const;
    await page.evaluate((aligns) => {
        type Row = Record<string, number>;
        const columnDefs = Array.from({ length: 300 }, (_, index) => ({
            key: `c${index}`,
            width: 80,
            align: aligns[index % 3],
            headerClass: `h-${index}${index % 2 ? ' odd-header' : ''}`,
            cellClass: `k-${index}`,
        }));
        const rowData = Array.from({ length: 20 }, (_, row) =>
            Object.fromEntries(columnDefs.map((def, index) => [def.key, row * 1000 + index])),
        );
        new window.nextGridPackage.Grid<Row>({
            container: document.querySelector<HTMLElement>('#grid')!,
            columnDefs,
            rowData,
        });
    }, ALIGNS);
    const viewport = page.locator('.grid-body-viewport');
    const check = (): Promise<{ headers: number; problems: string[] }> =>
        page.evaluate((aligns) => {
            const problems: string[] = [];
            const headers = [
                ...document.querySelectorAll<HTMLElement>('.grid-header-cell[data-column-id]'),
            ].filter((el) => el.style.display !== 'none');
            const cells = [
                ...document.querySelectorAll<HTMLElement>('.grid-body .grid-cell[data-column-id]'),
            ];
            for (const el of [...headers, ...cells]) {
                const index = Number(el.dataset.columnId!.slice(1));
                const own = [...el.classList].filter((name) => /^[hk]-\d+$/.test(name));
                const expected = `${el.classList.contains('grid-header-cell') ? 'h' : 'k'}-${index}`;
                if (own.length !== 1 || own[0] !== expected)
                    problems.push(`${el.dataset.columnId}: ${own.join(' ')}`);
                if (
                    el.classList.contains('grid-header-cell') &&
                    el.classList.contains('odd-header') !== (index % 2 === 1)
                )
                    problems.push(`${el.dataset.columnId}: odd-header`);
                const align = aligns[index % 3];
                const textAlign = getComputedStyle(el).textAlign;
                if (textAlign !== align) problems.push(`${el.dataset.columnId}: ${textAlign}`);
            }
            return { headers: headers.length, problems };
        }, ALIGNS);
    const initial = await check();
    expect(initial.problems).toEqual([]);
    expect(initial.headers).toBeGreaterThan(0);
    expect(initial.headers).toBeLessThan(40);
    for (const position of [0.33, 1, 0.5, 0]) {
        // The column under the middle of the viewport after this scroll (columns are 80px wide).
        const middle = await viewport.evaluate((el, position) => {
            el.scrollLeft = (el.scrollWidth - el.clientWidth) * position;
            return Math.floor((el.scrollLeft + el.clientWidth / 2) / 80);
        }, position);
        // Wait for the new slots before judging them: until the next frame renders, the slots
        // still show the previous columns, whose classes and alignment are already right.
        await expect(
            page.locator(
                `.grid-header-cell[data-column-id="c${middle}"]:not([style*="display: none"])`,
            ),
        ).toHaveCount(1);
        await expect(
            page.locator(`.grid-body .grid-cell[data-column-id="c${middle}"]`).first(),
        ).toBeVisible();
        await expect.poll(async () => (await check()).problems).toEqual([]);
        const sample = await check();
        expect(sample.headers).toBeLessThan(40);
        // The slots really moved: the far end is visible only after scrolling there.
        await expect(
            page.locator('.grid-header-cell[data-column-id="c299"]:not([style*="display: none"])'),
        ).toHaveCount(position === 1 ? 1 : 0);
    }
});

test('class callbacks combine with body and pinned renderers and release them once', async ({
    page,
}) => {
    await page.evaluate(() => {
        type Row = { id: string; amount: number };
        // Each renderer instance is tracked on its own: comparing totals would let a second
        // destroy() of one instance hide another instance that was never destroyed.
        const instances = { body: new Map<number, number>(), pinned: new Map<number, number>() };
        let nextId = 0;
        const track = (kind: 'body' | 'pinned'): (() => void) => {
            const id = nextId++;
            instances[kind].set(id, 0);
            return (): void => void instances[kind].set(id, instances[kind].get(id)! + 1);
        };
        const summary = (kind: 'body' | 'pinned'): Summary => {
            const destroys = [...instances[kind].values()];
            return {
                created: destroys.length,
                live: destroys.filter((count) => count === 0).length,
                destroyedTwice: destroys.filter((count) => count > 1).length,
            };
        };
        const grid = new window.nextGridPackage.Grid<Row>({
            container: document.querySelector<HTMLElement>('#grid')!,
            getRowId: (row): string => row.id,
            rowData: [
                { id: 'a', amount: 1 },
                { id: 'b', amount: 2 },
            ],
            pinnedRows: { top: [{ id: 'p', data: { id: 'p', amount: 3 } }] },
            columnDefs: [
                {
                    key: 'amount',
                    cellDataType: 'number',
                    cellClass: ({ data }): string => {
                        if (data.amount < 0) throw new Error('Class failed');
                        return data.amount > 1 ? 'big' : 'small';
                    },
                    cellRenderer: ({
                        formattedValue,
                        document,
                    }): { element: HTMLElement; destroy(): void } => {
                        const destroy = track('body');
                        const element = document.createElement('span');
                        element.className = 'body-renderer';
                        element.textContent = formattedValue;
                        return { element, destroy };
                    },
                    pinnedCellRenderer: ({
                        formattedValue,
                        document,
                    }): { element: HTMLElement; destroy(): void } => {
                        const destroy = track('pinned');
                        const element = document.createElement('span');
                        element.className = 'pinned-renderer';
                        element.textContent = formattedValue;
                        return { element, destroy };
                    },
                },
            ],
        });
        Object.assign(window, {
            renderers: {
                counts: (): Counts => ({ body: summary('body'), pinned: summary('pinned') }),
                fail: (): void =>
                    grid.setRowData([
                        { id: 'a', amount: -1 },
                        { id: 'b', amount: 2 },
                    ]),
                destroy: (): void => grid.destroy(),
            },
        });
    });
    const api = (name: 'counts' | 'fail' | 'destroy'): Promise<Counts | undefined> =>
        page.evaluate(
            (name) =>
                (
                    window as unknown as { renderers: Record<string, () => Counts | undefined> }
                ).renderers[name](),
            name,
        );
    const body = page.locator('.grid-body .grid-cell[data-column-id="amount"]');
    const pinned = page.locator('.grid-pinned-rows-top .grid-cell[data-column-id="amount"]');
    await expect(body.locator('.body-renderer')).toHaveCount(2);
    await expect(body.filter({ hasText: '1' })).toHaveClass(/\bsmall\b/);
    await expect(body.filter({ hasText: '2' })).toHaveClass(/\bbig\b/);
    await expect(pinned).toHaveClass(/\bbig\b/);
    await expect(pinned.locator('.pinned-renderer')).toHaveText('3');

    // A class failure on a cell whose renderer is mounted disposes that renderer and contains
    // the error in the cell; the neighbours keep their renderers and classes.
    await api('fail');
    await expect(page.locator('.grid-body .grid-cell-error')).toHaveCount(1);
    await expect(page.locator('.grid-body .grid-cell-error')).not.toHaveClass(/\b(small|big)\b/);
    await expect(body.locator('.body-renderer')).toHaveCount(1);
    await expect(body.filter({ hasText: '2' })).toHaveClass(/\bbig\b/);
    let counts = (await api('counts'))!;
    expect(counts.body.live).toBe(1);
    expect(counts.body.created).toBeGreaterThan(1);
    expect(counts.pinned.live).toBe(1);
    expect(counts.body.destroyedTwice + counts.pinned.destroyedTwice).toBe(0);

    await api('destroy');
    counts = (await api('counts'))!;
    expect(counts.body.live).toBe(0);
    expect(counts.pinned.live).toBe(0);
    expect(counts.body.destroyedTwice + counts.pinned.destroyedTwice).toBe(0);
    await expect(page.locator('.body-renderer, .pinned-renderer')).toHaveCount(0);
});
