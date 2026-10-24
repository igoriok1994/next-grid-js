import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { GridCommandPipeline } from '../src/grid/GridCommandPipeline.ts';
import type { GridCommandPipelineHooks } from '../src/grid/GridCommandPipeline.ts';
import { GridStateModel } from '../src/grid/GridStateModel.ts';
import { GridEventService } from '../src/grid/GridEventService.ts';
import { ColumnModel } from '../src/model/ColumnModel.ts';
import { ClientSideRowModel, DirectRowModel } from '../src/model/RowModel.ts';
import { ValueService } from '../src/model/ValueService.ts';
import { EditModel } from '../src/model/EditModel.ts';
import type { ColumnDef, GridEventMap, GridEventType } from '../src/types.ts';

interface Row {
    id: string;
    value: number;
}
interface Harness {
    pipeline: GridCommandPipeline<Row>;
    service: GridEventService;
    events: GridEventMap[GridEventType][];
    frames: () => number;
    rows: Row[];
    utilityId: string | null;
}
function harness(
    columns?: readonly ColumnDef<Row>[],
    direct = false,
    utility = false,
    hooks: Partial<GridCommandPipelineHooks<Row>> = {},
): Harness {
    const rows = [
        { id: 'a', value: 1 },
        { id: 'b', value: 2 },
    ];
    const model = new ColumnModel<Row>(
        columns ?? [
            {
                key: 'value',
                isEditable: true,
                cellDataType: 'number',
                isSortable: true,
                valueValidator: (p): 'Negative' | null =>
                    Number(p.newValue) < 0 ? 'Negative' : null,
            },
        ],
        undefined,
        utility ? { pinned: 'start' } : undefined,
    );
    const service = new GridEventService();
    const events: GridEventMap[GridEventType][] = [];
    for (const type of [
        'editSessionChanged',
        'cellValuesChanged',
        'rowDataChanged',
        'modelUpdated',
        'cellEditRequest',
        'error',
        'focusChanged',
    ] as const)
        service.addEventListener(type, (event) => events.push(event));
    let frames = 0;
    const pipeline = new GridCommandPipeline<Row>({
        rowModel: direct
            ? new DirectRowModel({
                  getRowCount: (): number => rows.length,
                  getRow: (i): { id: string; value: number } => rows[i],
              })
            : new ClientSideRowModel(rows),
        rowIdGetter: (row): string => row.id,
        columnModel: model,
        stateModel: new GridStateModel(undefined, (id) => model.hasColumn(id)),
        eventService: service,
        valueService: new ValueService<Row>(),
        hooks: {
            resetScrollTop: (): void => {},
            updatePresentation: (): void => {},
            scheduleRender: (): void => {
                frames++;
            },
            canFocus: (): true => true,
            ...hooks,
        },
    });
    pipeline.initialize();
    events.length = 0;
    return {
        pipeline,
        service,
        events,
        frames: () => frames,
        rows,
        utilityId: model.getSelectionColumn()?.colId ?? null,
    };
}
const cell = (displayIndex = 0): { row: { displayIndex: number }; colId: string } => ({
    row: { displayIndex },
    colId: 'value',
});

