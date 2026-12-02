import type { GridValueLabels } from '../../locale/valueLabels.ts';
import { ColumnModel } from '../../model/ColumnModel.ts';
import type { NormalizedRowIdentity } from '../../model/RowIdentityModel';
import type {
    AggregateDefinition,
    AggregateAccumulator,
    AggregateFormatterParams,
    HierarchyOptions,
    HierarchyState,
    RowGroupingOptions,
    TreeDataOptions,
    ValueAggregation,
    AutoGroupColumnOptions,
    HierarchyBranchKey,
    ExpansionOverride,
} from './HierarchyTypes';
import { validateHierarchyNodeKey } from './HierarchyKey.ts';
import { isBuiltInAggregate } from './AggregateBuiltIns.ts';

export interface HierarchyStateEnvironment<T extends object> {
    readonly columns: ColumnModel<T>;
    readonly rowMode: 'client' | 'direct' | 'infinite' | 'serverSide' | 'viewport';
    readonly identity: Readonly<NormalizedRowIdentity<T>> | null;
    readonly runtime?: Readonly<NormalizedHierarchyOptions<T>>;
    readonly getBranchStatus?: (
        key: Readonly<HierarchyBranchKey>,
    ) => 'present' | 'absent' | 'unknown';
}

export function normalizeHierarchyState<T extends object>(
    input: unknown,
    environment: HierarchyStateEnvironment<T>,
): Readonly<HierarchyState> {
    assertRecord(input, 'Hierarchy state');
    if (input.mode === 'flat') {
        assertFields(input, ['mode'], 'Flat hierarchy state');
        return FLAT_HIERARCHY_STATE;
    }
    if (input.mode !== 'group' && input.mode !== 'tree')
        throw new TypeError('Invalid hierarchy state mode');
    const fields = [
        'mode',
        'columns',
        'valueColumns',
        'aggregationScope',
        'groupTotals',
        'grandTotal',
        'expansion',
    ];
    assertFields(input, fields, 'Hierarchy state');
    if (
        fields.some(
            (field) =>
                !Object.prototype.hasOwnProperty.call(input, field) || input[field] === undefined,
        )
    )
        throw new TypeError('Serialized hierarchy state must be complete');
    const expansion = input.expansion;
    assertRecord(expansion, 'Hierarchy expansion');
    assertFields(expansion, ['defaultExpandedDepth', 'overrides'], 'Hierarchy expansion');
    if (expansion.defaultExpandedDepth === undefined || !Array.isArray(expansion.overrides))
        throw new TypeError('Hierarchy expansion must contain a depth and overrides array');
    const runtime = environment.runtime;
    const common = {
        valueColumns: input.valueColumns,
        aggregationScope: input.aggregationScope,
        groupTotals: input.groupTotals,
        grandTotal: input.grandTotal,
        defaultExpandedDepth: expansion.defaultExpandedDepth,
        aggregateFunctions:
            runtime && runtime.mode !== 'flat' ? runtime.aggregateFunctions : undefined,
    } as Pick<
        HierarchyOptions<T>,
        | 'valueColumns'
        | 'aggregationScope'
        | 'groupTotals'
        | 'grandTotal'
        | 'defaultExpandedDepth'
        | 'aggregateFunctions'
    >;
    let options: HierarchyOptions<T>;
    if (input.mode === 'tree') {
        if (!runtime || runtime.mode !== 'tree')
            throw new Error('Tree hierarchy restore requires its installed runtime adapter');
        if (!Array.isArray(input.columns) || input.columns.length !== 0)
            throw new TypeError('Tree hierarchy state cannot carry grouping columns');
        options = { ...common, treeData: runtime.treeData };
    } else {
        options = {
            ...common,
            rowGrouping: {
                columns: input.columns as readonly string[],
                ...(runtime?.mode === 'group' && runtime.rowGrouping.keyGetter
                    ? { keyGetter: runtime.rowGrouping.keyGetter }
                    : {}),
            },
        };
    }
    const normalized = normalizeHierarchyOptions(
        options,
        environment.columns,
        environment.rowMode,
        environment.identity,
    );
    if (normalized.mode === 'flat') throw new Error('Expected active hierarchy state');
    const overrides: Readonly<ExpansionOverride>[] = [];
    const seen = new Set<string>();
    for (const entry of expansion.overrides as unknown[]) {
        assertRecord(entry, 'Hierarchy expansion override');
        assertFields(entry, ['key', 'expanded'], 'Hierarchy expansion override');
        if (typeof entry.expanded !== 'boolean')
            throw new TypeError('Hierarchy expansion override must be boolean');
        const key = validateHierarchyNodeKey(entry.key, {
            mode: normalized.mode,
            columns: normalized.state.columns,
        });
        if (key.kind !== 'branch') throw new TypeError('Hierarchy expansion requires a branch key');
        const branch = key as HierarchyBranchKey;
        const encoded = JSON.stringify(branch);
        if (seen.has(encoded)) throw new TypeError('Duplicate hierarchy expansion override');
        seen.add(encoded);
        const status = environment.getBranchStatus?.(branch) ?? 'unknown';
        if (environment.rowMode === 'client' && status === 'unknown')
            throw new Error(
                'Client hierarchy restore requires complete structural membership validation',
            );
        if (status !== 'present' && status !== 'absent' && status !== 'unknown')
            throw new TypeError('Invalid hierarchy structural membership result');
        if (status !== 'absent')
            overrides.push(Object.freeze({ key: branch, expanded: entry.expanded }));
    }
    return Object.freeze({
        ...normalized.state,
        expansion: Object.freeze({
            defaultExpandedDepth: normalized.state.expansion.defaultExpandedDepth,
            overrides: Object.freeze(overrides),
        }),
    });
}

