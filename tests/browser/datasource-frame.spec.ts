import { expect, test as base, type Page } from '@playwright/test';
import type { Grid } from '../../src/grid/Grid';
import type { GridCommandPipeline, GridCommandVersions } from '../../src/grid/GridCommandPipeline';
import type { ViewportRowModel } from '../../src/model/ViewportRowModel';
import type { GridSelectionController } from '../../src/grid/GridSelectionController';
import type { ViewportConsumer, ViewportRowsRequest, ViewportSubscription } from '../../src/types';

const test = base.extend<{ selectionEnabled: boolean }>({
    selectionEnabled: [false, { option: true }],
});

interface Row {
    id: string;
    value: number;
}
interface Runtime {
    grid: Grid<Row>;
    pipeline: GridCommandPipeline<Row>;
    push(value: number, count?: number): void;
    failPreparation: boolean;
    failIdentity: boolean;
    failWrites: number;
    metrics: { prepareCalls: number; widthWrites: number; connects: number; disconnects: number };
    errors: string[];
    events: number[];
    destroy(): void;
}
interface Snapshot {
    metrics: Runtime['metrics'];
    errors: string[];
    events: number[];
    versions: Readonly<GridCommandVersions>;
    pending: number | null;
}
async function snapshot(page: Page): Promise<Snapshot> {
    return page.evaluate(() => {
        const runtime = Reflect.get(window, 'datasourceRecovery') as Runtime;
        return {
            metrics: { ...runtime.metrics },
            errors: [...runtime.errors],
            events: [...runtime.events],
            versions: runtime.pipeline.getVersions(),
            pending: (
                runtime.pipeline.getRowModel() as ViewportRowModel<Row>
            ).getPendingDatasourceRevision(),
        };
    });
}
const value = (page: Page): ReturnType<Page['locator']> =>
    page.locator('.grid-row[data-row-index="0"] [data-column-id="value"]');

