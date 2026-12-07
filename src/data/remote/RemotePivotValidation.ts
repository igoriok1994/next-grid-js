import type {
    AggregateValue,
    PivotConfig,
    PivotResultColumn,
    RemotePivotNode,
    RemotePivotTotal,
    RemotePivotResult,
} from '../../types';
import { decodeHierarchyKey } from '../hierarchy/HierarchyKey.ts';
import {
    assertPivotMeasureColumnId,
    getPivotColumnId,
    getPivotSchemaKey,
} from '../pivot/PivotKey.ts';
import { getPivotColumnLimit } from '../pivot/PivotNormalization.ts';
import type { RemoteRowCount, RemoteRowsRequest } from './RemoteTypes';
import { snapshotRowCount } from './RemoteValidation.ts';

export interface PinnedPivotSchema {
    readonly schemaKey: string;
    readonly schemaRevision: string;
    readonly aggregateRevision: string;
    readonly schemaDigest: string;
    readonly schema: readonly Readonly<PivotResultColumn>[];
}

export interface RemotePivotValidationContext {
    readonly request: Readonly<RemoteRowsRequest>;
    readonly config: Readonly<PivotConfig>;
    readonly dataEpoch: string;
    readonly columnLimit?: number;
    readonly pinned?: Readonly<PinnedPivotSchema>;
}

export interface ValidatedRemotePivotBlock extends RemotePivotResult, PinnedPivotSchema {
    readonly schema: readonly Readonly<PivotResultColumn>[];
    readonly totals: readonly Readonly<RemotePivotTotal>[];
    readonly dataEpoch: string;
}

export class RemotePivotValidationError extends Error {
    readonly code: 'columnLimit' | 'revisionConflict' | 'invalidResult' | 'cacheBudget';
    /** Lets the core tell the error apart without importing this module. */
    readonly isPivotValidation = true as const;

    constructor(code: RemotePivotValidationError['code'], message: string) {
        super(message);
        this.code = code;
    }
}

export function assertRemotePivotColumnLimit(columnCount: number, limit: number): void {
    if (columnCount > limit)
        throw new RemotePivotValidationError(
            'columnLimit',
            `Pivot generated column limit ${limit} exceeded`,
        );
}

const emptyValues: Readonly<Record<string, AggregateValue>> = Object.freeze(Object.create(null));

