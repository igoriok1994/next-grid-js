import type {
    RemoteBlockStatus,
    RemoteCacheOptions,
    RemoteDataOptions,
    RemoteDataState,
    RemoteDatasource,
    RemoteQuery,
    RemoteRowCount,
    RemoteRowsRequest,
    RemoteRowsResult,
    RemoteFlatRowsResult,
} from './RemoteTypes';
import { normalizeRemoteCache, snapshotRemoteQuery, snapshotRowCount } from './RemoteValidation.ts';
import type { RemoteRequestBudget } from './RemoteRequestBudget';

export interface RemoteBlockStoreOptions<T extends object> extends RemoteDataOptions {
    readonly datasource: RemoteDatasource<T>;
    readonly getRowId?: (row: T, sourceIndex: number) => string;
    readonly onChange?: () => void;
    readonly setTimer?: (callback: () => void, delay: number) => unknown;
    readonly clearTimer?: (timer: unknown) => void;
    readonly requestBudget?: RemoteRequestBudget;
    readonly ownsDatasource?: boolean;
    /** Internal generation seed when the row model replaces its cache strategy. */
    readonly initialGeneration?: number;
    /** Decode a current wire envelope before flat payload and identity validation. */
    readonly projectResponse?: (
        result: unknown,
        request: Readonly<RemoteRowsRequest>,
    ) => Readonly<RemoteFlatRowsResult<T>>;
    /** Internal owner hook: prepare all structural changes; return a callback-free commit. */
    readonly prepareAcceptance?: (
        result: Readonly<RemoteFlatRowsResult<T>>,
        request: Readonly<RemoteRowsRequest>,
        count: Readonly<RemoteRowCount>,
    ) => () => void;
}

interface Block<T extends object> {
    readonly start: number;
    status: RemoteBlockStatus;
    rows: readonly T[];
    ids: readonly string[];
    attempts: number;
    error?: string;
    reportedCollision?: string;
    ticket: Ticket<T> | null;
}
interface Ticket<T extends object> {
    owner: RemoteBlockStore<T> | null;
    block: Block<T> | null;
    request: Readonly<RemoteRowsRequest> | null;
    controller?: AbortController;
    timer?: unknown;
}

/** Promise handlers retain a detachable ticket, never the grid/store after cancellation. */
function observe<T extends object>(
    ticket: Ticket<T>,
    promise: Promise<Readonly<RemoteRowsResult<T>>>,
): void {
    void promise.then(
        (result): void => {
            ticket.owner?.settle(ticket, result);
        },
        (error: unknown): void => {
            ticket.owner?.settle(ticket, undefined, error);
        },
    );
}
function scheduleRetry<T extends object>(ticket: Ticket<T>): () => void {
    return (): void => {
        ticket.owner?.retry(ticket);
    };
}

export class RemoteBlockStore<T extends object> {
    private datasource: RemoteDatasource<T> | null;
    private readonly config: Readonly<Required<RemoteCacheOptions>>;
    private readonly initialCount: Readonly<RemoteRowCount>;
    private count: Readonly<RemoteRowCount>;
    private query = snapshotRemoteQuery({ sort: [], filters: {}, quickFilter: '' });
    private generation = 0;
    private requestSerial = 0;
    private countRequestId = 0;
    private readonly blocks = new Map<number, Block<T>>();
    private readonly ids = new Map<string, number>();
    private desired: readonly number[] = [];
    private active = 0;
    private capacity: number;
    private getRowId?: (row: T, index: number) => string;
    private onChange?: () => void;
    private prepareAcceptance?: RemoteBlockStoreOptions<T>['prepareAcceptance'];
    private requestBudget?: RemoteRequestBudget;
    private readonly ownsDatasource: boolean;
    private projectResponse?: RemoteBlockStoreOptions<T>['projectResponse'];
    private readonly setTimer: (callback: () => void, delay: number) => unknown;
    private readonly clearTimer: (timer: unknown) => void;
    private callbackError?: string;
    private destroyed = false;
    private pumping = false;

