import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { ColumnModel } from '../src/model/ColumnModel.ts';
import type { ColumnLayoutContext } from '../src/model/ColumnLayout.ts';
import { ClientSideRowModel, DirectRowModel } from '../src/model/RowModel.ts';
import { ValueService, GridValueError } from '../src/model/ValueService.ts';
import { GridStateModel } from '../src/grid/GridStateModel.ts';
import {
    GridCommandPipeline,
    type GridCommandPipelineHooks,
} from '../src/grid/GridCommandPipeline.ts';
import { GridEventService } from '../src/grid/GridEventService.ts';
import type { ColumnDef, GridEventType } from '../src/types.ts';

interface TestRow {
    a: number;
    b: number;
}
interface Harness {
    readonly columns: ColumnModel<TestRow>;
    readonly pipeline: GridCommandPipeline<TestRow>;
    readonly events: GridEventService;
    readonly trace: string[];
    calls(): number;
    fail(): void;
}

function harness(
    direct = false,
    preparePresentation?: GridCommandPipelineHooks<TestRow>['preparePresentation'],
    captureColumnContext?: GridCommandPipelineHooks<TestRow>['captureColumnContext'],
): Harness {
    let callbacks = 0;
    let fail = false;
    const data = [
        { a: 2, b: 10 },
        { a: 1, b: 20 },
    ];
    const columns = new ColumnModel<(typeof data)[number]>([
        {
            key: 'a',
            isSortable: true,
            valueGetter: ({ data }): number => {
                callbacks++;
                if (fail) throw new Error('late getter');
                return data.a;
            },
        },
        { key: 'b', flex: 1 },
    ]);
    const stateModel = new GridStateModel(undefined, (id) => columns.hasColumn(id));
    const events = new GridEventService();
    const trace: string[] = [];
    for (const type of [
        'columnStateChanged',
        'sortChanged',
        'paginationChanged',
        'stateChanged',
        'modelUpdated',
        'error',
    ] as const satisfies readonly GridEventType[]) {
        events.addEventListener(type, (event) => trace.push(event.type));
    }
    const pipeline = new GridCommandPipeline<TestRow>({
        columnModel: columns,
        stateModel,
        eventService: events,
        valueService: new ValueService<TestRow>(),
        rowModel: direct
            ? new DirectRowModel({
                  getRowCount: (): number => data.length,
                  getRow: (i): TestRow => data[i],
              })
            : new ClientSideRowModel(data),
        hooks: {
            preparePresentation,
            captureColumnContext,
            resetScrollTop: (): void => {
                trace.push('reset');
            },
            updatePresentation: (): void => {
                trace.push('presentation');
            },
            scheduleRender: (): void => {
                trace.push('schedule');
            },
        },
    });
    pipeline.initialize();
    return {
        columns,
        pipeline,
        events,
        trace,
        calls: (): number => callbacks,
        fail: (): void => {
            fail = true;
        },
    };
}

