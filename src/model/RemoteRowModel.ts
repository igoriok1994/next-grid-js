import type { IndexRange, LegacyGridState, RowNode, PaginationState } from '../types';
import type {
    RemoteDataState,
    RemoteDatasource,
    RemoteQuery,
    RemoteRowCount,
    RemoteCacheOptions,
    RemoteDataOptions,
} from '../data/remote/RemoteTypes';
import { RemoteBlockStore, type RemoteBlockStoreOptions } from '../data/remote/RemoteBlockStore.ts';
import {
    RemoteHierarchyStore,
    type RemoteHierarchyStoreOptions,
    type PreparedRemoteHierarchyExpansion,
    type RemoteHierarchyAnchor,
} from '../data/remote/RemoteHierarchyStore.ts';
import type { HierarchyExpansionState } from '../data/hierarchy/HierarchyTypes';
import {
    snapshotRemoteQuery,
    assertRemoteDatasource,
    normalizeRemoteCache,
    snapshotRowCount,
    remoteProcessingQueryKey,
    normalizeHierarchyMetadataLimit,
} from '../data/remote/RemoteValidation.ts';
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

export interface PreparedRemoteHierarchyState<T extends object> extends PreparedRemoteState {
    readonly hierarchy: Readonly<PreparedRemoteHierarchyExpansion<T>>;
    readonly assertCanCommit: () => void;
    readonly dispose: () => void;
}

export interface PreparedRemoteConfiguration<T extends object> extends PreparedRemoteState {
    readonly hierarchyStore: RemoteHierarchyStore<T> | null;
    readonly hierarchyChange?: Readonly<PreparedRemoteHierarchyExpansion<T>>;
    assertCanCommit(): void;
    dispose(): void;
}

type Backend<T extends object> = RemoteBlockStore<T> | RemoteHierarchyStore<T>;
type RemoteRowModelOptions<T extends object> = RemoteBlockStoreOptions<T> &
    Pick<RemoteDataOptions, 'maxHierarchyMetadataEntries'> & {
        readonly rowHeights?: RemoteHierarchyStoreOptions<T>['rowHeights'];
    };
type BackendSettings<T extends object> = Required<RemoteCacheOptions> & {
    readonly initialRowCount: Readonly<RemoteRowCount>;
} & Pick<
        RemoteBlockStoreOptions<T>,
        'setTimer' | 'clearTimer' | 'requestBudget' | 'projectResponse' | 'prepareAcceptance'
    >;
type HierarchyQueryPatch = Pick<
    RemoteQuery,
    'valueCols' | 'aggregationScope' | 'groupTotals' | 'grandTotal' | 'context'
>;

export type RemoteHierarchyConfiguration = Pick<
    RemoteHierarchyStoreOptions<object>,
    | 'rowGroupCols'
    | 'aggregateNames'
    | 'maxHierarchyMetadataEntries'
    | 'defaultExpandedDepth'
    | 'expansion'
>;

/** Shared asynchronous range strategy; local processing is never run over its cache. */
export class RemoteRowModel<T extends object> implements SourceRowModel<T> {
    declare private readonly rowHeights: RemoteHierarchyStoreOptions<T>['rowHeights'];
    readonly kind: 'infinite' | 'serverSide';
    private store: Backend<T>;
    private hierarchyStore: RemoteHierarchyStore<T> | null;
    private datasource: RemoteDatasource<T> | null;
    private readonly ownsDatasource: boolean;
    private backendSettings: Readonly<BackendSettings<T>> | null;
    private hierarchyConfiguration: Readonly<RemoteHierarchyConfiguration> | null;
    private hierarchyMetadataLimit: number;
    private readonly stagedBackends = new Set<Backend<T>>();
    private readonly configurationCandidates = new WeakSet<Readonly<PreparedRemoteState>>();
    private transitioning = false;
    private callbackError?: string;
    private hierarchyVersion = 0;
    private configurationVersion = 0;
    private sourceIdentityRevision = 0;
    private identityGeneration: number;
    private identitySourceRevision: number;
    private queryBase: Readonly<RemoteQuery>;
    private currentQuery: Readonly<RemoteQuery> = { sort: [], filters: {}, quickFilter: '' };
    private initialCount: number;
    private projection: Readonly<PaginationProjection>;
    private queryKey = JSON.stringify({ sort: [], filters: {}, quickFilter: '' });
    private version = 0;
    private dataVersion = 0;
    private hierarchyDataVersion = 0;
    private mappingVersion = 0;
    private changeRevision = 0;
    private acknowledgedRevision = 0;
    private destroyed = false;
    private identityGetter?: (row: T, index: number) => string;
    private providedId?: (row: T, index: number) => string;
    private onChange?: () => void;

