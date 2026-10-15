import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { GridCommandPipeline } from '../src/grid/GridCommandPipeline.ts';
import { GridStateModel } from '../src/grid/GridStateModel.ts';
import { GridEventService } from '../src/grid/GridEventService.ts';
import { ColumnModel } from '../src/model/ColumnModel.ts';
import { ClientSideRowModel, DirectRowModel } from '../src/model/RowModel.ts';
import { ValueService } from '../src/model/ValueService.ts';
import type { ColumnLayoutContext } from '../src/model/ColumnLayout.ts';
import type { FocusChangedEvent, FocusPosition } from '../src/types.ts';

function harness(
    unavailable = false,
    onDom?: (pipeline: GridCommandPipeline<{ id: number }>) => void,
): {
    pipeline: GridCommandPipeline<{ id: number }>;
    events: FocusChangedEvent[];
    effects: string[];
    setReachable: (value: boolean) => void;
} {
    const columns = new ColumnModel<{ id: number }>([{ key: 'id', colId: 'a' }]);
    const events: FocusChangedEvent[] = [];
    const effects: string[] = [];
    let reachable = true;
    const service = new GridEventService();
    service.addEventListener('focusChanged', (event) => events.push(event));
    service.addEventListener('modelUpdated', () => effects.push('model'));
    service.addEventListener('stateChanged', () => effects.push('state'));
    const pipeline = new GridCommandPipeline<{ id: number }>({
        rowModel: unavailable
            ? new DirectRowModel<{ id: number }>({
                  getRowCount: (): number => 3,
                  getRow: (): undefined => undefined,
              })
            : new ClientSideRowModel([{ id: 1 }, { id: 2 }, { id: 3 }]),
        rowIdentity: unavailable
            ? null
            : { kind: 'getter', sourceProvided: false, getRowId: (row): string => String(row.id) },
        columnModel: columns,
        stateModel: new GridStateModel(undefined, (id) => columns.hasColumn(id)),
        valueService: new ValueService<{ id: number }>(),
        eventService: service,
        hooks: {
            resetScrollTop: (): number => effects.push('scroll'),
            scheduleRender: (): number => effects.push('schedule'),
            updatePresentation: (): number => effects.push('presentation'),
            canFocus: (): boolean => reachable,
            captureColumnContext: (): ColumnLayoutContext => ({
                availableWidth: 400,
                minCenterWidth: 80,
                isMeasurable: true,
                direction: 'ltr',
            }),
            ensureVisible: (): boolean => {
                effects.push('ensure');
                return reachable;
            },
            focusDom: (): void => {
                effects.push('dom');
                onDom?.(pipeline);
            },
        },
    });
    pipeline.initialize();
    return {
        pipeline,
        events,
        effects,
        setReachable: (value): void => {
            reachable = value;
        },
    };
}

