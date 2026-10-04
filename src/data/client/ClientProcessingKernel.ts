import type {
    CellDataType,
    ColumnFilterModel,
    ComparableFilterOperator,
    GridState,
    SimpleColumnFilterModel,
    TextFilterOperator,
} from '../../types';
import {
    normalizeDateFilterOperand,
    normalizeDateTimeFilterOperand,
} from '../../model/BuiltInValueSemantics.ts';
import { GridValueError } from '../../model/ValueService.ts';

export type KernelCellDataType = Exclude<CellDataType, 'auto'>;
export type PreparedKernelValue = string | number | boolean | Date | null | undefined;

export interface PreparedKernelColumn {
    readonly colId: string;
    readonly cellDataType: KernelCellDataType;
    readonly values: readonly PreparedKernelValue[];
    readonly quickFilter: boolean;
}

export interface PreparedClientData {
    readonly rowCount: number;
    readonly rowPresent: Uint8Array;
    readonly columns: readonly Readonly<PreparedKernelColumn>[];
    readonly ownedBytes: number;
}

type KernelState = Pick<GridState, 'filters' | 'quickFilter' | 'sort'>;

interface CompiledKernelFilter {
    readonly column: Readonly<PreparedKernelColumn>;
    readonly model: Readonly<ColumnFilterModel>;
}

export function processClientData(
    prepared: Readonly<PreparedClientData>,
    state: Readonly<KernelState>,
): Uint32Array | null {
    const tokens = state.quickFilter
        .trim()
        .split(/\s+/)
        .filter(Boolean)
        .map((token) => token.toLowerCase());
    const filterEntries = Object.entries(state.filters);
    if (filterEntries.length === 0 && tokens.length === 0 && state.sort.length === 0) {
        return null;
    }

    const columnsById = new Map(prepared.columns.map((column) => [column.colId, column]));
    const filters = filterEntries.map(([colId, model]): CompiledKernelFilter => {
        const column = columnsById.get(colId);
        if (!column) throw new Error(`Prepared column "${colId}" is missing`);
        return { column, model };
    });
    const quickColumns = tokens.length === 0
        ? []
        : prepared.columns.filter((column) => column.quickFilter);
    const quickScratch = {
        textByColumn: new Array<string | undefined>(quickColumns.length),
        rowGenerationByColumn: new Uint32Array(quickColumns.length),
    };
    const sortColumns = state.sort.map((item) => {
        const column = columnsById.get(item.colId);
        if (!column) throw new Error(`Prepared column "${item.colId}" is missing`);
        return { column, direction: item.direction } as const;
    });
    const mapping = new Uint32Array(prepared.rowCount);
    let matchCount = 0;
    const filtersActive = filters.length > 0 || tokens.length > 0;

    for (let sourceIndex = 0; sourceIndex < prepared.rowCount; sourceIndex++) {
        if (prepared.rowPresent[sourceIndex] === 0) {
            if (!filtersActive) mapping[matchCount++] = sourceIndex;
            continue;
        }
        if (!filters.every((filter) => matchesColumnFilter(filter, sourceIndex))) continue;
        if (!matchesQuickFilter(quickColumns, tokens, sourceIndex, quickScratch)) continue;
        mapping[matchCount++] = sourceIndex;
    }
    const result = mapping.slice(0, matchCount);
    if (sortColumns.length === 0) return result;

    for (const { column } of sortColumns) {
        for (const sourceIndex of result) {
            assertKernelValue(
                column.cellDataType,
                column.values[sourceIndex],
                'sort',
                column.colId,
                sourceIndex,
            );
        }
    }

    result.sort((sourceIndexA, sourceIndexB) => {
        const presentA = prepared.rowPresent[sourceIndexA] === 1;
        const presentB = prepared.rowPresent[sourceIndexB] === 1;
        if (!presentA || !presentB) {
            if (presentA === presentB) return sourceIndexA - sourceIndexB;
            return presentA ? -1 : 1;
        }
        for (const { column, direction } of sortColumns) {
            const comparison = compareSortValues(
                column.cellDataType,
                column.values[sourceIndexA],
                column.values[sourceIndexB],
                direction,
            );
            if (comparison !== 0) return comparison;
        }
        return sourceIndexA - sourceIndexB;
    });
    return result;
}

function compareSortValues(
    cellDataType: KernelCellDataType,
    valueA: PreparedKernelValue,
    valueB: PreparedKernelValue,
    direction: 'asc' | 'desc',
): number {
    const blankA = valueA === null || valueA === undefined;
    const blankB = valueB === null || valueB === undefined;
    if (blankA || blankB) {
        if (blankA === blankB) return 0;
        return blankA ? 1 : -1;
    }

    let ascending: number;
    if (cellDataType === 'boolean') {
        ascending = Number(valueA) - Number(valueB);
    } else if (cellDataType === 'date' || cellDataType === 'dateTime') {
        ascending = compareValues((valueA as Date).getTime(), (valueB as Date).getTime());
    } else {
        ascending = compareValues(valueA as string | number, valueB as string | number);
    }
    return direction === 'asc' ? ascending : -ascending;
}

function matchesColumnFilter(filter: CompiledKernelFilter, sourceIndex: number): boolean {
    const { model } = filter;
    const value = filter.column.values[sourceIndex];
    if (model.type !== 'compound') {
        return matchesSimpleFilter(filter.column, model, value, sourceIndex);
    }
    if (model.operator === 'and') {
        return model.conditions.every((condition) =>
            matchesSimpleFilter(filter.column, condition, value, sourceIndex));
    }
    return model.conditions.some((condition) =>
        matchesSimpleFilter(filter.column, condition, value, sourceIndex));
}

