import type {
    BooleanColumnFilterModel,
    ColumnFilterModel,
    ComparableFilterOperator,
    DateColumnFilterModel,
    FilterModel,
    LegacyGridState as GridState,
    LegacyGridStatePatch as GridStatePatch,
    GridStatePatch as GridStateInput,
    ColumnState,
    SelectionState,
    HierarchyState,
    NumberColumnFilterModel,
    PaginationState,
    SimpleColumnFilterModel,
    SortModel,
    TextColumnFilterModel,
    TextFilterOperator,
} from '../types';
import { DEFAULT_PAGE_SIZE } from '../data/client/ClientSidePagination.ts';
import { assertSelectionStateVersion } from '../model/SelectionModel.ts';
import {
    PHASE8_STATE_KEYS,
    assertInstalledPhase8State,
    assertSerializableState,
    normalizeResultSelectionState,
} from './GridStateV5.ts';
import type { DetailState } from '../types';
import type {
    PivotState,
    PivotDormantColumnState,
    SuspendedGridViewState,
    PivotResultFocusPosition,
    SelectionStateV3,
} from '../types';
import {
    normalizePivotState,
    normalizePivotDormantColumns,
    normalizeSuspendedPivotSource,
    normalizePivotFocus,
} from './GridPivotState.ts';
import type { FullWidthFocusPosition, RegionFocusPosition } from '../types/layout';
import { normalizeFullWidthFocus, normalizeRegionFocus } from '../model/FocusModel.ts';
import { normalizeDetailState } from './GridDetailController.ts';
import { normalizePinnedTotals } from '../data/hierarchy/PinnedTotalsProjection.ts';
import {
    normalizeDateFilterOperand,
    normalizeDateTimeFilterOperand,
} from '../model/BuiltInValueSemantics.ts';

const PATCH_KEYS = new Set(['version', 'sort', 'filters', 'quickFilter', 'pagination']);
const SORT_KEYS = new Set(['colId', 'direction']);
const PAGINATION_KEYS = new Set(['enabled', 'page', 'pageSize']);
const TEXT_FILTER_KEYS = new Set(['type', 'operator', 'value']);
const RANGE_FILTER_KEYS = new Set(['type', 'operator', 'value', 'valueTo']);
const BOOLEAN_FILTER_KEYS = new Set(['type', 'operator', 'value']);
const COMPOUND_FILTER_KEYS = new Set(['type', 'operator', 'conditions']);

