import type { NormalizedColumn } from '../../model/ColumnModel';
import type { AggregateDefinition, PivotConfig, PivotOptions } from '../../types';
import { isBuiltInAggregate } from '../hierarchy/AggregateBuiltIns.ts';
import { snapshotAggregateRegistry } from '../hierarchy/HierarchyNormalization.ts';
import { isGeneratedPivotColumnId } from './PivotKey.ts';
import type { PivotSourceColumns, PivotWorkInput } from './PivotTypes';

type PivotNormalizationInput<T extends object> = Pick<
    PivotWorkInput<T>,
    'rowMode' | 'treeData' | 'pivotColumnLimit' | 'options' | 'columnModel' | 'aggregateFunctions'
>;

export function getPivotColumnLimit(limit: number | undefined): number {
    if (limit === undefined) return 256;
    if (!Number.isSafeInteger(limit) || limit <= 0 || limit > 4096)
        throw new RangeError('Pivot column limit must be an integer from 1 through 4096');
    return limit;
}

export function requirePivotSourceColumn<T extends object>(
    model: PivotSourceColumns<T>,
    colId: string,
): Readonly<NormalizedColumn<T>> {
    const column = model.getColumnById(colId);
    if (!column || column.kind !== undefined || model.getProcessingIndex(colId) === undefined)
        throw new TypeError(`Pivot requires a real source column for "${colId}"`);
    return column;
}

export function normalizeClientPivot<T extends object>(
    input: Readonly<PivotNormalizationInput<T>>,
    readRegistry: () => Readonly<Record<string, Readonly<AggregateDefinition>>> = (): Readonly<
        Record<string, Readonly<AggregateDefinition>>
    > => snapshotAggregateRegistry(input.aggregateFunctions),
): Readonly<PivotConfig> {
    assertClientPivotMode(input);
    const limit = getPivotColumnLimit(input.pivotColumnLimit);
    const config = snapshotPivotConfig(input.options, (id) => {
        requirePivotSourceColumn(input.columnModel, id);
    });
    if (config.measures.length > limit)
        throw new RangeError(`Pivot generated column limit ${limit} exceeded`);

    // Finish the authored snapshot before registry access can execute application code.
    const registry = readRegistry();
    for (const { measureId, aggFunc } of config.measures) {
        if (
            !isBuiltInAggregate(aggFunc) &&
            !Object.prototype.hasOwnProperty.call(registry, aggFunc)
        )
            throw new TypeError(`Unknown pivot aggregate "${aggFunc}" for measure "${measureId}"`);
    }
    return config;
}

export function normalizeServerPivot<T extends object>(
    options: Readonly<PivotOptions>,
    sourceColumns: PivotSourceColumns<T>,
): Readonly<PivotConfig> {
    return snapshotPivotConfig(options, (id) => {
        if (isGeneratedPivotColumnId(id))
            throw new TypeError('Server pivot requires a real source column');
        requirePivotSourceColumn(sourceColumns, id);
    });
}

export function snapshotPivotConfig(
    options: Readonly<PivotOptions>,
    validateColumn?: (id: string) => void,
): Readonly<PivotConfig> {
    const snapshotColumns = (ids: readonly string[], required: boolean): readonly string[] => {
        if (!Array.isArray(ids) || (required && !ids.length))
            throw new TypeError('Pivot requires at least one pivot column');
        const columns = Array.from(ids, (id: string) => {
            assertPivotId(id);
            validateColumn?.(id);
            return id;
        });
        if (new Set(columns).size !== columns.length)
            throw new TypeError('Pivot axis columns must be unique');
        return Object.freeze(columns);
    };
    const pivotColumns = snapshotColumns(options.pivotColumns, true);
    const rowGroupColumns = snapshotColumns(options.rowGroupColumns, false);
    if (!Array.isArray(options.measures) || !options.measures.length)
        throw new TypeError('Pivot requires at least one measure');
    const measures = Array.from(options.measures, (measure: PivotConfig['measures'][number]) => {
        if (!measure || typeof measure !== 'object')
            throw new TypeError('Pivot requires a measure record');
        const { measureId, colId, aggFunc } = measure;
        assertPivotId(measureId);
        assertPivotId(colId);
        assertPivotId(aggFunc);
        validateColumn?.(colId);
        return Object.freeze({ measureId, colId, aggFunc });
    });
    if (new Set(measures.map(({ measureId }) => measureId)).size !== measures.length)
        throw new TypeError('Pivot measure IDs must be unique');
    const { aggregationScope = 'filtered' } = options;
    if (aggregationScope !== 'filtered' && aggregationScope !== 'all')
        throw new TypeError('Invalid pivot aggregationScope');
    return Object.freeze({
        pivotColumns,
        rowGroupColumns,
        measures: Object.freeze(measures),
        aggregationScope,
        rowTotals: snapshotFlag(options, 'rowTotals'),
        columnTotals: snapshotFlag(options, 'columnTotals'),
        groupTotals: snapshotFlag(options, 'groupTotals'),
    });
}

export function assertClientPivotMode(
    input: Pick<PivotWorkInput<object>, 'rowMode' | 'treeData'>,
): void {
    if (input.rowMode !== 'client') throw new TypeError('Pivot preparation requires client rows');
    if (input.treeData) throw new TypeError('Pivot preparation is incompatible with treeData');
}

function assertPivotId(value: unknown): asserts value is string {
    if (typeof value !== 'string' || !value.trim())
        throw new TypeError('Pivot IDs must be nonblank strings');
}

function snapshotFlag(
    options: PivotWorkInput<object>['options'],
    flag: 'rowTotals' | 'columnTotals' | 'groupTotals',
): boolean {
    const value = options[flag];
    if (value === undefined) return false;
    if (typeof value !== 'boolean') throw new TypeError(`Pivot ${flag} must be boolean`);
    return value;
}