    constructor(options: Readonly<RemoteBlockStoreOptions<T>>) {
        assertDatasource(options.datasource);
        if (
            options.initialGeneration !== undefined &&
            (!Number.isSafeInteger(options.initialGeneration) || options.initialGeneration < 0)
        )
            throw new RangeError('Invalid remote initial generation');
        this.generation = options.initialGeneration ?? 0;
        this.config = normalizeRemoteCache(options);
        this.initialCount = snapshotRowCount(
            options.initialRowCount ?? { kind: 'estimated', count: 1000 },
        );
        this.count = this.initialCount;
        this.datasource = options.datasource;
        this.capacity = this.config.maxBlocks;
        this.getRowId = options.getRowId;
        this.onChange = options.onChange;
        this.prepareAcceptance = options.prepareAcceptance;
        this.requestBudget = options.requestBudget;
        this.ownsDatasource = options.ownsDatasource !== false;
        this.projectResponse = options.projectResponse;
        this.setTimer =
            options.setTimer ??
            ((callback, delay): unknown => globalThis.setTimeout(callback, delay));
        this.clearTimer =
            options.clearTimer ??
            ((timer): void => globalThis.clearTimeout(timer as ReturnType<typeof setTimeout>));
        this.query = snapshotRemoteQuery({ ...options, sort: [], filters: {}, quickFilter: '' });
    }

    getRow(index: number): T | undefined {
        if (!Number.isSafeInteger(index) || index < 0 || index >= this.count.count)
            return undefined;
        const start = Math.floor(index / this.config.blockSize) * this.config.blockSize;
        const block = this.blocks.get(start);
        if (block?.status !== 'loaded') return undefined;
        this.touch(block);
        return block.rows[index - start];
    }

    getSourceIndexById(id: string): number | undefined {
        return this.ids.get(id);
    }

    getRowCount(): Readonly<RemoteRowCount> {
        return this.count;
    }
    getAcceptedRowId(index: number): string | undefined {
        const start = Math.floor(index / this.config.blockSize) * this.config.blockSize;
        return this.blocks.get(start)?.ids[index - start];
    }
    getGeneration(): number {
        return this.generation;
    }

    *getLoadedSourceIndices(): IterableIterator<number> {
        for (const block of [...this.blocks.values()])
            if (block.status === 'loaded')
                for (let offset = 0; offset < block.rows.length; offset++)
                    yield block.start + offset;
    }

    getRowStatus(index: number): RemoteBlockStatus | 'idle' {
        const start = Math.floor(index / this.config.blockSize) * this.config.blockSize;
        return this.blocks.get(start)?.status ?? 'idle';
    }

    getSnapshot(): Readonly<RemoteDataState> {
        return Object.freeze({
            generation: this.generation,
            rowCount: this.count,
            blocks: Object.freeze(
                [...this.blocks.values()].map((block) =>
                    Object.freeze({
                        startRow: block.start,
                        endRow: Math.min(block.start + this.config.blockSize, this.count.count),
                        status: block.status,
                        attempts: block.attempts,
                        ...(block.error === undefined ? {} : { error: block.error }),
                    }),
                ),
            ),
            loadedRows: [...this.blocks.values()].reduce(
                (sum, block) => sum + block.rows.length,
                0,
            ),
            pendingRequests: this.active,
            queuedBlocks: [...this.blocks.values()].filter((block) => block.status === 'queued')
                .length,
            cacheCapacity: this.capacity,
            ...(this.callbackError === undefined ? {} : { callbackError: this.callbackError }),
        });
    }

    setRange(first: number, last: number): void {
        this.setRanges([{ first, last }]);
    }

