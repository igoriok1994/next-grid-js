import assert from 'node:assert/strict';
import { test } from 'node:test';
import { prepareClientPivot } from '../src/data/pivot/ClientPivot.ts';
import { PivotResultView } from '../src/data/pivot/PivotResultView.ts';
import { pivotInput } from './fixtures/pivotRows.ts';
import { decodeHierarchyKey, encodeHierarchyKey } from '../src/data/hierarchy/HierarchyKey.ts';
import { HierarchyIndex } from '../src/data/hierarchy/HierarchyIndex.ts';

function fixture(): {
    kernel: Readonly<import('../src/data/pivot/PivotTypes').PreparedPivotView>;
    view: PivotResultView;
    calls: () => number;
} {
    let calls = 0;
    const input = pivotInput(
        [
            { group: 'A', sub: 'one', key: 'x', amount: 3 },
            { group: 'A', sub: 'two', key: 'x', amount: 1 },
            { group: 'B', sub: 'one', key: 'x', amount: 9 },
        ],
        {
            options: {
                pivotColumns: ['key'],
                rowGroupColumns: ['group', 'sub'],
                measures: [{ measureId: 'sum', colId: 'amount', aggFunc: 'sum' }],
                groupTotals: true,
                columnTotals: true,
            },
            runCallback: <R>(work: () => R): R => {
                calls++;
                return work();
            },
        },
    );
    const kernel = prepareClientPivot(input);
    return {
        kernel,
        view: new PivotResultView(kernel, { enabled: false, page: 0, pageSize: 2 }),
        calls: (): number => calls,
    };
}

test('result scroll anchors retain identity/intra-row position and fall back to visible parents', () => {
    const f = fixture();
    const all = f.view.prepareAllExpanded(true);
    const before = f.calls();
    const anchor = all.captureScrollAnchor(33.25)!;
    const sorted = all.prepareSort([
        { colId: f.kernel.schema.columns[0].colId, direction: 'desc' },
    ]);
    const rank = sorted.getDisplayIndex(anchor.row)!;
    assert.equal(sorted.resolveScrollAnchor(anchor), sorted.getRowGeometry().offsetOf(rank) + 7.25);
    const collapsed = all.prepareExpansion(all.getRowAddress(0)!, false);
    assert.equal(collapsed.resolveScrollAnchor(anchor), 0);
    const total = all.captureScrollAnchor(54)!;
    const terminal = all.prepareExpansion(all.getRowAddress(1)!, false);
    assert.equal(terminal.resolveScrollAnchor(total), 26);
    const page = all.preparePage({ enabled: true, page: 1, pageSize: 2 });
    assert.equal(page.resolveScrollAnchor(anchor), undefined);
    assert.equal(
        all.resolveScrollAnchor({
            ...anchor,
            row: { ...anchor.row, key: { ...anchor.row.key, dataEpoch: 'foreign' } },
        }),
        undefined,
    );
    assert.equal(f.calls(), before);
    for (const view of [page, terminal, collapsed, sorted, all, f.view]) view.dispose();
    f.kernel.dispose();
});

test('result projections expand terminal subtotals and keep previous snapshots and aggregate records intact', () => {
    const f = fixture();
    const before = f.calls();
    assert.equal(f.view.getCounts().pageRows, 3);
    const first = f.view.getDisplayedRowNode(0)!;
    const next = f.view.prepareExpansion(first.address, true);
    assert.equal(f.view.getCounts().pageRows, 3);
    assert.equal(next.getCounts().pageRows, 6);
    assert.equal(next.getDisplayedRowNode(0)!.values, first.values);
    const terminal = next.getDisplayedRowNode(1)!;
    assert.equal(terminal.childCount.count, 1);
    const terminalExpanded = next.prepareExpansion(terminal.address, true);
    assert.equal(terminalExpanded.getDisplayedRowNode(2)!.address.key.totalKind, 'groupTotal');
    assert.equal(
        terminalExpanded.getDisplayedRowNode(terminalExpanded.getCounts().pageRows - 1)!.address.key
            .totalKind,
        'grandTotal',
    );
    const all = f.view.prepareAllExpanded(true);
    assert.equal(all.getCounts().pageRows, 11);
    assert.equal(all.prepareAllExpanded(false).getCounts().pageRows, 3);
    assert.equal(f.calls(), before);
    terminalExpanded.dispose();
    next.dispose();
    all.dispose();
    f.view.dispose();
    f.kernel.dispose();
});

