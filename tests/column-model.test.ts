import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { ColumnModel } from '../src/model/ColumnModel.ts';
import { ColumnGroupModel } from '../src/model/ColumnGroupModel.ts';
import { GridValueError, ValueService } from '../src/model/ValueService.ts';
import type { ColumnDef, BaseColumnDef, ColumnState } from '../src/types.ts';
import { isKernelEligible } from '../src/data/client/ClientProcessingPreparation.ts';

interface Row {
    amount: number;
    label: string;
}

describe('Phase 7 generated hierarchy column participant', () => {
    const group = {
        colId: '__next_grid_group__',
        name: 'Group',
        width: 220,
        minWidth: 40,
        flex: null,
        pinned: null,
        isMovable: true,
        isResizable: true,
    } as const;
    const context = {
        availableWidth: 800,
        minCenterWidth: 80,
        isMeasurable: true,
        direction: 'ltr',
    } as const;
    const create = (): ColumnModel<Row> =>
        new ColumnModel<Row>([{ key: 'amount' }, { key: 'label' }]);
    const groupState = {
        colId: group.colId,
        width: group.width,
        isVisible: true,
        pinned: null,
        flex: null,
    } as const;

    test('layout-only reflow preserves the generated definition shared by all ID/render lookups', () => {
        const model = create();
        model.commitPrepared(model.prepareHierarchyColumn(group, context)!);
        const definition = model.getColumnById(group.colId)!;
        model.commitPrepared(model.prepareReflow({ ...context, availableWidth: 900 })!);
        assert.equal(model.getColumnById(group.colId), definition);
        assert.equal(model.getRenderColumn(2), definition);
    });

    test('generated definitions snapshot scalar interface properties, including inherited ones', () => {
        const model = create();
        const prototype = { ...group, width: 230 };
        const input = Object.create(prototype) as typeof prototype;
        const candidate = model.prepareHierarchyColumn(input, context)!;
        prototype.width = 500;
        model.commitPrepared(candidate);
        assert.equal(model.getColumnById(group.colId)?.width, 230);
        assert.equal(model.getColumnById(group.colId)?.name, 'Group');
    });

    test('installation prepares geometry atomically and excludes generated leaves from processing', () => {
        const model = create();
        const old = model.getColumnState();
        const candidate = model.prepareHierarchyColumn(group, context)!;
        assert.equal(model.getColumnState(), old);
        assert.equal(model.getColumnById(group.colId), undefined);
        assert.equal(candidate.state.columns[0].colId, group.colId);
        assert.equal(candidate.layout.center.columns[0].colId, group.colId);
        model.commitPrepared(candidate);
        const generated = model.getColumnById(group.colId)!;
        assert.equal(generated.kind, 'hierarchy');
        assert.equal(generated.key, undefined);
        assert.equal(generated.valueGetter, undefined);
        assert.equal(generated.isEditable || generated.isFilterable || generated.isSortable, false);
        assert.deepEqual(
            model.getColumns().map((col) => col.colId),
            ['amount', 'label'],
        );
        assert.equal(model.getProcessingIndex(group.colId), undefined);
        assert.equal(model.getRenderIndex(group.colId), 2);
        assert.equal(model.getRenderColumn(2)?.colId, group.colId);
        assert.equal(model.hasColumn(group.colId), true);
        assert.equal(model.getLayoutSnapshot().layoutVersion, 1);
    });

    test('mandatory visibility and complete restore are enforced by the existing state commands', () => {
        const model = create();
        const saved = model.getColumnState();
        model.commitPrepared(model.prepareHierarchyColumn(group, context)!);
        assert.throws(
            () =>
                model.prepareColumnState({
                    version: 1,
                    columns: [{ colId: group.colId, isVisible: false }],
                }),
            /mandatory|hierarchy.*visible/i,
        );
        assert.throws(() => model.prepareColumnRestore(saved), /complete|hierarchy/i);
        const hidden: ColumnState = {
            version: 1,
            columns: model
                .getColumnState()
                .columns.map((item) =>
                    item.colId === group.colId ? { ...item, isVisible: false } : item,
                ),
        };
        assert.throws(() => model.prepareColumnRestore(hidden), /mandatory|hierarchy.*visible/i);
    });

    test('mixed activation/restore and removal/restore commit one final column snapshot', () => {
        const model = create();
        const saved = model.getColumnState();
        const complete: ColumnState = {
            version: 1,
            columns: [...saved.columns].reverse().concat([{ ...groupState, width: 240 }]),
        };
        const candidate = model.prepareHierarchyColumn(group, context, complete)!;
        assert.equal(model.getColumnState(), saved);
        model.commitPrepared(candidate);
        assert.deepEqual(
            model.getColumnState().columns.map((item) => item.colId),
            ['label', 'amount', group.colId],
        );
        assert.equal(model.getColumnById(group.colId)?.width, 240);
        assert.equal(model.getLayoutSnapshot().layoutVersion, 1);
        const remove = model.prepareHierarchyColumn(null, context, saved)!;
        model.commitPrepared(remove);
        assert.deepEqual(model.getColumnState(), saved);
        assert.equal(model.getColumnById(group.colId), undefined);
        assert.equal(model.getLayoutSnapshot().layoutVersion, 2);
    });

    test('resize/reorder/pin/reset use the same participant without resetting user changes on disable', () => {
        const model = create();
        model.commitPrepared(model.prepareHierarchyColumn(group, context)!);
        model.commitPrepared(
            model.prepareColumnState({
                version: 1,
                applyOrder: true,
                columns: [
                    { colId: 'label', width: 190 },
                    { colId: group.colId, width: 260, pinned: 'end' },
                ],
            })!,
        );
        model.commitPrepared(model.prepareHierarchyColumn(null)!);
        assert.deepEqual(
            model.getColumnState().columns.map((item) => item.colId),
            ['label', 'amount'],
        );
        assert.equal(model.getColumnById('label')?.width, 190);
        model.commitPrepared(model.prepareHierarchyColumn(group)!);
        model.commitPrepared(model.prepareReset()!);
        assert.equal(model.getColumnById('label')?.width, 150);
        assert.equal(model.getColumnById(group.colId)?.width, 220);
        assert.equal(model.getColumnState().columns[0].colId, group.colId);
    });

    test('equivalent definitions are no-op and source/selection render addresses remain distinct', () => {
        const model = new ColumnModel<Row>([{ key: 'amount' }, { key: 'label' }], undefined, {
            pinned: 'start',
        });
        const selection = model.getSelectionColumn()!;
        assert.equal(model.getRenderIndex(selection.colId), 2);
        model.commitPrepared(model.prepareHierarchyColumn(group, context)!);
        const snapshot = model.getColumnState();
        assert.equal(model.prepareHierarchyColumn({ ...group }, context), null);
        assert.equal(model.getColumnState(), snapshot);
        assert.equal(model.getRenderIndex('amount'), 0);
        assert.equal(model.getRenderIndex(group.colId), 2);
        assert.equal(model.getRenderIndex(selection.colId), 3);
        assert.equal(model.getRenderColumn(3), selection);
        model.commitPrepared(model.prepareHierarchyColumn(null)!);
        assert.equal(model.getRenderIndex(selection.colId), 2);
        assert.equal(model.prepareHierarchyColumn(null), null);
    });

    test('collision, rejected pin budget and late invalid restore do not publish a generated definition', () => {
        const collision = new ColumnModel<Row>([{ key: 'amount', colId: group.colId }]);
        assert.throws(() => collision.prepareHierarchyColumn(group), /collision|already/i);
        const model = create();
        const before = model.getColumnState();
        const version = model.getLayoutSnapshot().layoutVersion;
        assert.throws(
            () =>
                model.prepareHierarchyColumn(
                    { ...group, pinned: 'start' },
                    { ...context, availableWidth: 120 },
                ),
            /pin budget/i,
        );
        const invalid: ColumnState = {
            version: 1,
            columns: [groupState, ...before.columns.map((item) => ({ ...item, width: 0 }))],
        };
        assert.throws(() => model.prepareHierarchyColumn(group, context, invalid), /width/i);
        assert.equal(model.getColumnState(), before);
        assert.equal(model.getColumnById(group.colId), undefined);
        assert.equal(model.getLayoutSnapshot().layoutVersion, version);
    });
});

