import type { IndexRange, LegacyGridState, RowNode, PaginationState } from '../types';
import type { RemoteDataState, RemoteDatasource, RemoteQuery } from '../data/remote/RemoteTypes';
import { RemoteBlockStore, type RemoteBlockStoreOptions } from '../data/remote/RemoteBlockStore.ts';
import { snapshotRemoteQuery, assertRemoteDatasource } from '../data/remote/RemoteValidation.ts';
import {
    createPaginationProjection,
    type PaginationProjection,
} from '../data/client/ClientSidePagination.ts';
import type { SourceRowModel } from './RowModel';

export interface PreparedRemoteState {
    readonly rowCount: number;
    readonly totalRowCount: number;
    readonly pagination: Readonly<PaginationState>;
    readonly queryChanged: boolean;
    readonly commit: () => void;
}

/** Shared asynchronous range strategy; local processing is never run over its cache. */
export class RemoteRowModel<T extends object> implements SourceRowModel<T> {
    readonly kind: 'infinite' | 'serverSide';
    private readonly store: RemoteBlockStore<T>;
    private queryBase: Readonly<RemoteQuery>;
    private currentQuery: Readonly<RemoteQuery> = { sort: [], filters: {}, quickFilter: '' };
    private readonly initialCount: number;
    private projection: Readonly<PaginationProjection>;
    private queryKey = JSON.stringify({ sort: [], filters: {}, quickFilter: '' });
    private version = 0;
    private mappingVersion = 0;
    private changed = false;
    private destroyed = false;
    private identityGetter?: (row: T, index: number) => string;
    private providedId?: (row: T, index: number) => string;
    private onChange?: () => void;

    constructor(kind: 'infinite' | 'serverSide', options: Readonly<RemoteBlockStoreOptions<T>>) {
        this.kind = kind;
        this.onChange = options.onChange;
        this.providedId = options.getRowId;
        this.queryBase = snapshotRemoteQuery({
            ...options,
            sort: [],
            filters: {},
            quickFilter: '',
        });
        this.currentQuery = this.queryBase;
        this.store = new RemoteBlockStore({ ...options, onChange: (): void => this.dataChanged() });
        this.initialCount = this.store.getRowCount().count;
        this.projection = createPaginationProjection(this.initialCount, {
            enabled: false,
            page: 0,
            pageSize: 100,
        });
    }

    getSourceRowCount(): number {
        return this.store.getRowCount().count;
    }
    getTotalRowCount(): number {
        return this.store.getRowCount().count;
    }
    getDisplayedRowCount(): number {
        return this.projection.windowLength;
    }
    getDataVersion(): number {
        return this.version;
    }
    getMappingVersion(): number {
        return this.mappingVersion;
    }
    getAcceptedProcessingVersion(): number {
        return 0;
    }
    getRemoteDataState(): Readonly<RemoteDataState> {
        return this.store.getSnapshot();
    }
    getPaginationState(): Readonly<PaginationState> {
        return this.projection.pagination;
    }
    getRowCountState(): ReturnType<RemoteBlockStore<T>['getRowCount']> {
        return this.store.getRowCount();
    }
    getLoadedSourceIndices(): IterableIterator<number> {
        return this.store.getLoadedSourceIndices();
    }

    getSourceIndex(displayIndex: number): number | undefined {
        return Number.isSafeInteger(displayIndex) &&
            displayIndex >= 0 &&
            displayIndex < this.projection.windowLength
            ? this.projection.windowStart + displayIndex
            : undefined;
    }
    getDisplayIndex(sourceIndex: number): number | undefined {
        const index = sourceIndex - this.projection.windowStart;
        return Number.isSafeInteger(index) && index >= 0 && index < this.projection.windowLength
            ? index
            : undefined;
    }
    getRow(displayIndex: number): T | undefined {
        const index = this.getSourceIndex(displayIndex);
        return index === undefined ? undefined : this.store.getRow(index);
    }
    getSourceRow(index: number): T | undefined {
        return this.store.getRow(index);
    }
    getSourceIndexById(id: string): number | undefined {
        return this.store.getSourceIndexById(id);
    }
    getAcceptedRowId(index: number): string | undefined {
        return this.store.getAcceptedRowId(index);
    }
    hasRowIdLookup(): boolean {
        return true;
    }
    hasRowIdProvider(): boolean {
        return this.providedId !== undefined;
    }
    getProvidedRowId(row: T, index: number): string | undefined {
        return this.providedId?.(row, index);
    }
    setIdentityGetter(getter: ((row: T, index: number) => string) | undefined): void {
        this.identityGetter = getter;
    }

    getRowNode(displayIndex: number): RowNode<T> | undefined {
        const sourceIndex = this.getSourceIndex(displayIndex);
        if (sourceIndex === undefined) return undefined;
        const data = this.store.getRow(sourceIndex);
        return data === undefined
            ? undefined
            : {
                  id:
                      this.identityGetter?.(data, sourceIndex) ??
                      this.providedId?.(data, sourceIndex) ??
                      String(sourceIndex),
                  data,
                  displayIndex,
                  sourceIndex,
              };
    }

