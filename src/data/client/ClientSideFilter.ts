import type {
    ColumnFilterModel,
    ComparableFilterOperator,
    FilterModel,
    SimpleColumnFilterModel,
    TextFilterOperator,
} from '../../types';
import type { ColumnModel, NormalizedColumn } from '../../model/ColumnModel';
import type { ClientSideRowModel } from '../../model/RowModel';
import type { NormalizedFilterValue, ValueService } from '../../model/ValueService';

type FilterGuard = <R>(work: () => R) => R;
type FilterColumns<T extends object> = Pick<ColumnModel<T>, 'getColumns' | 'getColumnById'>;

interface CompiledSimpleFilter {
    readonly type: SimpleColumnFilterModel['type'];
    readonly operator: TextFilterOperator | ComparableFilterOperator | 'equals';
    readonly value?: NormalizedFilterValue;
    readonly valueTo?: NormalizedFilterValue;
}

interface CompiledColumnFilter<T extends object> {
    readonly column: Readonly<NormalizedColumn<T>>;
    readonly model: Readonly<ColumnFilterModel>;
    readonly operator?: 'and' | 'or';
    readonly conditions: readonly CompiledSimpleFilter[];
}

interface QuickFilterScratch {
    readonly textByColumn: (string | undefined)[];
    readonly rowGenerationByColumn: Uint32Array;
}

export function assertFilterModelCompatible<T extends object>(
    columnModel: FilterColumns<T>,
    filters: FilterModel,
): void {
    for (const [colId, model] of Object.entries(filters)) {
        const column = columnModel.getColumnById(colId);
        if (!column) throw new Error(`Unknown filter column "${colId}"`);
        if (!column.isFilterable) throw new Error(`Column "${colId}" is not filterable`);
        if (column.filterPredicate || column.cellDataType === 'auto') continue;

        const modelType = getModelType(model, colId);
        if (modelType !== column.cellDataType) {
            throw new Error(`Column "${colId}" requires a ${column.cellDataType} filter model`);
        }
    }
}

export function createClientFilterMapping<T extends object>(
    rowModel: ClientSideRowModel<T>,
    columnModel: FilterColumns<T>,
    valueService: ValueService<T>,
    filters: FilterModel,
    quickFilter: string,
    runCallback?: FilterGuard,
): Uint32Array | null {
    const tokens = quickFilter
        .trim()
        .split(/\s+/)
        .filter(Boolean)
        .map((token) => token.toLowerCase());
    const hasColumnFilters = Object.keys(filters).length > 0;
    if (!hasColumnFilters && tokens.length === 0) return null;

    assertFilterModelCompatible(columnModel, filters);
    try {
        const compiledFilters = Object.entries(filters).map(([colId, model]) =>
            compileColumnFilter(requireColumn(columnModel, colId), model, valueService),
        );
        const quickColumns = tokens.length
            ? columnModel.getColumns().filter((column) => column.isFilterable)
            : [];
        const singleToken = tokens.length === 1 ? tokens[0] : undefined;
        const quickFilterScratch: QuickFilterScratch | null =
            tokens.length < 2
                ? null
                : {
                      textByColumn: new Array<string | undefined>(quickColumns.length),
                      rowGenerationByColumn: new Uint32Array(quickColumns.length),
                  };
        const matches = new Uint32Array(rowModel.getSourceRowCount());
        let matchCount = 0;

        for (let sourceIndex = 0; sourceIndex < rowModel.getSourceRowCount(); sourceIndex++) {
            const data = runCallback
                ? runCallback(() => rowModel.getSourceRow(sourceIndex))
                : rowModel.getSourceRow(sourceIndex);
            if (data === undefined) continue;
            if (
                compiledFilters.length > 0 &&
                !compiledFilters.every((filter) =>
                    matchesColumnFilter(filter, data, sourceIndex, valueService, runCallback),
                )
            ) {
                continue;
            }
            if (singleToken !== undefined) {
                if (
                    !matchesSingleQuickFilter(
                        singleToken,
                        quickColumns,
                        data,
                        sourceIndex,
                        valueService,
                        runCallback,
                    )
                )
                    continue;
            } else if (
                quickFilterScratch &&
                !matchesQuickFilter(
                    tokens,
                    quickColumns,
                    data,
                    sourceIndex,
                    valueService,
                    quickFilterScratch,
                    runCallback,
                )
            )
                continue;
            matches[matchCount++] = sourceIndex;
        }
        return matches.slice(0, matchCount);
    } catch (error) {
        valueService.rethrowAsFilterError(error);
    }
}

