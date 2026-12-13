import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type {
    ColumnDef,
    FilterPredicateParams,
    GridEventMap,
    GridOptions,
    LegacyGridStatePatch as GridStatePatch,
    SimpleColumnFilterModel,
} from '../src/types.ts';
import { ColumnModel } from '../src/model/ColumnModel.ts';
import { GridEventService } from '../src/grid/GridEventService.ts';
import { normalizeGridOptions } from '../src/grid/GridOptionsModel.ts';
import { assertRowHeightInBounds, resolveRowHeight } from '../src/grid/RowHeightResolution.ts';
import { normalizeClipboard } from '../src/modules/clipboard/ClipboardModule.ts';
import { GridStateModel } from '../src/grid/GridStateModel.ts';
import { phase8StateSnapshot } from '../src/grid/GridStateV5.ts';

interface TestRow {
    id: number;
    name: string;
}

function createStateModel(initialState?: Readonly<GridStatePatch>): GridStateModel {
    const columns = new Set(['id', 'displayName']);
    return new GridStateModel(initialState, (colId) => columns.has(colId));
}

function createEventBase(): Omit<
    GridEventMap['modelUpdated'],
    'type' | 'rowCount' | 'totalRowCount'
> {
    const state = createStateModel().getSnapshot();
    return {
        source: 'api' as const,
        state: Object.freeze({
            ...state,
            version: 5,
            ...phase8StateSnapshot(),
            hierarchy: Object.freeze({ mode: 'flat' }),
            columns: Object.freeze({ version: 1, columns: [] }),
            selection: Object.freeze({
                version: 1,
                rowIdentity: Object.freeze({ kind: 'stable' }),
                rowIds: [],
                ranges: [],
            }),
        }),
        transactionVersion: 1,
        modelVersion: 1,
        layoutVersion: 0,
        focusVersion: 0,
        selectionVersion: 0,
    };
}

function createForeignRealmContainer(): HTMLElement {
    class ForeignHTMLElement {}
    const container = new ForeignHTMLElement();
    Object.defineProperty(container, 'ownerDocument', {
        value: { defaultView: { HTMLElement: ForeignHTMLElement } },
    });
    return container as unknown as HTMLElement;
}

