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
    columnDefs: readonly ColumnDef<TestRow>[] = [
        { key: 'id' },
        { key: 'score', isSortable: true },
    ],
): {
    pipeline: GridCommandPipeline<TestRow>;
    stateModel: GridStateModel;
    eventService: GridEventService;
    events: string[];
} {
    const events: string[] = [];
    const columnModel = new ColumnModel(columnDefs);
    const stateModel = new GridStateModel(
        undefined,
        (colId) => columnModel.hasColumn(colId),
    );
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
            resetScrollTop: (): void => { events.push('reset'); },
            updatePresentation: (): void => { events.push('presentation'); },
            scheduleRender: (): void => { events.push('schedule'); },
        },
    });
    pipeline.initialize();
    events.length = 0;
    return { pipeline, stateModel, eventService, events };
}

describe('GridCommandPipeline', () => {
    test('applies state atomically and preserves render and event order', () => {
        const { pipeline, events } = createHarness();

        pipeline.applyStatePatch({
            version: 1,
            sort: [{ colId: 'score', direction: 'asc' }],
        }, 'api');

        const rowModel = pipeline.getRowModel();
        assert.ok(rowModel instanceof ClientSideRowModel);
        assert.deepEqual([0, 1, 2].map((index) => rowModel.getSourceIndex(index)), [1, 0, 2]);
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
            modelVersion: 1,
            processingVersion: 2,
        });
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
            modelVersion: 2,
            processingVersion: 3,
        });
    });

    test('switches to a direct source and resets unsupported client state', () => {
        const { pipeline, stateModel, events } = createHarness();
        pipeline.applyStatePatch({
            version: 1,
            sort: [{ colId: 'score', direction: 'desc' }],
        }, 'api');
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
            () => pipeline.applyStatePatch({
                version: 1,
                sort: [{ colId: 'score', direction: 'asc' }],
            }, 'api'),
            (error: unknown) => error instanceof GridValueError &&
                error.operation === 'comparator',
        );

        assert.deepEqual(stateModel.getSnapshot().sort, []);
        assert.equal(rowModel.getAcceptedProcessingVersion(), acceptedVersion);
        assert.deepEqual(pipeline.getVersions(), {
            transactionVersion: 0,
            modelVersion: 0,
            processingVersion: 1,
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

