import type { IndexRange, LegacyGridState, PaginationState, RowNode } from '../types';
import type {
    RemoteQuery,
    ViewportDatasource,
    ViewportDataState,
} from '../data/remote/RemoteTypes';
import {
    ViewportDataStore,
    type ViewportDataStoreOptions,
} from '../data/remote/ViewportDataStore.ts';
import { snapshotRemoteQuery, assertViewportDatasource } from '../data/remote/RemoteValidation.ts';
import {
    createPaginationProjection,
    type PaginationProjection,
} from '../data/client/ClientSidePagination.ts';
import type { PreparedRemoteState } from './RemoteRowModel';
import type { SourceRowModel } from './RowModel';

export class ViewportRowModel<T extends object> implements SourceRowModel<T> {
    readonly kind = 'viewport' as const;
    private readonly store: ViewportDataStore<T>;
    private queryBase: Readonly<RemoteQuery>;
    private currentQuery: Readonly<RemoteQuery> = { sort: [], filters: {}, quickFilter: '' };
    private readonly initialCount: number;
    private projection: Readonly<PaginationProjection>;
    private queryKey = JSON.stringify({ sort: [], filters: {}, quickFilter: '' });
    private version = 0;
    private mappingVersion = 0;
    private changeRevision = 0;
    private observedStoreRevision = 0;
    private acknowledgedRevision = 0;
    private destroyed = false;
    private identityGetter?: (row: T, index: number) => string;
    private providedId?: (row: T, index: number) => string;
    private onChange?: () => void;

    constructor(options: Readonly<ViewportDataStoreOptions<T>>) {
        this.onChange = options.onChange;
        this.providedId = options.getRowId;
        this.queryBase = snapshotRemoteQuery({
            sort: [],
            filters: {},
            quickFilter: '',
            context: options.context,
        });
        this.currentQuery = this.queryBase;
        this.store = new ViewportDataStore({ ...options, onChange: (): void => this.onChange?.() });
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
    getDatasourceRevision(): number {
        const revision = this.store.getRevision();
        this.changeRevision += revision - this.observedStoreRevision;
        this.observedStoreRevision = revision;
        return this.changeRevision;
    }
    getPendingDatasourceRevision(): number | null {
        if (this.destroyed) return null;
        const revision = this.getDatasourceRevision();
        return revision > this.acknowledgedRevision ? revision : null;
    }
    getDatasourceOwner(): object {
        return this.store;
    }
    getDatasourceGeneration(): number {
        return this.store.getGeneration();
    }
    acknowledgeDatasourceRevision(revision: number, owner: object, generation: number): boolean {
        if (
            this.destroyed ||
            owner !== this.store ||
            generation !== this.store.getGeneration() ||
            !Number.isSafeInteger(revision) ||
            revision < 0 ||
            revision > this.getDatasourceRevision()
        )
            return false;
        this.acknowledgedRevision = Math.max(this.acknowledgedRevision, revision);
        return true;
    }
    getMappingVersion(): number {
        return this.mappingVersion;
    }
    getSourceIdentityRevision(): number {
        return this.store.getSourceIdentityRevision();
    }
    getAcceptedProcessingVersion(): number {
        return 0;
    }
    getRemoteDataState(): Readonly<ViewportDataState> {
        return this.store.getSnapshot();
    }
    getPaginationState(): Readonly<PaginationState> {
        return this.projection.pagination;
    }
    getRowCountState(): ReturnType<ViewportDataStore<T>['getRowCount']> {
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
        const index = this.getSourceIndex(displayIndex);
        if (index === undefined) return 'idle';
        return this.store.getRow(index) !== undefined
            ? 'loaded'
            : this.store.getError()
              ? 'error'
              : 'loading';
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
                    throw new Error('Cannot commit stale viewport state candidate');
                if (queryChanged) this.store.setQuery(query);
                this.queryKey = key;
                this.currentQuery = query;
                this.projection = projection;
                this.mappingVersion++;
                this.version++;
                this.changeRevision++;
            },
        });
    }

    setRange(range: Readonly<IndexRange>): void {
        this.assertActive();
        const generation = this.store.getGeneration();
        const first = this.getSourceIndex(range.first);
        const last = this.getSourceIndex(range.last);
        this.store.setRange(
            first === undefined || last === undefined ? 0 : first,
            first === undefined || last === undefined ? -1 : last,
        );
        if (generation !== this.store.getGeneration()) {
            // Availability has a new request token; payload publication advances dataVersion.
            this.changeRevision++;
            this.onChange?.();
        }
    }
    prepareRefresh(
        datasource?: ViewportDatasource<T>,
        context?: Readonly<{ value: unknown }>,
    ): Readonly<PreparedRemoteState> {
        this.assertActive();
        if (datasource) assertViewportDatasource<T>(datasource);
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
                    throw new Error('Cannot commit stale viewport refresh');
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
                this.resetProjection();
            },
        });
    }
    flushPendingDatasourceChanges(): void {
        if (this.store.flush()) {
            const projection = createPaginationProjection(
                this.store.getRowCount().count,
                this.projection.pagination,
            );
            if (
                projection.totalRowCount !== this.projection.totalRowCount ||
                projection.windowStart !== this.projection.windowStart ||
                projection.windowLength !== this.projection.windowLength
            )
                this.mappingVersion++;
            this.projection = projection;
            this.version++;
        }
    }
    consumeChanges(): boolean {
        this.flushPendingDatasourceChanges();
        const revision = this.getPendingDatasourceRevision();
        return (
            revision !== null &&
            this.acknowledgeDatasourceRevision(revision, this.store, this.store.getGeneration())
        );
    }
    setViewportDatasource(datasource: ViewportDatasource<T>): void {
        this.prepareRefresh(datasource).commit();
    }
    retryFailedRows(): void {
        this.invalidate();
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
    private resetProjection(): void {
        this.projection = createPaginationProjection(this.initialCount, this.projection.pagination);
        this.version++;
        this.mappingVersion++;
        this.changeRevision++;
        this.onChange?.();
    }
    private assertActive(): void {
        if (this.destroyed) throw new Error('Cannot use a destroyed viewport row model');
    }
}
