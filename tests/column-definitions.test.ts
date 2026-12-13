import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { CellClassParams } from '../src/core.ts';
import { ColumnModel } from '../src/model/ColumnModel.ts';
import { normalizeColumnClassTokens } from '../src/model/ColumnPresentation.ts';
import type { ColumnDef } from '../src/types.ts';

/**
 * Replacing column definitions at runtime (Phase 9 WP6 Stage 0): the column model prepares the
 * new definitions without changing anything, then stages them for the command that reprocesses
 * and commits, or discards them when that command fails.
 */

interface Row {
    a: number;
    b: number;
    c: number;
    d: number;
}

const context = {
    availableWidth: 1000,
    minCenterWidth: 80,
    isMeasurable: true,
    direction: 'ltr',
} as const;

const ids = (model: ColumnModel<Row>): string[] =>
    model.getColumnState().columns.map((item) => item.colId);

/** Stages, commits the column transaction the command would commit, and accepts. */
function apply(model: ColumnModel<Row>, defs: readonly ColumnDef<Row>[]): void {
    const prepared = model.prepareDefinitions(defs);
    model.stageDefinitions(prepared);
    model.commitPrepared(model.prepareReflow(context)!);
    model.acceptStagedDefinitions();
}

describe('column definition replacement', () => {
    const a: ColumnDef<Row> = { key: 'a' };
    const b: ColumnDef<Row> = { key: 'b' };
    const c: ColumnDef<Row> = { key: 'c' };

    test('identical definition objects are no change and keep the normalized columns', () => {
        const model = new ColumnModel<Row>([a, b]);
        const before = model.getColumnById('a');
        const prepared = model.prepareDefinitions([a, b]);
        assert.equal(prepared.changed, false);
        assert.deepEqual(
            [prepared.added, prepared.removed, prepared.processingChanged],
            [[], [], []],
        );
        apply(model, [a, b]);
        assert.equal(model.getColumnById('a'), before);
    });

    test('kept columns keep user state; added ones take their definition after their neighbour', () => {
        const model = new ColumnModel<Row>([a, b, c]);
        model.commitPrepared(
            model.prepareColumnState({
                version: 1,
                applyOrder: true,
                columns: [{ colId: 'c', width: 300 }, { colId: 'a' }, { colId: 'b' }],
            })!,
        );
        const prepared = model.prepareDefinitions([
            { key: 'd', width: 90 },
            { key: 'a', width: 500, pinned: 'start' },
            { key: 'b' },
            { key: 'c', width: 120, isVisible: false },
        ] as ColumnDef<Row>[]);
        assert.deepEqual(prepared.added, ['d']);
        assert.deepEqual(prepared.removed, []);
        assert.equal(prepared.structural, true);
        apply(model, [
            { key: 'd', width: 90 },
            { key: 'a', width: 500, pinned: 'start' },
            b,
            { key: 'c', width: 120, isVisible: false },
        ]);
        // `d` precedes every kept column in the new order, so it goes first.
        assert.deepEqual(ids(model), ['d', 'c', 'a', 'b']);
        const state = new Map(model.getColumnState().columns.map((item) => [item.colId, item]));
        assert.equal(state.get('d')!.width, 90);
        assert.equal(state.get('c')!.width, 300);
        assert.equal(state.get('c')!.isVisible, true);
        assert.equal(state.get('a')!.pinned, null);
        assert.equal(state.get('a')!.width, 150);
    });

    test('an added column follows the nearest kept column before it; removed columns leave', () => {
        const model = new ColumnModel<Row>([a, b, c]);
        apply(model, [a, { key: 'd' }, c]);
        assert.deepEqual(ids(model), ['a', 'd', 'c']);
        assert.equal(model.getColumnById('b'), undefined);
        assert.equal(model.getProcessingIndex('c'), 2);
        assert.equal(model.getProcessingIndex('b'), undefined);
    });

    test('the reset state becomes the defaults of the new definitions', () => {
        const model = new ColumnModel<Row>([a, b]);
        model.commitPrepared(
            model.prepareColumnState({ version: 1, columns: [{ colId: 'a', width: 300 }] })!,
        );
        apply(model, [{ key: 'a', width: 200 }, b, { key: 'c', isVisible: false }]);
        assert.equal(model.getColumnById('a')!.width, 300);
        model.commitPrepared(model.prepareReset()!);
        assert.deepEqual(
            model
                .getColumnState()
                .columns.map(({ colId, width, isVisible }) => [colId, width, isVisible]),
            [
                ['a', 200, true],
                ['b', 150, true],
                ['c', 150, false],
            ],
        );
    });

    test('changes are classified by what they affect', () => {
        const getter = (): number => 1;
        const model = new ColumnModel<Row>([
            { colId: 'x', valueGetter: getter },
            { key: 'a', name: 'A' },
            { key: 'b' },
        ]);
        const prepared = model.prepareDefinitions([
            { colId: 'x', valueGetter: (): number => 2 },
            { key: 'a', name: 'Renamed' },
            { key: 'b', valueSetter: ({ data }): Row => data },
        ]);
        assert.equal(prepared.changed, true);
        assert.equal(prepared.structural, false);
        assert.deepEqual(prepared.processingChanged, ['x']);
        assert.deepEqual(prepared.editingChanged, ['b']);
    });

    test('a redefined column gets a new value version; a reused one keeps it', () => {
        const model = new ColumnModel<Row>([a, b]);
        const versionA = model.getColumnById('a')!.valueVersion;
        const versionB = model.getColumnById('b')!.valueVersion;
        apply(model, [a, { key: 'b', name: 'B' }]);
        assert.equal(model.getColumnById('a')!.valueVersion, versionA);
        assert.notEqual(model.getColumnById('b')!.valueVersion, versionB);
    });

    test('presentation changes rebuild the render columns without changing processing or state', () => {
        const numeric = {
            key: 'a',
            cellDataType: 'number',
            isSortable: true,
            isFilterable: true,
        } as const;
        const model = new ColumnModel<Row>([numeric, b]);
        const state = model.getColumnState();
        const revision = model.getDefinitionRevision();
        const prepared = model.prepareDefinitions([
            { ...numeric, align: 'center', cellClass: 'value', headerClass: 'heading' },
            b,
        ]);
        assert.equal(prepared.changed, true);
        assert.equal(prepared.stateChanged, false);
        assert.deepEqual(prepared.processingChanged, []);
        assert.deepEqual(prepared.editingChanged, []);
        assert.equal(model.getRenderColumn(0)?.align, 'end');

        model.stageDefinitions(prepared);
        model.commitPrepared(model.prepareReflow(context)!);
        model.acceptStagedDefinitions();

        const column = model.getLayoutSnapshot().center.columns[0];
        assert.equal(column.align, 'center');
        assert.deepEqual(column.cellClass, ['value']);
        assert.deepEqual(column.headerClass, ['heading']);
        assert.equal(model.getColumnState(), state);
        assert.ok(model.getDefinitionRevision() > revision);
    });

    test('invalid definitions throw and change nothing', () => {
        const model = new ColumnModel<Row>([a, b]);
        const columns = model.getColumns();
        const state = model.getColumnState();
        assert.throws(() => model.prepareDefinitions([a, a]), /Duplicate column colId "a"/);
        assert.throws(
            () => model.prepareDefinitions([{ key: 'a', width: -1 }]),
            /width must be a positive number/,
        );
        assert.throws(() => model.prepareDefinitions({} as never), /columnDefs must be an array/);
        assert.equal(model.getColumns(), columns);
        assert.equal(model.getColumnState(), state);
    });

    test('a utility column ID is reserved', () => {
        const model = new ColumnModel<Row>([a], undefined, { pinned: 'start' });
        const utility = model.getSelectionColumn()!.colId;
        assert.throws(
            () => model.prepareDefinitions([{ colId: utility, key: 'a' }]),
            new RegExp(`Column colId "${utility}" is reserved`),
        );
    });

    test('discarding restores the definitions, state and processing indices', () => {
        const model = new ColumnModel<Row>([a, b]);
        const columns = model.getColumns();
        const state = model.getColumnState();
        model.stageDefinitions(model.prepareDefinitions([c, a]));
        assert.equal(model.getColumnById('c')!.colId, 'c');
        assert.equal(model.getProcessingIndex('c'), 0);
        model.discardStagedDefinitions();
        assert.equal(model.getColumns(), columns);
        assert.equal(model.getColumnState(), state);
        assert.equal(model.getColumnById('c'), undefined);
        assert.equal(model.getProcessingIndex('b'), 1);
    });

    test('staged definitions need a column transaction before they are accepted', () => {
        const model = new ColumnModel<Row>([a, b]);
        model.stageDefinitions(model.prepareDefinitions([a, { key: 'b', name: 'B' }]));
        assert.throws(() => model.acceptStagedDefinitions(), /column transaction/);
        // Same state and context: the layout is still rebuilt for the new definitions.
        const change = model.prepareReflow(model.getLayoutSnapshot().context);
        assert.ok(change);
        model.commitPrepared(change);
        model.acceptStagedDefinitions();
        assert.equal(model.getColumnById('b')!.name, 'B');
        assert.equal(model.getRenderColumn(1)!.name, 'B');
    });

    test('a preparation is used once and only on the state it was prepared from', () => {
        const model = new ColumnModel<Row>([a, b]);
        const prepared = model.prepareDefinitions([a]);
        model.commitPrepared(
            model.prepareColumnState({ version: 1, columns: [{ colId: 'a', width: 300 }] })!,
        );
        assert.throws(() => model.stageDefinitions(prepared), /Stale column definitions/);
        const fresh = model.prepareDefinitions([a]);
        model.stageDefinitions(fresh);
        assert.throws(() => model.prepareDefinitions([a, b]), /already staged/);
        model.discardStagedDefinitions();
        assert.throws(() => model.stageDefinitions(fresh), /Foreign or used/);
    });

    test('the hierarchy column stays first and keeps its state', () => {
        const model = new ColumnModel<Row>([a, b]);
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
        model.commitPrepared(model.prepareHierarchyColumn(group, context)!);
        apply(model, [{ key: 'c' }, a]);
        assert.deepEqual(ids(model), ['__next_grid_group__', 'c', 'a']);
        assert.equal(model.getColumnById('__next_grid_group__')!.name, 'Group');
        assert.throws(
            () => model.prepareDefinitions([{ colId: '__next_grid_group__', key: 'a' }]),
            /is reserved/,
        );
    });

    test('while pivot is enabled only same-order definitions are accepted', () => {
        const model = new ColumnModel<Row>([a, b]);
        model.commitPrepared(
            model.preparePivotColumns(
                [{ kind: 'pivotResult', colId: 'm', name: 'M' }],
                context,
                undefined,
                model.preparePivotSourceColumns(null),
            )!,
        );
        assert.throws(
            () => model.prepareDefinitions([b, a]),
            /cannot be added, removed or reordered while pivot is enabled/,
        );
        apply(model, [a, { key: 'b', name: 'B' }]);
        assert.equal(model.getColumnById('b')!.name, 'B');
        assert.deepEqual(ids(model), ['m']);
    });
});