describe('Column commands share the atomic pipeline', () => {
    test('late future-geometry failure preserves accepted mapping, state, versions and effects', () => {
        let failing = false;
        const h = harness(false, () => {
            if (failing) throw new Error('Future geometry rejected');
            return (): void => {};
        });
        h.pipeline.applyStatePatch({ version: 1, sort: [{ colId: 'a', direction: 'asc' }] }, 'api');
        const saved = h.pipeline.getState();
        const model = h.pipeline.getRowModel();
        const mapping = Reflect.get(model, 'displayMapping');
        const versions = h.pipeline.getVersions();
        h.trace.length = 0;
        failing = true;
        assert.throws(
            () =>
                h.pipeline.applyStatePatch(
                    {
                        version: 2,
                        columns: {
                            ...saved.columns,
                            columns: saved.columns.columns.map((column) => ({
                                ...column,
                                width: 190,
                            })),
                        },
                        sort: [{ colId: 'a', direction: 'desc' }],
                        pagination: { enabled: true, page: 0, pageSize: 1 },
                    },
                    'stateRestore',
                ),
            /Future geometry rejected/,
        );
        assert.deepEqual(h.pipeline.getState(), saved);
        assert.deepEqual(h.pipeline.getVersions(), versions);
        assert.equal(Reflect.get(model, 'displayMapping'), mapping);
        assert.equal(model.getDisplayedRowCount(), 2);
        assert.deepEqual(h.trace, []);
    });

    test('every row replacement and refresh prepares geometry before any mutation', () => {
        let reject = false;
        const candidates: number[][] = [];
        const h = harness(false, (candidate) => {
            assert.ok(candidate.sourceRowCount !== null, 'owned client source has an exact count');
            candidates.push([
                candidate.rowCount,
                candidate.totalRowCount,
                candidate.sourceRowCount,
            ]);
            if (reject) throw new Error('Reject prepared geometry');
            return (): void => {};
        });
        h.pipeline.applyStatePatch(
            { version: 1, pagination: { enabled: true, page: 0, pageSize: 1 } },
            'api',
        );
        assert.deepEqual(candidates.at(-1), [1, 2, 2]);
        const state = h.pipeline.getState();
        const versions = h.pipeline.getVersions();
        const model = h.pipeline.getRowModel();
        reject = true;
        for (const operation of [
            (): void => h.pipeline.setRowData([{ a: 5, b: 8 }]),
            (): void =>
                h.pipeline.setRowSource({
                    getRowCount: (): number => 3,
                    getRow: (): undefined => undefined,
                }),
            (): void => h.pipeline.refreshRows(),
            (): void => h.pipeline.setColumnWidth('a', 180, 'api'),
        ]) {
            h.trace.length = 0;
            assert.throws(operation, /Reject prepared geometry/);
            assert.deepEqual(h.pipeline.getState(), state);
            assert.deepEqual(h.pipeline.getVersions(), versions);
            assert.equal(h.pipeline.getRowModel(), model);
            assert.deepEqual(h.trace, []);
        }
    });

    test('quick-filter callbacks keep definition order after visual reorder and hiding', () => {
        const calls: string[] = [];
        const columns = new ColumnModel<TestRow>([
            {
                key: 'a',
                isFilterable: true,
                quickFilterTextGetter: ({ data }): string => {
                    calls.push(`a:${data.a}`);
                    return 'a';
                },
            },
            {
                key: 'b',
                isFilterable: true,
                quickFilterTextGetter: ({ data }): string => {
                    calls.push(`b:${data.a}`);
                    return 'b';
                },
            },
        ]);
        const state = new GridStateModel(undefined, (id) => columns.hasColumn(id));
        const pipeline = new GridCommandPipeline({
            columnModel: columns,
            stateModel: state,
            valueService: new ValueService<TestRow>(),
            eventService: new GridEventService(),
            rowModel: new ClientSideRowModel<TestRow>([
                { a: 1, b: 2 },
                { a: 3, b: 4 },
            ]),
            hooks: {
                resetScrollTop: (): void => undefined,
                updatePresentation: (): void => undefined,
                scheduleRender: (): void => undefined,
            },
        });
        pipeline.initialize();
        pipeline.applyStatePatch({ version: 1, quickFilter: 'missing' }, 'api');
        const expected = [...calls];
        assert.deepEqual(expected, ['a:1', 'b:1', 'a:3', 'b:3']);
        calls.length = 0;
        pipeline.applyColumnStatePatch(
            {
                version: 1,
                applyOrder: true,
                columns: [{ colId: 'b' }, { colId: 'a', isVisible: false }],
            },
            'api',
        );
        assert.deepEqual(calls, []);
        pipeline.applyStatePatch({ version: 1, quickFilter: 'another' }, 'api');
        assert.deepEqual(calls, expected);
    });

    test('direct source count callbacks cannot reenter a column transaction', () => {
        let mutate = false;
        const columns = new ColumnModel<TestRow>([{ key: 'a' }]);
        const state = new GridStateModel(undefined, (id) => columns.hasColumn(id));
        const pipeline = new GridCommandPipeline({
            columnModel: columns,
            stateModel: state,
            valueService: new ValueService<TestRow>(),
            eventService: new GridEventService(),
            rowModel: new DirectRowModel<TestRow>({
                getRowCount: (): number => {
                    if (mutate) pipeline.setColumnWidth('a', 180, 'api');
                    return 1;
                },
                getRow: (): TestRow => ({ a: 1, b: 2 }),
            }),
            hooks: {
                resetScrollTop: (): void => undefined,
                updatePresentation: (): void => undefined,
                scheduleRender: (): void => undefined,
            },
        });
        pipeline.initialize();
        const before = pipeline.getState();
        const versions = pipeline.getVersions();
        mutate = true;
        assert.throws(() => pipeline.setColumnWidth('a', 200, 'api'), /value processing/);
        assert.deepEqual(pipeline.getState(), before);
        assert.deepEqual(pipeline.getVersions(), versions);
    });

    test('mixed columns and pagination reuse a real accepted mapping and commit one ordered batch', () => {
        const h = harness();
        h.pipeline.applyStatePatch(
            {
                version: 1,
                sort: [{ colId: 'a', direction: 'asc' }],
                pagination: { enabled: true, page: 0, pageSize: 1 },
            },
            'api',
        );
        const model = h.pipeline.getRowModel();
        const mapping: unknown = Reflect.get(model, 'displayMapping');
        assert.ok(mapping instanceof Uint32Array);
        assert.deepEqual([...mapping], [1, 0]);
        const before = h.pipeline.getState();
        const versions = h.pipeline.getVersions();
        const calls = h.calls();
        h.trace.length = 0;
        h.pipeline.applyStatePatch(
            {
                version: 2,
                columns: { ...before.columns, columns: [...before.columns.columns].reverse() },
                pagination: { enabled: true, page: 1, pageSize: 1 },
            },
            'stateRestore',
        );
        assert.equal(h.calls(), calls);
        assert.equal(Reflect.get(model, 'displayMapping'), mapping);
        assert.equal(model.getRow(0)?.a, 2);
        assert.equal(h.pipeline.getVersions().transactionVersion, versions.transactionVersion + 1);
        assert.equal(h.pipeline.getVersions().layoutVersion, versions.layoutVersion + 1);
        assert.deepEqual(h.trace, [
            'reset',
            'presentation',
            'schedule',
            'columnStateChanged',
            'paginationChanged',
            'stateChanged',
            'modelUpdated',
        ]);
    });

    test('layout-only commit preserves processing, mapping and value callbacks', () => {
        const h = harness();
        h.pipeline.applyStatePatch({ version: 1, sort: [{ colId: 'a', direction: 'asc' }] }, 'api');
        const model = h.pipeline.getRowModel();
        const mapping = Reflect.get(model, 'displayMapping');
        assert.ok(mapping instanceof Uint32Array);
        const versions = h.pipeline.getVersions();
        const calls = h.calls();
        h.trace.length = 0;
        h.pipeline.applyColumnStatePatch(
            { version: 1, columns: [{ colId: 'a', width: 200 }] },
            'api',
        );
        assert.equal(h.calls(), calls);
        assert.equal(h.pipeline.getRowModel(), model);
        assert.equal(Reflect.get(model, 'displayMapping'), mapping);
        assert.equal(h.pipeline.getVersions().processingVersion, versions.processingVersion);
        assert.equal(h.pipeline.getVersions().modelVersion, versions.modelVersion);
        assert.equal(h.pipeline.getVersions().transactionVersion, versions.transactionVersion + 1);
        assert.equal(h.pipeline.getVersions().layoutVersion, versions.layoutVersion + 1);
        assert.deepEqual(h.trace, [
            'presentation',
            'schedule',
            'columnStateChanged',
            'stateChanged',
        ]);
        const state = h.pipeline.getState();
        assert.equal(state.version, 4);
        assert.deepEqual(state.hierarchy, { mode: 'flat' });
        assert.equal(state.columns.columns[0].width, 200);
        h.trace.length = 0;
        h.pipeline.applyColumnStatePatch(
            { version: 1, columns: [{ colId: 'a', width: 200 }] },
            'api',
        );
        assert.deepEqual(h.trace, []);
    });

    test('full restore restores order, patch preserves omitted order/flex, legacy preserves columns', () => {
        const h = harness();
        const saved = h.pipeline.getState();
        h.pipeline.applyColumnStatePatch(
            { version: 1, applyOrder: true, columns: [{ colId: 'b' }, { colId: 'a' }] },
            'api',
        );
        h.pipeline.applyColumnStatePatch(
            { version: 1, columns: [{ colId: 'b', width: 170 }] },
            'api',
        );
        assert.deepEqual(
            h.pipeline.getState().columns.columns.map((c) => c.colId),
            ['b', 'a'],
        );
        assert.equal(h.pipeline.getState().columns.columns[0].flex, 1);
        h.pipeline.applyColumnState(saved.columns, 'stateRestore');
        assert.deepEqual(h.pipeline.getState(), saved);
        h.pipeline.applyColumnStatePatch(
            { version: 1, columns: [{ colId: 'a', isVisible: false }] },
            'api',
        );
        const hidden = h.pipeline.getState().columns;
        h.pipeline.applyStatePatch({ version: 1, quickFilter: '2' }, 'stateRestore');
        assert.equal(h.pipeline.getState().columns, hidden);
        h.pipeline.applyStatePatch(saved, 'stateRestore');
        assert.deepEqual(h.pipeline.getState(), saved);
    });

    test('late mixed failure rolls back both models and invalid columns run no callbacks', () => {
        const h = harness();
        const before = h.pipeline.getState();
        const versions = h.pipeline.getVersions();
        const model = h.pipeline.getRowModel();
        h.fail();
        assert.throws(
            () =>
                h.pipeline.applyStatePatch(
                    {
                        version: 2,
                        columns: {
                            ...before.columns,
                            columns: before.columns.columns.map((c) => ({ ...c, width: 200 })),
                        },
                        sort: [{ colId: 'a', direction: 'asc' }],
                    },
                    'stateRestore',
                ),
            GridValueError,
        );
        assert.deepEqual(h.pipeline.getState(), before);
        assert.deepEqual(h.pipeline.getVersions(), versions);
        assert.equal(h.pipeline.getRowModel(), model);
        assert.deepEqual(h.trace, ['error']);
        const calls = h.calls();
        assert.throws(
            () =>
                h.pipeline.applyStatePatch(
                    {
                        version: 2,
                        columns: { version: 1, columns: [] },
                        sort: [{ colId: 'a', direction: 'asc' }],
                    },
                    'stateRestore',
                ),
            /complete/,
        );
        assert.equal(h.calls(), calls);
    });

    test('mixed events run once in column then row order and reject reentrant mutation', () => {
        const h = harness();
        const saved = h.pipeline.getState();
        h.events.addEventListener('columnStateChanged', (event) => {
            assert.equal(event.layoutVersion, h.pipeline.getVersions().layoutVersion);
            assert.equal(event.previousColumns.columns[0].width, 150);
            assert.equal(event.columns.columns[0].width, 200);
            assert.throws(
                () => h.pipeline.applyColumnState(saved.columns, 'api'),
                /event dispatch/,
            );
        });
        h.pipeline.applyStatePatch(
            {
                version: 2,
                columns: {
                    ...saved.columns,
                    columns: saved.columns.columns.map((c) => ({ ...c, width: 200 })),
                },
                sort: [{ colId: 'a', direction: 'asc' }],
            },
            'stateRestore',
        );
        assert.deepEqual(h.trace, [
            'reset',
            'presentation',
            'schedule',
            'columnStateChanged',
            'sortChanged',
            'stateChanged',
            'modelUpdated',
        ]);
    });

    test('direct sources allow valid pins, but reject a worsened pin budget without any commit', () => {
        const h = harness(true, undefined, () => ({
            availableWidth: 300,
            minCenterWidth: 80,
            isMeasurable: true,
            direction: 'ltr',
        }));
        h.pipeline.applyColumnStatePatch(
            { version: 1, columns: [{ colId: 'a', width: 190 }] },
            'api',
        );
        h.pipeline.applyColumnStatePatch(
            { version: 1, columns: [{ colId: 'a', pinned: 'start' }] },
            'api',
        );
        assert.equal(h.pipeline.getState().columns.columns[0].pinned, 'start');
        const state = h.pipeline.getState();
        const versions = h.pipeline.getVersions();
        h.trace.length = 0;
        assert.throws(
            () =>
                h.pipeline.applyColumnStatePatch(
                    { version: 1, columns: [{ colId: 'b', pinned: 'start' }] },
                    'api',
                ),
            /pin budget/i,
        );
        assert.deepEqual(h.pipeline.getState(), state);
        assert.deepEqual(h.pipeline.getVersions(), versions);
        assert.deepEqual(h.trace, []);
        assert.equal(h.calls(), 0);
    });
});