export const AUTO_GROUP_COLUMN_ID = '__next_grid_group__';
export const FLAT_HIERARCHY_STATE = Object.freeze({ mode: 'flat' } as const);
const OPTION_FIELDS = [
    'rowGrouping',
    'treeData',
    'valueColumns',
    'aggregateFunctions',
    'aggregationScope',
    'groupTotals',
    'grandTotal',
    'defaultExpandedDepth',
    'aggregateFormatter',
];

export interface NormalizedAutoGroupColumn {
    readonly colId: string;
    readonly name: string;
    readonly width: number;
    readonly minWidth: number;
    readonly maxWidth?: number;
    readonly flex: number | null;
    readonly pinned: 'start' | 'end' | null;
    readonly isMovable: boolean;
    readonly isResizable: boolean;
}

interface NormalizedActiveOptions {
    /** The grid's labels for total rows and the auto column, from its column model. */
    readonly labels: Readonly<GridValueLabels>;
    readonly state: Readonly<Exclude<HierarchyState, { mode: 'flat' }>>;
    readonly autoColumn: Readonly<NormalizedAutoGroupColumn>;
    readonly aggregateFunctions: Readonly<Record<string, Readonly<AggregateDefinition>>>;
    readonly aggregateFormatter?: (params: Readonly<AggregateFormatterParams>) => string;
}

export type NormalizedHierarchyOptions<T extends object> =
    | typeof FLAT_HIERARCHY_STATE
    | (NormalizedActiveOptions & {
          readonly mode: 'group';
          readonly rowGrouping: Readonly<RowGroupingOptions<T>>;
      })
    | (NormalizedActiveOptions & {
          readonly mode: 'tree';
          readonly treeData: Readonly<TreeDataOptions<T>>;
      });

export interface HierarchyRuntimeAdapters<T extends object> {
    readonly group?: Readonly<Extract<NormalizedHierarchyOptions<T>, { mode: 'group' }>>;
    readonly tree?: Readonly<Extract<NormalizedHierarchyOptions<T>, { mode: 'tree' }>>;
}