describe('Phase 3 column definitions', () => {
    test('destroy clears definitions, prepared candidates and utility geometry idempotently', () => {
        const model = new ColumnModel<Row>(
            [{ key: 'amount', formatter: ({ value }): string => String(value), pinned: 'end' }],
            undefined,
            { pinned: 'start' },
        );
        const candidate = model.prepareColumnState({
            version: 1,
            columns: [{ colId: 'amount', width: 200 }],
        })!;
        model.destroy();
        model.destroy();
        assert.deepEqual(model.getColumns(), []);
        assert.deepEqual(model.getColumnState().columns, []);
        assert.equal(model.getColumnById('amount'), undefined);
        assert.equal(model.getProcessingIndex('amount'), undefined);
        assert.equal(model.getSelectionColumn(), null);
        for (const partition of ['start', 'center', 'end'] as const) {
            assert.deepEqual(model.getLayoutSnapshot()[partition].columns, []);
            assert.equal(model.getLayoutSnapshot()[partition].totalWidth, 0);
        }
        assert.throws(() => model.commitPrepared(candidate), /destroyed/i);
        assert.throws(() => model.prepareReset(), /destroyed/i);
        assert.throws(() => model.prepareReflow(model.getLayoutSnapshot().context), /destroyed/i);
    });
    test('selection utility is a collision-safe layout leaf, never a processing or persisted column', () => {
        const model = new ColumnModel<Row>(
            [
                { key: 'amount', colId: '__next_grid_selection__' },
                { key: 'label', pinned: 'start' },
            ],
            undefined,
            { pinned: 'start' },
        );
        const utility = model.getSelectionColumn()!;
        assert.notEqual(utility.colId, '__next_grid_selection__');
        assert.equal(utility.kind, 'selection');
        assert.equal(utility.width, 40);
        assert.equal(utility.key, undefined);
        assert.equal(utility.valueGetter, undefined);
        assert.equal(
            utility.isSortable || utility.isFilterable || utility.isResizable || utility.isMovable,
            false,
        );
        assert.equal(model.hasColumn(utility.colId), false);
        assert.equal(model.getProcessingIndex(utility.colId), undefined);
        assert.equal(model.getColumnById(utility.colId), utility);
        assert.equal(model.getRenderIndex(utility.colId), 2);
        assert.equal(model.getRenderColumn(2), utility);
        assert.equal(model.getColumns().length, 2);
        assert.equal(model.getColumnState().columns.length, 2);
        assert.equal(model.getLayoutSnapshot().start.columns[0].colId, utility.colId);
        assert.throws(
            () =>
                model.prepareColumnState({
                    version: 1,
                    columns: [{ colId: utility.colId, width: 80 }],
                }),
            /unknown/i,
        );
        const restore = model.prepareColumnRestore(model.getColumnState(), {
            availableWidth: 600,
            minCenterWidth: 80,
            isMeasurable: true,
            direction: 'rtl',
        })!;
        model.commitPrepared(restore);
        assert.equal(model.getSelectionColumn(), utility);
        assert.equal(model.getLayoutSnapshot().start.totalWidth, 190);
        const groups = new ColumnGroupModel(
            [{ groupId: 'data', children: ['__next_grid_selection__', 'label'] }],
            model.getColumns().map((column) => column.colId),
        );
        assert.equal(groups.getPath(utility.colId).length, 0);
    });

    test('end utility remains at logical end and participates in normal pin budget/recovery', () => {
        const model = new ColumnModel<Row>(
            [{ key: 'amount', pinned: 'end', width: 100 }],
            undefined,
            { pinned: 'end' },
        );
        const utility = model.getSelectionColumn()!;
        assert.equal(model.getLayoutSnapshot().end.columns.at(-1)?.colId, utility.colId);
        assert.throws(
            () =>
                model.prepareColumnRestore(model.getColumnState(), {
                    availableWidth: 210,
                    minCenterWidth: 80,
                    isMeasurable: true,
                    direction: 'ltr',
                }),
            /pin budget/i,
        );
        const reflow = model.prepareReflow({
            availableWidth: 30,
            minCenterWidth: 80,
            isMeasurable: true,
            direction: 'ltr',
        })!;
        model.commitPrepared(reflow);
        assert.equal(model.getLayoutSnapshot().pinBudgetExceeded, true);
        const recovery = model.prepareColumnState({
            version: 1,
            columns: [{ colId: 'amount', pinned: null }],
        })!;
        model.commitPrepared(recovery);
        assert.equal(model.getLayoutSnapshot().end.totalWidth, 40);
        assert.equal(model.getSelectionColumn(), utility);
    });

    test('normalizes keyless computed identity and contextual values', () => {
        const model = new ColumnModel<Row>([
            {
                colId: 'double',
                valueGetter: ({ data, colId }): number => {
                    assert.equal(colId, 'double');
                    return data.amount * 2;
                },
            },
        ]);
        const column = model.getColumns()[0];
        assert.equal(column.key, undefined);
        assert.equal(column.name, 'double');
        assert.equal(new ValueService<Row>().getValue(column, { amount: 3, label: 'x' }, 4), 6);
        assert.ok(Object.isFrozen(column));
    });

    test('merges all shared defaults without erasing them with undefined', () => {
        const formatter = (): string => 'formatted';
        const defaults: BaseColumnDef<Row> = {
            name: 'Shared',
            width: 90,
            minWidth: 20,
            maxWidth: 110,
            isSortable: true,
            isResizable: true,
            isMovable: false,
            isVisible: false,
            pinned: 'end',
            flex: 2,
            formatter,
        };
        const model = new ColumnModel<Row>(
            [
                { key: 'amount', width: undefined, isVisible: true },
                { colId: 'computed', valueGetter: ({ data }): number => data.amount },
            ],
            defaults,
        );
        const [first, second] = model.getColumns();
        assert.equal(first.width, 90);
        assert.equal(first.isVisible, true);
        assert.equal(first.isMovable, false);
        assert.equal(first.minWidth, 20);
        assert.equal(first.maxWidth, 110);
        assert.equal(first.pinned, 'end');
        assert.equal(first.flex, 2);
        assert.equal(first.formatter, formatter);
        assert.equal(second.name, 'Shared');
        assert.equal(second.isVisible, false);
        defaults.width = 100;
        assert.equal(first.width, 90);
    });

    test('enforces the new minimum with an explicit narrow-column override', () => {
        assert.throws(() => new ColumnModel<Row>([{ key: 'amount', width: 20 }]), /minWidth/);
        const model = new ColumnModel<Row>([{ key: 'amount', width: 20, minWidth: 1 }]);
        assert.equal(model.getColumns()[0].width, 20);
        assert.equal(model.getColumns()[0].isVisible, true);
        assert.equal(model.getColumns()[0].isMovable, true);
        assert.equal(model.getColumns()[0].isResizable, false);
    });

    test('rejects missing value ownership, malformed definitions and identity defaults', () => {
        for (const def of [
            null,
            [],
            42,
            {},
            { colId: 'orphan' },
            { valueGetter: (): number => 1 },
            { colId: '', valueGetter: (): number => 1 },
            { key: 3 },
            { key: 'amount', valueGetter: 'invalid' },
        ]) {
            assert.throws(() => new ColumnModel<Row>([def as unknown as ColumnDef<Row>]));
        }
        for (const property of ['key', 'colId', 'valueGetter']) {
            assert.throws(
                () =>
                    new ColumnModel<Row>([{ key: 'amount' }], {
                        [property]: undefined,
                    } as BaseColumnDef<Row>),
                /defaultColDef/,
            );
        }
        assert.throws(
            () => new ColumnModel<Row>([{ key: 'amount' }], null as unknown as BaseColumnDef<Row>),
        );
        assert.throws(
            () => new ColumnModel<Row>([{ key: 'amount' }], { maxWidth: 10 }),
            /minWidth/,
        );
    });

    test('rejects invalid layout fields and callbacks, including inherited defaults', () => {
        for (const fields of [
            { minWidth: 0 },
            { minWidth: NaN },
            { maxWidth: 20 },
            { maxWidth: Infinity },
            { flex: 0 },
            { flex: -1 },
            { flex: NaN },
            { pinned: 'left' },
            { isVisible: 1 },
            { isMovable: 'yes' },
            { formatter: 1 },
        ]) {
            assert.throws(
                () =>
                    new ColumnModel<Row>([
                        { key: 'amount', ...fields } as unknown as ColumnDef<Row>,
                    ]),
            );
            assert.throws(
                () =>
                    new ColumnModel<Row>(
                        [{ key: 'amount' }],
                        fields as unknown as BaseColumnDef<Row>,
                    ),
            );
        }
    });

    test('computed getter errors retain operation, identity and source index', () => {
        const original = new Error('bad computed value');
        const column = new ColumnModel<Row>([
            {
                colId: 'broken',
                valueGetter: (): never => {
                    throw original;
                },
            },
        ]).getColumns()[0];
        assert.throws(
            () => new ValueService<Row>().getValue(column, { amount: 1, label: '' }, 7),
            (error: unknown) =>
                error instanceof GridValueError &&
                error.colId === 'broken' &&
                error.operation === 'valueGetter' &&
                error.sourceIndices[0] === 7 &&
                error.originalError === original,
        );
    });

    test('inactive computed columns do not disable unrelated built-in kernel operations', () => {
        const model = new ColumnModel<Row>([
            { key: 'amount', isSortable: true, cellDataType: 'number' },
            {
                colId: 'double',
                cellDataType: 'number',
                isSortable: true,
                isFilterable: true,
                valueGetter: ({ data }): number => data.amount * 2,
            },
        ]);
        const state = {
            filters: {},
            quickFilter: '',
            sort: [{ colId: 'amount', direction: 'asc' as const }],
        };
        assert.equal(isKernelEligible(model, state), true);
        assert.equal(
            isKernelEligible(model, { ...state, sort: [{ colId: 'double', direction: 'asc' }] }),
            false,
        );
        assert.equal(isKernelEligible(model, { ...state, quickFilter: 'six' }), false);
    });
});

