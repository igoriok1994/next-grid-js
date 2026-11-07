import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { GridCommandPipeline } from '../src/grid/GridCommandPipeline.ts';
import { GridStateModel } from '../src/grid/GridStateModel.ts';
import { GridEventService } from '../src/grid/GridEventService.ts';
import { ColumnModel } from '../src/model/ColumnModel.ts';
import { ClientSideRowModel, DirectRowModel } from '../src/model/RowModel.ts';
import { ValueService } from '../src/model/ValueService.ts';
import { normalizeFillOptions, prepareFillPlan } from '../src/data/client/CellFill.ts';
import { GridTransactionQueue } from '../src/grid/GridTransactionQueue.ts';
import type {
    ColumnDef,
    GridEventMap,
    GridEventType,
    RowSource,
    HistoryOptions,
    FillOptions,
    RowTransactionResult,
} from '../src/types.ts';
import type { CellValueChange, CellMutationResult } from '../src/index.ts';

interface Row {
    id: string;
    value: number;
    other: number;
}
interface Harness {
    pipeline: GridCommandPipeline<Row>;
    events: GridEventMap[GridEventType][];
    counts: { frames: number; presentation: number };
    fail: { presentation: boolean };
    service: GridEventService;
}
const rows: readonly Row[] = Object.freeze([
    Object.freeze({ id: 'a', value: 3, other: 8 }),
    Object.freeze({ id: 'b', value: 1, other: 9 }),
]);
function harness(
    options: {
        columns?: readonly ColumnDef<Row>[];
        source?: RowSource<Row>;
        noIdentity?: boolean;
        history?: false | HistoryOptions;
        fill?: false | FillOptions;
    } = {},
): Harness {
    const columns = new ColumnModel<Row>(
        options.columns ?? [
            { key: 'id', isEditable: true },
            {
                key: 'value',
                isEditable: true,
                isSortable: true,
                isFilterable: true,
                cellDataType: 'number',
            },
            { key: 'other', isEditable: true, cellDataType: 'number' },
        ],
    );
    const events: GridEventMap[GridEventType][] = [];
    const service = new GridEventService();
    for (const type of [
        'rowDataChanged',
        'cellValuesChanged',
        'cellEditRequest',
        'modelUpdated',
        'error',
        'historyChanged',
    ] as const)
        service.addEventListener(type, (event) => events.push(event));
    const counts = { frames: 0, presentation: 0 };
    const fail = { presentation: false };
    const pipeline = new GridCommandPipeline<Row>({
        rowModel: options.source
            ? new DirectRowModel(options.source)
            : new ClientSideRowModel(rows),
        rowIdGetter: options.noIdentity ? undefined : (row): string => row.id,
        history: options.history,
        fill: options.fill,
        stateModel: new GridStateModel(undefined, (id) => columns.hasColumn(id)),
        columnModel: columns,
        valueService: new ValueService<Row>(),
        eventService: service,
        hooks: {
            resetScrollTop: (): void => {},
            updatePresentation: (): void => {},
            scheduleRender: (): void => {
                counts.frames++;
            },
            preparePresentation: () => {
                if (fail.presentation) throw new Error('presentation failed');
                return (): void => {
                    counts.presentation++;
                };
            },
        },
    });
    pipeline.initialize();
    events.length = 0;
    return { pipeline, events, counts, fail, service };
}
const cell = (rowId: string, colId = 'value'): { row: { rowId: string }; colId: string } => ({
    row: { rowId },
    colId,
});

