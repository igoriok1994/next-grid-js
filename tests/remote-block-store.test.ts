import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { RemoteBlockStore } from '../src/data/remote/RemoteBlockStore.ts';
import type { RemoteRowsRequest, RemoteRowsResult } from '../src/data/remote/RemoteTypes.ts';

interface Row {
    id: string;
    value: number;
}
interface Pending {
    request: Readonly<RemoteRowsRequest>;
    resolve: (result: RemoteRowsResult<Row>) => void;
    reject: (error: unknown) => void;
}
function harness(options: Record<string, unknown> = {}): {
    store: RemoteBlockStore<Row>;
    pending: Pending[];
} {
    const pending: Pending[] = [];
    const store = new RemoteBlockStore<Row>({
        datasource: {
            getRows: (request): Promise<RemoteRowsResult<Row>> =>
                new Promise((resolve, reject) => pending.push({ request, resolve, reject })),
        },
        initialRowCount: { kind: 'known', count: 1000 },
        blockSize: 10,
        maxBlocks: 2,
        maxConcurrentRequests: 2,
        prefetchBlocks: 0,
        retryCount: 0,
        getRowId: (row): string => row.id,
        ...options,
    });
    return { store, pending };
}
function rows(start: number, count: number): Row[] {
    return Array.from({ length: count }, (_, index) => ({
        id: String(start + index),
        value: start + index,
    }));
}
function settle(item: Pending, count = 10): void {
    item.resolve({ startRow: item.request.startRow, rows: rows(item.request.startRow, count) });
}
async function flush(): Promise<void> {
    await Promise.resolve();
    await Promise.resolve();
}

