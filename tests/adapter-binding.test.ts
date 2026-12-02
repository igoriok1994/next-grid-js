import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { Grid } from 'next-grid-js/core';
import { applyProps, GridBinding, type Props } from '../packages/next-grid-react/src/binding.ts';

/**
 * The React, Vue and Svelte adapters share one framework-neutral binding of a grid to props.
 * Each package keeps its own copy so it builds alone; the copies must stay identical.
 */
test('the adapters keep identical copies of the shared binding', () => {
    const read = (name: string): string =>
        readFileSync(
            new URL(`../packages/${name}/src/binding.ts`, import.meta.url),
            'utf8',
        ).replace(/\r\n/g, '\n');
    const react = read('next-grid-react');
    assert.equal(read('next-grid-vue'), react, 'next-grid-vue differs from next-grid-react');
    assert.equal(read('next-grid-svelte'), react, 'next-grid-svelte differs from next-grid-react');
});

type Call = [string, ...unknown[]];

interface FakeGrid {
    readonly grid: Grid<object>;
    readonly calls: Call[];
    names(): string[];
    columns(): string[];
    grouped(): string[];
}

/**
 * A grid API that records setter calls and keeps the two core rules that order column updates:
 * grouping names existing columns, and a grouped column cannot be removed.
 */
function fakeGrid(columns: string[] = [], failing: ReadonlySet<string> = new Set()): FakeGrid {
    const calls: Call[] = [];
    let present = new Set(columns);
    let grouped: string[] = [];
    const record =
        (name: string, run?: (...args: unknown[]) => void) =>
        (...args: unknown[]): void => {
            calls.push([name, ...args]);
            if (failing.has(name)) throw new Error(`${name} failed`);
            run?.(...args);
        };
    const api = {
        setRowData: record('setRowData'),
        setRowSource: record('setRowSource'),
        setRemoteDatasource: record('setRemoteDatasource'),
        setViewportDatasource: record('setViewportDatasource'),
        setPivot: record('setPivot'),
        setCellSpans: record('setCellSpans'),
        setPinnedRows: record('setPinnedRows'),
        setPinnedTotals: record('setPinnedTotals'),
        setPivotColumnLimit: record('setPivotColumnLimit'),
        setTheme: record('setTheme'),
        setColumnDefs: record('setColumnDefs', (defs) => {
            const ids = new Set((defs as { colId: string }[]).map((def) => def.colId));
            for (const id of grouped)
                if (!ids.has(id)) throw new Error(`Column "${id}" is used by row grouping`);
            present = ids;
        }),
        setHierarchyOptions: record('setHierarchyOptions', (options) => {
            const ids =
                options === false
                    ? []
                    : ((options as { rowGrouping?: { columns: string[] } }).rowGrouping?.columns ??
                      []);
            for (const id of ids) if (!present.has(id)) throw new Error(`Unknown column "${id}"`);
            grouped = ids;
        }),
        addEventListener: (): void => {},
        destroy: (): void => {},
    };
    return {
        grid: api as unknown as Grid<object>,
        calls,
        names: () => calls.map(([name]) => name),
        columns: () => [...present],
        grouped: () => grouped,
    };
}

const noWarn = (prop: string): void => assert.fail(`unexpected warning for ${prop}`);

test('a failing setter does not skip the other updates and stays unapplied', () => {
    const rows = [{ id: 1 }];
    const previous: Props = { rowData: [], theme: 'light' };
    const next: Props = { rowData: rows, theme: 'dark' };
    const fake = fakeGrid([], new Set(['setRowData']));
    const result = applyProps(fake.grid, previous, next, noWarn);

    assert.equal(result.failed, true);
    assert.match(String(result.error), /setRowData failed/);
    assert.deepEqual(fake.names(), ['setRowData', 'setTheme']);
    assert.equal(result.applied.theme, 'dark');
    assert.equal(result.applied.rowData, previous.rowData, 'the failed prop keeps its old value');

    // The next render with the same props retries only what failed.
    const retry = fakeGrid();
    const again = applyProps(retry.grid, result.applied, next, noWarn);
    assert.deepEqual(retry.calls, [['setRowData', rows]]);
    assert.equal(again.failed, false);
    assert.equal(again.applied, next);
});