export function snapshotRemotePivotResult(
    input: unknown,
    context: Readonly<RemotePivotValidationContext>,
): Readonly<ValidatedRemotePivotBlock> {
    const { request, config, pinned } = context;
    const limit = getPivotColumnLimit(context.columnLimit);
    record(
        input,
        [
            'kind',
            'schemaKey',
            'schemaRevision',
            'aggregateRevision',
            'schema',
            'startRow',
            'rowCount',
            'groupPath',
            'nodes',
            'totals',
            'sourceRowCount',
            'matchingRowCount',
        ],
        'response',
    );
    const schemaKey = getPivotSchemaKey(config);
    if (!request.pivot || input.kind !== 'pivot' || input.schemaKey !== schemaKey)
        throw new TypeError(
            'Remote pivot response requires its canonical schema key and query mode',
        );
    const schemaRevision = revision(input.schemaRevision);
    const aggregateRevision = revision(input.aggregateRevision);
    if (
        pinned &&
        (pinned.schemaKey !== schemaKey ||
            pinned.schemaRevision !== schemaRevision ||
            pinned.aggregateRevision !== aggregateRevision)
    )
        throw revisionConflict();

    const groupPath = path(input.groupPath);
    if (!samePath(groupPath, request.groupKeys) || groupPath.length > config.rowGroupColumns.length)
        throw new Error('Remote pivot response belongs to a different parent');
    if (!pinned && groupPath.length)
        throw new Error('Remote pivot requires a schema-bearing initial root response');
    const schema =
        input.schema === undefined
            ? pinned?.schema
            : snapshotSchema(input.schema, config, schemaKey, limit);
    if (!schema) throw new Error('Remote pivot first root response requires the full schema');
    const schemaDigest =
        schema === pinned?.schema
            ? pinned.schemaDigest
            : JSON.stringify(schema.map(({ colId, name }) => [colId, name]));
    if (pinned && schemaDigest !== pinned.schemaDigest) throw revisionConflict();
    const columnIds = new Set(schema.map(({ colId }) => colId));

    const { startRow, endRow } = request;
    if (
        !Number.isSafeInteger(startRow) ||
        startRow < 0 ||
        !Number.isSafeInteger(endRow) ||
        endRow <= startRow ||
        input.startRow !== startRow ||
        !Array.isArray(input.nodes)
    )
        throw new RangeError('Remote pivot requires a matching parent-local exclusive range');
    const rowCount = count(input.rowCount);
    const groups = config.rowGroupColumns.length;
    if (
        (groups && groupPath.length === groups && rowCount.count !== 0) ||
        (!groups && rowCount.count > 1)
    )
        throw new RangeError('Remote pivot row count exceeds the result depth');
    const length =
        rowCount.kind === 'estimated'
            ? endRow - startRow
            : Math.max(0, Math.min(endRow, rowCount.count) - startRow);
    if (input.nodes.length !== length)
        throw new RangeError(
            'Remote pivot block must fill its requested range or establish its terminal count',
        );

    const siblingKeys = new Set<string>();
    const nodes = Object.freeze(
        Array.from(input.nodes, (value: unknown): Readonly<RemotePivotNode> => {
            record(value, ['groupPath', 'childCount', 'status', 'values'], 'node');
            const child = path(value.groupPath);
            if (
                groups
                    ? child.length !== groupPath.length + 1 ||
                      child.length > groups ||
                      !samePath(child.slice(0, -1), groupPath)
                    : child.length !== 0 || length !== 1 || startRow !== 0
            )
                throw new Error('Remote pivot node is not a sibling at the requested parent depth');
            const key = JSON.stringify(child);
            if (siblingKeys.has(key)) throw new Error('Duplicate remote pivot sibling path');
            siblingKeys.add(key);
            const childCount = count(value.childCount);
            if (
                child.length === groups &&
                (childCount.kind === 'estimated' || childCount.count !== 0)
            )
                throw new Error('Remote pivot terminal result cannot declare children');
            return Object.freeze({
                groupPath: child,
                childCount,
                ...snapshotValues(value, columnIds),
            });
        }),
    );
    const totals = snapshotTotals(input.totals, config, groupPath, columnIds);
    return Object.freeze({
        kind: 'pivot',
        startRow,
        groupPath,
        rowCount,
        nodes,
        totals,
        schema: pinned?.schema ?? schema,
        schemaKey,
        schemaRevision,
        aggregateRevision,
        schemaDigest,
        dataEpoch: context.dataEpoch,
        ...(input.sourceRowCount === undefined
            ? {}
            : { sourceRowCount: count(input.sourceRowCount) }),
        ...(input.matchingRowCount === undefined
            ? {}
            : { matchingRowCount: count(input.matchingRowCount) }),
    });
}

function snapshotSchema(
    value: unknown,
    config: Readonly<PivotConfig>,
    schemaKey: string,
    limit: number,
): readonly Readonly<PivotResultColumn>[] {
    if (!Array.isArray(value)) throw new TypeError('Invalid remote pivot schema');
    assertRemotePivotColumnLimit(value.length, limit);
    const ids = new Set<string>();
    const measuresPerPath = new Map<string, number>();
    const descriptors = Array.from(value, (item: unknown): Readonly<PivotResultColumn> => {
        record(item, ['key', 'colId', 'name'], 'column');
        record(item.key, ['schemaKey', 'pivotPath', 'measureId', 'totalKind'], 'column key');
        const { colId, name } = item;
        const { measureId, totalKind } = item.key;
        if (
            typeof colId !== 'string' ||
            typeof name !== 'string' ||
            item.key.schemaKey !== schemaKey ||
            typeof measureId !== 'string' ||
            (totalKind !== 'none' && totalKind !== 'rowTotal')
        )
            throw new TypeError('Invalid remote pivot column descriptor');
        const pivotPath = path(item.key.pivotPath);
        const key = Object.freeze({ schemaKey, measureId, totalKind, pivotPath });
        if (getPivotColumnId(key) !== colId) throw new Error('Invalid remote pivot column ID');
        assertPivotMeasureColumnId(colId, config, schemaKey);
        if (ids.has(colId)) throw new Error('Duplicate remote pivot column ID');
        ids.add(colId);
        const tuple = JSON.stringify(pivotPath);
        measuresPerPath.set(tuple, (measuresPerPath.get(tuple) ?? 0) + 1);
        return Object.freeze({ key, colId, name });
    });
    if (
        (config.rowTotals && !measuresPerPath.has('[]')) ||
        [...measuresPerPath.values()].some((size) => size !== config.measures.length)
    )
        throw new Error(
            'Remote pivot schema must include every measure for each path and enabled row totals',
        );
    return Object.freeze(descriptors);
}