/** Resolve serialized configuration without inventing a missing tree adapter. */
export function prepareHierarchyRestore<T extends object>(
    input: Readonly<HierarchyState>,
    environment: Readonly<HierarchyStateEnvironment<T>>,
    adapters: Readonly<HierarchyRuntimeAdapters<T>> | undefined,
): Readonly<{
    state: Readonly<Exclude<HierarchyState, { mode: 'flat' }>>;
    runtime: Readonly<Exclude<NormalizedHierarchyOptions<T>, { mode: 'flat' }>>;
}> {
    const current = environment.runtime;
    const installed = input?.mode === 'tree' ? adapters?.tree : adapters?.group;
    const registry =
        current && current.mode !== 'flat'
            ? current.aggregateFunctions
            : installed?.aggregateFunctions;
    const contextual = installed
        ? Object.freeze({
              ...installed,
              aggregateFunctions: registry ?? installed.aggregateFunctions,
          })
        : current;
    const state = normalizeHierarchyState(input, { ...environment, runtime: contextual });
    if (state.mode === 'flat') throw new Error('Expected active hierarchy restore');
    if (
        current &&
        current.mode === state.mode &&
        current.state.columns.length === state.columns.length &&
        current.state.columns.every((id, index) => id === state.columns[index])
    )
        return Object.freeze({ state, runtime: current });
    let base = installed;
    if (!base && state.mode === 'group') {
        const normalized = normalizeHierarchyOptions(
            { rowGrouping: { columns: state.columns }, aggregateFunctions: registry },
            environment.columns,
            environment.rowMode,
            environment.identity,
        );
        if (normalized.mode !== 'group') throw new Error('Expected grouping runtime');
        base = normalized;
    }
    if (!base) throw new Error('Tree hierarchy restore requires its installed runtime adapter');
    const configuration = Object.freeze({
        ...state,
        expansion: Object.freeze({
            defaultExpandedDepth: state.expansion.defaultExpandedDepth,
            overrides: Object.freeze([]),
        }),
    });
    const common = {
        ...base,
        state: configuration,
        aggregateFunctions: registry ?? base.aggregateFunctions,
        aggregateFormatter:
            current && current.mode !== 'flat'
                ? current.aggregateFormatter
                : base.aggregateFormatter,
    };
    const runtime =
        base.mode === 'group'
            ? Object.freeze({
                  ...common,
                  mode: 'group' as const,
                  rowGrouping: Object.freeze({ ...base.rowGrouping, columns: state.columns }),
              })
            : Object.freeze({ ...common, mode: 'tree' as const, treeData: base.treeData });
    return Object.freeze({ state, runtime });
}

/** Runtime equality excludes authored expansion, which has its own persistent owner. */
export function hierarchyRuntimesEqual<T extends object>(
    left: Readonly<NormalizedHierarchyOptions<T>>,
    right: Readonly<NormalizedHierarchyOptions<T>>,
): boolean {
    if (left.mode === 'flat' || right.mode === 'flat') return left.mode === right.mode;
    if (left.mode !== right.mode || left.aggregateFormatter !== right.aggregateFormatter)
        return false;
    if (Object.keys(left.autoColumn).length !== Object.keys(right.autoColumn).length) return false;
    for (const key of Object.keys(left.autoColumn) as (keyof NormalizedAutoGroupColumn)[])
        if (left.autoColumn[key] !== right.autoColumn[key]) return false;
    if (left.mode === 'group' && right.mode === 'group') {
        const a = left.rowGrouping;
        const b = right.rowGrouping;
        if (
            a.keyGetter !== b.keyGetter ||
            a.columns.length !== b.columns.length ||
            a.columns.some((id, index) => id !== b.columns[index])
        )
            return false;
    } else if (left.mode === 'tree' && right.mode === 'tree') {
        const a = left.treeData;
        const b = right.treeData;
        if (
            a.getDataPath !== b.getDataPath ||
            a.getChildren !== b.getChildren ||
            a.getTreeKey !== b.getTreeKey
        )
            return false;
    }
    const names = Object.keys(left.aggregateFunctions);
    if (names.length !== Object.keys(right.aggregateFunctions).length) return false;
    return names.every((name) => {
        const a = left.aggregateFunctions[name];
        const b = right.aggregateFunctions[name];
        if (!b || a.compute !== b.compute) return false;
        if (!a.accumulator || !b.accumulator) return a.accumulator === b.accumulator;
        return (
            a.accumulator.create === b.accumulator.create &&
            a.accumulator.add === b.accumulator.add &&
            a.accumulator.remove === b.accumulator.remove &&
            a.accumulator.finish === b.accumulator.finish
        );
    });
}

