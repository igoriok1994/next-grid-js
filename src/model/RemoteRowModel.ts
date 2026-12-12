import type {
    IndexRange,
    LegacyGridState,
    RowNode,
    PaginationState,
    PivotConfig,
    PivotExpansionState,
} from '../types';
import { RemoteCacheBudget } from '../data/remote/RemoteCacheBudget.ts';
import { RemoteRequestBudget } from '../data/remote/RemoteRequestBudget.ts';
import type { RemotePivotStore } from '../data/remote/RemotePivotStore';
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
import {
    RemoteHierarchyView,
    type RemoteHierarchyViewOptions,
} from '../data/hierarchy/RemoteHierarchyView.ts';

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
    readonly getSourcePosition?: (
        id: string,
    ) => Readonly<{ sourceIndex: number; displayIndex?: number }> | undefined;
    readonly getSourceRow?: (sourceIndex: number) => T | undefined;
    assertCanCommit(): void;
    dispose(): void;
}

type SourceBackend<T extends object> = RemoteBlockStore<T> | RemoteHierarchyStore<T>;
type Backend<T extends object> = SourceBackend<T> | RemotePivotStore;

/** The pivot store comes from the pivot module; the remote model only tells it apart. */
function isPivotStore(backend: unknown): backend is RemotePivotStore {
    return (backend as { readonly isPivotStore?: true } | null)?.isPivotStore === true;
}

export interface RemotePivotGeneration<T extends object = object> {
    readonly generation: number;
    readonly pivot: RemotePivotStore | null;
    readonly start: () => void;
    readonly isReady: () => boolean;
    readonly getFailure: () => Readonly<{ code: string; message: string }> | undefined;
    readonly prepare: () => Readonly<PreparedRemoteConfiguration<T>>;
    readonly dispose: () => void;
    readonly releasePreviousSource?: () => void;
}