function matchesSimpleFilter(
    column: Readonly<PreparedKernelColumn>,
    model: Readonly<SimpleColumnFilterModel>,
    value: PreparedKernelValue,
    sourceIndex: number,
): boolean {
    const blank = isBlankValue(value);
    if (model.operator === 'blank') return blank;
    if (blank) return false;
    assertKernelValue(model.type, value, 'filter', column.colId, sourceIndex);
    if (model.operator === 'notBlank') return true;
    if (model.value === undefined) return false;

    const normalized = normalizeCellFilterValue(
        model.type,
        value as Exclude<PreparedKernelValue, null | undefined>,
    );
    const operand = normalizeFilterOperand(model.type, model.value);
    const comparison = compareValues(normalized, operand);
    switch (model.operator as TextFilterOperator | ComparableFilterOperator | 'equals') {
        case 'contains':
            return (normalized as string).includes(operand as string);
        case 'notContains':
            return !(normalized as string).includes(operand as string);
        case 'equals':
            return comparison === 0;
        case 'notEqual':
            return comparison !== 0;
        case 'startsWith':
            return (normalized as string).startsWith(operand as string);
        case 'endsWith':
            return (normalized as string).endsWith(operand as string);
        case 'lessThan':
            return comparison < 0;
        case 'lessThanOrEqual':
            return comparison <= 0;
        case 'greaterThan':
            return comparison > 0;
        case 'greaterThanOrEqual':
            return comparison >= 0;
        case 'inRange':
            return 'valueTo' in model &&
                model.valueTo !== undefined &&
                comparison >= 0 &&
                compareValues(
                    normalized,
                    normalizeFilterOperand(model.type, model.valueTo),
                ) <= 0;
        default:
            return false;
    }
}

function matchesQuickFilter(
    columns: readonly Readonly<PreparedKernelColumn>[],
    tokens: readonly string[],
    sourceIndex: number,
    scratch: {
        readonly textByColumn: (string | undefined)[];
        readonly rowGenerationByColumn: Uint32Array;
    },
): boolean {
    const rowGeneration = sourceIndex + 1;
    return tokens.every((token) => columns.some((column, columnIndex) => {
        let text = scratch.textByColumn[columnIndex];
        if (scratch.rowGenerationByColumn[columnIndex] !== rowGeneration) {
            const value = column.values[sourceIndex];
            assertKernelValue(
                column.cellDataType,
                value,
                'filter',
                column.colId,
                sourceIndex,
            );
            text = formatKernelValue(column.cellDataType, value).toLowerCase();
            scratch.textByColumn[columnIndex] = text;
            scratch.rowGenerationByColumn[columnIndex] = rowGeneration;
        }
        return text?.includes(token) === true;
    }));
}

function formatKernelValue(
    cellDataType: KernelCellDataType,
    value: PreparedKernelValue,
): string {
    if (value === null || value === undefined) return '';
    if (value instanceof Date) {
        const iso = value.toISOString();
        return cellDataType === 'date' ? iso.slice(0, 10) : iso;
    }
    return String(value);
}

function assertKernelValue(
    cellDataType: KernelCellDataType | SimpleColumnFilterModel['type'],
    value: PreparedKernelValue,
    operation: 'sort' | 'filter',
    colId: string,
    sourceIndex: number,
): void {
    if (value === null || value === undefined) return;
    const valid =
        (cellDataType === 'text' && typeof value === 'string') ||
        (cellDataType === 'number' && typeof value === 'number' && Number.isFinite(value)) ||
        (cellDataType === 'boolean' && typeof value === 'boolean') ||
        ((cellDataType === 'date' || cellDataType === 'dateTime') &&
            value instanceof Date && Number.isFinite(value.getTime()));
    if (valid) return;
    const actualType = value instanceof Date ? 'invalid Date' : typeof value;
    throw new GridValueError(
        operation,
        colId,
        sourceIndex < 0 ? [] : [sourceIndex],
        `expected ${cellDataType}, received ${actualType}`,
    );
}

type NormalizedValue = string | number | boolean;

function normalizeCellFilterValue(
    filterType: SimpleColumnFilterModel['type'],
    value: Exclude<PreparedKernelValue, null | undefined>,
): NormalizedValue {
    if (filterType === 'text') return (value as string).toLowerCase();
    if (filterType === 'date') {
        const date = value as Date;
        return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
    }
    if (filterType === 'dateTime') return (value as Date).getTime();
    return value as NormalizedValue;
}

function normalizeFilterOperand(
    filterType: SimpleColumnFilterModel['type'],
    value: string | number | boolean,
): NormalizedValue {
    if (filterType === 'text') return (value as string).toLowerCase();
    if (filterType === 'date') return normalizeDateFilterOperand(value);
    if (filterType === 'dateTime') return normalizeDateTimeFilterOperand(value);
    return value;
}

function isBlankValue(value: PreparedKernelValue): boolean {
    return value === null ||
        value === undefined ||
        (typeof value === 'string' && value.trim().length === 0);
}

function compareValues(left: NormalizedValue, right: NormalizedValue): number {
    if (left === right) return 0;
    return left < right ? -1 : 1;
}