    /** Hierarchy demand can contain disjoint parent-local spans; do not fill their gaps. */
    setRanges(
        ranges: readonly Readonly<{ first: number; last: number }>[],
        deferRequests = false,
    ): void {
        this.assertActive();
        const visible: number[] = [];
        const seen = ranges.length > 1 ? new Set<number>() : undefined;
        for (const { first, last } of ranges) {
            if (
                !Number.isSafeInteger(first) ||
                !Number.isSafeInteger(last) ||
                first < 0 ||
                (last < first && !(first === 0 && last === -1))
            )
                throw new RangeError('Remote range must be ordered nonnegative indices or 0:-1');
            const end = Math.min(last, this.count.count - 1);
            for (
                let start = Math.floor(first / this.config.blockSize) * this.config.blockSize;
                start <= end;
                start += this.config.blockSize
            ) {
                if (seen?.has(start)) continue;
                seen?.add(start);
                visible.push(start);
            }
        }
        if (ranges.length && this.count.kind === 'estimated' && this.count.count === 0)
            visible.push(0);
        const capacity = Math.max(this.config.maxBlocks, visible.length);
        const desired = [...visible];
        const lastBlock = visible[visible.length - 1];
        if (lastBlock !== undefined) {
            for (
                let offset = 1;
                offset <= this.config.prefetchBlocks && desired.length < capacity;
                offset++
            ) {
                const start = lastBlock + offset * this.config.blockSize;
                if (start >= this.count.count && this.count.kind !== 'estimated') break;
                desired.push(start);
            }
        }
        if (
            capacity === this.capacity &&
            desired.length === this.desired.length &&
            desired.every((start, index) => start === this.desired[index] && this.blocks.has(start))
        )
            return;
        this.capacity = capacity;
        this.desired = desired;
        const wanted = new Set(desired);
        for (const block of this.blocks.values())
            if (!wanted.has(block.start) && block.status !== 'loaded' && block.status !== 'error')
                this.remove(block);
        for (const start of desired) {
            const existing = this.blocks.get(start);
            if (existing) this.touch(existing);
            else
                this.blocks.set(start, {
                    start,
                    status: 'queued',
                    rows: [],
                    ids: [],
                    attempts: 0,
                    ticket: null,
                });
        }
        this.evict();
        if (!deferRequests) this.pump();
        this.notify();
    }

    /** The hierarchy owner cancels all retired parents before starting any new demand. */
    startPendingRequests(): void {
        this.assertActive();
        this.pump();
    }

    /** Global hierarchy LRU may evict payloads only after retiring their demand. */
    releaseCachedBlock(start: number): boolean {
        this.assertActive();
        const block = this.blocks.get(start);
        if (!block) return false;
        if (this.desired.includes(start)) throw new Error('Cannot evict a demanded remote block');
        this.remove(block);
        this.notify();
        return true;
    }

    setQuery(query: Readonly<RemoteQuery>): void {
        this.assertActive();
        const snapshot = snapshotRemoteQuery(query);
        this.reset();
        if (this.destroyed) return;
        this.query = snapshot;
        this.notify();
    }

    refresh(): void {
        this.assertActive();
        this.reset();
        this.notify();
    }

    setDatasource(datasource: RemoteDatasource<T>): void {
        this.assertActive();
        assertDatasource(datasource);
        if (datasource === this.datasource) {
            this.refresh();
            return;
        }
        const previous = this.datasource;
        this.reset();
        if (this.destroyed) return;
        this.datasource = datasource;
        try {
            if (this.ownsDatasource) previous?.destroy?.();
        } catch (error) {
            this.callbackError = message(error);
        }
        this.notify();
    }

    retryFailed(): void {
        this.assertActive();
        for (const start of this.desired) {
            const block = this.blocks.get(start);
            if (block?.status !== 'error') continue;
            block.status = 'queued';
            block.attempts = 0;
            block.error = undefined;
        }
        this.pump();
    }

