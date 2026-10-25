import type {
    CellMutationOptions,
    CellMutationResult,
    CellValueChange,
    CellValueChangeRecord,
    RowDataUpdate,
    ValueChangeParams,
} from '../types.ts';
import { ColumnModel, type NormalizedColumn } from './ColumnModel.ts';
import { ClientSideRowModel, type OwnedRowModel } from './RowModel.ts';
import { RowIdentityModel, RowIdentityError } from './RowIdentityModel.ts';
import { ValueMutationService } from './ValueMutationService.ts';
import { GridValueError, ValueService } from './ValueService.ts';

export const MAX_CELL_CHANGES = 10_000;
type Rows<T extends object> = OwnedRowModel<T>;
interface ResolvedCell<T extends object> {
    readonly column: Readonly<NormalizedColumn<T>>;
    readonly data: T;
    readonly rowId: string;
    readonly sourceIndex: number;
    readonly newValue: unknown;
}
export interface PreparedCellChanges<T extends object> {
    readonly result: Readonly<CellMutationResult>;
    readonly updates: readonly Readonly<RowDataUpdate<T>>[];
}

/** Called only inside the command owner's callback guard; never publishes models or DOM. */
export function prepareCellChanges<T extends object>(
    input: readonly Readonly<CellValueChange>[],
    options: Readonly<CellMutationOptions>,
    rows: Rows<T>,
    identity: RowIdentityModel<T>,
    columns: ColumnModel<T>,
    values: ValueService<T>,
    getSourceIndex?: (displayIndex: number) => number | undefined,
): Readonly<PreparedCellChanges<T>> {
    options = snapshotCellMutationOptions(options);
    const origin = options.origin ?? 'api';
    if (!Array.isArray(input)) throw new TypeError('Cell changes must be an array');
    if (input.length > MAX_CELL_CHANGES)
        throw new RangeError(`Cell changes exceed ${MAX_CELL_CHANGES} targets`);
    // Snapshot every address/value before an identity or mutation callback can change caller input.
    const changes = Array.from(input, (entry: Readonly<CellValueChange>) => {
        assertFields(entry, ['cell', 'newValue'], 'Cell change');
        if (!Object.prototype.hasOwnProperty.call(entry, 'newValue'))
            throw new TypeError('Cell change newValue is required (explicit undefined is allowed)');
        assertFields(entry.cell, ['row', 'colId'], 'Cell address');
        const cell = entry.cell;
        assertFields(cell.row, ['rowId', 'displayIndex'], 'Row address');
        const rowId = cell.row.rowId;
        const displayIndex = cell.row.displayIndex;
        if (
            Object.keys(cell.row).length !== 1 ||
            (rowId === undefined) === (displayIndex === undefined)
        )
            throw new TypeError('Row address requires exactly one rowId or displayIndex');
        if (rowId !== undefined && (typeof rowId !== 'string' || !rowId.trim()))
            throw new TypeError('Row address rowId must be nonblank');
        if (displayIndex !== undefined && (!Number.isSafeInteger(displayIndex) || displayIndex < 0))
            throw new TypeError('Row address displayIndex must be nonnegative');
        if (typeof cell.colId !== 'string' || !columns.hasColumn(cell.colId))
            throw new TypeError(`Unknown column "${cell.colId}"`);
        if (rowId !== undefined && !identity.hasExplicitIdentity())
            throw new Error('Row ID addressing requires an explicit identity strategy');
        return { rowId, displayIndex, colId: cell.colId, newValue: entry.newValue };
    });
    const failure = (
        status: 'readonly' | 'invalid' | 'unavailable',
        index: number,
        message: string,
    ): Readonly<PreparedCellChanges<T>> =>
        Object.freeze({
            result: Object.freeze({ status, index, message }),
            updates: Object.freeze([]),
        });
    const resolved: ResolvedCell<T>[] = [];
    const seen = new Map<number, Set<string>>();
    const resolvedIds = new Map<string, number>();
    for (let index = 0; index < changes.length; index++) {
        const entry = changes[index];
        const sourceIndex =
            entry.rowId !== undefined
                ? identity.getSourceIndexById(entry.rowId)
                : getSourceIndex
                  ? getSourceIndex(entry.displayIndex!)
                  : rows.getSourceIndex(entry.displayIndex!);
        const data = sourceIndex === undefined ? undefined : rows.getSourceRow(sourceIndex);
        if (sourceIndex === undefined || data === undefined)
            return failure('unavailable', index, 'Cell row is unavailable');
        const rowId = identity.getRowId(sourceIndex, data);
        if (rowId === undefined)
            return failure('unavailable', index, 'Cell identity is unavailable');
        const previousIndex = resolvedIds.get(rowId);
        if (previousIndex !== undefined && previousIndex !== sourceIndex) {
            const indices = [previousIndex, sourceIndex];
            console.warn('NextGrid duplicate row identity', {
                dataEpoch: identity.getDataEpoch(),
                rowId,
                sourceIndices: indices,
            });
            throw new RowIdentityError(
                `Duplicate row ID "${rowId}" at source indices ${indices.join(', ')}`,
                indices,
            );
        }
        resolvedIds.set(rowId, sourceIndex);
        const ids = seen.get(sourceIndex) ?? new Set<string>();
        if (ids.has(entry.colId)) throw new TypeError('Duplicate cell target');
        ids.add(entry.colId);
        seen.set(sourceIndex, ids);
        resolved.push({
            column: columns.getColumnById(entry.colId)!,
            data,
            rowId,
            sourceIndex,
            newValue: entry.newValue,
        });
    }
    // Resolve availability first, then reject utility targets before any parser,
    // validator or setter can observe a partially accepted mutation rectangle.
    const utility = resolved.findIndex(({ column }) => column.kind !== undefined);
    if (utility !== -1) return failure('readonly', utility, 'Cell is read-only (disabled)');
    const mode = rows instanceof ClientSideRowModel ? 'client' : 'request';
    const mutations = new ValueMutationService(values);
    const updates = new Map<number, Readonly<RowDataUpdate<T>>>();
    const records: Readonly<CellValueChangeRecord>[] = [];
    const expected: { entry: ResolvedCell<T>; value: unknown }[] = [];
    try {
        for (let index = 0; index < resolved.length; index++) {
            const entry = resolved[index];
            const data = updates.get(entry.sourceIndex)?.data ?? entry.data;
            const prepared = mutations.prepare({
                ...entry,
                data,
                origin,
                dataEpoch: identity.getDataEpoch(),
                mode,
            });
            if (prepared.kind === 'invalid') return failure('invalid', index, prepared.message);
            if (prepared.kind === 'readonly')
                return failure('readonly', index, `Cell is read-only (${prepared.reason})`);
            expected.push({ entry, value: prepared.value });
            if (prepared.kind === 'changed')
                updates.set(entry.sourceIndex, { rowId: entry.rowId, data: prepared.data });
            const oldValue =
                data === entry.data
                    ? prepared.oldValue
                    : readValue(values, entry.column, entry.data, entry.sourceIndex);
            if (prepared.kind === 'unchanged' && data === entry.data) continue;
            if (
                data !== entry.data &&
                equalValues(
                    entry.column,
                    Object.freeze({
                        data: entry.data,
                        colId: entry.column.colId,
                        rowId: entry.rowId,
                        sourceIndex: entry.sourceIndex,
                        dataEpoch: identity.getDataEpoch(),
                        origin,
                        oldValue,
                        newValue: prepared.value,
                    }),
                )
            )
                continue;
            records.push(
                Object.freeze({
                    previousRowId: entry.rowId,
                    rowId: entry.rowId,
                    sourceIndex: entry.sourceIndex,
                    colId: entry.column.colId,
                    oldValue,
                    newValue: prepared.value,
                }),
            );
        }
        if (mode === 'client' && updates.size > 0) {
            // A later setter must not silently overwrite an earlier requested cell in the same row.
            for (const { entry, value } of expected) {
                const column = entry.column;
                const data = updates.get(entry.sourceIndex)?.data ?? entry.data;
                const actual = readValue(values, column, data, entry.sourceIndex);
                const equal = equalValues(
                    column,
                    Object.freeze({
                        data,
                        colId: column.colId,
                        rowId: entry.rowId,
                        sourceIndex: entry.sourceIndex,
                        dataEpoch: identity.getDataEpoch(),
                        origin,
                        oldValue: value,
                        newValue: actual,
                    }),
                );
                if (!equal)
                    throw new GridValueError(
                        'valueSetter',
                        column.colId,
                        [entry.sourceIndex],
                        'A later setter overwrote a requested cell value',
                    );
            }
        }
        return Object.freeze({
            result: Object.freeze({
                status:
                    records.length === 0
                        ? 'unchanged'
                        : mode === 'client'
                          ? 'applied'
                          : 'requested',
                changes: Object.freeze(records),
            }),
            updates: Object.freeze([...updates.values()]),
        });
    } finally {
        mutations.destroy();
    }
}