describe('History through the shared command owner', () => {
    test('undo does not flush queued data commands; the later batch records against the restored source', async () => {
        const h = harness({ history: {} });
        h.pipeline.applyCellChanges([{ cell: cell('a'), newValue: 7 }]);
        const microtasks: (() => void)[] = [];
        const queue = new GridTransactionQueue<Row>({
            getDataEpoch: (): string => h.pipeline.getIdentityModel().getDataEpoch(),
            runValueProcessing: <R>(work: () => R): R => h.pipeline.runValueProcessing(work),
            apply: (commands): Readonly<RowTransactionResult> =>
                h.pipeline.applyRowTransactions(commands),
            scheduleMicrotask: (work): void => {
                microtasks.push(work);
            },
        });
        const pending = queue.enqueue({
            update: [{ rowId: 'a', data: { id: 'a', value: 8, other: 12 } }],
        });
        h.pipeline.undo();
        assert.equal(h.pipeline.getRowModel().getSourceRow(0)!.value, 3);
        assert.equal(h.pipeline.getHistoryState().redoCount, 1);
        const flushed = await queue.flush();
        assert.equal(await pending, flushed);
        assert.equal(h.pipeline.getRowModel().getSourceRow(0)!.value, 8);
        assert.equal(h.pipeline.getHistoryState().undoCount, 1);
        assert.equal(h.pipeline.getHistoryState().redoCount, 0);
        const state = h.pipeline.getHistoryState();
        microtasks[0]();
        assert.deepEqual(h.pipeline.getHistoryState(), state);
        queue.destroy();
    });

    test('explicit history clear changes only transient revisions and releases both directions without a render', () => {
        const h = harness({ history: {} });
        h.pipeline.applyCellChanges([{ cell: cell('a'), newValue: 7 }]);
        h.pipeline.undo();
        h.events.length = 0;
        const versions = h.pipeline.getVersions();
        const frames = h.counts.frames;
        assert.equal(h.pipeline.clearHistory(), true);
        assert.equal(h.pipeline.clearHistory(), false);
        assert.equal(h.pipeline.getVersions().modelVersion, versions.modelVersion);
        assert.equal(h.pipeline.getVersions().transactionVersion, versions.transactionVersion + 1);
        assert.equal(h.counts.frames, frames);
        assert.deepEqual(
            h.events.map((event) => event.type),
            ['historyChanged'],
        );
        assert.equal(h.pipeline.getHistoryState().retainedRows, 0);
        assert.equal(h.pipeline.getHistoryState().retainedCells, 0);
    });

    test('one bulk cell command replays exact immutable rows without invoking parsers or setters again', () => {
        let parses = 0;
        let setters = 0;
        const h = harness({
            history: {},
            columns: [
                { key: 'id', isEditable: true },
                {
                    key: 'value',
                    isEditable: true,
                    valueParser: ({ newValue }): number => {
                        parses++;
                        return Number(newValue) + 1;
                    },
                    valueSetter: ({ data, newValue }): Row => {
                        setters++;
                        return { ...data, value: Number(newValue), other: 99 };
                    },
                },
            ],
        });
        const before = h.pipeline.getRowModel().getSourceRow(0);
        h.pipeline.applyCellChanges([{ cell: cell('a'), newValue: '6' }]);
        assert.equal(h.pipeline.getHistoryState().undoCount, 1);
        const accepted = h.pipeline.getRowModel().getSourceRow(0);
        h.events.length = 0;
        assert.equal(h.pipeline.undo().status, 'applied');
        assert.equal(h.pipeline.getRowModel().getSourceRow(0), before);
        assert.equal(h.pipeline.getHistoryState().redoCount, 1);
        assert.equal(h.pipeline.redo().status, 'applied');
        assert.equal(h.pipeline.getRowModel().getSourceRow(0), accepted);
        assert.deepEqual({ parses, setters }, { parses: 1, setters: 1 });
        assert.deepEqual(
            h.events
                .filter((event) => event.type === 'cellValuesChanged')
                .map((event) => [
                    event.origin,
                    event.changes[0].oldValue,
                    event.changes[0].newValue,
                ]),
            [
                ['undo', 7, 3],
                ['redo', 3, 7],
            ],
        );
        assert.deepEqual(
            h.events
                .filter((event) => event.type === 'historyChanged')
                .map((event) => event.reason),
            ['undo', 'redo'],
        );
    });

    test('large structural undo merges positions without repeatedly copying the source order', () => {
        for (const stride of [1, 7]) {
            const h = harness({ history: {} });
            const source = Array.from({ length: 100_000 }, (_, index) => ({
                id: String(index),
                value: index,
                other: 0,
            }));
            h.pipeline.setRowData(source);
            h.pipeline.applyRowTransaction({
                remove: Array.from({ length: 10_000 }, (_, index) => String(index * stride)),
            });
            const original = Array.prototype.slice;
            let copiedOrderPositions = 0;
            Array.prototype.slice = function (
                this: unknown[],
                start?: number,
                end?: number,
            ): unknown[] {
                if (this.length > 1000 && typeof this[0] === 'number')
                    copiedOrderPositions += Math.max(0, (end ?? this.length) - (start ?? 0));
                return original.call(this, start, end) as unknown[];
            };
            try {
                assert.equal(h.pipeline.undo().status, 'applied');
            } finally {
                Array.prototype.slice = original;
            }
            assert.ok(
                copiedOrderPositions <= source.length * 2,
                `Structural replay copied ${copiedOrderPositions} numeric order positions`,
            );
            const restored = h.pipeline.getRowModel();
            assert.equal(restored.getSourceRowCount(), source.length);
            for (let index = 0; index < source.length; index++)
                assert.equal(restored.getSourceRow(index), source[index]);
            assert.equal(h.pipeline.getHistoryState().redoCount, 1);
            assert.equal(h.pipeline.redo().status, 'applied');
            assert.equal(h.pipeline.getRowModel().getSourceRowCount(), 90_000);
            h.pipeline.destroy();
        }
    });

    test('structural batches restore disjoint source positions and renamed keys in one entry', () => {
        const h = harness({ history: {} });
        h.pipeline.setRowData([
            { id: 'a', value: 1, other: 0 },
            { id: 'b', value: 2, other: 0 },
            { id: 'c', value: 3, other: 0 },
            { id: 'd', value: 4, other: 0 },
        ]);
        const ids = (): string[] =>
            Array.from(
                { length: h.pipeline.getRowModel().getSourceRowCount() },
                (_, index) => h.pipeline.getRowModel().getSourceRow(index)!.id,
            );
        h.pipeline.applyRowTransactions([
            {
                remove: ['a', 'c'],
                update: [{ rowId: 'b', data: { id: 'renamed', value: 9, other: 0 } }],
            },
            { add: [{ id: 'x', value: 5, other: 0 }], addIndex: 1 },
        ]);
        assert.deepEqual(ids(), ['renamed', 'x', 'd']);
        assert.equal(h.pipeline.getHistoryState().undoCount, 1);
        h.pipeline.undo();
        assert.deepEqual(ids(), ['a', 'b', 'c', 'd']);
        h.pipeline.redo();
        assert.deepEqual(ids(), ['renamed', 'x', 'd']);
    });

    test('failed replay or source replacement retains cursor and data; accepted refresh clears it', () => {
        const h = harness({ history: {} });
        h.pipeline.applyCellChanges([{ cell: cell('a'), newValue: 7 }]);
        const state = h.pipeline.getHistoryState();
        const rows = h.pipeline.getRowModel();
        const versions = h.pipeline.getVersions();
        h.fail.presentation = true;
        assert.throws(() => h.pipeline.undo(), /presentation/);
        assert.throws(
            () => h.pipeline.setRowData([{ id: 'new', value: 1, other: 0 }]),
            /presentation/,
        );
        assert.equal(h.pipeline.getRowModel(), rows);
        assert.deepEqual(h.pipeline.getHistoryState(), state);
        assert.deepEqual(h.pipeline.getVersions(), versions);
        h.fail.presentation = false;
        h.pipeline.undo();
        h.pipeline.refreshRows();
        assert.equal(h.pipeline.getHistoryState().redoCount, 0);
        assert.equal(h.pipeline.redo().status, 'empty');
    });

    test('no-op/rejected changes preserve redo; an accepted new change invalidates it', () => {
        const h = harness({ history: {} });
        h.pipeline.applyCellChanges([{ cell: cell('a'), newValue: 7 }]);
        h.pipeline.undo();
        const state = h.pipeline.getHistoryState();
        h.pipeline.applyCellChanges([{ cell: cell('a'), newValue: 3 }]);
        assert.equal(
            h.pipeline.applyCellChanges([{ cell: cell('a'), newValue: 'bad' }]).status,
            'invalid',
        );
        assert.deepEqual(h.pipeline.getHistoryState(), state);
        h.pipeline.applyCellChanges([{ cell: cell('b'), newValue: 8 }]);
        assert.equal(h.pipeline.getHistoryState().redoCount, 0);
        assert.equal(h.pipeline.getHistoryState().undoCount, 1);
    });

    test('post-commit observer failure still advances replay and history observers see final data', () => {
        const h = harness({ history: {} });
        h.pipeline.applyCellChanges([{ cell: cell('a'), newValue: 7 }]);
        let observed: unknown;
        h.service.addEventListener('historyChanged', (event) => {
            observed = [
                event.history.undoCount,
                event.history.redoCount,
                h.pipeline.getRowModel().getSourceRow(0)!.value,
            ];
            assert.throws(() => h.pipeline.undo(), /event dispatch/);
            assert.throws(() => h.pipeline.destroy(), /event dispatch/);
            throw new Error('Observer failed');
        });
        assert.throws(() => h.pipeline.undo(), AggregateError);
        assert.deepEqual(observed, [0, 1, 3]);
        assert.equal(h.pipeline.getHistoryState().undoCount, 0);
        assert.equal(h.pipeline.getHistoryState().redoCount, 1);
    });

    test('generated value updates replay within an epoch, structural updates and budgets clear the chain', () => {
        const h = harness({ history: { maxRows: 2 }, noIdentity: true });
        const target = { row: { displayIndex: 0 }, colId: 'value' };
        h.pipeline.applyCellChanges([{ cell: target, newValue: 7 }]);
        assert.equal(h.pipeline.getHistoryState().undoCount, 1);
        h.pipeline.undo();
        assert.equal(h.pipeline.getRowModel().getSourceRow(0)!.value, 3);
        h.pipeline.redo();
        h.pipeline.applyRowTransaction({ add: [{ id: 'c', value: 8, other: 0 }] });
        assert.equal(h.pipeline.getHistoryState().undoCount, 0);
        const stable = harness({ history: { maxRows: 2 } });
        stable.pipeline.applyCellChanges([{ cell: cell('a'), newValue: 7 }]);
        stable.pipeline.applyCellChanges([
            { cell: cell('a'), newValue: 8 },
            { cell: cell('b'), newValue: 9 },
        ]);
        assert.equal(stable.pipeline.getHistoryState().undoCount, 0);
    });

    test('disabled storage stays absent and direct requests are never undoable', () => {
        const h = harness();
        h.pipeline.applyCellChanges([{ cell: cell('a'), newValue: 7 }]);
        assert.equal(h.pipeline.getHistoryState().enabled, false);
        assert.equal(Reflect.get(h.pipeline, 'historyModel'), null);
        assert.equal(h.pipeline.undo().status, 'disabled');
        const direct = harness({
            history: {},
            source: {
                getRowCount: (): number => 1_000_000,
                getRow: (): Row => ({ id: 'a', value: 1, other: 0 }),
            },
        });
        assert.equal(
            direct.pipeline.applyCellChanges([
                { cell: { row: { displayIndex: 0 }, colId: 'value' }, newValue: 7 },
            ]).status,
            'requested',
        );
        assert.equal(direct.pipeline.getHistoryState().undoCount, 0);
        assert.equal(Reflect.get(direct.pipeline, 'historyModel'), null);
    });
});

