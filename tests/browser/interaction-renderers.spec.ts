import { expect, test, type Page } from '@playwright/test';
import type { Grid } from '../../src/grid/Grid.ts';
import type { CellRendererParams, CellRendererInstance } from '../../src/index.ts';

interface Row {
    id: string;
    value: number;
}
interface Probe {
    grid: Grid<Row>;
    log: string[];
    gets: number;
    formats: number;
    update: boolean;
    fault: string;
    errors: string[];
}
async function setup(
    page: Page,
    direction: 'ltr' | 'rtl' = 'ltr',
    readOnce = false,
): Promise<void> {
    await page.goto('/interaction-grid.html');
    await page.waitForFunction(() => window.nextGridInteractionFixture?.stats.frames.length > 1);
    await page.evaluate(
        ({ direction, readOnce }) => {
            const fixture = window.nextGridInteractionFixture;
            const Constructor = fixture.grid.constructor as typeof Grid;
            fixture.grid.destroy();
            const p = {
                log: [],
                gets: 0,
                formats: 0,
                update: true,
                fault: '',
                errors: [],
            } as unknown as Probe;
            const grid = new Constructor<Row>({
                container: document.querySelector<HTMLElement>('#grid')!,
                rowData: [
                    { id: 'a', value: 3 },
                    { id: 'b', value: 1 },
                ],
                getRowId: (row): string => row.id,
                onError: (event): void => {
                    p.errors.push(event.operation ?? 'unknown');
                },
                direction,
                history: {},
                cellSelection: { mode: 'range' },
                rowSelection: { mode: 'multiple', showCheckbox: true, checkboxColId: 'value' },
                columnDefs: [
                    { key: 'id', pinned: 'start' },
                    {
                        key: 'value',
                        pinned: 'end',
                        isEditable: true,
                        isSortable: true,
                        valueGetter: ({ data }): number => {
                            p.gets++;
                            return data.value;
                        },
                        formatter: ({ value }): string => {
                            p.formats++;
                            return `#${value}`;
                        },
                        cellRenderer: (
                            params: Readonly<CellRendererParams<Row>>,
                        ): CellRendererInstance<Row> => {
                            if (p.fault === 'factory') throw new Error('factory refused');
                            const { rowId } = params;
                            const element = params.document.createElement('button');
                            element.className = 'consumer-renderer';
                            element.textContent = params.formattedValue;
                            element.dataset.rowId = rowId;
                            p.log.push(`create:${rowId}:${params.value}`);
                            let updateReads = 0;
                            const update = (next: Readonly<CellRendererParams<Row>>): boolean => {
                                p.log.push(`update:${rowId}:${next.value}`);
                                if (p.fault === 'update' || p.fault === 'updateAndDestroy')
                                    throw new Error('update refused');
                                if (p.fault === 'asyncUpdate')
                                    return Promise.reject(
                                        new Error('async update rejected'),
                                    ) as unknown as boolean;
                                if (p.update) element.textContent = next.formattedValue;
                                return p.update;
                            };
                            return {
                                element,
                                mount: (): void => {
                                    p.log.push(`mount:${rowId}:${element.isConnected}`);
                                    if (p.fault === 'mount') throw new Error('mount refused');
                                    if (p.fault === 'asyncMount')
                                        return Promise.reject(
                                            new Error('async mount rejected'),
                                        ) as unknown as void;
                                },
                                get update(): (next: Readonly<CellRendererParams<Row>>) => boolean {
                                    updateReads++;
                                    if (readOnce && updateReads > 1)
                                        throw new Error(
                                            'update getter was read outside preparation',
                                        );
                                    return update;
                                },
                                destroy: (): void => {
                                    p.log.push(`destroy:${rowId}`);
                                    if (p.fault === 'destroy' || p.fault === 'updateAndDestroy')
                                        throw new Error('destroy refused');
                                    if (p.fault === 'asyncDestroy')
                                        return Promise.reject(
                                            new Error('async destroy rejected'),
                                        ) as unknown as void;
                                },
                            };
                        },
                    },
                ],
            });
            p.grid = grid;
            Reflect.set(window, 'rendererProbe', p);
        },
        { direction, readOnce },
    );
    await expect(page.locator('.consumer-renderer')).toHaveCount(2);
}

test('renderer hook getters are captured once under preparation and never reread during update', async ({
    page,
}) => {
    await setup(page, 'ltr', true);
    await page.evaluate(() => {
        const p = Reflect.get(window, 'rendererProbe') as Probe;
        p.grid.applyCellChanges([{ cell: { row: { rowId: 'a' }, colId: 'value' }, newValue: 9 }]);
    });
    await expect(page.locator('.consumer-renderer[data-row-id="a"]')).toHaveText('#9');
    expect(
        await page.evaluate(() => (Reflect.get(window, 'rendererProbe') as Probe).errors),
    ).toEqual([]);
});

