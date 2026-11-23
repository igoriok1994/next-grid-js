import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
    assertFilterModelCompatible,
    createClientFilterMapping,
} from '../src/data/client/ClientSideFilter.ts';
import { createClientDataView } from '../src/data/client/ClientDataPipeline.ts';
import { ColumnModel } from '../src/model/ColumnModel.ts';
import { ClientSideRowModel } from '../src/model/RowModel.ts';
import { GridValueError, ValueService } from '../src/model/ValueService.ts';
import type {
    ColumnDef,
    ColumnFilterModel,
    FilterModel,
    FilterPredicateParams,
} from '../src/types.ts';

function getMapping<T extends object>(
    rows: readonly T[],
    columnDefs: readonly ColumnDef<T>[],
    filters: FilterModel = {},
    quickFilter = '',
): number[] | null {
    const rowModel = new ClientSideRowModel(rows);
    const columnModel = new ColumnModel(columnDefs);
    const mapping = createClientFilterMapping(
        rowModel,
        columnModel,
        new ValueService<T>(),
        filters,
        quickFilter,
    );
    return mapping === null ? null : Array.from(mapping);
}

interface TextRow {
    value: string | null | undefined;
}

const textRows: readonly TextRow[] = [
    { value: 'Alpha' },
    { value: 'alphabet' },
    { value: 'beta' },
    { value: '' },
    { value: '  \t ' },
    { value: null },
    { value: undefined },
];
const textColumns: readonly ColumnDef<TextRow>[] = [
    { key: 'value', cellDataType: 'text', isFilterable: true },
];