function equalValues<T extends object>(
    column: Readonly<NormalizedColumn<T>>,
    params: Readonly<ValueChangeParams<T>>,
): boolean {
    try {
        const result = column.valueEquals
            ? column.valueEquals(params)
            : Object.is(params.oldValue, params.newValue);
        if (typeof result !== 'boolean') {
            try {
                Promise.prototype.then.call(result, undefined, (): undefined => undefined);
            } catch {
                /* not a native Promise */
            }
            throw new TypeError('valueEquals must synchronously return a boolean');
        }
        return result;
    } catch (cause) {
        throw new GridValueError(
            'valueEquals',
            column.colId,
            [params.sourceIndex],
            cause instanceof Error ? cause.message : String(cause),
            cause,
        );
    }
}

function readValue<T extends object>(
    values: ValueService<T>,
    column: Readonly<NormalizedColumn<T>>,
    data: T,
    sourceIndex: number,
): unknown {
    try {
        const value = values.getValue(column, data, sourceIndex);
        if (
            value !== null &&
            (typeof value === 'object' || typeof value === 'function') &&
            typeof Reflect.get(value, 'then') === 'function'
        ) {
            try {
                Promise.prototype.then.call(value, undefined, (): undefined => undefined);
            } catch {
                /* not a native Promise */
            }
            throw new TypeError('Mutation value getters must be synchronous');
        }
        return value;
    } catch (cause) {
        if (cause instanceof GridValueError) throw cause;
        throw new GridValueError(
            'valueGetter',
            column.colId,
            [sourceIndex],
            cause instanceof Error ? cause.message : String(cause),
            cause,
        );
    }
}