for (const fault of [
    'factory',
    'mount',
    'update',
    'updateAndDestroy',
    'asyncMount',
    'asyncUpdate',
    'asyncDestroy',
] as const) {
    test(`renderer ${fault} failure is local, deduplicated, synchronous and recoverable`, async ({
        page,
    }) => {
        const uncaught: string[] = [];
        page.on('pageerror', (error) => uncaught.push(error.message));
        await setup(page);
        await page.evaluate((fault) => {
            const p = Reflect.get(window, 'rendererProbe') as Probe;
            p.fault = fault;
            if (fault === 'factory' || fault === 'mount' || fault === 'asyncMount')
                p.grid.setRowData([
                    { id: 'a', value: 9 },
                    { id: 'b', value: 1 },
                ]);
            else if (fault === 'asyncDestroy') p.grid.setColumnVisibility('value', false);
            else
                p.grid.applyCellChanges([
                    { cell: { row: { rowId: 'a' }, colId: 'value' }, newValue: 9 },
                ]);
        }, fault);
        if (fault === 'asyncDestroy')
            await expect(page.locator('.consumer-renderer')).toHaveCount(0);
        else await expect(page.locator('.grid-cell-error').first()).toBeVisible();
        const before = await page.evaluate(
            () => (Reflect.get(window, 'rendererProbe') as Probe).errors,
        );
        expect(before.length).toBe(
            fault === 'updateAndDestroy' ||
                ['factory', 'mount', 'asyncMount', 'asyncDestroy'].includes(fault)
                ? 2
                : 1,
        );
        if (fault === 'updateAndDestroy')
            expect(before).toEqual(['rendererDestroy', 'rendererUpdate']);
        await page.evaluate(() =>
            (Reflect.get(window, 'rendererProbe') as Probe).grid.setColumnWidth('id', 160),
        );
        await page.evaluate(
            () =>
                new Promise<void>((resolve) =>
                    requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
                ),
        );
        expect(
            await page.evaluate(() => (Reflect.get(window, 'rendererProbe') as Probe).errors),
        ).toEqual(before);
        await page.evaluate(() => {
            const p = Reflect.get(window, 'rendererProbe') as Probe;
            p.fault = '';
            p.grid.setColumnVisibility('value', true);
            p.grid.refreshRows();
        });
        await expect(page.locator('.consumer-renderer')).toHaveCount(2);
        await expect(page.locator('.grid-cell-error')).toHaveCount(0);
        expect(uncaught).toEqual([]);
    });
}

test('throwing destroy and error observers do not abort remaining Grid teardown', async ({
    page,
}) => {
    await setup(page);
    const result = await page.evaluate(() => {
        const p = Reflect.get(window, 'rendererProbe') as Probe;
        p.fault = 'destroy';
        p.grid.addEventListener('error', (): never => {
            throw new Error('cleanup observer refused');
        });
        let message = '';
        try {
            p.grid.destroy();
        } catch (error) {
            message = String(error);
        }
        p.grid.destroy();
        return {
            message,
            log: p.log,
            errors: p.errors,
            nodes: document.querySelectorAll('.grid-container').length,
            renderers: Reflect.get(p.grid, 'rowRenderer').getActiveRows().size,
            pool: Reflect.get(p.grid, 'rowPool').getRowCapacity(),
        };
    });
    expect(result.message).toContain('error listener delivery failed');
    expect(result.log.filter((entry) => entry.startsWith('destroy:'))).toHaveLength(2);
    expect(result.errors).toEqual(['rendererDestroy', 'rendererDestroy']);
    expect([result.nodes, result.renderers, result.pool]).toEqual([0, 0, 0]);
});

