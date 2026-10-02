import type {
    CellDataType,
    ColumnFilterModel,
    GridErrorOperation,
    SimpleColumnFilterModel,
    SortDirection,
} from '../types';
import type { NormalizedColumn } from './ColumnModel';

export type NormalizedFilterValue = string | number | boolean;

export class GridValueError extends Error {
    readonly operation: GridErrorOperation;
    readonly colId: string;
    readonly sourceIndices: readonly number[];
    readonly originalError: unknown;

    constructor(
        operation: GridErrorOperation,
        colId: string,
        sourceIndices: readonly number[],
        message: string,
        originalError?: unknown,
    ) {
        const rowContext = sourceIndices.length > 0
            ? ` at source row${sourceIndices.length === 1 ? '' : 's'} ${sourceIndices.join(', ')}`
            : '';
        super(`Column "${colId}" ${operation} failed${rowContext}: ${message}`);
        this.name = 'GridValueError';
        this.operation = operation;
        this.colId = colId;
        this.sourceIndices = Object.freeze([...sourceIndices]);
        this.originalError = originalError;
    }
}

export class ValueService<T extends Record<string, unknown>> {
    getValue(
        column: Readonly<NormalizedColumn<T>>,
        data: T,
        sourceIndex: number,
    ): unknown {
        const valueGetter = column.valueGetter;
        if (!valueGetter) return data[column.key];
        return this.invokeCallback('valueGetter', column.colId, [sourceIndex], () =>
            valueGetter({ data, colId: column.colId }),
        );
    }

    formatValue(
        column: Readonly<NormalizedColumn<T>>,
        data: T,
        sourceIndex: number,
    ): string {
        const value = this.getValue(column, data, sourceIndex);
        return this.formatResolvedValue(column, data, sourceIndex, value);
    }

    getQuickFilterText(
        column: Readonly<NormalizedColumn<T>>,
        data: T,
        sourceIndex: number,
    ): string {
        const value = this.getValue(column, data, sourceIndex);
        this.assertCellValue(column, value, 'filter', [sourceIndex]);
        const formattedValue = this.formatResolvedValue(column, data, sourceIndex, value);
        const quickFilterTextGetter = column.quickFilterTextGetter;
        if (!quickFilterTextGetter) return formattedValue;
        return this.invokeTextCallback(
            'quickFilterTextGetter',
            column.colId,
            [sourceIndex],
            () => quickFilterTextGetter({
                data,
                colId: column.colId,
                value,
                formattedValue,
            }),
        );
    }

    compareRows(
        column: Readonly<NormalizedColumn<T>>,
        dataA: T,
        dataB: T,
        sourceIndexA: number,
        sourceIndexB: number,
        direction: SortDirection,
    ): number {
        const valueA = this.getValue(column, dataA, sourceIndexA);
        const valueB = this.getValue(column, dataB, sourceIndexB);
        const blankA = valueA === null || valueA === undefined;
        const blankB = valueB === null || valueB === undefined;

        if (blankA || blankB) {
            if (blankA === blankB) return 0;
            return blankA ? 1 : -1;
        }

        const sourceIndices = [sourceIndexA, sourceIndexB];
        this.assertCellValue(column, valueA, 'sort', sourceIndices);
        this.assertCellValue(column, valueB, 'sort', sourceIndices);

        const ascending = column.comparator
            ? this.invokeComparator(column, valueA, valueB, dataA, dataB, sourceIndices)
            : compareBuiltIn(column.cellDataType, valueA, valueB);
        return direction === 'asc' ? ascending : -ascending;
    }

    normalizeFilterValue(
        column: Readonly<NormalizedColumn<T>>,
        value: unknown,
    ): NormalizedFilterValue {
        switch (column.cellDataType) {
            case 'auto':
                return normalizeAutoFilterValue(value, column.colId);
            case 'text':
                if (typeof value === 'string') return value;
                break;
            case 'number':
                if (typeof value === 'number' && Number.isFinite(value)) return value;
                break;
            case 'boolean':
                if (typeof value === 'boolean') return value;
                break;
            case 'date':
                return normalizeDateFilterValue(value, column.colId);
            case 'dateTime':
                return normalizeDateTimeFilterValue(value, column.colId);
        }
        throw createTypeError('filter', column.colId, [], column.cellDataType, value);
    }

    normalizeFilterOperand(
        column: Readonly<NormalizedColumn<T>>,
        filterType: SimpleColumnFilterModel['type'],
        value: unknown,
    ): NormalizedFilterValue {
        return normalizeTypedFilterValue(filterType, value, column.colId, []);
    }

    normalizeFilterCellValue(
        column: Readonly<NormalizedColumn<T>>,
        filterType: SimpleColumnFilterModel['type'],
        value: unknown,
        sourceIndex: number,
    ): NormalizedFilterValue {
        return normalizeTypedFilterValue(filterType, value, column.colId, [sourceIndex]);
    }