function getModelType(
    model: Readonly<ColumnFilterModel>,
    colId: string,
): SimpleColumnFilterModel['type'] {
    if (model.type !== 'compound') return model.type;
    const first = model.conditions[0];
    if (!first) throw new Error(`Filter "${colId}" must contain conditions`);
    return first.type;
}

function requireColumn<T extends object>(
    columnModel: FilterColumns<T>,
    colId: string,
): Readonly<NormalizedColumn<T>> {
    const column = columnModel.getColumnById(colId);
    if (!column) throw new Error(`Unknown filter column "${colId}"`);
    return column;
}

function compileColumnFilter<T extends object>(
    column: Readonly<NormalizedColumn<T>>,
    model: Readonly<ColumnFilterModel>,
    valueService: ValueService<T>,
): CompiledColumnFilter<T> {
    if (column.filterPredicate) {
        return { column, model, conditions: [] };
    }
    const simpleModels = model.type === 'compound' ? model.conditions : [model];
    const conditions = simpleModels.map((condition) =>
        compileSimpleFilter(column, condition, valueService),
    );
    if (model.type === 'compound') {
        return { column, model, operator: model.operator, conditions };
    }
    return { column, model, conditions };
}

function compileSimpleFilter<T extends object>(
    column: Readonly<NormalizedColumn<T>>,
    model: Readonly<SimpleColumnFilterModel>,
    valueService: ValueService<T>,
): CompiledSimpleFilter {
    if (model.operator === 'blank' || model.operator === 'notBlank') {
        return { type: model.type, operator: model.operator };
    }
    const value = valueService.normalizeFilterOperand(column, model.type, model.value);
    if (model.operator !== 'inRange') {
        return { type: model.type, operator: model.operator, value };
    }
    const valueTo = valueService.normalizeFilterOperand(column, model.type, model.valueTo);
    if (compareValues(value, valueTo) > 0) {
        throw new Error(`Filter "${column.colId}" lower bound must not exceed valueTo`);
    }
    return { type: model.type, operator: model.operator, value, valueTo };
}

function matchesColumnFilter<T extends object>(
    filter: CompiledColumnFilter<T>,
    data: T,
    sourceIndex: number,
    valueService: ValueService<T>,
    runCallback?: FilterGuard,
): boolean {
    if (runCallback) {
        const value = runCallback(() => valueService.getValue(filter.column, data, sourceIndex));
        if (filter.column.filterPredicate) {
            return runCallback(() =>
                valueService.matchesFilterPredicate(
                    filter.column,
                    data,
                    sourceIndex,
                    filter.model,
                    value,
                ),
            );
        }
        return runCallback(() => matchesCompiledFilter(filter, value, sourceIndex, valueService));
    }
    const value = valueService.getValue(filter.column, data, sourceIndex);
    if (filter.column.filterPredicate) {
        return valueService.matchesFilterPredicate(
            filter.column,
            data,
            sourceIndex,
            filter.model,
            value,
        );
    }
    return matchesCompiledFilter(filter, value, sourceIndex, valueService);
}