for (const direction of ['ltr', 'rtl'] as const) {
    test(`renderer lifecycle shares pooled cells, native controls and editor overlay (${direction})`, async ({
        page,
    }) => {
        await setup(page, direction);
        const result = await page.evaluate(() => {
            const p = Reflect.get(window, 'rendererProbe') as Probe;
            const first = document.querySelector('.consumer-renderer[data-row-id="a"]');
            Reflect.set(window, 'firstRenderer', first);
            return { log: p.log, gets: p.gets, formats: p.formats };
        });
        expect(result.log).toEqual(['create:a:3', 'mount:a:true', 'create:b:1', 'mount:b:true']);
        expect(result.gets).toBe(2);
        expect(result.formats).toBe(2);
        const cell = page.locator('.grid-cell[data-column-id="value"]').first();
        await expect(cell.locator('.grid-row-checkbox')).toHaveCount(1);
        await page.evaluate(() => {
            const p = Reflect.get(window, 'rendererProbe') as Probe;
            p.grid.setColumnWidth('value', 190);
            p.grid.setFocusedCell({ row: { rowId: 'a' }, colId: 'value' });
        });
        await page.evaluate(
            () =>
                new Promise<void>((resolve) =>
                    requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
                ),
        );
        expect(
            await page.evaluate(() => (Reflect.get(window, 'rendererProbe') as Probe).log.length),
        ).toBe(4);
        await page.evaluate(() => {
            const p = Reflect.get(window, 'rendererProbe') as Probe;
            p.grid.applyCellChanges([
                { cell: { row: { rowId: 'a' }, colId: 'value' }, newValue: 9 },
            ]);
        });
        await expect(page.locator('.consumer-renderer[data-row-id="a"]')).toHaveText('#9');
        expect(
            await page.evaluate(
                () =>
                    document.querySelector('.consumer-renderer[data-row-id="a"]') ===
                    Reflect.get(window, 'firstRenderer'),
            ),
        ).toBe(true);
        await page.evaluate(() =>
            (Reflect.get(window, 'rendererProbe') as Probe).grid.startEditing({
                row: { rowId: 'a' },
                colId: 'value',
            }),
        );
        await expect(page.locator('.grid-editor input')).toBeVisible();
        await expect(page.locator('.consumer-renderer')).toHaveCount(2);
        await page.evaluate(() => {
            const p = Reflect.get(window, 'rendererProbe') as Probe;
            p.grid.cancelEditing();
            p.update = false;
            p.grid.applyCellChanges([
                { cell: { row: { rowId: 'a' }, colId: 'value' }, newValue: 7 },
            ]);
        });
        await expect(page.locator('.consumer-renderer[data-row-id="a"]')).toHaveText('#7');
        expect(
            await page.evaluate(
                () =>
                    document.querySelector('.consumer-renderer[data-row-id="a"]') ===
                    Reflect.get(window, 'firstRenderer'),
            ),
        ).toBe(false);
        await page.evaluate(() =>
            (Reflect.get(window, 'rendererProbe') as Probe).grid.setColumnVisibility(
                'value',
                false,
            ),
        );
        await expect(page.locator('.consumer-renderer')).toHaveCount(0);
        const log = await page.evaluate(() => (Reflect.get(window, 'rendererProbe') as Probe).log);
        expect(log.filter((entry) => entry === 'destroy:a')).toHaveLength(2);
        expect(log.filter((entry) => entry === 'destroy:b')).toHaveLength(1);
    });
}

test('generated structural epoch invalidates retained unchanged renderer owners', async ({
    page,
}) => {
    await setup(page);
    await page.evaluate(() => {
        const p = Reflect.get(window, 'rendererProbe') as Probe;
        const Constructor = p.grid.constructor as typeof Grid;
        p.grid.destroy();
        p.log = [];
        const grid = new Constructor<Row>({
            container: document.querySelector<HTMLElement>('#grid')!,
            rowData: [{ id: 'a', value: 1 }],
            columnDefs: [
                {
                    key: 'value',
                    cellRenderer: (params): CellRendererInstance<Row> => {
                        const element = document.createElement('span');
                        element.className = 'epoch-renderer';
                        element.dataset.epoch = params.dataEpoch;
                        element.textContent = String(params.value);
                        return {
                            element,
                            update: (): boolean => true,
                            destroy: (): void => {
                                p.log.push(`destroy:${params.value}`);
                            },
                        };
                    },
                },
            ],
        });
        p.grid = grid;
        grid.applyRowTransaction({ add: [{ id: 'b', value: 2 }] });
    });
    await expect(page.locator('.epoch-renderer')).toHaveCount(2);
    const current = await page.evaluate(() => {
        const p = Reflect.get(window, 'rendererProbe') as Probe;
        return {
            epoch: Reflect.get(p.grid, 'commandPipeline').getIdentityModel().getDataEpoch(),
            epochs: Array.from(
                document.querySelectorAll<HTMLElement>('.epoch-renderer'),
                (node) => node.dataset.epoch,
            ),
            log: p.log,
        };
    });
    expect(current.epochs).toEqual([current.epoch, current.epoch]);
    expect(current.log).toEqual(['destroy:1']);
});