test.beforeEach(async ({ page, selectionEnabled }) => {
    await page.goto('/column-engine.html');
    await expect(page.locator('.grid-cell:visible').first()).toBeVisible();
    await page.evaluate(async (selectionEnabled) => {
        const ProductionGrid = window.nextGridColumnFixture.grid.constructor as typeof Grid;
        window.nextGridColumnFixture.grid.destroy();
        const host = document.querySelector<HTMLElement>('#grid')!;
        Object.assign(host.style, { width: '600px', height: '360px' });
        let consumer: Readonly<ViewportConsumer<Row>> | undefined;
        let request: Readonly<ViewportRowsRequest> | undefined;
        let version = 0;
        let latestValue = 1;
        let latestCount = 200;
        let failIdentity = false;
        const metrics = { prepareCalls: 0, widthWrites: 0, connects: 0, disconnects: 0 };
        const errors: string[] = [];
        const events: number[] = [];
        const push = (next: number, count = latestCount): void => {
            latestValue = next;
            latestCount = count;
            if (!consumer || !request) throw new Error('No viewport consumer');
            consumer.push({
                generation: request.generation,
                version: ++version,
                startRow: request.firstRow,
                rows: Array.from(
                    {
                        length: Math.max(
                            0,
                            Math.min(request.lastRow + 1, count) - request.firstRow,
                        ),
                    },
                    (_, i) => {
                        const id = `${failIdentity ? 'replacement:' : ''}${request!.firstRow + i}`;
                        return { id, value: next };
                    },
                ),
                rowCount: { kind: 'known', count },
            });
        };
        const grid = new ProductionGrid<Row>({
            container: host,
            columnDefs: [
                { key: 'id', width: 80, pinned: 'start' },
                { key: 'value', width: 1000 },
                { key: 'id', colId: 'tail', width: 80, pinned: 'end' },
            ],
            getRowId: (row): string => row.id,
            cellSelection: selectionEnabled ? { mode: 'range' } : false,
            rowModelType: 'viewport',
            viewportOptions: { initialRowCount: { kind: 'known', count: 200 } },
            viewportDatasource: {
                connect: (next): ViewportSubscription => {
                    connects();
                    consumer = next;
                    return {
                        setViewport: (nextRequest): void => {
                            request = nextRequest;
                            push(latestValue);
                        },
                        destroy: (): void => {
                            metrics.disconnects++;
                        },
                    };
                },
            },
            onError: (event): void => {
                errors.push(event.message);
            },
            onDatasourceChanged: (event): void => {
                events.push(event.transactionVersion);
            },
        });
        function connects(): void {
            metrics.connects++;
        }
        await new Promise<void>((resolve) =>
            requestAnimationFrame(() =>
                requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
            ),
        );
        const frameCoordinator = Reflect.get(grid, 'frameCoordinator') as object;
        const originalPrepare = Reflect.get(frameCoordinator, 'preparePresentation') as (
            candidate: unknown,
        ) => () => void;
        const bodyContent = host.querySelector<HTMLElement>('.grid-body-content')!;
        const pipeline = Reflect.get(grid, 'commandPipeline') as GridCommandPipeline<Row>;
        const rows = pipeline.getRowModel() as ViewportRowModel<Row>;
        const acceptedId = rows.getAcceptedRowId.bind(rows);
        // Fail the real reconciliation participant after the store accepted valid row IDs.
        rows.getAcceptedRowId = (index): string | undefined =>
            failIdentity ? undefined : acceptedId(index);
        const descriptor = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight')!;
        const runtime: Runtime = {
            grid,
            pipeline: Reflect.get(grid, 'commandPipeline') as GridCommandPipeline<Row>,
            push,
            failPreparation: false,
            get failIdentity(): boolean {
                return failIdentity;
            },
            set failIdentity(value: boolean) {
                failIdentity = value;
            },
            failWrites: 0,
            metrics,
            errors,
            events,
            destroy(): void {
                Object.defineProperty(HTMLElement.prototype, 'offsetHeight', descriptor);
                Reflect.deleteProperty(bodyContent, 'style');
                Reflect.deleteProperty(frameCoordinator, 'preparePresentation');
                rows.getAcceptedRowId = acceptedId;
                grid.destroy();
                Reflect.deleteProperty(window, 'datasourceRecovery');
            },
        };
        Reflect.set(frameCoordinator, 'preparePresentation', (candidate: unknown): (() => void) => {
            metrics.prepareCalls++;
            return Reflect.apply(originalPrepare, frameCoordinator, [candidate]) as () => void;
        });
        Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
            ...descriptor,
            get(this: HTMLElement): number {
                if (runtime.failPreparation && this.closest('[data-grid-presentation-probe]'))
                    throw new Error('Future geometry read failed');
                return descriptor.get!.call(this) as number;
            },
        });
        Object.defineProperty(bodyContent, 'style', {
            configurable: true,
            value: new Proxy(bodyContent.style, {
                get(target, property): unknown {
                    const result: unknown = Reflect.get(target, property, target);
                    return typeof result === 'function' ? result.bind(target) : result;
                },
                set(target, property, next: unknown): boolean {
                    if (property === 'width') {
                        metrics.widthWrites++;
                        if (runtime.failWrites > 0) {
                            runtime.failWrites--;
                            throw new Error('Native canvas width write failed');
                        }
                    }
                    return Reflect.set(target, property, next, target);
                },
            }),
        });
        Reflect.set(window, 'datasourceRecovery', runtime);
    }, selectionEnabled);
    await expect(value(page)).toHaveText('1');
});
test.afterEach(async ({ page }) => {
    await page.evaluate(() =>
        (Reflect.get(window, 'datasourceRecovery') as Runtime | undefined)?.destroy(),
    );
});

test('failed future geometry keeps revision pending and retries only after changed layout inputs', async ({
    page,
}) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    const before = await snapshot(page);
    await page.evaluate(() => {
        const r = Reflect.get(window, 'datasourceRecovery') as Runtime;
        r.failPreparation = true;
        r.push(2, 150);
    });
    await expect.poll(async () => (await snapshot(page)).metrics.prepareCalls).toBe(1);
    const failed = await snapshot(page);
    expect(failed.errors).toHaveLength(1);
    expect(failed.pending).not.toBeNull();
    expect(failed.versions.modelVersion).toBe(before.versions.modelVersion);
    expect(failed.events).toEqual(before.events);
    for (const left of [40, 80, 120]) {
        await page.locator('.grid-body-viewport').evaluate((node, left) => {
            node.scrollLeft = left;
        }, left);
        await page.waitForTimeout(40);
    }
    expect((await snapshot(page)).metrics.prepareCalls).toBe(1);
    await page.evaluate(() => {
        (Reflect.get(window, 'datasourceRecovery') as Runtime).failPreparation = false;
        document.querySelector<HTMLElement>('#grid')!.style.width = '640px';
    });
    await expect(value(page)).toHaveText('2');
    const recovered = await snapshot(page);
    expect(recovered.pending).toBeNull();
    expect(recovered.versions.modelVersion).toBe(before.versions.modelVersion + 1);
    expect(recovered.events).toHaveLength(before.events.length + 1);
    expect(pageErrors).toEqual([]);
});

