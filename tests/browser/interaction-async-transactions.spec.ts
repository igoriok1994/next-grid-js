import { expect, test, type Page } from '@playwright/test';
import type { Grid } from '../../src/grid/Grid.ts';

interface Row {
    id: string;
    value: number;
}
interface Probe {
    grid: Grid<Row>;
    stats: { values: number; source: number; frames: number; models: number; data: number };
}

async function setup(page: Page, direct = false): Promise<void> {
    await page.goto('/interaction-grid.html');
    await page.waitForFunction(() => window.nextGridInteractionFixture?.stats.frames.length > 1);
    await page.evaluate(async (direct) => {
        const old = window.nextGridInteractionFixture.grid;
        const Constructor = old.constructor as typeof Grid;
        old.destroy();
        const stats = { values: 0, source: 0, frames: 0, models: 0, data: 0 };
        const grid = new Constructor<Row>({
            container: document.querySelector<HTMLElement>('#grid')!,
            ...(direct
                ? {
                      rowSource: {
                          getRowCount: (): number => {
                              stats.source++;
                              return 1_000_000;
                          },
                          getRow: (index: number): Row => {
                              stats.source++;
                              return { id: `r${index}`, value: index };
                          },
                      },
                  }
                : {
                      rowData: Array.from({ length: 100 }, (_, index) => ({
                          id: `r${index}`,
                          value: index,
                      })),
                  }),
            getRowId: (row): string => row.id,
            columnDefs: [
                { key: 'id', width: 120 },
                {
                    key: 'value',
                    isSortable: true,
                    valueGetter: ({ data }): number => {
                        stats.values++;
                        return data.value;
                    },
                },
            ],
            diagnostics: {
                onFrame: (): void => {
                    stats.frames++;
                },
            },
        });
        grid.addEventListener('modelUpdated', (): void => {
            stats.models++;
        });
        grid.addEventListener('rowDataChanged', (): void => {
            stats.data++;
        });
        if (!direct) grid.setSortModel([{ colId: 'value', direction: 'asc' }]);
        let idle = 0;
        for (let attempt = 0; attempt < 30 && idle < 3; attempt++) {
            await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
            idle = Reflect.get(grid, 'rafId') === null ? idle + 1 : 0;
        }
        if (idle < 3) throw new Error('Grid did not become idle before async measurement');
        Object.assign(stats, { values: 0, source: 0, frames: 0, models: 0, data: 0 });
        Reflect.set(window, 'asyncProbe', { grid, stats } satisfies Probe);
    }, direct);
}