test('mount cannot silently detach the captured root and leave a live empty resource', async ({
    page,
}) => {
    await setup(page);
    await page.evaluate(() => {
        const p = Reflect.get(window, 'rendererProbe') as Probe;
        const Constructor = p.grid.constructor as typeof Grid;
        p.grid.destroy();
        p.errors = [];
        p.log = [];
        p.grid = new Constructor<Row>({
            container: document.querySelector<HTMLElement>('#grid')!,
            rowData: [{ id: 'a', value: 1 }],
            onError: (event): void => {
                p.errors.push(event.operation ?? 'unknown');
            },
            columnDefs: [
                {
                    key: 'value',
                    cellRenderer: (params): CellRendererInstance<Row> => {
                        const element = params.document.createElement('span');
                        return {
                            element,
                            mount: (): void => element.remove(),
                            destroy: (): void => {
                                p.log.push('destroy');
                            },
                        };
                    },
                },
            ],
        });
    });
    await expect(page.locator('.grid-cell-error')).toHaveCount(1);
    const result = await page.evaluate(() => {
        const p = Reflect.get(window, 'rendererProbe') as Probe;
        return {
            errors: p.errors,
            log: p.log,
            owned: Reflect.get(p.grid, 'rowRenderer').rendererLifecycle.renderers.size,
        };
    });
    expect(result).toEqual({ errors: ['rendererMount'], log: ['destroy'], owned: 0 });
});

test('sort, key change and source epoch replace owners before binding their new resources', async ({
    page,
}) => {
    await setup(page);
    await page.evaluate(() =>
        (Reflect.get(window, 'rendererProbe') as Probe).grid.setSortModel([
            { colId: 'value', direction: 'asc' },
        ]),
    );
    await expect(page.locator('.grid-row[data-row-index="0"] .consumer-renderer')).toHaveAttribute(
        'data-row-id',
        'b',
    );
    expect(
        await page.evaluate(() => (Reflect.get(window, 'rendererProbe') as Probe).log.slice(4)),
    ).toEqual([
        'destroy:a',
        'create:b:1',
        'mount:b:true',
        'destroy:b',
        'create:a:3',
        'mount:a:true',
    ]);
    await page.evaluate(() =>
        (Reflect.get(window, 'rendererProbe') as Probe).grid.applyRowTransaction({
            update: [{ rowId: 'a', data: { id: 'renamed', value: 3 } }],
        }),
    );
    await expect(page.locator('.consumer-renderer[data-row-id="renamed"]')).toHaveText('#3');
    const before = await page.evaluate(
        () => (Reflect.get(window, 'rendererProbe') as Probe).log.length,
    );
    await page.evaluate(() =>
        (Reflect.get(window, 'rendererProbe') as Probe).grid.setRowData([
            { id: 'b', value: 1 },
            { id: 'renamed', value: 3 },
        ]),
    );
    await page.evaluate(
        () =>
            new Promise<void>((resolve) =>
                requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
            ),
    );
    expect(
        await page.evaluate(
            (before) =>
                (Reflect.get(window, 'rendererProbe') as Probe).log
                    .slice(before)
                    .filter((entry) => entry.startsWith('destroy:')).length,
            before,
        ),
    ).toBe(2);
});

test('million-row direct source is lazy, releases unavailable owners and reaches the scaled final row', async ({
    page,
}) => {
    await setup(page, 'rtl');
    await page.evaluate(() => {
        const p = Reflect.get(window, 'rendererProbe') as Probe;
        Reflect.set(window, 'directRendererReads', 0);
        Reflect.set(window, 'missingRendererRow', false);
        p.grid.setRowSource({
            getRowCount: (): number => 1_000_000,
            getRow: (index): Row | undefined => {
                Reflect.set(
                    window,
                    'directRendererReads',
                    Number(Reflect.get(window, 'directRendererReads')) + 1,
                );
                if (index === 0 && Reflect.get(window, 'missingRendererRow')) return undefined;
                return { id: `r${index}`, value: index };
            },
        });
    });
    await expect(page.locator('.consumer-renderer[data-row-id="r0"]')).toBeVisible();
    expect(
        await page.evaluate(() => Number(Reflect.get(window, 'directRendererReads'))),
    ).toBeLessThan(200);
    await page.evaluate(() => {
        Reflect.set(window, 'missingRendererRow', true);
        (Reflect.get(window, 'rendererProbe') as Probe).grid.refreshRows();
    });
    await expect(page.locator('.consumer-renderer[data-row-id="r0"]')).toHaveCount(0);
    expect(
        await page.evaluate(
            () =>
                (Reflect.get(window, 'rendererProbe') as Probe).log.filter(
                    (entry) => entry === 'destroy:r0',
                ).length,
        ),
    ).toBe(1);
    await page.evaluate(() =>
        (Reflect.get(window, 'rendererProbe') as Probe).grid.ensureRowVisible({
            displayIndex: 999_999,
        }),
    );
    await expect(page.locator('.consumer-renderer[data-row-id="r999999"]')).toHaveText('#999999');
    const result = await page.evaluate(() => {
        const p = Reflect.get(window, 'rendererProbe') as Probe;
        return {
            reads: Number(Reflect.get(window, 'directRendererReads')),
            live: document.querySelectorAll('.consumer-renderer').length,
            owned: Reflect.get(p.grid, 'rowRenderer').rendererLifecycle.renderers.size,
            allocated: Reflect.get(p.grid, 'rowPool').getRowCapacity(),
        };
    });
    expect(result.reads).toBeLessThan(500);
    expect(result.live).toBe(result.owned);
    expect(result.live).toBeLessThanOrEqual(result.allocated);
});