test('failed root count write retries during bounded presentation repair', async ({ page }) => {
    const before = await snapshot(page);
    const result = await page.evaluate(async () => {
        const runtime = Reflect.get(window, 'datasourceRecovery') as Runtime;
        const root = document.querySelector<HTMLElement>('#grid .grid-interaction-root')!;
        const original = root.setAttribute;
        let attempts = 0;
        root.setAttribute = function (name: string, value: string): void {
            if (name === 'aria-rowcount' && ++attempts === 1)
                throw new Error('Injected root count write failure');
            original.call(this, name, value);
        };
        try {
            runtime.push(2, 150);
            await new Promise<void>((resolve) => {
                let remaining = 5;
                const next = (): void => {
                    if (--remaining === 0) resolve();
                    else requestAnimationFrame(next);
                };
                requestAnimationFrame(next);
            });
            return { attempts, rowCount: root.getAttribute('aria-rowcount') };
        } finally {
            root.setAttribute = original;
        }
    });
    expect(result).toEqual({ attempts: 2, rowCount: '151' });
    const after = await snapshot(page);
    expect(after.errors).toHaveLength(1);
    expect(after.pending).toBeNull();
    expect(after.events).toHaveLength(before.events.length + 1);
    expect(after.versions.modelVersion).toBe(before.versions.modelVersion + 1);
});

test('one partial native presentation failure repairs without replaying the data mutation', async ({
    page,
}) => {
    const before = await snapshot(page);
    await page.evaluate(() => {
        const r = Reflect.get(window, 'datasourceRecovery') as Runtime;
        r.failWrites = 1;
        r.push(2, 150);
    });
    await expect(value(page)).toHaveText('2');
    const after = await snapshot(page);
    expect(after.metrics.widthWrites).toBe(2);
    expect(after.errors).toHaveLength(1);
    expect(after.pending).toBeNull();
    expect(after.events).toHaveLength(before.events.length + 1);
    expect(after.versions.modelVersion).toBe(before.versions.modelVersion + 1);
    expect(await page.locator('.grid-body-viewport').evaluate((node) => node.scrollHeight)).toBe(
        150 * 26,
    );
});

test('changed native viewport geometry retries a failed preparation without resizing the host', async ({
    page,
}) => {
    const before = await snapshot(page);
    await page.evaluate(() => {
        const r = Reflect.get(window, 'datasourceRecovery') as Runtime;
        r.failPreparation = true;
        r.push(2, 150);
    });
    await expect.poll(async () => (await snapshot(page)).errors.length).toBe(1);
    const hostWidth = await page.locator('#grid').evaluate((node) => node.clientWidth);
    await page.evaluate(() => {
        (Reflect.get(window, 'datasourceRecovery') as Runtime).failPreparation = false;
        const style = document.createElement('style');
        style.textContent = '.grid-container { border-left-width: 5px !important; }';
        document.head.appendChild(style);
    });
    await expect(value(page)).toHaveText('2');
    expect(await page.locator('#grid').evaluate((node) => node.clientWidth)).toBe(hostWidth);
    const after = await snapshot(page);
    expect(after.pending).toBeNull();
    expect(after.events).toHaveLength(before.events.length + 1);
    expect(after.versions.modelVersion).toBe(before.versions.modelVersion + 1);
});

test('a second native failure stops retries and an explicit refresh recovers the latest stream', async ({
    page,
}) => {
    const before = await snapshot(page);
    await page.evaluate(() => {
        const r = Reflect.get(window, 'datasourceRecovery') as Runtime;
        r.failWrites = 2;
        r.push(2, 150);
    });
    await expect.poll(async () => (await snapshot(page)).errors.length).toBe(2);
    const failed = await snapshot(page);
    expect(failed.metrics.widthWrites).toBe(2);
    expect(failed.pending).not.toBeNull();
    expect(failed.events).toHaveLength(before.events.length + 1);
    expect(failed.versions.modelVersion).toBe(before.versions.modelVersion + 1);
    await page.evaluate(() => (Reflect.get(window, 'datasourceRecovery') as Runtime).push(3, 150));
    for (const left of [40, 80, 120]) {
        await page.locator('.grid-body-viewport').evaluate((node, left) => {
            node.scrollLeft = left;
        }, left);
        await page.waitForTimeout(40);
    }
    expect((await snapshot(page)).metrics.widthWrites).toBe(2);
    await page.evaluate(() =>
        (Reflect.get(window, 'datasourceRecovery') as Runtime).grid.refreshRows(),
    );
    await expect(value(page)).toHaveText('3');
    const recovered = await snapshot(page);
    expect(recovered.pending).toBeNull();
    expect(recovered.metrics.connects).toBe(2);
    expect(recovered.metrics.disconnects).toBe(1);
});