export function normalizeHierarchyOptions<T extends object>(
    input: Readonly<HierarchyOptions<T>> | false | undefined,
    columns: ColumnModel<T>,
    rowMode: 'client' | 'direct' | 'infinite' | 'serverSide' | 'viewport',
    identity: Readonly<NormalizedRowIdentity<T>> | null,
): Readonly<NormalizedHierarchyOptions<T>> {
    if (input === undefined || input === false) return FLAT_HIERARCHY_STATE;
    assertFields(input, OPTION_FIELDS, 'Hierarchy options');
    if (rowMode !== 'client' && rowMode !== 'serverSide')
        throw new Error(`Hierarchy is unsupported for row model "${rowMode}"`);
    const { rowGrouping, treeData, aggregateFormatter } = input;
    if ((rowGrouping === undefined) === (treeData === undefined))
        throw new TypeError(
            'Hierarchy grouping and tree adapters are mutually exclusive; supply exactly one',
        );
    if (
        columns.getColumnById(AUTO_GROUP_COLUMN_ID)?.kind !== 'hierarchy' &&
        columns.hasColumn(AUTO_GROUP_COLUMN_ID)
    )
        throw new Error(`Hierarchy generated column ID collision: "${AUTO_GROUP_COLUMN_ID}"`);
    const registry = snapshotAggregateRegistry(input.aggregateFunctions);
    const values = snapshotValueColumns(input.valueColumns, columns, registry);
    const scope = input.aggregationScope === undefined ? 'filtered' : input.aggregationScope;
    if (scope !== 'filtered' && scope !== 'all')
        throw new TypeError('Invalid hierarchy aggregationScope');
    const groupTotals = input.groupTotals === undefined ? false : input.groupTotals;
    const grandTotal = input.grandTotal === undefined ? false : input.grandTotal;
    if (typeof groupTotals !== 'boolean' || typeof grandTotal !== 'boolean')
        throw new TypeError('Hierarchy total options must be booleans');
    const depth = input.defaultExpandedDepth === undefined ? 0 : input.defaultExpandedDepth;
    if (depth !== 'all' && (typeof depth !== 'number' || !Number.isSafeInteger(depth) || depth < 0))
        throw new TypeError(
            'Hierarchy defaultExpandedDepth must be a nonnegative safe integer or all',
        );
    assertFunction(aggregateFormatter, 'Hierarchy aggregateFormatter', false);
    const stateBase = {
        valueColumns: values,
        aggregationScope: scope,
        groupTotals,
        grandTotal,
        expansion: Object.freeze({ defaultExpandedDepth: depth, overrides: Object.freeze([]) }),
    } as const;
    const callbacks = {
        aggregateFunctions: registry,
        ...(aggregateFormatter ? { aggregateFormatter } : {}),
    };
    if (rowGrouping !== undefined) {
        assertFields(rowGrouping, ['columns', 'keyGetter', 'autoColumn'], 'Hierarchy grouping');
        const ids = snapshotColumnIds(rowGrouping.columns, columns);
        if (!ids.length) throw new TypeError('Hierarchy grouping requires at least one column');
        assertFunction(rowGrouping.keyGetter, 'Hierarchy grouping keyGetter', false);
        const autoColumn = snapshotAutoColumn(rowGrouping.autoColumn, columns.valueLabels);
        return Object.freeze({
            mode: 'group',
            ...callbacks,
            labels: columns.valueLabels,
            autoColumn,
            rowGrouping: Object.freeze({
                columns: ids,
                ...(rowGrouping.keyGetter ? { keyGetter: rowGrouping.keyGetter } : {}),
            }),
            state: Object.freeze({ mode: 'group', columns: ids, ...stateBase }),
        });
    }
    assertFields(
        treeData,
        ['getDataPath', 'getChildren', 'getTreeKey', 'autoColumn'],
        'Tree hierarchy',
    );
    if (rowMode !== 'client')
        throw new TypeError('Tree hierarchy input requires owned client rows');
    const tree = treeData!;
    if ((tree.getDataPath === undefined) === (tree.getChildren === undefined))
        throw new TypeError('Tree hierarchy requires exactly one of getDataPath or getChildren');
    assertFunction(tree.getDataPath, 'Tree getDataPath', false);
    assertFunction(tree.getChildren, 'Tree getChildren', false);
    assertFunction(tree.getTreeKey, 'Tree getTreeKey', false);
    if (tree.getDataPath !== undefined && tree.getTreeKey !== undefined)
        throw new TypeError('Path tree hierarchy cannot also supply getTreeKey');
    if (
        tree.getChildren &&
        !tree.getTreeKey &&
        identity?.kind !== 'key' &&
        identity?.kind !== 'getter'
    )
        throw new TypeError('Nested tree hierarchy requires a stable sibling key provider');
    const normalizedTree: Readonly<TreeDataOptions<T>> = tree.getDataPath
        ? Object.freeze({ getDataPath: tree.getDataPath })
        : Object.freeze({
              getChildren: tree.getChildren!,
              ...(tree.getTreeKey ? { getTreeKey: tree.getTreeKey } : {}),
          });
    return Object.freeze({
        mode: 'tree',
        ...callbacks,
        labels: columns.valueLabels,
        autoColumn: snapshotAutoColumn(tree.autoColumn, columns.valueLabels),
        treeData: normalizedTree,
        state: Object.freeze({ mode: 'tree', columns: Object.freeze([]), ...stateBase }),
    });
}