for (const mode of [
    'elementGetter',
    'connected',
    'wrongDocument',
    'missingDestroy',
    'invalidUpdate',
    'asyncFactory',
    'sharedInstance',
    'sharedRoot',
    'reentrantFactory',
    'reentrantMount',
    'reentrantUpdate',
    'reentrantDestroy',
] as const) {
    test(`renderer rejects ${mode} without breaking unrelated text cells or cleanup`, async ({
        page,
    }) => {
        const uncaught: string[] = [];
        page.on('pageerror', (error) => uncaught.push(error.message));
        await setup(page);
        await page.evaluate((mode) => {
            const p = Reflect.get(window, 'rendererProbe') as Probe;
            const Constructor = p.grid.constructor as typeof Grid;
            p.grid.destroy();
            p.log = [];
            p.errors = [];
            let shared: CellRendererInstance<Row> | undefined;
            let sharedRoot: HTMLElement | undefined;
            const grid = new Constructor<Row>({
                container: document.querySelector<HTMLElement>('#grid')!,
                onError: (event): void => {
                    p.errors.push(event.operation ?? 'unknown');
                },
                rowData: [
                    { id: 'a', value: 1 },
                    { id: 'b', value: 2 },
                ],
                getRowId: (row): string => row.id,
                columnDefs: [
                    { key: 'id' },
                    {
                        key: 'value',
                        cellRenderer: (params): CellRendererInstance<Row> => {
                            if (mode === 'asyncFactory')
                                return Promise.reject(
                                    new Error('async factory rejected'),
                                ) as unknown as CellRendererInstance<Row>;
                            if (mode === 'reentrantFactory') params.api.setRowData([]);
                            if (mode === 'sharedInstance' && shared) return shared;
                            const element =
                                mode === 'wrongDocument'
                                    ? document.implementation
                                          .createHTMLDocument()
                                          .createElement('span')
                                    : document.createElement('span');
                            element.className = 'special-renderer';
                            element.textContent = String(params.value);
                            if (mode === 'connected') document.body.appendChild(element);
                            if (mode === 'sharedRoot' && sharedRoot) {
                                sharedRoot.remove();
                                return {
                                    element: sharedRoot,
                                    destroy: (): void => {
                                        p.log.push('destroy:sharedRoot');
                                    },
                                };
                            }
                            sharedRoot = element;
                            const instance = {
                                get element(): HTMLElement {
                                    if (mode === 'elementGetter')
                                        throw new Error('element getter refused');
                                    return element;
                                },
                                mount: (): void => {
                                    if (mode === 'reentrantMount') params.api.destroy();
                                },
                                update: (): boolean => {
                                    if (mode === 'reentrantUpdate')
                                        params.api.setColumnVisibility('id', false);
                                    return true;
                                },
                                destroy: (): void => {
                                    p.log.push(`destroy:${params.rowId}`);
                                    if (mode === 'reentrantDestroy')
                                        params.api.applyCellChanges([]);
                                    if (mode === 'connected') element.remove();
                                },
                            };
                            if (mode === 'missingDestroy')
                                Reflect.set(instance, 'destroy', undefined);
                            if (mode === 'invalidUpdate') Reflect.set(instance, 'update', 1);
                            shared = instance;
                            return instance;
                        },
                    },
                ],
            });
            p.grid = grid;
        }, mode);
        await expect(
            page.locator('.grid-row[data-row-index="0"] [data-column-id="id"]'),
        ).toHaveText('a');
        await expect(
            page.locator('.grid-row[data-row-index="1"] [data-column-id="id"]'),
        ).toHaveText('b');
        if (mode === 'reentrantUpdate') {
            await expect(page.locator('.special-renderer')).toHaveCount(2);
            await page.evaluate(() =>
                (Reflect.get(window, 'rendererProbe') as Probe).grid.applyRowTransaction({
                    update: [{ rowId: 'a', data: { id: 'a', value: 9 } }],
                }),
            );
        } else if (mode === 'reentrantDestroy') {
            await expect(page.locator('.special-renderer')).toHaveCount(2);
            await page.evaluate(() =>
                (Reflect.get(window, 'rendererProbe') as Probe).grid.setColumnVisibility(
                    'value',
                    false,
                ),
            );
        }
        await expect
            .poll(() =>
                page.evaluate(() => (Reflect.get(window, 'rendererProbe') as Probe).errors.length),
            )
            .toBeGreaterThan(0);
        expect(uncaught).toEqual([]);
        const cleanup = await page.evaluate(() => {
            const p = Reflect.get(window, 'rendererProbe') as Probe;
            const rowRenderer = Reflect.get(p.grid, 'rowRenderer') as object;
            const registry = Reflect.get(
                Reflect.get(rowRenderer, 'rendererLifecycle'),
                'renderers',
            ) as Map<object, object>;
            if (!(registry instanceof Map)) throw new Error('Missing renderer ownership registry');
            p.grid.destroy();
            return {
                live: document.querySelectorAll('.grid-container').length,
                owned: registry.size,
                ownerReleased: Reflect.get(rowRenderer, 'rendererLifecycle') === null,
            };
        });
        expect(cleanup).toEqual({ live: 0, owned: 0, ownerReleased: true });
    });
}