/** Split public input before preparation; ColumnModel is the sole column-state owner. */
export function splitGridStateInput(
    input: Readonly<GridStateInput>,
    details?: Readonly<DetailState>,
    fullWidthFocus = false,
    detailRestore = false,
    pinnedTotalsRestore = false,
    regionFocus = false,
    pivotRestore = false,
): {
    readonly processing: Readonly<GridStatePatch>;
    readonly columns?: Readonly<ColumnState>;
    readonly selection?: Readonly<SelectionState | SelectionStateV3>;
    readonly hierarchy?: Readonly<HierarchyState>;
    readonly focus?: Readonly<
        FullWidthFocusPosition | RegionFocusPosition | PivotResultFocusPosition
    > | null;
    readonly pivot?: Readonly<PivotState>;
    readonly dormantColumns?: readonly Readonly<PivotDormantColumnState>[];
    readonly suspended?: Readonly<SuspendedGridViewState> | null;
    readonly details?: Readonly<DetailState>;
    readonly pinnedTotals?: false | Readonly<import('../types/layout').PinnedTotalsOptions>;
} {
    assertRecord(input, 'Grid state patch');
    assertSerializableState(input);
    const allowed =
        input.version === 5
            ? new Set([...PATCH_KEYS, 'columns', 'selection', 'hierarchy', ...PHASE8_STATE_KEYS])
            : input.version === 4
              ? new Set([...PATCH_KEYS, 'columns', 'selection', 'hierarchy'])
              : input.version === 3
                ? new Set([...PATCH_KEYS, 'columns', 'selection'])
                : input.version === 2
                  ? new Set([...PATCH_KEYS, 'columns'])
                  : PATCH_KEYS;
    assertKnownKeys(input, allowed, 'Grid state patch');
    if (
        input.version !== 1 &&
        input.version !== 2 &&
        input.version !== 3 &&
        input.version !== 4 &&
        input.version !== 5
    )
        throw new Error('Grid state version must be 1, 2, 3, 4 or 5');
    if (input.version === 5) {
        assertInstalledPhase8State(
            input,
            details,
            fullWidthFocus,
            detailRestore,
            pinnedTotalsRestore,
            regionFocus,
            pivotRestore,
        );
        if (input.selection?.version === 3) {
            normalizeResultSelectionState(input.selection, pivotRestore);
            if (!pivotRestore)
                throw new Error(
                    'Selection v3 activation requires the WP7 pivot interaction runtime',
                );
        }
        const legacy = Object.fromEntries(
            Object.entries(input).filter(
                ([key]) =>
                    !(PHASE8_STATE_KEYS as readonly string[]).includes(key) &&
                    !(pivotRestore && input.selection?.version === 3 && key === 'selection'),
            ),
        );
        const result = splitGridStateInput({ ...legacy, version: 4 } as Extract<
            GridStateInput,
            { version: 4 }
        >);
        return {
            ...result,
            ...(pivotRestore
                ? {
                      ...(input.pivot === undefined
                          ? {}
                          : { pivot: normalizePivotState(input.pivot) }),
                      ...(input.suspended === undefined
                          ? {}
                          : { suspended: normalizeSuspendedPivotSource(input.suspended) }),
                      ...(input.dormantColumns === undefined
                          ? {}
                          : { dormantColumns: normalizePivotDormantColumns(input.dormantColumns) }),
                      ...(input.selection?.version === 3
                          ? { selection: normalizeResultSelectionState(input.selection, true) }
                          : {}),
                  }
                : {}),
            ...(pinnedTotalsRestore && Object.prototype.hasOwnProperty.call(input, 'pinnedTotals')
                ? { pinnedTotals: normalizePinnedTotals(input.pinnedTotals) }
                : {}),
            ...((fullWidthFocus || regionFocus) &&
            Object.prototype.hasOwnProperty.call(input, 'focus')
                ? {
                      focus:
                          input.focus?.kind === 'pivotResult' && pivotRestore
                              ? normalizePivotFocus(input.focus)
                              : input.focus === null
                                ? null
                                : input.focus?.kind === 'region'
                                  ? normalizeRegionFocus(input.focus)
                                  : normalizeFullWidthFocus(input.focus as FullWidthFocusPosition),
                  }
                : undefined),
            ...(detailRestore && Object.prototype.hasOwnProperty.call(input, 'details')
                ? {
                      details: normalizeDetailState(input.details!),
                  }
                : undefined),
        };
    }
    if (input.version === 1) return { processing: input };
    if (Object.prototype.hasOwnProperty.call(input, 'columns') && input.columns === undefined) {
        throw new Error('Supplied grid column state must be complete');
    }
    if (input.version === 2) {
        const { columns, ...processing } = input;
        return { processing: { ...processing, version: 1 }, columns };
    }
    const { columns, selection, ...rest } = input;
    if (Object.prototype.hasOwnProperty.call(input, 'selection') && selection === undefined)
        throw new Error('Supplied grid selection must be complete');
    if (selection !== undefined) assertSelectionStateVersion(selection, input.version === 3);
    if (input.version === 3) {
        if (selection !== undefined) assertSelectionStateVersion(selection, true);
        return { processing: { ...rest, version: 1 }, columns, selection };
    }
    const { hierarchy, ...processing } = rest as Omit<
        Extract<GridStateInput, { version: 4 }>,
        'columns' | 'selection'
    >;
    if (Object.prototype.hasOwnProperty.call(input, 'hierarchy') && hierarchy === undefined)
        throw new Error('Supplied grid hierarchy must be complete');
    return { processing: { ...processing, version: 1 }, columns, selection, hierarchy };
}

