import type {
    AggregateDefinition,
    PivotExpansionState,
    PivotGroupColumnOptions,
    PivotState,
    PivotDormantColumnState,
    PivotValueFormatterParams,
    PivotKeyParams,
    HierarchyKeyValue,
    SuspendedGridViewState,
    ColumnState,
    SourceViewFocusPosition,
    SelectionState,
    PivotResultFocusPosition,
    PivotOptions,
} from '../types';
import { assertSerializableState } from './GridStateV5.ts';
import { snapshotAggregateRegistry } from '../data/hierarchy/HierarchyNormalization.ts';
import { getPivotColumnLimit } from '../data/pivot/PivotNormalization.ts';
import { decodeHierarchyKey } from '../data/hierarchy/HierarchyKey.ts';
import { snapshotHierarchyNodeKey } from '../data/hierarchy/HierarchyKey.ts';
import { assertSelectionStateVersion } from '../model/SelectionModel.ts';
import { normalizeFullWidthFocus } from '../model/FocusModel.ts';
import { normalizeResultSelectionState } from './GridStateV5.ts';

export interface PivotRuntime<T extends object> {
    readonly pivotColumnLimit: number;
    readonly pivotAggregateFunctions: Readonly<Record<string, Readonly<AggregateDefinition>>>;
    readonly pivotKeyGetter?: (params: Readonly<PivotKeyParams<T>>) => HierarchyKeyValue;
    readonly pivotValueFormatter?: (params: Readonly<PivotValueFormatterParams>) => string;
    readonly pivotGroupColumn: Readonly<PivotGroupColumnOptions>;
}

const DEFAULT_PIVOT_RUNTIME: Readonly<PivotRuntime<object>> = Object.freeze({
    pivotColumnLimit: getPivotColumnLimit(undefined),
    pivotAggregateFunctions: snapshotAggregateRegistry(undefined),
    pivotGroupColumn: Object.freeze({}),
});

export function snapshotPivotOptions(input: unknown): false | Readonly<PivotOptions> {
    if (input === undefined || input === false) return false;
    const options = record(input, [
        'pivotColumns',
        'rowGroupColumns',
        'measures',
        'aggregationScope',
        'rowTotals',
        'columnTotals',
        'groupTotals',
    ]);
    const pivotColumns = stringIds(options.pivotColumns, true),
        rowGroupColumns = stringIds(options.rowGroupColumns, false);
    if (!Array.isArray(options.measures) || !options.measures.length)
        throw new Error('Pivot requires measures');
    const measures = options.measures.map((value: unknown) => {
        const measure = record(value, ['measureId', 'colId', 'aggFunc']);
        return Object.freeze({
            measureId: id(measure.measureId),
            colId: id(measure.colId),
            aggFunc: id(measure.aggFunc),
        });
    });
    if (new Set(measures.map((measure) => measure.measureId)).size !== measures.length)
        throw new Error('Duplicate pivot measure ID');
    const aggregationScope = options.aggregationScope ?? 'filtered';
    if (aggregationScope !== 'filtered' && aggregationScope !== 'all')
        throw new Error('Invalid pivot aggregation scope');
    const flag = (name: string): boolean => {
        const value = options[name] ?? false;
        if (typeof value !== 'boolean') throw new Error(`Invalid pivot ${name}`);
        return value;
    };
    return Object.freeze({
        pivotColumns,
        rowGroupColumns,
        measures: Object.freeze(measures),
        aggregationScope,
        rowTotals: flag('rowTotals'),
        columnTotals: flag('columnTotals'),
        groupTotals: flag('groupTotals'),
    });
}

