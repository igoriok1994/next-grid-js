import type { NormalizedColumn } from '../../model/ColumnModel';
import type {
    AggregateContext,
    AggregateDefinition,
    AggregateValue,
    PivotConfig,
    PivotMeasure,
    PivotResultRowKey,
} from '../../types';
import { createClientFilterMapping } from '../client/ClientSideFilter.ts';
import {
    assertAggregateValue,
    copyCallbackValue,
    snapshotAccumulator,
} from '../hierarchy/AggregateCallback.ts';
import {
    addBuiltInAggregateInPlace,
    createBuiltInAggregate,
    getBuiltInAggregateValue,
    isBuiltInAggregate,
    type BuiltInAggregateState,
    type MutableBuiltInAggregateState,
} from '../hierarchy/AggregateBuiltIns.ts';
import { snapshotAggregateRegistry } from '../hierarchy/HierarchyNormalization.ts';
import { requirePivotSourceColumn } from './PivotNormalization.ts';
import { comparePivotPaths, discoverPivotSchema, readPivotSegments } from './PivotSchema.ts';
import type {
    PivotWorkInput,
    PivotAggregateGroup,
    PreparedPivotAggregates,
    PreparedPivotSchema,
} from './PivotTypes';

type RowKind = PivotResultRowKey['totalKind'];
type Values = Readonly<Record<string, AggregateValue>>;
type Bucket = { state: MutableBuiltInAggregateState } | { values: unknown[] };

interface Group {
    readonly path: readonly string[];
    readonly children: Map<string, Group>;
    readonly buckets: Map<number, Bucket>;
    matchedDescendants: number;
}

interface MeasureInput {
    readonly measure: Readonly<PivotMeasure>;
    readonly initial?: Readonly<BuiltInAggregateState>;
    readonly custom?: Readonly<AggregateDefinition>;
}

interface AggregateScratch {
    readonly pathsByRow: readonly (readonly string[] | undefined)[];
    readonly matches: Uint32Array | null;
    readonly registry: Readonly<Record<string, Readonly<AggregateDefinition>>>;
}

export function preparePivotAggregates<T extends object>(
    input: Readonly<PivotWorkInput<T>>,
    config: Readonly<PivotConfig>,
    schema: Readonly<PreparedPivotSchema>,
): Readonly<PreparedPivotAggregates> {
    const registry = snapshotAggregateRegistry(input.aggregateFunctions);
    const matches = getPivotMatches(input);
    const discovery = discoverPivotSchema(input, config);
    if (
        discovery.schema.schemaKey !== schema.schemaKey ||
        discovery.schema.schemaRevision !== schema.schemaRevision
    )
        throw new Error('Pivot aggregate schema does not match source discovery');
    return foldPivotAggregates(input, config, schema, {
        matches,
        registry,
        pathsByRow: discovery.pathsByRow,
    }).aggregates;
}

export function getPivotMatches<T extends object>(
    input: Readonly<PivotWorkInput<T>>,
): Uint32Array | null {
    return createClientFilterMapping(
        input.rowModel,
        input.columnModel,
        input.valueService,
        input.processing.filters,
        input.processing.quickFilter,
        input.runCallback,
    );
}

