import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { ColumnModel } from '../src/model/ColumnModel.ts';
import { ClientSideRowModel, DirectRowModel } from '../src/model/RowModel.ts';
import { GridValueError, ValueService } from '../src/model/ValueService.ts';
import { GridCommandPipeline } from '../src/grid/GridCommandPipeline.ts';
import { GridEventService } from '../src/grid/GridEventService.ts';
import { GridStateModel } from '../src/grid/GridStateModel.ts';
import type { ColumnDef, GridEventType } from '../src/types.ts';

interface TestRow {
    id: number;
    score: number;
}

const rows: readonly TestRow[] = [
    { id: 1, score: 20 },
    { id: 2, score: 10 },
    { id: 3, score: 30 },
];

function createHarness(
    columnDefs: readonly ColumnDef<TestRow>[] = [{ key: 'id' }, { key: 'score', isSortable: true }],
): {
    pipeline: GridCommandPipeline<TestRow>;
    stateModel: GridStateModel;
    eventService: GridEventService;
    events: string[];
} {
    const events: string[] = [];
    const columnModel = new ColumnModel(columnDefs);
    const stateModel = new GridStateModel(undefined, (colId) => columnModel.hasColumn(colId));
    const eventService = new GridEventService();
    for (const type of [
        'sortChanged',
        'filterChanged',
        'paginationChanged',
        'stateChanged',
        'modelUpdated',
        'error',
    ] as const satisfies readonly GridEventType[]) {
        eventService.addEventListener(type, (event) => {
            events.push(`${event.type}:${event.transactionVersion}:${event.modelVersion}`);
        });
    }

    const pipeline = new GridCommandPipeline({
        rowModel: new ClientSideRowModel(rows),
        stateModel,
        columnModel,
        valueService: new ValueService<TestRow>(),
        eventService,
        hooks: {
            resetScrollTop: (): void => {
                events.push('reset');
            },
            updatePresentation: (): void => {
                events.push('presentation');
            },
            scheduleRender: (): void => {
                events.push('schedule');
            },
        },
    });
    pipeline.initialize();
    events.length = 0;
    return { pipeline, stateModel, eventService, events };
}