test('missing update recreates, element getter is captured once, and plain grids keep their text-only pool', async ({
    page,
}) => {
    await setup(page);
    await page.evaluate(() => {
        const p = Reflect.get(window, 'rendererProbe') as Probe;
        const Constructor = p.grid.constructor as typeof Grid;
        p.grid.destroy();
        p.log = [];
        const grid = new Constructor<Row>({
            container: document.querySelector<HTMLElement>('#grid')!,
            getRowId: (row): string => row.id,
            rowData: [{ id: 'a', value: 1 }],
            columnDefs: [
                {
                    key: 'value',
                    cellRenderer: (params): CellRendererInstance<Row> => {
                        const element = document.createElement('span');
                        element.className = 'no-update-renderer';
                        element.textContent = String(params.value);
                        let reads = 0;
                        return {
                            get element(): HTMLElement {
                                reads++;
                                if (reads !== 1) throw new Error('Root getter read twice');
                                return element;
                            },
                            destroy: (): void => {
                                p.log.push(`destroy:${params.value}`);
                            },
                        };
                    },
                },
            ],
        });
        p.grid = grid;
        Reflect.set(window, 'noUpdateRoot', document.querySelector('.no-update-renderer'));
        grid.applyRowTransaction({ update: [{ rowId: 'a', data: { id: 'a', value: 2 } }] });
    });
    await expect(page.locator('.no-update-renderer')).toHaveText('2');
    expect(
        await page.evaluate(
            () =>
                document.querySelector('.no-update-renderer') ===
                Reflect.get(window, 'noUpdateRoot'),
        ),
    ).toBe(false);
    expect(await page.evaluate(() => (Reflect.get(window, 'rendererProbe') as Probe).log)).toEqual([
        'destroy:1',
    ]);
    const plain = await page.evaluate(() => {
        const p = Reflect.get(window, 'rendererProbe') as Probe;
        const Constructor = p.grid.constructor as typeof Grid;
        p.grid.destroy();
        p.grid = new Constructor<Row>({
            container: document.querySelector<HTMLElement>('#grid')!,
            rowData: [{ id: 'plain', value: 2 }],
            columnDefs: [{ key: 'value' }],
        });
        return {
            content: document.querySelector('.grid-cell[data-column-id="value"]')?.textContent,
            hosts: document.querySelectorAll('.grid-cell-content').length,
            registry: Reflect.get(p.grid, 'rowRenderer').rendererLifecycle,
        };
    });
    expect(plain).toEqual({ content: '2', hosts: 0, registry: null });
});

for (const mode of ['instance', 'root'] as const) {
    test(`disposed renderer ${mode} cannot be revived or destroyed twice`, async ({ page }) => {
        await setup(page);
        await page.evaluate((mode) => {
            const p = Reflect.get(window, 'rendererProbe') as Probe;
            const Constructor = p.grid.constructor as typeof Grid;
            p.grid.destroy();
            p.log = [];
            p.errors = [];
            const root = document.createElement('span');
            const first = {
                element: root,
                destroy: (): void => {
                    p.log.push('destroy:first');
                },
            };
            let calls = 0;
            const grid = new Constructor<Row>({
                container: document.querySelector<HTMLElement>('#grid')!,
                getRowId: (row): string => row.id,
                rowData: [{ id: 'a', value: 1 }],
                onError: (event): void => {
                    p.errors.push(event.operation ?? 'unknown');
                },
                columnDefs: [
                    {
                        key: 'value',
                        cellRenderer: (): CellRendererInstance<Row> => {
                            calls++;
                            return calls === 1 || mode === 'instance'
                                ? first
                                : {
                                      element: root,
                                      destroy: (): void => {
                                          p.log.push('destroy:replacement');
                                      },
                                  };
                        },
                    },
                ],
            });
            p.grid = grid;
            grid.applyRowTransaction({ update: [{ rowId: 'a', data: { id: 'a', value: 2 } }] });
        }, mode);
        await expect(page.locator('.grid-cell-error')).toBeVisible();
        const result = await page.evaluate(() => {
            const p = Reflect.get(window, 'rendererProbe') as Probe;
            p.grid.destroy();
            return { log: p.log, errors: p.errors };
        });
        expect(result.log).toEqual(
            mode === 'instance' ? ['destroy:first'] : ['destroy:first', 'destroy:replacement'],
        );
        expect(result.errors).toEqual(['rendererFactory']);
    });
}