    matchesFilterPredicate(
        column: Readonly<NormalizedColumn<T>>,
        data: T,
        sourceIndex: number,
        model: Readonly<ColumnFilterModel>,
        value: unknown,
    ): boolean {
        const filterPredicate = column.filterPredicate;
        if (!filterPredicate) {
            throw new GridValueError(
                'filter',
                column.colId,
                [sourceIndex],
                'filterPredicate is not configured',
            );
        }
        const result = this.invokeCallback('filter', column.colId, [sourceIndex], () =>
            filterPredicate({
                value,
                data,
                colId: column.colId,
                sourceIndex,
                model,
            }),
        );
        if (typeof result !== 'boolean') {
            throw new GridValueError(
                'filter',
                column.colId,
                [sourceIndex],
                'filterPredicate must return a boolean',
            );
        }
        return result;
    }

    rethrowAsFilterError(error: unknown): never {
        if (error instanceof GridValueError && error.operation !== 'filter') {
            throw new GridValueError(
                'filter',
                error.colId,
                error.sourceIndices,
                error.message,
                error,
            );
        }
        throw error;
    }

    private formatResolvedValue(
        column: Readonly<NormalizedColumn<T>>,
        data: T,
        sourceIndex: number,
        value: unknown,
    ): string {
        const formatter = column.formatter;
        if (formatter) {
            return this.invokeTextCallback('formatter', column.colId, [sourceIndex], () =>
                formatter({ value, data, colId: column.colId }),
            );
        }
        return formatBuiltIn(column.cellDataType, value);
    }

    private invokeComparator(
        column: Readonly<NormalizedColumn<T>>,
        valueA: unknown,
        valueB: unknown,
        dataA: T,
        dataB: T,
        sourceIndices: readonly number[],
    ): number {
        const comparator = column.comparator;
        if (!comparator) {
            throw new GridValueError(
                'comparator',
                column.colId,
                sourceIndices,
                'comparator is not configured',
            );
        }
        const result = this.invokeCallback('comparator', column.colId, sourceIndices, () =>
            comparator({ valueA, valueB, dataA, dataB, colId: column.colId }),
        );
        if (typeof result !== 'number' || !Number.isFinite(result)) {
            throw new GridValueError(
                'comparator',
                column.colId,
                sourceIndices,
                'comparator must return a finite number',
            );
        }
        return result;
    }

    private assertCellValue(
        column: Readonly<NormalizedColumn<T>>,
        value: unknown,
        operation: 'sort' | 'filter',
        sourceIndices: readonly number[],
    ): void {
        if (value === null || value === undefined || column.cellDataType === 'auto') return;
        const valid =
            (column.cellDataType === 'text' && typeof value === 'string') ||
            (column.cellDataType === 'number' &&
                typeof value === 'number' &&
                Number.isFinite(value)) ||
            (column.cellDataType === 'boolean' && typeof value === 'boolean') ||
            ((column.cellDataType === 'date' || column.cellDataType === 'dateTime') &&
                isValidDate(value));
        if (!valid) {
            throw createTypeError(
                operation,
                column.colId,
                sourceIndices,
                column.cellDataType,
                value,
            );
        }
    }

    private invokeCallback<R>(
        operation: GridErrorOperation,
        colId: string,
        sourceIndices: readonly number[],
        callback: () => R,
    ): R {
        try {
            return callback();
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            throw new GridValueError(operation, colId, sourceIndices, message, error);
        }
    }

    private invokeTextCallback(
        operation: 'formatter' | 'quickFilterTextGetter',
        colId: string,
        sourceIndices: readonly number[],
        callback: () => string,
    ): string {
        const result = this.invokeCallback(operation, colId, sourceIndices, callback);
        if (typeof result !== 'string') {
            throw new GridValueError(
                operation,
                colId,
                sourceIndices,
                `${operation} must return a string`,
            );
        }
        return result;
    }
}

function compareBuiltIn(cellDataType: CellDataType, valueA: unknown, valueB: unknown): number {
    if (cellDataType === 'number') return compareNumbers(valueA as number, valueB as number);
    if (cellDataType === 'boolean') return Number(valueA) - Number(valueB);
    if (cellDataType === 'date' || cellDataType === 'dateTime') {
        return compareNumbers((valueA as Date).getTime(), (valueB as Date).getTime());
    }
    if (cellDataType === 'text') return compareStrings(valueA as string, valueB as string);

    if (typeof valueA === 'number' && typeof valueB === 'number' &&
        Number.isFinite(valueA) && Number.isFinite(valueB)) {
        return compareNumbers(valueA, valueB);
    }
    if (typeof valueA === 'boolean' && typeof valueB === 'boolean') {
        return Number(valueA) - Number(valueB);
    }
    if (isValidDate(valueA) && isValidDate(valueB)) {
        return compareNumbers(valueA.getTime(), valueB.getTime());
    }
    return compareStrings(toDeterministicString(valueA), toDeterministicString(valueB));
}