    destroy(): void {
        if (this.destroyed) return;
        this.destroyed = true;
        this.onChange = undefined;
        this.getRowId = undefined;
        this.prepareAcceptance = undefined;
        this.projectResponse = undefined;
        this.reset();
        this.requestBudget = undefined;
        const datasource = this.datasource;
        this.datasource = null;
        this.query = snapshotRemoteQuery({ sort: [], filters: {}, quickFilter: '' });
        try {
            if (this.ownsDatasource) datasource?.destroy?.();
        } catch (error) {
            this.callbackError = message(error);
        }
    }

    /** Internal Promise delivery; a ticket is accepted at most once in its exact generation. */
    settle(ticket: Ticket<T>, result?: Readonly<RemoteRowsResult<T>>, error?: unknown): void {
        if (!this.isCurrent(ticket)) return;
        const block = ticket.block!;
        const request = ticket.request!;
        this.active--;
        this.detach(ticket);
        block.ticket = null;
        try {
            if (error !== undefined || result === undefined)
                throw error ?? new Error('Remote request returned no result');
            this.publish(block, request, result);
        } catch (cause) {
            if (
                !this.destroyed &&
                request.generation === this.generation &&
                this.blocks.get(block.start) === block
            )
                this.fail(block, request, cause);
        }
        this.notify();
        this.pump();
    }

    retry(ticket: Ticket<T>): void {
        if (!this.isCurrent(ticket) || ticket.block!.status !== 'retrying') return;
        const block = ticket.block!;
        this.detach(ticket);
        block.ticket = null;
        block.status = 'queued';
        this.pump();
    }

