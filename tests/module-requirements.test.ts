import assert from 'node:assert/strict';
import { test } from 'node:test';
import { installGridModules } from '../src/grid/modules/GridModules.ts';
import { DEFAULT_GRID_TEXT } from '../src/locale/GridText.ts';
import type { GridOptions } from '../src/types.ts';

// The modules themselves import the grid's command chain, which only the browser suites load;
// `interaction-modules.spec.ts` checks which modules each grid class installs.

function install(options: object): readonly string[] {
    return installGridModules({}, {}, options as GridOptions<object>, {
        text: DEFAULT_GRID_TEXT,
    }).map((instance) => instance.moduleName);
}

test('detail and full-width options name their missing module', () => {
    assert.throws(() => install({ detail: { isMaster: () => true, renderer: () => null } }), {
        message: 'Grid option "detail" requires DetailModule',
    });
    assert.throws(() => install({ getFullWidth: () => false, fullWidthRenderer: () => null }), {
        message: 'Grid option "getFullWidth" requires FullWidthModule',
    });
    // Omitted options need no module.
    assert.deepEqual(install({ detail: undefined, getFullWidth: undefined }), []);
});

test('pivot options name the pivot module', () => {
    const pivot = { rowGroupColumns: [], pivotColumns: ['a'], measures: [] };
    assert.throws(() => install({ pivot }), {
        message: 'Grid option "pivot" requires PivotModule',
    });
    for (const [key, value] of Object.entries({
        pivotColumnLimit: 10,
        pivotAggregateFunctions: {},
        pivotKeyGetter: () => 'a',
        pivotValueFormatter: () => 'a',
        pivotGroupColumn: {},
    }))
        assert.throws(() => install({ [key]: value }), {
            message: `Grid option "${key}" requires PivotModule`,
        });
    assert.deepEqual(install({ pivot: false, pivotColumnLimit: undefined }), []);
});

test('remote row models name the remote module', () => {
    for (const rowModelType of ['infinite', 'serverSide', 'viewport'])
        assert.throws(() => install({ rowModelType }), {
            message: 'Grid option "rowModelType" requires RemoteModule',
        });
    assert.deepEqual(install({ rowModelType: undefined }), []);
});

test('declared cell spans name the spans module', () => {
    const span = { spanId: 's', anchor: { kind: 'row', rowId: 'a' }, colId: 'a', colSpan: 2 };
    assert.throws(() => install({ cellSpans: [span] }), {
        message: 'Grid option "cellSpans" requires SpansModule',
    });
    // No declarations need no module.
    assert.deepEqual(install({ cellSpans: [] }), []);
    assert.deepEqual(install({ cellSpans: undefined }), []);
    // A value that is not an array is the option's own error, not a missing module.
    assert.deepEqual(install({ cellSpans: null }), []);
});