export function foldPivotAggregates<T extends object>(
    input: Readonly<PivotWorkInput<T>>,
    config: Readonly<PivotConfig>,
    schema: Readonly<PreparedPivotSchema>,
    scratch: AggregateScratch,
): {
    readonly aggregates: Readonly<PreparedPivotAggregates>;
    readonly keyReads: number;
    readonly valueReads: number;
    readonly bucketContributions: number;
} {
    const groupColumns = config.rowGroupColumns.map((id) =>
        requirePivotSourceColumn(input.columnModel, id),
    );
    const measures: MeasureInput[] = config.measures.map((measure) => ({
        measure,
        ...(isBuiltInAggregate(measure.aggFunc)
            ? { initial: createBuiltInAggregate(measure.aggFunc) }
            : { custom: scratch.registry[measure.aggFunc] }),
    }));
    // Resolve each source measure column once even when multiple measures share it.
    const sourceColumns = new Map<
        string,
        { column: Readonly<NormalizedColumn<T>>; custom: boolean }
    >();
    for (const { measure, custom } of measures) {
        const existing = sourceColumns.get(measure.colId);
        if (existing) existing.custom ||= custom !== undefined;
        else
            sourceColumns.set(measure.colId, {
                column: requirePivotSourceColumn(input.columnModel, measure.colId),
                custom: custom !== undefined,
            });
    }
    const groups: Group[] = [];
    const root: Group = {
        path: Object.freeze([]),
        matchedDescendants: 0,
        buckets: new Map(),
        children: new Map(),
    };
    const groupByRow = new Array<readonly Group[] | undefined>(scratch.pathsByRow.length);
    const tupleOffsets = new Map(
        schema.pivotPaths.map((path, index) => [JSON.stringify(path), index * measures.length]),
    );
    const offsetsByPath = new Map<readonly string[], number>();
    const totalOffset = schema.pivotPaths.length * measures.length;
    let keyReads = 0;
    let valueReads = 0;
    let bucketContributions = 0;

    let matchIndex = 0;
    const isMatched = (sourceIndex: number): boolean => {
        if (!scratch.matches) return true;
        if (scratch.matches[matchIndex] !== sourceIndex) return false;
        matchIndex++;
        return true;
    };
    for (let sourceIndex = 0; sourceIndex < scratch.pathsByRow.length; sourceIndex++) {
        const matched = isMatched(sourceIndex);
        if (
            !scratch.pathsByRow[sourceIndex] ||
            (!matched && config.aggregationScope === 'filtered')
        )
            continue;
        const data = input.rowModel.getSourceRow(sourceIndex)!;
        const destinations: Group[] = [];
        let parent = root;
        keyReads += groupColumns.length;
        const segments = readPivotSegments(input, groupColumns, data, sourceIndex, 'rowGroup');
        for (const segment of segments) {
            let group = parent.children.get(segment);
            if (!group) {
                group = {
                    path: Object.freeze([...parent.path, segment]),
                    matchedDescendants: 0,
                    buckets: new Map(),
                    children: new Map(),
                };
                parent.children.set(segment, group);
                groups.push(group);
            }
            if (matched) group.matchedDescendants++;
            destinations.push(group);
            parent = group;
        }
        groupByRow[sourceIndex] = destinations;
    }

    const includeRoot = groupColumns.length === 0 || config.columnTotals;
    // Row-scoped scratch is reused: no Map, filter result or closure per source row.
    const sourceList = [...sourceColumns.values()];
    const sourceSlot = new Map<string, number>(
        [...sourceColumns.keys()].map((id, slot) => [id, slot]),
    );
    const measureSlots = measures.map(({ measure }) => sourceSlot.get(measure.colId)!);
    const rowValues = new Array<unknown>(sourceList.length);
    const destinations: Group[] = [];
    for (let sourceIndex = 0; sourceIndex < scratch.pathsByRow.length; sourceIndex++) {
        const path = scratch.pathsByRow[sourceIndex];
        const rowGroups = groupByRow[sourceIndex];
        if (!path || !rowGroups) continue;
        destinations.length = 0;
        for (const group of rowGroups) if (group.matchedDescendants > 0) destinations.push(group);
        if (includeRoot) destinations.push(root);
        if (!destinations.length) continue;

        let offset = offsetsByPath.get(path);
        if (offset === undefined) {
            offset = tupleOffsets.get(JSON.stringify(path))!;
            offsetsByPath.set(path, offset);
        }
        const data = input.rowModel.getSourceRow(sourceIndex)!;
        valueReads += sourceList.length;
        // One guarded frame per row covers every value getter and custom-value copy.
        input.runCallback(() => {
            for (let slot = 0; slot < sourceList.length; slot++) {
                const { column, custom } = sourceList[slot];
                const value = input.valueService.getValue(column, data, sourceIndex);
                rowValues[slot] = custom ? copyCallbackValue(value) : value;
            }
        });
        for (let target = 0; target < destinations.length; target++) {
            const destination = destinations[target];
            for (let index = 0; index < measures.length; index++) {
                const { initial } = measures[index];
                const value = rowValues[measureSlots[index]];
                add(destination, offset + index, initial, value);
                if (config.rowTotals) add(destination, totalOffset + index, initial, value);
            }
        }
    }

    function add(
        group: Group,
        columnIndex: number,
        initial: Readonly<BuiltInAggregateState> | undefined,
        value: unknown,
    ): void {
        bucketContributions++;
        let bucket = group.buckets.get(columnIndex);
        if (!bucket) {
            bucket = initial ? { state: { ...initial } } : { values: [] };
            group.buckets.set(columnIndex, bucket);
        }
        if ('values' in bucket) {
            bucket.values.push(value);
            return;
        }
        try {
            addBuiltInAggregateInPlace(bucket.state, value);
        } catch (cause) {
            const { measureId, colId, aggFunc } = measures[columnIndex % measures.length].measure;
            throw Object.assign(
                new Error(
                    `Pivot aggregate "${aggFunc}" for measure "${measureId}" (source column "${colId}", group ${JSON.stringify(group.path)}): ${String(cause)}`,
                ),
                { cause },
            );
        }
    }

    const visible = groups
        .filter((group) => group.matchedDescendants > 0)
        .sort((a, b) => comparePivotPaths(a.path, b.path));
    const records = new Map<string, Values>();
    const shape: Readonly<PivotAggregateGroup>[] = [];
    for (const group of visible) {
        const { path, matchedDescendants } = group;
        shape.push(Object.freeze({ path, matchedDescendants }));
        finish(group, 'none');
        if (config.groupTotals) finish(group, 'groupTotal');
    }
    if (includeRoot) finish(root, groupColumns.length ? 'grandTotal' : 'none');

    function finish(group: Group, totalKind: RowKind): void {
        const values = Object.create(null) as Record<string, AggregateValue>;
        schema.columns.forEach(({ colId, key }, index) => {
            const { measure, initial, custom } = measures[index % measures.length];
            const bucket = group.buckets.get(index);
            try {
                if (initial) {
                    values[colId] = getBuiltInAggregateValue(
                        bucket && 'state' in bucket ? bucket.state : initial,
                    );
                    return;
                }
                const context: Readonly<AggregateContext> = Object.freeze({
                    node: null,
                    colId: measure.colId,
                    scope: config.aggregationScope,
                    pivot: Object.freeze({
                        measureId: measure.measureId,
                        groupPath: group.path,
                        pivotPath: key.pivotPath,
                        resultRowKind: totalKind,
                        resultColumnKind: key.totalKind,
                    }),
                });
                values[colId] = computeCustom(
                    input,
                    custom!,
                    context,
                    bucket && 'values' in bucket ? bucket.values : [],
                );
            } catch (cause) {
                const message = cause instanceof Error ? cause.message : String(cause);
                throw Object.assign(
                    new Error(
                        `Pivot aggregate "${measure.aggFunc}" for measure "${measure.measureId}" (source column "${measure.colId}", group ${JSON.stringify(group.path)}, ${totalKind}/${key.totalKind}): ${message}`,
                    ),
                    { cause },
                );
            }
        });
        records.set(groupKey(group.path, totalKind), Object.freeze(values));
    }

    return {
        aggregates: makeAggregateView(shape, records),
        keyReads,
        valueReads,
        bucketContributions,
    };
}