function compareNumbers(valueA: number, valueB: number): number {
    if (valueA === valueB) return 0;
    return valueA < valueB ? -1 : 1;
}

function compareStrings(valueA: string, valueB: string): number {
    if (valueA === valueB) return 0;
    return valueA < valueB ? -1 : 1;
}

function formatBuiltIn(cellDataType: CellDataType, value: unknown): string {
    if (value === null || value === undefined) return '';
    if (isValidDate(value)) {
        const iso = value.toISOString();
        return cellDataType === 'date' ? iso.slice(0, 10) : iso;
    }
    return toDeterministicString(value);
}

function toDeterministicString(value: unknown): string {
    return String(value);
}

function normalizeAutoFilterValue(value: unknown, colId: string): NormalizedFilterValue {
    if (typeof value === 'string' || typeof value === 'boolean') return value;
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (isValidDate(value)) return value.getTime();
    throw createTypeError('filter', colId, [], 'auto-compatible primitive', value);
}

function normalizeTypedFilterValue(
    filterType: SimpleColumnFilterModel['type'],
    value: unknown,
    colId: string,
    sourceIndices: readonly number[],
): NormalizedFilterValue {
    if (filterType === 'text' && typeof value === 'string') return value.toLowerCase();
    if (filterType === 'number' && typeof value === 'number' && Number.isFinite(value)) {
        return value;
    }
    if (filterType === 'boolean' && typeof value === 'boolean') return value;
    if (filterType === 'date') {
        if (sourceIndices.length === 0) return normalizeDateFilterValue(value, colId);
        if (isValidDate(value)) {
            return Date.UTC(
                value.getUTCFullYear(),
                value.getUTCMonth(),
                value.getUTCDate(),
            );
        }
    }
    if (filterType === 'dateTime') {
        if (sourceIndices.length === 0) return normalizeDateTimeFilterValue(value, colId);
        if (isValidDate(value)) return value.getTime();
    }
    throw createTypeError('filter', colId, sourceIndices, filterType, value);
}

function normalizeDateFilterValue(value: unknown, colId: string): number {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
        throw createTypeError('filter', colId, [], 'date', value);
    }
    const timestamp = Date.parse(`${value}T00:00:00.000Z`);
    if (!Number.isFinite(timestamp) || new Date(timestamp).toISOString().slice(0, 10) !== value) {
        throw createTypeError('filter', colId, [], 'date', value);
    }
    return timestamp;
}

function normalizeDateTimeFilterValue(value: unknown, colId: string): number {
    if (typeof value !== 'string') {
        throw createTypeError('filter', colId, [], 'dateTime', value);
    }
    const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?(?:Z|[+-](\d{2}):(\d{2}))$/.exec(value);
    if (!match) {
        throw createTypeError('filter', colId, [], 'dateTime', value);
    }

    const [, yearText, monthText, dayText, hourText, minuteText, secondText,
        , offsetHourText, offsetMinuteText] = match;
    const year = Number(yearText);
    const month = Number(monthText);
    const day = Number(dayText);
    const hour = Number(hourText);
    const minute = Number(minuteText);
    const second = Number(secondText ?? 0);
    const offsetHour = Number(offsetHourText ?? 0);
    const offsetMinute = Number(offsetMinuteText ?? 0);
    if (
        !isValidCalendarDate(year, month, day) ||
        hour > 23 ||
        minute > 59 ||
        second > 59 ||
        offsetHour > 23 ||
        offsetMinute > 59
    ) {
        throw createTypeError('filter', colId, [], 'dateTime', value);
    }

    const timestamp = Date.parse(value);
    if (!Number.isFinite(timestamp)) {
        throw createTypeError('filter', colId, [], 'dateTime', value);
    }
    return timestamp;
}

function isValidCalendarDate(year: number, month: number, day: number): boolean {
    if (month < 1 || month > 12 || day < 1) return false;
    const daysInMonth = [31, isLeapYear(year) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    return day <= daysInMonth[month - 1];
}

function isLeapYear(year: number): boolean {
    return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
}

function isValidDate(value: unknown): value is Date {
    return value instanceof Date && Number.isFinite(value.getTime());
}

function createTypeError(
    operation: 'sort' | 'filter',
    colId: string,
    sourceIndices: readonly number[],
    expectedType: string,
    value: unknown,
): GridValueError {
    const actualType = value instanceof Date ? 'invalid Date' : typeof value;
    return new GridValueError(
        operation,
        colId,
        sourceIndices,
        `expected ${expectedType}, received ${actualType}`,
    );
}