test('a newer stream revision during repair is accepted once instead of replaying old metadata', async ({
    page,
}) => {
    const before = await snapshot(page);
    await page.evaluate(() => {
        const r = Reflect.get(window, 'datasourceRecovery') as Runtime;
        r.grid.addEventListener('error', () => r.push(3, 140));
        r.failWrites = 1;
        r.push(2, 150);
    });
    await expect(value(page)).toHaveText('3');
    const after = await snapshot(page);
    expect(after.errors).toHaveLength(1);
    expect(after.pending).toBeNull();
    expect(after.events).toHaveLength(before.events.length + 2);
    expect(after.versions.modelVersion).toBe(before.versions.modelVersion + 2);
    expect(after.metrics.widthWrites).toBe(2);
});

test('an API presentation failure repairs accepted columns without repeating the column event', async ({
    page,
}) => {
    const before = await snapshot(page);
    const result = await page.evaluate(() => {
        const r = Reflect.get(window, 'datasourceRecovery') as Runtime;
        const events: number[] = [];
        r.grid.addEventListener('columnStateChanged', (event) =>
            events.push(event.transactionVersion),
        );
        r.failWrites = 1;
        r.grid.setColumnWidth('value', 1100);
        return {
            width: r.grid.getColumnState().columns.find((column) => column.colId === 'value')!
                .width,
            events,
        };
    });
    expect(result.width).toBe(1100);
    expect(result.events).toHaveLength(1);
    await expect.poll(async () => (await snapshot(page)).metrics.widthWrites).toBe(2);
    const after = await snapshot(page);
    expect(after.errors).toHaveLength(1);
    expect(after.versions.transactionVersion).toBe(before.versions.transactionVersion + 1);
    expect(after.versions.modelVersion).toBe(before.versions.modelVersion);
});

test('identity reconciliation failure stays pending and emits one error until a newer stream repairs it', async ({
    page,
}) => {
    await page.evaluate(() => {
        const r = Reflect.get(window, 'datasourceRecovery') as Runtime;
        r.grid.setFocusedCell({ row: { rowId: '0' }, colId: 'value' });
    });
    const before = await snapshot(page);
    await page.evaluate(() => {
        const r = Reflect.get(window, 'datasourceRecovery') as Runtime;
        r.failIdentity = true;
        r.push(2);
    });
    await expect.poll(async () => (await snapshot(page)).errors.length).toBeGreaterThan(0);
    const failed = await snapshot(page);
    expect(failed.errors).toHaveLength(1);
    expect(failed.pending).not.toBeNull();
    expect(failed.versions.modelVersion).toBe(before.versions.modelVersion);
    expect(failed.events).toEqual(before.events);
    await page.locator('.grid-body-viewport').evaluate((node) => {
        node.scrollLeft = 40;
    });
    await page.waitForTimeout(60);
    expect((await snapshot(page)).errors).toHaveLength(1);
    await page.evaluate(() => {
        const r = Reflect.get(window, 'datasourceRecovery') as Runtime;
        r.failIdentity = false;
        r.push(3);
    });
    await expect(value(page)).toHaveText('3');
    const after = await snapshot(page);
    expect(after.pending).toBeNull();
    expect(after.events).toHaveLength(before.events.length + 1);
    expect(after.versions.modelVersion).toBe(before.versions.modelVersion + 1);
});