describe('column presentation definitions', () => {
    test('defaults by data type and accepts a column or default alignment override', () => {
        const model = new ColumnModel<Row>([
            { key: 'a', cellDataType: 'number' },
            { key: 'b', cellDataType: 'text' },
            { key: 'c', cellDataType: 'number', align: 'start' },
            { key: 'd' },
        ]);
        assert.deepEqual(
            model.getColumns().map(({ align }) => align),
            ['end', 'start', 'start', 'start'],
        );
        const modelWithDefaults = new ColumnModel<Row>(
            [
                { key: 'a', cellDataType: 'number' },
                { key: 'b', align: 'end' },
            ],
            { align: 'center' },
        );
        assert.deepEqual(
            modelWithDefaults.getColumns().map(({ align }) => align),
            ['center', 'end'],
        );
    });

    test('normalizes static and callback classes, including empty and reserved tokens', () => {
        const cellClass = ({ data }: CellClassParams<Row>): readonly string[] | null =>
            data.a < 0 ? ['negative next-grid-state', 'marked', 'negative'] : null;
        const header = [
            ' custom-header grid-header sorted sorted-asc ',
            'highlight sorted-desc locked',
            '',
            'custom-header',
        ];
        const model = new ColumnModel<Row>(
            [{ key: 'a' }, { key: 'b', cellClass: ' single\t class single grid-cell ' }],
            { cellClass, headerClass: header },
        );
        const [a, b] = model.getColumns();
        assert.equal(a.cellClass, cellClass);
        assert.deepEqual(b.cellClass, ['single', 'class']);
        header.push('added-later');
        assert.deepEqual(a.headerClass, ['custom-header', 'highlight']);
        assert.ok(Object.isFrozen(a.headerClass));

        const params = {
            data: { a: -1, b: 0, c: 0, d: 0 },
            value: -1,
            formattedValue: '-1',
            colId: 'a',
        };
        assert.deepEqual(normalizeColumnClassTokens(cellClass(params)), ['negative', 'marked']);
        assert.deepEqual(
            normalizeColumnClassTokens(cellClass({ ...params, data: { ...params.data, a: 0 } })),
            [],
        );
        assert.deepEqual(normalizeColumnClassTokens(undefined), []);
    });

    test('rejects invalid presentation properties in definitions and defaults', () => {
        const model = new ColumnModel<Row>([{ key: 'a' }]);
        assert.throws(
            () => model.prepareDefinitions([{ key: 'a', align: 'left' as never }]),
            /Column "a" align must be start, center or end/,
        );
        assert.throws(
            () => model.prepareDefinitions([{ key: 'a', cellClass: ['ok', 1] as never }]),
            /Column "a" cellClass must be a string, string array or function/,
        );
        assert.throws(
            () => model.prepareDefinitions([{ key: 'a' }], { headerClass: (() => '') as never }),
            /Column "defaultColDef" headerClass must be a string or string array/,
        );
    });
});
