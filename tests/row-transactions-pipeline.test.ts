import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { GridCommandPipeline } from '../src/grid/GridCommandPipeline.ts';
import { GridStateModel } from '../src/grid/GridStateModel.ts';
import { GridEventService } from '../src/grid/GridEventService.ts';
import { ColumnModel } from '../src/model/ColumnModel.ts';
import { ClientSideRowModel, DirectRowModel } from '../src/model/RowModel.ts';
import { RowIdentityModel } from '../src/model/RowIdentityModel.ts';
import type { NormalizedRowIdentity } from '../src/model/RowIdentityModel.ts';
import { ValueService } from '../src/model/ValueService.ts';
import type { GridEventMap, GridEventType, RowSource, RowTransactionResult } from '../src/types.ts';

interface Row {
    id: string;
    value: number;
}
const input: readonly Row[] = Object.freeze([
    Object.freeze({ id: 'a', value: 3 }),
    Object.freeze({ id: 'b', value: 1 }),
    Object.freeze({ id: 'c', value: 2 }),
]);

test('one prepared row batch reprocesses and publishes once without cell mutation callbacks', () => {
    const h = harness();
    h.pipeline.applyStatePatch({ version: 1, sort: [{ colId: 'value', direction: 'asc' }] }, 'api');
    h.events.length = 0;
    for (const key of Object.keys(h.counts) as (keyof typeof h.counts)[]) h.counts[key] = 0;
    const versions = h.pipeline.getVersions();
    const result = h.pipeline.applyRowTransactions([
        { update: [{ rowId: 'a', data: { id: 'a', value: 10 } }] },
        { update: [{ rowId: 'b', data: { id: 'b', value: 20 } }] },
    ]);
    assert.equal(result.status, 'applied');
    assert.equal(h.counts.getters, 3);
    assert.equal(h.counts.schedules, 1);
    assert.equal(h.counts.present, 1);
    assert.equal(h.counts.renderCommits, 1);
    assert.equal(h.counts.mutationCallbacks, 0);
    assert.equal(h.events.filter((event) => event.type === 'rowDataChanged').length, 1);
    assert.equal(h.events.filter((event) => event.type === 'modelUpdated').length, 1);
    assert.equal(h.pipeline.getVersions().modelVersion, versions.modelVersion + 1);
    assert.equal(result.updated.length, 2);
});