test('a throwing accepted-event listener cannot repeat metadata or prevent presentation repair', async ({
    page,
}) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    const before = await snapshot(page);
    await page.evaluate(() => {
        const r = Reflect.get(window, 'datasourceRecovery') as Runtime;
        r.grid.addEventListener('datasourceChanged', () => {
            throw new Error('Application listener failed');
        });
        r.failWrites = 1;
        r.push(2, 150);
    });
    await expect(value(page)).toHaveText('2');
    const after = await snapshot(page);
    expect(after.pending).toBeNull();
    expect(after.metrics.widthWrites).toBe(2);
    expect(after.events).toHaveLength(before.events.length + 1);
    expect(after.errors).toEqual(['Native canvas width write failed']);
    expect(pageErrors).toHaveLength(1);
    expect(after.versions.modelVersion).toBe(before.versions.modelVersion + 1);
});

test('diagnostic callback failure after binding acknowledges data without presentation retry', async ({
    page,
}) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    const before = await snapshot(page);
    await page.evaluate(() => {
        const r = Reflect.get(window, 'datasourceRecovery') as Runtime;
        Reflect.set(r.grid, 'diagnostics', {
            onFrame: (): void => {
                throw new Error('Diagnostic listener failed');
            },
        });
        r.push(2, 150);
    });
    await expect(value(page)).toHaveText('2');
    const after = await snapshot(page);
    expect(after.pending).toBeNull();
    expect(after.metrics.widthWrites).toBe(1);
    expect(after.events).toHaveLength(before.events.length + 1);
    expect(after.errors).toEqual([]);
    expect(pageErrors).toEqual(['Diagnostic listener failed']);
    await page.evaluate(() =>
        Reflect.set(
            (Reflect.get(window, 'datasourceRecovery') as Runtime).grid,
            'diagnostics',
            undefined,
        ),
    );
});

test('destroy cancels queued presentation repair and retires the stream consumer', async ({
    page,
}) => {
    await page.evaluate(() => {
        const r = Reflect.get(window, 'datasourceRecovery') as Runtime;
        r.grid.addEventListener('error', () => queueMicrotask(() => r.grid.destroy()));
        r.failWrites = 1;
        r.push(2, 150);
    });
    await expect(page.locator('.grid-container')).toHaveCount(0);
    await page.evaluate(() => (Reflect.get(window, 'datasourceRecovery') as Runtime).push(3, 140));
    await page.waitForTimeout(80);
    const after = await page.evaluate(() => {
        const r = Reflect.get(window, 'datasourceRecovery') as Runtime;
        return { metrics: r.metrics, errors: r.errors };
    });
    expect(after.metrics.widthWrites).toBe(1);
    expect(after.metrics.disconnects).toBe(1);
    expect(after.errors).toHaveLength(1);
});