describe('Grid options normalization', () => {
    test('defaults the reorder handle and rejects unsupported visibility modes', () => {
        const base = { container: createForeignRealmContainer(), columnDefs: [] };
        assert.equal(normalizeGridOptions(base).reorderHandle, 'always');
        assert.equal(
            normalizeGridOptions({ ...base, reorderHandle: 'hover' }).reorderHandle,
            'hover',
        );
        for (const value of ['never', true, null]) {
            assert.throws(
                () => normalizeGridOptions({ ...base, reorderHandle: value as never }),
                /Grid reorderHandle must be always or hover/,
            );
        }
    });

    test('detail prototype validates renderer options before ownership setup', () => {
        const base = {
            container: createForeignRealmContainer(),
            columnDefs: [],
            rowData: [{ id: 1, name: 'A' }],
            getRowId: (row: TestRow): string => String(row.id),
        };
        const detail = {
            isMaster: (): boolean => true,
            renderer: (): import('../src/types/layout').MountedRowContent<TestRow> => ({
                element: createForeignRealmContainer(),
                destroy: (): void => {},
            }),
            measureHeight: false,
        };
        assert.equal(normalizeGridOptions({ ...base, detail }).detail?.measureHeight, false);
        for (const patch of [
            { measureHeight: 'false' },
            { unknown: true },
            { estimatedHeight: NaN },
        ])
            assert.throws(() =>
                normalizeGridOptions({
                    ...base,
                    detail: { ...detail, ...patch },
                } as unknown as GridOptions<TestRow>),
            );
    });
    test('full-width requires paired callbacks and admits measured selectable client rows', () => {
        const base = {
            container: createForeignRealmContainer(),
            columnDefs: [],
            rowData: [{ id: 1, name: 'A' }],
        };
        const full = {
            getFullWidth: (): boolean => true,
            fullWidthRenderer: (): import('../src/types/layout').MountedRowContent<TestRow> => ({
                element: createForeignRealmContainer(),
                destroy: (): void => {},
            }),
            fullWidthHeight: { estimatedHeight: 120, measureHeight: false },
        };
        assert.equal(normalizeGridOptions({ ...base, ...full }).fullWidthHeight, 120);
        for (const fullWidthHeight of [null, [], { unknown: true }, { measureHeight: 'false' }])
            assert.throws(() =>
                normalizeGridOptions({
                    ...base,
                    ...full,
                    fullWidthHeight,
                } as unknown as GridOptions<TestRow>),
            );
        assert.throws(() => normalizeGridOptions({ ...base, getFullWidth: full.getFullWidth }));
        assert.throws(() =>
            normalizeGridOptions({ ...base, fullWidthRenderer: full.fullWidthRenderer }),
        );
        assert.equal(
            normalizeGridOptions({ ...base, ...full, fullWidthHeight: { measureHeight: true } })
                .fullWidthMeasureHeight,
            true,
        );
        assert.throws(() =>
            normalizeGridOptions({ ...base, ...full, fullWidthHeight: { estimatedHeight: 0 } }),
        );
        assert.doesNotThrow(() =>
            normalizeGridOptions({
                ...base,
                ...full,
                getRowId: (row: TestRow): string => String(row.id),
                cellSelection: { mode: 'range' as const },
            }),
        );
    });
    test('variable heights are opt-in, bounded and currently reject nonclient prototypes', () => {
        const base = {
            container: createForeignRealmContainer(),
            columnDefs: [],
            rowData: [{ id: 1, name: 'A' }],
        };
        assert.equal(normalizeGridOptions(base).variableRowHeights, false);
        const options = { getHeight: (): number => 52 };
        const accepted = normalizeGridOptions({ ...base, variableRowHeights: options });
        assert.ok(Object.isFrozen(accepted.variableRowHeights));
        assert.notEqual(accepted.variableRowHeights, options);
        assert.deepEqual(accepted.rowHeightBounds, { minHeight: 8, maxHeight: 100000 });
        for (const value of [null, true, [], { getHeight: 1 }, { other: true }])
            assert.throws(() =>
                normalizeGridOptions({
                    ...base,
                    variableRowHeights: value,
                } as unknown as GridOptions<TestRow>),
            );
        for (const value of [null, [], { minHeight: 1 }, { maxHeight: 7 }, { minHeight: NaN }])
            assert.throws(() =>
                normalizeGridOptions({
                    ...base,
                    rowHeightBounds: value,
                } as unknown as GridOptions<TestRow>),
            );
        assert.throws(() =>
            normalizeGridOptions({ ...base, rowHeight: 4, variableRowHeights: {} }),
        );
        assert.equal(normalizeGridOptions({ ...base, rowHeight: 4 }).rowHeight, 4);
        assert.notEqual(
            normalizeGridOptions({
                ...base,
                columnDefs: [{ key: 'name' }],
                variableRowHeights: {},
                rowGrouping: { columns: ['name'] },
            }).variableRowHeights,
            false,
        );
    });

    test('row height resolves the option, then the token reader, then the density', () => {
        const base = {
            container: createForeignRealmContainer(),
            columnDefs: [],
            rowData: [{ id: 1, name: 'A' }],
            getRowId: (row: TestRow): string => String(row.id),
        };
        const calls: unknown[][] = [];
        const reader = (...args: unknown[]): number | null => {
            calls.push(args);
            return 36;
        };
        assert.equal(normalizeGridOptions({ ...base, rowHeight: 30 }, reader).rowHeight, 30);
        assert.equal(calls.length, 0);
        const full = {
            getFullWidth: (): boolean => true,
            fullWidthRenderer: (): import('../src/types/layout').MountedRowContent<TestRow> => ({
                element: createForeignRealmContainer(),
                destroy: (): void => {},
            }),
        };
        const resolved = normalizeGridOptions(
            { ...base, ...full, density: 'compact', theme: 'dark' },
            reader,
        );
        assert.equal(resolved.rowHeight, 36);
        assert.equal(resolved.fullWidthHeight, 36);
        assert.deepEqual(calls, [[base.container, 'compact', 'dark']]);
        assert.equal(normalizeGridOptions(base, () => null).rowHeight, 26);
        assert.equal(
            normalizeGridOptions({ ...base, density: 'compact' }, () => null).rowHeight,
            22,
        );
        assert.equal(normalizeGridOptions(base).rowHeight, 26);
    });

    test('a token outside rowHeightBounds falls back to the density height', () => {
        const base = {
            container: createForeignRealmContainer(),
            columnDefs: [],
            rowData: [{ id: 1, name: 'A' }],
            rowHeightBounds: { maxHeight: 30 },
            variableRowHeights: {},
        };
        const reader = (): number => 36;
        assert.equal(normalizeGridOptions(base, reader).rowHeight, 26);
        assert.equal(normalizeGridOptions({ ...base, density: 'compact' }, reader).rowHeight, 22);
        assert.equal(normalizeGridOptions(base, () => 28).rowHeight, 28);
        assert.throws(
            () => normalizeGridOptions({ ...base, rowHeight: 36 }, reader),
            /rowHeight is outside rowHeightBounds/,
        );
    });

    test('clipboard is opt-in with frozen bounded defaults and strict untyped validation', () => {
        assert.equal(normalizeClipboard(undefined), false);
        assert.equal(normalizeClipboard(false), false);
        assert.deepEqual(normalizeClipboard({}), {
            copyMode: 'formatted',
            maxCells: 10_000,
            maxTextLength: 1_048_576,
        });
        const options = { copyMode: 'raw' as const, maxCells: 20, maxTextLength: 50 };
        const normalized = normalizeClipboard(options);
        assert.deepEqual(normalized, options);
        assert.notEqual(normalized, options);
        assert.ok(Object.isFrozen(normalized));
        for (const clipboard of [
            true,
            null,
            [],
            { maxCells: 0 },
            { maxCells: 10001 },
            { maxTextLength: Infinity },
            { maxTextLength: 4194305 },
            { copyMode: null },
            { html: true },
        ])
            assert.throws(
                () => normalizeClipboard(clipboard as unknown as GridOptions<TestRow>['clipboard']),
                /clipboard/i,
            );
    });
    test('menu options are copied/frozen or disabled and reject malformed JS-shaped inputs', () => {
        const base = { container: createForeignRealmContainer(), columnDefs: [] };
        assert.deepEqual(normalizeGridOptions(base).columnMenu, {});
        assert.equal(normalizeGridOptions({ ...base, columnMenu: false }).columnMenu, false);
        const getItems = (): readonly [] => [];
        const option = { getItems };
        const normalized = normalizeGridOptions({ ...base, columnMenu: option });
        assert.deepEqual(normalized.columnMenu, option);
        assert.notEqual(normalized.columnMenu, option);
        assert.ok(Object.isFrozen(normalized.columnMenu));
        const getMenuItems = (): readonly [] => [];
        assert.deepEqual(
            normalizeGridOptions({ ...base, columnMenu: { getMenuItems } }).columnMenu,
            {
                getMenuItems,
            },
        );
        assert.throws(
            () => normalizeGridOptions({ ...base, columnMenu: { getItems, getMenuItems } }),
            /getItems or getMenuItems, not both/,
        );
        for (const value of [
            null,
            true,
            [],
            0,
            { getItems: 1 },
            { getMenuItems: 1 },
            { html: '<b>x</b>' },
        ])
            assert.throws(
                () =>
                    normalizeGridOptions({
                        ...base,
                        columnMenu: value,
                    } as unknown as GridOptions<TestRow>),
                /menu/i,
            );
    });
    test('body menu options are copied/frozen or disabled and reject malformed inputs', () => {
        const base = { container: createForeignRealmContainer(), columnDefs: [] };
        assert.deepEqual(normalizeGridOptions(base).bodyMenu, {});
        assert.equal(normalizeGridOptions({ ...base, bodyMenu: false }).bodyMenu, false);
        const getMenuItems = (): readonly [] => [];
        const option = { getMenuItems };
        const normalized = normalizeGridOptions({ ...base, bodyMenu: option });
        assert.deepEqual(normalized.bodyMenu, option);
        assert.notEqual(normalized.bodyMenu, option);
        assert.ok(Object.isFrozen(normalized.bodyMenu));
        for (const value of [null, true, [], 0, { getMenuItems: 1 }, { getItems: getMenuItems }])
            assert.throws(
                () =>
                    normalizeGridOptions({
                        ...base,
                        bodyMenu: value,
                    } as unknown as GridOptions<TestRow>),
                /bodyMenu/,
            );
    });
    test('normalizes logical direction and minimum center width before DOM work', () => {
        const base = { container: createForeignRealmContainer(), columnDefs: [] };
        assert.equal(normalizeGridOptions(base).direction, 'ltr');
        assert.equal(normalizeGridOptions(base).minCenterWidth, 80);
        assert.equal(
            normalizeGridOptions({ ...base, direction: 'rtl', minCenterWidth: 0 }).direction,
            'rtl',
        );
        for (const value of [-1, Infinity, NaN])
            assert.throws(
                () => normalizeGridOptions({ ...base, minCenterWidth: value }),
                /minCenterWidth/,
            );
        assert.throws(
            () =>
                normalizeGridOptions({
                    ...base,
                    direction: 'other',
                } as unknown as GridOptions<TestRow>),
            /direction/,
        );
    });
    test('rejects invalid required options with descriptive errors', () => {
        assert.throws(
            () => normalizeGridOptions(null as unknown as GridOptions<TestRow>),
            /Grid options must be an object/,
        );
        assert.throws(
            () => normalizeGridOptions(42 as unknown as GridOptions<TestRow>),
            /Grid options must be an object/,
        );
        assert.throws(
            () =>
                normalizeGridOptions({
                    container: null,
                    columnDefs: [],
                } as unknown as GridOptions<TestRow>),
            /Grid options container must be an HTMLElement/,
        );
        assert.throws(
            () =>
                normalizeGridOptions({
                    container: {},
                    columnDefs: [],
                } as unknown as GridOptions<TestRow>),
            /Grid options container must be an HTMLElement/,
        );
        assert.throws(
            () =>
                normalizeGridOptions({
                    container: { ownerDocument: { defaultView: {} } },
                    columnDefs: [],
                } as unknown as GridOptions<TestRow>),
            /Grid options container must be an HTMLElement/,
        );
        assert.throws(
            () =>
                normalizeGridOptions({
                    container: createForeignRealmContainer(),
                    columnDefs: {},
                } as unknown as GridOptions<TestRow>),
            /Grid options columnDefs must be an array/,
        );
    });

    test('accepts a container through its owning realm', () => {
        const container = createForeignRealmContainer();
        const normalized = normalizeGridOptions<TestRow>({
            container,
            columnDefs: [{ key: 'id' }],
        });

        assert.equal(normalized.container, container);
        assert.deepEqual(normalized.columnDefs, [{ key: 'id' }]);
    });
});