const layoutContext = {
    availableWidth: 500,
    minCenterWidth: 80,
    isMeasurable: true,
    direction: 'ltr' as const,
};
function transactionModel(): ColumnModel<Row> {
    return new ColumnModel<Row>([
        { key: 'amount', colId: 'a', width: 80 },
        { key: 'label', colId: 'b', width: 120 },
        { colId: 'c', width: 160, valueGetter: ({ data }): number => data.amount * 2 },
    ]);
}

describe('Immutable column transactions', () => {
    test('prepares without mutation, commits one version and keeps hidden lookup/processing order', () => {
        const model = transactionModel();
        const before = model.getColumnState();
        const layout = model.getLayoutSnapshot();
        const change = model.prepareColumnState(
            { version: 1, columns: [{ colId: 'b', isVisible: false }] },
            layoutContext,
        );
        assert.ok(change);
        assert.equal(model.getColumnState(), before);
        assert.equal(model.getLayoutSnapshot(), layout);
        model.commitPrepared(change);
        assert.equal(model.getLayoutSnapshot().layoutVersion, layout.layoutVersion + 1);
        assert.deepEqual(model.getLayoutSnapshot().center.offsets, [0, 80]);
        assert.equal(model.getTotalWidth(), 240);
        assert.deepEqual(
            model.getColumns().map((col) => col.colId),
            ['a', 'b', 'c'],
        );
        assert.equal(model.getColumnById('b')?.isVisible, false);
        assert.ok(Object.isFrozen(model.getColumnState()));
        assert.ok(Object.isFrozen(model.getColumnState().columns[0]));
        assert.ok(Object.isFrozen(model.getLayoutSnapshot().center.columns));
        const committed = model.getLayoutSnapshot();
        assert.equal(
            model.prepareColumnState(
                { version: 1, columns: [{ colId: 'b', isVisible: false }] },
                layoutContext,
            ),
            null,
        );
        assert.equal(model.getLayoutSnapshot(), committed);
    });

    test('partial order is explicit and full restore always restores saved order', () => {
        const model = transactionModel();
        const saved = model.getColumnState();
        const noOrder = model.prepareColumnState(
            { version: 1, columns: [{ colId: 'c', width: 170 }] },
            layoutContext,
        );
        assert.ok(noOrder);
        model.commitPrepared(noOrder);
        assert.deepEqual(
            model.getColumnState().columns.map((col) => col.colId),
            ['a', 'b', 'c'],
        );
        const reorder = model.prepareColumnState(
            { version: 1, columns: [{ colId: 'c' }], applyOrder: true },
            layoutContext,
        );
        assert.ok(reorder);
        model.commitPrepared(reorder);
        assert.deepEqual(
            model.getColumnState().columns.map((col) => col.colId),
            ['c', 'a', 'b'],
        );
        assert.deepEqual(
            model.getColumns().map((col) => col.colId),
            ['a', 'b', 'c'],
        );
        const restore = model.prepareColumnRestore(saved, layoutContext);
        assert.ok(restore);
        model.commitPrepared(restore);
        assert.deepEqual(model.getColumnState(), saved);
        assert.throws(
            () =>
                model.prepareColumnRestore(
                    { ...saved, columns: saved.columns.slice(1) },
                    layoutContext,
                ),
            /complete|missing/,
        );
    });

    test('late invalid batches, unknown fields and foreign/stale candidates preserve every reference', () => {
        const model = transactionModel();
        const before = model.getColumnState();
        const layout = model.getLayoutSnapshot();
        for (const columns of [
            [{ colId: 'a', width: 90 }, { colId: 'missing' }],
            [
                { colId: 'a', width: 90 },
                { colId: 'b', width: 0 },
            ],
            [{ colId: 'a' }, { colId: 'a' }],
            [{ colId: 'b', unknown: true }],
        ])
            assert.throws(() => model.prepareColumnState({ version: 1, columns }, layoutContext));
        assert.equal(model.getColumnState(), before);
        assert.equal(model.getLayoutSnapshot(), layout);
        const first = model.prepareColumnState(
            { version: 1, columns: [{ colId: 'a', width: 90 }] },
            layoutContext,
        );
        const stale = model.prepareColumnState(
            { version: 1, columns: [{ colId: 'b', width: 130 }] },
            layoutContext,
        );
        assert.ok(first);
        assert.ok(stale);
        assert.throws(() => transactionModel().commitPrepared(first), /foreign|prepared/);
        model.commitPrepared(first);
        assert.throws(() => model.commitPrepared(stale), /stale/i);
        assert.throws(() => model.commitPrepared(first), /stale|prepared/i);
    });

    test('all-hidden and reset preserve definitions and immutable ownership', () => {
        const model = transactionModel();
        const hide = model.prepareColumnState(
            { version: 1, columns: ['a', 'b', 'c'].map((colId) => ({ colId, isVisible: false })) },
            layoutContext,
        );
        assert.ok(hide);
        model.commitPrepared(hide);
        assert.equal(model.getTotalWidth(), 0);
        assert.equal(model.getLayoutSnapshot().center.columns.length, 0);
        assert.equal(model.getColumns().length, 3);
        const reset = model.prepareReset(layoutContext);
        assert.ok(reset);
        model.commitPrepared(reset);
        assert.equal(model.getTotalWidth(), 360);
    });

    test('final pin budget rejects pinned resize/show and permits degraded recovery', () => {
        const model = transactionModel();
        const context = { ...layoutContext, availableWidth: 200 };
        const pin = model.prepareColumnState(
            { version: 1, columns: [{ colId: 'a', pinned: 'start' }] },
            context,
        );
        assert.ok(pin);
        model.commitPrepared(pin);
        assert.throws(
            () =>
                model.prepareColumnState(
                    { version: 1, columns: [{ colId: 'a', width: 150 }] },
                    context,
                ),
            /center|budget/,
        );
        assert.throws(
            () =>
                model.prepareColumnState(
                    { version: 1, columns: [{ colId: 'b', pinned: 'end' }] },
                    context,
                ),
            /center|budget/,
        );
        const shrink = model.prepareReflow({ ...context, availableWidth: 40 });
        assert.ok(shrink);
        model.commitPrepared(shrink);
        assert.equal(model.getLayoutSnapshot().pinBudgetExceeded, true);
        assert.equal(model.getLayoutSnapshot().center.clipWidth, 0);
        assert.equal(model.getLayoutSnapshot().start.clipWidth, 40);
        assert.equal(model.getColumnState().columns[0].pinned, 'start');
        const narrow = { ...context, availableWidth: 40 };
        assert.throws(
            () =>
                model.prepareColumnState(
                    { version: 1, columns: [{ colId: 'a', width: 90 }] },
                    narrow,
                ),
            /center|budget/,
        );
        const recover = model.prepareColumnState(
            { version: 1, columns: [{ colId: 'a', pinned: null }] },
            narrow,
        );
        assert.ok(recover);
        model.commitPrepared(recover);
        assert.equal(model.getLayoutSnapshot().pinBudgetExceeded, false);
        assert.equal(model.getLayoutSnapshot().center.clipWidth, 40);
    });

    test('unmeasurable state validates fields but external reveal can degrade without rewriting state', () => {
        const model = transactionModel();
        const detached = { ...layoutContext, availableWidth: 0, isMeasurable: false };
        const pin = model.prepareColumnState(
            { version: 1, columns: [{ colId: 'a', pinned: 'start' }] },
            detached,
        );
        assert.ok(pin);
        model.commitPrepared(pin);
        const state = model.getColumnState();
        const reveal = model.prepareReflow({ ...layoutContext, availableWidth: 50 });
        assert.ok(reveal);
        model.commitPrepared(reveal);
        assert.equal(model.getColumnState(), state);
        assert.equal(model.getLayoutSnapshot().pinBudgetExceeded, true);
        const expand = model.prepareReflow(layoutContext);
        assert.ok(expand);
        model.commitPrepared(expand);
        assert.equal(model.getColumnState(), state);
        assert.equal(model.getLayoutSnapshot().pinBudgetExceeded, false);
        assert.equal(model.prepareReflow(layoutContext), null);
    });
});