describe('GridCommandPipeline', () => {
    test('post-commit scroll failure completes versions and logical events before recovery', () => {
        const columns = new ColumnModel<TestRow>([{ key: 'score', isSortable: true }]);
        const eventService = new GridEventService();
        const events: string[] = [];
        for (const type of ['sortChanged', 'stateChanged', 'modelUpdated'] as const)
            eventService.addEventListener(type, (event) =>
                events.push(`${event.type}:${event.transactionVersion}:${event.modelVersion}`),
            );
        let accepted = 0;
        let repaired = 0;
        let scheduled = 0;
        const pipeline = new GridCommandPipeline({
            rowModel: new ClientSideRowModel(rows),
            columnModel: columns,
            stateModel: new GridStateModel(undefined, (id) => columns.hasColumn(id)),
            valueService: new ValueService<TestRow>(),
            eventService,
            hooks: {
                resetScrollTop: (): void => {
                    throw new Error('native reset failed');
                },
                updatePresentation: (): void => {},
                scheduleRender: (): void => {
                    scheduled++;
                },
                onMutationAccepted: (): void => {
                    accepted++;
                },
                onPresentationFailure: (cause): void => {
                    assert.match(String(cause), /native reset failed/);
                    repaired++;
                },
            },
        });
        pipeline.initialize();
        const before = pipeline.getVersions();
        pipeline.applyStatePatch(
            { version: 1, sort: [{ colId: 'score', direction: 'asc' }] },
            'api',
        );
        assert.equal(pipeline.getRowModel().getSourceIndex(0), 1);
        assert.equal(pipeline.getVersions().transactionVersion, 1);
        assert.equal(pipeline.getVersions().modelVersion, 1);
        assert.equal(pipeline.getVersions().processingVersion, before.processingVersion + 1);
        assert.deepEqual(events, ['sortChanged:1:1', 'stateChanged:1:1', 'modelUpdated:1:1']);
        assert.deepEqual(
            { accepted, repaired, scheduled },
            { accepted: 1, repaired: 1, scheduled: 1 },
        );
        pipeline.destroy();
    });

    test('menu providers are read-only and restore their guard after a failure', () => {
        const { pipeline, events } = createHarness();
        const state = pipeline.getState();
        const versions = pipeline.getVersions();
        pipeline.runMenuProvider(() => {
            assert.deepEqual(pipeline.getState(), state);
            assert.throws(() => pipeline.refreshRows(), /menu provider/);
            assert.throws(() => pipeline.assertCanDestroy(), /menu provider/);
            assert.throws(() => pipeline.runMenuProvider(() => 1), /menu provider/);
        });
        assert.throws(
            () =>
                pipeline.runMenuProvider(() => {
                    throw new Error('Provider failed');
                }),
            /Provider failed/,
        );
        assert.deepEqual(pipeline.getState(), state);
        assert.deepEqual(pipeline.getVersions(), versions);
        assert.deepEqual([...events], []);
        pipeline.refreshRows();
        assert.ok(events.includes('schedule'));
    });

    test('menu callback errors use committed state, versions and the existing event mutation guard', () => {
        const { pipeline, eventService, events } = createHarness();
        eventService.addEventListener('error', (event) => {
            assert.equal(event.operation, 'columnMenuAction');
            assert.equal(event.colId, 'score');
            assert.equal(event.source, 'ui');
            assert.deepEqual(event.state, pipeline.getState());
            assert.throws(() => pipeline.refreshRows(), /event dispatch/);
        });
        pipeline.emitMenuError('columnMenuAction', 'score', new Error('Failed custom action'));
        assert.deepEqual(events, ['error:0:0']);
    });
    test('delivers all cell errors before aggregating listener failures', () => {
        const { pipeline, eventService, events } = createHarness();
        const delivered: string[] = [];
        const errors = [
            new GridValueError('formatter', 'id', [0], 'First cell failed'),
            new GridValueError('valueGetter', 'score', [0], 'Second cell failed'),
        ];
        const listenerFailure = new Error('Listener failed');
        eventService.addEventListener('error', (event) => {
            if (event.colId === 'id') throw listenerFailure;
        });
        eventService.addEventListener('error', (event) => {
            delivered.push(event.colId ?? '');
            assert.throws(() => pipeline.refreshRows(), /event dispatch/);
        });
        assert.throws(
            () => pipeline.emitValueErrors(errors),
            (error: unknown) => {
                assert.ok(error instanceof AggregateError);
                assert.deepEqual(error.errors.slice(0, 2), errors);
                const listeners = error.errors[2] as AggregateError;
                assert.deepEqual(listeners.errors, [listenerFailure]);
                return true;
            },
        );
        assert.deepEqual(delivered, ['id', 'score']);
        assert.deepEqual(events, ['error:0:0', 'error:0:0']);
        events.length = 0;
        pipeline.emitValueErrors([]);
        assert.deepEqual(events, []);
    });

    test('destroy releases the accepted row model without emitting or scheduling work', () => {
        for (const direct of [false, true]) {
            const { pipeline, events } = createHarness();
            if (direct) {
                pipeline.setRowSource({
                    getRowCount: () => rows.length,
                    getRow: (index) => rows[index],
                });
            } else {
                pipeline.applyStatePatch(
                    {
                        version: 1,
                        sort: [{ colId: 'score', direction: 'desc' }],
                    },
                    'api',
                );
            }
            const accepted = pipeline.getRowModel();
            const versions = pipeline.getVersions();
            events.length = 0;
            pipeline.destroy();
            pipeline.destroy();
            assert.notEqual(pipeline.getRowModel(), accepted);
            assert.equal(pipeline.getRowModel().getSourceRowCount(), 0);
            assert.deepEqual(pipeline.getVersions(), versions);
            assert.deepEqual(events, []);
            assert.throws(() => pipeline.refreshRows(), /destroyed/);
        }
    });

    test('applies state atomically and preserves render and event order', () => {
        const { pipeline, events } = createHarness();

        pipeline.applyStatePatch(
            {
                version: 1,
                sort: [{ colId: 'score', direction: 'asc' }],
            },
            'api',
        );

        const rowModel = pipeline.getRowModel();
        assert.ok(rowModel instanceof ClientSideRowModel);
        assert.deepEqual(
            [0, 1, 2].map((index) => rowModel.getSourceIndex(index)),
            [1, 0, 2],
        );
        assert.deepEqual(events, [
            'reset',
            'presentation',
            'schedule',
            'sortChanged:1:1',
            'stateChanged:1:1',
            'modelUpdated:1:1',
        ]);
        assert.deepEqual(pipeline.getVersions(), {
            transactionVersion: 1,
            focusVersion: 0,
            selectionVersion: 0,
            modelVersion: 1,
            processingVersion: 2,
            layoutVersion: 0,
        });
    });

    test('reuses accepted processing for pagination-only state changes', () => {
        let valueGetterCalls = 0;
        let comparatorCalls = 0;
        let predicateCalls = 0;
        const { pipeline, events } = createHarness([
            {
                key: 'id',
                cellDataType: 'number',
                isFilterable: true,
                filterPredicate: ({ value }): boolean => {
                    predicateCalls++;
                    return Number(value) >= 1;
                },
            },
            {
                key: 'score',
                cellDataType: 'number',
                isSortable: true,
                valueGetter: ({ data }): number => {
                    valueGetterCalls++;
                    return data.score;
                },
                comparator: ({ valueA, valueB }): number => {
                    comparatorCalls++;
                    return Number(valueA) - Number(valueB);
                },
            },
        ]);
        pipeline.applyStatePatch(
            {
                version: 1,
                filters: { id: { type: 'number', operator: 'greaterThanOrEqual', value: 1 } },
                sort: [{ colId: 'score', direction: 'asc' }],
                pagination: { enabled: true, page: 0, pageSize: 1 },
            },
            'api',
        );
        const rowModel = pipeline.getRowModel();
        assert.ok(rowModel instanceof ClientSideRowModel);
        const acceptedMapping = Reflect.get(rowModel, 'displayMapping') as Uint32Array;
        const mappingVersion = rowModel.getMappingVersion();
        const acceptedVersion = rowModel.getAcceptedProcessingVersion();
        valueGetterCalls = 0;
        comparatorCalls = 0;
        predicateCalls = 0;
        events.length = 0;

        pipeline.applyStatePatch(
            {
                version: 1,
                pagination: { enabled: true, page: 1, pageSize: 1 },
            },
            'api',
        );

        assert.deepEqual(
            { valueGetterCalls, comparatorCalls, predicateCalls },
            { valueGetterCalls: 0, comparatorCalls: 0, predicateCalls: 0 },
        );
        assert.equal(Reflect.get(rowModel, 'displayMapping'), acceptedMapping);
        assert.equal(rowModel.getMappingVersion(), mappingVersion + 1);
        assert.equal(rowModel.getAcceptedProcessingVersion(), acceptedVersion + 1);
        assert.equal(rowModel.getSourceIndex(0), 0);
        assert.deepEqual(events, [
            'reset',
            'presentation',
            'schedule',
            'paginationChanged:2:2',
            'stateChanged:2:2',
            'modelUpdated:2:2',
        ]);
        assert.deepEqual(pipeline.getVersions(), {
            transactionVersion: 2,
            focusVersion: 0,
            selectionVersion: 0,
            modelVersion: 2,
            processingVersion: 3,
            layoutVersion: 0,
        });

        const pageMappingVersion = rowModel.getMappingVersion();
        const pageAcceptedVersion = rowModel.getAcceptedProcessingVersion();
        valueGetterCalls = 0;
        comparatorCalls = 0;
        predicateCalls = 0;
        events.length = 0;
        pipeline.applyStatePatch(
            {
                version: 1,
                pagination: { enabled: true, page: 0, pageSize: 2 },
            },
            'api',
        );

        assert.deepEqual(
            { valueGetterCalls, comparatorCalls, predicateCalls },
            { valueGetterCalls: 0, comparatorCalls: 0, predicateCalls: 0 },
        );
        assert.equal(Reflect.get(rowModel, 'displayMapping'), acceptedMapping);
        assert.equal(rowModel.getMappingVersion(), pageMappingVersion + 1);
        assert.equal(rowModel.getAcceptedProcessingVersion(), pageAcceptedVersion + 1);
        assert.deepEqual(events, [
            'reset',
            'presentation',
            'schedule',
            'paginationChanged:3:3',
            'stateChanged:3:3',
            'modelUpdated:3:3',
        ]);
    });

    test('clamps pagination-only no-ops without processing or side effects', () => {
        let comparatorCalls = 0;
        const { pipeline, events } = createHarness([
            { key: 'id' },
            {
                key: 'score',
                cellDataType: 'number',
                isSortable: true,
                comparator: ({ valueA, valueB }): number => {
                    comparatorCalls++;
                    return Number(valueA) - Number(valueB);
                },
            },
        ]);
        pipeline.applyStatePatch(
            {
                version: 1,
                sort: [{ colId: 'score', direction: 'asc' }],
                pagination: { enabled: true, page: 1, pageSize: 2 },
            },
            'api',
        );
        const rowModel = pipeline.getRowModel();
        assert.ok(rowModel instanceof ClientSideRowModel);
        const acceptedMapping = Reflect.get(rowModel, 'displayMapping');
        const mappingVersion = rowModel.getMappingVersion();
        const acceptedVersion = rowModel.getAcceptedProcessingVersion();
        const versions = pipeline.getVersions();
        comparatorCalls = 0;
        events.length = 0;

        pipeline.applyStatePatch(
            {
                version: 1,
                pagination: { enabled: true, page: 99, pageSize: 2 },
            },
            'api',
        );

        assert.equal(comparatorCalls, 0);
        assert.equal(Reflect.get(rowModel, 'displayMapping'), acceptedMapping);
        assert.equal(rowModel.getMappingVersion(), mappingVersion);
        assert.equal(rowModel.getAcceptedProcessingVersion(), acceptedVersion);
        assert.deepEqual(pipeline.getVersions(), versions);
        assert.deepEqual(events, []);
    });

    test('commits pagination state when the accepted display window is unchanged', () => {
        let comparatorCalls = 0;
        const { pipeline, events } = createHarness([
            { key: 'id' },
            {
                key: 'score',
                cellDataType: 'number',
                isSortable: true,
                comparator: ({ valueA, valueB }): number => {
                    comparatorCalls++;
                    return Number(valueA) - Number(valueB);
                },
            },
        ]);
        pipeline.applyStatePatch(
            {
                version: 1,
                sort: [{ colId: 'score', direction: 'asc' }],
            },
            'api',
        );
        const rowModel = pipeline.getRowModel();
        assert.ok(rowModel instanceof ClientSideRowModel);
        const acceptedMapping = Reflect.get(rowModel, 'displayMapping');
        const mappingVersion = rowModel.getMappingVersion();
        const acceptedVersion = rowModel.getAcceptedProcessingVersion();
        comparatorCalls = 0;
        events.length = 0;

        pipeline.applyStatePatch(
            {
                version: 1,
                pagination: { enabled: true, page: 0, pageSize: 100 },
            },
            'api',
        );

        assert.equal(comparatorCalls, 0);
        assert.equal(Reflect.get(rowModel, 'displayMapping'), acceptedMapping);
        assert.equal(rowModel.getMappingVersion(), mappingVersion);
        assert.equal(rowModel.getAcceptedProcessingVersion(), acceptedVersion + 1);
        assert.deepEqual(events, [
            'reset',
            'presentation',
            'schedule',
            'paginationChanged:2:2',
            'stateChanged:2:2',
            'modelUpdated:2:2',
        ]);
        assert.deepEqual(pipeline.getVersions(), {
            transactionVersion: 2,
            focusVersion: 0,
            selectionVersion: 0,
            modelVersion: 2,
            processingVersion: 3,
            layoutVersion: 0,
        });
    });

    test('keeps mixed processing changes and explicit refreshes on the full path', () => {
        let comparatorCalls = 0;
        const { pipeline } = createHarness([
            { key: 'id' },
            {
                key: 'score',
                cellDataType: 'number',
                isSortable: true,
                comparator: ({ valueA, valueB }): number => {
                    comparatorCalls++;
                    return Number(valueA) - Number(valueB);
                },
            },
        ]);
        pipeline.applyStatePatch(
            {
                version: 1,
                sort: [{ colId: 'score', direction: 'asc' }],
                pagination: { enabled: true, page: 0, pageSize: 1 },
            },
            'api',
        );
        comparatorCalls = 0;

        pipeline.applyStatePatch(
            {
                version: 1,
                sort: [{ colId: 'score', direction: 'desc' }],
                pagination: { enabled: true, page: 1, pageSize: 1 },
            },
            'api',
        );
        assert.ok(comparatorCalls > 0);

        comparatorCalls = 0;
        pipeline.refreshRows();
        assert.ok(comparatorCalls > 0);

        comparatorCalls = 0;
        pipeline.setRowData([...rows]);
        assert.ok(comparatorCalls > 0);
    });

    test('replaces rows and refreshes through one versioned mutation path', () => {
        const { pipeline, events } = createHarness();
        pipeline.setRowData([{ id: 4, score: 40 }]);

        const replacement = pipeline.getRowModel();
        assert.ok(replacement instanceof ClientSideRowModel);
        assert.equal(replacement.getDisplayedRowCount(), 1);
        assert.deepEqual(events, ['presentation', 'schedule', 'modelUpdated:1:1']);

        events.length = 0;
        const dataVersion = replacement.getDataVersion();
        pipeline.refreshRows();
        assert.equal(replacement.getDataVersion(), dataVersion + 1);
        assert.deepEqual(events, ['presentation', 'schedule', 'modelUpdated:2:2']);
        assert.deepEqual(pipeline.getVersions(), {
            transactionVersion: 2,
            focusVersion: 0,
            selectionVersion: 0,
            modelVersion: 2,
            processingVersion: 3,
            layoutVersion: 0,
        });
    });

    test('switches to a direct source and resets unsupported client state', () => {
        const { pipeline, stateModel, events } = createHarness();
        pipeline.applyStatePatch(
            {
                version: 1,
                sort: [{ colId: 'score', direction: 'desc' }],
            },
            'api',
        );
        events.length = 0;

        pipeline.setRowSource({
            getRowCount: () => 1,
            getRow: () => ({ id: 8, score: 80 }),
        });

        assert.ok(pipeline.getRowModel() instanceof DirectRowModel);
        assert.deepEqual(stateModel.getSnapshot().sort, []);
        assert.deepEqual(events, [
            'reset',
            'presentation',
            'schedule',
            'sortChanged:2:2',
            'stateChanged:2:2',
            'modelUpdated:2:2',
        ]);
    });

    test('rolls back state, mapping, hooks, and mutation versions after processing failure', () => {
        const { pipeline, stateModel, events } = createHarness([
            { key: 'id' },
            {
                key: 'score',
                isSortable: true,
                comparator: (): number => {
                    throw new Error('comparison failed');
                },
            },
        ]);
        const rowModel = pipeline.getRowModel();
        assert.ok(rowModel instanceof ClientSideRowModel);
        const acceptedVersion = rowModel.getAcceptedProcessingVersion();

        assert.throws(
            () =>
                pipeline.applyStatePatch(
                    {
                        version: 1,
                        sort: [{ colId: 'score', direction: 'asc' }],
                    },
                    'api',
                ),
            (error: unknown) => error instanceof GridValueError && error.operation === 'comparator',
        );

        assert.deepEqual(stateModel.getSnapshot().sort, []);
        assert.equal(rowModel.getAcceptedProcessingVersion(), acceptedVersion);
        assert.deepEqual(pipeline.getVersions(), {
            transactionVersion: 0,
            focusVersion: 0,
            selectionVersion: 0,
            modelVersion: 0,
            processingVersion: 1,
            layoutVersion: 0,
        });
        assert.deepEqual(events, ['error:0:0']);
    });

    test('blocks reentrant commands during event delivery', () => {
        const { pipeline, eventService } = createHarness();
        let reentrantError: unknown;
        eventService.addEventListener('modelUpdated', () => {
            try {
                pipeline.refreshRows();
            } catch (error) {
                reentrantError = error;
            }
        });

        pipeline.refreshRows();
        assert.match(String(reentrantError), /Cannot mutate grid during event dispatch/);
    });
});