function matchesCompiledFilter<T extends object>(
    filter: CompiledColumnFilter<T>,
    value: unknown,
    sourceIndex: number,
    valueService: ValueService<T>,
): boolean {
    if (filter.operator === 'and') {
        return filter.conditions.every((condition) =>
            matchesSimpleFilter(condition, filter.column, value, sourceIndex, valueService),
        );
    }
    if (filter.operator === 'or') {
        return filter.conditions.some((condition) =>
            matchesSimpleFilter(condition, filter.column, value, sourceIndex, valueService),
        );
    }
    const condition = filter.conditions[0];
    return (
        condition !== undefined &&
        matchesSimpleFilter(condition, filter.column, value, sourceIndex, valueService)
    );
}

function matchesSimpleFilter<T extends object>(
    filter: CompiledSimpleFilter,
    column: Readonly<NormalizedColumn<T>>,
    value: unknown,
    sourceIndex: number,
    valueService: ValueService<T>,
): boolean {
    const blank = isBlankValue(value);
    if (filter.operator === 'blank') return blank;
    if (blank) return false;

    const normalized = valueService.normalizeFilterCellValue(
        column,
        filter.type,
        value,
        sourceIndex,
    );
    if (filter.operator === 'notBlank') return true;
    if (filter.value === undefined) return false;

    const comparison = compareValues(normalized, filter.value);
    switch (filter.operator) {
        case 'contains':
            return (normalized as string).includes(filter.value as string);
        case 'notContains':
            return !(normalized as string).includes(filter.value as string);
        case 'equals':
            return comparison === 0;
        case 'notEqual':
            return comparison !== 0;
        case 'startsWith':
            return (normalized as string).startsWith(filter.value as string);
        case 'endsWith':
            return (normalized as string).endsWith(filter.value as string);
        case 'lessThan':
            return comparison < 0;
        case 'lessThanOrEqual':
            return comparison <= 0;
        case 'greaterThan':
            return comparison > 0;
        case 'greaterThanOrEqual':
            return comparison >= 0;
        case 'inRange':
            return (
                filter.valueTo !== undefined &&
                comparison >= 0 &&
                compareValues(normalized, filter.valueTo) <= 0
            );
        default:
            return false;
    }
}

function matchesSingleQuickFilter<T extends object>(
    token: string,
    columns: readonly Readonly<NormalizedColumn<T>>[],
    data: T,
    sourceIndex: number,
    valueService: ValueService<T>,
    runCallback?: FilterGuard,
): boolean {
    for (let index = 0; index < columns.length; index++)
        if (
            valueService
                .getQuickFilterText(columns[index], data, sourceIndex, runCallback)
                .toLowerCase()
                .includes(token)
        )
            return true;
    return false;
}

function matchesQuickFilter<T extends object>(
    tokens: readonly string[],
    columns: readonly Readonly<NormalizedColumn<T>>[],
    data: T,
    sourceIndex: number,
    valueService: ValueService<T>,
    scratch: QuickFilterScratch,
    runCallback?: FilterGuard,
): boolean {
    const rowGeneration = sourceIndex + 1;
    for (const token of tokens) {
        let tokenMatched = false;
        for (let columnIndex = 0; columnIndex < columns.length; columnIndex++) {
            let text = scratch.textByColumn[columnIndex];
            if (scratch.rowGenerationByColumn[columnIndex] !== rowGeneration) {
                text = valueService
                    .getQuickFilterText(columns[columnIndex], data, sourceIndex, runCallback)
                    .toLowerCase();
                scratch.textByColumn[columnIndex] = text;
                scratch.rowGenerationByColumn[columnIndex] = rowGeneration;
            }
            if (text?.includes(token)) {
                tokenMatched = true;
                break;
            }
        }
        if (!tokenMatched) return false;
    }
    return true;
}

function isBlankValue(value: unknown): boolean {
    return (
        value === null ||
        value === undefined ||
        (typeof value === 'string' && value.trim().length === 0)
    );
}

function compareValues(left: NormalizedFilterValue, right: NormalizedFilterValue): number {
    if (left === right) return 0;
    return left < right ? -1 : 1;
}
