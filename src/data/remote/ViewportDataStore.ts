import type {
    RemoteQuery,
    RemoteRowCount,
    ViewportConsumer,
    ViewportDataOptions,
    ViewportDataState,
    ViewportDatasource,
    ViewportRowsRequest,
    ViewportRowsUpdate,
    ViewportSubscription,
} from './RemoteTypes';
import { snapshotRemoteQuery, snapshotRowCount } from './RemoteValidation.ts';

export interface ViewportDataStoreOptions<T extends object> extends ViewportDataOptions {
    readonly datasource: ViewportDatasource<T>;
    readonly getRowId?: (row: T, index: number) => string;
    readonly onChange?: () => void;
}
interface RowVersion<T extends object> {
    readonly data: T;
    readonly version: number;
    readonly id?: string;
}
interface Connection<T extends object> {
    owner: ViewportDataStore<T> | null;
}

function consumerFor<T extends object>(connection: Connection<T>): Readonly<ViewportConsumer<T>> {
    return Object.freeze({
        push: (update: Readonly<ViewportRowsUpdate<T>>): void => {
            connection.owner?.push(update);
        },
        error: (generation: number, message: string): void => {
            connection.owner?.reportError(generation, message);
        },
    });
}

/** Stores only the requested live window; pending mutations publish in the Grid frame. */
export class ViewportDataStore<T extends object> {
    private datasource: ViewportDatasource<T> | null;
    private subscription: ViewportSubscription | null = null;
    private connection: Connection<T> | null = null;
    private getRowId?: (row: T, index: number) => string;
    private onChange?: () => void;
    private query = snapshotRemoteQuery({ sort: [], filters: {}, quickFilter: '' });
    private readonly initialCount: Readonly<RemoteRowCount>;
    private count: Readonly<RemoteRowCount>;
    private countVersion = -1;
    private pendingCount: {
        readonly value: Readonly<RemoteRowCount>;
        readonly version: number;
    } | null = null;
    private readonly rows = new Map<number, RowVersion<T>>();
    private readonly pending = new Map<number, RowVersion<T>>();
    private readonly ids = new Map<string, number>();
    private generation = 0;
    private revision = 0;
    private identityRevision = 0;
    private range: Readonly<{ first: number; last: number }> | null = null;
    private dirty = false;
    private error?: string;
    private pendingError?: string;
    private destroyed = false;
    private reportedCollision?: string;

    constructor(options: Readonly<ViewportDataStoreOptions<T>>) {
        assertDatasource(options.datasource);
        this.datasource = options.datasource;
        this.getRowId = options.getRowId;
        this.onChange = options.onChange;
        this.initialCount = snapshotRowCount(
            options.initialRowCount ?? { kind: 'estimated', count: 1000 },
        );
        this.count = this.initialCount;
        this.query = snapshotRemoteQuery({
            sort: [],
            filters: {},
            quickFilter: '',
            context: options.context,
        });
    }

    getRow(index: number): T | undefined {
        return this.rows.get(index)?.data;
    }
    getRowCount(): Readonly<RemoteRowCount> {
        return this.count;
    }
    getGeneration(): number {
        return this.generation;
    }
    getRevision(): number {
        return this.revision;
    }
    getSourceIdentityRevision(): number {
        return this.identityRevision;
    }
    getError(): string | undefined {
        return this.error;
    }
    getSourceIndexById(id: string): number | undefined {
        return this.ids.get(id);
    }
    getAcceptedRowId(index: number): string | undefined {
        return this.rows.get(index)?.id;
    }
    getLoadedSourceIndices(): IterableIterator<number> {
        return this.rows.keys();
    }
    getSnapshot(): Readonly<ViewportDataState> {
        return Object.freeze({
            generation: this.generation,
            rowCount: this.count,
            firstRow: this.range?.first ?? 0,
            lastRow: this.range?.last ?? -1,
            loadedRows: this.rows.size,
            pendingRows: this.pending.size,
            connected: this.subscription !== null,
            ...(this.error === undefined ? {} : { error: this.error }),
        });
    }