    constructor(
        kind: 'infinite' | 'serverSide',
        options: Readonly<RemoteRowModelOptions<T>>,
        hierarchy?: Readonly<RemoteHierarchyConfiguration>,
    ) {
        if (options.rowHeights)
            this.rowHeights = Object.freeze({
                estimate: options.rowHeights.estimate,
                minHeight: options.rowHeights.minHeight,
                maxHeight: options.rowHeights.maxHeight,
            });
        if (hierarchy && kind !== 'serverSide')
            throw new Error('Remote hierarchy requires the serverSide row strategy');
        this.hierarchyMetadataLimit = normalizeHierarchyMetadataLimit(
            hierarchy?.maxHierarchyMetadataEntries ?? options.maxHierarchyMetadataEntries,
        );
        this.kind = kind;
        assertRemoteDatasource<T>(options.datasource);
        this.datasource = options.datasource;
        this.ownsDatasource = options.ownsDatasource !== false;
        this.backendSettings = Object.freeze({
            ...normalizeRemoteCache(options),
            initialRowCount: snapshotRowCount(
                options.initialRowCount ?? { kind: 'estimated', count: 1000 },
            ),
            setTimer: options.setTimer,
            clearTimer: options.clearTimer,
            requestBudget: options.requestBudget,
            projectResponse: options.projectResponse,
            prepareAcceptance: options.prepareAcceptance,
        });
        this.onChange = options.onChange;
        this.providedId = options.getRowId;
        this.queryBase = snapshotRemoteQuery({
            ...options,
            ...(hierarchy ? { rowGroupCols: hierarchy.rowGroupCols } : {}),
            sort: [],
            filters: {},
            quickFilter: '',
        });
        this.currentQuery = this.queryBase;
        this.hierarchyConfiguration = hierarchy
            ? snapshotConfiguration({
                  ...hierarchy,
                  maxHierarchyMetadataEntries: this.hierarchyMetadataLimit,
              })
            : null;
        this.store = this.createBackend(
            this.hierarchyConfiguration,
            this.queryBase,
            options.initialGeneration ?? 0,
        );
        this.hierarchyStore = this.store instanceof RemoteHierarchyStore ? this.store : null;
        this.identityGeneration = this.store.getGeneration();
        this.identitySourceRevision = this.hierarchyStore?.getSourceIdentityRevision() ?? 0;
        this.initialCount = this.store.getRowCount().count;
        this.projection = createPaginationProjection(this.initialCount, {
            enabled: false,
            page: 0,
            pageSize: 100,
        });
    }