export function normalizePivotRuntime<T extends object>(
    input: Readonly<Record<string, unknown>>,
): Readonly<PivotRuntime<T>> {
    if (
        input.pivotColumnLimit === undefined &&
        input.pivotAggregateFunctions === undefined &&
        input.pivotKeyGetter === undefined &&
        input.pivotValueFormatter === undefined &&
        input.pivotGroupColumn === undefined
    )
        return DEFAULT_PIVOT_RUNTIME;
    const limit = getPivotColumnLimit(input.pivotColumnLimit as number | undefined);
    for (const key of ['pivotKeyGetter', 'pivotValueFormatter'])
        if (input[key] !== undefined && typeof input[key] !== 'function')
            throw new TypeError(`${key} must be a callback`);
    const group =
        input.pivotGroupColumn === undefined
            ? {}
            : record(input.pivotGroupColumn, [
                  'name',
                  'width',
                  'minWidth',
                  'maxWidth',
                  'flex',
                  'pinned',
                  'isMovable',
                  'isResizable',
              ]);
    const min = group.minWidth ?? 40;
    const width = group.width ?? 220;
    const max = group.maxWidth ?? Infinity;
    if (
        typeof min !== 'number' ||
        !Number.isFinite(min) ||
        min <= 0 ||
        typeof width !== 'number' ||
        !Number.isFinite(width) ||
        width < min ||
        typeof max !== 'number' ||
        max < width ||
        (group.maxWidth !== undefined && !Number.isFinite(max))
    )
        throw new TypeError('Invalid pivot group column width constraints');
    if (
        group.flex !== undefined &&
        group.flex !== null &&
        (typeof group.flex !== 'number' || !Number.isFinite(group.flex) || group.flex <= 0)
    )
        throw new TypeError('Invalid pivot group column flex');
    if (
        group.pinned !== undefined &&
        group.pinned !== null &&
        group.pinned !== 'start' &&
        group.pinned !== 'end'
    )
        throw new TypeError('Invalid pivot group column pin');
    for (const key of ['isMovable', 'isResizable'])
        if (group[key] !== undefined && typeof group[key] !== 'boolean')
            throw new TypeError(`Invalid pivot group column ${key}`);
    if (group.name !== undefined && typeof group.name !== 'string')
        throw new TypeError('Invalid pivot group column name');
    return Object.freeze({
        pivotColumnLimit: limit,
        pivotAggregateFunctions: snapshotAggregateRegistry(
            input.pivotAggregateFunctions as PivotRuntime<T>['pivotAggregateFunctions'],
        ),
        pivotKeyGetter: input.pivotKeyGetter as PivotRuntime<T>['pivotKeyGetter'],
        pivotValueFormatter: input.pivotValueFormatter as PivotRuntime<T>['pivotValueFormatter'],
        pivotGroupColumn: Object.freeze({ ...group }) as Readonly<PivotGroupColumnOptions>,
    });
}

export function normalizePivotExpansion(input: unknown): Readonly<PivotExpansionState> {
    if (input === undefined)
        return Object.freeze({ defaultExpandedDepth: 0, overrides: Object.freeze([]) });
    assertSerializableState(input);
    const state = record(input, ['defaultExpandedDepth', 'overrides']);
    const depth = state.defaultExpandedDepth;
    if (depth !== 'all' && (!Number.isSafeInteger(depth) || (depth as number) < 0))
        throw new TypeError('Invalid pivot expansion depth');
    if (!Array.isArray(state.overrides))
        throw new TypeError('Pivot expansion overrides must be an array');
    const paths = new Set<string>();
    const overrides = state.overrides.map((item: unknown) => {
        const override = record(item, ['groupPath', 'expanded']);
        if (!Array.isArray(override.groupPath) || !override.groupPath.length)
            throw new TypeError('Invalid pivot expansion path');
        const path = Object.freeze(override.groupPath.map(id));
        path.forEach(decodeHierarchyKey);
        if (typeof override.expanded !== 'boolean')
            throw new TypeError('Invalid pivot expansion override');
        const key = JSON.stringify(path);
        if (paths.has(key)) throw new TypeError('Duplicate pivot expansion path');
        paths.add(key);
        return Object.freeze({ groupPath: path, expanded: override.expanded });
    });
    return Object.freeze({
        defaultExpandedDepth: depth as number | 'all',
        overrides: Object.freeze(overrides),
    });
}

export function normalizePivotState(input: unknown): Readonly<PivotState> {
    assertSerializableState(input);
    const state = record(input, [
        'enabled',
        'pivotColumns',
        'rowGroupColumns',
        'measures',
        'aggregationScope',
        'rowTotals',
        'columnTotals',
        'groupTotals',
        'schema',
        'expansion',
    ]);
    if (state.enabled === false) {
        record(input, ['enabled']);
        return Object.freeze({ enabled: false });
    }
    if (state.enabled !== true) throw new TypeError('Pivot enabled must be boolean');
    const pivotColumns = stringIds(state.pivotColumns, true);
    const rowGroupColumns = stringIds(state.rowGroupColumns, false);
    if (!Array.isArray(state.measures) || !state.measures.length)
        throw new TypeError('Pivot requires measures');
    const measures = state.measures.map((item: unknown) => {
        const measure = record(item, ['measureId', 'colId', 'aggFunc']);
        return Object.freeze({
            measureId: id(measure.measureId),
            colId: id(measure.colId),
            aggFunc: id(measure.aggFunc),
        });
    });
    if (new Set(measures.map((m) => m.measureId)).size !== measures.length)
        throw new TypeError('Duplicate pivot measure ID');
    if (state.aggregationScope !== 'all' && state.aggregationScope !== 'filtered')
        throw new TypeError('Invalid pivot aggregation scope');
    for (const key of ['rowTotals', 'columnTotals', 'groupTotals'])
        if (typeof state[key] !== 'boolean') throw new TypeError(`Invalid pivot ${key}`);
    const schema = record(state.schema, ['schemaKey', 'schemaRevision']);
    return Object.freeze({
        enabled: true,
        pivotColumns,
        rowGroupColumns,
        measures: Object.freeze(measures),
        aggregationScope: state.aggregationScope,
        rowTotals: state.rowTotals as boolean,
        columnTotals: state.columnTotals as boolean,
        groupTotals: state.groupTotals as boolean,
        schema: Object.freeze({
            schemaKey: id(schema.schemaKey),
            schemaRevision: id(schema.schemaRevision),
        }),
        expansion: normalizePivotExpansion(state.expansion),
    });
}