    setRange(first: number, last: number): void {
        this.assertActive();
        if (
            !Number.isSafeInteger(first) ||
            !Number.isSafeInteger(last) ||
            first < 0 ||
            (last < first && !(first === 0 && last === -1))
        )
            throw new RangeError('Viewport range must be ordered nonnegative indices or 0:-1');
        last = Math.min(last, this.count.count - 1);
        if (first > last) {
            first = 0;
            last = -1;
        }
        if (this.range?.first === first && this.range.last === last) return;
        this.generation++;
        this.revision++;
        this.reportedCollision = undefined;
        this.range = Object.freeze({ first, last });
        this.pending.clear();
        this.pendingCount = null;
        this.countVersion = -1;
        this.dirty = false;
        this.error = undefined;
        this.pendingError = undefined;
        for (const [index, row] of this.rows) {
            if (index < first || index > last) this.rows.delete(index);
            else this.rows.set(index, { data: row.data, version: -1, id: row.id });
        }
        this.rebuildIds();
        const generation = this.generation;
        try {
            if (!this.subscription) {
                const connection: Connection<T> = { owner: this };
                this.connection = connection;
                let subscription: ViewportSubscription;
                try {
                    subscription = this.datasource!.connect(consumerFor(connection));
                } catch (error) {
                    connection.owner = null;
                    if (this.connection === connection) this.connection = null;
                    throw error;
                }
                if (
                    this.destroyed ||
                    this.connection !== connection ||
                    this.generation !== generation
                ) {
                    connection.owner = null;
                    try {
                        subscription?.destroy?.();
                    } catch {
                        /* Preserve the retired generation. */
                    }
                    return;
                }
                if (
                    !subscription ||
                    typeof subscription.setViewport !== 'function' ||
                    typeof subscription.destroy !== 'function'
                ) {
                    connection.owner = null;
                    try {
                        subscription?.destroy?.();
                    } catch {
                        /* Preserve the invalid subscription error. */
                    }
                    throw new Error('Viewport connect must return setViewport/destroy methods');
                }
                this.subscription = subscription;
            }
            const request: Readonly<ViewportRowsRequest> = Object.freeze({
                ...this.query,
                firstRow: first,
                lastRow: last,
                generation: this.generation,
            });
            this.subscription.setViewport(request);
        } catch (error) {
            this.reportError(generation, safeMessage(error));
        }
    }

    push(update: Readonly<ViewportRowsUpdate<T>>): void {
        if (this.destroyed || !this.range || update?.generation !== this.generation) return;
        try {
            if (
                !Number.isSafeInteger(update.version) ||
                update.version < 0 ||
                !Number.isSafeInteger(update.startRow) ||
                update.startRow < 0 ||
                !Array.isArray(update.rows)
            )
                throw new Error('Viewport update requires a nonnegative version/startRow and rows');
            if (
                update.rows.length > 0 &&
                (update.startRow < this.range.first ||
                    update.startRow + update.rows.length - 1 > this.range.last)
            )
                return;
            let nextCount =
                update.rowCount !== undefined &&
                update.version > Math.max(this.countVersion, this.pendingCount?.version ?? -1)
                    ? { value: snapshotRowCount(update.rowCount), version: update.version }
                    : null;
            let effectiveCount = nextCount?.value ?? this.pendingCount?.value ?? this.count;
            const changed = new Map<number, RowVersion<T>>();
            for (let offset = 0; offset < update.rows.length; offset++) {
                const index = update.startRow + offset;
                const data = update.rows[offset];
                if (data === null || typeof data !== 'object' || Array.isArray(data))
                    throw new Error('Viewport rows must be nonsparse objects');
                if (index >= effectiveCount.count)
                    throw new Error('Viewport rows exceed the reported count');
                const previous = this.pending.get(index) ?? this.rows.get(index);
                if (previous === undefined || update.version > previous.version) {
                    const id = this.getRowId?.(data, index);
                    if (this.destroyed || update.generation !== this.generation) return;
                    if (this.getRowId && (typeof id !== 'string' || id.trim().length === 0))
                        throw new Error('Viewport row IDs must be nonempty strings');
                    changed.set(index, { data, version: update.version, id });
                }
            }
            if (changed.size === 0 && !nextCount) return;
            if (this.destroyed || update.generation !== this.generation) return;
            if (
                nextCount &&
                nextCount.version <= Math.max(this.countVersion, this.pendingCount?.version ?? -1)
            )
                nextCount = null;
            effectiveCount = nextCount?.value ?? this.pendingCount?.value ?? this.count;
            for (const [index, row] of changed) {
                const latest = this.pending.get(index) ?? this.rows.get(index);
                if (index >= effectiveCount.count || (latest && latest.version >= row.version))
                    changed.delete(index);
            }
            if (changed.size === 0 && !nextCount) return;
            const candidate = new Map([...this.rows, ...this.pending, ...changed]);
            this.validateIds(candidate, effectiveCount.count);
            for (const [index, row] of changed) this.pending.set(index, row);
            if (nextCount) this.pendingCount = nextCount;
            this.pendingError = undefined;
            this.markPending();
        } catch (error) {
            this.reportError(update.generation, safeMessage(error));
        }
    }