    getSourceRowCount(): number {
        return this.hierarchyStore?.getSourceSlotCount() ?? this.store.getRowCount().count;
    }
    getTotalRowCount(): number {
        return this.store.getRowCount().count;
    }
    getDisplayedRowCount(): number {
        return this.projection.windowLength;
    }
    getDataVersion(): number {
        return this.dataVersion;
    }
    /** Candidate freshness includes availability/authored changes, not only source values. */
    getChangeVersion(): number {
        return this.version;
    }
    getDatasourceRevision(): number {
        return this.changeRevision;
    }
    getPendingDatasourceRevision(): number | null {
        return !this.destroyed && this.changeRevision > this.acknowledgedRevision
            ? this.changeRevision
            : null;
    }
    getDatasourceOwner(): object {
        return this.store;
    }
    getDatasourceGeneration(): number {
        return this.store.getGeneration();
    }
    flushPendingDatasourceChanges(): void {
        // Remote stores publish accepted responses before notifying the row model.
    }
    acknowledgeDatasourceRevision(revision: number, owner: object, generation: number): boolean {
        if (
            this.destroyed ||
            owner !== this.store ||
            generation !== this.store.getGeneration() ||
            !Number.isSafeInteger(revision) ||
            revision < 0 ||
            revision > this.changeRevision
        )
            return false;
        this.acknowledgedRevision = Math.max(this.acknowledgedRevision, revision);
        return true;
    }
    getSourceIdentityRevision(): number {
        return this.sourceIdentityRevision;
    }
    getMappingVersion(): number {
        return this.mappingVersion;
    }
    getAcceptedProcessingVersion(): number {
        return 0;
    }
    getRemoteDataState(): Readonly<RemoteDataState> {
        const snapshot = this.store.getSnapshot();
        return this.callbackError === undefined
            ? snapshot
            : Object.freeze({ ...snapshot, callbackError: this.callbackError });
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
    getHierarchyStore(): RemoteHierarchyStore<T> | null {
        return this.hierarchyStore;
    }
    captureHierarchyAnchor(displayIndex: number): Readonly<RemoteHierarchyAnchor> | null {
        const rank = this.getAbsoluteRank(displayIndex);
        return rank === undefined ? null : (this.hierarchyStore?.captureAnchor(rank) ?? null);
    }
    resolveHierarchyAnchor(anchor: Readonly<RemoteHierarchyAnchor>): number | undefined {
        const rank = this.hierarchyStore?.resolveAnchor(anchor);
        if (rank === undefined) return undefined;
        const index = rank - this.projection.windowStart;
        return index >= 0 && index < this.projection.windowLength ? index : undefined;
    }
    setHierarchyMetadataLimit(limit: number): boolean {
        this.assertActive();
        if (!this.hierarchyStore || !this.hierarchyConfiguration)
            throw new Error('Metadata budget requires active serverSide hierarchy');
        if (!this.hierarchyStore.setMetadataLimit(limit)) return false;
        this.hierarchyMetadataLimit = limit;
        this.hierarchyConfiguration = snapshotConfiguration({
            ...this.hierarchyConfiguration,
            maxHierarchyMetadataEntries: limit,
        });
        this.configurationVersion++;
        return true;
    }
    assertCanCommitConfiguration(change: Readonly<PreparedRemoteConfiguration<T>>): void {
        if (!this.configurationCandidates.has(change))
            throw new Error('Remote configuration candidate belongs to another owner');
        change.assertCanCommit();
    }
    ownsPreparedConfiguration(
        change: Readonly<PreparedRemoteState>,
    ): change is Readonly<PreparedRemoteConfiguration<T>> {
        return this.configurationCandidates.has(change);
    }

    /** Prepare a non-owning cache; only commit retires the accepted backend. */
    prepareHierarchyConfiguration(
        hierarchy: Readonly<RemoteHierarchyConfiguration> | null,
        patch: Readonly<HierarchyQueryPatch> = {},
        processing?: Readonly<LegacyGridState>,
        refresh?: Readonly<{ datasource?: RemoteDatasource<T> }>,
    ): Readonly<PreparedRemoteConfiguration<T>> | null {
        this.assertActive();
        if (this.kind !== 'serverSide')
            throw new Error('Hierarchy configuration requires serverSide rows');
        if (refresh?.datasource) assertRemoteDatasource<T>(refresh.datasource);
        const datasource = refresh?.datasource ?? this.datasource!;
        const previousState = this.hierarchyStore?.getHierarchyState();
        const sameSchema =
            hierarchy &&
            previousState?.mode === 'group' &&
            hierarchy.rowGroupCols.length === previousState.columns.length &&
            hierarchy.rowGroupCols.every((id, index) => id === previousState.columns[index]);
        const configuration = hierarchy
            ? snapshotConfiguration({
                  ...hierarchy,
                  maxHierarchyMetadataEntries:
                      hierarchy.maxHierarchyMetadataEntries ??
                      this.hierarchyConfiguration?.maxHierarchyMetadataEntries ??
                      this.hierarchyMetadataLimit,
                  ...(sameSchema && hierarchy.expansion === undefined
                      ? {
                            expansion: {
                                defaultExpandedDepth: hierarchy.defaultExpandedDepth ?? 0,
                                overrides: previousState.expansion.overrides,
                            },
                        }
                      : {}),
              })
            : null;
        const query = snapshotRemoteQuery({
            ...this.currentQuery,
            ...patch,
            ...(processing
                ? {
                      sort: processing.sort,
                      filters: processing.filters,
                      quickFilter: processing.quickFilter,
                  }
                : {}),
            rowGroupCols: configuration?.rowGroupCols ?? [],
            groupKeys: [],
            ...(configuration ? {} : { valueCols: [], groupTotals: false, grandTotal: false }),
        });
        const sameQuery =
            remoteProcessingQueryKey(query) === remoteProcessingQueryKey(this.currentQuery) &&
            query.context === this.currentQuery.context;
        if (!refresh && !configuration && !this.hierarchyStore && sameQuery) return null;
        const next = this.createBackend(
            configuration,
            query,
            this.store.getGeneration() + 1,
            datasource,
        );
        const nextHierarchy = next instanceof RemoteHierarchyStore ? next : null;
        if (
            !refresh &&
            sameQuery &&
            nextHierarchy &&
            this.hierarchyStore &&
            sameConfigurationBudgets(configuration!, this.hierarchyConfiguration!)
        ) {
            const state = nextHierarchy.getHierarchyState();
            next.destroy();
            if (state.mode !== 'group') throw new Error('Expected grouping configuration');
            return this.prepareHierarchyProjectionConfiguration(
                state.expansion,
                processing?.pagination,
            );
        }
        const initialCount = next.getRowCount().count;
        const projection = createPaginationProjection(
            initialCount,
            processing?.pagination ?? this.projection.pagination,
        );
        const revision = this.version;
        const generation = next.getGeneration();
        const index = nextHierarchy?.getIndex();
        const indexVersion = index?.getVersion();
        const stateVersion = nextHierarchy?.getHierarchyVersion();
        const configurationVersion = this.configurationVersion;
        let consumed = false;
        this.stagedBackends.add(next);
        const assertCanCommit = (): void => {
            this.assertActive();
            if (
                consumed ||
                revision !== this.version ||
                configurationVersion !== this.configurationVersion ||
                !this.stagedBackends.has(next) ||
                next.getGeneration() !== generation ||
                nextHierarchy?.getIndex() !== index ||
                index?.getVersion() !== indexVersion ||
                nextHierarchy?.getHierarchyVersion() !== stateVersion
            )
                throw new Error('Remote configuration candidate is stale or consumed');
        };
        const candidate: Readonly<PreparedRemoteConfiguration<T>> = Object.freeze({
            hierarchyStore: nextHierarchy,
            rowCount: projection.windowLength,
            totalRowCount: projection.totalRowCount,
            pagination: projection.pagination,
            queryChanged: true,
            assertCanCommit,
            commit: (): void => {
                assertCanCommit();
                consumed = true;
                this.stagedBackends.delete(next);
                const previous = this.store;
                const previousDatasource = this.datasource;
                this.transitioning = true;
                try {
                    this.store = next;
                    this.datasource = datasource;
                    this.hierarchyStore = nextHierarchy;
                    if (nextHierarchy)
                        this.hierarchyMetadataLimit = nextHierarchy.getMetadataLimit();
                    this.syncSourceIdentityRevision();
                    this.hierarchyConfiguration = configuration;
                    this.hierarchyVersion = nextHierarchy?.getIndex().getRankVersion() ?? 0;
                    this.hierarchyDataVersion = nextHierarchy?.getDataVersion() ?? 0;
                    this.queryBase = query;
                    this.currentQuery = query;
                    this.queryKey = JSON.stringify({
                        sort: query.sort,
                        filters: query.filters,
                        quickFilter: query.quickFilter,
                    });
                    this.initialCount = initialCount;
                    this.projection = projection;
                    this.mappingVersion++;
                    this.version++;
                    this.dataVersion++;
                    this.changeRevision++;
                    // Abort may call application listeners. The new state is already installed;
                    // reentrant destruction wins and cannot resurrect either backend.
                    previous.destroy();
                } finally {
                    if (previousDatasource !== datasource) this.disposeSource(previousDatasource);
                    this.transitioning = false;
                }
                if (!this.destroyed) this.notify();
            },
            dispose: (): void => {
                if (consumed) throw new Error('Remote configuration candidate is consumed');
                consumed = true;
                this.stagedBackends.delete(next);
                next.destroy();
            },
        });
        this.configurationCandidates.add(candidate);
        return candidate;
    }

    private prepareHierarchyProjectionConfiguration(
        expansion: Readonly<HierarchyExpansionState>,
        pagination = this.projection.pagination,
    ): Readonly<PreparedRemoteConfiguration<T>> | null {
        const store = this.hierarchyStore!;
        const hierarchyChange = store.prepareExpansionState(expansion);
        if (!hierarchyChange) return null;
        const projection = createPaginationProjection(hierarchyChange.visibleCount, pagination);
        const version = this.version;
        const mappingVersion = this.mappingVersion;
        const configurationVersion = this.configurationVersion;
        let consumed = false;
        const assertCanCommit = (): void => {
            this.assertActive();
            if (
                consumed ||
                this.version !== version ||
                this.configurationVersion !== configurationVersion
            )
                throw new Error('Hierarchy projection configuration is stale or consumed');
            store.assertCanCommitExpansion(hierarchyChange);
        };
        const candidate: Readonly<PreparedRemoteConfiguration<T>> = Object.freeze({
            hierarchyStore: store,
            hierarchyChange,
            rowCount: projection.windowLength,
            totalRowCount: projection.totalRowCount,
            pagination: projection.pagination,
            queryChanged: false,
            assertCanCommit,
            commit: (): void => {
                assertCanCommit();
                consumed = true;
                this.transitioning = true;
                try {
                    store.commitExpansion(hierarchyChange);
                    const pageChanged =
                        this.projection.windowStart !== projection.windowStart ||
                        this.projection.windowLength !== projection.windowLength;
                    this.projection = projection;
                    if (pageChanged) {
                        if (this.mappingVersion === mappingVersion) this.mappingVersion++;
                        if (this.version === version) this.version++;
                    }
                    this.changeRevision++;
                } finally {
                    this.transitioning = false;
                }
                if (!this.destroyed) this.notify();
            },
            dispose: (): void => {
                if (consumed) throw new Error('Hierarchy projection configuration is consumed');
                consumed = true;
                store.discardExpansion(hierarchyChange);
            },
        });
        this.configurationCandidates.add(candidate);
        return candidate;
    }

    private createBackend(
        hierarchy: Readonly<RemoteHierarchyConfiguration> | null,
        query: Readonly<RemoteQuery>,
        generation: number,
        datasource = this.datasource!,
    ): Backend<T> {
        const settings = this.backendSettings!;
        const { sort, filters, quickFilter, ...dataQuery } = query;
        const onChange = (): void => {
            if (this.store === backend) this.dataChanged();
        };
        const common = {
            ...normalizeRemoteCache(settings),
            ...dataQuery,
            datasource,
            initialRowCount: settings.initialRowCount,
            getRowId: this.providedId,
            ownsDatasource: false,
            initialGeneration: generation,
            onChange,
        };
        const backend: Backend<T> = hierarchy
            ? new RemoteHierarchyStore({ ...common, ...hierarchy, rowHeights: this.rowHeights })
            : new RemoteBlockStore({ ...settings, ...common });
        try {
            if (sort.length || Object.keys(filters).length || quickFilter) backend.setQuery(query);
            return backend;
        } catch (cause) {
            backend.destroy();
            throw cause;
        }
    }
    prepareHierarchyExpansion(
        handle: number | null,
        expanded: boolean,
    ): Readonly<PreparedRemoteHierarchyState<T>> | null {
        this.assertActive();
        const store = this.hierarchyStore;
        if (!store) throw new Error('Expansion requires active serverSide hierarchy');
        return this.prepareHierarchyChange(
            handle === null
                ? store.prepareKnownExpansion(expanded)
                : store.prepareExpansion(handle, expanded),
        );
    }
    prepareHierarchyExpansionState(
        state: Readonly<HierarchyExpansionState>,
    ): Readonly<PreparedRemoteHierarchyState<T>> | null {
        this.assertActive();
        if (!this.hierarchyStore) throw new Error('Restore requires active serverSide hierarchy');
        return this.prepareHierarchyChange(this.hierarchyStore.prepareExpansionState(state));
    }
    private prepareHierarchyChange(
        hierarchy: Readonly<PreparedRemoteHierarchyExpansion<T>> | null,
    ): Readonly<PreparedRemoteHierarchyState<T>> | null {
        if (!hierarchy) return null;
        const store = this.hierarchyStore!;
        const projection = createPaginationProjection(
            hierarchy.visibleCount,
            this.projection.pagination,
        );
        const version = this.version;
        let consumed = false;
        const assertCanCommit = (): void => {
            this.assertActive();
            if (consumed || version !== this.version)
                throw new Error('Cannot commit stale or consumed hierarchy row candidate');
            store.assertCanCommitExpansion(hierarchy);
        };
        return Object.freeze({
            hierarchy,
            rowCount: projection.windowLength,
            totalRowCount: projection.totalRowCount,
            pagination: projection.pagination,
            queryChanged: false,
            assertCanCommit,
            commit: (): void => {
                assertCanCommit();
                consumed = true;
                // The owner's synchronous notification updates this same async projection.
                store.commitExpansion(hierarchy);
            },
            dispose: (): void => {
                if (consumed) throw new Error('Hierarchy row candidate is consumed');
                consumed = true;
                store.discardExpansion(hierarchy);
            },
        });
    }

    getSourceIndex(displayIndex: number): number | undefined {
        const rank = this.getAbsoluteRank(displayIndex);
        return rank === undefined
            ? undefined
            : this.hierarchyStore
              ? this.hierarchyStore.getSourceIndex(rank)
              : rank;
    }
    private getAbsoluteRank(displayIndex: number): number | undefined {
        return Number.isSafeInteger(displayIndex) &&
            displayIndex >= 0 &&
            displayIndex < this.projection.windowLength
            ? this.projection.windowStart + displayIndex
            : undefined;
    }
    getDisplayIndex(sourceIndex: number): number | undefined {
        const rank = this.hierarchyStore
            ? this.hierarchyStore.getDisplayIndex(sourceIndex)
            : sourceIndex;
        if (rank === undefined) return undefined;
        const index = rank - this.projection.windowStart;
        return Number.isSafeInteger(index) && index >= 0 && index < this.projection.windowLength
            ? index
            : undefined;
    }
    getRow(displayIndex: number): T | undefined {
        const index = this.getAbsoluteRank(displayIndex);
        return index === undefined ? undefined : this.store.getRow(index);
    }
    getSourceRow(index: number): T | undefined {
        return this.hierarchyStore
            ? this.hierarchyStore.getSourceRow(index)
            : this.store.getRow(index);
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
        const data = this.getSourceRow(sourceIndex);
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
        const rank = this.getAbsoluteRank(displayIndex);
        const status = rank === undefined ? 'idle' : this.store.getRowStatus(rank);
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
        const paginationChanged =
            projection.pagination.enabled !== this.projection.pagination.enabled ||
            projection.pagination.page !== this.projection.pagination.page ||
            projection.pagination.pageSize !== this.projection.pagination.pageSize;
        const windowChanged =
            projection.windowStart !== this.projection.windowStart ||
            projection.windowLength !== this.projection.windowLength;
        let consumed = false;
        return Object.freeze({
            rowCount: projection.windowLength,
            totalRowCount: projection.totalRowCount,
            pagination: projection.pagination,
            queryChanged,
            commit: (): void => {
                this.assertActive();
                if (consumed || revision !== this.version)
                    throw new Error('Cannot commit stale remote state candidate');
                consumed = true;
                if (this.hierarchyStore && !queryChanged && !paginationChanged) return;
                const dataVersion = this.dataVersion;
                const mappingVersion = this.mappingVersion;
                this.transitioning = true;
                try {
                    if (queryChanged) this.store.setQuery(query);
                    if (this.destroyed) return;
                    this.queryKey = key;
                    this.currentQuery = query;
                    this.projection = projection;
                    if (
                        !this.hierarchyStore ||
                        ((queryChanged || windowChanged) && this.mappingVersion === mappingVersion)
                    )
                        this.mappingVersion++;
                    this.version++;
                    if (!this.hierarchyStore || (queryChanged && this.dataVersion === dataVersion))
                        this.dataVersion++;
                    this.changeRevision++;
                } finally {
                    this.transitioning = false;
                }
                if (queryChanged && !this.destroyed) this.notify();
            },
        });
    }

    setRange(range: Readonly<IndexRange>): void {
        this.assertActive();
        if (
            this.hierarchyStore &&
            this.projection.windowLength === 0 &&
            this.store.getRowCount().kind === 'estimated'
        ) {
            this.hierarchyStore.setRange(0, 0);
            return;
        }
        const first = this.getAbsoluteRank(range.first);
        const last = this.getAbsoluteRank(range.last);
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
        if (this.hierarchyStore && this.hierarchyConfiguration) {
            const authored = this.hierarchyStore.getHierarchyState();
            if (authored.mode !== 'group') throw new Error('Expected remote grouping state');
            return this.prepareHierarchyConfiguration(
                { ...this.hierarchyConfiguration, expansion: authored.expansion },
                context ? { context: context.value } : {},
                undefined,
                { datasource },
            )!;
        }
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
                const previous = this.datasource;
                if (datasource) this.datasource = datasource;
                this.transitioning = true;
                try {
                    if (datasource) this.store.setDatasource(datasource);
                    else this.store.refresh();
                    if (this.destroyed) return;
                    if (context) {
                        this.store.setQuery(query);
                        if (this.destroyed) return;
                        this.queryBase = snapshotRemoteQuery({
                            ...this.queryBase,
                            context: context.value,
                        });
                    }
                    this.currentQuery = query;
                    this.projection = projection;
                    this.mappingVersion++;
                    this.version++;
                    this.dataVersion++;
                    this.changeRevision++;
                } finally {
                    if (datasource && previous !== datasource) this.disposeSource(previous);
                    this.transitioning = false;
                }
                if (!this.destroyed) this.notify();
            },
        });
    }
    consumeChanges(): boolean {
        const revision = this.getPendingDatasourceRevision();
        return (
            revision !== null &&
            this.acknowledgeDatasourceRevision(revision, this.store, this.store.getGeneration())
        );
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
        for (const candidate of this.stagedBackends) candidate.destroy();
        this.stagedBackends.clear();
        this.hierarchyConfiguration = null;
        this.backendSettings = null;
        const source = this.datasource;
        this.datasource = null;
        this.disposeSource(source);
    }

    private dataChanged(): void {
        if (this.destroyed) return;
        const previousIdentityRevision = this.sourceIdentityRevision;
        this.syncSourceIdentityRevision();
        const count = this.store.getRowCount().count;
        const hierarchyVersion = this.hierarchyStore?.getIndex().getRankVersion() ?? 0;
        const ranksChanged = hierarchyVersion !== this.hierarchyVersion;
        this.hierarchyVersion = hierarchyVersion;
        if (count !== this.projection.totalRowCount) {
            this.projection = createPaginationProjection(count, this.projection.pagination);
            this.mappingVersion++;
        } else if (ranksChanged) {
            this.mappingVersion++;
        }
        this.version++;
        const hierarchyDataVersion = this.hierarchyStore?.getDataVersion() ?? 0;
        if (
            !this.hierarchyStore ||
            hierarchyDataVersion !== this.hierarchyDataVersion ||
            this.sourceIdentityRevision !== previousIdentityRevision
        )
            this.dataVersion++;
        this.hierarchyDataVersion = hierarchyDataVersion;
        this.changeRevision++;
        this.notify();
    }
    private syncSourceIdentityRevision(): void {
        const generation = this.store.getGeneration();
        const revision = this.hierarchyStore?.getSourceIdentityRevision() ?? 0;
        if (generation !== this.identityGeneration || revision !== this.identitySourceRevision) {
            this.identityGeneration = generation;
            this.identitySourceRevision = revision;
            this.sourceIdentityRevision++;
        }
    }
    private notify(): void {
        if (this.destroyed || this.transitioning) return;
        try {
            this.onChange?.();
        } catch (cause) {
            this.callbackError = cleanupMessage(cause);
        }
    }
    private disposeSource(source: RemoteDatasource<T> | null): void {
        try {
            if (this.ownsDatasource) source?.destroy?.();
        } catch (cause) {
            this.callbackError = cleanupMessage(cause);
        }
    }
    private assertActive(): void {
        if (this.destroyed || this.transitioning)
            throw new Error('Cannot use a destroyed/transitioning remote row model');
    }
}