function snapshotColumnIds<T extends object>(
    input: readonly string[],
    columns: ColumnModel<T>,
): readonly string[] {
    if (!Array.isArray(input)) throw new TypeError('Hierarchy columns must be an array');
    const seen = new Set<string>();
    return Object.freeze(
        Array.from(input, (id: unknown): string => {
            if (typeof id !== 'string' || !id.trim())
                throw new TypeError('Hierarchy column ID must be nonblank');
            const column = columns.getColumnById(id);
            if (!column || column.kind !== undefined)
                throw new Error(`Unknown or generated hierarchy column "${id}"`);
            if (seen.has(id)) throw new Error(`Duplicate hierarchy column "${id}"`);
            seen.add(id);
            return id;
        }),
    );
}

function snapshotValueColumns<T extends object>(
    input: readonly Readonly<ValueAggregation>[] | undefined,
    columns: ColumnModel<T>,
    registry: Readonly<Record<string, Readonly<AggregateDefinition>>>,
): readonly Readonly<ValueAggregation>[] {
    if (input === undefined) return Object.freeze([]);
    if (!Array.isArray(input)) throw new TypeError('Hierarchy valueColumns must be an array');
    const seen = new Set<string>();
    return Object.freeze(
        Array.from(input, (entry: Readonly<ValueAggregation>) => {
            assertFields(entry, ['colId', 'aggFunc'], 'Hierarchy value column');
            const [id] = snapshotColumnIds([entry.colId], columns);
            if (seen.has(id)) throw new Error(`Duplicate hierarchy value column "${id}"`);
            seen.add(id);
            const name = entry.aggFunc;
            if (
                typeof name !== 'string' ||
                (!isBuiltInAggregate(name) && !Object.prototype.hasOwnProperty.call(registry, name))
            )
                throw new Error(`Unknown hierarchy aggregate "${String(name)}" for column "${id}"`);
            return Object.freeze({ colId: id, aggFunc: name });
        }),
    );
}