describe('Logical editing sessions', () => {
    test('UI start commits focus/session in one batch and rejected geometry disposes only its candidate', () => {
        let visible = true;
        let accepted = 0;
        let disposed = 0;
        const h = harness(undefined, false, false, {
            ensureVisible: (): boolean => visible,
            prepareEditor: () => ({
                accept: (): void => {
                    accepted++;
                },
                dispose: (): void => {
                    disposed++;
                },
            }),
        });
        const frames = h.frames();
        assert.equal(h.pipeline.startEditing(cell(), 'ui', true), true);
        assert.equal(h.frames(), frames + 1);
        assert.equal(accepted, 1);
        assert.equal(disposed, 0);
        assert.deepEqual(
            h.events.map((event) => event.type),
            ['editSessionChanged', 'focusChanged'],
        );
        assert.equal(h.events[0].transactionVersion, h.events[1].transactionVersion);
        assert.equal(h.events[0].focusVersion, h.events[1].focusVersion);
        assert.deepEqual(h.pipeline.getFocusPosition(), {
            kind: 'cell',
            rowId: 'a',
            displayIndex: 0,
            colId: 'value',
        });
        const session = h.pipeline.getEditSession();
        const versions = h.pipeline.getVersions();
        h.events.length = 0;
        visible = false;
        assert.equal(h.pipeline.startEditing(cell(1), 'ui', true), false);
        assert.equal(h.pipeline.getEditSession(), session);
        assert.deepEqual(h.pipeline.getVersions(), versions);
        assert.equal(h.frames(), frames + 1);
        assert.equal(accepted, 1);
        assert.equal(disposed, 1);
        assert.deepEqual(h.events, []);
    });

    test('a throwing visibility preparation releases the unpublished editor without publishing state', () => {
        let disposed = 0;
        const h = harness(undefined, false, false, {
            ensureVisible: (): never => {
                throw new Error('Visibility failed');
            },
            prepareEditor: () => ({
                accept: (): never => {
                    throw new Error('Must not publish');
                },
                dispose: (): void => {
                    disposed++;
                },
            }),
        });
        const versions = h.pipeline.getVersions();
        const frames = h.frames();
        assert.throws(() => h.pipeline.startEditing(cell(), 'api', true), /Visibility failed/);
        assert.equal(disposed, 1);
        assert.equal(h.pipeline.getEditSession(), null);
        assert.equal(h.pipeline.getFocusPosition(), null);
        assert.deepEqual(h.pipeline.getVersions(), versions);
        assert.equal(h.frames(), frames);
        assert.deepEqual(h.events, []);
    });
    test('pure model tokens and validation snapshots are immutable and stop releases current value', () => {
        const model = new EditModel();
        const candidate = {
            rowId: 'a',
            sourceIndex: 0,
            displayIndex: 0,
            colId: 'value',
            dataEpoch: 'epoch',
            modelVersion: 1,
            initialValue: { payload: 1 },
        };
        const first = model.start(candidate);
        model.invalidate('Invalid');
        assert.equal(first.validationMessage, null);
        assert.equal(model.getSnapshot()?.validationMessage, 'Invalid');
        const second = model.start(candidate);
        assert.ok(second.token > first.token);
        assert.equal(model.stop(), second);
        assert.equal(model.getSnapshot(), null);
        assert.equal(model.stop(), null);
    });

    test('utility columns never open a session or call value callbacks', () => {
        let reads = 0;
        const h = harness(
            [
                {
                    key: 'value',
                    isEditable: true,
                    valueGetter: (): never => {
                        reads++;
                        throw new Error('must not read');
                    },
                },
            ],
            false,
            true,
        );
        assert.ok(h.utilityId);
        assert.equal(
            h.pipeline.startEditing({ row: { displayIndex: 0 }, colId: h.utilityId }),
            false,
        );
        assert.equal(h.pipeline.getEditSession(), null);
        assert.equal(reads, 0);
    });

    test('replacement and refresh invalidate old epoch sessions without replaying a commit', () => {
        const h = harness();
        h.pipeline.startEditing(cell());
        const old = h.pipeline.getEditSession()!;
        h.pipeline.refreshRows();
        assert.equal(h.pipeline.getEditSession(), null);
        assert.equal(h.pipeline.commitEditing(9), null);
        assert.equal(
            h.pipeline.applyCellChanges([{ cell: cell(), newValue: 9 }], {
                dataEpoch: old.dataEpoch,
            }).status,
            'stale',
        );
        h.pipeline.startEditing(cell());
        h.pipeline.setRowData([{ id: 'new', value: 3 }]);
        assert.equal(h.pipeline.getEditSession(), null);
        assert.equal(h.pipeline.commitEditing(9), null);
        assert.equal(h.pipeline.getRowModel().getSourceRow(0)?.value, 3);
    });
    test('opening captures immutable identity/raw value without running mutation callbacks', () => {
        let parses = 0;
        let validates = 0;
        const h = harness([
            {
                key: 'value',
                isEditable: true,
                valueParser: (): number => {
                    parses++;
                    return 5;
                },
                valueValidator: (): null => {
                    validates++;
                    return null;
                },
            },
        ]);
        const before = h.pipeline.getVersions();
        assert.equal(h.pipeline.startEditing(cell()), true);
        const session = h.pipeline.getEditSession();
        assert.ok(session && Object.isFrozen(session));
        assert.equal(session.rowId, 'a');
        assert.equal(session.initialValue, 1);
        assert.equal(session.validationMessage, null);
        assert.equal(parses, 0);
        assert.equal(validates, 0);
        assert.equal(h.pipeline.getVersions().modelVersion, before.modelVersion);
        assert.equal(h.events[0].type, 'editSessionChanged');
        assert.equal(h.pipeline.getState().version, 4);
        assert.equal('edit' in h.pipeline.getState(), false);
    });

    test('invalid input retains session/token, corrected input commits through the shared pipeline', () => {
        const h = harness();
        h.pipeline.startEditing(cell());
        const token = h.pipeline.getEditSession()!.token;
        assert.equal(h.pipeline.commitEditing(-1)?.status, 'invalid');
        assert.equal(h.pipeline.getEditSession()?.token, token);
        assert.equal(h.pipeline.getEditSession()?.validationMessage, 'Negative');
        assert.equal(h.rows[0].value, 1);
        h.events.length = 0;
        assert.equal(h.pipeline.commitEditing('9')?.status, 'applied');
        assert.equal(h.pipeline.getEditSession(), null);
        assert.equal(h.pipeline.getRowModel().getSourceRow(0)?.value, 9);
        assert.deepEqual(
            h.events.map((event) => event.type),
            ['editSessionChanged', 'rowDataChanged', 'cellValuesChanged', 'modelUpdated'],
        );
        const event = h.events.find((event) => event.type === 'cellValuesChanged');
        assert.ok(
            event?.type === 'cellValuesChanged' && event.origin === 'edit' && event.source === 'ui',
        );
        assert.equal(h.pipeline.commitEditing(10), null);
    });

    test('no-op commit closes without a model revision; cancel is idempotent and tokens never repeat', () => {
        const h = harness();
        h.pipeline.startEditing(cell());
        const first = h.pipeline.getEditSession()!.token;
        const before = h.pipeline.getVersions().modelVersion;
        assert.equal(h.pipeline.commitEditing(1)?.status, 'unchanged');
        assert.equal(h.pipeline.getEditSession(), null);
        assert.equal(h.pipeline.getVersions().modelVersion, before);
        assert.equal(h.pipeline.startEditing(cell()), true);
        assert.ok(h.pipeline.getEditSession()!.token > first);
        assert.equal(h.pipeline.cancelEditing(), true);
        assert.equal(h.pipeline.cancelEditing(), false);
    });

    test('rejected/no-op external commands preserve the session; accepted data/view/columns cancel it', () => {
        const h = harness();
        h.pipeline.startEditing(cell());
        const session = h.pipeline.getEditSession();
        h.pipeline.applyRowTransaction({});
        assert.equal(h.pipeline.getEditSession(), session);
        assert.throws(() => h.pipeline.applyRowTransaction({ remove: ['missing'] }), /Unknown/);
        assert.equal(h.pipeline.getEditSession(), session);
        h.pipeline.applyRowTransaction({ update: [{ rowId: 'b', data: { id: 'b', value: 5 } }] });
        assert.equal(h.pipeline.getEditSession(), null);
        h.pipeline.startEditing(cell());
        h.pipeline.applyStatePatch(
            { version: 1, sort: [{ colId: 'value', direction: 'desc' }] },
            'api',
        );
        assert.equal(h.pipeline.getEditSession(), null);
        h.pipeline.startEditing(cell());
        h.pipeline.setColumnVisibility('value', false, 'api');
        assert.equal(h.pipeline.getEditSession(), null);
    });

    test('start rejection/failing callbacks keep the previous session, with no parser side effects', () => {
        let fail = false;
        const h = harness([
            {
                key: 'value',
                isEditable: (): true => {
                    if (fail) throw new Error('editable failed');
                    return true;
                },
            },
        ]);
        h.pipeline.startEditing(cell());
        const session = h.pipeline.getEditSession();
        assert.equal(h.pipeline.startEditing(cell(100)), false);
        assert.equal(h.pipeline.getEditSession(), session);
        fail = true;
        assert.throws(() => h.pipeline.startEditing(cell(1)), /isEditable.*editable failed/);
        assert.equal(h.pipeline.getEditSession(), session);
        fail = false;
        assert.equal(h.pipeline.startEditing(cell(1)), true);
        assert.notEqual(h.pipeline.getEditSession()?.token, session?.token);
    });

    test('direct sessions produce requests, no owned writes and no fabricated acknowledgement', () => {
        const h = harness(undefined, true);
        assert.equal(h.pipeline.startEditing(cell()), true);
        assert.equal(h.pipeline.commitEditing('8')?.status, 'requested');
        assert.equal(h.pipeline.getEditSession(), null);
        assert.equal(h.rows[0].value, 1);
        assert.equal(h.events.filter((event) => event.type === 'cellEditRequest').length, 1);
        assert.equal(h.events.filter((event) => event.type === 'modelUpdated').length, 0);
    });

    test('a delivered direct request closes editing even if an observer throws', () => {
        const h = harness(undefined, true);
        h.pipeline.startEditing(cell());
        const version = h.pipeline.getVersions().modelVersion;
        const frames = h.frames();
        h.events.length = 0;
        h.service.addEventListener('cellEditRequest', (): never => {
            throw new Error('observer failure');
        });
        assert.throws(() => h.pipeline.commitEditing(8), AggregateError);
        assert.equal(h.pipeline.getEditSession(), null);
        assert.equal(h.pipeline.getVersions().modelVersion, version);
        assert.equal(h.frames(), frames + 1);
        assert.deepEqual(
            h.events.map((event) => event.type),
            ['cellEditRequest', 'editSessionChanged'],
        );
        assert.equal(h.rows[0].value, 1);
    });

    test('focus departure and destroy dispose transient session state', () => {
        const h = harness();
        h.pipeline.setFocusedCell(cell(), { focusDom: false, ensureVisible: false });
        h.pipeline.startEditing(cell());
        h.pipeline.setFocusedCell(cell(1), { focusDom: false, ensureVisible: false });
        assert.equal(h.pipeline.getEditSession(), null);
        h.pipeline.startEditing(cell(1));
        h.pipeline.destroy();
        assert.equal(h.pipeline.getEditSession(), null);
        assert.throws(() => h.pipeline.startEditing(cell()), /destroyed/);
    });

    test('read-only/computed/hidden cells reject before reading values or parsing input', () => {
        let reads = 0;
        const h = harness([
            {
                key: 'value',
                isEditable: false,
                valueGetter: (): never => {
                    reads++;
                    throw new Error('must not read');
                },
            },
        ]);
        assert.equal(h.pipeline.startEditing(cell()), false);
        assert.equal(reads, 0);
        h.pipeline.setColumnVisibility('value', false, 'api');
        assert.equal(h.pipeline.startEditing(cell()), false);
        const computed = harness([
            { colId: 'value', isEditable: true, valueGetter: (p): number => p.data.value },
        ]);
        assert.equal(computed.pipeline.startEditing(cell()), false);
    });

    test('a failed edit candidate retains the same usable session and event guard', () => {
        let fail = false;
        let action = (): void => {};
        const h = harness([
            {
                key: 'value',
                isEditable: true,
                valueParser: (p): unknown => {
                    action();
                    if (fail) throw new Error('parser failed');
                    return p.newValue;
                },
            },
        ]);
        h.pipeline.startEditing(cell());
        const session = h.pipeline.getEditSession();
        fail = true;
        assert.throws(() => h.pipeline.commitEditing(8), /parser failed/);
        assert.equal(h.pipeline.getEditSession(), session);
        fail = false;
        action = (): boolean => h.pipeline.cancelEditing();
        assert.throws(() => h.pipeline.commitEditing(8), /value processing/);
        assert.equal(h.pipeline.getEditSession(), session);
        action = (): void => {};
        assert.equal(h.pipeline.commitEditing(8)?.status, 'applied');
    });

    test('late processing failure preserves session, rows, versions and scheduling', () => {
        let fail = false;
        const h = harness([
            {
                key: 'value',
                isEditable: true,
                isSortable: true,
                valueGetter: (p): number => {
                    if (fail && p.data.id === 'b') throw new Error('late processing failure');
                    return p.data.value;
                },
            },
        ]);
        h.pipeline.applyStatePatch(
            { version: 1, sort: [{ colId: 'value', direction: 'asc' }] },
            'api',
        );
        h.pipeline.startEditing(cell());
        const session = h.pipeline.getEditSession();
        const model = h.pipeline.getRowModel();
        const versions = h.pipeline.getVersions();
        const frames = h.frames();
        fail = true;
        assert.throws(() => h.pipeline.commitEditing(7), /late processing failure/);
        assert.equal(h.pipeline.getEditSession(), session);
        assert.equal(h.pipeline.getRowModel(), model);
        assert.deepEqual(h.pipeline.getVersions(), versions);
        assert.equal(h.frames(), frames);
        fail = false;
        assert.equal(h.pipeline.commitEditing(7)?.status, 'applied');
    });
});