/** Intermediate checkpoint: client/server hierarchy is activated by WP6/WP8 only. */
export function assertFlatHierarchyState(state: Readonly<HierarchyState> | undefined): void {
    if (state === undefined) return;
    assertRecord(state, 'Grid hierarchy state');
    if (state.mode !== 'flat')
        throw new Error('Hierarchy runtime is not available before its integration checkpoint');
    assertKnownKeys(state, new Set(['mode']), 'Flat grid hierarchy state');
}

const TEXT_FILTER_OPERATORS = new Set<TextFilterOperator>([
    'contains',
    'notContains',
    'equals',
    'notEqual',
    'startsWith',
    'endsWith',
    'blank',
    'notBlank',
]);

const COMPARABLE_FILTER_OPERATORS = new Set<ComparableFilterOperator>([
    'equals',
    'notEqual',
    'lessThan',
    'lessThanOrEqual',
    'greaterThan',
    'greaterThanOrEqual',
    'inRange',
    'blank',
    'notBlank',
]);

export interface GridStateChange {
    readonly previousState: Readonly<GridState>;
    readonly state: Readonly<GridState>;
    readonly sortChanged: boolean;
    readonly filterChanged: boolean;
    readonly paginationChanged: boolean;
}

export class GridStateModel {
    private state: Readonly<GridState>;
    private readonly hasColumn: (colId: string) => boolean;
    private readonly validateState: (state: Readonly<GridState>) => void;

    constructor(
        initialState: Readonly<GridStatePatch> | undefined,
        hasColumn: (colId: string) => boolean,
        validateState: (state: Readonly<GridState>) => void = () => undefined,
    ) {
        this.hasColumn = hasColumn;
        this.validateState = validateState;
        const defaultState = createState(
            {
                version: 1,
                sort: [],
                filters: {},
                quickFilter: '',
                pagination: { enabled: false, page: 0, pageSize: DEFAULT_PAGE_SIZE },
            },
            hasColumn,
        );
        const state = initialState
            ? createState({ ...defaultState, ...initialState }, hasColumn)
            : defaultState;
        this.validateState(state);
        this.state = state;
    }

    getSnapshot(): Readonly<GridState> {
        return cloneState(this.state);
    }

    getCommittedState(): Readonly<GridState> {
        return this.state;
    }

    preparePatch(
        patch: Readonly<GridStatePatch>,
        hasSortColumn = this.hasColumn,
    ): GridStateChange | null {
        assertRecord(patch, 'Grid state patch');
        assertKnownKeys(patch, PATCH_KEYS, 'Grid state patch');
        if (patch.version !== 1) throw new Error('Grid state version must be 1');

        const previousState = this.state;
        const nextState = createState(
            { ...previousState, ...patch },
            this.hasColumn,
            hasSortColumn,
        );
        this.validateState(nextState);
        if (statesEqual(previousState, nextState)) return null;

        const sortChanged = !statesEqual(previousState.sort, nextState.sort);
        const filterChanged =
            !statesEqual(previousState.filters, nextState.filters) ||
            previousState.quickFilter !== nextState.quickFilter;
        const paginationChanged = !statesEqual(previousState.pagination, nextState.pagination);

        return Object.freeze({
            previousState: cloneState(previousState),
            state: cloneState(nextState),
            sortChanged,
            filterChanged,
            paginationChanged,
        });
    }

    assertCanCommit(change: Readonly<GridStateChange>): void {
        if (!statesEqual(this.state, change.previousState)) {
            throw new Error('Prepared grid state change is stale');
        }
    }

    commitPrepared(change: GridStateChange): void {
        this.assertCanCommit(change);
        this.state = change.state;
    }

