import type { FilterModel, SortModel } from '../../types';
import type { PivotRequestState, RemotePivotQuery, RemotePivotResult } from '../../types/pivot';
import type { RemoteHierarchyQuery, RemoteHierarchyResult } from './RemoteHierarchyTypes';

export interface RemoteRowCount {
    readonly kind: 'estimated' | 'known' | 'final';
    readonly count: number;
}

export interface RemoteValueColumn {
    readonly colId: string;
    readonly aggFunc: string;
}

export interface RemoteQuery extends RemoteHierarchyQuery, Partial<RemotePivotQuery> {
    readonly sort: SortModel;
    readonly filters: FilterModel;
    readonly quickFilter: string;
    readonly context?: unknown;
    readonly groupKeys?: readonly string[];
    readonly rowGroupCols?: readonly string[];
    readonly valueCols?: readonly Readonly<RemoteValueColumn>[];
}

export interface RemoteRowsRequest extends RemoteQuery {
    readonly startRow: number;
    readonly endRow: number;
    readonly generation: number;
    readonly requestId: number;
    readonly signal: AbortSignal;
    readonly groupKeys: readonly string[];
    readonly rowGroupCols: readonly string[];
    readonly valueCols: readonly Readonly<RemoteValueColumn>[];
}

export interface RemoteNonPivotResult {
    readonly kind?: never;
    readonly schema?: never;
    readonly schemaKey?: never;
    readonly schemaRevision?: never;
    readonly aggregateRevision?: never;
    readonly groupPath?: never;
    readonly totals?: never;
    readonly sourceRowCount?: never;
    readonly matchingRowCount?: never;
}

export interface RemoteFlatRowsResult<T extends object> extends RemoteNonPivotResult {
    readonly startRow: number;
    readonly rows: readonly T[];
    readonly nodes?: never;
    readonly parentAggregate?: never;
    readonly rowCount?: Readonly<RemoteRowCount>;
}

export type RemoteRowsResult<T extends object> =
    | RemoteFlatRowsResult<T>
    | RemoteHierarchyResult<T>
    | RemotePivotResult;

/** A datasource instance is owned by one attached row model until replacement/destruction. */
export interface RemoteDatasource<T extends object = Record<string, unknown>> {
    getRows(request: Readonly<RemoteRowsRequest>): Promise<Readonly<RemoteRowsResult<T>>>;
    destroy?(): void;
}

export interface RemoteCacheOptions {
    readonly blockSize?: number;
    readonly maxBlocks?: number;
    readonly maxConcurrentRequests?: number;
    readonly prefetchBlocks?: number;
    readonly retryCount?: number;
    readonly retryDelayMs?: number;
}

export type RemoteBlockStatus = 'queued' | 'loading' | 'retrying' | 'loaded' | 'error';

export interface RemoteBlockState {
    readonly startRow: number;
    readonly endRow: number;
    readonly status: RemoteBlockStatus;
    readonly attempts: number;
    readonly error?: string;
    /** Present for hierarchical diagnostics; ranges remain local to this parent. */
    readonly groupKeys?: readonly string[];
}

export interface RemoteDataState {
    readonly generation: number;
    readonly rowCount: Readonly<RemoteRowCount>;
    readonly blocks: readonly Readonly<RemoteBlockState>[];
    readonly loadedRows: number;
    readonly pendingRequests: number;
    readonly queuedBlocks: number;
    readonly cacheCapacity: number;
    readonly callbackError?: string;
    readonly pivotRequest?: Readonly<PivotRequestState>;
}

export interface RemoteDataOptions extends RemoteCacheOptions, RemoteHierarchyQuery {
    readonly maxHierarchyMetadataEntries?: number;
    readonly initialRowCount?: Readonly<RemoteRowCount>;
    readonly context?: unknown;
    readonly groupKeys?: readonly string[];
    readonly rowGroupCols?: readonly string[];
    readonly valueCols?: readonly Readonly<RemoteValueColumn>[];
}

export interface ViewportRowsRequest extends RemoteQuery {
    readonly firstRow: number;
    readonly lastRow: number;
    readonly generation: number;
}

export interface ViewportRowsUpdate<T extends object> {
    readonly generation: number;
    readonly version: number;
    readonly startRow: number;
    readonly rows: readonly T[];
    readonly rowCount?: Readonly<RemoteRowCount>;
}

export interface ViewportConsumer<T extends object> {
    push(update: Readonly<ViewportRowsUpdate<T>>): void;
    error(generation: number, message: string): void;
}

export interface ViewportSubscription {
    setViewport(request: Readonly<ViewportRowsRequest>): void;
    destroy(): void;
}

export interface ViewportDatasource<T extends object = Record<string, unknown>> {
    connect(consumer: Readonly<ViewportConsumer<T>>): ViewportSubscription;
}

export interface ViewportDataOptions {
    readonly initialRowCount?: Readonly<RemoteRowCount>;
    readonly context?: unknown;
}

export interface ViewportDataState {
    readonly generation: number;
    readonly rowCount: Readonly<RemoteRowCount>;
    readonly firstRow: number;
    readonly lastRow: number;
    readonly loadedRows: number;
    readonly pendingRows: number;
    readonly connected: boolean;
    readonly error?: string;
}

export type DatasourceState =
    | (RemoteDataState & { readonly rowModelType: 'infinite' | 'serverSide' })
    | (ViewportDataState & { readonly rowModelType: 'viewport' });