test('result sibling sort is aggregate scalar order with totals fixed and local page ranks', () => {
    const f = fixture();
    const colId = f.kernel.schema.columns[0].colId;
    const all = f.view.prepareAllExpanded(true);
    const sorted = all.prepareSort([{ colId, direction: 'desc' }]);
    assert.equal(sorted.getCellValue(0, colId, true), 9);
    assert.equal(
        sorted.getDisplayedRowNode(0)!.address.key.groupPath.at(-1),
        f.view.getDisplayedRowNode(1)!.address.key.groupPath.at(-1),
    );
    assert.equal(sorted.getDisplayedRowNode(10)!.address.key.totalKind, 'grandTotal');
    const page = sorted.preparePage({ enabled: true, page: 999, pageSize: 2 });
    assert.equal(page.pagination.page, 5);
    assert.equal(page.getCounts().visibleResultRows, 11);
    assert.equal(page.getCounts().pageRows, 1);
    assert.equal(page.getDisplayedRowNode(0)!.displayIndex, 0);
    assert.equal(page.getDisplayIndex(page.getDisplayedRowNode(0)!.address), 0);
    assert.equal(page.getDisplayIndex(sorted.getDisplayedRowNode(0)!.address), undefined);
    assert.equal(page.getRowGeometry().totalHeight, 26);
    assert.throws(
        () => sorted.prepareSort([{ colId: 'source', direction: 'asc' }]),
        /result column/i,
    );
    page.dispose();
    sorted.dispose();
    all.dispose();
    f.view.dispose();
    f.kernel.dispose();
});

test('large expansion and paging reuse values without source, key, filter or aggregate callbacks', () => {
    let callbacks = 0;
    const input = pivotInput(
        Array.from({ length: 10000 }, (_, i) => ({ group: `G${i % 1000}`, key: 'x', amount: i })),
        {
            options: {
                pivotColumns: ['key'],
                rowGroupColumns: ['group'],
                measures: [{ measureId: 'sum', colId: 'amount', aggFunc: 'sum' }],
                groupTotals: true,
            },
            runCallback: <R>(work: () => R): R => {
                callbacks++;
                return work();
            },
        },
    );
    const kernel = prepareClientPivot(input);
    const view = new PivotResultView(kernel, { enabled: false, page: 0, pageSize: 25 });
    const before = callbacks;
    const expanded = view.prepareAllExpanded(true);
    const page = expanded.preparePage({ enabled: true, page: 70, pageSize: 25 });
    assert.equal(expanded.getCounts().bodyRows, 2000);
    assert.equal(page.getCounts().pageRows, 25);
    assert.equal(callbacks, before);
    page.dispose();
    expanded.dispose();
    view.dispose();
    kernel.dispose();
});

test('page-only projection shares immutable topology with independent disposal', (context) => {
    const f = fixture();
    const expanded = f.view.prepareAllExpanded(true);
    const originalFork = HierarchyIndex.prototype.fork;
    let copies = 0;
    context.mock.method(HierarchyIndex.prototype, 'fork', function (this: HierarchyIndex<never>) {
        copies++;
        return originalFork.call(this);
    });
    const page = expanded.preparePage({ enabled: true, page: 1, pageSize: 2 });
    assert.equal(copies, 0);
    expanded.dispose();
    assert.equal(page.getCounts().pageRows, 2);
    assert.ok(page.getDisplayedRowNode(0));
    page.dispose();
    assert.throws(() => page.getDisplayedRowNode(0), /disposed/);
    assert.ok(f.view.getDisplayedRowNode(0));
    f.view.dispose();
    f.kernel.dispose();
});