test('failed batch processing leaves all accepted owners and versions unchanged', () => {
    const h = harness();
    h.pipeline.applyStatePatch({ version: 1, sort: [{ colId: 'value', direction: 'asc' }] }, 'api');
    const rows = h.pipeline.getRowModel();
    const versions = h.pipeline.getVersions();
    h.events.length = 0;
    h.fail.getter = true;
    assert.throws(
        () =>
            h.pipeline.applyRowTransactions([
                { update: [{ rowId: 'a', data: { id: 'a', value: 10 } }] },
                { add: [{ id: 'd', value: 4 }] },
            ]),
        /Getter rejected/,
    );
    assert.equal(h.pipeline.getRowModel(), rows);
    assert.deepEqual(h.pipeline.getVersions(), versions);
    assert.equal(h.events.filter((event) => event.type !== 'error').length, 0);
});
function harness(
    options: {
        identity?: NormalizedRowIdentity<Row> | null;
        selection?: boolean;
        retainHidden?: boolean;
        source?: RowSource<Row>;
    } = {},
): {
    pipeline: GridCommandPipeline<Row>;
    service: GridEventService;
    events: GridEventMap[GridEventType][];
    counts: {
        schedules: number;
        scrolls: number;
        prepare: number;
        present: number;
        renderCommits: number;
        mutationCallbacks: number;
        getters: number;
    };
    fail: { getter: boolean; presentation: boolean; renderPreparation: boolean; onId?: () => void };
} {
    const counts = {
        schedules: 0,
        scrolls: 0,
        prepare: 0,
        present: 0,
        renderCommits: 0,
        mutationCallbacks: 0,
        getters: 0,
    };
    const fail: {
        getter: boolean;
        presentation: boolean;
        renderPreparation: boolean;
        onId?: () => void;
    } = { getter: false, presentation: false, renderPreparation: false };
    const events: GridEventMap[GridEventType][] = [];
    const service = new GridEventService();
    for (const type of [
        'columnStateChanged',
        'paginationChanged',
        'selectionChanged',
        'focusChanged',
        'stateChanged',
        'rowDataChanged',
        'modelUpdated',
        'error',
    ] as const)
        service.addEventListener(type, (event) => events.push(event));
    const columns = new ColumnModel<Row>([
        { key: 'id' },
        {
            key: 'value',
            isSortable: true,
            isFilterable: true,
            isEditable: false,
            valueGetter: ({ data }): number => {
                counts.getters++;
                if (fail.getter) throw new Error('Getter rejected');
                return data.value;
            },
            valueParser: (): never => {
                counts.mutationCallbacks++;
                throw new Error('No cell parsing for full rows');
            },
        },
    ]);
    const identity =
        options.identity === undefined
            ? {
                  kind: 'getter' as const,
                  sourceProvided: false,
                  getRowId: (row: Row): string => {
                      fail.onId?.();
                      return row.id;
                  },
              }
            : options.identity;
    let uuid = 0;
    const pipeline = new GridCommandPipeline<Row>({
        rowModel: options.source
            ? new DirectRowModel(options.source)
            : new ClientSideRowModel(input),
        rowIdentity: identity,
        rowSelection:
            options.selection === false
                ? false
                : { mode: 'multiple', retainHiddenSelection: options.retainHidden ?? true },
        cellSelection: options.selection === false ? false : { mode: 'range' },
        createUUID: (): string => `uuid-${uuid++}`,
        stateModel: new GridStateModel(undefined, (id) => columns.hasColumn(id)),
        columnModel: columns,
        valueService: new ValueService<Row>(),
        eventService: service,
        hooks: {
            resetScrollTop: (): void => {
                counts.scrolls++;
            },
            updatePresentation: (): void => {
                counts.present++;
            },
            scheduleRender: (): void => {
                counts.schedules++;
            },
            canFocus: (): boolean => true,
            preparePresentation: (): (() => void) => {
                counts.prepare++;
                if (fail.presentation) throw new Error('Presentation rejected');
                return (): void => {
                    counts.present++;
                };
            },
            prepareRowTransaction: (): (() => void) => {
                if (fail.renderPreparation) throw new Error('Render preparation rejected');
                return (): void => {
                    counts.renderCommits++;
                };
            },
        },
    });
    pipeline.initialize();
    events.length = 0;
    return { pipeline, service, events, counts, fail };
}
function snapshot(h: ReturnType<typeof harness>): object {
    return {
        state: h.pipeline.getState(),
        focus: h.pipeline.getFocusPosition(),
        versions: h.pipeline.getVersions(),
        rows: h.pipeline.getRowModel(),
        identity: h.pipeline.getIdentityModel(),
        counts: { ...h.counts },
    };
}