test('throwing native property getters are contained for both custom and ordinary text cells', async ({
    page,
}) => {
    await setup(page);
    await page.evaluate(() => {
        const p = Reflect.get(window, 'rendererProbe') as Probe;
        const Constructor = p.grid.constructor as typeof Grid;
        p.grid.destroy();
        p.errors = [];
        p.grid = new Constructor<Row>({
            container: document.querySelector<HTMLElement>('#grid')!,
            rowData: [
                {
                    id: 'bad',
                    get value(): number {
                        throw new Error('property refused');
                    },
                },
                { id: 'good', value: 3 },
            ],
            onError: (event): void => {
                p.errors.push(event.operation ?? 'unknown');
            },
            columnDefs: [
                { key: 'value', colId: 'text' },
                {
                    key: 'value',
                    colId: 'custom',
                    cellRenderer: (params): CellRendererInstance<Row> => {
                        const element = document.createElement('span');
                        element.className = 'getter-renderer';
                        element.textContent = params.formattedValue;
                        return { element, destroy: (): void => {} };
                    },
                },
            ],
        });
    });
    await expect(page.locator('.grid-cell-error')).toHaveCount(2);
    await expect(page.locator('.getter-renderer')).toHaveText('3');
    await expect(page.locator('.grid-row[data-row-index="1"] [data-column-id="text"]')).toHaveText(
        '3',
    );
    expect(
        await page.evaluate(() => (Reflect.get(window, 'rendererProbe') as Probe).errors),
    ).toEqual(['valueGetter', 'valueGetter']);
});

test('consumer native button activation is not a row-selection or grid keyboard command', async ({
    page,
}) => {
    await setup(page);
    const button = page.locator('.consumer-renderer[data-row-id="a"]');
    await button.evaluate((element) => {
        Reflect.set(window, 'rendererClicks', []);
        element.addEventListener('click', (event) => {
            (Reflect.get(window, 'rendererClicks') as boolean[]).push(event.defaultPrevented);
        });
    });
    await button.click();
    await button.focus();
    await page.keyboard.press('Space');
    expect(await page.evaluate(() => Reflect.get(window, 'rendererClicks'))).toEqual([
        false,
        false,
    ]);
    expect(
        await page.evaluate(() => {
            const selection = (
                Reflect.get(window, 'rendererProbe') as Probe
            ).grid.getSelectionState();
            if (selection.version === 3) throw new Error('Expected source selection');
            return selection.rowIds;
        }),
    ).toEqual([]);
    await expect(button).toHaveText('#3');
});

test('a rendered element with a percentage width fills its cell', async ({ page }) => {
    await page.goto('/interaction-grid.html');
    await page.waitForFunction(() => window.nextGridInteractionFixture?.stats.frames.length > 1);
    const sizes = await page.evaluate(async () => {
        const fixture = window.nextGridInteractionFixture;
        const Constructor = fixture.grid.constructor as typeof Grid;
        fixture.grid.destroy();
        const grid = new Constructor<Row>({
            container: document.querySelector<HTMLElement>('#grid')!,
            rowData: [{ id: 'a', value: 40 }],
            getRowId: (row): string => row.id,
            columnDefs: [
                {
                    key: 'value',
                    width: 200,
                    cellRenderer: (params): CellRendererInstance<Row> => {
                        const bar = params.document.createElement('div');
                        bar.className = 'percent-bar';
                        bar.style.cssText = 'width: 100%; height: 6px;';
                        return { element: bar, destroy: () => bar.remove() };
                    },
                },
            ],
        });
        Reflect.set(window, 'percentGrid', grid);
        await new Promise((resolve) => requestAnimationFrame(() => resolve(null)));
        const bar = document.querySelector<HTMLElement>('.percent-bar')!;
        const cell = bar.closest<HTMLElement>('.grid-cell')!;
        const style = getComputedStyle(cell);
        return {
            bar: bar.getBoundingClientRect().width,
            inner:
                cell.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight),
        };
    });
    // Without a stretched content box the percentage resolves against nothing and gives 0.
    expect(sizes.inner).toBeGreaterThan(100);
    expect(sizes.bar).toBeCloseTo(sizes.inner, 0);
});