describe('Explicit column sizing transactions', () => {
    function sizingHarness(): {
        columns: ColumnModel<TestRow>;
        pipeline: GridCommandPipeline<TestRow>;
        trace: string[];
        measurements: string[][];
        setMeasuredWidths(widths: readonly number[]): void;
        setAvailableWidth(width: number): void;
    } {
        const definitions: readonly ColumnDef<TestRow>[] = [
            { key: 'a', width: 100, minWidth: 40, maxWidth: 200, flex: 1 },
            { key: 'b', width: 150, minWidth: 60, maxWidth: 250, flex: 2, isVisible: false },
            { colId: 'fixed', valueGetter: (): number => 0, width: 100 },
        ];
        const columns = new ColumnModel(definitions);
        const trace: string[] = [];
        const measurements: string[][] = [];
        let measuredWidths: readonly number[] = [120];
        let availableWidth = 300;
        const events = new GridEventService();
        for (const type of ['columnStateChanged', 'stateChanged', 'error'] as const)
            events.addEventListener(type, () => trace.push(type));
        const pipeline = new GridCommandPipeline({
            columnModel: columns,
            stateModel: new GridStateModel(undefined, (id) => columns.hasColumn(id)),
            initialColumns: columns.getColumnState(),
            valueService: new ValueService<TestRow>(),
            eventService: events,
            rowModel: new ClientSideRowModel<TestRow>([]),
            hooks: {
                resetScrollTop: (): void => {
                    trace.push('reset');
                },
                updatePresentation: (): void => {
                    trace.push('presentation');
                },
                scheduleRender: (): void => {
                    trace.push('schedule');
                },
                captureColumnContext: (): Readonly<ColumnLayoutContext> => ({
                    availableWidth,
                    minCenterWidth: 80,
                    isMeasurable: true,
                    direction: 'ltr',
                }),
                measureColumnWidths: (ids): readonly number[] => {
                    measurements.push([...ids]);
                    return measuredWidths;
                },
            },
        });
        pipeline.initialize();
        return {
            columns,
            pipeline,
            trace,
            measurements,
            setMeasuredWidths: (widths): void => {
                measuredWidths = widths;
            },
            setAvailableWidth: (width): void => {
                availableWidth = width;
            },
        };
    }

    test('sizing validates IDs before measurement and empty targets leave versions and hooks untouched', () => {
        const h = sizingHarness();
        const before = h.pipeline.getState();
        const versions = h.pipeline.getVersions();
        h.pipeline.autoSizeColumns([], 'api');
        h.pipeline.sizeColumnsToFit([], 'api');
        for (const ids of [['missing'], ['a', 'a'], ['a', 'missing']]) {
            assert.throws(() => h.pipeline.autoSizeColumns(ids, 'api'), /Unknown|Duplicate/);
            assert.throws(() => h.pipeline.sizeColumnsToFit(ids, 'api'), /Unknown|Duplicate/);
        }
        assert.throws(
            () => Reflect.apply(h.pipeline.autoSizeColumns, h.pipeline, [undefined, 'api']),
            /array/,
        );
        assert.throws(() => h.pipeline.sizeColumnsToFit(['b'], 'api'), /visible and unpinned/);
        assert.deepEqual(h.pipeline.getState(), before);
        assert.deepEqual(h.pipeline.getVersions(), versions);
        assert.deepEqual(h.measurements, []);
        assert.deepEqual(h.trace, []);
    });

    test('autosize clamps measurements and clears target flex atomically even for hidden columns', () => {
        const h = sizingHarness();
        const before = h.pipeline.getState();
        const versions = h.pipeline.getVersions();
        const model = h.pipeline.getRowModel();
        h.setMeasuredWidths([0, 1000]);
        h.pipeline.autoSizeColumns(['a', 'b'], 'api');
        const after = h.pipeline.getState();
        assert.deepEqual(
            after.columns.columns.map((c) => [c.width, c.flex, c.isVisible]),
            [
                [40, null, true],
                [250, null, false],
                [100, null, true],
            ],
        );
        assert.deepEqual(after.columns.columns[2], before.columns.columns[2]);
        assert.equal(h.pipeline.getRowModel(), model);
        assert.equal(h.pipeline.getVersions().processingVersion, versions.processingVersion);
        assert.equal(h.pipeline.getVersions().modelVersion, versions.modelVersion);
        assert.equal(h.pipeline.getVersions().layoutVersion, versions.layoutVersion + 1);
        assert.equal(h.pipeline.getVersions().transactionVersion, versions.transactionVersion + 1);
        assert.deepEqual(h.measurements, [['a', 'b']]);
        assert.deepEqual(h.trace, [
            'presentation',
            'schedule',
            'columnStateChanged',
            'stateChanged',
        ]);
    });

    test('invalid late measurements preserve widths, flex, versions and event silence', () => {
        const h = sizingHarness();
        const before = h.pipeline.getState();
        const versions = h.pipeline.getVersions();
        for (const widths of [[120], [120, NaN], [120, Infinity], [120, -1]]) {
            h.setMeasuredWidths(widths);
            assert.throws(() => h.pipeline.autoSizeColumns(['a', 'b'], 'api'), /invalid widths/);
            assert.deepEqual(h.pipeline.getState(), before);
            assert.deepEqual(h.pipeline.getVersions(), versions);
            assert.deepEqual(h.trace, []);
        }
    });

    test('partial fit preserves non-target authored and resolved geometry; infeasible fit keeps flex', () => {
        const h = sizingHarness();
        const before = h.pipeline.getState();
        const offsets = [...h.columns.getOffsets()];
        const fixed = h.columns.getLayoutSnapshot().center.columns.find((c) => c.colId === 'fixed');
        h.pipeline.sizeColumnsToFit(['a'], 'api');
        const after = h.pipeline.getState();
        assert.deepEqual(after.columns.columns[0], {
            ...before.columns.columns[0],
            width: 200,
            flex: null,
        });
        assert.deepEqual(after.columns.columns.slice(1), before.columns.columns.slice(1));
        const fixedAfter = h.columns
            .getLayoutSnapshot()
            .center.columns.find((c) => c.colId === 'fixed');
        assert.equal(fixedAfter?.width, fixed?.width);
        assert.deepEqual(h.columns.getOffsets(), offsets);
        h.pipeline.setColumnFlex('a', 1, 'api');
        const state = h.pipeline.getState();
        const versions = h.pipeline.getVersions();
        h.trace.length = 0;
        h.setAvailableWidth(450);
        assert.throws(() => h.pipeline.sizeColumnsToFit(['a'], 'api'), /cannot satisfy/);
        assert.deepEqual(h.pipeline.getState(), state);
        assert.deepEqual(h.pipeline.getVersions(), versions);
        assert.deepEqual(h.trace, []);
    });

    test('fit clears only target flex, keeps non-target geometry and treats repeated/empty commands as no-ops', () => {
        const columns = new ColumnModel<TestRow>([
            { key: 'a', width: 100 },
            { key: 'b', width: 100, flex: 1 },
        ]);
        const state = new GridStateModel(undefined, (id) => columns.hasColumn(id));
        const trace: string[] = [];
        const events = new GridEventService();
        const pipeline = new GridCommandPipeline({
            columnModel: columns,
            stateModel: state,
            valueService: new ValueService<TestRow>(),
            rowModel: new ClientSideRowModel<TestRow>([{ a: 1, b: 2 }]),
            eventService: events,
            hooks: {
                resetScrollTop: (): void => {
                    throw new Error('Sizing must not reset rows');
                },
                updatePresentation: (): void => {
                    trace.push('presentation');
                },
                scheduleRender: (): void => {
                    trace.push('schedule');
                },
                captureColumnContext: (): {
                    availableWidth: number;
                    minCenterWidth: number;
                    isMeasurable: boolean;
                    direction: 'ltr';
                } => ({
                    availableWidth: 400,
                    minCenterWidth: 80,
                    isMeasurable: true,
                    direction: 'ltr',
                }),
            },
        });
        pipeline.initialize();
        pipeline.sizeColumnsToFit(undefined, 'api');
        assert.deepEqual(
            columns.getColumnState().columns.map((c) => [c.width, c.flex]),
            [
                [100, null],
                [300, null],
            ],
        );
        const versions = pipeline.getVersions();
        trace.length = 0;
        pipeline.sizeColumnsToFit(undefined, 'api');
        pipeline.sizeColumnsToFit([], 'api');
        assert.deepEqual(pipeline.getVersions(), versions);
        assert.deepEqual(trace, []);
        pipeline.setColumnVisibility('b', false, 'api');
        const before = pipeline.getState();
        assert.throws(() => pipeline.sizeColumnsToFit(['b'], 'api'), /visible/);
        assert.throws(() => pipeline.sizeColumnsToFit(['a', 'a'], 'api'), /Duplicate/);
        assert.deepEqual(pipeline.getState(), before);
    });
});
