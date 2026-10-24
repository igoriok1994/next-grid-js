import type { AggregateValue } from '../hierarchy/HierarchyTypes';
import { decodeHierarchyKey } from '../hierarchy/HierarchyKey.ts';
import { isBuiltInAggregate } from '../hierarchy/AggregateBuiltIns.ts';
import type { RemoteRowsRequest, RemoteRowCount } from './RemoteTypes';
import type {
    RemoteAggregateSnapshot,
    RemoteHierarchyNode,
    RemoteHierarchyResult,
} from './RemoteHierarchyTypes';
import { normalizeRemoteOptions, snapshotRowCount } from './RemoteValidation.ts';

/** Validate routing and aggregate names without invoking or sending application functions. */
export function validateRemoteHierarchyRequest(
    request: Readonly<RemoteRowsRequest>,
    aggregateNames: ReadonlySet<string> = new Set(),
): void {
    normalizeRemoteOptions({
        groupKeys: request.groupKeys,
        rowGroupCols: request.rowGroupCols,
        valueCols: request.valueCols,
        aggregationScope: request.aggregationScope,
        groupTotals: request.groupTotals,
        grandTotal: request.grandTotal,
    });
    if (!request.rowGroupCols.length || request.groupKeys.length > request.rowGroupCols.length)
        throw new Error('Remote hierarchy parent depth exceeds its grouping schema');
    for (const key of request.groupKeys) decodeHierarchyKey(key);
    for (const column of request.valueCols)
        if (!isBuiltInAggregate(column.aggFunc) && !aggregateNames.has(column.aggFunc))
            throw new Error(
                `Unknown remote aggregate name "${column.aggFunc}" for column "${column.colId}"`,
            );
    if (
        !Number.isSafeInteger(request.startRow) ||
        !Number.isSafeInteger(request.endRow) ||
        request.startRow < 0 ||
        request.endRow <= request.startRow
    )
        throw new RangeError('Remote hierarchy requires an exclusive nonempty parent-local range');
}

/** Accept only descriptors here; identity is prepared later for actual leaf data. */
export function snapshotRemoteHierarchyResult<T extends object>(
    input: unknown,
    request: Readonly<RemoteRowsRequest>,
    acceptedAggregate?: Readonly<RemoteAggregateSnapshot>,
): Readonly<RemoteHierarchyResult<T>> {
    record(input, ['startRow', 'nodes', 'rowCount', 'parentAggregate'], 'response');
    if (input.startRow !== request.startRow || !Array.isArray(input.nodes))
        throw new Error(
            'Remote hierarchy response must match parent-local startRow and contain nodes only',
        );
    const rowCount =
        input.rowCount === undefined
            ? undefined
            : snapshotRowCount(input.rowCount as Readonly<RemoteRowCount>);
    const expected =
        rowCount && rowCount.kind !== 'estimated'
            ? Math.max(0, Math.min(request.endRow, rowCount.count) - request.startRow)
            : request.endRow - request.startRow;
    if (input.nodes.length !== expected)
        throw new Error(
            'Remote hierarchy response must fill its range or establish an exact terminal count',
        );
    const columns = new Set(request.valueCols.map((value) => value.colId));
    const keys = new Set<string>();
    const isGroupLevel = request.groupKeys.length < request.rowGroupCols.length;
    const nodes = Array.from(input.nodes, (value: unknown): Readonly<RemoteHierarchyNode<T>> => {
        record(value, ['kind', 'key', 'label', 'childCount', 'childAggregate', 'data'], 'node');
        if (value.kind === 'group') {
            record(value, ['kind', 'key', 'label', 'childCount', 'childAggregate'], 'group');
            if (!isGroupLevel || typeof value.key !== 'string' || typeof value.label !== 'string')
                throw new Error('Remote hierarchy group has invalid level/key/label');
            decodeHierarchyKey(value.key);
            if (keys.has(value.key)) throw new Error('Duplicate remote hierarchy sibling key');
            keys.add(value.key);
            const childCount = snapshotRowCount(value.childCount as Readonly<RemoteRowCount>);
            const childAggregate =
                value.childAggregate === undefined
                    ? undefined
                    : snapshotRemoteAggregate(value.childAggregate, columns);
            return Object.freeze({
                kind: 'group',
                key: value.key,
                label: value.label,
                childCount,
                ...(childAggregate ? { childAggregate } : {}),
            });
        }
        record(value, ['kind', 'data'], 'leaf');
        if (
            isGroupLevel ||
            value.kind !== 'leaf' ||
            !value.data ||
            typeof value.data !== 'object' ||
            Array.isArray(value.data)
        )
            throw new Error('Remote hierarchy leaf requires real data at the final grouping level');
        return Object.freeze({ kind: 'leaf', data: value.data as T });
    });
    let parentAggregate =
        input.parentAggregate === undefined
            ? undefined
            : snapshotRemoteAggregate(input.parentAggregate, columns);
    if (acceptedAggregate && parentAggregate)
        parentAggregate = mergeRemoteAggregateSnapshot(acceptedAggregate, parentAggregate);
    return Object.freeze({
        startRow: request.startRow,
        nodes: Object.freeze(nodes),
        ...(rowCount ? { rowCount } : {}),
        ...(parentAggregate ? { parentAggregate } : {}),
    });
}