test('same-turn async transactions snapshot input and commit one processing/model/frame batch', async ({
    page,
}) => {
    await setup(page);
    const result = await page.evaluate(async () => {
        const p = Reflect.get(window, 'asyncProbe') as Probe;
        const update = [{ rowId: 'r0', data: { id: 'r0', value: 1000 } }];
        const first = p.grid.applyRowTransactionAsync({ update });
        update.length = 0;
        const second = p.grid.applyRowTransactionAsync({
            update: [{ rowId: 'r1', data: { id: 'r1', value: 1001 } }],
        });
        const before = { ...p.stats };
        const [left, right] = await Promise.all([first, second]);
        const committed = { ...p.stats };
        await new Promise<void>((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        );
        return {
            before,
            committed,
            sameResult: left === right,
            result: left,
            frames: p.stats.frames,
        };
    });
    expect(result.before).toEqual({ values: 0, source: 0, frames: 0, models: 0, data: 0 });
    expect(result.committed).toEqual({ values: 100, source: 0, frames: 0, models: 1, data: 1 });
    expect(result.sameResult).toBe(true);
    expect(result.result).toMatchObject({
        status: 'applied',
        batchId: 1,
        transaction: { updated: [{ rowId: 'r0' }, { rowId: 'r1' }] },
    });
    expect(result.frames).toBe(1);
});

test('explicit flush, replacement and destroy settle batches without stale queued work', async ({
    page,
}) => {
    await setup(page);
    const result = await page.evaluate(async () => {
        const p = Reflect.get(window, 'asyncProbe') as Probe;
        const first = p.grid.applyRowTransactionAsync({});
        const flush = p.grid.flushAsyncTransactions();
        const second = p.grid.applyRowTransactionAsync({});
        const [a, flushed, b] = await Promise.all([first, flush, second]);
        const replacement = p.grid.applyRowTransactionAsync({ add: [{ id: 'queued', value: 10 }] });
        p.grid.setRowData([{ id: 'new', value: 1 }]);
        const cancelled = await replacement;
        const teardown = p.grid.applyRowTransactionAsync({ add: [{ id: 'later', value: 11 }] });
        p.grid.destroy();
        return {
            first: a.batchId,
            sameFlush: a === flushed,
            second: b.batchId,
            cancelled,
            teardown: await teardown,
            queue: Reflect.get(p.grid, 'transactionQueue'),
            nodes: document.querySelectorAll('.grid-container').length,
        };
    });
    expect(result).toEqual({
        first: 1,
        sameFlush: true,
        second: 2,
        cancelled: { status: 'cancelled', batchId: 3, reason: 'dataEpochChanged' },
        teardown: { status: 'cancelled', batchId: 4, reason: 'destroy' },
        queue: null,
        nodes: 0,
    });
});

test('a failed combined candidate publishes no partial mutation or processing', async ({
    page,
}) => {
    await setup(page);
    const result = await page.evaluate(async () => {
        const p = Reflect.get(window, 'asyncProbe') as Probe;
        const first = p.grid.applyRowTransactionAsync({
            update: [{ rowId: 'r0', data: { id: 'r0', value: 1000 } }],
        });
        const second = p.grid.applyRowTransactionAsync({ remove: ['missing'] });
        const settled = await Promise.allSettled([first, second]);
        return {
            statuses: settled.map((entry) => entry.status),
            stats: { ...p.stats },
            empty: await p.grid.flushAsyncTransactions(),
        };
    });
    expect(result).toEqual({
        statuses: ['rejected', 'rejected'],
        stats: { values: 0, source: 0, frames: 0, models: 0, data: 0 },
        empty: null,
    });
    await expect(page.locator('.grid-row[data-row-index="0"] [data-column-id="value"]')).toHaveText(
        '0',
    );
});

test('direct sources reject async owned transactions without queue allocation or source reads', async ({
    page,
}) => {
    await setup(page, true);
    const result = await page.evaluate(async () => {
        const p = Reflect.get(window, 'asyncProbe') as Probe;
        let rejected = false;
        try {
            await p.grid.applyRowTransactionAsync({ add: [{ id: 'x', value: 1 }] });
        } catch {
            rejected = true;
        }
        return {
            rejected,
            stats: { ...p.stats },
            queue: Reflect.get(p.grid, 'transactionQueue'),
            empty: await p.grid.flushAsyncTransactions(),
        };
    });
    expect(result).toEqual({
        rejected: true,
        stats: { values: 0, source: 0, frames: 0, models: 0, data: 0 },
        queue: null,
        empty: null,
    });
});

test('observer enqueue/flush are guarded and observer failure does not undo an accepted batch', async ({
    page,
}) => {
    await setup(page);
    const result = await page.evaluate(async () => {
        const p = Reflect.get(window, 'asyncProbe') as Probe;
        let guarded = 0;
        p.grid.addEventListener('modelUpdated', (): never => {
            try {
                p.grid.applyRowTransactionAsync({});
            } catch {
                guarded++;
            }
            try {
                p.grid.flushAsyncTransactions();
            } catch {
                guarded++;
            }
            throw new Error('Observer failed after commit');
        });
        let failed = false;
        try {
            await p.grid.applyRowTransactionAsync({
                update: [{ rowId: 'r0', data: { id: 'r0', value: -5 } }],
            });
        } catch (error) {
            failed = error instanceof AggregateError;
        }
        await new Promise<void>((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        );
        return {
            guarded,
            failed,
            models: p.stats.models,
            data: p.stats.data,
            empty: await p.grid.flushAsyncTransactions(),
        };
    });
    expect(result).toEqual({ guarded: 2, failed: true, models: 1, data: 1, empty: null });
    await expect(page.locator('.grid-row[data-row-index="0"] [data-column-id="value"]')).toHaveText(
        '-5',
    );
});

test('same-epoch synchronous writes preserve the queue and use the latest accepted source', async ({
    page,
}) => {
    await setup(page);
    const result = await page.evaluate(async () => {
        const p = Reflect.get(window, 'asyncProbe') as Probe;
        const pending = p.grid.applyRowTransactionAsync({
            update: [{ rowId: 'r0', data: { id: 'r0', value: 9 } }],
        });
        p.grid.applyRowTransaction({ update: [{ rowId: 'r1', data: { id: 'r1', value: -1 } }] });
        const synchronousModels = p.stats.models;
        const accepted = await pending;
        return {
            synchronousModels,
            accepted,
            models: p.stats.models,
            data: p.stats.data,
            values: p.stats.values,
        };
    });
    expect(result).toMatchObject({
        synchronousModels: 1,
        models: 2,
        data: 2,
        values: 200,
        accepted: { status: 'applied', batchId: 1, transaction: { updated: [{ rowId: 'r0' }] } },
    });
    await expect(page.locator('.grid-row[data-row-index="0"] [data-column-id="id"]')).toHaveText(
        'r1',
    );
});

test('failed replacement and guarded input access cannot cancel or append to the accepted queue', async ({
    page,
}) => {
    await setup(page);
    const result = await page.evaluate(async () => {
        const p = Reflect.get(window, 'asyncProbe') as Probe;
        const pending = p.grid.applyRowTransactionAsync({
            update: [{ rowId: 'r0', data: { id: 'r0', value: -1 } }],
        });
        let rejected = false;
        try {
            p.grid.setRowData([
                {
                    id: 'bad',
                    get value(): number {
                        throw new Error('Replacement processing failed');
                    },
                },
            ]);
        } catch {
            rejected = true;
        }
        const malformed = p.grid.applyRowTransactionAsync({
            get add(): readonly Row[] {
                p.grid.applyRowTransactionAsync({});
                return [];
            },
        });
        const [good, bad] = await Promise.allSettled([pending, malformed]);
        return {
            rejected,
            good: good.status === 'fulfilled' ? good.value.status : good.status,
            bad: bad.status === 'rejected' ? String(bad.reason) : 'unexpected success',
            models: p.stats.models,
            data: p.stats.data,
            empty: await p.grid.flushAsyncTransactions(),
        };
    });
    expect(result).toEqual({
        rejected: true,
        good: 'applied',
        bad: expect.stringContaining('value processing'),
        models: 1,
        data: 1,
        empty: null,
    });
    await expect(page.locator('.grid-row[data-row-index="0"] [data-column-id="value"]')).toHaveText(
        '-1',
    );
});

test('refresh cancels pending data commands rather than replaying them into a new epoch', async ({
    page,
}) => {
    await setup(page);
    const result = await page.evaluate(async () => {
        const p = Reflect.get(window, 'asyncProbe') as Probe;
        const pending = p.grid.applyRowTransactionAsync({ add: [{ id: 'unaccepted', value: -1 }] });
        p.grid.refreshRows();
        return {
            result: await pending,
            empty: await p.grid.flushAsyncTransactions(),
            data: p.stats.data,
        };
    });
    expect(result).toEqual({
        result: { status: 'cancelled', batchId: 1, reason: 'dataEpochChanged' },
        empty: null,
        data: 0,
    });
});

test('cancelled promises and a retained Grid release pending row graphs and queue dependencies', async ({
    page,
    browserName,
}) => {
    await setup(page);
    await page.evaluate(async () => {
        const p = Reflect.get(window, 'asyncProbe') as Probe;
        const row = { id: 'unaccepted', value: 7, payload: new Array(1000).fill('queued-value') };
        const promise = p.grid.applyRowTransactionAsync({ add: [row] });
        p.grid.setRowData([]);
        const result = await promise;
        Reflect.set(window, 'asyncRetention', {
            grid: p.grid,
            promise,
            result,
            row: new WeakRef(row),
            payload: new WeakRef(row.payload),
        });
    });
    const session = browserName === 'chromium' ? await page.context().newCDPSession(page) : null;
    if (session) {
        await session.send('HeapProfiler.collectGarbage');
        await session.send('HeapProfiler.collectGarbage');
        expect(
            await page.evaluate(() => {
                const p = Reflect.get(window, 'asyncRetention') as {
                    row: WeakRef<object>;
                    payload: WeakRef<object>;
                };
                return [Boolean(p.row.deref()), Boolean(p.payload.deref())];
            }),
        ).toEqual([false, false]);
    }
    expect(
        await page.evaluate(() => {
            const p = Reflect.get(window, 'asyncRetention') as {
                grid: Grid<Row>;
                result: { status: string };
            };
            p.grid.destroy();
            return {
                result: p.result.status,
                queue: Reflect.get(p.grid, 'transactionQueue'),
                nodes: document.querySelectorAll('.grid-container').length,
            };
        }),
    ).toEqual({ result: 'cancelled', queue: null, nodes: 0 });
    await session?.detach();
});