export function normalizePivotDormantColumns(
    input: unknown,
): readonly Readonly<PivotDormantColumnState>[] {
    assertSerializableState(input);
    if (!Array.isArray(input) || input.length > 512)
        throw new TypeError('Pivot dormant state exceeds 512 entries');
    const seen = new Set<string>();
    return Object.freeze(
        input.map((value: unknown) => {
            const entry = record(value, ['schemaKey', 'columns']);
            const schemaKey = id(entry.schemaKey);
            const columns = record(entry.columns, ['version', 'columns']);
            if (
                columns.version !== 1 ||
                !Array.isArray(columns.columns) ||
                columns.columns.length !== 1
            )
                throw new TypeError('Dormant entry requires exactly one column');
            const item = record(columns.columns[0], [
                'colId',
                'width',
                'isVisible',
                'pinned',
                'flex',
            ]);
            const colId = id(item.colId);
            if (
                typeof item.width !== 'number' ||
                !Number.isFinite(item.width) ||
                item.width <= 0 ||
                typeof item.isVisible !== 'boolean' ||
                (item.pinned !== null && item.pinned !== 'start' && item.pinned !== 'end') ||
                (item.flex !== null &&
                    (typeof item.flex !== 'number' ||
                        !Number.isFinite(item.flex) ||
                        item.flex <= 0))
            )
                throw new TypeError('Invalid dormant column layout');
            const key = JSON.stringify([schemaKey, colId]);
            if (seen.has(key)) throw new TypeError('Duplicate dormant column');
            seen.add(key);
            return Object.freeze({
                schemaKey,
                columns: Object.freeze({
                    version: 1 as const,
                    columns: Object.freeze([
                        Object.freeze({
                            colId,
                            width: item.width,
                            isVisible: item.isVisible,
                            pinned: item.pinned,
                            flex: item.flex,
                        }),
                    ]),
                }),
            });
        }),
    );
}

export function normalizePivotFocus(input: unknown): Readonly<PivotResultFocusPosition> {
    assertSerializableState(input);
    const focus = record(input, ['kind', 'cell']);
    if (focus.kind !== 'pivotResult') throw new Error('Pivot focus requires result kind');
    const cell = record(focus.cell, ['row', 'column']);
    const selection = normalizeResultSelectionState({
        version: 3,
        ranges: [
            {
                rangeId: 'focus',
                rows: [cell.row],
                columns: [cell.column],
                anchor: cell,
                focus: cell,
            },
        ],
    });
    return Object.freeze({ kind: 'pivotResult', cell: selection.ranges[0].anchor });
}

