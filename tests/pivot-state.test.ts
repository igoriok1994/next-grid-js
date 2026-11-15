import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    normalizePivotExpansion,
    normalizePivotState,
    normalizePivotRuntime,
    normalizePivotDormantColumns,
} from '../src/grid/GridPivotState.ts';
import { encodeHierarchyKey } from '../src/data/hierarchy/HierarchyKey.ts';
import { FocusModel } from '../src/model/FocusModel.ts';

const enabled = {
    enabled: true,
    pivotColumns: ['period'],
    rowGroupColumns: ['region'],
    measures: [{ measureId: 'sales', colId: 'sales', aggFunc: 'sum' }],
    aggregationScope: 'filtered',
    rowTotals: false,
    columnTotals: false,
    groupTotals: false,
    schema: { schemaKey: 'schema', schemaRevision: 'revision' },
    expansion: { defaultExpandedDepth: 0, overrides: [] },
};

test('pivot state snapshots config, schema and expansion without retaining authored objects', () => {
    const state = normalizePivotState(enabled);
    assert.deepEqual(state, enabled);
    assert.notEqual(state, enabled);
    assert.ok(Object.isFrozen(state));
    assert.deepEqual(normalizePivotState({ enabled: false }), { enabled: false });
    assert.throws(
        () =>
            normalizePivotState({
                ...enabled,
                measures: [...enabled.measures, ...enabled.measures],
            }),
        /measure/i,
    );
    assert.throws(
        () => normalizePivotState({ ...enabled, schema: { schemaKey: '', schemaRevision: 'x' } }),
        /schema/i,
    );
    let reads = 0;
    assert.throws(
        () =>
            normalizePivotState({
                get enabled(): boolean {
                    reads++;
                    return true;
                },
            }),
        /accessor/i,
    );
    assert.equal(reads, 0);
    assert.throws(
        () => normalizePivotState({ ...enabled, callback: (): void => {} }),
        /serializable|property/i,
    );
});

test('expansion validates encoded paths, duplicate overrides and depth policies', () => {
    assert.deepEqual(normalizePivotExpansion(undefined), {
        defaultExpandedDepth: 0,
        overrides: [],
    });
    const expansion = {
        defaultExpandedDepth: 'all',
        overrides: [{ groupPath: [encodeHierarchyKey('North')], expanded: false }],
    };
    assert.deepEqual(normalizePivotExpansion(expansion), expansion);
    for (const value of [
        null,
        { defaultExpandedDepth: -1, overrides: [] },
        { defaultExpandedDepth: 0, overrides: [{ groupPath: [], expanded: true }] },
        { defaultExpandedDepth: 0, overrides: [{ groupPath: ['x'], expanded: 1 }] },
    ])
        assert.throws(() => normalizePivotExpansion(value));
    assert.throws(
        () =>
            normalizePivotExpansion({
                ...expansion,
                overrides: [...expansion.overrides, ...expansion.overrides],
            }),
        /duplicate/i,
    );
});

test('pivot focus retains its typed namespace and never becomes a source reconciliation rank', () => {
    const model = new FocusModel();
    const row = {
        kind: 'pivotResult',
        key: { dataEpoch: 'epoch', schemaKey: 'schema', groupPath: [], totalKind: 'none' },
    } as const;
    const cell = {
        row,
        column: { kind: 'pivotColumn', schemaKey: 'schema', colId: 'result' },
    } as const;
    const change = model.prepareFocus({ kind: 'pivotResult', cell });
    assert.ok(change);
    model.commitPrepared(change);
    assert.deepEqual(model.getCommittedFocus(), { kind: 'pivotResult', cell });
    assert.equal(model.prepareFocus({ kind: 'pivotResult', cell }), null);
    assert.equal(
        model.prepareReconcile({
            rowCount: 3,
            colIds: ['result'],
            row: { rowId: 'not-a-result', displayIndex: 0 },
        })?.focus,
        null,
    );
    assert.throws(
        () =>
            model.prepareFocus({
                kind: 'pivotResult',
                cell: { ...cell, column: { ...cell.column, schemaKey: 'foreign' } },
            }),
        /schema/,
    );
    model.destroy();
});

test('independent pivot runtime validates callbacks, registry, safe group layout and limit without calling hooks', () => {
    let calls = 0;
    const callback = (): never => {
        calls++;
        throw new Error('must not run');
    };
    const runtime = normalizePivotRuntime({
        pivotKeyGetter: callback,
        pivotValueFormatter: callback,
        pivotAggregateFunctions: { custom: { compute: callback } },
        pivotGroupColumn: { width: 220, pinned: 'start' },
    });
    assert.equal(runtime.pivotColumnLimit, 256);
    assert.equal(runtime.pivotValueFormatter, callback);
    assert.equal(calls, 0);
    for (const value of [
        { pivotColumnLimit: 4097 },
        { pivotColumnLimit: 0 },
        { pivotValueFormatter: 'text' },
        { pivotKeyGetter: null },
        { pivotAggregateFunctions: { broken: {} } },
        { pivotGroupColumn: { valueGetter: callback } },
        { pivotGroupColumn: { width: 10 } },
    ])
        assert.throws(() => normalizePivotRuntime(value));
});

test('dormant state is bounded, one-column, serializable and namespace qualified', () => {
    const item = {
        schemaKey: 's',
        columns: {
            version: 1,
            columns: [{ colId: 'c', width: 150, isVisible: true, pinned: null, flex: null }],
        },
    };
    assert.deepEqual(normalizePivotDormantColumns([item]), [item]);
    assert.throws(() => normalizePivotDormantColumns([item, item]), /duplicate/i);
    assert.throws(
        () => normalizePivotDormantColumns(Array.from({ length: 513 }, () => item)),
        /512/,
    );
    assert.throws(
        () => normalizePivotDormantColumns([{ ...item, columns: { version: 1, columns: [] } }]),
        /one column/,
    );
});
