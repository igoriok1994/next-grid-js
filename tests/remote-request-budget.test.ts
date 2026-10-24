import assert from 'node:assert/strict';
import { test } from 'node:test';
import { RemoteRequestBudget } from '../src/data/remote/RemoteRequestBudget.ts';
import { RemoteBlockStore } from '../src/data/remote/RemoteBlockStore.ts';
import type { RemoteRowsRequest, RemoteRowsResult } from '../src/data/remote/RemoteTypes';

function deferred(): {
    promise: Promise<number>;
    resolve: (value: number) => void;
    reject: (cause: unknown) => void;
} {
    let resolve!: (value: number) => void;
    let reject!: (cause: unknown) => void;
    const promise = new Promise<number>((accept, fail) => {
        resolve = accept;
        reject = fail;
    });
    return { promise, resolve, reject };
}
async function flush(): Promise<void> {
    await Promise.resolve();
    await Promise.resolve();
}

test('siblings share concurrency and total pending demand instead of independent per-parent limits', async () => {
    const budget = new RemoteRequestBudget({ maxConcurrentRequests: 2, maxPendingRequests: 3 });
    const children = [deferred(), deferred(), deferred()];
    const starts: number[] = [];
    const jobs = children.map((child, index) =>
        budget.run(new AbortController().signal, () => {
            starts.push(index);
            return child.promise;
        }),
    );
    assert.deepEqual(starts, [0, 1]);
    assert.deepEqual(budget.getSnapshot(), {
        active: 2,
        queued: 1,
        maxConcurrentRequests: 2,
        maxPendingRequests: 3,
    });
    await assert.rejects(
        budget.run(new AbortController().signal, async () => 4),
        /budget|capacity/,
    );
    children[0].resolve(0);
    await flush();
    assert.deepEqual(starts, [0, 1, 2]);
    children[1].resolve(1);
    children[2].resolve(2);
    assert.deepEqual(await Promise.all(jobs), [0, 1, 2]);
    assert.equal(budget.getSnapshot().active, 0);
    budget.destroy();
});

test('abort of queued or ignored-abort active requests returns one permit and cannot resurrect jobs', async () => {
    const budget = new RemoteRequestBudget({ maxConcurrentRequests: 1, maxPendingRequests: 3 });
    const ignored = deferred();
    const active = new AbortController();
    const queued = new AbortController();
    const a = budget.run(active.signal, () => ignored.promise);
    const rejectedA = assert.rejects(a, { name: 'AbortError' });
    let queuedStarted = false;
    const b = budget.run(queued.signal, async () => {
        queuedStarted = true;
        return 2;
    });
    const rejectedB = assert.rejects(b, { name: 'AbortError' });
    queued.abort();
    active.abort();
    await rejectedA;
    await rejectedB;
    assert.equal(queuedStarted, false);
    assert.equal(budget.getSnapshot().active, 0);
    assert.equal(await budget.run(new AbortController().signal, async () => 3), 3);
    ignored.resolve(1);
    await flush();
    assert.equal(budget.getSnapshot().active, 0);
    budget.destroy();
});

test('throw/reject/reentrant abort/destroy release requests and all signal listeners', async (context) => {
    const budget = new RemoteRequestBudget({ maxConcurrentRequests: 1, maxPendingRequests: 3 });
    const signal = new AbortController().signal;
    const add = context.mock.method(signal, 'addEventListener');
    const remove = context.mock.method(signal, 'removeEventListener');
    await assert.rejects(
        budget.run(signal, () => {
            throw new Error('sync');
        }),
        /sync/,
    );
    await assert.rejects(
        budget.run(signal, async () => {
            throw new Error('async');
        }),
        /async/,
    );
    const reentrant = new AbortController();
    await assert.rejects(
        budget.run(reentrant.signal, () => {
            reentrant.abort();
            return Promise.resolve(1);
        }),
        { name: 'AbortError' },
    );
    const never = deferred();
    const a = budget.run(signal, () => never.promise);
    const b = budget.run(signal, async () => 2);
    const results = Promise.allSettled([a, b]);
    budget.destroy();
    budget.destroy();
    assert.deepEqual(
        (await results).map((result) => result.status),
        ['rejected', 'rejected'],
    );
    assert.equal(budget.getSnapshot().active, 0);
    assert.equal(budget.getSnapshot().queued, 0);
    never.reject(new Error('late ignored abort'));
    await flush();
    await assert.rejects(
        budget.run(signal, async () => 1),
        /destroyed/,
    );
    assert.equal(add.mock.callCount(), remove.mock.callCount());
});