function makeAggregateView(
    groups: Readonly<PivotAggregateGroup>[],
    records: ReadonlyMap<string, Values>,
): Readonly<PreparedPivotAggregates> {
    return Object.freeze({
        groups: Object.freeze(groups),
        getValues(path: readonly string[], kind: RowKind): Values {
            const values = records.get(groupKey(path, kind));
            if (!values) throw new Error('Unknown pivot aggregate group path or total kind');
            return values;
        },
    });
}

function groupKey(path: readonly string[], kind: RowKind): string {
    return JSON.stringify([path, kind]);
}

function computeCustom<T extends object>(
    input: Readonly<PivotWorkInput<T>>,
    definition: Readonly<AggregateDefinition>,
    context: Readonly<AggregateContext>,
    values: readonly unknown[],
): AggregateValue {
    const { accumulator } = definition;
    if (!accumulator) {
        const copied = input.runCallback(() => Object.freeze(values.map(copyCallbackValue)));
        return input.runCallback(() =>
            assertAggregateValue(definition.compute(Object.freeze({ ...context, values: copied }))),
        );
    }
    const seed = input.runCallback(() => accumulator.create(context));
    let state = input.runCallback(() => snapshotAccumulator(seed));
    for (const value of values) {
        const copy = input.runCallback(() => copyCallbackValue(value));
        const next = input.runCallback(() => accumulator.add(state, copy, context));
        state = input.runCallback(() => snapshotAccumulator(next));
    }
    return input.runCallback(() => assertAggregateValue(accumulator.finish(state, context)));
}