    applyPatch(patch: Readonly<GridStatePatch>): GridStateChange | null {
        const change = this.preparePatch(patch);
        if (change) this.commitPrepared(change);
        return change;
    }
}

function statesEqual(left: unknown, right: unknown): boolean {
    return JSON.stringify(left) === JSON.stringify(right);
}

function createState(
    value: Readonly<GridStatePatch>,
    hasColumn: (colId: string) => boolean,
    hasSortColumn = hasColumn,
): Readonly<GridState> {
    assertRecord(value, 'Grid state');
    assertKnownKeys(value, PATCH_KEYS, 'Grid state');
    if (value.version !== 1) throw new Error('Grid state version must be 1');
    if (value.sort === undefined) throw new Error('Grid state sort is required');
    if (value.filters === undefined) throw new Error('Grid state filters are required');
    if (value.quickFilter === undefined) throw new Error('Grid state quickFilter is required');
    if (value.pagination === undefined) throw new Error('Grid state pagination is required');
    if (typeof value.quickFilter !== 'string') {
        throw new Error('Grid state quickFilter must be a string');
    }

    return Object.freeze({
        version: 1,
        sort: cloneSortModel(value.sort, hasSortColumn),
        filters: snapshotFilterModel(value.filters, hasColumn),
        quickFilter: normalizeQuickFilter(value.quickFilter),
        pagination: clonePaginationState(value.pagination),
    });
}

function cloneState(state: Readonly<GridState>): Readonly<GridState> {
    return Object.freeze({
        version: 1,
        sort: Object.freeze(state.sort.map((item) => Object.freeze({ ...item }))),
        filters: snapshotFilterModel(state.filters, () => true),
        quickFilter: state.quickFilter,
        pagination: Object.freeze({ ...state.pagination }),
    });
}

function cloneSortModel(sort: SortModel, hasColumn: (colId: string) => boolean): SortModel {
    if (!Array.isArray(sort)) throw new Error('Grid state sort must be an array');
    const seen = new Set<string>();
    return Object.freeze(
        sort.map((item, index) => {
            assertRecord(item, `Sort item ${index}`);
            assertKnownKeys(item, SORT_KEYS, `Sort item ${index}`);
            if (typeof item.colId !== 'string' || item.colId.trim().length === 0) {
                throw new Error(`Sort item ${index} colId must be a non-empty string`);
            }
            if (!hasColumn(item.colId)) throw new Error(`Unknown sort column "${item.colId}"`);
            if (seen.has(item.colId)) throw new Error(`Duplicate sort column "${item.colId}"`);
            if (item.direction !== 'asc' && item.direction !== 'desc') {
                throw new Error(`Sort item ${index} direction must be "asc" or "desc"`);
            }
            seen.add(item.colId);
            return Object.freeze({ colId: item.colId, direction: item.direction });
        }),
    );
}

export function snapshotFilterModel(
    filters: FilterModel,
    hasColumn: (colId: string) => boolean,
): FilterModel {
    assertRecord(filters, 'Grid state filters');
    const entries = Object.entries(filters)
        .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
        .map(([colId, model]) => {
            if (colId.trim().length === 0) throw new Error('Filter colId must be non-empty');
            if (!hasColumn(colId)) throw new Error(`Unknown filter column "${colId}"`);
            return [colId, cloneColumnFilterModel(model, colId)] as const;
        });
    return Object.freeze(Object.fromEntries(entries));
}