describe('Focus command ownership', () => {
    test('projection guard does not retain a replaced row model through logical focus', () => {
        const { pipeline } = harness();
        pipeline.setFocusedCell({ row: { displayIndex: 0 }, colId: 'a' });
        const previous = pipeline.getRowModel();
        pipeline.setRowData([{ id: 4 }]);
        assert.equal(Object.values(pipeline).includes(previous), false);
        assert.equal(pipeline.isFocusProjectionCurrent(), true);
        assert.deepEqual(pipeline.getFocusPosition(), {
            kind: 'cell',
            displayIndex: 0,
            rowId: '4',
            colId: 'a',
        });
        pipeline.setFocusedCell({ row: { displayIndex: 0 }, colId: 'a' }, { focusDom: false });
        assert.equal(pipeline.isFocusProjectionCurrent(), true);
    });
    test('native DOM-focus callbacks cannot create a nested interaction transaction', () => {
        const { pipeline, events } = harness(false, (pipeline): void => {
            assert.throws(
                () => pipeline.setFocusedHeader('a', { focusDom: false }),
                /event dispatch/,
            );
        });
        pipeline.setFocusedCell({ row: { displayIndex: 0 }, colId: 'a' });
        assert.equal(events.length, 1);
        assert.equal(pipeline.getFocusPosition()?.kind, 'cell');
    });
    test('publishes only logical focus and one typed event without processing/model changes', () => {
        const { pipeline, events, effects } = harness();
        const before = pipeline.getVersions();
        const state = pipeline.getState();
        assert.equal(pipeline.setFocusedCell({ row: { displayIndex: 1 }, colId: 'a' }), true);
        const focus: FocusPosition = { kind: 'cell', rowId: '2', displayIndex: 1, colId: 'a' };
        assert.deepEqual(pipeline.getFocusPosition(), focus);
        assert.deepEqual(effects, ['ensure', 'schedule', 'dom']);
        assert.equal(events.length, 1);
        assert.equal(events[0].type, 'focusChanged');
        assert.deepEqual(events[0].focus, focus);
        assert.equal(events[0].previousFocus, null);
        assert.equal(events[0].focusVersion, 1);
        assert.deepEqual(pipeline.getState(), state);
        assert.equal(pipeline.getVersions().modelVersion, before.modelVersion);
        assert.equal(pipeline.getVersions().processingVersion, before.processingVersion);
        assert.equal(pipeline.getVersions().layoutVersion, before.layoutVersion);
        assert.equal(pipeline.getVersions().transactionVersion, before.transactionVersion + 1);
    });

    test('no-op preserves logical revisions/render/events but honors explicit DOM/ensure intent', () => {
        const { pipeline, events, effects } = harness();
        const cell = { row: { displayIndex: 0 }, colId: 'a' } as const;
        pipeline.setFocusedCell(cell);
        const versions = pipeline.getVersions();
        const focus = pipeline.getFocusPosition();
        effects.length = 0;
        pipeline.setFocusedCell(cell);
        assert.deepEqual(effects, ['ensure', 'dom']);
        assert.deepEqual(pipeline.getVersions(), versions);
        assert.equal(pipeline.getFocusPosition(), focus);
        assert.equal(events.length, 1);
        effects.length = 0;
        pipeline.setFocusedCell(cell, { focusDom: false, ensureVisible: false });
        assert.deepEqual(effects, []);
    });

    test('invalid/missing/clipped requests reject before focus, DOM or versions change', () => {
        const { pipeline, effects, setReachable } = harness();
        const before = pipeline.getVersions();
        assert.throws(() => pipeline.setFocusedHeader('missing'), /Unknown or hidden/);
        assert.throws(
            () => pipeline.setFocusedCell({ row: { displayIndex: -1 }, colId: 'a' }),
            /safe/,
        );
        assert.throws(
            () =>
                pipeline.setFocusedHeader('a', { focusDom: 'bad' } as unknown as {
                    focusDom: boolean;
                }),
            /boolean/,
        );
        assert.equal(pipeline.setFocusedCell({ row: { rowId: 'missing' }, colId: 'a' }), false);
        setReachable(false);
        assert.equal(pipeline.setFocusedHeader('a'), false);
        assert.equal(
            pipeline.setFocusedCell(
                { row: { displayIndex: 0 }, colId: 'a' },
                { ensureVisible: false },
            ),
            false,
        );
        assert.equal(pipeline.getFocusPosition(), null);
        assert.deepEqual(pipeline.getVersions(), before);
        assert.deepEqual(effects, []);
    });

    test('placeholder index focus has null identity; ID addressing remains unsupported', () => {
        const { pipeline } = harness(true);
        assert.equal(pipeline.setFocusedCell({ row: { displayIndex: 2 }, colId: 'a' }), true);
        assert.deepEqual(pipeline.getFocusPosition(), {
            kind: 'cell',
            displayIndex: 2,
            rowId: null,
            colId: 'a',
        });
        assert.throws(
            () => pipeline.setFocusedCell({ row: { rowId: '2' }, colId: 'a' }),
            /not supported/,
        );
    });

    test('header, clear, callback guards and destroyed ownership are explicit', () => {
        const { pipeline, events } = harness();
        pipeline.setFocusedHeader('a', { focusDom: false });
        assert.deepEqual(pipeline.getFocusPosition(), { kind: 'header', colId: 'a' });
        assert.throws(
            () => pipeline.runValueProcessing(() => pipeline.setFocusedHeader('a')),
            /value processing/,
        );
        assert.throws(
            () => pipeline.runMenuProvider(() => pipeline.setFocusedCell(null)),
            /menu provider/,
        );
        pipeline.setFocusedCell(null, { focusDom: false });
        assert.equal(pipeline.getFocusPosition(), null);
        assert.equal(events.length, 2);
        pipeline.destroy();
        assert.throws(() => pipeline.setFocusedHeader('a'), /destroyed/);
    });
});