function snapshotConfiguration(
    config: Readonly<RemoteHierarchyConfiguration>,
): Readonly<RemoteHierarchyConfiguration> {
    return Object.freeze({
        ...config,
        rowGroupCols: Object.freeze([...config.rowGroupCols]),
        aggregateNames:
            config.aggregateNames === undefined ? undefined : new Set(config.aggregateNames),
    });
}
function sameConfigurationBudgets(
    left: Readonly<RemoteHierarchyConfiguration>,
    right: Readonly<RemoteHierarchyConfiguration>,
): boolean {
    const names = left.aggregateNames ?? new Set<string>();
    const previous = right.aggregateNames ?? new Set<string>();
    return (
        left.maxHierarchyMetadataEntries === right.maxHierarchyMetadataEntries &&
        names.size === previous.size &&
        [...names].every((name) => previous.has(name))
    );
}
function cleanupMessage(cause: unknown): string {
    try {
        return (cause instanceof Error ? cause.message : String(cause)).slice(0, 512);
    } catch {
        return 'Remote datasource callback failed';
    }
}

export class InfiniteRowModel<T extends object> extends RemoteRowModel<T> {
    constructor(options: Readonly<RemoteRowModelOptions<T>>) {
        super('infinite', options);
    }
}
export class ServerSideRowModel<T extends object> extends RemoteRowModel<T> {
    constructor(
        options: Readonly<RemoteRowModelOptions<T>>,
        hierarchy?: Readonly<RemoteHierarchyConfiguration>,
    ) {
        super('serverSide', options, hierarchy);
    }
}
