import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { Grid } from 'next-grid-js/core';
import {
    applyProps,
    focusFirst,
    GridBinding,
    GRID_PROPS,
    type Props,
} from '../packages/next-grid-react/src/binding.ts';

/**
 * The React, Vue, Svelte and Angular adapters share one framework-neutral binding of a grid to props.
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
    assert.equal(
        read('next-grid-angular'),
        react,
        'next-grid-angular differs from next-grid-react',
    );
});

type Call = [string, ...unknown[]];

interface FakeGrid {
    readonly grid: Grid<object>;
    readonly calls: Call[];
    names(): string[];
    columns(): string[];
    grouped(): string[];
    pinned(): Record<string, unknown>;
}

/**
 * A grid API that records setter calls and keeps the two core rules that order column updates:
 * grouping names existing columns, and a grouped column cannot be removed.
 */
function fakeGrid(columns: string[] = [], failing: ReadonlySet<string> = new Set()): FakeGrid {
    const calls: Call[] = [];
    let present = new Set(columns);
    // A column reads the row key its `source` names, like a `valueGetter`; by default its colId.
    let sources = new Map<string, string>();
    let rows: Record<string, unknown>[] = [];
    let pivotOptions: { resultColumns?: number; axis?: string } | null = null;
    let tree: ((row: Record<string, unknown>) => unknown) | null = null;
    // A tree reads the path of every row.
    const paths = (data: Record<string, unknown>[], getDataPath = tree): void => {
        for (const row of data)
            if (getDataPath) {
                const path = getDataPath(row);
                if (!Array.isArray(path) || !path.length)
                    throw new Error('Tree data path must be a nonempty array');
            }
    };
    // A pivot over `axis` has a result column per distinct value of the rows.
    const width = (options: { resultColumns?: number; axis?: string }, data = rows): number =>
        options.resultColumns ?? new Set(data.map((row) => row[options.axis!])).size;
    let grouped: string[] = [];
    let pivot = false;
    // `deferred` stands for a busy grid: it takes the row height but lays it out later.
    let rowHeight = 26;
    let limit = 256;
    const pinned: Record<string, unknown> = {};
    // A pinned total takes one of the 100 places of its region: one grand total, and a group
    // total for each distinct value of the grouped column (`group` when none is grouped).
    type Totals = { grand?: string; group?: string } | null;
    let totalsOptions: Totals = null;
    const totals = (
        options: Totals,
        data = rows,
        key = sources.get(grouped[0]) ?? grouped[0] ?? 'group',
    ): Record<string, number> => {
        const counts: Record<string, number> = {};
        if (options?.grand) counts[options.grand] = 1;
        if (options?.group)
            counts[options.group] =
                (counts[options.group] ?? 0) + new Set(data.map((row) => row[key])).size;
        return counts;
    };
    // A pivot hides the pinned rows and the group totals; leaving it shows them again.
    const fits = (area: string, rows: number, total = totals(totalsOptions)[area] ?? 0): void => {
        if (!pivot && rows + total > 100) throw new Error('Pinned rows exceed 100 per region');
    };
    const pinnedCount = (area: string): number =>
        ((pinned[area] as unknown[] | undefined) ?? []).length;
    const record =
        (name: string, run?: (...args: unknown[]) => void) =>
        (...args: unknown[]): void => {
            calls.push([name, ...args]);
            if (failing.has(name)) throw new Error(`${name} failed`);
            run?.(...args);
        };
    const api = {
        setRowData: record('setRowData', (next) => {
            const data = next as Record<string, unknown>[];
            if (pivotOptions && width(pivotOptions, data) > limit)
                throw new Error(`Pivot generated column limit ${limit} exceeded`);
            paths(data);
            for (const [area, total] of Object.entries(totals(totalsOptions, data)))
                fits(area, pinnedCount(area), total);
            rows = data;
        }),
        setRowSource: record('setRowSource'),
        setRemoteDatasource: record('setRemoteDatasource'),
        setViewportDatasource: record('setViewportDatasource'),
        // The fake's pivot options name their schema width, `{ resultColumns }`, or an `axis`.
        setPivot: record('setPivot', (options) => {
            const next = (options as { resultColumns?: number; axis?: string } | false) || null;
            if (next && width(next) > limit)
                throw new Error('Pivot schema exceeds the column limit');
            if (!next)
                for (const [area, total] of Object.entries(totals(totalsOptions)))
                    if (pinnedCount(area) + total > 100)
                        throw new Error('Pinned rows exceed 100 per region');
            pivot = options !== false;
            pivotOptions = next;
        }),
        setCellSpans: record('setCellSpans'),
        setPinnedRows: record('setPinnedRows', (area, rows) => {
            if (failing.has(`setPinnedRows:${String(area)}`))
                throw new Error(`setPinnedRows ${String(area)} failed`);
            fits(area as string, (rows as unknown[]).length);
            pinned[area as string] = rows;
        }),
        setPinnedTotals: record('setPinnedTotals', (options) => {
            const next = (options as Totals | false) || null;
            for (const [area, total] of Object.entries(totals(next)))
                fits(area, pinnedCount(area), total);
            totalsOptions = next;
        }),
        setPivotColumnLimit: record('setPivotColumnLimit', (next) => {
            limit = next as number;
        }),
        setTheme: record('setTheme'),
        setDensity: record('setDensity'),
        setReorderHandle: record('setReorderHandle'),
        setRowHeight: record('setRowHeight', (height) => {
            if (!failing.has('deferred')) rowHeight = (height as number | null) ?? 26;
        }),
        getRowHeight: (): number => rowHeight,
        isSizingPending: (): boolean => failing.has('deferred'),
        setHeaderRowHeight: record('setHeaderRowHeight'),
        setColumnDefs: record('setColumnDefs', (defs, options) => {
            const ids = new Set((defs as { colId: string }[]).map((def) => def.colId));
            const min = (options as { defaultColDef?: { minWidth?: number } } | undefined)
                ?.defaultColDef?.minWidth;
            for (const def of defs as { colId: string; width?: number }[])
                if (min !== undefined && def.width !== undefined && def.width < min)
                    throw new Error(`Column "${def.colId}" width violates minWidth`);
            const order = [...ids];
            const before = [...present];
            if (
                pivot &&
                (order.length !== before.length || order.some((id, i) => id !== before[i]))
            )
                throw new Error(
                    'Columns cannot be added, removed or reordered while pivot is enabled',
                );
            for (const id of grouped)
                if (!ids.has(id)) throw new Error(`Column "${id}" is used by row grouping`);
            const next = new Map(
                (defs as { colId: string; source?: string }[]).map((def) => [
                    def.colId,
                    def.source ?? def.colId,
                ]),
            );
            if (grouped.length)
                for (const [area, total] of Object.entries(
                    totals(totalsOptions, rows, next.get(grouped[0])),
                ))
                    fits(area, pinnedCount(area), total);
            present = ids;
            sources = next;
        }),
        setHierarchyOptions: record('setHierarchyOptions', (options) => {
            if (pivot) throw new Error('Source hierarchy cannot change while pivot is active');
            const ids =
                options === false
                    ? []
                    : ((options as { rowGrouping?: { columns: string[] } }).rowGrouping?.columns ??
                      []);
            for (const id of ids) if (!present.has(id)) throw new Error(`Unknown column "${id}"`);
            const getDataPath =
                options === false
                    ? null
                    : ((options as { treeData?: { getDataPath: typeof tree } }).treeData
                          ?.getDataPath ?? null);
            paths(rows, getDataPath);
            for (const [area, total] of Object.entries(totals(totalsOptions, rows, ids[0])))
                fits(area, pinnedCount(area), total);
            grouped = ids;
            tree = getDataPath;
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
        pinned: () => ({ ...pinned }),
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
    assert.deepEqual(fake.names(), ['setTheme', 'setRowData']);
    assert.equal(result.applied.theme, 'dark');
    assert.equal(result.applied.rowData, previous.rowData, 'the failed prop keeps its old value');

    // The next render with the same props retries only what failed.
    const retry = fakeGrid();
    const again = applyProps(retry.grid, result.applied, next, noWarn);
    assert.deepEqual(retry.calls, [['setRowData', rows]]);
    assert.equal(again.failed, false);
    assert.equal(again.applied, next);
});

test('density, rowHeight and headerRowHeight apply on the live grid in that order', () => {
    const rowData: unknown[] = [];
    const previous: Props = { rowData };
    const next: Props = { rowData, density: 'compact', rowHeight: 40, headerRowHeight: 48 };
    const fake = fakeGrid();
    const result = applyProps(fake.grid, previous, next, noWarn);

    assert.deepEqual(fake.calls, [
        ['setDensity', 'compact'],
        ['setRowHeight', 40],
        ['setHeaderRowHeight', 48],
    ]);
    assert.equal(result.failed, false);
    assert.equal(result.applied, next);

    // A removed prop is back to the default, as at construction.
    const back = fakeGrid();
    applyProps(back.grid, next, { rowData }, noWarn);
    assert.deepEqual(back.calls, [
        ['setDensity', 'default'],
        ['setRowHeight', null],
        ['setHeaderRowHeight', null],
    ]);

    // An unchanged value is no update.
    const same = fakeGrid();
    applyProps(same.grid, next, { ...next, rowHeight: 40 }, noWarn);
    assert.deepEqual(same.calls, []);
});

test('reorderHandle applies live when set, switched and removed', () => {
    assert.ok(GRID_PROPS.includes('reorderHandle'));
    const fake = fakeGrid();
    const hover = { reorderHandle: 'hover' };
    const always = { reorderHandle: 'always' };
    const initial = applyProps(fake.grid, {}, hover, noWarn);
    const switched = applyProps(fake.grid, initial.applied, always, noWarn);
    const repeated = applyProps(fake.grid, switched.applied, always, noWarn);
    const setAgain = applyProps(fake.grid, repeated.applied, hover, noWarn);
    const removed = applyProps(fake.grid, setAgain.applied, {}, noWarn);

    assert.deepEqual(fake.calls, [
        ['setReorderHandle', 'hover'],
        ['setReorderHandle', 'always'],
        ['setReorderHandle', 'hover'],
        ['setReorderHandle', 'always'],
    ]);
    assert.equal(removed.failed, false);
    assert.deepEqual(removed.applied, {});
});

test('sizes apply before every other update', () => {
    const rows = [{ id: 1 }, { id: 2 }];
    const smaller = fakeGrid();
    applyProps(
        smaller.grid,
        { rowHeight: 50, pinnedRows: { bottom: rows } },
        { rowHeight: 24, density: 'compact', pinnedRows: { top: rows } },
        noWarn,
    );
    assert.deepEqual(smaller.calls, [
        ['setDensity', 'compact'],
        ['setRowHeight', 24],
        ['setPinnedRows', 'bottom', []],
        ['setPinnedRows', 'top', rows],
    ]);
});

test('a size the grid lays out later stays unapplied until the grid uses it', () => {
    const fake = fakeGrid([], new Set(['deferred']));
    const previous: Props = { rowHeight: 26 };
    const pending = applyProps(fake.grid, previous, { rowHeight: 40 }, noWarn);
    assert.equal(pending.failed, false);
    assert.notEqual(pending.applied.rowHeight, 26);
    assert.notEqual(pending.applied.rowHeight, 40);

    // Sent again on the next update, and recorded once the grid uses it.
    const ready = fakeGrid();
    const again = applyProps(ready.grid, pending.applied, { rowHeight: 40 }, noWarn);
    assert.deepEqual(ready.calls, [['setRowHeight', 40]]);
    assert.equal(again.applied.rowHeight, 40);

    // Going back to the earlier value is sent too: the grid may still lay out 40 px.
    const back = fakeGrid();
    applyProps(back.grid, pending.applied, { rowHeight: 26 }, noWarn);
    assert.deepEqual(back.calls, [['setRowHeight', 26]]);

    // Density, theme and a cleared row height wait the same way, and a removed prop is sent.
    const others = applyProps(
        fake.grid,
        { rowHeight: 40, density: 'default', theme: 'light' },
        { density: 'compact', theme: 'dark' },
        noWarn,
    );
    const removed = fakeGrid();
    applyProps(removed.grid, others.applied, { theme: 'light' }, noWarn);
    assert.deepEqual(removed.calls, [
        ['setTheme', 'light'],
        ['setDensity', 'default'],
        ['setRowHeight', null],
    ]);
});

test('the binding rethrows a setter error and retries it on the next update', () => {
    const fake = fakeGrid([], new Set(['setRowData']));
    let props: Props = { rowData: [], theme: 'light' };
    const binding = new GridBinding<object>('test', 'remount', () => props);
    // The grid the binding created: the real constructor needs a DOM.
    Object.assign(binding, { current: fake.grid, applied: props });

    props = { rowData: [{ id: 1 }], theme: 'dark' };
    assert.throws(() => binding.update(), /setRowData failed/);
    assert.deepEqual(fake.names(), ['setTheme', 'setRowData']);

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
    assert.deepEqual(fake.names(), ['setHierarchyOptions', 'setColumnDefs', 'setHierarchyOptions']);
    assert.deepEqual(fake.calls[0][1], false, 'grouping lets go of the removed column first');
    assert.deepEqual(fake.calls[1][1], [b], 'the columns change once');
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

test('turning pivot off comes before the columns it kept from changing', () => {
    const [a, b] = [{ colId: 'a' }, { colId: 'b' }];
    const fake = fakeGrid(['a']);
    applyProps(fake.grid, {}, { pivot: { resultColumns: 2 } }, noWarn);
    fake.calls.length = 0;

    const result = applyProps(
        fake.grid,
        { columnDefs: [a], pivot: { resultColumns: 2 } },
        { columnDefs: [a, b] },
        noWarn,
    );
    assert.equal(result.failed, false, String(result.error));
    assert.deepEqual(fake.names(), ['setPivot', 'setColumnDefs']);
    assert.deepEqual(fake.columns(), ['a', 'b']);
});

test('a raised pivotColumnLimit comes before the pivot that needs it, a lowered one after', () => {
    const raising = fakeGrid();
    const raised = applyProps(
        raising.grid,
        {},
        { pivot: { resultColumns: 300 }, pivotColumnLimit: 400 },
        noWarn,
    );
    assert.equal(raised.failed, false, String(raised.error));
    assert.deepEqual(raising.names(), ['setPivotColumnLimit', 'setPivot']);

    const lowering = fakeGrid();
    applyProps(lowering.grid, {}, { pivotColumnLimit: 400 }, noWarn);
    applyProps(lowering.grid, {}, { pivot: { resultColumns: 300 } }, noWarn);
    lowering.calls.length = 0;
    const lowered = applyProps(
        lowering.grid,
        { pivot: { resultColumns: 300 }, pivotColumnLimit: 400 },
        { pivot: { resultColumns: 10 }, pivotColumnLimit: 20 },
        noWarn,
    );
    assert.equal(lowered.failed, false, String(lowered.error));
    assert.deepEqual(lowering.names(), ['setPivot', 'setPivotColumnLimit']);
});

test('pinned rows keep the area that was applied when the other one fails', () => {
    const [oldTop, newTop, oldBottom, newBottom] = [
        [{ id: 1 }],
        [{ id: 2 }],
        [{ id: 3 }],
        [{ id: 4 }],
    ];
    const fake = fakeGrid([], new Set(['setPinnedRows:bottom']));
    const previous: Props = { pinnedRows: { top: oldTop, bottom: oldBottom } };
    const result = applyProps(
        fake.grid,
        previous,
        { pinnedRows: { top: newTop, bottom: newBottom } },
        noWarn,
    );
    assert.equal(result.failed, true);
    assert.deepEqual(fake.pinned(), { top: newTop });
    assert.deepEqual(result.applied.pinnedRows, { top: newTop, bottom: oldBottom });

    // Going back to the earlier props restores the top area.
    const retry = fakeGrid();
    applyProps(retry.grid, result.applied, previous, noWarn);
    assert.deepEqual(retry.pinned(), { top: oldTop });
});

test('a replacement with a new defaultColDef checks only the new columns', () => {
    const a = { colId: 'a', width: 100 };
    const b = { colId: 'b', width: 300 };
    const fake = fakeGrid(['a']);
    applyProps(fake.grid, {}, { rowGrouping: { columns: ['a'] } }, noWarn);
    fake.calls.length = 0;

    const result = applyProps(
        fake.grid,
        { columnDefs: [a], rowGrouping: { columns: ['a'] } },
        { columnDefs: [b], defaultColDef: { minWidth: 200 }, rowGrouping: { columns: ['b'] } },
        noWarn,
    );
    assert.equal(result.failed, false, String(result.error));
    assert.deepEqual(fake.columns(), ['b']);
    assert.deepEqual(fake.grouped(), ['b']);
});

test('pivot off with replaced columns, and a changed pivot over replaced columns', () => {
    const [a, b] = [{ colId: 'a' }, { colId: 'b' }];
    const off = fakeGrid(['a']);
    applyProps(off.grid, {}, { pivot: { resultColumns: 2 } }, noWarn);
    off.calls.length = 0;
    const offResult = applyProps(
        off.grid,
        { columnDefs: [a], pivot: { resultColumns: 2 } },
        { columnDefs: [b] },
        noWarn,
    );
    assert.equal(offResult.failed, false, String(offResult.error));
    assert.deepEqual(off.names(), ['setPivot', 'setColumnDefs']);

    const changed = fakeGrid(['a']);
    applyProps(changed.grid, {}, { pivot: { resultColumns: 2 } }, noWarn);
    changed.calls.length = 0;
    const changedResult = applyProps(
        changed.grid,
        { columnDefs: [a], pivot: { resultColumns: 2 } },
        { columnDefs: [a, b], pivot: { resultColumns: 3 } },
        noWarn,
    );
    assert.equal(changedResult.failed, false, String(changedResult.error));
    assert.deepEqual(changed.calls, [
        ['setPivot', false],
        ['setColumnDefs', [a, b], {}],
        ['setPivot', { resultColumns: 3 }],
    ]);
});

test('a failed configuration after its release leaves it absent, the columns applied', () => {
    const [a, b] = [{ colId: 'a' }, { colId: 'b' }];
    const fake = fakeGrid(['a']);
    applyProps(fake.grid, {}, { rowGrouping: { columns: ['a'] } }, noWarn);
    fake.calls.length = 0;

    const result = applyProps(
        fake.grid,
        { columnDefs: [a], rowGrouping: { columns: ['a'] } },
        { columnDefs: [b], rowGrouping: { columns: ['missing'] } },
        noWarn,
    );
    assert.equal(result.failed, true);
    assert.deepEqual(fake.columns(), ['b']);
    assert.deepEqual(fake.grouped(), []);
    assert.deepEqual(result.applied.columnDefs, [b]);
    assert.equal('rowGrouping' in result.applied, false, 'the grid holds no grouping');
});

test('a new closure in the hierarchy options is no change and the grid calls the latest', () => {
    const fake = fakeGrid();
    const applied = applyProps(
        fake.grid,
        { treeData: { getDataPath: (row: { path: string[] }) => row.path } },
        { treeData: { getDataPath: (row: { path: string[] }) => row.path } },
        noWarn,
    );
    assert.deepEqual(fake.calls, []);
    assert.equal(applied.failed, false);

    let props: Props = { treeData: { getDataPath: (): string[] => ['first'] } };
    const binding = new GridBinding<object>('test', 'remount', () => props);
    Object.assign(binding, { current: fake.grid, applied: props });
    props = { treeData: { getDataPath: (): string[] => ['second'] }, grandTotal: true };
    binding.update();
    const options = fake.calls.at(-1)![1] as { treeData: { getDataPath(): string[] } };
    props = { treeData: { getDataPath: (): string[] => ['third'] }, grandTotal: true };
    binding.update();
    assert.deepEqual(fake.names(), ['setHierarchyOptions'], 'the new closure is no change');
    assert.deepEqual(options.treeData.getDataPath(), ['third']);
});

test('a column reorder with a changed pivot releases the pivot first', () => {
    const [a, b] = [{ colId: 'a' }, { colId: 'b' }];
    const fake = fakeGrid(['a', 'b']);
    applyProps(fake.grid, {}, { pivot: { resultColumns: 2 } }, noWarn);
    fake.calls.length = 0;
    const previous = { columnDefs: [a, b], pivot: { resultColumns: 2 } };
    const next = { columnDefs: [b, a], pivot: { resultColumns: 3 } };
    const result = applyProps(fake.grid, previous, next, noWarn);
    assert.equal(result.failed, false, String(result.error));
    assert.deepEqual(fake.columns(), ['b', 'a']);
    assert.deepEqual(fake.names(), ['setPivot', 'setColumnDefs', 'setPivot']);
});

test('new rows with a changed pivot axis release the pivot before the data', () => {
    const fake = fakeGrid();
    const many = Array.from({ length: 12 }, (_, key) => ({ key, group: 'g' }));
    applyProps(fake.grid, {}, { rowData: [{ key: 1, group: 'g' }] }, noWarn);
    applyProps(fake.grid, {}, { pivot: { axis: 'key' }, pivotColumnLimit: 4 }, noWarn);
    fake.calls.length = 0;
    const result = applyProps(
        fake.grid,
        { rowData: [{ key: 1, group: 'g' }], pivot: { axis: 'key' }, pivotColumnLimit: 4 },
        { rowData: many, pivot: { axis: 'group' }, pivotColumnLimit: 4 },
        noWarn,
    );
    assert.equal(result.failed, false, String(result.error));
    assert.deepEqual(fake.names(), ['setPivot', 'setRowData', 'setPivot']);
    assert.deepEqual(fake.calls.at(-1), ['setPivot', { axis: 'group' }]);
});

test('new flat rows with treeData turned off leave the tree before the data', () => {
    const fake = fakeGrid();
    const treeData = { getDataPath: (row: { path: string[] }): string[] => row.path };
    const tree = [{ path: ['a'] }, { path: ['a', 'b'] }];
    applyProps(fake.grid, {}, { rowData: tree, treeData }, noWarn);
    fake.calls.length = 0;
    const flat = [{ name: 'x' }];
    const result = applyProps(fake.grid, { rowData: tree, treeData }, { rowData: flat }, noWarn);
    assert.equal(result.failed, false, String(result.error));
    assert.deepEqual(fake.calls, [
        ['setHierarchyOptions', false],
        ['setRowData', flat],
    ]);
});

test('new rows with a changed tree path release the tree before the data', () => {
    const fake = fakeGrid();
    const byPath = { getDataPath: (row: { path?: string[] }): string[] | undefined => row.path };
    const tree = [{ path: ['a'] }];
    applyProps(fake.grid, {}, { rowData: tree, treeData: byPath }, noWarn);
    fake.calls.length = 0;
    const byFolder = {
        getDataPath: (row: { folder?: string[] }): string[] | undefined => row.folder,
        extra: true,
    };
    const rows = [{ folder: ['f'] }];
    const result = applyProps(
        fake.grid,
        { rowData: tree, treeData: byPath },
        { rowData: rows, treeData: byFolder },
        noWarn,
    );
    assert.equal(result.failed, false, String(result.error));
    assert.deepEqual(fake.names(), ['setHierarchyOptions', 'setRowData', 'setHierarchyOptions']);
    assert.deepEqual(result.applied.treeData, byFolder);
});

test('development warnings follow the NODE_ENV a bundler puts in', async () => {
    const { transform } = await import('esbuild');
    const source = readFileSync(
        new URL('../packages/next-grid-react/src/binding.ts', import.meta.url),
        'utf8',
    );
    const check = async (define: Record<string, string>, process?: unknown): Promise<boolean> => {
        const { code } = await transform(source, { loader: 'ts', define });
        const body = /^const isDevelopment = (.*\{\n[\s\S]*?\n\}|.*);$/m.exec(code)![1];
        // A browser has no `process`: the check runs with none in scope.
        return new Function('process', `return (${body})();`)(process) as boolean;
    };
    assert.equal(await check({ 'process.env.NODE_ENV': '"production"' }), false);
    assert.equal(await check({ 'process.env.NODE_ENV': '"development"' }), true);
    assert.equal(await check({}), true, 'no bundler and no process');
    assert.equal(await check({}, { env: { NODE_ENV: 'production' } }), false);
});

test('pivot and grouping off with new rows: pivot, then grouping, then the data', () => {
    const fake = fakeGrid(['a']);
    const rows = [{ a: 1 }];
    applyProps(fake.grid, {}, { rowGrouping: { columns: ['a'] } }, noWarn);
    applyProps(fake.grid, {}, { pivot: { resultColumns: 2 } }, noWarn);
    fake.calls.length = 0;
    const next = [{ a: 2 }];
    const result = applyProps(
        fake.grid,
        { rowData: rows, rowGrouping: { columns: ['a'] }, pivot: { resultColumns: 2 } },
        { rowData: next },
        noWarn,
    );
    assert.equal(result.failed, false, String(result.error));
    assert.deepEqual(fake.calls, [
        ['setPivot', false],
        ['setHierarchyOptions', false],
        ['setRowData', next],
    ]);
    assert.deepEqual(fake.grouped(), []);
});

test('a changed pivot with changed grouping releases the pivot before the grouping', () => {
    const fake = fakeGrid(['a', 'b']);
    applyProps(fake.grid, {}, { rowGrouping: { columns: ['a'] } }, noWarn);
    applyProps(fake.grid, {}, { pivot: { resultColumns: 2 } }, noWarn);
    fake.calls.length = 0;
    const result = applyProps(
        fake.grid,
        { rowGrouping: { columns: ['a'] }, pivot: { resultColumns: 2 } },
        { rowGrouping: { columns: ['b'] }, pivot: { resultColumns: 3 } },
        noWarn,
    );
    assert.equal(result.failed, false, String(result.error));
    assert.deepEqual(fake.names(), ['setPivot', 'setHierarchyOptions', 'setPivot']);
    assert.deepEqual(fake.grouped(), ['b']);
});

test('a pinned total that goes with 100 new pinned rows leaves its place first', () => {
    const fake = fakeGrid();
    applyProps(fake.grid, {}, { pinnedTotals: { grand: 'bottom', placement: 'move' } }, noWarn);
    fake.calls.length = 0;
    const bottom = Array.from({ length: 100 }, (_, index) => ({ index }));
    const result = applyProps(
        fake.grid,
        { pinnedTotals: { grand: 'bottom', placement: 'move' } },
        { pinnedTotals: false, pinnedRows: { bottom } },
        noWarn,
    );
    assert.equal(result.failed, false, String(result.error));
    assert.deepEqual(fake.names(), ['setPinnedTotals', 'setPinnedRows']);
    assert.equal((fake.pinned().bottom as unknown[]).length, 100);
});

test('99 pinned rows and a moved total: the total lets go, the rows, the total again', () => {
    const fake = fakeGrid();
    applyProps(fake.grid, {}, { pinnedTotals: { grand: 'bottom', placement: 'move' } }, noWarn);
    fake.calls.length = 0;
    const top = Array.from({ length: 100 }, (_, index) => ({ index }));
    const bottom = Array.from({ length: 99 }, (_, index) => ({ index }));
    const result = applyProps(
        fake.grid,
        { pinnedTotals: { grand: 'bottom', placement: 'move' }, pinnedRows: { top } },
        { pinnedTotals: { grand: 'bottom', placement: 'copy' }, pinnedRows: { bottom } },
        noWarn,
    );
    assert.equal(result.failed, false, String(result.error));
    assert.deepEqual(fake.names(), [
        'setPinnedTotals',
        'setPinnedRows',
        'setPinnedRows',
        'setPinnedTotals',
    ]);
});

test('new rows that add a group total, with the totals turned off or fewer pinned rows', () => {
    const group = { group: 'bottom', placement: 'move' } as const;
    const bottom = (count: number): object[] => Array.from({ length: count }, (_, i) => ({ i }));
    const start = {
        rowData: [{ group: 1 }],
        pinnedTotals: group,
        pinnedRows: { bottom: bottom(99) },
    };
    const grown = [{ group: 1 }, { group: 2 }];
    const setup = (): FakeGrid => {
        const fake = fakeGrid();
        applyProps(fake.grid, {}, start, noWarn);
        fake.calls.length = 0;
        return fake;
    };

    const off = setup();
    const offResult = applyProps(
        off.grid,
        start,
        { rowData: grown, pinnedRows: start.pinnedRows },
        noWarn,
    );
    assert.equal(offResult.failed, false, String(offResult.error));
    assert.deepEqual(off.names(), ['setPinnedTotals', 'setRowData']);

    const fewer = setup();
    const fewerRows = { bottom: bottom(98) };
    const fewerResult = applyProps(
        fewer.grid,
        start,
        { rowData: grown, pinnedTotals: group, pinnedRows: fewerRows },
        noWarn,
    );
    assert.equal(fewerResult.failed, false, String(fewerResult.error));
    assert.deepEqual(fewer.names(), [
        'setPinnedTotals',
        'setPinnedRows',
        'setRowData',
        'setPinnedTotals',
    ]);
    assert.equal((fewer.pinned().bottom as unknown[]).length, 98);
});

test('a grouping change that adds a group total, with fewer pinned rows or totals off', () => {
    const group = { group: 'bottom', placement: 'move' } as const;
    const bottom = (count: number): object[] => Array.from({ length: count }, (_, i) => ({ i }));
    const rowData = [
        { a: 1, b: 1 },
        { a: 1, b: 2 },
    ];
    const start = {
        rowData,
        rowGrouping: { columns: ['a'] },
        pinnedTotals: group,
        pinnedRows: { bottom: bottom(99) },
    };
    const setup = (): FakeGrid => {
        const fake = fakeGrid(['a', 'b']);
        applyProps(fake.grid, {}, start, noWarn);
        fake.calls.length = 0;
        return fake;
    };

    const fewer = setup();
    const fewerResult = applyProps(
        fewer.grid,
        start,
        { ...start, rowGrouping: { columns: ['b'] }, pinnedRows: { bottom: bottom(98) } },
        noWarn,
    );
    assert.equal(fewerResult.failed, false, String(fewerResult.error));
    assert.deepEqual(fewer.grouped(), ['b']);
    assert.equal((fewer.pinned().bottom as unknown[]).length, 98);

    const off = setup();
    const offResult = applyProps(
        off.grid,
        start,
        { rowData, rowGrouping: { columns: ['b'] }, pinnedRows: start.pinnedRows },
        noWarn,
    );
    assert.equal(offResult.failed, false, String(offResult.error));
    assert.deepEqual(off.grouped(), ['b']);
});

test('a new value source of the grouped column that adds a group total', () => {
    const group = { group: 'bottom', placement: 'move' } as const;
    const bottom = (count: number): object[] => Array.from({ length: count }, (_, i) => ({ i }));
    const start = {
        rowData: [
            { a: 1, b: 1 },
            { a: 1, b: 2 },
        ],
        columnDefs: [{ colId: 'g', source: 'a' }],
        rowGrouping: { columns: ['g'] },
        pinnedTotals: group,
        pinnedRows: { bottom: bottom(99) },
    };
    const setup = (): FakeGrid => {
        const fake = fakeGrid(['g']);
        applyProps(fake.grid, {}, start, noWarn);
        fake.calls.length = 0;
        return fake;
    };
    const columnDefs = [{ colId: 'g', source: 'b' }];

    const fewer = setup();
    const fewerResult = applyProps(
        fewer.grid,
        start,
        { ...start, columnDefs, pinnedRows: { bottom: bottom(98) } },
        noWarn,
    );
    assert.equal(fewerResult.failed, false, String(fewerResult.error));
    assert.equal((fewer.pinned().bottom as unknown[]).length, 98);

    const off = setup();
    const withoutTotals = { ...start, pinnedTotals: undefined };
    const offResult = applyProps(off.grid, start, { ...withoutTotals, columnDefs }, noWarn);
    assert.equal(offResult.failed, false, String(offResult.error));
});

test('leaving pivot with fewer pinned rows or without the totals that the exit shows', () => {
    const group = { group: 'bottom', placement: 'move' } as const;
    const bottom = (count: number): object[] => Array.from({ length: count }, (_, i) => ({ i }));
    const start = {
        rowData: [{ group: 1 }],
        pinnedTotals: group,
        pinnedRows: { bottom: bottom(99) },
    };
    const inPivot = { ...start, pivot: { resultColumns: 2 }, pinnedRows: { bottom: bottom(100) } };
    const setup = (): FakeGrid => {
        const fake = fakeGrid();
        applyProps(fake.grid, {}, start, noWarn);
        applyProps(fake.grid, start, inPivot, noWarn);
        fake.calls.length = 0;
        return fake;
    };

    const fewer = setup();
    const fewerResult = applyProps(fewer.grid, inPivot, start, noWarn);
    assert.equal(fewerResult.failed, false, String(fewerResult.error));
    assert.deepEqual(fewerResult.applied, start);
    assert.equal((fewer.pinned().bottom as unknown[]).length, 99);

    const off = setup();
    const next = { rowData: start.rowData, pinnedRows: inPivot.pinnedRows };
    const offResult = applyProps(off.grid, inPivot, next, noWarn);
    assert.equal(offResult.failed, false, String(offResult.error));
    assert.deepEqual(offResult.applied, next);
});

test('a new value source of a column grouped through the grid API, with fewer pinned rows', () => {
    const group = { group: 'bottom', placement: 'move' } as const;
    const bottom = (count: number): object[] => Array.from({ length: count }, (_, i) => ({ i }));
    const start = {
        columnDefs: [{ colId: 'g' }],
        rowData: [
            { g: 1, b: 1 },
            { g: 1, b: 2 },
        ],
        pinnedTotals: group,
        pinnedRows: { bottom: bottom(99) },
    };
    const fake = fakeGrid(['g']);
    applyProps(fake.grid, {}, start, noWarn);
    (fake.grid as unknown as Record<string, (options: unknown) => void>).setHierarchyOptions({
        rowGrouping: { columns: ['g'] },
    });
    fake.calls.length = 0;
    const next = {
        ...start,
        columnDefs: [{ colId: 'g', source: 'b' }],
        pinnedRows: { bottom: bottom(98) },
    };
    const result = applyProps(fake.grid, start, next, noWarn);
    assert.equal(result.failed, false, String(result.error));
    assert.deepEqual(result.applied, next);
    assert.equal((fake.pinned().bottom as unknown[]).length, 98);
});

test('a callback error is reported once, also when another prop changes with it', () => {
    let calls = 0;
    // A `getDataPath` that throws on its first call for a new row.
    const getDataPath = (row: Record<string, unknown>): unknown[] => {
        if (row.id === 3 && calls++ === 0) throw new Error('getDataPath failed');
        return [String(row.id)];
    };
    const start = { rowData: [{ id: 1 }, { id: 2 }], treeData: { getDataPath }, theme: 'light' };
    const fake = fakeGrid();
    applyProps(fake.grid, {}, start, noWarn);
    const result = applyProps(
        fake.grid,
        start,
        { ...start, rowData: [{ id: 3 }], theme: 'dark' },
        noWarn,
    );
    assert.equal(result.failed, true);
    assert.match(String(result.error), /getDataPath failed/);
    assert.equal(calls, 1, 'the failed rows are not set again in the same update');
    assert.equal(result.applied.rowData, start.rowData);
});

test('leaving pivot when a pinned row or the group total moves to the other area', () => {
    const bottom = (count: number): object[] => Array.from({ length: count }, (_, i) => ({ i }));
    const start = {
        rowData: [{ group: 1 }],
        pinnedTotals: { group: 'bottom', placement: 'move' },
        pinnedRows: { bottom: bottom(99) },
    };
    const inPivot = { ...start, pivot: { resultColumns: 2 }, pinnedRows: { bottom: bottom(100) } };
    const setup = (): FakeGrid => {
        const fake = fakeGrid();
        applyProps(fake.grid, {}, start, noWarn);
        applyProps(fake.grid, start, inPivot, noWarn);
        fake.calls.length = 0;
        return fake;
    };

    const moved = setup();
    const movedNext = { ...start, pinnedRows: { top: bottom(1), bottom: bottom(99) } };
    const movedResult = applyProps(moved.grid, inPivot, movedNext, noWarn);
    assert.equal(movedResult.failed, false, String(movedResult.error));
    assert.deepEqual(movedResult.applied, movedNext);
    assert.equal((moved.pinned().top as unknown[]).length, 1);
    assert.equal((moved.pinned().bottom as unknown[]).length, 99);

    const total = setup();
    const totalNext = {
        ...start,
        pinnedTotals: { group: 'top', placement: 'move' },
        pinnedRows: inPivot.pinnedRows,
    };
    const totalResult = applyProps(total.grid, inPivot, totalNext, noWarn);
    assert.equal(totalResult.failed, false, String(totalResult.error));
    assert.deepEqual(totalResult.applied, totalNext);
});

test('a pinned area that grows fails alone after an area that shrank', () => {
    const bottom = (count: number): object[] => Array.from({ length: count }, (_, i) => ({ i }));
    const previous = { pinnedRows: { bottom: bottom(3) } };
    const next = { pinnedRows: { top: bottom(1), bottom: bottom(2) } };
    const fake = fakeGrid([], new Set(['setPinnedRows:top']));
    applyProps(fake.grid, {}, previous, noWarn);
    const result = applyProps(fake.grid, previous, next, noWarn);
    assert.equal(result.failed, true);
    assert.deepEqual(result.applied, { pinnedRows: { bottom: next.pinnedRows.bottom } });
});

test('a removed column with pivot turned on: the columns change before the pivot', () => {
    const a = { colId: 'a' };
    const b = { colId: 'b' };
    const plain = fakeGrid(['a', 'b']);
    const result = applyProps(
        plain.grid,
        { columnDefs: [a, b] },
        { columnDefs: [b], pivot: { resultColumns: 2 } },
        noWarn,
    );
    assert.equal(result.failed, false, String(result.error));
    assert.deepEqual(plain.names(), ['setColumnDefs', 'setPivot']);

    const grouped = fakeGrid(['a', 'b']);
    applyProps(grouped.grid, {}, { rowGrouping: { columns: ['a'] } }, noWarn);
    grouped.calls.length = 0;
    const regrouped = applyProps(
        grouped.grid,
        { columnDefs: [a, b], rowGrouping: { columns: ['a'] } },
        { columnDefs: [b], pivot: { resultColumns: 2 } },
        noWarn,
    );
    assert.equal(regrouped.failed, false, String(regrouped.error));
    assert.deepEqual(grouped.names(), ['setHierarchyOptions', 'setColumnDefs', 'setPivot']);
});

test('focusFirst skips controls that refuse focus and never scrolls the grid', () => {
    const document = { activeElement: null as unknown };
    const calls: unknown[] = [];
    const control = (
        takes: boolean,
    ): { ownerDocument: unknown; focus(options?: FocusOptions): void } => {
        const target = {
            ownerDocument: document,
            focus(options?: FocusOptions): void {
                calls.push(options);
                if (takes) document.activeElement = target;
            },
        };
        return target;
    };
    const refused = control(false);
    const visible = control(true);
    const element = { querySelectorAll: () => [refused, visible] } as unknown as HTMLElement;
    assert.equal(focusFirst(element), true);
    assert.equal(document.activeElement, visible);
    assert.deepEqual(calls, [{ preventScroll: true }, { preventScroll: true }]);
});

test('focusFirst falls back to an element focusable only from script', () => {
    const document = { activeElement: null as unknown };
    const root = {
        ownerDocument: document,
        focus(): void {
            document.activeElement = root;
        },
    };
    const element = {
        querySelectorAll: (selector: string) => (selector === '[tabindex="-1"]' ? [root] : []),
    } as unknown as HTMLElement;
    assert.equal(focusFirst(element), true);
    assert.equal(document.activeElement, root);
});