    reportError(generation: number, message: string): void {
        if (this.destroyed || generation !== this.generation) return;
        if (!this.dirty && this.error === message) return;
        this.pendingError =
            typeof message === 'string' ? message.slice(0, 512) : 'Viewport datasource failed';
        this.markPending();
    }

    flush(): boolean {
        if (this.destroyed || !this.dirty) return false;
        if (this.pendingCount) {
            this.count = this.pendingCount.value;
            this.countVersion = this.pendingCount.version;
            this.pendingCount = null;
        }
        let identityChanged = false;
        for (const [index, row] of this.pending) {
            const previous = this.rows.get(index);
            if (previous && previous.id !== row.id) identityChanged = true;
            this.rows.set(index, row);
        }
        if (identityChanged) this.identityRevision++;
        this.pending.clear();
        for (const index of this.rows.keys())
            if (index >= this.count.count) this.rows.delete(index);
        this.error = this.pendingError;
        this.dirty = false;
        this.rebuildIds();
        return true;
    }

    setQuery(query: Readonly<RemoteQuery>): void {
        this.assertActive();
        const snapshot = snapshotRemoteQuery(query);
        this.reset();
        this.query = snapshot;
    }
    refresh(): void {
        this.assertActive();
        this.disconnect();
        this.reset();
    }
    setDatasource(datasource: ViewportDatasource<T>): void {
        this.assertActive();
        assertDatasource(datasource);
        if (datasource !== this.datasource) this.disconnect();
        this.datasource = datasource;
        this.reset();
    }
    destroy(): void {
        if (this.destroyed) return;
        this.destroyed = true;
        this.onChange = undefined;
        this.getRowId = undefined;
        this.reset();
        this.disconnect();
        this.datasource = null;
        this.query = snapshotRemoteQuery({ sort: [], filters: {}, quickFilter: '' });
    }

    private validateIds(
        rows: ReadonlyMap<number, RowVersion<T>>,
        count: number,
    ): Map<string, number> {
        const ids = new Map<string, number>();
        if (!this.getRowId) return ids;
        for (const [index, row] of rows) {
            if (index >= count) continue;
            const id = row.id;
            if (typeof id !== 'string' || id.trim().length === 0)
                throw new Error('Viewport row IDs must be nonempty strings');
            if (ids.has(id)) {
                const collision = `${id}:${ids.get(id)}:${index}`;
                if (this.reportedCollision !== collision) {
                    this.reportedCollision = collision;
                    try {
                        console.warn('NextGrid viewport duplicate row ID', {
                            strategy: 'viewport',
                            generation: this.generation,
                            rowId: id.slice(0, 512),
                            sourceIndices: [ids.get(id), index],
                        });
                    } catch {
                        /* Keep invalid pushes atomic. */
                    }
                }
                throw new Error(`Duplicate viewport row ID "${id}"`);
            }
            ids.set(id, index);
        }
        return ids;
    }
    private rebuildIds(): void {
        const ids = this.validateIds(this.rows, this.count.count);
        this.ids.clear();
        for (const [id, index] of ids) this.ids.set(id, index);
    }
    private markPending(): void {
        this.revision++;
        if (this.dirty) return;
        this.dirty = true;
        try {
            this.onChange?.();
        } catch (error) {
            this.pendingError = safeMessage(error);
        }
    }
    private reset(): void {
        this.generation++;
        this.revision++;
        this.identityRevision++;
        this.reportedCollision = undefined;
        this.range = null;
        this.rows.clear();
        this.ids.clear();
        this.pending.clear();
        this.pendingCount = null;
        this.count = this.initialCount;
        this.countVersion = -1;
        this.error = undefined;
        this.pendingError = undefined;
        this.dirty = false;
    }
    private disconnect(): void {
        if (this.connection) this.connection.owner = null;
        this.connection = null;
        const subscription = this.subscription;
        this.subscription = null;
        try {
            subscription?.destroy();
        } catch (error) {
            this.error = safeMessage(error);
        }
    }
    private assertActive(): void {
        if (this.destroyed) throw new Error('Cannot use a destroyed viewport data store');
    }
}

function assertDatasource<T extends object>(datasource: ViewportDatasource<T>): void {
    if (!datasource || typeof datasource.connect !== 'function')
        throw new TypeError('Viewport datasource must implement connect');
}
function safeMessage(error: unknown): string {
    try {
        return (error instanceof Error ? error.message : String(error)).slice(0, 512);
    } catch {
        return 'Viewport datasource failed';
    }
}