describe('Client-side column filters', () => {
    test('evaluates every text operator case-insensitively and excludes blanks from negatives', () => {
        const cases: readonly [ColumnFilterModel, readonly number[]][] = [
            [{ type: 'text', operator: 'contains', value: 'ALP' }, [0, 1]],
            [{ type: 'text', operator: 'notContains', value: 'alp' }, [2]],
            [{ type: 'text', operator: 'equals', value: 'alpha' }, [0]],
            [{ type: 'text', operator: 'notEqual', value: 'Alpha' }, [1, 2]],
            [{ type: 'text', operator: 'startsWith', value: 'ALP' }, [0, 1]],
            [{ type: 'text', operator: 'endsWith', value: 'TA' }, [2]],
            [{ type: 'text', operator: 'blank' }, [3, 4, 5, 6]],
            [{ type: 'text', operator: 'notBlank' }, [0, 1, 2]],
        ];

        for (const [model, expected] of cases) {
            assert.deepEqual(
                getMapping(textRows, textColumns, { value: model }),
                expected,
                `${model.type}:${model.operator}`,
            );
        }
    });

    test('evaluates every comparable operator for numbers, UTC dates, and date-times', () => {
        interface ComparableRow {
            number: number | null;
            date: Date | null;
            dateTime: Date | null;
        }
        const rows: readonly ComparableRow[] = [
            {
                number: 1,
                date: new Date('2026-09-01T23:59:59Z'),
                dateTime: new Date('2026-09-01T01:00:00Z'),
            },
            {
                number: 2,
                date: new Date('2026-09-02T12:00:00Z'),
                dateTime: new Date('2026-09-02T01:00:00Z'),
            },
            {
                number: 3,
                date: new Date('2026-09-03T00:00:00Z'),
                dateTime: new Date('2026-09-03T01:00:00Z'),
            },
            { number: null, date: null, dateTime: null },
        ];
        const columns: readonly ColumnDef<ComparableRow>[] = [
            { key: 'number', cellDataType: 'number', isFilterable: true },
            { key: 'date', cellDataType: 'date', isFilterable: true },
            { key: 'dateTime', cellDataType: 'dateTime', isFilterable: true },
        ];
        const cases = [
            ['equals', [1]],
            ['notEqual', [0, 2]],
            ['lessThan', [0]],
            ['lessThanOrEqual', [0, 1]],
            ['greaterThan', [2]],
            ['greaterThanOrEqual', [1, 2]],
            ['inRange', [0, 1]],
            ['blank', [3]],
            ['notBlank', [0, 1, 2]],
        ] as const;

        for (const [operator, expected] of cases) {
            const numberModel: ColumnFilterModel =
                operator === 'inRange'
                    ? { type: 'number', operator, value: 1, valueTo: 2 }
                    : operator === 'blank' || operator === 'notBlank'
                      ? { type: 'number', operator }
                      : { type: 'number', operator, value: 2 };
            const dateModel: ColumnFilterModel =
                operator === 'inRange'
                    ? { type: 'date', operator, value: '2026-09-01', valueTo: '2026-09-02' }
                    : operator === 'blank' || operator === 'notBlank'
                      ? { type: 'date', operator }
                      : { type: 'date', operator, value: '2026-09-02' };
            const dateTimeModel: ColumnFilterModel =
                operator === 'inRange'
                    ? {
                          type: 'dateTime',
                          operator,
                          value: '2026-09-01T01:00:00Z',
                          valueTo: '2026-09-02T01:00:00Z',
                      }
                    : operator === 'blank' || operator === 'notBlank'
                      ? { type: 'dateTime', operator }
                      : { type: 'dateTime', operator, value: '2026-09-02T01:00:00Z' };

            assert.deepEqual(getMapping(rows, columns, { number: numberModel }), expected);
            assert.deepEqual(getMapping(rows, columns, { date: dateModel }), expected);
            assert.deepEqual(getMapping(rows, columns, { dateTime: dateTimeModel }), expected);
        }
    });

    test('evaluates boolean equality and distinguishes false from blank', () => {
        interface BooleanRow {
            active: boolean | null;
        }
        const rows: readonly BooleanRow[] = [{ active: false }, { active: true }, { active: null }];
        const columns: readonly ColumnDef<BooleanRow>[] = [
            { key: 'active', cellDataType: 'boolean', isFilterable: true },
        ];

        assert.deepEqual(
            getMapping(rows, columns, {
                active: { type: 'boolean', operator: 'equals', value: false },
            }),
            [0],
        );
        assert.deepEqual(
            getMapping(rows, columns, {
                active: { type: 'boolean', operator: 'blank' },
            }),
            [2],
        );
        assert.deepEqual(
            getMapping(rows, columns, {
                active: { type: 'boolean', operator: 'notBlank' },
            }),
            [0, 1],
        );
    });

    test('combines columns with AND and compound conditions with their declared operator', () => {
        interface CombinedRow {
            name: string;
            score: number;
        }
        const rows: readonly CombinedRow[] = [
            { name: 'Alpha', score: 1 },
            { name: 'Alpha', score: 3 },
            { name: 'Beta', score: 4 },
            { name: 'Gamma', score: 5 },
        ];
        const columns: readonly ColumnDef<CombinedRow>[] = [
            { key: 'name', cellDataType: 'text', isFilterable: true },
            { key: 'score', cellDataType: 'number', isFilterable: true },
        ];

        assert.deepEqual(
            getMapping(rows, columns, {
                name: { type: 'text', operator: 'contains', value: 'a' },
                score: {
                    type: 'compound',
                    operator: 'and',
                    conditions: [
                        { type: 'number', operator: 'greaterThan', value: 1 },
                        { type: 'number', operator: 'lessThan', value: 5 },
                    ],
                },
            }),
            [1, 2],
        );
        assert.deepEqual(
            getMapping(rows, columns, {
                score: {
                    type: 'compound',
                    operator: 'or',
                    conditions: [
                        { type: 'number', operator: 'lessThan', value: 2 },
                        { type: 'number', operator: 'greaterThan', value: 4 },
                    ],
                },
            }),
            [0, 3],
        );
    });

    test('validates filter capability, model compatibility, and normalized ranges', () => {
        interface ValidationRow {
            value: string;
            other: number;
        }
        const rows: readonly ValidationRow[] = [{ value: 'x', other: 1 }];
        const columnModel = new ColumnModel<ValidationRow>([
            { key: 'value', cellDataType: 'text', isFilterable: true },
            { key: 'other', cellDataType: 'number' },
        ]);

        assert.throws(
            () =>
                assertFilterModelCompatible(columnModel, {
                    missing: { type: 'text', operator: 'equals', value: 'x' },
                }),
            /Unknown filter column "missing"/,
        );
        assert.throws(
            () =>
                assertFilterModelCompatible(columnModel, {
                    other: { type: 'number', operator: 'equals', value: 1 },
                }),
            /Column "other" is not filterable/,
        );
        assert.throws(
            () =>
                assertFilterModelCompatible(columnModel, {
                    value: { type: 'number', operator: 'equals', value: 1 },
                }),
            /requires a text filter model/,
        );
        assert.throws(
            () =>
                getMapping(rows, [{ key: 'value', cellDataType: 'date', isFilterable: true }], {
                    value: {
                        type: 'date',
                        operator: 'inRange',
                        value: '2026-09-03',
                        valueTo: '2026-09-02',
                    },
                }),
            /lower bound must not exceed valueTo/,
        );
        for (const invalidDate of ['2025-02-29', '2025-04-31']) {
            assert.throws(
                () =>
                    getMapping(rows, [{ key: 'value', cellDataType: 'date', isFilterable: true }], {
                        value: { type: 'date', operator: 'equals', value: invalidDate },
                    }),
                /expected date/,
            );
        }
        for (const invalidDateTime of [
            '2026-09-25',
            '2025-02-29T10:00:00Z',
            '2025-04-31T10:00:00Z',
            '2025-01-01T24:00:00Z',
            '2025-01-01T10:60:00Z',
            '2025-01-01T10:00:60Z',
            '2025-01-01T10:00:00+24:00',
        ]) {
            assert.throws(
                () =>
                    getMapping(
                        rows,
                        [{ key: 'value', cellDataType: 'dateTime', isFilterable: true }],
                        {
                            value: {
                                type: 'dateTime',
                                operator: 'equals',
                                value: invalidDateTime,
                            },
                        },
                    ),
                /expected dateTime/,
            );
        }
        assert.doesNotThrow(() =>
            getMapping(
                [{ value: new Date('2024-02-29T12:00:00Z') }],
                [{ key: 'value', cellDataType: 'date', isFilterable: true }],
                {
                    value: { type: 'date', operator: 'equals', value: '2024-02-29' },
                },
            ),
        );
        for (const validDateTime of ['2026-09-25T10:11:12Z', '2026-09-25T12:11:12+02:00']) {
            assert.doesNotThrow(() =>
                getMapping(
                    [
                        {
                            value: new Date('2026-09-25T10:11:12Z'),
                        },
                    ],
                    [{ key: 'value', cellDataType: 'dateTime', isFilterable: true }],
                    {
                        value: { type: 'dateTime', operator: 'equals', value: validDateTime },
                    },
                ),
            );
        }
        assert.throws(
            () =>
                getMapping(rows, [{ key: 'value', cellDataType: 'dateTime', isFilterable: true }], {
                    value: {
                        type: 'dateTime',
                        operator: 'equals',
                        value: '2026-09-02',
                    },
                }),
            /expected dateTime/,
        );
        assert.throws(
            () =>
                getMapping(rows, [{ key: 'value', cellDataType: 'dateTime', isFilterable: true }], {
                    value: {
                        type: 'dateTime',
                        operator: 'inRange',
                        value: '2026-01-01T01:00:00+02:00',
                        valueTo: '2025-12-31T22:30:00Z',
                    },
                }),
            /lower bound must not exceed valueTo/,
        );
    });

    test('validates nonblank auto values against the active model but treats whitespace as blank', () => {
        interface AutoRow {
            mixed: unknown;
        }
        const columns: readonly ColumnDef<AutoRow>[] = [
            { key: 'mixed', cellDataType: 'auto', isFilterable: true },
        ];

        assert.deepEqual(
            getMapping([{ mixed: ' \t ' }, { mixed: 2 }], columns, {
                mixed: { type: 'number', operator: 'blank' },
            }),
            [0],
        );
        assert.throws(
            () =>
                getMapping([{ mixed: 2 }, { mixed: '2' }], columns, {
                    mixed: { type: 'number', operator: 'greaterThan', value: 0 },
                }),
            (error: unknown) =>
                error instanceof GridValueError &&
                error.operation === 'filter' &&
                error.sourceIndices[0] === 1,
        );
    });
});