describe('Column identity', () => {
    test('uses key by default and accepts explicit IDs for duplicate keys', () => {
        const model = new ColumnModel<TestRow>([
            { key: 'name' },
            { key: 'name', colId: 'displayName', name: 'Display name' },
        ]);

        assert.deepEqual(
            model.getColumns().map(({ key, colId }) => ({ key, colId })),
            [
                { key: 'name', colId: 'name' },
                { key: 'name', colId: 'displayName' },
            ],
        );
        assert.equal(model.getColumnById('displayName')?.name, 'Display name');
        assert.equal(model.hasColumn('missing'), false);
    });

    test('rejects empty and duplicate resolved IDs before rendering', () => {
        assert.throws(
            () => new ColumnModel<TestRow>([{ key: 'id', colId: '   ' }]),
            /non-empty string/,
        );
        assert.throws(
            () => new ColumnModel<TestRow>([{ key: 'id', colId: 42 as unknown as string }]),
            /non-empty string/,
        );
        assert.throws(
            () => new ColumnModel<TestRow>([{ key: 'id' }, { key: 'id' }]),
            /Duplicate column colId "id"/,
        );
    });

    test('normalizes and validates the custom filter predicate contract', () => {
        const filterPredicate = (params: FilterPredicateParams<TestRow>): boolean => {
            return (
                params.value === params.data.name &&
                params.colId === 'displayName' &&
                params.sourceIndex >= 0 &&
                params.model.type === 'text'
            );
        };
        const model = new ColumnModel<TestRow>([
            {
                key: 'name',
                colId: 'displayName',
                isFilterable: true,
                filterPredicate,
            },
        ]);

        assert.equal(model.getColumnById('displayName')?.filterPredicate, filterPredicate);
        assert.throws(
            () =>
                new ColumnModel<TestRow>([
                    {
                        key: 'name',
                        filterPredicate: 42 as unknown as NonNullable<
                            ColumnDef<TestRow>['filterPredicate']
                        >,
                    },
                ]),
            /filterPredicate must be a function/,
        );
    });
});