function cloneColumnFilterModel(
    model: Readonly<ColumnFilterModel>,
    colId: string,
): Readonly<ColumnFilterModel> {
    assertRecord(model, `Filter "${colId}"`);
    switch (model.type) {
        case 'text':
            return cloneTextFilter(model, colId);
        case 'number':
            return cloneNumberFilter(model, colId);
        case 'date':
        case 'dateTime':
            return cloneDateFilter(model, colId);
        case 'boolean':
            return cloneBooleanFilter(model, colId);
        case 'compound': {
            assertKnownKeys(model, COMPOUND_FILTER_KEYS, `Filter "${colId}"`);
            if (model.operator !== 'and' && model.operator !== 'or') {
                throw new Error(`Filter "${colId}" compound operator must be "and" or "or"`);
            }
            if (!Array.isArray(model.conditions) || model.conditions.length < 2) {
                throw new Error(`Filter "${colId}" must contain at least two conditions`);
            }
            const conditions = model.conditions.map((condition) =>
                cloneSimpleFilter(condition, colId),
            );
            const conditionType = conditions[0].type;
            if (conditions.some((condition) => condition.type !== conditionType)) {
                throw new Error(`Filter "${colId}" compound conditions must have the same type`);
            }
            return Object.freeze({
                type: 'compound',
                operator: model.operator,
                conditions: Object.freeze(conditions),
            });
        }
        default:
            throw new Error(`Filter "${colId}" has an unsupported type`);
    }
}

function cloneSimpleFilter(
    model: Readonly<SimpleColumnFilterModel>,
    colId: string,
): Readonly<SimpleColumnFilterModel> {
    return cloneColumnFilterModel(model, colId) as Readonly<SimpleColumnFilterModel>;
}

function cloneTextFilter(
    model: Readonly<TextColumnFilterModel>,
    colId: string,
): Readonly<TextColumnFilterModel> {
    assertKnownKeys(model, TEXT_FILTER_KEYS, `Filter "${colId}"`);
    if (!TEXT_FILTER_OPERATORS.has(model.operator)) {
        throw new Error(`Filter "${colId}" has an unsupported text operator`);
    }
    assertFilterValue(model.operator, model.value, 'string', colId);
    return Object.freeze(
        model.value === undefined
            ? { type: model.type, operator: model.operator }
            : { type: model.type, operator: model.operator, value: model.value },
    );
}

function cloneNumberFilter(
    model: Readonly<NumberColumnFilterModel>,
    colId: string,
): Readonly<NumberColumnFilterModel> {
    assertKnownKeys(model, RANGE_FILTER_KEYS, `Filter "${colId}"`);
    assertComparableFilter(model.operator, model.value, model.valueTo, 'number', colId);
    return Object.freeze(createRangeFilter(model));
}

function cloneDateFilter(
    model: Readonly<DateColumnFilterModel>,
    colId: string,
): Readonly<DateColumnFilterModel> {
    assertKnownKeys(model, RANGE_FILTER_KEYS, `Filter "${colId}"`);
    assertComparableFilter(model.operator, model.value, model.valueTo, 'string', colId);
    assertNormalizedDateFilter(model, colId);
    return Object.freeze(createRangeFilter(model));
}

function assertNormalizedDateFilter(model: Readonly<DateColumnFilterModel>, colId: string): void {
    if (model.operator === 'blank' || model.operator === 'notBlank') return;
    const normalize =
        model.type === 'date' ? normalizeDateFilterOperand : normalizeDateTimeFilterOperand;
    const value = normalizeStateDateOperand(normalize, model.value, model.type, colId);
    if (model.operator !== 'inRange') return;
    const valueTo = normalizeStateDateOperand(normalize, model.valueTo, model.type, colId);
    if (value > valueTo) {
        throw new Error(`Filter "${colId}" lower bound must not exceed valueTo`);
    }
}

function normalizeStateDateOperand(
    normalize: (value: unknown) => number,
    value: unknown,
    type: DateColumnFilterModel['type'],
    colId: string,
): number {
    try {
        return normalize(value);
    } catch {
        throw new Error(`Filter "${colId}" requires a valid ${type} value`);
    }
}

