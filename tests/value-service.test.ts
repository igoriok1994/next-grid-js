import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type {
    CellDataType,
    ColumnDef,
    ComparatorParams,
    QuickFilterTextGetterParams,
    ValueFormatterParams,
    ValueGetterParams,
} from '../src/types.ts';
import { ColumnModel } from '../src/model/ColumnModel.ts';
import type { NormalizedColumn } from '../src/model/ColumnModel.ts';
import { GridValueError, ValueService } from '../src/model/ValueService.ts';

interface ValueRow {
    value: unknown;
    label: string;
}

function createColumn(cellDataType: CellDataType = 'auto'): Readonly<NormalizedColumn<ValueRow>> {
    return new ColumnModel<ValueRow>([
        { key: 'value', colId: 'test', cellDataType },
    ]).getColumns()[0];
}

describe('ValueService', () => {
    test('formats primitive strings without a Date brand lookup', () => {
        const service = new ValueService<ValueRow>();
        const column = createColumn();
        const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'Date')!;
        const nativeDate = Date;
        let reads = 0;
        Object.defineProperty(globalThis, 'Date', {
            configurable: true,
            get: (): DateConstructor => {
                reads++;
                return nativeDate;
            },
        });
        let result: string;
        try {
            result = service.formatValue(column, { value: 'Alpha', label: '' }, 0);
        } finally {
            Object.defineProperty(globalThis, 'Date', descriptor);
        }
        assert.equal(result, 'Alpha');
        assert.equal(reads, 0);
    });

    test('quick filter skips auto-type validation but retains typed error context', () => {
        const service = new ValueService<ValueRow>();
        const validate = Reflect.get(service, 'assertCellValue') as (...args: unknown[]) => void;
        let calls = 0;
        Reflect.set(service, 'assertCellValue', (...args: unknown[]): void => {
            calls++;
            Reflect.apply(validate, service, args);
        });
        assert.equal(
            service.getQuickFilterText(createColumn(), { value: 'Alpha', label: '' }, 0),
            'Alpha',
        );
        assert.equal(calls, 0);
        assert.throws(
            () =>
                service.getQuickFilterText(
                    createColumn('number'),
                    { value: 'wrong', label: '' },
                    9,
                ),
            (error: unknown): boolean => {
                assert.ok(error instanceof GridValueError);
                assert.equal(error.operation, 'filter');
                assert.deepEqual(error.sourceIndices, [9]);
                return true;
            },
        );
        assert.equal(calls, 1);
    });

    test('keyed accessor failures receive the same getter context as explicit callbacks', () => {
        const cause = new Error('key access refused');
        const data: ValueRow = {
            get value(): unknown {
                throw cause;
            },
            label: 'bad',
        };
        const column = createColumn();
        assert.throws(
            () => new ValueService<ValueRow>().formatValue(column, data, 7),
            (error: unknown): boolean => {
                assert.ok(error instanceof GridValueError);
                assert.equal(error.operation, 'valueGetter');
                assert.equal(error.colId, 'test');
                assert.deepEqual(error.sourceIndices, [7]);
                assert.equal(error.originalError, cause);
                return true;
            },
        );
    });
    test('normalizes immutable column value capabilities', () => {
        const comparator = (): number => 0;
        const model = new ColumnModel<ValueRow>([
            { key: 'value' },
            {
                key: 'value',
                colId: 'amount',
                cellDataType: 'number',
                isSortable: true,
                isFilterable: true,
                comparator,
            },
        ]);

        assert.equal(model.getColumns()[0].cellDataType, 'auto');
        assert.equal(model.getColumns()[0].valueVersion, 0);
        assert.equal(model.getColumns()[1].cellDataType, 'number');
        assert.equal(model.getColumns()[1].comparator, comparator);
        assert.ok(Object.isFrozen(model.getColumns()));
        assert.ok(Object.isFrozen(model.getColumns()[1]));

        assert.throws(
            () =>
                new ColumnModel<ValueRow>([
                    { key: 'value', cellDataType: 'currency' as CellDataType },
                ]),
            /unsupported cellDataType/,
        );
        assert.throws(
            () =>
                new ColumnModel<ValueRow>([
                    { key: 'value', isSortable: 'yes' as unknown as boolean },
                ]),
            /isSortable must be a boolean/,
        );
        for (const callbackName of [
            'valueGetter',
            'formatter',
            'comparator',
            'quickFilterTextGetter',
            'editor',
        ] as const) {
            assert.throws(
                () =>
                    new ColumnModel<ValueRow>([
                        {
                            key: 'value',
                            [callbackName]: 'invalid',
                        } as unknown as ColumnDef<ValueRow>,
                    ]),
                new RegExp(`${callbackName} must be a function`),
            );
        }
    });

    test('uses parameter objects for value, format, and quick-filter callbacks', () => {
        const row: ValueRow = { value: 7, label: 'Seven' };
        let getterParams: ValueGetterParams<ValueRow> | undefined;
        let formatterParams: ValueFormatterParams<ValueRow> | undefined;
        let quickFilterParams: QuickFilterTextGetterParams<ValueRow> | undefined;
        const column = new ColumnModel<ValueRow>([
            {
                key: 'value',
                colId: 'display',
                cellDataType: 'number',
                valueGetter: (params): unknown => {
                    getterParams = params;
                    return params.data.value;
                },
                formatter: (params): string => {
                    formatterParams = params;
                    return `#${String(params.value)}`;
                },
                quickFilterTextGetter: (params): string => {
                    quickFilterParams = params;
                    return `${params.formattedValue} ${params.data.label}`;
                },
            },
        ]).getColumns()[0];
        const service = new ValueService<ValueRow>();

        assert.equal(service.getQuickFilterText(column, row, 4), '#7 Seven');
        assert.deepEqual(getterParams, { data: row, colId: 'display' });
        assert.deepEqual(formatterParams, { value: 7, data: row, colId: 'display' });
        assert.deepEqual(quickFilterParams, {
            value: 7,
            data: row,
            colId: 'display',
            formattedValue: '#7',
        });

        const defaultQuickFilterColumn = new ColumnModel<ValueRow>([
            {
                key: 'value',
                formatter: ({ value }): string => `formatted:${String(value)}`,
            },
        ]).getColumns()[0];
        assert.equal(service.getQuickFilterText(defaultQuickFilterColumn, row, 4), 'formatted:7');
    });

    test('formats blanks and dates deterministically', () => {
        const service = new ValueService<ValueRow>();
        const date = new Date('2026-09-25T10:11:12.345Z');

        assert.equal(
            service.formatValue(createColumn('date'), { value: date, label: '' }, 0),
            '2026-09-25',
        );
        assert.equal(
            service.formatValue(createColumn('dateTime'), { value: date, label: '' }, 0),
            '2026-09-25T10:11:12.345Z',
        );
        assert.equal(service.formatValue(createColumn(), { value: null, label: '' }, 0), '');
    });

    test('compares built-in values with nulls last in both directions', () => {
        const service = new ValueService<ValueRow>();
        const numberColumn = createColumn('number');
        const row = (value: unknown): ValueRow => ({ value, label: '' });

        assert.ok(service.compareRows(numberColumn, row(2), row(10), 0, 1, 'asc') < 0);
        assert.ok(service.compareRows(numberColumn, row(2), row(10), 0, 1, 'desc') > 0);
        assert.ok(service.compareRows(numberColumn, row(null), row(10), 0, 1, 'asc') > 0);
        assert.ok(service.compareRows(numberColumn, row(null), row(10), 0, 1, 'desc') > 0);
        assert.equal(service.compareRows(numberColumn, row(null), row(undefined), 0, 1, 'asc'), 0);

        assert.ok(
            service.compareRows(createColumn('boolean'), row(false), row(true), 0, 1, 'asc') < 0,
        );
        assert.ok(service.compareRows(createColumn('text'), row('Z'), row('a'), 0, 1, 'asc') < 0);
        assert.ok(
            service.compareRows(
                createColumn('dateTime'),
                row(new Date('2026-01-01T00:00:00Z')),
                row(new Date('2026-01-02T00:00:00Z')),
                0,
                1,
                'asc',
            ) < 0,
        );
        assert.ok(service.compareRows(createColumn(), row('10'), row(2), 0, 1, 'asc') < 0);
    });

    test('keeps direction, null placement, and stable ties outside custom comparators', () => {
        const service = new ValueService<ValueRow>();
        const calls: ComparatorParams<ValueRow>[] = [];
        const column = new ColumnModel<ValueRow>([
            {
                key: 'value',
                cellDataType: 'number',
                comparator: (params): number => {
                    calls.push(params);
                    return Number(params.valueA) - Number(params.valueB);
                },
            },
        ]).getColumns()[0];
        const low: ValueRow = { value: 2, label: 'low' };
        const high: ValueRow = { value: 10, label: 'high' };

        assert.ok(service.compareRows(column, low, high, 3, 8, 'desc') > 0);
        assert.deepEqual(calls, [
            {
                valueA: 2,
                valueB: 10,
                dataA: low,
                dataB: high,
                colId: 'value',
            },
        ]);
        assert.equal(service.compareRows(column, low, low, 3, 4, 'asc'), 0);
        assert.ok(service.compareRows(column, { value: null, label: '' }, high, 1, 8, 'desc') > 0);
        assert.equal(calls.length, 2);
    });

    test('rejects coercion and wraps callback failures with value context', () => {
        const service = new ValueService<ValueRow>();
        const numberColumn = createColumn('number');

        assert.throws(
            () =>
                service.compareRows(
                    numberColumn,
                    { value: '42', label: '' },
                    { value: 10, label: '' },
                    5,
                    9,
                    'asc',
                ),
            (error: unknown) =>
                error instanceof GridValueError &&
                error.operation === 'sort' &&
                error.colId === 'test' &&
                error.sourceIndices.join(',') === '5,9',
        );

        const getterColumn = new ColumnModel<ValueRow>([
            {
                key: 'value',
                colId: 'broken',
                valueGetter: (): never => {
                    throw new Error('getter exploded');
                },
            },
        ]).getColumns()[0];
        assert.throws(
            () => service.formatValue(getterColumn, { value: 1, label: '' }, 12),
            /Column "broken" valueGetter failed at source row 12: getter exploded/,
        );

        const invalidFormatter = new ColumnModel<ValueRow>([
            {
                key: 'value',
                formatter: (() => 42) as unknown as (
                    params: ValueFormatterParams<ValueRow>,
                ) => string,
            },
        ]).getColumns()[0];
        assert.throws(
            () => service.formatValue(invalidFormatter, { value: 1, label: '' }, 2),
            /formatter must return a string/,
        );

        const invalidComparator = new ColumnModel<ValueRow>([
            {
                key: 'value',
                cellDataType: 'number',
                comparator: (): number => Number.POSITIVE_INFINITY,
            },
        ]).getColumns()[0];
        assert.throws(
            () =>
                service.compareRows(
                    invalidComparator,
                    { value: 1, label: '' },
                    { value: 2, label: '' },
                    2,
                    3,
                    'asc',
                ),
            /comparator must return a finite number/,
        );
    });

    test('normalizes filter values without implicit conversion', () => {
        const service = new ValueService<ValueRow>();

        assert.equal(service.normalizeFilterValue(createColumn('number'), 12.5), 12.5);
        assert.equal(
            service.normalizeFilterValue(createColumn('date'), '2024-02-29'),
            Date.parse('2024-02-29T00:00:00.000Z'),
        );
        assert.equal(
            service.normalizeFilterValue(createColumn('dateTime'), '2026-09-25T10:11:12Z'),
            Date.parse('2026-09-25T10:11:12Z'),
        );
        assert.throws(
            () => service.normalizeFilterValue(createColumn('number'), '12'),
            /expected number, received string/,
        );
        assert.throws(
            () => service.normalizeFilterValue(createColumn('date'), '2025-02-29'),
            /expected date, received string/,
        );
        assert.throws(
            () => service.normalizeFilterValue(createColumn('dateTime'), '2026-09-25'),
            /expected dateTime, received string/,
        );
        for (const invalidDateTime of [
            '2025-02-29T10:00:00Z',
            '2025-04-31T10:00:00Z',
            '2025-01-01T24:00:00Z',
            '2025-01-01T10:60:00Z',
            '2025-01-01T10:00:60Z',
            '2025-01-01T10:00:00+24:00',
        ]) {
            assert.throws(
                () => service.normalizeFilterValue(createColumn('dateTime'), invalidDateTime),
                /expected dateTime, received string/,
            );
        }
    });
});
