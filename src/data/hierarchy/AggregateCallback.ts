import type { AggregateAccumulatorState, AggregateValue } from './HierarchyTypes';

export function copyCallbackValue(value: unknown): unknown {
    if (typeof value === 'function' || typeof value === 'symbol')
        throw new Error('Custom aggregate input must be structured-cloneable');
    return value === null || typeof value !== 'object' ? value : structuredClone(value);
}
export function assertAggregateValue(value: unknown): AggregateValue {
    if (
        value === null ||
        typeof value === 'string' ||
        typeof value === 'boolean' ||
        (typeof value === 'number' && Number.isFinite(value))
    )
        return value;
    throw new Error('Aggregate result must be a scalar null/string/boolean/finite number');
}
export function snapshotAccumulator(value: AggregateAccumulatorState): AggregateAccumulatorState {
    if (
        !value ||
        typeof value !== 'object' ||
        Array.isArray(value) ||
        (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)
    )
        throw new Error('Aggregate accumulator requires a scalar record');
    const result: Record<string, AggregateValue> = Object.create(null) as Record<
        string,
        AggregateValue
    >;
    for (const key of Reflect.ownKeys(value)) {
        if (typeof key !== 'string') throw new Error('Aggregate accumulator keys must be strings');
        result[key] = assertAggregateValue(value[key]);
    }
    return Object.freeze(result);
}