describe('Atomic fill commands', () => {
    test('fill options reject malformed limits and pure tiling handles negative row and column offsets', () => {
        assert.equal(normalizeFillOptions(undefined), false);
        assert.deepEqual(normalizeFillOptions({}), { maxCells: 10_000, showHandle: true });
        for (const value of [
            null,
            true,
            [],
            { maxCells: null },
            { maxCells: 0 },
            { maxCells: 10_001 },
            { showHandle: null },
            { showHandle: 1 },
            { unknown: true },
        ])
            assert.throws(() => normalizeFillOptions(value as FillOptions), /fill/i);
        const at = (
            row: number,
            colId: string,
        ): { row: { displayIndex: number }; colId: string } => ({
            row: { displayIndex: row },
            colId,
        });
        const plan = prepareFillPlan(
            { start: at(2, 'c'), end: at(3, 'd') },
            { start: at(0, 'a'), end: at(3, 'd') },
            {
                rowCount: 4,
                columns: ['a', 'b', 'c', 'd'],
                getSourceIndex: (index): number => index,
                getDisplayIndexById: (): undefined => undefined,
            },
            16,
        );
        assert.deepEqual(
            plan.targets.map((target) => target.sample),
            [0, 1, 0, 1, 2, 3, 2, 3, 0, 1, 2, 3],
        );
    });

    test('full-width fill rejection precedes every source sample read', () => {
        const cell = (displayIndex: number): { row: { displayIndex: number }; colId: string } => ({
            row: { displayIndex },
            colId: 'value',
        });
        let reads = 0;
        assert.throws(
            () =>
                prepareFillPlan(
                    { start: cell(0), end: cell(0) },
                    { start: cell(0), end: cell(2) },
                    {
                        rowCount: 3,
                        columns: ['value'],
                        getDisplayIndexById: (): undefined => undefined,
                        getSourceIndex: (index): number => {
                            reads++;
                            return index;
                        },
                        assertCellRows: (): never => {
                            throw new Error('Full-width row has no cells');
                        },
                    },
                    10,
                ),
            /Full-width/,
        );
        assert.equal(reads, 0);
    });

    test('samples every raw source value before any target parser runs', () => {
        let generation = 0;
        const calls: string[] = [];
        const h = harness({
            fill: {},
            columns: [
                {
                    key: 'value',
                    isEditable: true,
                    valueGetter: ({ data }): number => {
                        calls.push(`value:${data.id}`);
                        return data.value + (data.id === 'a' ? generation : 0);
                    },
                    valueParser: ({ newValue }): unknown => {
                        calls.push('parse');
                        generation = 100;
                        return newValue;
                    },
                },
                {
                    key: 'other',
                    isEditable: true,
                    valueGetter: ({ data }): number => {
                        calls.push(`other:${data.id}`);
                        return data.other + (data.id === 'a' ? generation : 0);
                    },
                },
            ],
        });
        const result = h.pipeline.fillCells(
            { start: cell('a'), end: cell('a', 'other') },
            { start: cell('a'), end: cell('b', 'other') },
        );
        assert.equal(result?.status, 'applied');
        assert.deepEqual(calls.slice(0, 2), ['value:a', 'other:a']);
        assert.equal(calls.filter((call) => call === 'value:a').length, 1);
        assert.equal(calls.filter((call) => call === 'other:a').length, 1);
        assert.deepEqual(h.pipeline.getRowModel().getSourceRow(1), { id: 'b', value: 3, other: 8 });
    });

    test('raw pattern snapshots tile into one accepted command and one undo entry', () => {
        const h = harness({ history: {}, fill: {} });
        const source = { start: cell('a'), end: cell('a', 'other') };
        const target = { start: cell('a'), end: cell('b', 'other') };
        const versions = h.pipeline.getVersions();
        const frames = h.counts.frames;
        const result = h.pipeline.fillCells(source, target);
        assert.equal(result?.status, 'applied');
        assert.deepEqual(h.pipeline.getRowModel().getSourceRow(1), { id: 'b', value: 3, other: 8 });
        assert.equal(h.pipeline.getVersions().modelVersion, versions.modelVersion + 1);
        assert.equal(h.counts.frames, frames + 1);
        assert.equal(h.pipeline.getHistoryState().undoCount, 1);
        assert.equal(h.events.find((event) => event.type === 'cellValuesChanged')?.origin, 'fill');
        h.pipeline.undo();
        assert.deepEqual(h.pipeline.getRowModel().getSourceRow(1), rows[1]);
    });

    test('reverse endpoints and expansion above/left use positive modulo without changing source cells', () => {
        const h = harness({ fill: {} });
        const result = h.pipeline.fillCells(
            { start: cell('b', 'other'), end: cell('b') },
            { start: cell('b', 'other'), end: cell('a') },
        );
        assert.equal(result?.status, 'applied');
        assert.deepEqual(h.pipeline.getRowModel().getSourceRow(0), { id: 'a', value: 1, other: 9 });
        assert.equal(h.pipeline.getRowModel().getSourceRow(1), rows[1]);
    });

    test('source-only fill is a no-op; invalid/readonly target rejects the whole command', () => {
        const h = harness({
            history: {},
            fill: {},
            columns: [{ key: 'value', isEditable: true }, { key: 'other' }],
        });
        const source = { start: cell('a'), end: cell('a') };
        assert.equal(h.pipeline.fillCells(source, source)?.status, 'unchanged');
        const previous = h.pipeline.getRowModel();
        assert.equal(
            h.pipeline.fillCells(source, { start: cell('a'), end: cell('b', 'other') })?.status,
            'readonly',
        );
        assert.equal(h.pipeline.getRowModel(), previous);
        assert.equal(h.pipeline.getHistoryState().undoCount, 0);
    });

    test('limits and target containment reject before reading lazy rows; direct fill requests never write', () => {
        let reads = 0;
        const h = harness({
            fill: { maxCells: 4 },
            noIdentity: true,
            source: {
                getRowCount: (): number => 1_000_000,
                getRow: (index): Row => {
                    reads++;
                    return { id: `r${index}`, value: 5 + index, other: 8 + index };
                },
            },
        });
        const cellAt = (index: number): { row: { displayIndex: number }; colId: string } => ({
            row: { displayIndex: index },
            colId: 'value',
        });
        const source = { start: cellAt(0), end: cellAt(0) };
        reads = 0;
        assert.throws(
            () => h.pipeline.fillCells(source, { start: cellAt(0), end: cellAt(999_999) }),
            /limit/,
        );
        assert.equal(reads, 0);
        assert.throws(
            () => h.pipeline.fillCells(source, { start: cellAt(1), end: cellAt(2) }),
            /contain/,
        );
        assert.equal(reads, 0);
        const result = h.pipeline.fillCells(source, { start: cellAt(0), end: cellAt(1) });
        assert.equal(result?.status, 'requested');
        const request = h.pipeline.fillCells(
            { start: cellAt(0), end: { row: { displayIndex: 0 }, colId: 'other' } },
            { start: cellAt(0), end: { row: { displayIndex: 1 }, colId: 'other' } },
        );
        assert.equal(request?.status, 'requested');
        assert.equal(h.events.filter((event) => event.type === 'cellEditRequest').length, 2);
        assert.equal(h.pipeline.getHistoryState().undoCount, 0);
    });

    test('disabled fill returns null without source reads or validating unused ranges', () => {
        const h = harness();
        const before = h.pipeline.getVersions();
        assert.equal(h.pipeline.fillCells(null as never, null as never), null);
        assert.deepEqual(h.pipeline.getVersions(), before);
    });
});