test('effective demand capacity grows explicitly and a conflicting shrink is atomic', async () => {
    const budget = new RemoteRequestBudget({ maxConcurrentRequests: 1, maxPendingRequests: 1 });
    const child = deferred();
    const a = budget.run(new AbortController().signal, () => child.promise);
    budget.setCapacity(3);
    const b = budget.run(new AbortController().signal, async () => 2);
    assert.throws(() => budget.setCapacity(1), /pending/);
    assert.equal(budget.getSnapshot().maxPendingRequests, 3);
    child.resolve(1);
    await a;
    await b;
    budget.setCapacity(1);
    assert.equal(budget.getSnapshot().maxPendingRequests, 1);
    budget.destroy();
});

test('non-owning block stores share the actual budget and never destroy their parent datasource', async () => {
    const budget = new RemoteRequestBudget({ maxConcurrentRequests: 1, maxPendingRequests: 3 });
    const pending: {
        request: Readonly<RemoteRowsRequest>;
        resolve: (value: RemoteRowsResult<{ id: string }>) => void;
    }[] = [];
    let destroys = 0;
    const datasource = {
        getRows: (
            request: Readonly<RemoteRowsRequest>,
        ): Promise<RemoteRowsResult<{ id: string }>> =>
            new Promise((resolve) => pending.push({ request, resolve })),
        destroy: (): void => {
            destroys++;
        },
    };
    const options = {
        datasource,
        requestBudget: budget,
        ownsDatasource: false,
        initialRowCount: { kind: 'known' as const, count: 2 },
        blockSize: 1,
        maxBlocks: 1,
        maxConcurrentRequests: 2,
        prefetchBlocks: 0,
        retryCount: 0,
    };
    const a = new RemoteBlockStore(options);
    const b = new RemoteBlockStore(options);
    a.setRange(0, 0);
    b.setRange(1, 1);
    assert.equal(pending.length, 1);
    assert.equal(budget.getSnapshot().queued, 1);
    a.destroy();
    a.destroy();
    await flush();
    assert.equal(pending[0].request.signal.aborted, true);
    assert.equal(pending.length, 2);
    pending[0].resolve({ startRow: 0, rows: [{ id: 'late' }] });
    pending[1].resolve({ startRow: 1, rows: [{ id: 'real' }] });
    await flush();
    await flush();
    assert.equal(b.getRow(1)?.id, 'real');
    b.destroy();
    assert.equal(destroys, 0);
    assert.equal(budget.getSnapshot().active, 0);
    datasource.destroy();
    budget.destroy();
    assert.equal(destroys, 1);
});

test('parent-local disjoint ranges do not fetch skipped siblings and demand preparation does no I/O', async () => {
    const requests: Readonly<RemoteRowsRequest>[] = [];
    const budget = new RemoteRequestBudget({ maxConcurrentRequests: 2, maxPendingRequests: 4 });
    const store = new RemoteBlockStore<{ id: string }>({
        datasource: {
            getRows: (request): Promise<never> => {
                requests.push(request);
                return new Promise(() => {});
            },
        },
        requestBudget: budget,
        initialRowCount: { kind: 'known', count: 1_000_000 },
        blockSize: 1,
        maxBlocks: 1,
        maxConcurrentRequests: 4,
        prefetchBlocks: 0,
        retryCount: 0,
    });
    store.setRanges(
        [
            { first: 0, last: 1 },
            { first: 999_998, last: 999_999 },
        ],
        true,
    );
    assert.equal(requests.length, 0);
    assert.equal(store.getSnapshot().cacheCapacity, 4);
    store.startPendingRequests();
    assert.deepEqual(
        requests.map((request) => request.startRow),
        [0, 1],
    );
    assert.equal(budget.getSnapshot().queued, 2);
    store.setRanges([{ first: 999_998, last: 999_999 }], true);
    store.startPendingRequests();
    assert.deepEqual(
        requests.map((request) => request.startRow),
        [0, 1, 999_998, 999_999],
    );
    assert.equal(budget.getSnapshot().active, 2);
    store.destroy();
    budget.destroy();
    assert.equal(budget.getSnapshot().active, 0);
    await flush();
});