export interface RemotePivotSourceConfiguration {
    readonly hierarchy: Readonly<RemoteHierarchyConfiguration> | null;
    readonly processing: Readonly<
        Pick<RemoteQuery, 'valueCols' | 'aggregationScope' | 'groupTotals' | 'grandTotal'>
    >;
}
type RemoteRowModelOptions<T extends object> = RemoteBlockStoreOptions<T> &
    Pick<RemoteDataOptions, 'maxHierarchyMetadataEntries'> & {
        readonly rowHeights?: RemoteHierarchyStoreOptions<T>['rowHeights'];
        readonly initiallyEmpty?: boolean;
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
    declare private rowHeights: RemoteHierarchyStoreOptions<T>['rowHeights'];
    readonly kind: 'infinite' | 'serverSide';
    private store: Backend<T>;
    private hierarchyStore: RemoteHierarchyStore<T> | null;
    private datasource: RemoteDatasource<T> | null;
    private readonly ownsDatasource: boolean;
    private backendSettings: Readonly<BackendSettings<T>> | null;
    private hierarchyConfiguration: Readonly<RemoteHierarchyConfiguration> | null;
    private hierarchyMetadataLimit: number;
    private readonly stagedBackends = new Set<Backend<T>>();
    private readonly requests?: RemoteRequestBudget;
    private readonly cache?: RemoteCacheBudget;
    private readonly ownsRequests: boolean;
    private pivotGeneration: RemotePivotGeneration<T> | null = null;
    private pendingPivotDatasource: RemoteDatasource<T> | null = null;
    private generationSerial = 0;
    private pivotRequestSerial = 0;
    private bootstrapEmpty: boolean;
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
        this.bootstrapEmpty = options.initiallyEmpty === true;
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
        this.ownsRequests = kind === 'serverSide' && !options.requestBudget;
        if (kind === 'serverSide') {
            this.cache = new RemoteCacheBudget(
                this.backendSettings.maxBlocks,
                this.hierarchyMetadataLimit,
            );
            this.requests =
                options.requestBudget ??
                new RemoteRequestBudget({
                    maxConcurrentRequests: this.backendSettings.maxConcurrentRequests,
                    maxPendingRequests: this.backendSettings.maxBlocks,
                });
        }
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
        this.projection = createPaginationProjection(this.bootstrapEmpty ? 0 : this.initialCount, {
            enabled: false,
            page: 0,
            pageSize: 100,
        });
    }

    getSourceRowCount(): number {
        if (isPivotStore(this.store)) return 0;
        if (this.bootstrapEmpty) return 0;
        return this.hierarchyStore?.getSourceSlotCount() ?? this.store.getRowCount().count;
    }
    getTotalRowCount(): number {
        return this.bootstrapEmpty ? 0 : this.store.getRowCount().count;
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
    /**
     * The row height estimate of the server hierarchy: its unloaded rows and rows without their own
     * height take it, and so do the hierarchies later datasources and refreshes build. Loaded blocks
     * stay and nothing is requested. Flat rows hold no height.
     */
    setRowHeightEstimate(estimate: number): void {
        this.assertActive();
        const heights = this.rowHeights;
        if (!heights || heights.estimate === estimate) return;
        this.hierarchyStore?.setRowHeightEstimate(estimate);
        this.rowHeights = Object.freeze({ ...heights, estimate });
    }
    /** A read projection of this model's server hierarchy. */
    createHierarchyView(
        options: Omit<RemoteHierarchyViewOptions<T>, 'model'>,
    ): RemoteHierarchyView<T> {
        return new RemoteHierarchyView({ ...options, model: this });
    }

    getPivotStore(): RemotePivotStore | null {
        return isPivotStore(this.store) ? this.store : null;
    }

    preparePivotGeneration(
        PivotStore: typeof RemotePivotStore,
        config: Readonly<PivotConfig> | false,
        processing: Readonly<LegacyGridState>,
        expansion: Readonly<PivotExpansionState>,
        dataEpoch: string,
        columnLimit: number | undefined,
        onChange: () => void,
        context?: Readonly<{ value: unknown }>,
        sourceConfiguration?: Readonly<RemotePivotSourceConfiguration>,
        replacement?: RemoteDatasource<T>,
        retryGeneration?: number,
    ): Readonly<RemotePivotGeneration<T>> {
        this.assertActive();
        if (this.kind !== 'serverSide') throw new Error('Server pivot requires serverSide rows');
        this.pivotGeneration?.dispose();
        const previous = this.store;
        const oldDatasource = this.datasource!;
        const datasource = replacement ?? oldDatasource;
        if (this.pendingPivotDatasource && this.pendingPivotDatasource !== datasource)
            this.releasePendingPivotDatasource();
        this.pendingPivotDatasource = datasource === oldDatasource ? null : datasource;
        const generation =
            retryGeneration ?? Math.max(previous.getGeneration(), this.generationSerial) + 1;
        this.generationSerial = Math.max(this.generationSerial, generation);
        let staged = true;
        let started = false;
        const backendChanged = (): void => {
            if (staged) {
                if (started) onChange();
            } else if (this.store === next) this.dataChanged();
        };
        const settings = this.backendSettings!;
        const retainedContext = context ? context.value : this.queryBase.context;
        const hierarchy = sourceConfiguration
            ? sourceConfiguration.hierarchy
            : this.hierarchyConfiguration;
        const sourceQuery = snapshotRemoteQuery({
            ...this.queryBase,
            ...(sourceConfiguration
                ? {
                      ...sourceConfiguration.processing,
                      rowGroupCols: hierarchy?.rowGroupCols ?? [],
                      groupKeys: [],
                  }
                : {}),
            context: retainedContext,
        });
        const query = snapshotRemoteQuery(
            config
                ? {
                      sort: processing.sort,
                      filters: processing.filters,
                      quickFilter: processing.quickFilter,
                      context: retainedContext,
                      pivot: config,
                  }
                : {
                      ...sourceQuery,
                      sort: processing.sort,
                      filters: processing.filters,
                      quickFilter: processing.quickFilter,
                      context: retainedContext,
                  },
        );
        const getRows: RemoteDatasource<T>['getRows'] = (
            request,
        ): ReturnType<RemoteDatasource<T>['getRows']> =>
            datasource.getRows(Object.freeze({ ...request, requestId: ++this.pivotRequestSerial }));
        const advancesGeneration =
            query.sort.length || Object.keys(query.filters).length || query.quickFilter;
        // The nonpivot backend applies authored processing once during construction.
        const sourceSeed =
            retryGeneration !== undefined && advancesGeneration ? generation - 1 : generation;
        let next: Backend<T>;
        try {
            next = config
                ? new PivotStore({
                      ...settings,
                      query: { ...query, pivot: config },
                      generation,
                      dataEpoch: `${dataEpoch}:pivot:${generation}`,
                      onChange: backendChanged,
                      expansion,
                      columnLimit,
                      transport: getRows,
                      requests: this.requests!,
                      cache: this.cache!,
                  })
                : this.createBackend(
                      hierarchy,
                      query,
                      sourceSeed,
                      { getRows },
                      backendChanged,
                      true,
                  );
        } catch (cause) {
            if (!(cause instanceof RangeError) || !/metadata.*budget/i.test(cause.message))
                throw cause;
            const failure = Object.freeze({ code: 'cacheBudget', message: cause.message });
            return Object.freeze({
                generation,
                pivot: null,
                isReady: () => false,
                start: onChange,
                getFailure: () => failure,
                prepare: (): never => {
                    throw cause;
                },
                dispose: (): void => {},
            });
        }
        const actualGeneration = next.getGeneration();
        this.generationSerial = Math.max(this.generationSerial, actualGeneration);
        let consumed = false;
        let retireDatasource = false;
        let startFailure: Readonly<{ code: string; message: string }> | undefined;
        const isReady = (): boolean => {
            if (consumed) return false;
            const count = next.getRowCount();
            return (
                next.hasAcceptedRootResponse() ||
                (started &&
                    !config &&
                    count.kind !== 'estimated' &&
                    count.count === 0 &&
                    !next.getSnapshot().blocks.length)
            );
        };
        const checkStage = (): void => {
            this.assertActive();
            if (consumed || this.pivotGeneration !== candidate || this.store !== previous)
                throw new Error('Stale remote pivot generation');
        };
        const candidate: Readonly<RemotePivotGeneration<T>> = Object.freeze({
            generation: actualGeneration,
            pivot: isPivotStore(next) ? next : null,
            isReady,
            getFailure: () => {
                if (startFailure) return startFailure;
                if (isPivotStore(next)) return next.getFailure();
                const failure = next.getSnapshot().blocks.find(({ status }) => status === 'error');
                return failure
                    ? {
                          code: 'requestFailed',
                          message: failure.error ?? 'Remote source request failed',
                      }
                    : undefined;
            },
            start: (): void => {
                checkStage();
                if (started) return;
                started = true;
                previous.setPaused(true);
                if (consumed || this.destroyed) return;
                if (isPivotStore(next)) next.start();
                else {
                    next.setRange(0, 0);
                    const info = next.getSnapshot();
                    if (
                        !info.blocks.length &&
                        info.rowCount.kind !== 'estimated' &&
                        info.rowCount.count === 0
                    )
                        onChange();
                    else if (!info.blocks.length) {
                        startFailure = {
                            code: 'cacheBudget',
                            message: 'The shared remote cache has no room for a staging block',
                        };
                        onChange();
                    }
                }
            },
            prepare: () => {
                checkStage();
                // The source staged while pivot results were shown takes a height set meanwhile.
                if (next instanceof RemoteHierarchyStore && this.rowHeights)
                    next.setRowHeightEstimate(this.rowHeights.estimate);
                const rowCount = next.getRowCount();
                if (
                    !next.hasAcceptedRootResponse() &&
                    (config || rowCount.count || rowCount.kind === 'estimated')
                )
                    throw new Error('Remote pivot generation is still loading');
                const version = this.version;
                const pivotRevision = isPivotStore(next) ? next.getRevision() : undefined;
                const projection = createPaginationProjection(
                    rowCount.count,
                    processing.pagination,
                );
                const assertCanCommit = (): void => {
                    checkStage();
                    if (
                        this.version !== version ||
                        (isPivotStore(next) && next.getRevision() !== pivotRevision)
                    )
                        throw new Error('Stale remote pivot publication');
                };
                const prepared: Readonly<PreparedRemoteConfiguration<T>> = Object.freeze({
                    hierarchyStore: next instanceof RemoteHierarchyStore ? next : null,
                    getSourceRow: (sourceIndex: number): T | undefined =>
                        next instanceof RemoteHierarchyStore
                            ? next.getSourceRow(sourceIndex)
                            : next instanceof RemoteBlockStore
                              ? next.getRow(sourceIndex)
                              : undefined,
                    getSourcePosition: (id: string) => {
                        const sourceIndex = next.getSourceIndexById(id);
                        if (sourceIndex === undefined) return undefined;
                        const rank =
                            next instanceof RemoteHierarchyStore
                                ? next.getDisplayIndex(sourceIndex)
                                : sourceIndex;
                        const position = rank === undefined ? -1 : rank - projection.windowStart;
                        return {
                            sourceIndex,
                            ...(position >= 0 && position < projection.windowLength
                                ? { displayIndex: position }
                                : {}),
                        };
                    },
                    rowCount: projection.windowLength,
                    totalRowCount: projection.totalRowCount,
                    pagination: projection.pagination,
                    queryChanged: true,
                    assertCanCommit,
                    dispose: () => {},
                    commit: (): void => {
                        assertCanCommit();
                        consumed = true;
                        staged = false;
                        this.pivotGeneration = null;
                        this.store = next;
                        this.datasource = datasource;
                        this.pendingPivotDatasource = null;
                        retireDatasource = oldDatasource !== datasource;
                        next.activate();
                        this.hierarchyStore = next instanceof RemoteHierarchyStore ? next : null;
                        this.hierarchyVersion =
                            this.hierarchyStore?.getIndex().getRankVersion() ?? 0;
                        this.hierarchyDataVersion = this.hierarchyStore?.getDataVersion() ?? 0;
                        this.projection = projection;
                        this.bootstrapEmpty = false;
                        this.currentQuery = query;
                        this.queryBase = sourceQuery;
                        this.hierarchyConfiguration = hierarchy;
                        this.queryKey = JSON.stringify({
                            sort: query.sort,
                            filters: query.filters,
                            quickFilter: query.quickFilter,
                        });
                        this.initialCount = settings.initialRowCount.count;
                        this.syncSourceIdentityRevision();
                        this.version++;
                        this.mappingVersion++;
                        this.dataVersion++;
                        this.changeRevision++;
                        previous.destroy();
                    },
                });
                this.configurationCandidates.add(prepared);
                return prepared;
            },
            dispose: (): void => {
                if (consumed) return;
                consumed = true;
                staged = false;
                if (this.pivotGeneration === candidate) this.pivotGeneration = null;
                next.destroy();
                if (started && !this.destroyed && this.store === previous)
                    previous.setPaused(false);
            },
            releasePreviousSource: (): void => {
                if (!retireDatasource) return;
                retireDatasource = false;
                this.disposeSource(oldDatasource);
            },
        });
        this.pivotGeneration = candidate;
        return candidate;
    }
    releasePendingPivotDatasource(): void {
        const pending = this.pendingPivotDatasource;
        this.pendingPivotDatasource = null;
        this.disposeSource(pending);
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
        this.cache?.setMetadataLimit(limit);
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
            ...(this.getPivotStore() ? this.queryBase : this.currentQuery),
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
        stagingChange?: () => void,
        staging = false,
    ): SourceBackend<T> {
        const settings = this.backendSettings!;
        const { sort, filters, quickFilter, ...dataQuery } = query;
        const onChange = (): void => {
            if (this.store === backend) this.dataChanged();
            else stagingChange?.();
        };
        const common = {
            ...normalizeRemoteCache(settings),
            ...dataQuery,
            datasource,
            initialRowCount: settings.initialRowCount,
            getRowId: this.providedId,
            ownsDatasource: false,
            initialGeneration: generation,
            requestBudget: this.requests ?? settings.requestBudget,
            cacheBudget: this.cache,
            managesCacheCapacity: !staging,
            onChange,
        };
        const backend: SourceBackend<T> = hierarchy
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
                    if (queryChanged) {
                        if (isPivotStore(this.store))
                            throw new Error('Remote pivot processing requires a staged query');
                        this.store.setQuery(query);
                    }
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
        if (this.bootstrapEmpty) {
            if (!this.pivotGeneration) {
                this.bootstrapEmpty = false;
                this.store.setRange(0, 0);
            }
            return;
        }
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
        if (isPivotStore(this.store))
            throw new Error('Remote pivot refresh requires a staged query');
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
                    const store = this.store;
                    if (isPivotStore(store)) throw new Error('Stale source refresh');
                    if (datasource) store.setDatasource(datasource);
                    else store.refresh();
                    if (this.destroyed) return;
                    if (context) {
                        store.setQuery(query);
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
        this.pivotGeneration?.dispose();
        this.releasePendingPivotDatasource();
        this.store.destroy();
        for (const candidate of this.stagedBackends) candidate.destroy();
        this.stagedBackends.clear();
        if (this.ownsRequests) this.requests?.destroy();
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
