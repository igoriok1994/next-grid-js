import type {
    RemoteCacheOptions,
    RemoteQuery,
    RemoteRowCount,
    RemoteRowsRequest,
} from './RemoteTypes';
import { DEFAULT_HIERARCHY_METADATA_LIMIT } from '../hierarchy/HierarchyMetadata.ts';
import { decodeHierarchyKey } from '../hierarchy/HierarchyKey.ts';
import {
    assertPivotMeasureColumnId,
    getPivotSchemaKey,
    isGeneratedPivotColumnId,
} from '../pivot/PivotKey.ts';
import { snapshotPivotConfig } from '../pivot/PivotNormalization.ts';
import type {
    RemoteDataOptions,
    ViewportDataOptions,
    RemoteDatasource,
    ViewportDatasource,
} from './RemoteTypes';

export type NormalizedRemoteOptions = Readonly<
    Required<RemoteCacheOptions> &
        RemoteDataOptions & {
            initialRowCount: Readonly<RemoteRowCount>;
            maxHierarchyMetadataEntries: number;
        }
>;

export function normalizeRemoteOptions(
    input: Readonly<RemoteDataOptions> = {},
): NormalizedRemoteOptions {
    assertOptions(input, [
        'blockSize',
        'maxBlocks',
        'maxConcurrentRequests',
        'prefetchBlocks',
        'retryCount',
        'retryDelayMs',
        'initialRowCount',
        'context',
        'groupKeys',
        'rowGroupCols',
        'valueCols',
        'aggregationScope',
        'groupTotals',
        'grandTotal',
        'maxHierarchyMetadataEntries',
    ]);
    const hierarchy = snapshotHierarchyQueryOptions(input);
    const groupKeys = names(input.groupKeys, false);
    const rowGroupCols = names(input.rowGroupCols, true);
    const valueCols = input.valueCols ?? [];
    if (
        !Array.isArray(valueCols) ||
        valueCols.length > 64 ||
        valueCols.some(
            (item) =>
                !item ||
                typeof item.colId !== 'string' ||
                !item.colId.trim() ||
                typeof item.aggFunc !== 'string' ||
                !item.aggFunc.trim(),
        ) ||
        new Set(valueCols.map((item) => item.colId)).size !== valueCols.length
    )
        throw new TypeError('Remote valueCols require unique colId and string aggFunc entries');
    return Object.freeze({
        ...normalizeRemoteCache(input),
        maxHierarchyMetadataEntries: normalizeHierarchyMetadataLimit(
            input.maxHierarchyMetadataEntries,
        ),
        initialRowCount: snapshotRowCount(
            input.initialRowCount ?? { kind: 'estimated', count: 1000 },
        ),
        context: input.context,
        ...hierarchy,
        groupKeys,
        rowGroupCols,
        valueCols: Object.freeze(
            valueCols.map((item) => Object.freeze({ colId: item.colId, aggFunc: item.aggFunc })),
        ),
    });
}

export function normalizeHierarchyMetadataLimit(value = DEFAULT_HIERARCHY_METADATA_LIMIT): number {
    if (!Number.isSafeInteger(value) || value < 1)
        throw new RangeError('Remote maxHierarchyMetadataEntries must be a positive safe integer');
    return value;
}

export function normalizeViewportOptions(
    input: Readonly<ViewportDataOptions> = {},
): Readonly<ViewportDataOptions & { initialRowCount: Readonly<RemoteRowCount> }> {
    assertOptions(input, ['initialRowCount', 'context']);
    return Object.freeze({
        initialRowCount: snapshotRowCount(
            input.initialRowCount ?? { kind: 'estimated', count: 1000 },
        ),
        context: input.context,
    });
}