test('typed canonical siblings, stable ties and scalar sorts keep null last in either direction', () => {
    const keys = [10, 2, false, true, 'Item2', 'Item10', null];
    const amounts = [null, null, false, true, 1, 'text', 0];
    const input = pivotInput(
        keys.map((group, i) => ({ group, key: 'x', amount: amounts[i] })),
        {
            options: {
                pivotColumns: ['key'],
                rowGroupColumns: ['group'],
                measures: [{ measureId: 'scalar', colId: 'amount', aggFunc: 'scalar' }],
            },
            aggregateFunctions: {
                scalar: {
                    compute: ({ values }) => {
                        const value: unknown = [...values][0];
                        return typeof value === 'number' ||
                            typeof value === 'boolean' ||
                            typeof value === 'string'
                            ? value
                            : null;
                    },
                },
            },
        },
    );
    const kernel = prepareClientPivot(input);
    const view = new PivotResultView(
        kernel,
        { enabled: false, page: 0, pageSize: 25 },
        {
            defaultExpandedDepth: 'all',
            overrides: [{ groupPath: [encodeHierarchyKey('removed')], expanded: true }],
        },
    );
    const rowKeys = (current: PivotResultView): unknown[] =>
        Array.from({ length: current.getCounts().pageRows }, (_, i) =>
            decodeHierarchyKey(current.getDisplayedRowNode(i)!.address.key.groupPath[0]),
        );
    assert.deepEqual(rowKeys(view), [null, false, true, 2, 10, 'Item10', 'Item2']);
    assert.equal(view.expansion.overrides.length, 0);
    const id = kernel.schema.columns[0].colId;
    const asc = view.prepareSort([{ colId: id, direction: 'asc' }]);
    const desc = view.prepareSort([{ colId: id, direction: 'desc' }]);
    assert.deepEqual(rowKeys(asc), [false, true, null, 'Item2', 'Item10', 2, 10]);
    assert.deepEqual(rowKeys(desc), ['Item10', 'Item2', null, true, false, 2, 10]);
    assert.throws(() => view.prepareExpansion(view.getRowAddress(0)!, true), /descendants/);
    kernel.dispose();
    assert.equal(asc.getCounts().pageRows, 7);
    asc.dispose();
    assert.throws(() => asc.getCounts(), /disposed/);
    assert.equal(desc.getCounts().pageRows, 7);
    desc.dispose();
    view.dispose();
});

test('cell value reads resolve columns without scanning the schema and keep group labels', () => {
    const f = fixture();
    let scans = 0;
    const columns = new Proxy([...f.kernel.schema.columns], {
        get(target, key, receiver): unknown {
            if (['find', 'some', 'findIndex', 'filter', 'indexOf'].includes(String(key))) scans++;
            return Reflect.get(target, key, receiver);
        },
    });
    const kernel = {
        ...f.kernel,
        schema: { ...f.kernel.schema, columns },
    } as typeof f.kernel;
    const view = new PivotResultView(kernel, { enabled: false, page: 0, pageSize: 2 });
    const node = view.getDisplayedRowNode(0)!;
    const groupColId = JSON.stringify(['pivotGroup', kernel.schema.schemaKey]);
    const before = scans;
    for (let i = 0; i < 50; i++) {
        for (const column of f.kernel.schema.columns)
            view.getNodeCellValue(node, column.colId, false);
        assert.equal(view.getNodeCellValue(node, groupColId, false), 'A');
        assert.equal(view.getNodeCellValue(node, 'unknown', false), undefined);
    }
    assert.equal(scans, before, 'cell reads must not scan schema.columns');
    const first = f.kernel.schema.columns[0].colId;
    assert.equal(view.getNodeCellValue(node, first, true), node.values[first]);
    view.dispose();
    f.view.dispose();
    f.kernel.dispose();
});
