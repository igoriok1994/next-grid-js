import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ColumnModel } from '../src/model/ColumnModel.ts';
import { reconcilePivotColumns, createPivotColumnGroups } from '../src/model/PivotColumnState.ts';
import { ColumnGroupModel } from '../src/model/ColumnGroupModel.ts';
import { prepareClientPivot } from '../src/data/pivot/ClientPivot.ts';
import { pivotInput } from './fixtures/pivotRows.ts';

const context = {
    availableWidth: 1000,
    minCenterWidth: 80,
    isMeasurable: true,
    direction: 'rtl',
} as const;
const result = [
    { kind: 'pivotGroup', colId: 'group:result', name: 'Group' },
    { kind: 'pivotResult', colId: 'value:a', name: 'Same' },
    { kind: 'pivotResult', colId: 'value:b', name: 'Same' },
] as const;

test('generated visual columns never replace source processing definitions or inherit source callbacks', () => {
    const callback = (): never => {
        throw new Error('source callback');
    };
    const model = new ColumnModel<{ amount: number }>([{ key: 'amount', formatter: callback }], {
        isEditable: true,
    });
    const source = model.getColumns();
    const sourceState = model.getColumnState();
    const prepared = model.preparePivotColumns(result, context)!;
    assert.equal(model.getColumnState(), sourceState);
    model.commitPrepared(prepared);
    assert.equal(model.getColumns(), source);
    assert.equal(model.getProcessingIndex('amount'), 0);
    assert.equal(model.getProcessingIndex('value:a'), undefined);
    assert.equal(model.getColumnById('value:a'), undefined);
    const visual = model.getVisualColumnById('value:a')!;
    assert.equal(visual.kind, 'pivotResult');
    assert.equal(visual.isSortable, true);
    assert.equal(visual.isEditable, false);
    assert.equal(visual.formatter, undefined);
    assert.equal(model.getRenderColumn(model.getRenderIndex('value:a')!), visual);
    assert.equal(model.prepareReflow(context), null);
    assert.throws(
        () =>
            model.preparePivotColumns(
                [{ kind: 'pivotResult', colId: 'amount', name: 'collision' }],
                context,
            ),
        /collision/i,
    );
    model.commitPrepared(model.preparePivotColumns(null, context)!);
    assert.deepEqual(model.getColumnState(), sourceState);
    assert.equal(model.getColumnById('amount')!.formatter, callback);
});

test('result layout commands use existing transactions and reject last measure or mandatory group hide', () => {
    const model = new ColumnModel<{ amount: number }>([{ key: 'amount' }]);
    model.commitPrepared(model.preparePivotColumns(result, context)!);
    model.commitPrepared(
        model.prepareColumnState(
            {
                version: 1,
                columns: [{ colId: 'value:b', width: 190, pinned: 'end', flex: 2 }],
                applyOrder: true,
            },
            context,
        )!,
    );
    assert.equal(model.getColumnState().columns[0].colId, 'value:b');
    assert.equal(model.getLayoutSnapshot().end.columns[0].width, 190);
    assert.equal(model.preparePivotColumns(result, context), null);
    model.commitPrepared(
        model.prepareColumnState(
            { version: 1, columns: [{ colId: 'value:a', isVisible: false }] },
            context,
        )!,
    );
    assert.throws(
        () =>
            model.prepareColumnState(
                { version: 1, columns: [{ colId: 'value:b', isVisible: false }] },
                context,
            ),
        /visible measure/i,
    );
    assert.throws(
        () =>
            model.prepareColumnState(
                { version: 1, columns: [{ colId: 'group:result', isVisible: false }] },
                context,
            ),
        /mandatory/i,
    );
    const prior = model.getColumnState();
    model.commitPrepared(model.preparePivotColumns([], context)!);
    assert.equal(model.getLayoutSnapshot().center.columns.length, 0);
    assert.equal(model.getColumns().length, 1);
    assert.equal(prior.columns.length, 3);
    model.destroy();
});

test('restoring a nonempty all-hidden result schema reveals the first measure but never invents source columns', () => {
    const model = new ColumnModel<{ amount: number }>([{ key: 'amount' }]);
    model.commitPrepared(model.preparePivotColumns(result, context)!);
    const hidden = {
        version: 1 as const,
        columns: model
            .getColumnState()
            .columns.map((item) => ({ ...item, isVisible: item.colId === 'group:result' })),
    };
    const candidate = model.preparePivotColumns(result, context, hidden);
    if (candidate) model.commitPrepared(candidate);
    assert.equal(
        model.getColumnState().columns.find((item) => item.colId === 'value:a')!.isVisible,
        true,
    );
    assert.equal(
        model.getColumnState().columns.find((item) => item.colId === 'value:b')!.isVisible,
        false,
    );
    assert.equal(model.getColumnById('value:a'), undefined);
    model.destroy();
});

test('dormant reconciliation preserves active order and oldest-to-newest eviction without mutating inputs', () => {
    const item = (colId: string) =>
        ({ colId, width: 150, isVisible: true, pinned: null, flex: null }) as const;
    const dormant = Array.from({ length: 512 }, (_, i) => ({
        schemaKey: 'schema',
        columns: { version: 1 as const, columns: [item(`old${i}`)] },
    }));
    const active = { version: 1 as const, columns: [item('removed')] };
    const next = reconcilePivotColumns(
        'schema',
        [{ ...result[1], colId: 'fresh' }],
        active,
        dormant,
    );
    assert.equal(next.dormantColumns.length, 512);
    assert.equal(next.dormantColumns[0].columns.columns[0].colId, 'old1');
    assert.equal(next.dormantColumns.at(-1)!.columns.columns[0].colId, 'removed');
    assert.equal(dormant[0].columns.columns[0].colId, 'old0');
    const restore = reconcilePivotColumns(
        'schema',
        [
            { ...result[1], colId: 'removed' },
            { ...result[1], colId: 'fresh' },
        ],
        next.columns,
        next.dormantColumns,
    );
    assert.deepEqual(
        restore.columns.columns.map((column) => column.colId),
        ['fresh', 'removed'],
    );
    assert.equal(restore.dormantColumns.length, 511);
});

test('pivot prefix headers use typed encoded identities and existing split-fragment ownership', () => {
    const input = pivotInput(
        [
            { key: 1, sub: 'x' },
            { key: '1', sub: 'x' },
        ],
        {
            options: {
                pivotColumns: ['key', 'sub'],
                rowGroupColumns: [],
                measures: [{ measureId: 'sum', colId: 'amount', aggFunc: 'sum' }],
            },
        },
    );
    const kernel = prepareClientPivot(input);
    const definitions = kernel.schema.columns.map((column) => ({
        kind: 'pivotResult' as const,
        colId: column.colId,
        name: column.name,
    }));
    const model = input.columnModel;
    model.commitPrepared(model.preparePivotColumns(definitions, context)!);
    const groups = new ColumnGroupModel(
        createPivotColumnGroups(kernel.schema),
        definitions.map((column) => column.colId),
    );
    assert.equal(groups.getDepth(), 2);
    assert.notEqual(
        groups.getPath(definitions[0].colId)[0].groupId,
        groups.getPath(definitions[1].colId)[0].groupId,
    );
    const fragments = groups.getFragments(model.getLayoutSnapshot(), { first: 0, last: 1 });
    assert.equal(fragments.length, 4);
    kernel.dispose();
    model.destroy();
});