test.describe('released selection with a simultaneous stream update', () => {
    test.use({ selectionEnabled: true });
    for (const diagnosticFailure of [false, true]) {
        test(`a mid-frame accepted command retains its repair debt (diagnostic failure: ${diagnosticFailure})`, async ({
            page,
        }) => {
            const pageErrors: string[] = [];
            page.on('pageerror', (error) => pageErrors.push(error.message));
            const viewport = await page.locator('.grid-body-viewport').boundingBox();
            if (!viewport) throw new Error('Missing native viewport');
            await page.mouse.move(viewport.x + 150, viewport.y + 13);
            await page.mouse.down();
            await page.mouse.move(viewport.x + 150, viewport.y + 4 * 26 + 13, { steps: 4 });
            expect((await snapshot(page)).pending).toBeNull();
            const previousCanvasWidth = await page
                .locator('.grid-body-content')
                .evaluate((node) => Number.parseFloat((node as HTMLElement).style.width));
            await page.evaluate((diagnosticFailure) => {
                const r = Reflect.get(window, 'datasourceRecovery') as Runtime;
                const controller = Reflect.get(
                    r.grid,
                    'selectionController',
                ) as GridSelectionController;
                const advance = controller.advance.bind(controller);
                let pending = true;
                controller.advance = (...args): void => {
                    advance(...args);
                    if (!pending) return;
                    pending = false;
                    r.failWrites = 1;
                    r.grid.setColumnWidth('value', 1100);
                };
                if (diagnosticFailure) {
                    Reflect.set(r.grid, 'diagnostics', {
                        onFrame: (): void => {
                            Reflect.set(r.grid, 'diagnostics', undefined);
                            throw new Error('Independent diagnostic failure');
                        },
                    });
                }
            }, diagnosticFailure);
            await page.mouse.move(viewport.x + 150, viewport.y + 5 * 26 + 13);
            await expect.poll(async () => (await snapshot(page)).metrics.widthWrites).toBe(2);
            const after = await snapshot(page);
            expect(after.errors).toEqual(['Native canvas width write failed']);
            expect(pageErrors).toEqual(diagnosticFailure ? ['Independent diagnostic failure'] : []);
            expect(
                await page
                    .locator('.grid-body-content')
                    .evaluate((node) => (node as HTMLElement).style.width),
            ).toBe(`${previousCanvasWidth + 100}px`);
            await page.mouse.up();
        });
    }
    test('preparation failure stops an active input continuation instead of recurring blocked frames', async ({
        page,
    }) => {
        const viewport = await page.locator('.grid-body-viewport').boundingBox();
        if (!viewport) throw new Error('Missing native viewport');
        await page.mouse.move(viewport.x + 150, viewport.y + 13);
        await page.mouse.down();
        await page.mouse.move(viewport.x + 150, viewport.y + viewport.height + 20, { steps: 4 });
        await expect
            .poll(() =>
                page.evaluate(() => {
                    const r = Reflect.get(window, 'datasourceRecovery') as Runtime;
                    return (
                        Reflect.get(r.grid, 'selectionController') as GridSelectionController
                    ).needsFrame();
                }),
            )
            .toBe(true);
        await page.evaluate(() => {
            const r = Reflect.get(window, 'datasourceRecovery') as Runtime;
            const frames = { calls: 0 };
            const frameCoordinator = Reflect.get(r.grid, 'frameCoordinator') as object;
            const render = Reflect.get(frameCoordinator, 'renderFrame') as (
                ...args: unknown[]
            ) => void;
            Reflect.set(frameCoordinator, 'renderFrame', (...args: unknown[]) => {
                frames.calls++;
                Reflect.apply(render, frameCoordinator, args);
            });
            Reflect.set(window, 'blockedFrameCalls', frames);
            r.failPreparation = true;
            r.push(2, 150);
        });
        await expect.poll(async () => (await snapshot(page)).errors.length).toBe(1);
        expect(
            await page.evaluate(() => {
                const r = Reflect.get(window, 'datasourceRecovery') as Runtime;
                return (
                    Reflect.get(r.grid, 'selectionController') as GridSelectionController
                ).isActive();
            }),
        ).toBe(false);
        const counts = await page.evaluate(async () => {
            const wait = async (frames: number): Promise<void> => {
                for (let n = 0; n < frames; n++)
                    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
            };
            await wait(4);
            const before = (Reflect.get(window, 'blockedFrameCalls') as { calls: number }).calls;
            await wait(10);
            return {
                before,
                after: (Reflect.get(window, 'blockedFrameCalls') as { calls: number }).calls,
            };
        });
        expect(counts.after).toBe(counts.before);
        await page.mouse.up();
    });
    test('accepted datasource events precede the released gesture command', async ({ page }) => {
        const first = await page
            .locator('.grid-row[data-row-index="0"] [data-column-id="value"]')
            .evaluate((node) => {
                const rect = node.getBoundingClientRect();
                return { x: rect.left + 100, y: rect.top + rect.height / 2 };
            });
        await page.mouse.move(first.x, first.y);
        await page.mouse.down();
        await page.mouse.move(first.x, first.y + 4 * 26, { steps: 4 });
        await page.evaluate(() => {
            const r = Reflect.get(window, 'datasourceRecovery') as Runtime;
            const events: { type: string; version: number }[] = [];
            r.grid.addEventListener('datasourceChanged', (event) =>
                events.push({ type: 'data', version: event.transactionVersion }),
            );
            r.grid.addEventListener('selectionChanged', (event) =>
                events.push({ type: 'selection', version: event.transactionVersion }),
            );
            Reflect.set(window, 'datasourceReleaseEvents', events);
            document.addEventListener('pointerup', () => r.push(2), { once: true, capture: true });
        });
        await page.mouse.up();
        await expect(value(page)).toHaveText('2');
        await expect
            .poll(() =>
                page.evaluate(
                    () =>
                        (
                            Reflect.get(window, 'datasourceRecovery') as Runtime
                        ).grid.getSelectionState().ranges.length,
                ),
            )
            .toBe(1);
        const events = await page.evaluate(
            () =>
                Reflect.get(window, 'datasourceReleaseEvents') as {
                    type: string;
                    version: number;
                }[],
        );
        expect(events.map((event) => event.type)).toEqual(['data', 'selection']);
        expect(events[0].version).toBeLessThan(events[1].version);
    });
});
