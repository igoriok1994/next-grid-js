import type { AggregateValue } from './HierarchyTypes';

export type BuiltInAggregate = 'sum' | 'count' | 'min' | 'max' | 'avg';
export interface BuiltInAggregateState {
    readonly kind: BuiltInAggregate;
    readonly rows: number;
    readonly numericCount: number;
    readonly sum: number;
    readonly minimum: number | null;
    readonly maximum: number | null;
}

/** Private accumulator for single-owner scans; publish values through getBuiltInAggregateValue. */
export interface MutableBuiltInAggregateState {
    kind: BuiltInAggregate;
    rows: number;
    numericCount: number;
    sum: number;
    minimum: number | null;
    maximum: number | null;
}

export function isBuiltInAggregate(name: string): name is BuiltInAggregate {
    return name === 'sum' || name === 'count' || name === 'min' || name === 'max' || name === 'avg';
}

export function createBuiltInAggregate(kind: BuiltInAggregate): Readonly<BuiltInAggregateState> {
    if (!isBuiltInAggregate(kind)) throw new Error('Unknown built-in aggregate function');
    return Object.freeze({ kind, rows: 0, numericCount: 0, sum: 0, minimum: null, maximum: null });
}

export function addBuiltInAggregate(
    state: Readonly<BuiltInAggregateState>,
    value: unknown,
): Readonly<BuiltInAggregateState> {
    const rows = checkedCount(state.rows + 1);
    if (typeof value !== 'number' || !Number.isFinite(value))
        return Object.freeze({ ...state, rows });
    return Object.freeze({
        kind: state.kind,
        rows,
        numericCount: checkedCount(state.numericCount + 1),
        sum: needsSum(state.kind) ? checkedSum(state.sum + value) : 0,
        minimum: state.minimum === null ? value : Math.min(state.minimum, value),
        maximum: state.maximum === null ? value : Math.max(state.maximum, value),
    });
}

/** Same arithmetic and failures as addBuiltInAggregate, without a frozen copy per row. */
export function addBuiltInAggregateInPlace(
    state: MutableBuiltInAggregateState,
    value: unknown,
): void {
    const rows = checkedCount(state.rows + 1);
    if (typeof value !== 'number' || !Number.isFinite(value)) {
        state.rows = rows;
        return;
    }
    const numericCount = checkedCount(state.numericCount + 1);
    const sum = needsSum(state.kind) ? checkedSum(state.sum + value) : 0;
    state.rows = rows;
    state.numericCount = numericCount;
    state.sum = sum;
    state.minimum = state.minimum === null ? value : Math.min(state.minimum, value);
    state.maximum = state.maximum === null ? value : Math.max(state.maximum, value);
}

export function mergeBuiltInAggregates(
    left: Readonly<BuiltInAggregateState>,
    right: Readonly<BuiltInAggregateState>,
): Readonly<BuiltInAggregateState> {
    if (left.kind !== right.kind)
        throw new Error('Cannot merge different aggregate function kinds');
    return Object.freeze({
        kind: left.kind,
        rows: checkedCount(left.rows + right.rows),
        numericCount: checkedCount(left.numericCount + right.numericCount),
        sum: needsSum(left.kind) ? checkedSum(left.sum + right.sum) : 0,
        minimum:
            left.minimum === null
                ? right.minimum
                : right.minimum === null
                  ? left.minimum
                  : Math.min(left.minimum, right.minimum),
        maximum:
            left.maximum === null
                ? right.maximum
                : right.maximum === null
                  ? left.maximum
                  : Math.max(left.maximum, right.maximum),
    });
}

/** Non-invertible aggregates ask the owner to rescan only this affected group. */
export function subtractBuiltInAggregates(
    state: Readonly<BuiltInAggregateState>,
    part: Readonly<BuiltInAggregateState>,
): Readonly<BuiltInAggregateState> | null {
    if (state.kind !== part.kind)
        throw new Error('Cannot subtract different aggregate function kinds');
    if (state.kind === 'min' || state.kind === 'max') return null;
    const rows = checkedCount(state.rows - part.rows);
    const numericCount = checkedCount(state.numericCount - part.numericCount);
    if (numericCount > rows) throw new Error('Invalid aggregate subtraction membership');
    return Object.freeze({
        kind: state.kind,
        rows,
        numericCount,
        sum: numericCount && needsSum(state.kind) ? checkedSum(state.sum - part.sum) : 0,
        minimum: null,
        maximum: null,
    });
}

export function removeBuiltInAggregate(
    state: Readonly<BuiltInAggregateState>,
    value: unknown,
): Readonly<BuiltInAggregateState> | null {
    if (state.kind === 'min' || state.kind === 'max') return null;
    const rows = checkedCount(state.rows - 1);
    const numeric = typeof value === 'number' && Number.isFinite(value);
    const numericCount = checkedCount(state.numericCount - (numeric ? 1 : 0));
    if (numericCount > rows) throw new Error('Invalid aggregate removal membership');
    return Object.freeze({
        kind: state.kind,
        rows,
        numericCount,
        sum:
            !numericCount || !needsSum(state.kind)
                ? 0
                : checkedSum(state.sum - (numeric ? value : 0)),
        // Extrema are not used by these invertible functions.
        minimum: null,
        maximum: null,
    });
}

export function getBuiltInAggregateValue(state: Readonly<BuiltInAggregateState>): AggregateValue {
    switch (state.kind) {
        case 'count':
            return state.rows;
        case 'sum':
            return state.sum;
        case 'avg':
            return state.numericCount ? state.sum / state.numericCount : null;
        case 'min':
            return state.minimum;
        case 'max':
            return state.maximum;
    }
}

function needsSum(kind: BuiltInAggregate): boolean {
    return kind === 'sum' || kind === 'avg';
}
function checkedSum(value: number): number {
    if (!Number.isFinite(value)) throw new RangeError('Aggregate finite numeric sum overflow');
    return value;
}
function checkedCount(value: number): number {
    if (!Number.isSafeInteger(value) || value < 0)
        throw new RangeError('Aggregate row count overflow or invalid removal');
    return value;
}