describe('RemoteBlockStore', () => {
    test('duplicate block diagnostics warn once across explicit retries in one cached revision', async (context) => {
        const warn = context.mock.method(console, 'warn', (): void => {});
        const { store, pending } = harness();
        store.setRange(0, 9);
        const invalid = rows(0, 10).map((row) => ({ ...row, id: 'duplicate' }));
        pending[0].resolve({ startRow: 0, rows: invalid });
        await flush();
        store.retryFailed();
        pending[1].resolve({ startRow: 0, rows: invalid });
        await flush();
        assert.equal(warn.mock.callCount(), 1);
        assert.equal(store.getSnapshot().loadedRows, 0);
        store.destroy();
    });
    test('stale short counts cannot install loaded holes under a newer accepted total', async () => {
        const { store, pending } = harness();
        store.setRange(0, 19);
        pending[1].resolve({
            startRow: 10,
            rows: rows(10, 10),
            rowCount: { kind: 'known', count: 100 },
        });
        await flush();
        pending[0].resolve({
            startRow: 0,
            rows: rows(0, 5),
            rowCount: { kind: 'final', count: 5 },
        });
        await flush();
        assert.equal(store.getRowCount().count, 100);
        assert.equal(store.getRowStatus(5), 'error');
        assert.equal(store.getSnapshot().loadedRows, 10);
        store.destroy();
    });
    test('growing an exact count reloads a retained truncated tail block', async () => {
        const { store, pending } = harness({ maxBlocks: 3 });
        store.setRange(20, 24);
        store.setRange(10, 24);
        pending[0].resolve({
            startRow: 20,
            rows: rows(20, 5),
            rowCount: { kind: 'known', count: 25 },
        });
        await flush();
        pending[1].resolve({
            startRow: 10,
            rows: rows(10, 10),
            rowCount: { kind: 'known', count: 100 },
        });
        await flush();
        assert.equal(pending.length, 3);
        assert.equal(pending[2].request.startRow, 20);
        settle(pending[2]);
        await flush();
        assert.equal(store.getRow(29)?.id, '29');
        store.destroy();
    });
    test('an identity callback resetting the generation cannot publish old rows or count', async () => {
        const h = harness({
            getRowId: (row: Row): string => {
                store.refresh();
                return row.id;
            },
        });
        const store = h.store;
        store.setRange(0, 9);
        h.pending[0].resolve({
            startRow: 0,
            rows: rows(0, 10),
            rowCount: { kind: 'final', count: 10 },
        });
        await flush();
        assert.equal(store.getSnapshot().rowCount.count, 1000);
        assert.equal(store.getSnapshot().loadedRows, 0);
        assert.equal(store.getSourceIndexById('0'), undefined);
        store.destroy();
    });
    test('loaded enumeration terminates when reads update LRU order', async () => {
        const { store, pending } = harness();
        store.setRange(0, 19);
        pending.forEach((item): void => settle(item));
        await flush();
        const indices: number[] = [];
        for (const index of store.getLoadedSourceIndices()) {
            indices.push(index);
            store.getRow(index);
            if (indices.length > 20) break;
        }
        assert.equal(indices.length, 20);
        assert.equal(new Set(indices).size, 20);
        store.destroy();
    });
    test('cancelled Promise tickets release query/context and block references before settlement', () => {
        const { store } = harness();
        store.setRange(0, 9);
        const blocks = Reflect.get(store, 'blocks') as ReadonlyMap<
            number,
            {
                readonly ticket: {
                    owner: unknown;
                    request: unknown;
                    block: unknown;
                    controller: unknown;
                };
            }
        >;
        const ticket = blocks.get(0)!.ticket;
        store.destroy();
        assert.equal(ticket.owner, null);
        assert.equal(ticket.request, null);
        assert.equal(ticket.block, null);
        assert.equal(ticket.controller, undefined);
    });
    test('unchanged frame demand emits no notifications or new requests', async () => {
        let changes = 0;
        const { store, pending } = harness({
            onChange: () => {
                changes++;
            },
        });
        store.setRange(0, 9);
        const loadingChanges = changes;
        for (let frame = 0; frame < 100; frame++) store.setRange(0, 9);
        assert.equal(changes, loadingChanges);
        settle(pending[0]);
        await flush();
        const loadedChanges = changes;
        for (let frame = 0; frame < 100; frame++) store.setRange(0, 9);
        assert.equal(changes, loadedChanges);
        assert.equal(pending.length, 1);
        store.destroy();
    });
    test('newer exact counts cannot be overwritten by older out-of-order metadata', async () => {
        const { store, pending } = harness();
        store.setRange(0, 19);
        pending[1].resolve({
            startRow: 10,
            rows: rows(10, 3),
            rowCount: { kind: 'final', count: 13 },
        });
        await flush();
        pending[0].resolve({
            startRow: 0,
            rows: rows(0, 10),
            rowCount: { kind: 'known', count: 1000 },
        });
        await flush();
        assert.deepEqual(store.getSnapshot().rowCount, { kind: 'final', count: 13 });
        assert.equal(store.getRow(12)?.id, '12');
        assert.equal(store.getRow(13), undefined);
        store.destroy();
    });
    test('zero estimated horizon discovers the first block and exact zero never requests', async () => {
        const { store, pending } = harness({ initialRowCount: { kind: 'estimated', count: 0 } });
        store.setRange(0, -1);
        assert.equal(pending.length, 1);
        settle(pending[0]);
        await flush();
        assert.equal(store.getRow(0)?.id, '0');
        store.destroy();
    });
    test('datasource replacement/destroy calls each owned cleanup once and discards stale delivery', async () => {
        let oldDestroyed = 0;
        let newDestroyed = 0;
        let resolveOld: ((value: RemoteRowsResult<Row>) => void) | undefined;
        const { store } = harness({
            datasource: {
                getRows: (): Promise<RemoteRowsResult<Row>> =>
                    new Promise<RemoteRowsResult<Row>>((resolve) => {
                        resolveOld = resolve;
                    }),
                destroy: () => {
                    oldDestroyed++;
                },
            },
        });
        store.setRange(0, 9);
        store.setDatasource({
            getRows: async (request): Promise<RemoteRowsResult<Row>> => ({
                startRow: request.startRow,
                rows: rows(request.startRow, 10),
            }),
            destroy: () => {
                newDestroyed++;
            },
        });
        store.setRange(0, 9);
        resolveOld!({ startRow: 0, rows: rows(500, 10) });
        await flush();
        assert.equal(store.getRow(0)?.id, '0');
        assert.equal(oldDestroyed, 1);
        store.destroy();
        store.destroy();
        assert.equal(newDestroyed, 1);
    });
    test('synchronous throws and hostile error values become stable bounded errors', () => {
        const { store } = harness({
            datasource: {
                getRows: (): never => {
                    throw {
                        toString: (): never => {
                            throw new Error('bad stringify');
                        },
                    };
                },
            },
        });
        store.setRange(0, 9);
        assert.equal(store.getSnapshot().blocks[0].status, 'error');
        assert.equal(store.getSnapshot().pendingRequests, 0);
        store.destroy();
    });
    test('reads are pure, ranges align/deduplicate and loaded identity is available', async () => {
        const { store, pending } = harness();
        assert.equal(store.getRow(12), undefined);
        assert.equal(pending.length, 0);
        store.setRange(12, 15);
        store.setRange(12, 15);
        assert.equal(pending.length, 1);
        assert.equal(pending[0].request.startRow, 10);
        assert.equal(pending[0].request.endRow, 20);
        settle(pending[0]);
        await flush();
        assert.equal(store.getRow(12)?.id, '12');
        assert.equal(store.getSourceIndexById('12'), 12);
        assert.equal(store.getSnapshot().loadedRows, 10);
        store.destroy();
    });
    test('fast scroll aborts obsolete work even if promises ignore abort', async () => {
        const { store, pending } = harness({ maxConcurrentRequests: 1 });
        store.setRange(0, 9);
        store.setRange(900, 909);
        assert.equal(pending[0].request.signal.aborted, true);
        assert.equal(pending.length, 2);
        settle(pending[1]);
        settle(pending[0]);
        await flush();
        assert.equal(store.getRow(900)?.id, '900');
        assert.equal(store.getRow(0), undefined);
        assert.equal(store.getSnapshot().pendingRequests, 0);
        store.destroy();
    });
    test('new query generations discard old success/rejection and snapshot query operands', async () => {
        const { store, pending } = harness();
        store.setRange(0, 9);
        const sort = [{ colId: 'value', direction: 'desc' as const }];
        store.setQuery({ sort, filters: {}, quickFilter: 'new', context: { tenant: 'a' } });
        sort[0].colId = 'changed';
        store.setRange(0, 9);
        assert.ok(pending[1].request.generation > pending[0].request.generation);
        assert.equal(pending[1].request.sort[0].colId, 'value');
        assert.equal(pending[1].request.quickFilter, 'new');
        pending[0].reject(new Error('stale'));
        settle(pending[1]);
        await flush();
        assert.equal(store.getRow(0)?.value, 0);
        assert.equal(store.getSnapshot().blocks[0].status, 'loaded');
        store.destroy();
    });
    test('LRU is bounded, protected visible blocks do not evict each other and queues stay bounded', async () => {
        const { store, pending } = harness({ maxBlocks: 1, maxConcurrentRequests: 1 });
        store.setRange(0, 29);
        assert.equal(pending.length, 1);
        settle(pending[0]);
        await flush();
        settle(pending[1]);
        await flush();
        settle(pending[2]);
        await flush();
        assert.equal(store.getSnapshot().blocks.length, 3);
        assert.equal(store.getRow(0)?.id, '0');
        store.setRange(990, 999);
        assert.ok(store.getSnapshot().blocks.length <= 1);
        settle(pending[3]);
        await flush();
        assert.equal(store.getRow(990)?.id, '990');
        assert.equal(store.getSourceIndexById('0'), undefined);
        store.destroy();
    });
    test('prefetch fits cache capacity and does not exceed concurrent request limit', async () => {
        const { store, pending } = harness({ prefetchBlocks: 1, maxConcurrentRequests: 1 });
        store.setRange(10, 19);
        assert.equal(pending.length, 1);
        settle(pending[0]);
        await flush();
        assert.equal(pending.length, 2);
        assert.equal(pending[1].request.startRow, 20);
        assert.equal(store.getSnapshot().pendingRequests, 1);
        settle(pending[1]);
        await flush();
        assert.equal(store.getSnapshot().blocks.length, 2);
        store.destroy();
    });
    test('estimated tails grow, final short blocks establish exact geometry and zero works', async () => {
        const { store, pending } = harness({ initialRowCount: { kind: 'estimated', count: 10 } });
        store.setRange(0, 9);
        settle(pending[0]);
        await flush();
        assert.deepEqual(store.getSnapshot().rowCount, { kind: 'estimated', count: 20 });
        store.setRange(10, 19);
        pending[1].resolve({
            startRow: 10,
            rows: rows(10, 3),
            rowCount: { kind: 'final', count: 13 },
        });
        await flush();
        assert.deepEqual(store.getSnapshot().rowCount, { kind: 'final', count: 13 });
        assert.equal(store.getRow(12)?.value, 12);
        assert.equal(store.getRow(13), undefined);
        store.destroy();
        const empty = harness({ initialRowCount: { kind: 'final', count: 0 } });
        empty.store.setRange(0, -1);
        assert.equal(empty.pending.length, 0);
        empty.store.destroy();
    });
    test('malformed/partial/wrong-range/duplicate-ID responses reject atomically and require explicit retry', async () => {
        for (const result of [
            { startRow: 1, rows: rows(0, 10) },
            { startRow: 0, rows: rows(0, 3) },
            { startRow: 0, rows: rows(0, 11) },
            { startRow: 0, rows: Array.from({ length: 10 }, () => ({ id: 'same', value: 0 })) },
            { startRow: 0, rows: rows(0, 10), rowCount: { kind: 'final', count: -1 } },
        ]) {
            const { store, pending } = harness();
            store.setRange(0, 9);
            pending[0].resolve(result as RemoteRowsResult<Row>);
            await flush();
            assert.equal(store.getSnapshot().blocks[0].status, 'error');
            assert.equal(store.getRow(0), undefined);
            store.setRange(0, 9);
            assert.equal(pending.length, 1);
            store.retryFailed();
            assert.equal(pending.length, 2);
            settle(pending[1]);
            await flush();
            assert.equal(store.getRow(0)?.id, '0');
            store.destroy();
        }
    });
    test('duplicate IDs across retained blocks do not partially replace accepted rows', async () => {
        const { store, pending } = harness();
        store.setRange(0, 9);
        settle(pending[0]);
        await flush();
        store.setRange(10, 19);
        pending[1].resolve({ startRow: 10, rows: rows(0, 10) });
        await flush();
        assert.equal(store.getRow(0)?.id, '0');
        assert.equal(store.getRow(10), undefined);
        assert.equal(
            store.getSnapshot().blocks.find((block) => block.startRow === 10)?.status,
            'error',
        );
        store.destroy();
    });
    test('retry delay/backoff is deterministic and destroy cancels retry timers and late work', async () => {
        const timers: { callback: () => void; delay: number; cancelled: boolean }[] = [];
        const { store, pending } = harness({
            retryCount: 2,
            retryDelayMs: 20,
            setTimer: (callback: () => void, delay: number) => {
                const timer = { callback, delay, cancelled: false };
                timers.push(timer);
                return timer;
            },
            clearTimer: (timer: (typeof timers)[number]) => {
                timer.cancelled = true;
            },
        });
        store.setRange(0, 9);
        pending[0].reject(new Error('offline'));
        await flush();
        assert.equal(timers[0].delay, 20);
        timers[0].callback();
        pending[1].reject(new Error('offline'));
        await flush();
        assert.equal(timers[1].delay, 40);
        timers[1].callback();
        pending[2].reject(new Error('offline'));
        await flush();
        assert.equal(store.getSnapshot().blocks[0].status, 'error');
        assert.equal(pending.length, 3);
        store.retryFailed();
        pending[3].reject(new Error('offline'));
        await flush();
        store.destroy();
        assert.equal(timers[2].cancelled, true);
        timers[2].callback();
        assert.equal(pending.length, 4);
        store.destroy();
    });
    test('destroy severs callbacks, aborts active work and owns datasource cleanup exactly once', async () => {
        let calls = 0;
        const { store, pending } = harness({
            onChange: () => {
                calls++;
            },
        });
        store.setRange(0, 9);
        const before = calls;
        store.destroy();
        assert.equal(pending[0].request.signal.aborted, true);
        settle(pending[0]);
        await flush();
        assert.equal(calls, before);
        assert.equal(store.getSnapshot().blocks.length, 0);
        assert.throws(() => store.setRange(0, 9), /destroyed/);
    });
});