function snapshotTotals(
    value: unknown,
    config: Readonly<PivotConfig>,
    parent: readonly string[],
    columns: ReadonlySet<string>,
): readonly Readonly<RemotePivotTotal>[] {
    if (value === undefined) return Object.freeze([]);
    if (!Array.isArray(value) || value.length > 1)
        throw new Error('Duplicate or invalid remote pivot totals');
    return Object.freeze(
        Array.from(value, (item: unknown): Readonly<RemotePivotTotal> => {
            record(item, ['groupPath', 'totalKind', 'status', 'values'], 'total');
            const groupPath = path(item.groupPath);
            const totalKind = parent.length ? 'groupTotal' : 'grandTotal';
            if (
                !samePath(groupPath, parent) ||
                item.totalKind !== totalKind ||
                !(parent.length ? config.groupTotals : config.columnTotals)
            )
                throw new Error('Remote pivot total is disabled or belongs to another parent');
            return Object.freeze({ groupPath, totalKind, ...snapshotValues(item, columns) });
        }),
    );
}

function snapshotValues(
    input: Readonly<Record<string, unknown>>,
    columns: ReadonlySet<string>,
): Pick<RemotePivotNode, 'status' | 'values'> {
    const { status, values } = input;
    if (status !== 'complete' && status !== 'partial')
        throw new TypeError('Invalid remote pivot value status');
    record(values, columns, 'values');
    const snapshot: Record<string, AggregateValue> = Object.create(null);
    for (const [id, value] of Object.entries(values)) {
        if (
            value !== null &&
            typeof value !== 'string' &&
            typeof value !== 'boolean' &&
            (typeof value !== 'number' || !Number.isFinite(value))
        )
            throw new TypeError('Remote pivot values must be finite scalars or null');
        if (status === 'complete') snapshot[id] = value;
    }
    return { status, values: status === 'complete' ? Object.freeze(snapshot) : emptyValues };
}

function revision(value: unknown): string {
    if (typeof value !== 'string' || !value.trim())
        throw new TypeError('Remote pivot revisions must be nonblank strings');
    return value;
}

function revisionConflict(): RemotePivotValidationError {
    return new RemotePivotValidationError(
        'revisionConflict',
        'Conflicting remote pivot revision or schema. Refresh the query generation.',
    );
}

function count(value: unknown): Readonly<RemoteRowCount> {
    record(value, ['kind', 'count'], 'count');
    return snapshotRowCount(value as unknown as RemoteRowCount);
}

function path(value: unknown): readonly string[] {
    if (!Array.isArray(value) || value.length > 64)
        throw new TypeError('Invalid remote pivot key path');
    return Object.freeze(
        Array.from(value, (segment: unknown): string => {
            if (typeof segment !== 'string')
                throw new TypeError('Remote pivot keys must be canonical strings');
            decodeHierarchyKey(segment);
            return segment;
        }),
    );
}

function samePath(a: readonly string[], b: readonly string[]): boolean {
    return a.length === b.length && a.every((segment, index) => segment === b[index]);
}

function record(
    value: unknown,
    fields: readonly string[] | ReadonlySet<string>,
    label: string,
): asserts value is Record<string, unknown> {
    if (
        !value ||
        typeof value !== 'object' ||
        Array.isArray(value) ||
        (Object.getPrototypeOf(value) !== Object.prototype &&
            Object.getPrototypeOf(value) !== null) ||
        Reflect.ownKeys(value).some(
            (field) =>
                typeof field !== 'string' ||
                !('has' in fields ? fields.has(field) : fields.includes(field)) ||
                !Object.prototype.hasOwnProperty.call(
                    Object.getOwnPropertyDescriptor(value, field),
                    'value',
                ),
        )
    )
        throw new TypeError(`Invalid remote pivot ${label} fields`);
}