describe('Atomic row transaction commands', () => {
    test('full-row command commits once, reports immutable metadata and bypasses editing callbacks', () => {
        const h = harness();
        const before = h.pipeline.getVersions();
        const oldIdentity = h.pipeline.getIdentityModel();
        const oldCounts = { ...h.counts };
        const result: Readonly<RowTransactionResult> = h.pipeline.applyRowTransaction({
            update: [{ rowId: 'b', data: { id: 'new-b', value: 8 } }],
            remove: ['c'],
            add: [{ id: 'd', value: 4 }],
            addIndex: 0,
        });
        assert.equal(result.status, 'applied');
        assert.equal(result.previousDataEpoch, result.dataEpoch);
        assert.deepEqual(result.added, [{ rowId: 'd', sourceIndex: 0 }]);
        assert.deepEqual(result.updated, [
            { previousRowId: 'b', rowId: 'new-b', previousSourceIndex: 1, sourceIndex: 2 },
        ]);
        assert.deepEqual(result.removed, [{ rowId: 'c', sourceIndex: 2 }]);
        assert.equal(h.pipeline.getRowModel().getRowNode(2)?.data.value, 8);
        assert.equal(h.pipeline.getRowModel().getRowNode(2)?.id, 'new-b');
        assert.equal(h.counts.schedules, oldCounts.schedules + 1);
        assert.equal(h.counts.present, oldCounts.present + 1);
        assert.equal(h.counts.renderCommits, oldCounts.renderCommits + 1);
        assert.equal(h.counts.mutationCallbacks, 0);
        assert.equal(h.pipeline.getVersions().modelVersion, before.modelVersion + 1);
        assert.equal(h.pipeline.getVersions().processingVersion, before.processingVersion + 1);
        assert.equal(h.pipeline.getVersions().transactionVersion, before.transactionVersion + 1);
        assert.deepEqual(
            h.events.map((event) => event.type),
            ['rowDataChanged', 'modelUpdated'],
        );
        for (const event of h.events) {
            assert.equal(event.modelVersion, before.modelVersion + 1);
            assert.equal(event.transactionVersion, before.transactionVersion + 1);
            assert.deepEqual(event.state, h.pipeline.getState());
        }
        for (const value of [
            result,
            result.added,
            result.added[0],
            result.updated[0],
            result.removed[0],
        ])
            assert.equal(Object.isFrozen(value), true);
        assert.equal(JSON.stringify(result).includes('"value"'), false);
        assert.equal(oldIdentity.getCacheSize(), 0);
    });

    test('empty/same-reference commands retain every version, accepted owner and event count', () => {
        const h = harness();
        const before = snapshot(h);
        for (const transaction of [{}, { update: [{ rowId: 'a', data: input[0] }] }]) {
            const result = h.pipeline.applyRowTransaction(transaction);
            assert.equal(result.status, 'unchanged');
            assert.deepEqual([result.added, result.updated, result.removed], [[], [], []]);
            assert.deepEqual(snapshot(h), before);
            assert.equal(h.events.length, 0);
        }
    });

    test('stable focus, row selection and cell cohorts follow the final sorted source', () => {
        const h = harness();
        h.pipeline.setRowSelected({ rowId: 'b' }, true);
        h.pipeline.setCellRange(
            { row: { rowId: 'b' }, colId: 'value' },
            { row: { rowId: 'c' }, colId: 'value' },
        );
        h.pipeline.setFocusedCell(
            { row: { rowId: 'b' }, colId: 'value' },
            { focusDom: false, ensureVisible: false },
        );
        h.pipeline.applyStatePatch(
            { version: 1, sort: [{ colId: 'value', direction: 'asc' }] },
            'api',
        );
        h.events.length = 0;
        h.pipeline.applyRowTransaction({ update: [{ rowId: 'b', data: { id: 'b', value: 9 } }] });
        assert.equal(h.pipeline.isRowSelected({ rowId: 'b' }), true);
        assert.deepEqual(h.pipeline.getFocusPosition(), {
            kind: 'cell',
            rowId: 'b',
            displayIndex: 2,
            colId: 'value',
        });
        assert.deepEqual(h.pipeline.getSelectionState().ranges[0].rows, {
            kind: 'ids',
            rowIds: ['b', 'c'],
        });
        assert.equal(h.pipeline.getRowModel().getRowNode(2)?.data.value, 9);
        assert.equal(h.events.at(-2)?.type, 'rowDataChanged');
        assert.equal(h.events.at(-1)?.type, 'modelUpdated');
    });

    test('generated value-only changes preserve IDs, selected rows/ranges and focus in the same epoch', () => {
        for (const strategy of ['index', 'uuid'] as const) {
            const h = harness({ identity: { kind: 'generated', strategy } });
            const identity = h.pipeline.getIdentityModel();
            const id = identity.getRowId(1)!;
            h.pipeline.setRowSelected({ rowId: id }, true);
            h.pipeline.setCellRange(
                { row: { rowId: id }, colId: 'value' },
                { row: { rowId: id }, colId: 'value' },
            );
            h.pipeline.setFocusedCell(
                { row: { rowId: id }, colId: 'value' },
                { focusDom: false, ensureVisible: false },
            );
            const selection = h.pipeline.getSelectionState();
            const focus = h.pipeline.getFocusPosition();
            h.pipeline.applyRowTransaction({
                update: [{ rowId: id, data: { id: 'changed', value: 20 } }],
            });
            assert.equal(h.pipeline.getIdentityModel().getRowId(1), id);
            assert.equal(h.pipeline.getIdentityModel().getDataEpoch(), identity.getDataEpoch());
            assert.deepEqual(h.pipeline.getSelectionState(), selection);
            assert.deepEqual(h.pipeline.getFocusPosition(), focus);
        }
    });

    test('row-key edits remove stale identity membership and recover logical focus', () => {
        const h = harness();
        h.pipeline.setRowSelected({ rowId: 'b' }, true);
        h.pipeline.setCellRange(
            { row: { rowId: 'b' }, colId: 'value' },
            { row: { rowId: 'b' }, colId: 'value' },
        );
        h.pipeline.setFocusedCell(
            { row: { rowId: 'b' }, colId: 'value' },
            { focusDom: false, ensureVisible: false },
        );
        h.pipeline.applyRowTransaction({
            update: [{ rowId: 'b', data: { id: 'new-b', value: 9 } }],
        });
        assert.equal(h.pipeline.getIdentityModel().getSourceIndexById('b'), undefined);
        assert.deepEqual(h.pipeline.getSelectionState().rowIds, []);
        assert.deepEqual(h.pipeline.getSelectionState().ranges, []);
        assert.deepEqual(h.pipeline.getFocusPosition(), {
            kind: 'cell',
            rowId: 'new-b',
            displayIndex: 1,
            colId: 'value',
        });
    });

    test('data updates respect both hidden-row selection policies against the final filter', () => {
        for (const retainHidden of [false, true]) {
            const h = harness({ retainHidden });
            h.pipeline.applyStatePatch(
                {
                    version: 1,
                    filters: { value: { type: 'number', operator: 'lessThan', value: 3 } },
                },
                'api',
            );
            h.pipeline.setRowSelected({ rowId: 'b' }, true);
            h.pipeline.setFocusedCell(
                { row: { rowId: 'b' }, colId: 'value' },
                { focusDom: false, ensureVisible: false },
            );
            h.pipeline.applyRowTransaction({
                update: [{ rowId: 'b', data: { id: 'b', value: 9 } }],
            });
            assert.equal(h.pipeline.isRowSelected({ rowId: 'b' }), retainHidden);
            assert.equal(h.pipeline.getRowModel().getDisplayedRowCount(), 1);
            assert.deepEqual(h.pipeline.getFocusPosition(), {
                kind: 'cell',
                rowId: 'c',
                displayIndex: 0,
                colId: 'value',
            });
        }
    });

    test('generated structural changes reset transient selection and focus rather than aliasing new rows', () => {
        const h = harness({ identity: { kind: 'generated', strategy: 'index' } });
        const id = h.pipeline.getIdentityModel().getRowId(1)!;
        h.pipeline.setRowSelected({ rowId: id }, true);
        h.pipeline.setCellRange(
            { row: { rowId: id }, colId: 'value' },
            { row: { rowId: id }, colId: 'value' },
        );
        h.pipeline.setFocusedCell(
            { row: { rowId: id }, colId: 'value' },
            { focusDom: false, ensureVisible: false },
        );
        const result = h.pipeline.applyRowTransaction({ add: [{ id: 'd', value: 4 }] });
        assert.notEqual(result.dataEpoch, result.previousDataEpoch);
        assert.equal(h.pipeline.getSelectionState().rowIds.length, 0);
        assert.equal(h.pipeline.getSelectionState().ranges.length, 0);
        assert.equal(h.pipeline.getFocusPosition(), null);
    });

    test('late processing, presentation and renderer failures retain every accepted owner/version', (context) => {
        for (const point of ['getter', 'presentation', 'renderPreparation'] as const) {
            const h = harness();
            h.pipeline.setRowSelected({ rowId: 'b' }, true);
            h.pipeline.setCellRange(
                { row: { rowId: 'b' }, colId: 'value' },
                { row: { rowId: 'c' }, colId: 'value' },
            );
            h.pipeline.setFocusedCell(
                { row: { rowId: 'b' }, colId: 'value' },
                { focusDom: false, ensureVisible: false },
            );
            h.pipeline.applyStatePatch(
                { version: 1, sort: [{ colId: 'value', direction: 'asc' }] },
                'api',
            );
            const before = snapshot(h);
            const model = h.pipeline.getRowModel();
            const mapping = Array.from({ length: 3 }, (_, index) => model.getSourceIndex(index));
            let disposed = 0;
            const destroy = RowIdentityModel.prototype.destroy;
            const mock = context.mock.method(
                RowIdentityModel.prototype,
                'destroy',
                function (this: RowIdentityModel<Row>): void {
                    disposed++;
                    destroy.call(this);
                },
            );
            h.fail[point] = true;
            h.events.length = 0;
            assert.throws(
                () =>
                    h.pipeline.applyRowTransaction({
                        update: [{ rowId: 'b', data: { id: 'b', value: 8 } }],
                    }),
                /rejected/i,
            );
            assert.deepEqual(h.pipeline.getState(), (before as { state: object }).state);
            assert.deepEqual(h.pipeline.getVersions(), (before as { versions: object }).versions);
            assert.equal(h.pipeline.getRowModel(), model);
            assert.equal(h.pipeline.getIdentityModel(), (before as { identity: object }).identity);
            assert.deepEqual(h.pipeline.getFocusPosition(), (before as { focus: object }).focus);
            assert.deepEqual(
                Array.from({ length: 3 }, (_, index) => model.getSourceIndex(index)),
                mapping,
            );
            assert.equal(
                h.counts.schedules,
                (before as { counts: typeof h.counts }).counts.schedules,
            );
            assert.equal(h.counts.renderCommits, 0);
            assert.equal(disposed, 1);
            assert.deepEqual(
                h.events.map((event) => event.type),
                point === 'getter' ? ['error'] : [],
            );
            mock.mock.restore();
            h.fail[point] = false;
            assert.equal(
                h.pipeline.applyRowTransaction({
                    update: [{ rowId: 'b', data: { id: 'b', value: 8 } }],
                }).status,
                'applied',
            );
        }
    });

    test('identity failure is contextual, atomic and releases the public mutation guard', (context) => {
        context.mock.method(console, 'warn', (): void => undefined);
        const h = harness();
        const before = snapshot(h);
        assert.throws(
            () => h.pipeline.applyRowTransaction({ add: [{ id: 'b', value: 8 }] }),
            /Duplicate/,
        );
        assert.deepEqual(h.pipeline.getVersions(), (before as { versions: object }).versions);
        assert.equal(h.pipeline.getRowModel(), (before as { rows: object }).rows);
        assert.deepEqual(
            h.events.map((event) => event.type),
            ['error'],
        );
        const error = h.events[0];
        assert.equal(error.type === 'error' && error.operation, 'rowIdentity');
        h.fail.onId = (): void => {
            assert.throws(() => h.pipeline.applyRowTransaction({}), /value processing/);
            assert.throws(() => h.pipeline.destroy(), /value processing/);
        };
        h.events.length = 0;
        assert.equal(
            h.pipeline.applyRowTransaction({ add: [{ id: 'd', value: 4 }] }).status,
            'applied',
        );
    });

    test('observer errors do not dispose committed identity; delivery guards release afterwards', () => {
        const h = harness();
        const listener = (): never => {
            assert.throws(() => h.pipeline.applyRowTransaction({}), /event dispatch/);
            assert.throws(() => h.pipeline.destroy(), /event dispatch/);
            assert.equal(h.pipeline.getRowModel().getSourceRowCount(), 4);
            throw new Error('Observer failed');
        };
        h.service.addEventListener('rowDataChanged', listener);
        assert.throws(
            () => h.pipeline.applyRowTransaction({ add: [{ id: 'd', value: 4 }] }),
            AggregateError,
        );
        assert.equal(h.pipeline.getIdentityModel().getRowId(3), 'd');
        assert.equal(h.events.at(-1)?.type, 'modelUpdated');
        h.service.removeEventListener('rowDataChanged', listener);
        assert.equal(h.pipeline.applyRowTransaction({ remove: ['d'] }).status, 'applied');
    });

    test('pagination clamps atomically and later pagination-only changes never rerun data getters', () => {
        const h = harness();
        h.pipeline.applyStatePatch(
            {
                version: 1,
                sort: [{ colId: 'value', direction: 'asc' }],
                pagination: { enabled: true, page: 2, pageSize: 1 },
            },
            'api',
        );
        h.events.length = 0;
        const scrolls = h.counts.scrolls;
        h.pipeline.applyRowTransaction({ remove: ['b', 'c'] });
        assert.equal(h.pipeline.getState().pagination.page, 0);
        assert.equal(h.counts.scrolls, scrolls + 1);
        assert.deepEqual(
            h.events.map((event) => event.type),
            ['paginationChanged', 'stateChanged', 'rowDataChanged', 'modelUpdated'],
        );
        h.pipeline.applyRowTransaction({
            add: [
                { id: 'd', value: 5 },
                { id: 'e', value: 6 },
            ],
        });
        const getters = h.counts.getters;
        h.pipeline.applyStatePatch(
            { version: 1, pagination: { enabled: true, page: 1, pageSize: 1 } },
            'api',
        );
        assert.equal(h.counts.getters, getters);
    });

    test('unknown/conflicting data commands publish no model/events or scheduled work', () => {
        const h = harness();
        const before = snapshot(h);
        for (const transaction of [
            { remove: ['missing'] },
            { remove: ['b', 'b'] },
            { remove: ['b'], update: [{ rowId: 'b', data: input[0] }] },
        ]) {
            assert.throws(() => h.pipeline.applyRowTransaction(transaction));
            assert.deepEqual(snapshot(h), before);
            assert.equal(h.events.length, 0);
        }
    });

    test('direct rows reject structural commands without lazy reads', () => {
        let reads = 0;
        const h = harness({
            selection: false,
            source: {
                getRowCount: (): number => {
                    reads++;
                    return 1_000_000;
                },
                getRow: (): Row => {
                    reads++;
                    return input[0];
                },
            },
        });
        reads = 0;
        assert.throws(() => h.pipeline.applyRowTransaction({ add: [input[0]] }), /client/i);
        assert.equal(reads, 0);
    });

    test('implicit identity and selection-disabled focus remain usable for a source-addressed update', () => {
        const h = harness({ selection: false, identity: null });
        h.pipeline.setFocusedCell(
            { row: { displayIndex: 1 }, colId: 'value' },
            { focusDom: false, ensureVisible: false },
        );
        const focus = h.pipeline.getFocusPosition();
        const id = h.pipeline.getIdentityModel().getRowId(1)!;
        h.pipeline.applyRowTransaction({ update: [{ rowId: id, data: { id: 'b', value: 8 } }] });
        assert.deepEqual(h.pipeline.getFocusPosition(), focus);
        assert.equal(h.pipeline.getSelectionModel(), null);
    });

    test('post-destroy commands reject before creating any candidate', () => {
        const h = harness();
        h.pipeline.destroy();
        assert.throws(() => h.pipeline.applyRowTransaction({}), /destroyed/);
    });
});