describe('GridStateModel', () => {
    test('normalizes immutable state and returns detached snapshots', () => {
        const model = createStateModel({
            version: 1,
            sort: [{ colId: 'displayName', direction: 'asc' }],
            filters: {
                id: { type: 'number', operator: 'greaterThan', value: 10 },
            },
            quickFilter: 'active',
            pagination: { enabled: true, page: 2, pageSize: 25 },
        });

        const first = model.getSnapshot();
        const second = model.getSnapshot();
        assert.notEqual(first, second);
        assert.notEqual(first.sort, second.sort);
        assert.ok(Object.isFrozen(first));
        assert.ok(Object.isFrozen(first.sort));
        assert.ok(Object.isFrozen(first.sort[0]));
        assert.ok(Object.isFrozen(first.filters));
        assert.ok(Object.isFrozen(first.filters.id));
        assert.ok(Object.isFrozen(first.pagination));
    });

    test('keeps one frozen committed state while public snapshots stay detached', () => {
        const model = createStateModel({
            version: 1,
            quickFilter: 'active',
        });

        const firstCommitted = model.getCommittedState();
        const secondCommitted = model.getCommittedState();
        const publicSnapshot = model.getSnapshot();

        assert.equal(firstCommitted, secondCommitted);
        assert.notEqual(firstCommitted, publicSnapshot);
        assert.ok(Object.isFrozen(firstCommitted));
        assert.ok(Object.isFrozen(firstCommitted.sort));
        assert.ok(Object.isFrozen(firstCommitted.filters));
        assert.ok(Object.isFrozen(firstCommitted.pagination));

        model.applyPatch({ version: 1, quickFilter: 'next' });
        assert.notEqual(model.getCommittedState(), firstCommitted);
        assert.equal(firstCommitted.quickFilter, 'active');
    });

    test('canonicalizes filter keys with ordinal ordering without localeCompare', () => {
        const originalLocaleCompare = String.prototype.localeCompare;
        String.prototype.localeCompare = (): never => {
            throw new Error('localeCompare must not be used for canonical state');
        };

        try {
            const model = new GridStateModel(
                {
                    version: 1,
                    filters: {
                        z: { type: 'text', operator: 'equals', value: 'last' },
                        A: { type: 'text', operator: 'equals', value: 'first' },
                    },
                },
                (colId) => colId === 'A' || colId === 'z',
            );

            assert.deepEqual(Object.keys(model.getSnapshot().filters), ['A', 'z']);
        } finally {
            String.prototype.localeCompare = originalLocaleCompare;
        }
    });

    test('applies valid patches and reports changed feature groups', () => {
        const model = createStateModel();
        const change = model.applyPatch({
            version: 1,
            sort: [{ colId: 'id', direction: 'desc' }],
            quickFilter: 'needle',
        });

        assert.ok(change);
        assert.equal(change.sortChanged, true);
        assert.equal(change.filterChanged, true);
        assert.equal(change.paginationChanged, false);
        assert.deepEqual(model.getSnapshot().sort, [{ colId: 'id', direction: 'desc' }]);
        assert.equal(model.getSnapshot().quickFilter, 'needle');
        assert.equal(model.applyPatch({ version: 1, quickFilter: 'needle' }), null);
    });

    test('prepares state changes without publishing them before commit', () => {
        const model = createStateModel();
        const before = model.getSnapshot();
        const change = model.preparePatch({
            version: 1,
            sort: [{ colId: 'id', direction: 'asc' }],
        });

        assert.ok(change);
        assert.deepEqual(model.getSnapshot(), before);
        model.commitPrepared(change);
        assert.deepEqual(model.getSnapshot().sort, [{ colId: 'id', direction: 'asc' }]);
    });

    test('rejects invalid patches atomically', () => {
        const model = createStateModel({
            version: 1,
            quickFilter: 'before',
        });
        const before = model.getSnapshot();

        assert.throws(
            () =>
                model.applyPatch({
                    version: 1,
                    sort: [{ colId: 'missing', direction: 'asc' }],
                    quickFilter: 'after',
                }),
            /Unknown sort column/,
        );
        assert.deepEqual(model.getSnapshot(), before);
        assert.throws(
            () =>
                model.applyPatch({
                    version: 1,
                    pagination: { enabled: true, page: -1, pageSize: 25 },
                }),
            /non-negative safe integer/,
        );
        assert.deepEqual(model.getSnapshot(), before);
        assert.throws(
            () =>
                model.applyPatch({
                    version: 1,
                    filters: {
                        id: {
                            type: 'number',
                            operator: 'inRange',
                            value: 1,
                            valueTo: Number.POSITIVE_INFINITY,
                        },
                    },
                }),
            /finite number valueTo/,
        );
        assert.deepEqual(model.getSnapshot(), before);
    });

    test('requires safe pagination integers and accepts custom page sizes', () => {
        const model = createStateModel();
        const before = model.getSnapshot();
        const unsafeInteger = Number.MAX_SAFE_INTEGER + 1;

        assert.throws(
            () =>
                model.applyPatch({
                    version: 1,
                    pagination: { enabled: true, page: unsafeInteger, pageSize: 25 },
                }),
            /non-negative safe integer/,
        );
        assert.throws(
            () =>
                model.applyPatch({
                    version: 1,
                    pagination: { enabled: true, page: 0, pageSize: unsafeInteger },
                }),
            /positive safe integer/,
        );
        for (const page of [-1, 0.5]) {
            assert.throws(
                () =>
                    model.applyPatch({
                        version: 1,
                        pagination: { enabled: true, page, pageSize: 25 },
                    }),
                /non-negative safe integer/,
            );
        }
        for (const pageSize of [-1, 0, 0.5]) {
            assert.throws(
                () =>
                    model.applyPatch({
                        version: 1,
                        pagination: { enabled: true, page: 0, pageSize },
                    }),
                /positive safe integer/,
            );
        }
        assert.throws(
            () =>
                model.applyPatch({
                    version: 1,
                    pagination: {
                        enabled: 'yes',
                        page: 0,
                        pageSize: 25,
                    } as unknown as GridStatePatch['pagination'],
                }),
            /enabled must be a boolean/,
        );
        assert.throws(
            () =>
                model.applyPatch({
                    version: 1,
                    pagination: {
                        enabled: true,
                        page: 0,
                        pageSize: 25,
                        extra: true,
                    } as unknown as GridStatePatch['pagination'],
                }),
            /unknown property "extra"/,
        );
        assert.deepEqual(model.getSnapshot(), before);

        const input = { enabled: true, page: 2, pageSize: 17 } as const;
        const change = model.applyPatch({ version: 1, pagination: input });
        assert.ok(change);
        const snapshot = model.getSnapshot();
        assert.deepEqual(snapshot.pagination, input);
        assert.notEqual(snapshot.pagination, input);
        assert.ok(Object.isFrozen(snapshot.pagination));
    });

    test('canonicalizes quick-filter whitespace before equality checks', () => {
        const model = createStateModel({
            version: 1,
            quickFilter: '  Alpha\tBeta  ',
        });

        assert.equal(model.getSnapshot().quickFilter, 'Alpha Beta');
        assert.equal(model.applyPatch({ version: 1, quickFilter: 'Alpha   Beta' }), null);
    });

    test('rejects malformed compound and range filters atomically', () => {
        const model = createStateModel();
        const before = model.getSnapshot();

        assert.throws(
            () =>
                model.applyPatch({
                    version: 1,
                    filters: {
                        id: {
                            type: 'compound',
                            operator: 'and',
                            conditions: [{ type: 'number', operator: 'equals', value: 1 }],
                        },
                    },
                }),
            /at least two conditions/,
        );
        assert.throws(
            () =>
                model.applyPatch({
                    version: 1,
                    filters: {
                        id: {
                            type: 'compound',
                            operator: 'or',
                            conditions: [
                                { type: 'number', operator: 'equals', value: 1 },
                                { type: 'text', operator: 'equals', value: '1' },
                            ],
                        },
                    },
                }),
            /same type/,
        );
        assert.throws(
            () =>
                model.applyPatch({
                    version: 1,
                    filters: {
                        id: {
                            type: 'number',
                            operator: 'blank',
                            valueTo: 2,
                        },
                    },
                }),
            /valueTo is only valid for inRange/,
        );
        assert.throws(
            () =>
                model.applyPatch({
                    version: 1,
                    filters: {
                        id: {
                            type: 'number',
                            operator: 'inRange',
                            value: 5,
                            valueTo: 2,
                        },
                    },
                }),
            /lower bound must not exceed valueTo/,
        );
        assert.deepEqual(model.getSnapshot(), before);
    });

    test('rejects malformed and reversed date filters atomically', () => {
        const invalidFilters: readonly [GridStatePatch['filters'], RegExp][] = [
            [{ id: { type: 'date', operator: 'equals', value: '2025-02-29' } }, /valid date/],
            [{ id: { type: 'date', operator: 'equals', value: '2025-04-31' } }, /valid date/],
            [
                { id: { type: 'dateTime', operator: 'equals', value: '2026-09-25' } },
                /valid dateTime/,
            ],
            ...[
                '2025-02-29T10:00:00Z',
                '2025-04-31T10:00:00Z',
                '2025-01-01T24:00:00Z',
                '2025-01-01T10:60:00Z',
                '2025-01-01T10:00:60Z',
                '2025-01-01T10:00:00+24:00',
            ].map((value): [GridStatePatch['filters'], RegExp] => [
                {
                    id: { type: 'dateTime', operator: 'equals', value },
                },
                /valid dateTime/,
            ]),
            [
                {
                    id: {
                        type: 'date',
                        operator: 'inRange',
                        value: '2026-12-31',
                        valueTo: '2026-01-01',
                    },
                },
                /lower bound must not exceed valueTo/,
            ],
            [
                {
                    id: {
                        type: 'dateTime',
                        operator: 'inRange',
                        value: '2026-01-01T01:00:00+02:00',
                        valueTo: '2025-12-31T22:30:00Z',
                    },
                },
                /lower bound must not exceed valueTo/,
            ],
        ];

        for (const [filters, expectedMessage] of invalidFilters) {
            const model = createStateModel();
            const before = model.getSnapshot();

            assert.throws(() => model.preparePatch({ version: 1, filters }), expectedMessage);
            assert.deepEqual(model.getSnapshot(), before);
        }

        for (const filters of [
            { id: { type: 'date', operator: 'equals', value: '2024-02-29' } },
            { id: { type: 'dateTime', operator: 'equals', value: '2026-09-25T10:11:12Z' } },
            { id: { type: 'dateTime', operator: 'equals', value: '2026-09-25T12:11:12+02:00' } },
        ] as const) {
            const model = createStateModel();
            assert.ok(model.preparePatch({ version: 1, filters }));
        }
    });

    test('clones and freezes compound filter inputs', () => {
        const conditions: SimpleColumnFilterModel[] = [
            { type: 'number', operator: 'greaterThan', value: 1 },
            { type: 'number', operator: 'lessThan', value: 5 },
        ];
        const model = createStateModel({
            version: 1,
            filters: {
                id: { type: 'compound', operator: 'and', conditions },
            },
        });

        conditions[0] = { type: 'number', operator: 'equals', value: 99 };
        const snapshot = model.getSnapshot();
        const filter = snapshot.filters.id;
        assert.equal(filter?.type, 'compound');
        if (filter?.type !== 'compound') throw new Error('Expected compound filter');
        assert.equal(filter.conditions[0].operator, 'greaterThan');
        assert.ok(Object.isFrozen(filter.conditions));
        assert.ok(Object.isFrozen(filter.conditions[0]));
    });
});