export function assertRemoteDatasource<T extends object>(
    input: unknown,
): asserts input is RemoteDatasource<T> {
    if (
        !input ||
        typeof input !== 'object' ||
        !('getRows' in input) ||
        typeof input.getRows !== 'function' ||
        ('destroy' in input && input.destroy !== undefined && typeof input.destroy !== 'function')
    )
        throw new TypeError('Remote datasource must implement getRows and optional destroy');
}
export function assertViewportDatasource<T extends object>(
    input: unknown,
): asserts input is ViewportDatasource<T> {
    if (
        !input ||
        typeof input !== 'object' ||
        !('connect' in input) ||
        typeof input.connect !== 'function'
    )
        throw new TypeError('Viewport datasource must implement connect');
}
function assertOptions(input: object, keys: readonly string[]): void {
    if (
        !input ||
        typeof input !== 'object' ||
        Array.isArray(input) ||
        Reflect.ownKeys(input).some((key) => typeof key !== 'string' || !keys.includes(key))
    )
        throw new TypeError('Remote options must be an options record with known keys');
}
function names(input: readonly string[] | undefined, unique: boolean): readonly string[] {
    const values = input ?? [];
    if (
        !Array.isArray(values) ||
        values.length > 64 ||
        values.some((value) => typeof value !== 'string' || !value.trim()) ||
        (unique && new Set(values).size !== values.length)
    )
        throw new TypeError('Remote grouping fields require bounded nonempty strings');
    return Object.freeze([...values]);
}

export function normalizeRemoteCache(
    input: RemoteCacheOptions,
): Readonly<Required<RemoteCacheOptions>> {
    const defaults = {
        blockSize: 100,
        maxBlocks: 10,
        maxConcurrentRequests: 2,
        prefetchBlocks: 1,
        retryCount: 2,
        retryDelayMs: 100,
    };
    const maxima = {
        blockSize: 10_000,
        maxBlocks: 1000,
        maxConcurrentRequests: 32,
        prefetchBlocks: 1000,
        retryCount: 10,
        retryDelayMs: 60_000,
    };
    const result = { ...defaults };
    for (const key of Object.keys(defaults) as (keyof RemoteCacheOptions)[]) {
        const value = input[key] === undefined ? defaults[key] : input[key];
        const minimum =
            key === 'prefetchBlocks' || key === 'retryCount' || key === 'retryDelayMs' ? 0 : 1;
        if (!Number.isSafeInteger(value) || value! < minimum || value! > maxima[key])
            throw new RangeError(
                `Remote ${key} must be an integer from ${minimum} to ${maxima[key]}`,
            );
        result[key] = value!;
    }
    return Object.freeze(result);
}

export function snapshotRowCount(input: Readonly<RemoteRowCount>): Readonly<RemoteRowCount> {
    if (
        !input ||
        !['estimated', 'known', 'final'].includes(input.kind) ||
        !Number.isSafeInteger(input.count) ||
        input.count < 0
    )
        throw new RangeError('Remote row count must have a valid kind and nonnegative safe count');
    return Object.freeze({ kind: input.kind, count: input.count });
}

export function snapshotRemoteQuery(
    input: Readonly<RemoteQuery>,
): Pick<
    RemoteRowsRequest,
    | 'sort'
    | 'filters'
    | 'quickFilter'
    | 'context'
    | 'groupKeys'
    | 'rowGroupCols'
    | 'valueCols'
    | 'aggregationScope'
    | 'groupTotals'
    | 'grandTotal'
    | 'pivot'
    | 'pivotSchemaRevision'