describe('Atomic cell mutation commands', () => {
    test('an unchanged cell in a composed row is omitted from change metadata', () => {
        const h = harness();
        const result = h.pipeline.applyCellChanges([
            { cell: cell('a'), newValue: 7 },
            { cell: cell('a', 'other'), newValue: 8 },
        ]);
        if (result.status !== 'applied') assert.fail('expected applied');
        assert.deepEqual(
            result.changes.map((change) => change.colId),
            ['value'],
        );
        assert.equal(h.pipeline.getRowModel().getSourceRow(0)?.other, 8);
    });

    test('composes immutable row changes with one commit and shared event versions', () => {
        const h = harness();
        const before = h.pipeline.getVersions();
        const frames = h.counts.frames;
        const changes: readonly Readonly<CellValueChange>[] = [
            { cell: cell('a'), newValue: '7' },
            { cell: cell('a', 'other'), newValue: '12' },
        ];
        const result: Readonly<CellMutationResult> = h.pipeline.applyCellChanges(changes);
        assert.equal(result.status, 'applied');
        assert.equal(h.pipeline.getRowModel().getSourceRow(0)?.value, 7);
        assert.equal(h.pipeline.getRowModel().getSourceRow(0)?.other, 12);
        assert.equal(rows[0].value, 3);
        assert.equal(h.pipeline.getRowModel().getSourceRow(1), rows[1]);
        assert.equal(h.counts.frames, frames + 1);
        assert.equal(h.pipeline.getVersions().modelVersion, before.modelVersion + 1);
        assert.deepEqual(
            h.events.map((event) => event.type),
            ['rowDataChanged', 'cellValuesChanged', 'modelUpdated'],
        );
        for (const event of h.events) {
            assert.equal(event.transactionVersion, before.transactionVersion + 1);
            assert.equal(event.modelVersion, before.modelVersion + 1);
        }
        if (result.status !== 'applied') assert.fail('expected applied');
        assert.deepEqual(
            result.changes.map((change) => [change.oldValue, change.newValue]),
            [
                [3, 7],
                [8, 12],
            ],
        );
        assert.ok(
            Object.isFrozen(result) &&
                Object.isFrozen(result.changes) &&
                Object.isFrozen(result.changes[0]),
        );
    });

    test('invalid/read-only/unavailable targets reject the complete packet without publication', () => {
        const h = harness({
            columns: [
                {
                    key: 'value',
                    isEditable: true,
                    cellDataType: 'number',
                    valueValidator: (p): 'Too large' | null =>
                        Number(p.newValue) > 10 ? 'Too large' : null,
                },
                { key: 'other' },
            ],
        });
        const model = h.pipeline.getRowModel();
        const versions = h.pipeline.getVersions();
        const counts = { ...h.counts };
        for (const [target, newValue, status] of [
            [cell('b'), 20, 'invalid'],
            [cell('b', 'other'), 4, 'readonly'],
            [cell('missing'), 4, 'unavailable'],
        ] as const) {
            const result = h.pipeline.applyCellChanges([
                { cell: cell('a'), newValue: 5 },
                { cell: target, newValue },
            ]);
            assert.equal(result.status, status);
            assert.equal(h.pipeline.getRowModel(), model);
            assert.deepEqual(h.pipeline.getVersions(), versions);
            assert.deepEqual(h.counts, counts);
            assert.equal(h.events.length, 0);
        }
    });

    test('stale guards and equality return before setters, versions, events or frames', () => {
        let setters = 0;
        const h = harness({
            columns: [
                {
                    key: 'value',
                    isEditable: true,
                    valueSetter: (p): { value: number; id: string; other: number } => {
                        setters++;
                        return { ...p.data, value: Number(p.newValue) };
                    },
                },
            ],
        });
        const before = h.pipeline.getVersions();
        const counts = { ...h.counts };
        assert.equal(
            h.pipeline.applyCellChanges([{ cell: cell('a'), newValue: 8 }], { dataEpoch: 'old' })
                .status,
            'stale',
        );
        assert.equal(
            h.pipeline.applyCellChanges([{ cell: cell('a'), newValue: 8 }], {
                modelVersion: before.modelVersion + 1,
            }).status,
            'stale',
        );
        assert.equal(
            h.pipeline.applyCellChanges([{ cell: cell('a'), newValue: 3 }]).status,
            'unchanged',
        );
        assert.equal(h.pipeline.applyCellChanges([]).status, 'unchanged');
        assert.equal(setters, 0);
        assert.deepEqual(h.pipeline.getVersions(), before);
        assert.deepEqual(h.counts, counts);
        assert.equal(h.events.length, 0);
    });

    test('direct requests are bounded, parsed, read-only and acknowledged only by refresh', () => {
        let reads = 0;
        let setters = 0;
        let value = 3;
        const h = harness({
            source: {
                getRowCount: () => 1_000_000,
                getRow: (index) => {
                    reads++;
                    return { id: String(index), value, other: 0 };
                },
            },
            columns: [
                {
                    key: 'value',
                    isEditable: true,
                    cellDataType: 'number',
                    valueSetter: (): never => {
                        setters++;
                        throw new Error('must not write direct source');
                    },
                },
            ],
        });
        const before = h.pipeline.getVersions();
        const counts = { ...h.counts };
        const startReads = reads;
        const result = h.pipeline.applyCellChanges([
            { cell: { row: { displayIndex: 900_000 }, colId: 'value' }, newValue: '9' },
        ]);
        assert.equal(result.status, 'requested');
        assert.ok(reads - startReads <= 2);
        assert.equal(setters, 0);
        assert.equal(value, 3);
        assert.deepEqual(h.pipeline.getVersions(), before);
        assert.deepEqual(h.counts, counts);
        assert.deepEqual(
            h.events.map((event) => event.type),
            ['cellEditRequest'],
        );
        const event = h.events[0];
        if (event.type !== 'cellEditRequest') assert.fail('expected request');
        assert.equal(event.changes[0].newValue, 9);
        assert.throws(() => h.pipeline.applyRowTransaction({}), /owned client/);
        value = 9;
        h.pipeline.refreshRows();
        assert.equal(
            h.pipeline.applyCellChanges([], { dataEpoch: event.dataEpoch }).status,
            'stale',
        );
    });

    test('late processing/presentation failure rolls back and callback guards recover', () => {
        const h = harness();
        const old = h.pipeline.getRowModel();
        const versions = h.pipeline.getVersions();
        const counts = { ...h.counts };
        h.fail.presentation = true;
        assert.throws(
            () => h.pipeline.applyCellChanges([{ cell: cell('a'), newValue: 8 }]),
            /presentation failed/,
        );
        assert.equal(h.pipeline.getRowModel(), old);
        assert.deepEqual(h.pipeline.getVersions(), versions);
        assert.deepEqual(h.counts, counts);
        assert.deepEqual(h.events, []);
        h.fail.presentation = false;
        assert.equal(
            h.pipeline.applyCellChanges([{ cell: cell('a'), newValue: 8 }]).status,
            'applied',
        );
    });

    test('rejects duplicate aliases and malformed input before mutation callbacks', () => {
        let callbacks = 0;
        const h = harness({
            columns: [
                {
                    key: 'value',
                    isEditable: (): true => {
                        callbacks++;
                        return true;
                    },
                },
            ],
        });
        assert.throws(
            () =>
                h.pipeline.applyCellChanges([
                    { cell: cell('a'), newValue: 8 },
                    { cell: { row: { displayIndex: 0 }, colId: 'value' }, newValue: 9 },
                ]),
            /Duplicate/,
        );
        assert.equal(callbacks, 0);
        assert.throws(
            () =>
                h.pipeline.applyCellChanges([
                    { cell: cell('a'), newValue: 5, extra: true },
                ] as never),
            /unsupported/,
        );
        assert.throws(() => h.pipeline.applyCellChanges([], { origin: 'bad' } as never), /origin/);
        assert.equal(callbacks, 0);
    });

    test('implicit generated index identity supports display-addressed editing without selection', () => {
        const h = harness({ noIdentity: true });
        const epoch = h.pipeline.getIdentityModel().getDataEpoch();
        assert.equal(
            h.pipeline.applyCellChanges([
                { cell: { row: { displayIndex: 0 }, colId: 'value' }, newValue: 7 },
            ]).status,
            'applied',
        );
        assert.equal(h.pipeline.getIdentityModel().getDataEpoch(), epoch);
        assert.equal(h.pipeline.getRowModel().getSourceRow(0)?.value, 7);
    });

    test('a later setter cannot overwrite changed or unchanged earlier targets', () => {
        const h = harness({
            columns: [
                { key: 'value', isEditable: true },
                {
                    key: 'other',
                    isEditable: true,
                    valueSetter: (p): { value: number; other: number; id: string } => ({
                        ...p.data,
                        value: 99,
                        other: Number(p.newValue),
                    }),
                },
            ],
        });
        const model = h.pipeline.getRowModel();
        for (const newValue of [7, 3]) {
            assert.throws(
                () =>
                    h.pipeline.applyCellChanges([
                        { cell: cell('a'), newValue },
                        { cell: cell('a', 'other'), newValue: 10 },
                    ]),
                /overwrote/,
            );
            assert.equal(h.pipeline.getRowModel(), model);
        }
    });

    test('row-ID edits use final identity, preserve sort and reject duplicate IDs atomically', () => {
        const h = harness();
        h.pipeline.applyStatePatch(
            { version: 1, sort: [{ colId: 'value', direction: 'asc' }] },
            'api',
        );
        h.events.length = 0;
        const accepted = h.pipeline.applyCellChanges([
            { cell: cell('a', 'id'), newValue: 'new-a' },
            { cell: cell('a'), newValue: 0 },
        ]);
        if (accepted.status !== 'applied') assert.fail('expected applied');
        assert.deepEqual(
            accepted.changes.map((change) => [change.previousRowId, change.rowId]),
            [
                ['a', 'new-a'],
                ['a', 'new-a'],
            ],
        );
        assert.equal(h.pipeline.getRowModel().getRowNode(0)?.id, 'new-a');
        const model = h.pipeline.getRowModel();
        const versions = h.pipeline.getVersions();
        const warn = console.warn;
        console.warn = (): void => {};
        try {
            assert.throws(
                () => h.pipeline.applyCellChanges([{ cell: cell('new-a', 'id'), newValue: 'b' }]),
                /[Dd]uplicate/,
            );
        } finally {
            console.warn = warn;
        }
        assert.equal(h.pipeline.getRowModel(), model);
        assert.deepEqual(h.pipeline.getVersions(), versions);
    });

    test('parser/validator callbacks cannot reenter or destroy, and failures release the guard', () => {
        let onParse = (): void => {};
        const h = harness({
            columns: [
                {
                    key: 'value',
                    isEditable: true,
                    valueParser: (p): unknown => {
                        onParse();
                        return p.newValue;
                    },
                },
            ],
        });
        const model = h.pipeline.getRowModel();
        onParse = (): void => h.pipeline.refreshRows();
        assert.throws(
            () => h.pipeline.applyCellChanges([{ cell: cell('a'), newValue: 9 }]),
            /value processing/,
        );
        assert.equal(h.pipeline.getRowModel(), model);
        assert.equal(h.events.length, 1);
        assert.equal(h.events[0].type, 'error');
        onParse = (): void => h.pipeline.destroy();
        assert.throws(
            () => h.pipeline.applyCellChanges([{ cell: cell('a'), newValue: 9 }]),
            /value processing/,
        );
        onParse = (): void => {};
        assert.equal(
            h.pipeline.applyCellChanges([{ cell: cell('a'), newValue: 9 }]).status,
            'applied',
        );
    });

    test('snapshots input before callbacks and preserves committed data on observer failure', () => {
        let mutateInput = (): void => {};
        const h = harness({
            columns: [
                {
                    key: 'value',
                    isEditable: (): true => {
                        mutateInput();
                        return true;
                    },
                },
            ],
        });
        const changes = [
            { cell: cell('a'), newValue: 8 },
            { cell: cell('b'), newValue: 9 },
        ];
        mutateInput = (): void => {
            changes[1].newValue = 999;
            changes[1].cell.row.rowId = 'missing';
        };
        h.service.addEventListener('cellValuesChanged', () => {
            throw new Error('observer failed');
        });
        assert.throws(() => h.pipeline.applyCellChanges(changes), AggregateError);
        assert.equal(h.pipeline.getRowModel().getSourceRow(0)?.value, 8);
        assert.equal(h.pipeline.getRowModel().getSourceRow(1)?.value, 9);
        assert.equal(h.events.at(-1)?.type, 'modelUpdated');
    });

    test('new raw value reports the accepted old value even after another setter changes it', () => {
        const h = harness({
            columns: [
                {
                    key: 'value',
                    isEditable: true,
                    valueSetter: (p): { value: number; other: number; id: string } => ({
                        ...p.data,
                        value: Number(p.newValue),
                        other: 100,
                    }),
                },
                { key: 'other', isEditable: true },
            ],
        });
        const result = h.pipeline.applyCellChanges([
            { cell: cell('a'), newValue: 7 },
            { cell: cell('a', 'other'), newValue: 12 },
        ]);
        if (result.status !== 'applied') assert.fail('expected applied');
        assert.equal(result.changes[1].oldValue, 8);
    });

    test('late keyed getter failure is contextual and leaves accepted owners untouched', () => {
        const h = harness({
            columns: [
                { key: 'value', isEditable: true },
                {
                    key: 'other',
                    isEditable: true,
                    valueSetter: (p): { other: number; id: string; value: number } =>
                        Object.defineProperty({ ...p.data, other: Number(p.newValue) }, 'value', {
                            get: () => {
                                throw new Error('late accessor failure');
                            },
                            enumerable: true,
                        }),
                },
            ],
        });
        const model = h.pipeline.getRowModel();
        const versions = h.pipeline.getVersions();
        assert.throws(
            () =>
                h.pipeline.applyCellChanges([
                    { cell: cell('a'), newValue: 7 },
                    { cell: cell('a', 'other'), newValue: 12 },
                ]),
            /valueGetter.*late accessor failure/,
        );
        assert.equal(h.pipeline.getRowModel(), model);
        assert.deepEqual(h.pipeline.getVersions(), versions);
        assert.equal(h.events.length, 1);
        assert.equal(h.events[0].type, 'error');
    });

    test('rejects async final reads and consumes native rejected promises', async () => {
        let reads = 0;
        const h = harness({
            columns: [
                {
                    key: 'value',
                    isEditable: true,
                    valueGetter: (p): number | Promise<never> => {
                        reads++;
                        return reads === 3
                            ? Promise.reject(new Error('late async getter'))
                            : p.data.value;
                    },
                },
            ],
        });
        const model = h.pipeline.getRowModel();
        assert.throws(
            () => h.pipeline.applyCellChanges([{ cell: cell('a'), newValue: 7 }]),
            /valueGetter.*synchronous/,
        );
        await new Promise((resolve) => setTimeout(resolve, 0));
        assert.equal(h.pipeline.getRowModel(), model);
    });

    test('direct packet detects duplicate IDs beyond the bounded identity lookup cache', () => {
        let reads = 0;
        const h = harness({
            source: {
                getRowCount: (): number => 1000,
                getRow: (index): Row => {
                    reads++;
                    return { id: index === 999 ? '0' : String(index), value: 1, other: 2 };
                },
            },
        });
        const versions = h.pipeline.getVersions();
        const before = reads;
        const warn = console.warn;
        console.warn = (): void => {};
        try {
            assert.throws(
                () =>
                    h.pipeline.applyCellChanges(
                        Array.from({ length: 1000 }, (_, displayIndex) => ({
                            cell: { row: { displayIndex }, colId: 'value' },
                            newValue: 7,
                        })),
                    ),
                /[Dd]uplicate/,
            );
        } finally {
            console.warn = warn;
        }
        assert.ok(reads - before <= 1000);
        assert.deepEqual(h.pipeline.getVersions(), versions);
        assert.equal(h.events.filter((event) => event.type === 'cellEditRequest').length, 0);
    });

    test('malformed and oversized packets reject before source or mutation callbacks', () => {
        let reads = 0;
        const h = harness({
            source: {
                getRowCount: (): number => 1_000_000,
                getRow: (): Row => {
                    reads++;
                    return { id: 'a', value: 1, other: 2 };
                },
            },
        });
        const before = reads;
        for (const input of [null, {}, [null], new Array(1), [{ cell: cell('a') }]])
            assert.throws(
                () => h.pipeline.applyCellChanges(input as never),
                /array|object|required/,
            );
        assert.throws(() => h.pipeline.applyCellChanges(new Array(10_001)), /10000/);
        for (const options of [null, [], { modelVersion: -1 }, { dataEpoch: '' }, { extra: true }])
            assert.throws(
                () => h.pipeline.applyCellChanges([], options as never),
                /options|modelVersion|dataEpoch|unsupported/,
            );
        assert.equal(reads, before);
        assert.equal(h.events.length, 0);
    });
});