describe('GridEventService', () => {
    test('preserves event and listener order and supports removal', () => {
        const service = new GridEventService();
        const calls: string[] = [];
        const second = (): void => {
            calls.push('state:second');
        };
        service.addEventListener('stateChanged', () => calls.push('state:first'));
        service.addEventListener('stateChanged', second);
        service.addEventListener('modelUpdated', () => calls.push('model'));

        const base = createEventBase();
        const stateChanged: GridEventMap['stateChanged'] = {
            ...base,
            type: 'stateChanged',
            previousState: base.state,
        };
        const modelUpdated: GridEventMap['modelUpdated'] = {
            ...base,
            type: 'modelUpdated',
            rowCount: 0,
            totalRowCount: 0,
        };
        service.emitBatch([stateChanged, modelUpdated]);
        service.removeEventListener('stateChanged', second);
        service.emitBatch([stateChanged]);

        assert.deepEqual(calls, ['state:first', 'state:second', 'model', 'state:first']);
    });

    test('collects listener errors without skipping remaining listeners', () => {
        const service = new GridEventService();
        const calls: string[] = [];
        service.addEventListener('modelUpdated', () => {
            calls.push('first');
            throw new Error('first failed');
        });
        service.addEventListener('modelUpdated', () => {
            calls.push('second');
            throw new Error('second failed');
        });

        const event: GridEventMap['modelUpdated'] = {
            ...createEventBase(),
            type: 'modelUpdated',
            rowCount: 0,
            totalRowCount: 0,
        };
        assert.throws(
            () => service.emitBatch([event]),
            (error: unknown) => error instanceof AggregateError && error.errors.length === 2,
        );
        assert.deepEqual(calls, ['first', 'second']);

        service.destroy();
        service.emitBatch([event]);
        assert.deepEqual(calls, ['first', 'second']);
    });
});