    getRowStatus(displayIndex: number): 'idle' | 'loading' | 'loaded' | 'error' {
        const sourceIndex = this.getSourceIndex(displayIndex);
        const status = sourceIndex === undefined ? 'idle' : this.store.getRowStatus(sourceIndex);
        return status === 'queued' || status === 'retrying' ? 'loading' : status;
    }

    prepareState(state: Readonly<LegacyGridState>): Readonly<PreparedRemoteState> {
        this.assertActive();
        const query = snapshotRemoteQuery({
            ...this.queryBase,
            sort: state.sort,
            filters: state.filters,
            quickFilter: state.quickFilter,
        });
        const key = JSON.stringify({
            sort: query.sort,
            filters: query.filters,
            quickFilter: query.quickFilter,
        });
        const queryChanged = key !== this.queryKey;
        const projection = createPaginationProjection(
            queryChanged ? this.initialCount : this.getTotalRowCount(),
            state.pagination,
        );
        const revision = this.version;
        return Object.freeze({
            rowCount: projection.windowLength,
            totalRowCount: projection.totalRowCount,
            pagination: projection.pagination,
            queryChanged,
            commit: (): void => {
                this.assertActive();
                if (revision !== this.version)
                    throw new Error('Cannot commit stale remote state candidate');
                if (queryChanged) this.store.setQuery(query);
                this.queryKey = key;
                this.currentQuery = query;
                this.projection = projection;
                this.mappingVersion++;
                this.version++;
                this.changed = true;
            },
        });
    }

    setRange(range: Readonly<IndexRange>): void {
        this.assertActive();
        const first = this.getSourceIndex(range.first);
        const last = this.getSourceIndex(range.last);
        this.store.setRange(
            first === undefined || last === undefined ? 0 : first,
            first === undefined || last === undefined ? -1 : last,
        );
    }
    prepareRefresh(
        datasource?: RemoteDatasource<T>,
        context?: Readonly<{ value: unknown }>,
    ): Readonly<PreparedRemoteState> {
        this.assertActive();
        if (datasource) assertRemoteDatasource<T>(datasource);
        const query = context
            ? snapshotRemoteQuery({ ...this.currentQuery, context: context.value })
            : this.currentQuery;
        const projection = createPaginationProjection(
            this.initialCount,
            this.projection.pagination,
        );
        const revision = this.version;
        return Object.freeze({
            rowCount: projection.windowLength,
            totalRowCount: projection.totalRowCount,
            pagination: projection.pagination,
            queryChanged: true,
            commit: (): void => {
                this.assertActive();
                if (revision !== this.version)
                    throw new Error('Cannot commit stale remote refresh');
                if (datasource) this.store.setDatasource(datasource);
                else this.store.refresh();
                if (context) {
                    this.store.setQuery(query);
                    this.queryBase = snapshotRemoteQuery({
                        ...this.queryBase,
                        context: context.value,
                    });
                }
                this.currentQuery = query;
                this.projection = projection;
                this.mappingVersion++;
                this.version++;
                this.changed = true;
            },
        });
    }
    consumeChanges(): boolean {
        const changed = this.changed;
        this.changed = false;
        return changed;
    }
    setRemoteDatasource(datasource: RemoteDatasource<T>): void {
        this.prepareRefresh(datasource).commit();
    }
    retryFailedRows(): void {
        this.assertActive();
        this.store.retryFailed();
    }
    invalidate(): void {
        this.prepareRefresh().commit();
    }
    destroy(): void {
        if (this.destroyed) return;
        this.destroyed = true;
        this.onChange = undefined;
        this.identityGetter = undefined;
        this.providedId = undefined;
        this.queryBase = snapshotRemoteQuery({ sort: [], filters: {}, quickFilter: '' });
        this.currentQuery = this.queryBase;
        this.store.destroy();
    }

    private dataChanged(): void {
        if (this.destroyed) return;
        const count = this.store.getRowCount().count;
        if (count !== this.projection.totalRowCount) {
            this.projection = createPaginationProjection(count, this.projection.pagination);
            this.mappingVersion++;
        }
        this.version++;
        this.changed = true;
        this.onChange?.();
    }
    private assertActive(): void {
        if (this.destroyed) throw new Error('Cannot use a destroyed remote row model');
    }
}

export class InfiniteRowModel<T extends object> extends RemoteRowModel<T> {
    constructor(options: Readonly<RemoteBlockStoreOptions<T>>) {
        super('infinite', options);
    }
}
export class ServerSideRowModel<T extends object> extends RemoteRowModel<T> {
    constructor(options: Readonly<RemoteBlockStoreOptions<T>>) {
        super('serverSide', options);
    }
}