export function snapshotRemoteAggregate(
    input: unknown,
    columns: ReadonlySet<string>,
): Readonly<RemoteAggregateSnapshot> {
    record(input, ['revision', 'status', 'values'], 'aggregate');
    if (
        typeof input.revision !== 'string' ||
        !input.revision.trim() ||
        (input.status !== 'complete' && input.status !== 'partial')
    )
        throw new Error(
            'Remote aggregate requires an opaque nonblank revision and complete/partial status',
        );
    record(input.values, [...columns], 'aggregate values');
    const values: Record<string, AggregateValue> = Object.create(null) as Record<
        string,
        AggregateValue
    >;
    for (const [key, value] of Object.entries(input.values)) {
        if (
            value !== null &&
            typeof value !== 'string' &&
            typeof value !== 'boolean' &&
            (typeof value !== 'number' || !Number.isFinite(value))
        )
            throw new Error(`Remote aggregate "${key}" must be a finite scalar or null`);
        Object.defineProperty(values, key, { enumerable: true, value });
    }
    return Object.freeze({
        revision: input.revision,
        status: input.status,
        values: Object.freeze(values),
    });
}

export function getRemoteAggregateValue(
    snapshot: Readonly<RemoteAggregateSnapshot> | undefined,
    colId: string,
): AggregateValue | undefined {
    return snapshot?.status === 'complete' &&
        Object.prototype.hasOwnProperty.call(snapshot.values, colId)
        ? snapshot.values[colId]
        : undefined;
}

export function mergeRemoteAggregateSnapshot(
    a: Readonly<RemoteAggregateSnapshot>,
    b: Readonly<RemoteAggregateSnapshot>,
): Readonly<RemoteAggregateSnapshot> {
    if (
        a.revision !== b.revision ||
        (a.status === 'complete' && b.status === 'complete' && !aggregatesEqual(a, b))
    )
        throw new Error(
            'Conflicting remote parent aggregate snapshot; refresh the query generation',
        );
    // Out-of-order partial blocks cannot erase an authoritative complete snapshot.
    return a.status === 'complete' || b.status === 'partial' ? a : b;
}

function aggregatesEqual(
    a: Readonly<RemoteAggregateSnapshot>,
    b: Readonly<RemoteAggregateSnapshot>,
): boolean {
    const keys = Object.keys(a.values);
    return (
        a.revision === b.revision &&
        a.status === b.status &&
        keys.length === Object.keys(b.values).length &&
        keys.every(
            (key) =>
                Object.prototype.hasOwnProperty.call(b.values, key) &&
                Object.is(a.values[key], b.values[key]),
        )
    );
}

function record(
    input: unknown,
    keys: readonly string[],
    context: string,
): asserts input is Record<string, unknown> {
    if (
        input === null ||
        typeof input !== 'object' ||
        Array.isArray(input) ||
        Reflect.ownKeys(input).some((key) => typeof key !== 'string' || !keys.includes(key))
    )
        throw new TypeError(`Invalid remote hierarchy ${context} fields`);
}