describe('Custom filter predicates', () => {
    test('replace built-in evaluation and receive complete immutable context', () => {
        interface PredicateRow {
            score: number;
        }
        const rows: readonly PredicateRow[] = [{ score: 1 }, { score: 2 }, { score: 3 }];
        let threshold = 2;
        const seen: FilterPredicateParams<PredicateRow>[] = [];
        const model = Object.freeze<ColumnFilterModel>({
            type: 'number',
            operator: 'greaterThan',
            value: 999,
        });
        const columns: readonly ColumnDef<PredicateRow>[] = [
            {
                key: 'score',
                cellDataType: 'text',
                isFilterable: true,
                filterPredicate: (params): boolean => {
                    seen.push(params);
                    return params.data.score >= threshold;
                },
            },
        ];

        assert.deepEqual(getMapping(rows, columns, { score: model }), [1, 2]);
        threshold = 3;
        assert.deepEqual(getMapping(rows, columns, { score: model }), [2]);
        assert.equal(seen[0].value, 1);
        assert.equal(seen[0].data, rows[0]);
        assert.equal(seen[0].colId, 'score');
        assert.equal(seen[0].sourceIndex, 0);
        assert.equal(seen[0].model, model);
        assert.ok(Object.isFrozen(seen[0].model));
    });

    test('wrap thrown and non-boolean predicate results as contextual filter errors', () => {
        interface PredicateRow {
            score: number;
        }
        const rows: readonly PredicateRow[] = [{ score: 1 }];
        const model: FilterModel = {
            score: { type: 'number', operator: 'equals', value: 1 },
        };

        assert.throws(
            () =>
                getMapping(
                    rows,
                    [
                        {
                            key: 'score',
                            isFilterable: true,
                            filterPredicate: (): boolean => {
                                throw new Error('predicate exploded');
                            },
                        },
                    ],
                    model,
                ),
            (error: unknown) =>
                error instanceof GridValueError &&
                error.operation === 'filter' &&
                error.colId === 'score' &&
                error.sourceIndices[0] === 0 &&
                error.message.includes('predicate exploded'),
        );
        assert.throws(
            () =>
                getMapping(
                    rows,
                    [
                        {
                            key: 'score',
                            isFilterable: true,
                            filterPredicate: (() => 'yes') as unknown as (
                                params: FilterPredicateParams<PredicateRow>,
                            ) => boolean,
                        },
                    ],
                    model,
                ),
            /filterPredicate must return a boolean/,
        );
    });
});