> {
    const groupKeys = Object.freeze([...(input.groupKeys ?? [])]);
    const pivot =
        input.pivot === undefined
            ? undefined
            : snapshotPivotConfig(input.pivot, (id) => {
                  if (isGeneratedPivotColumnId(id))
                      throw new TypeError('Server pivot requires source column IDs');
              });
    const revision = input.pivotSchemaRevision;
    if (revision !== undefined && (!pivot || typeof revision !== 'string' || !revision.trim()))
        throw new TypeError(
            'Remote pivot schema revision requires a pivot query and a nonblank revision',
        );
    if (pivot) {
        if (
            input.rowGroupCols !== undefined &&
            (input.rowGroupCols.length !== pivot.rowGroupColumns.length ||
                input.rowGroupCols.some((id, index) => id !== pivot.rowGroupColumns[index]))
        )
            throw new TypeError('Remote pivot rowGroupCols conflict with pivot config');
        if (
            input.valueCols !== undefined &&
            (!Array.isArray(input.valueCols) || input.valueCols.length)
        )
            throw new TypeError('Remote pivot measures prohibit legacy valueCols');
        if (groupKeys.length > pivot.rowGroupColumns.length)
            throw new RangeError('Remote pivot parent path exceeds the grouping depth');
        for (const key of groupKeys) decodeHierarchyKey(key);
        if (Object.keys(input.filters).some(isGeneratedPivotColumnId))
            throw new TypeError('Server pivot filters require source column IDs');
        const schemaKey = getPivotSchemaKey(pivot);
        for (const { colId } of input.sort) assertPivotMeasureColumnId(colId, pivot, schemaKey);
    }
    return Object.freeze({
        sort: Object.freeze(input.sort.map((item) => Object.freeze({ ...item }))),
        filters: freezeClone(structuredClone(input.filters)),
        quickFilter: input.quickFilter,
        context: input.context,
        ...(pivot ? { pivot } : snapshotHierarchyQueryOptions(input)),
        ...(revision === undefined ? {} : { pivotSchemaRevision: revision }),
        groupKeys,
        rowGroupCols: pivot?.rowGroupColumns ?? Object.freeze([...(input.rowGroupCols ?? [])]),
        valueCols: Object.freeze((input.valueCols ?? []).map((item) => Object.freeze({ ...item }))),
    });
}

function snapshotHierarchyQueryOptions(
    input: Readonly<RemoteQuery> | Readonly<RemoteDataOptions>,
): Pick<RemoteQuery, 'aggregationScope' | 'groupTotals' | 'grandTotal'> {
    if (
        input.aggregationScope !== undefined &&
        input.aggregationScope !== 'filtered' &&
        input.aggregationScope !== 'all'
    )
        throw new TypeError('Remote aggregationScope must be filtered or all');
    for (const key of ['groupTotals', 'grandTotal'] as const)
        if (input[key] !== undefined && typeof input[key] !== 'boolean')
            throw new TypeError(`Remote ${key} must be boolean`);
    return {
        ...(input.aggregationScope === undefined
            ? {}
            : { aggregationScope: input.aggregationScope }),
        ...(input.groupTotals === undefined ? {} : { groupTotals: input.groupTotals }),
        ...(input.grandTotal === undefined ? {} : { grandTotal: input.grandTotal }),
    };
}

/** Context replacement uses the explicit refresh path, not JSON identity. */
export function remoteProcessingQueryKey(query: Readonly<RemoteQuery>): string {
    if (query.pivot)
        return JSON.stringify({
            sort: query.sort,
            filters: query.filters,
            quickFilter: query.quickFilter,
            pivot: query.pivot,
        });
    return JSON.stringify({
        sort: query.sort,
        filters: query.filters,
        quickFilter: query.quickFilter,
        groupKeys: query.groupKeys ?? [],
        rowGroupCols: query.rowGroupCols ?? [],
        valueCols: query.valueCols ?? [],
        aggregationScope: query.aggregationScope ?? 'filtered',
        groupTotals: query.groupTotals ?? false,
        grandTotal: query.grandTotal ?? false,
    });
}

function freezeClone<T>(input: T, seen = new Set<object>()): T {
    if (input !== null && typeof input === 'object' && !seen.has(input)) {
        seen.add(input);
        for (const value of Object.values(input)) freezeClone(value, seen);
        Object.freeze(input);
    }
    return input;
}