test('history replay updates the same custom owner from accepted raw values', async ({ page }) => {
    await setup(page);
    await page.evaluate(() => {
        const p = Reflect.get(window, 'rendererProbe') as Probe;
        Reflect.set(
            window,
            'historyRendererRoot',
            document.querySelector('.consumer-renderer[data-row-id="a"]'),
        );
        p.grid.applyCellChanges([{ cell: { row: { rowId: 'a' }, colId: 'value' }, newValue: 9 }]);
    });
    await expect(page.locator('.consumer-renderer[data-row-id="a"]')).toHaveText('#9');
    await page.locator('.grid-interaction-root').focus();
    await page.keyboard.press('Control+z');
    await expect(page.locator('.consumer-renderer[data-row-id="a"]')).toHaveText('#3');
    await page.keyboard.press('Control+Shift+z');
    await expect(page.locator('.consumer-renderer[data-row-id="a"]')).toHaveText('#9');
    expect(
        await page.evaluate(
            () =>
                document.querySelector('.consumer-renderer[data-row-id="a"]') ===
                Reflect.get(window, 'historyRendererRoot'),
        ),
    ).toBe(true);
});

for (const direction of ['ltr', 'rtl'] as const) {
    test(`renderer registry stays bounded across lazy million x 1000 column recycling (${direction})`, async ({
        page,
    }) => {
        await setup(page);
        const initial = await page.evaluate((direction) => {
            const p = Reflect.get(window, 'rendererProbe') as Probe;
            const Constructor = p.grid.constructor as typeof Grid;
            p.grid.destroy();
            const stats = { created: 0, destroyed: 0, reads: 0 };
            const grid = new Constructor<Row>({
                container: document.querySelector<HTMLElement>('#grid')!,
                direction,
                rowHeight: 41,
                rowSource: {
                    getRowCount: (): number => 1_000_000,
                    getRow: (index): Row => {
                        stats.reads++;
                        return { id: `r${index}`, value: index };
                    },
                },
                defaultColDef: {
                    cellRenderer: (params): CellRendererInstance<Row> => {
                        stats.created++;
                        const element = document.createElement('span');
                        element.className = 'stress-renderer';
                        element.textContent = params.formattedValue;
                        return {
                            element,
                            destroy: (): void => {
                                stats.destroyed++;
                            },
                        };
                    },
                },
                columnDefs: Array.from({ length: 1000 }, (_, index) => ({
                    colId: `v${index}`,
                    width: 150,
                    pinned:
                        index === 0 ? ('start' as const) : index === 999 ? ('end' as const) : null,
                    valueGetter: ({ data }: { data: Row }): number => data.value + index,
                })),
            });
            Reflect.set(window, 'rendererStress', { grid, stats });
            return Reflect.get(grid, 'rowPool').getAllocatedCellCount();
        }, direction);
        await expect(page.locator('.stress-renderer').first()).toBeVisible();
        await page.evaluate(() => {
            const p = Reflect.get(window, 'rendererStress') as { grid: Grid<Row> };
            p.grid.ensureColumnVisible('v998');
            p.grid.ensureRowVisible({ displayIndex: 999_999 });
        });
        await expect(
            page.locator(
                '.grid-row[data-row-index="999999"] [data-column-id="v998"] .stress-renderer',
            ),
        ).toHaveText('1000997');
        const final = await page.evaluate(() => {
            const p = Reflect.get(window, 'rendererStress') as {
                grid: Grid<Row>;
                stats: { created: number; destroyed: number; reads: number };
            };
            const live = document.querySelectorAll('.stress-renderer').length;
            const allocated = Reflect.get(p.grid, 'rowPool').getAllocatedCellCount();
            const rowRenderer = Reflect.get(p.grid, 'rowRenderer') as object;
            const registry = Reflect.get(
                Reflect.get(rowRenderer, 'rendererLifecycle'),
                'renderers',
            ) as Map<object, object>;
            if (!(registry instanceof Map)) throw new Error('Missing renderer ownership registry');
            const owned = registry.size;
            const counts = { ...p.stats };
            p.grid.destroy();
            return {
                live,
                allocated,
                owned,
                counts,
                final: { ...p.stats },
                remaining: registry.size,
                ownerReleased: Reflect.get(rowRenderer, 'rendererLifecycle') === null,
            };
        });
        expect(final.live).toBe(final.owned);
        expect(final.live).toBe(final.counts.created - final.counts.destroyed);
        expect(final.live).toBeLessThanOrEqual(final.allocated);
        expect(final.allocated).toBe(initial);
        expect(final.counts.reads).toBeLessThan(500);
        expect(final.final.created).toBe(final.final.destroyed);
        expect(final.remaining).toBe(0);
        expect(final.ownerReleased).toBe(true);
    });
}