describe('Client-side quick filter', () => {
    test('does not allocate a token reuse buffer for a single quick-filter token', () => {
        const rows = new ClientSideRowModel([{ value: 'Alpha' }, { value: 'Beta' }]);
        const columns = new ColumnModel([{ key: 'value', isFilterable: true }]);
        const values = new ValueService<{ value: string }>();
        const TypedArray = Uint32Array;
        const size: number[] = [];
        globalThis.Uint32Array = new Proxy(TypedArray, {
            construct(target, args): Uint32Array {
                size.push(Number(args[0]));
                return Reflect.construct(target, args) as Uint32Array;
            },
        });
        try {
            assert.deepEqual(
                Array.from(createClientFilterMapping(rows, columns, values, {}, 'ALPHA')!),
                [0],
            );
        } finally {
            globalThis.Uint32Array = TypedArray;
        }
        assert.deepEqual(size, [2]); // Source mapping, not per-column token scratch.
    });

    test('allocates no per-column scratch for a single token across several filterable columns', () => {
        const rows = new ClientSideRowModel([
            { value: 'Alpha', other: 'x' },
            { value: 'Beta', other: 'alpha-two' },
            { value: 'Gamma', other: 'y' },
        ]);
        const columns = new ColumnModel([
            { key: 'value', isFilterable: true },
            { key: 'other', isFilterable: true },
        ]);
        const values = new ValueService<{ value: string; other: string }>();
        const TypedArray = Uint32Array;
        const size: number[] = [];
        globalThis.Uint32Array = new Proxy(TypedArray, {
            construct(target, args): Uint32Array {
                size.push(Number(args[0]));
                return Reflect.construct(target, args) as Uint32Array;
            },
        });
        try {
            assert.deepEqual(
                Array.from(createClientFilterMapping(rows, columns, values, {}, 'ALPHA')!),
                [0, 1],
            );
        } finally {
            globalThis.Uint32Array = TypedArray;
        }
        assert.deepEqual(size, [3]);
    });

    test('does not invoke an empty column-filter predicate for every source row', () => {
        const rows = new ClientSideRowModel([{ value: 'Alpha' }, { value: 'Beta' }]);
        const columns = new ColumnModel([{ key: 'value', isFilterable: true }]);
        const values = new ValueService<{ value: string }>();
        const every = Array.prototype.every;
        let emptyCalls = 0;
        Reflect.set(
            Array.prototype,
            'every',
            function (this: unknown[], ...args: unknown[]): boolean {
                if (this.length === 0) emptyCalls++;
                return Reflect.apply(every, this, args) as boolean;
            },
        );
        let result: Uint32Array | null;
        try {
            result = createClientFilterMapping(rows, columns, values, {}, 'alpha');
        } finally {
            Array.prototype.every = every;
        }
        assert.deepEqual(Array.from(result!), [0]);
        assert.equal(emptyCalls, 0);
    });

    interface QuickRow {
        name: string;
        code: string;
        alias: string;
        hidden: string;
    }

    const rows: readonly QuickRow[] = [
        { name: 'Alpha', code: 'x-1', alias: 'first', hidden: 'secret' },
        { name: 'Beta', code: 'x-2', alias: 'second', hidden: 'alpha' },
    ];
    const columns: readonly ColumnDef<QuickRow>[] = [
        { key: 'name', cellDataType: 'text', isFilterable: true },
        {
            key: 'code',
            cellDataType: 'text',
            isFilterable: true,
            formatter: ({ value }): string => `CODE:${String(value)}`,
        },
        {
            key: 'alias',
            cellDataType: 'text',
            isFilterable: true,
            quickFilterTextGetter: ({ value }): string => `search-${String(value)}`,
        },
        { key: 'hidden', cellDataType: 'text' },
    ];

    test('uses token AND, column OR, formatted text, and custom text getters', () => {
        assert.deepEqual(getMapping(rows, columns, {}, 'ALPHA   code:X-1'), [0]);
        assert.deepEqual(getMapping(rows, columns, {}, 'search-second'), [1]);
        assert.deepEqual(getMapping(rows, columns, {}, 'secret'), []);
        assert.equal(getMapping(rows, columns, {}, ' \t '), null);
    });

    test('evaluates columns lazily and reuses text between tokens', () => {
        const countingRows: readonly QuickRow[] = [
            {
                name: 'Alpha',
                code: 'Beta',
                alias: '',
                hidden: '',
            },
        ];
        let nameCalls = 0;
        let codeCalls = 0;
        const countingColumns: readonly ColumnDef<QuickRow>[] = [
            {
                key: 'name',
                isFilterable: true,
                quickFilterTextGetter: ({ value }): string => {
                    nameCalls++;
                    return String(value);
                },
            },
            {
                key: 'code',
                isFilterable: true,
                quickFilterTextGetter: ({ value }): string => {
                    codeCalls++;
                    return String(value);
                },
            },
        ];

        assert.deepEqual(getMapping(countingRows, countingColumns, {}, 'alpha'), [0]);
        assert.equal(nameCalls, 1);
        assert.equal(codeCalls, 0);

        nameCalls = 0;
        codeCalls = 0;
        assert.deepEqual(getMapping(countingRows, countingColumns, {}, 'missing'), []);
        assert.equal(nameCalls, 1);
        assert.equal(codeCalls, 1);

        nameCalls = 0;
        codeCalls = 0;
        assert.deepEqual(getMapping(countingRows, countingColumns, {}, 'alpha beta'), [0]);
        assert.equal(nameCalls, 1);
        assert.equal(codeCalls, 1);
    });

    test('keeps Unicode casing and duplicate-token semantics', () => {
        assert.deepEqual(
            getMapping(
                [{ name: 'Ärger', code: '', alias: '', hidden: '' }],
                columns,
                {},
                'ÄRGER ärger',
            ),
            [0],
        );
    });

    test('returns no matches when tokens exist but no columns are filterable', () => {
        assert.deepEqual(
            getMapping(rows, [{ key: 'name', cellDataType: 'text' }], {}, 'alpha'),
            [],
        );
    });

    test('rewraps value and text callback failures as filter errors', () => {
        assert.throws(
            () =>
                getMapping(
                    rows,
                    [
                        {
                            key: 'name',
                            cellDataType: 'text',
                            isFilterable: true,
                            valueGetter: (): string => {
                                throw new Error('value exploded');
                            },
                        },
                    ],
                    {},
                    'alpha',
                ),
            (error: unknown) =>
                error instanceof GridValueError &&
                error.operation === 'filter' &&
                error.sourceIndices[0] === 0 &&
                error.message.includes('value exploded'),
        );
        assert.throws(
            () =>
                getMapping(
                    rows,
                    [
                        {
                            key: 'name',
                            cellDataType: 'text',
                            isFilterable: true,
                            formatter: (): string => {
                                throw new Error('format exploded');
                            },
                        },
                    ],
                    {},
                    'alpha',
                ),
            (error: unknown) =>
                error instanceof GridValueError &&
                error.operation === 'filter' &&
                error.message.includes('format exploded'),
        );
        assert.throws(
            () =>
                getMapping(
                    rows,
                    [
                        {
                            key: 'name',
                            cellDataType: 'text',
                            isFilterable: true,
                            quickFilterTextGetter: (): string => {
                                throw new Error('quick text exploded');
                            },
                        },
                    ],
                    {},
                    'alpha',
                ),
            (error: unknown) =>
                error instanceof GridValueError &&
                error.operation === 'filter' &&
                error.colId === 'name' &&
                error.sourceIndices[0] === 0 &&
                error.message.includes('quick text exploded'),
        );
    });
});