export function snapshotAggregateRegistry(
    input: HierarchyOptions<object>['aggregateFunctions'],
): Readonly<Record<string, Readonly<AggregateDefinition>>> {
    if (input !== undefined) assertRecord(input, 'Hierarchy aggregate registry');
    const output = Object.create(null) as Record<string, Readonly<AggregateDefinition>>;
    for (const name of Reflect.ownKeys(input ?? {})) {
        if (typeof name !== 'string' || !name.trim() || isBuiltInAggregate(name))
            throw new TypeError('Hierarchy custom aggregate must have a nonblank non-builtin name');
        const entry = input![name];
        assertFields(entry, ['compute', 'accumulator'], `Hierarchy aggregate "${name}"`);
        const { compute, accumulator } = entry;
        assertFunction(compute, `Hierarchy aggregate "${name}" compute`, true);
        output[name] = Object.freeze({
            compute,
            ...(accumulator ? { accumulator: snapshotAccumulator(accumulator, name) } : {}),
        });
        if (accumulator !== undefined && !accumulator)
            throw new TypeError(`Hierarchy aggregate "${name}" accumulator must be a record`);
    }
    return Object.freeze(output);
}

function snapshotAccumulator(
    input: Readonly<AggregateAccumulator>,
    name: string,
): Readonly<AggregateAccumulator> {
    assertFields(
        input,
        ['create', 'add', 'remove', 'finish'],
        `Hierarchy aggregate "${name}" accumulator`,
    );
    const { create, add, remove, finish } = input;
    assertFunction(create, `Hierarchy aggregate "${name}" create`, true);
    assertFunction(add, `Hierarchy aggregate "${name}" add`, true);
    assertFunction(remove, `Hierarchy aggregate "${name}" remove`, false);
    assertFunction(finish, `Hierarchy aggregate "${name}" finish`, true);
    return Object.freeze({ create, add, finish, ...(remove ? { remove } : {}) });
}

function snapshotAutoColumn<T extends object>(
    input: AutoGroupColumnOptions<T> | undefined,
    labels: Readonly<GridValueLabels>,
): Readonly<NormalizedAutoGroupColumn> {
    if (input !== undefined)
        assertFields(
            input,
            ['name', 'width', 'minWidth', 'maxWidth', 'flex', 'pinned', 'isMovable', 'isResizable'],
            'Hierarchy auto column',
        );
    // Reuse the column engine's layout validation; this temporary model binds no rows.
    const model = new ColumnModel<T>([
        {
            ...input,
            colId: AUTO_GROUP_COLUMN_ID,
            valueGetter: (): undefined => undefined,
            name: input?.name ?? labels.groupColumn,
            width: input?.width ?? 220,
            minWidth: input?.minWidth ?? 40,
            isResizable: input?.isResizable ?? true,
        },
    ]);
    const column = model.getColumnById(AUTO_GROUP_COLUMN_ID)!;
    const result = Object.freeze({
        colId: AUTO_GROUP_COLUMN_ID,
        name: column.name,
        width: column.width,
        minWidth: column.minWidth,
        ...(column.maxWidth === undefined ? {} : { maxWidth: column.maxWidth }),
        flex: column.flex,
        pinned: column.pinned,
        isMovable: column.isMovable,
        isResizable: column.isResizable,
    });
    model.destroy();
    return result;
}

function assertFunction(value: unknown, label: string, required: boolean): void {
    if ((required || value !== undefined) && typeof value !== 'function')
        throw new TypeError(`${label} must be a function`);
}

function assertRecord(value: unknown, label: string): asserts value is Record<string, unknown> {
    if (typeof value !== 'object' || value === null || Array.isArray(value))
        throw new TypeError(`${label} must be a record`);
}

function assertFields(value: unknown, allowed: readonly string[], label: string): void {
    assertRecord(value, label);
    if (Reflect.ownKeys(value).some((key) => typeof key !== 'string' || !allowed.includes(key)))
        throw new TypeError(`${label} has an unknown field`);
}