    private publish(
        block: Block<T>,
        request: Readonly<RemoteRowsRequest>,
        result: Readonly<RemoteRowsResult<T>>,
    ): void {
        if (this.projectResponse) {
            result = this.projectResponse(result, request);
            if (
                this.destroyed ||
                request.generation !== this.generation ||
                this.blocks.get(block.start) !== block
            )
                return;
        }
        if (
            !result ||
            result.startRow !== request.startRow ||
            !Array.isArray(result.rows) ||
            'nodes' in result ||
            'parentAggregate' in result
        )
            throw new Error('Remote response must match the requested startRow and contain rows');
        const reported =
            result.rowCount === undefined ? undefined : snapshotRowCount(result.rowCount);
        const exact = reported?.kind !== 'estimated' ? reported : undefined;
        const expected = exact
            ? Math.max(0, Math.min(request.endRow, exact.count) - request.startRow)
            : request.endRow - request.startRow;
        if (result.rows.length !== expected)
            throw new Error(
                'Remote response length must fill its range or establish an exact terminal count',
            );
        let count = this.count;
        if (
            reported &&
            request.requestId >= this.countRequestId &&
            (reported.kind !== 'estimated' || count.kind === 'estimated')
        )
            count = reported;
        if (count.kind === 'estimated' && block.start + result.rows.length >= count.count)
            count = snapshotRowCount({
                kind: 'estimated',
                count: Math.min(
                    Number.MAX_SAFE_INTEGER,
                    block.start + result.rows.length + this.config.blockSize,
                ),
            });
        const required = Math.max(0, Math.min(request.endRow, count.count) - request.startRow);
        if (result.rows.length < required)
            throw new Error('Remote response is incomplete for the accepted row count');
        const rows: T[] = [];
        const ids: string[] = [];
        const seen = new Map<string, number>();
        for (let index = 0; index < result.rows.length; index++) {
            const row = result.rows[index];
            if (row === null || typeof row !== 'object' || Array.isArray(row))
                throw new Error('Remote rows must be nonsparse objects');
            const sourceIndex = block.start + index;
            if (sourceIndex >= count.count) continue;
            rows.push(row);
            if (!this.getRowId) continue;
            const id = this.getRowId(row, sourceIndex);
            if (
                this.destroyed ||
                request.generation !== this.generation ||
                this.blocks.get(block.start) !== block
            )
                return;
            if (typeof id !== 'string' || id.trim().length === 0)
                throw new Error('Remote row IDs must be nonempty strings');
            const previous = seen.get(id) ?? this.ids.get(id);
            if (
                seen.has(id) ||
                (previous !== undefined &&
                    previous !== sourceIndex &&
                    (previous < block.start || previous >= block.start + block.rows.length))
            ) {
                const collision = `${id}:${previous}:${sourceIndex}`;
                if (block.reportedCollision !== collision) {
                    block.reportedCollision = collision;
                    try {
                        console.warn('NextGrid remote duplicate row ID', {
                            strategy: 'remote',
                            generation: this.generation,
                            rowId: id.slice(0, 512),
                            sourceIndices: [previous, sourceIndex],
                        });
                    } catch {
                        /* Diagnostics cannot publish invalid rows. */
                    }
                }
                throw new Error(`Duplicate remote row ID "${id}"`);
            }
            seen.set(id, sourceIndex);
            ids.push(id);
        }
        if (
            this.destroyed ||
            request.generation !== this.generation ||
            this.blocks.get(block.start) !== block
        )
            return;
        const commit = this.prepareAcceptance?.(
            result as Readonly<RemoteFlatRowsResult<T>>,
            request,
            count,
        );
        if (
            this.destroyed ||
            request.generation !== this.generation ||
            this.blocks.get(block.start) !== block
        )
            return;
        commit?.();
        this.count = count;
        if (reported && count === reported) this.countRequestId = request.requestId;
        for (const [index, id] of block.ids.entries())
            if (this.ids.get(id) === block.start + index) this.ids.delete(id);
        block.rows = Object.freeze(rows);
        block.ids = Object.freeze(ids);
        block.error = undefined;
        block.reportedCollision = undefined;
        block.status = 'loaded';
        ids.forEach((id, index): void => {
            this.ids.set(id, block.start + index);
        });
        for (const other of this.blocks.values()) {
            if (other.start >= count.count) this.remove(other);
            else if (other.status === 'loaded' && other.start + other.rows.length > count.count) {
                const length = count.count - other.start;
                for (let index = length; index < other.ids.length; index++)
                    this.ids.delete(other.ids[index]);
                other.rows = Object.freeze(other.rows.slice(0, length));
                other.ids = Object.freeze(other.ids.slice(0, length));
            } else if (
                other.status === 'loaded' &&
                other.rows.length < Math.min(this.config.blockSize, count.count - other.start)
            ) {
                this.remove(other);
                if (this.desired.includes(other.start))
                    this.blocks.set(other.start, {
                        start: other.start,
                        status: 'queued',
                        rows: [],
                        ids: [],
                        attempts: 0,
                        ticket: null,
                    });
            }
        }
        this.evict();
    }

    private pump(): void {
        if (this.destroyed || this.pumping) return;
        this.pumping = true;
        let started = false;
        try {
            for (const start of this.desired) {
                if (this.active >= this.config.maxConcurrentRequests) break;
                const block = this.blocks.get(start);
                if (!block || block.status !== 'queued') continue;
                if (this.count.kind !== 'estimated' && start >= this.count.count) {
                    this.remove(block);
                    continue;
                }
                const controller = new AbortController();
                const request: Readonly<RemoteRowsRequest> = Object.freeze({
                    ...this.query,
                    startRow: start,
                    endRow:
                        this.count.kind === 'estimated'
                            ? Math.min(Number.MAX_SAFE_INTEGER, start + this.config.blockSize)
                            : Math.min(start + this.config.blockSize, this.count.count),
                    generation: this.generation,
                    requestId: ++this.requestSerial,
                    signal: controller.signal,
                });
                const ticket: Ticket<T> = { owner: this, block, request, controller };
                block.status = 'loading';
                block.attempts++;
                block.ticket = ticket;
                this.active++;
                started = true;
                try {
                    const promise = this.requestBudget
                        ? requestWithBudget(this.requestBudget, this.datasource!, request)
                        : this.datasource!.getRows(request);
                    observe(ticket, Promise.resolve(promise));
                } catch (error) {
                    this.settle(ticket, undefined, error);
                }
            }
        } finally {
            this.pumping = false;
        }
        if (started) this.notify();
    }