describe('Client data pipeline', () => {
    interface PipelineRow {
        name: string;
        group: string;
        score: number;
    }

    const rows: readonly PipelineRow[] = [
        { name: 'Alpha', group: 'x', score: 2 },
        { name: 'Beta', group: 'x', score: 1 },
        { name: 'Gamma', group: 'y', score: 1 },
        { name: 'Delta', group: 'x', score: 3 },
    ];
    const columns: readonly ColumnDef<PipelineRow>[] = [
        { key: 'name', cellDataType: 'text', isFilterable: true },
        { key: 'group', cellDataType: 'text', isFilterable: true },
        {
            key: 'score',
            cellDataType: 'number',
            isFilterable: true,
            isSortable: true,
        },
    ];

    function runPipeline(
        filters: FilterModel,
        quickFilter: string,
        sort: readonly { readonly colId: string; readonly direction: 'asc' | 'desc' }[],
    ): Uint32Array | null {
        return createClientDataView(
            new ClientSideRowModel(rows),
            new ColumnModel(columns),
            new ValueService<PipelineRow>(),
            {
                filters,
                quickFilter,
                sort,
                pagination: { enabled: false, page: 0, pageSize: 100 },
            },
        ).view.mapping;
    }

    test('keeps the inactive pipeline allocation-free', () => {
        assert.equal(runPipeline({}, '', []), null);
    });

    test('applies column filters, quick filter, and stable sort in locked order', () => {
        assert.deepEqual(
            Array.from(
                runPipeline(
                    {
                        group: { type: 'text', operator: 'equals', value: 'x' },
                    },
                    '',
                    [],
                ) ?? [],
            ),
            [0, 1, 3],
        );
        assert.deepEqual(
            Array.from(
                runPipeline(
                    {
                        group: { type: 'text', operator: 'equals', value: 'x' },
                    },
                    'ta',
                    [],
                ) ?? [],
            ),
            [1, 3],
        );
        assert.deepEqual(
            Array.from(
                runPipeline(
                    {
                        group: { type: 'text', operator: 'equals', value: 'x' },
                    },
                    'ta',
                    [{ colId: 'score', direction: 'desc' }],
                ) ?? [],
            ),
            [3, 1],
        );
    });

    test('composes the page window after the filtered and sorted mapping', () => {
        const result = createClientDataView(
            new ClientSideRowModel(rows),
            new ColumnModel(columns),
            new ValueService<PipelineRow>(),
            {
                filters: {
                    group: { type: 'text', operator: 'equals', value: 'x' },
                },
                quickFilter: '',
                sort: [{ colId: 'score', direction: 'desc' }],
                pagination: { enabled: true, page: 1, pageSize: 2 },
            },
        );

        assert.deepEqual(Array.from(result.view.mapping ?? []), [3, 0, 1]);
        assert.deepEqual(result.pagination, {
            enabled: true,
            page: 1,
            pageSize: 2,
        });
        assert.equal(result.view.totalRowCount, 3);
        assert.equal(result.view.windowStart, 2);
        assert.equal(result.view.windowLength, 1);
    });

    test('distinguishes identity candidates, empty mappings, and retained sorting', () => {
        const identity = runPipeline(
            {
                score: { type: 'number', operator: 'greaterThanOrEqual', value: 1 },
            },
            '',
            [],
        );
        assert.deepEqual(Array.from(identity ?? []), [0, 1, 2, 3]);
        const rowModel = new ClientSideRowModel(rows);
        assert.equal(
            rowModel.commitDisplayView(
                {
                    mapping: identity,
                    totalRowCount: rows.length,
                    windowStart: 0,
                    windowLength: rows.length,
                },
                1,
            ),
            false,
        );
        assert.equal(rowModel.isIdentityMapping(), true);

        const empty = runPipeline(
            {
                score: { type: 'number', operator: 'greaterThan', value: 99 },
            },
            '',
            [],
        );
        assert.ok(empty instanceof Uint32Array);
        assert.equal(empty.length, 0);

        assert.deepEqual(
            Array.from(runPipeline({}, '', [{ colId: 'score', direction: 'asc' }]) ?? []),
            [1, 2, 0, 3],
        );
    });
});