export function snapshotCellMutationOptions(
    options: Readonly<CellMutationOptions>,
): Readonly<CellMutationOptions> {
    assertFields(options, ['origin', 'dataEpoch', 'modelVersion'], 'Cell mutation options');
    const { origin = 'api', dataEpoch, modelVersion } = options;
    if (!['api', 'edit', 'paste', 'cut', 'delete', 'fill', 'undo', 'redo'].includes(origin))
        throw new TypeError('Unknown cell mutation origin');
    if (dataEpoch !== undefined && (typeof dataEpoch !== 'string' || !dataEpoch.trim()))
        throw new TypeError('Cell mutation dataEpoch must be a nonblank string');
    if (modelVersion !== undefined && (!Number.isSafeInteger(modelVersion) || modelVersion < 0))
        throw new TypeError('Cell mutation modelVersion must be a nonnegative safe integer');
    return Object.freeze({ origin, dataEpoch, modelVersion });
}

function assertFields(
    value: unknown,
    allowed: readonly string[],
    name: string,
): asserts value is object {
    if (value === null || typeof value !== 'object' || Array.isArray(value))
        throw new TypeError(`${name} must be an object`);
    for (const key of Reflect.ownKeys(value))
        if (typeof key !== 'string' || !allowed.includes(key))
            throw new TypeError(`${name} has an unsupported field "${String(key)}"`);
}