describe('resolveRowHeight', () => {
    const bounds = { minHeight: 8, maxHeight: 100_000 };
    const features = { variable: false, fullWidth: false, fullWidthHeight: 26, detailHeight: null };

    test('an explicit height wins over the token', () => {
        assert.equal(resolveRowHeight({ explicit: 40, token: 36, density: 'default', bounds }), 40);
    });

    test('an in-bounds token wins over the density default', () => {
        assert.equal(
            resolveRowHeight({ explicit: null, token: 36, density: 'default', bounds }),
            36,
        );
    });

    test('an out-of-bounds token falls back to the density default', () => {
        assert.equal(
            resolveRowHeight({ explicit: null, token: 5, density: 'default', bounds }),
            26,
        );
    });

    test('compact density defaults to 22 without a token', () => {
        assert.equal(
            resolveRowHeight({ explicit: null, token: null, density: 'compact', bounds }),
            22,
        );
    });

    test('an invalid explicit height throws', () => {
        assert.throws(
            () => resolveRowHeight({ explicit: NaN, token: null, density: 'default', bounds }),
            /rowHeight must be a positive number/,
        );
    });

    test('bounds are only enforced for the features in use', () => {
        assert.doesNotThrow(() => assertRowHeightInBounds(5, features, bounds));
        assert.throws(
            () => assertRowHeightInBounds(5, { ...features, variable: true }, bounds),
            /^Error: rowHeight is outside rowHeightBounds$/,
        );
        assert.throws(
            () =>
                assertRowHeightInBounds(
                    26,
                    { ...features, fullWidth: true, fullWidthHeight: 5 },
                    bounds,
                ),
            /Full-width height is outside rowHeightBounds/,
        );
        assert.throws(
            () => assertRowHeightInBounds(26, { ...features, detailHeight: 5 }, bounds),
            /Detail height is outside rowHeightBounds/,
        );
    });
});