test('the binding rethrows a setter error and retries it on the next update', () => {
    const fake = fakeGrid([], new Set(['setRowData']));
    let props: Props = { rowData: [], theme: 'light' };
    const binding = new GridBinding<object>('test', 'remount', () => props);
    // The grid the binding created: the real constructor needs a DOM.
    Object.assign(binding, { current: fake.grid, applied: props });

    props = { rowData: [{ id: 1 }], theme: 'dark' };
    assert.throws(() => binding.update(), /setRowData failed/);
    assert.deepEqual(fake.names(), ['setRowData', 'setTheme']);

    fake.calls.length = 0;
    assert.throws(() => binding.update(), /setRowData failed/);
    assert.deepEqual(fake.names(), ['setRowData'], 'the theme is applied once');
});

test('a refused change of the row model keeps the model the grid was created with', () => {
    const rows = [{ id: 1 }];
    const created: Props = { rowData: rows };
    const warnings: string[] = [];
    const warn = (prop: string): void => void warnings.push(prop);
    const fake = fakeGrid();

    const first = applyProps(
        fake.grid,
        created,
        { rowModelType: 'serverSide', datasource: { getRows() {} } },
        warn,
    );
    assert.deepEqual(warnings, ['rowModelType']);
    assert.deepEqual(first.applied, created, 'the refused data props stay unapplied');

    // A later datasource is still a change of the model, not a datasource for a client grid.
    applyProps(
        fake.grid,
        first.applied,
        { rowModelType: 'serverSide', datasource: { getRows() {} } },
        warn,
    );
    assert.deepEqual(fake.calls, []);
    assert.deepEqual(warnings, ['rowModelType', 'rowModelType']);

    // Going back to the rows the grid has is no change.
    applyProps(fake.grid, first.applied, { rowData: rows }, noWarn);
    assert.deepEqual(fake.calls, []);
});

test('one render replaces a column and moves grouping to the new column', () => {
    const a = { colId: 'a' };
    const b = { colId: 'b' };
    const fake = fakeGrid(['a']);
    applyProps(fake.grid, {}, { columnDefs: [a], rowGrouping: { columns: ['a'] } }, noWarn);
    fake.calls.length = 0;

    const result = applyProps(
        fake.grid,
        { columnDefs: [a], rowGrouping: { columns: ['a'] } },
        { columnDefs: [b], rowGrouping: { columns: ['b'] } },
        noWarn,
    );
    assert.equal(result.failed, false, String(result.error));
    assert.deepEqual(fake.names(), ['setColumnDefs', 'setHierarchyOptions', 'setColumnDefs']);
    assert.deepEqual(fake.calls[0][1], [b, a], 'the removed column stays until grouping moves');
    assert.deepEqual(fake.columns(), ['b']);
    assert.deepEqual(fake.grouped(), ['b']);
});

test('columns are added before and removed after the configuration that names them', () => {
    const [a, b] = [{ colId: 'a' }, { colId: 'b' }];

    const adding = fakeGrid(['a']);
    applyProps(
        adding.grid,
        { columnDefs: [a] },
        { columnDefs: [a, b], rowGrouping: { columns: ['b'] } },
        noWarn,
    );
    assert.deepEqual(adding.names(), ['setColumnDefs', 'setHierarchyOptions']);

    const removing = fakeGrid(['a', 'b']);
    applyProps(removing.grid, {}, { rowGrouping: { columns: ['b'] } }, noWarn);
    removing.calls.length = 0;
    applyProps(
        removing.grid,
        { columnDefs: [a, b], rowGrouping: { columns: ['b'] } },
        { columnDefs: [a] },
        noWarn,
    );
    assert.deepEqual(removing.names(), ['setHierarchyOptions', 'setColumnDefs']);
    assert.deepEqual(removing.columns(), ['a']);
});

test('removing pivotColumnLimit restores the core default', () => {
    const fake = fakeGrid();
    applyProps(fake.grid, { pivotColumnLimit: 15 }, {}, noWarn);
    assert.deepEqual(fake.calls, [['setPivotColumnLimit', 256]]);
});