    private fail(block: Block<T>, request: Readonly<RemoteRowsRequest>, error: unknown): void {
        block.error = message(error);
        if (block.attempts <= this.config.retryCount && this.desired.includes(block.start)) {
            block.status = 'retrying';
            const ticket: Ticket<T> = { owner: this, block, request };
            block.ticket = ticket;
            ticket.timer = this.setTimer(
                scheduleRetry(ticket),
                this.config.retryDelayMs * 2 ** (block.attempts - 1),
            );
        } else block.status = 'error';
    }

    private isCurrent(ticket: Ticket<T>): boolean {
        return (
            !this.destroyed &&
            ticket.owner === this &&
            ticket.request !== null &&
            ticket.block !== null &&
            ticket.request.generation === this.generation &&
            this.blocks.get(ticket.block.start) === ticket.block &&
            ticket.block.ticket === ticket
        );
    }

    private remove(block: Block<T>): void {
        const ticket = block.ticket;
        const controller = ticket?.controller;
        const timer = ticket?.timer;
        if (ticket) {
            this.detach(ticket);
            if (block.status === 'loading') this.active--;
            block.ticket = null;
        }
        for (const [index, id] of block.ids.entries())
            if (this.ids.get(id) === block.start + index) this.ids.delete(id);
        this.blocks.delete(block.start);
        // Timer/abort hooks may synchronously destroy the owner or demand another block.
        // Retire all bookkeeping first so reentrancy cannot remove this ticket twice.
        if (timer !== undefined) this.clearTimer(timer);
        controller?.abort();
    }

    private detach(ticket: Ticket<T>): void {
        ticket.owner = null;
        ticket.request = null;
        ticket.block = null;
        ticket.controller = undefined;
        ticket.timer = undefined;
    }

    private evict(): void {
        const wanted = new Set(this.desired);
        for (const block of this.blocks.values()) {
            if (this.blocks.size <= this.capacity) break;
            if (!wanted.has(block.start)) this.remove(block);
        }
    }

    private reset(): void {
        this.generation++;
        for (const block of this.blocks.values()) this.remove(block);
        this.ids.clear();
        this.desired = [];
        this.capacity = this.config.maxBlocks;
        this.count = this.initialCount;
        this.countRequestId = 0;
    }

    private touch(block: Block<T>): void {
        this.blocks.delete(block.start);
        this.blocks.set(block.start, block);
    }
    private assertActive(): void {
        if (this.destroyed) throw new Error('Cannot use a destroyed remote block store');
    }
    private notify(): void {
        if (this.destroyed) return;
        try {
            this.onChange?.();
        } catch (error) {
            this.callbackError = message(error);
        }
    }
}

function requestWithBudget<T extends object>(
    budget: RemoteRequestBudget,
    datasource: RemoteDatasource<T>,
    request: Readonly<RemoteRowsRequest>,
): Promise<Readonly<RemoteRowsResult<T>>> {
    // The queued transport callback captures no child-store or grid instance.
    return budget.run(request.signal, () => datasource.getRows(request));
}

function assertDatasource<T extends object>(datasource: RemoteDatasource<T>): void {
    if (
        !datasource ||
        typeof datasource.getRows !== 'function' ||
        (datasource.destroy !== undefined && typeof datasource.destroy !== 'function')
    )
        throw new TypeError('Remote datasource must implement getRows and optional destroy');
}
function message(error: unknown): string {
    try {
        return (error instanceof Error ? error.message : String(error)).slice(0, 512);
    } catch {
        return 'Remote request failed';
    }
}