export function normalizeSuspendedPivotSource(
    input: unknown,
): Readonly<SuspendedGridViewState> | null {
    if (input === null) return null;
    assertSerializableState(input);
    const source = record(input, ['columns', 'selection', 'sort', 'focus']);
    const columns = record(source.columns, ['version', 'columns']);
    if (columns.version !== 1 || !Array.isArray(columns.columns))
        throw new Error('Suspended source requires column state');
    const layouts = columns.columns.map(
        (item: unknown) =>
            normalizePivotDormantColumns([
                { schemaKey: 'source', columns: { version: 1, columns: [item] } },
            ])[0].columns.columns[0],
    );
    if (new Set(layouts.map((item) => item.colId)).size !== layouts.length)
        throw new Error('Duplicate suspended source column');
    assertSelectionStateVersion(source.selection as SelectionState);
    if (!Array.isArray(source.sort)) throw new Error('Suspended source sort must be an array');
    const seen = new Set<string>();
    const sort = source.sort.map((value: unknown) => {
        const item = record(value, ['colId', 'direction']);
        const colId = id(item.colId);
        if (seen.has(colId) || (item.direction !== 'asc' && item.direction !== 'desc'))
            throw new Error('Invalid suspended source sort');
        seen.add(colId);
        return Object.freeze({ colId, direction: item.direction });
    });
    let focus: Readonly<SourceViewFocusPosition> = null;
    if (source.focus !== null) {
        const value = record(source.focus, ['kind', 'colId', 'row', 'preferredColId']);
        if (value.kind === 'fullWidth')
            focus = normalizeFullWidthFocus(
                value as unknown as import('../types').FullWidthFocusPosition,
            );
        else if (value.kind === 'header') {
            record(value, ['kind', 'colId']);
            focus = Object.freeze({ kind: 'header', colId: id(value.colId) });
        } else if (value.kind === 'cell') {
            record(value, ['kind', 'colId', 'row']);
            const row = record(value.row, ['kind', 'key', 'rowId', 'sourceIndex', 'dataEpoch']);
            const colId = id(value.colId);
            if (row.kind === 'node') {
                record(row, ['kind', 'key']);
                focus = Object.freeze({
                    kind: 'cell',
                    colId,
                    row: Object.freeze({ kind: 'node', key: snapshotHierarchyNodeKey(row.key) }),
                });
            } else if (row.kind === 'source') {
                record(row, ['kind', 'sourceIndex', 'dataEpoch']);
                if (!Number.isSafeInteger(row.sourceIndex) || (row.sourceIndex as number) < 0)
                    throw new Error('Invalid suspended source index');
                focus = Object.freeze({
                    kind: 'cell',
                    colId,
                    row: Object.freeze({
                        kind: 'source',
                        sourceIndex: row.sourceIndex as number,
                        dataEpoch: id(row.dataEpoch),
                    }),
                });
            } else {
                record(row, ['rowId']);
                focus = Object.freeze({
                    kind: 'cell',
                    colId,
                    row: Object.freeze({ rowId: id(row.rowId) }),
                });
            }
        } else throw new Error('Invalid suspended source focus');
    }
    return Object.freeze({
        columns: Object.freeze({
            version: 1,
            columns: Object.freeze(layouts),
        }) as Readonly<ColumnState>,
        selection: structuredClone(source.selection) as SelectionState,
        sort: Object.freeze(sort),
        focus,
    });
}

export function assertPivotLayoutNamespace(
    columns: Readonly<ColumnState>,
    state: Extract<Readonly<PivotState>, { enabled: true }>,
): void {
    for (const item of columns.columns) {
        let value: unknown;
        try {
            value = JSON.parse(item.colId);
        } catch {
            throw new Error('Result column must use its semantic namespace');
        }
        if (!Array.isArray(value) || value[1] !== state.schema.schemaKey)
            throw new Error('Foreign pivot column schema');
        if (value[0] === 'pivotGroup' && value.length === 2 && state.rowGroupColumns.length)
            continue;
        if (
            value[0] !== 'pivotColumn' ||
            value.length !== 5 ||
            !Array.isArray(value[2]) ||
            !state.measures.some((measure) => measure.measureId === value[3]) ||
            (value[4] !== 'none' && value[4] !== 'rowTotal')
        )
            throw new Error('Invalid result measure column identity');
        if (
            (value[4] === 'rowTotal' && (!state.rowTotals || value[2].length)) ||
            (value[4] === 'none' && value[2].length !== state.pivotColumns.length)
        )
            throw new Error('Invalid result column path');
        value[2].forEach((segment: unknown) => decodeHierarchyKey(id(segment)));
        if (JSON.stringify(value) !== item.colId)
            throw new Error('Result column identity must be canonical');
    }
}

function record(value: unknown, keys: readonly string[]): Readonly<Record<string, unknown>> {
    if (
        !value ||
        typeof value !== 'object' ||
        Array.isArray(value) ||
        Object.keys(value).some((key) => !keys.includes(key))
    )
        throw new TypeError('Unknown pivot state property or invalid record');
    return value as Readonly<Record<string, unknown>>;
}
function id(value: unknown): string {
    if (typeof value !== 'string' || !value.trim())
        throw new TypeError('Pivot state schema/ID must be nonblank');
    return value;
}
function stringIds(value: unknown, nonempty: boolean): readonly string[] {
    if (!Array.isArray(value) || (nonempty && !value.length))
        throw new TypeError('Invalid pivot state path/columns');
    const ids = value.map(id);
    if (new Set(ids).size !== ids.length) throw new TypeError('Duplicate pivot state columns/path');
    return Object.freeze(ids);
}