function cloneBooleanFilter(
    model: Readonly<BooleanColumnFilterModel>,
    colId: string,
): Readonly<BooleanColumnFilterModel> {
    assertKnownKeys(model, BOOLEAN_FILTER_KEYS, `Filter "${colId}"`);
    if (!['equals', 'blank', 'notBlank'].includes(model.operator)) {
        throw new Error(`Filter "${colId}" has an unsupported boolean operator`);
    }
    assertFilterValue(model.operator, model.value, 'boolean', colId);
    return Object.freeze(
        model.value === undefined
            ? { type: model.type, operator: model.operator }
            : { type: model.type, operator: model.operator, value: model.value },
    );
}

function createRangeFilter<T extends NumberColumnFilterModel | DateColumnFilterModel>(
    model: Readonly<T>,
): T {
    const normalized = {
        type: model.type,
        operator: model.operator,
        ...(model.value === undefined ? {} : { value: model.value }),
        ...(model.valueTo === undefined ? {} : { valueTo: model.valueTo }),
    };
    return normalized as T;
}

function assertComparableFilter(
    operator: ComparableFilterOperator,
    value: unknown,
    valueTo: unknown,
    valueType: 'number' | 'string',
    colId: string,
): void {
    if (!COMPARABLE_FILTER_OPERATORS.has(operator)) {
        throw new Error(`Filter "${colId}" has an unsupported comparable operator`);
    }
    assertFilterValue(operator, value, valueType, colId);
    if (operator === 'inRange') {
        if (typeof valueTo !== valueType) {
            throw new Error(`Filter "${colId}" inRange requires valueTo`);
        }
        if (valueType === 'number' && !Number.isFinite(valueTo)) {
            throw new Error(`Filter "${colId}" inRange requires a finite number valueTo`);
        }
        if (
            valueType === 'number' &&
            typeof value === 'number' &&
            typeof valueTo === 'number' &&
            value > valueTo
        ) {
            throw new Error(`Filter "${colId}" lower bound must not exceed valueTo`);
        }
    } else if (valueTo !== undefined) {
        throw new Error(`Filter "${colId}" valueTo is only valid for inRange`);
    }
}

function normalizeQuickFilter(value: string): string {
    return value.trim().replace(/\s+/g, ' ');
}

function assertFilterValue(
    operator: string,
    value: unknown,
    valueType: 'boolean' | 'number' | 'string',
    colId: string,
): void {
    const isBlankOperator = operator === 'blank' || operator === 'notBlank';
    if (isBlankOperator && value !== undefined) {
        throw new Error(`Filter "${colId}" ${operator} cannot contain a value`);
    }
    if (!isBlankOperator && typeof value !== valueType) {
        throw new Error(`Filter "${colId}" ${operator} requires a ${valueType} value`);
    }
    if (valueType === 'number' && typeof value === 'number' && !Number.isFinite(value)) {
        throw new Error(`Filter "${colId}" ${operator} requires a finite number value`);
    }
}

function clonePaginationState(pagination: Readonly<PaginationState>): Readonly<PaginationState> {
    assertRecord(pagination, 'Grid state pagination');
    assertKnownKeys(pagination, PAGINATION_KEYS, 'Grid state pagination');
    if (typeof pagination.enabled !== 'boolean') {
        throw new Error('Grid state pagination enabled must be a boolean');
    }
    if (!Number.isSafeInteger(pagination.page) || pagination.page < 0) {
        throw new Error('Grid state pagination page must be a non-negative safe integer');
    }
    if (!Number.isSafeInteger(pagination.pageSize) || pagination.pageSize <= 0) {
        throw new Error('Grid state pagination pageSize must be a positive safe integer');
    }
    return Object.freeze({ ...pagination });
}

function assertRecord(value: unknown, name: string): asserts value is Record<string, unknown> {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        throw new Error(`${name} must be an object`);
    }
}

function assertKnownKeys(
    value: Record<string, unknown>,
    knownKeys: ReadonlySet<string>,
    name: string,
): void {
    const unknownKey = Object.keys(value).find((key) => !knownKeys.has(key));
    if (unknownKey) throw new Error(`${name} contains unknown property "${unknownKey}"`);
}
