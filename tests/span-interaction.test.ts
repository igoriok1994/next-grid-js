import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createSpanProjection, type ProjectedSpan } from '../src/model/SpanIndex.ts';
import {
    navigateGrid,
    type NavigationContext,
    type NavigationTarget,
} from '../src/model/GridNavigation.ts';
import { ColumnModel } from '../src/model/ColumnModel.ts';
import { resolveColumnVisibility } from '../src/rendering/ViewportNavigation.ts';
import {
    prepareClipboardTargets,
    preparePasteChanges,
    normalizeSpanWriteChanges,
    type ClipboardTargetContext,
} from '../src/data/clipboard/ClipboardTargets.ts';
import { prepareFillPlan } from '../src/data/client/CellFill.ts';

const row = { rowId: 'merged' };
const merged: ProjectedSpan = {
    spanId: 'merged',
    displayIndex: 0,
    lastDisplayIndex: 0,
    rows: [row],
    anchor: { row, colId: 'b' },
    colIds: ['b', 'c', 'd'],
    partition: 'center',
    firstColumn: 1,
    lastColumn: 3,
    logicalStart: 90,
    logicalEnd: 360,
};
const projection = createSpanProjection(1, [merged]);
const context: NavigationContext = {
    colIds: ['a', 'b', 'c', 'd', 'e'],
    rowCount: 3,
    direction: 'ltr',
    bodyHeight: 70,
    rowHeight: 24.5,
    spans: projection,
};

function cell(displayIndex: number, colId: string): NonNullable<NavigationTarget> {
    return { kind: 'cell', displayIndex, colId };
}

test('two dimensional arrows and pages exit the corresponding merged boundary', () => {
    const rectangle = {
        ...merged,
        displayIndex: 1,
        lastDisplayIndex: 3,
        rows: [{ rowId: 'r1' }, { rowId: 'r2' }, { rowId: 'r3' }],
    };
    const twoD = { ...context, rowCount: 6, spans: createSpanProjection(2, [rectangle]) };
    assert.deepEqual(navigateGrid(cell(1, 'b'), 'ArrowDown', twoD), cell(4, 'b'));
    assert.deepEqual(navigateGrid(cell(3, 'c'), 'ArrowUp', twoD), cell(0, 'c'));
    assert.deepEqual(navigateGrid(cell(4, 'c'), 'ArrowUp', twoD), cell(1, 'b'));
    assert.deepEqual(navigateGrid(cell(1, 'b'), 'PageDown', twoD), cell(4, 'b'));
    assert.deepEqual(navigateGrid(cell(1, 'b'), 'ArrowRight', twoD), cell(1, 'e'));
});

test('horizontal navigation exits a span in logical order across directions', () => {
    assert.deepEqual(navigateGrid(cell(0, 'b'), 'ArrowRight', context), cell(0, 'e'));
    assert.deepEqual(navigateGrid(cell(0, 'e'), 'ArrowLeft', context), cell(0, 'b'));
    assert.deepEqual(navigateGrid(cell(0, 'b'), 'ArrowLeft', context), cell(0, 'a'));
    const rtl = { ...context, direction: 'rtl' } as const;
    assert.deepEqual(navigateGrid(cell(0, 'd'), 'ArrowLeft', rtl), cell(0, 'e'));
    assert.deepEqual(navigateGrid(cell(0, 'b'), 'ArrowRight', rtl), cell(0, 'a'));
});

test('vertical, page and End targets resolve covered destinations to the same anchor', () => {
    assert.deepEqual(navigateGrid(cell(1, 'c'), 'ArrowUp', context), cell(0, 'b'));
    assert.deepEqual(navigateGrid(cell(1, 'd'), 'PageUp', context), cell(0, 'b'));
    assert.deepEqual(
        navigateGrid(cell(0, 'a'), 'End', { ...context, colIds: context.colIds.slice(0, -1) }),
        cell(0, 'b'),
    );
    assert.deepEqual(navigateGrid(cell(0, 'b'), 'ArrowDown', context), cell(1, 'b'));
});

test('ensure-visible keeps an oversized containing span still and aligns its full logical bounds', () => {
    const columns = new ColumnModel(
        context.colIds.map((colId) => ({ colId, width: 90, valueGetter: (): number => 0 })),
    );
    const layout = columns.prepareReflow({
        availableWidth: 100,
        minCenterWidth: 80,
        isMeasurable: true,
        direction: 'ltr',
    })!.layout;
    assert.equal(resolveColumnVisibility(layout, 'b', 200, 'nearest', merged), 200);
    assert.equal(resolveColumnVisibility(layout, 'b', 0, 'end', merged), 260);
});

const clipboard: ClipboardTargetContext = {
    columns: context.colIds,
    rowCount: 3,
    dataEpoch: 'epoch',
    ranges: [],
    focus: { kind: 'cell', displayIndex: 0, rowId: 'merged', colId: 'b' },
    getSourceIndex: (index): number => index,
    getDisplayIndexById: (): number => 0,
    spans: projection,
};

test('copy expands focused span coordinates while paste validates coverage and writes the anchor once', () => {
    const copy = prepareClipboardTargets(clipboard, 10, true)!;
    assert.deepEqual(copy.columns, ['b', 'c', 'd']);
    const targets = prepareClipboardTargets(clipboard, 10)!;
    assert.throws(() => preparePasteChanges(targets, [['x', '']], clipboard, 10), /partial/i);
    assert.throws(
        () => preparePasteChanges(targets, [['x', 'other', 'x']], clipboard, 10),
        /conflict/i,
    );
    assert.deepEqual(preparePasteChanges(targets, [['x', '', 'x']], clipboard, 10), [
        { cell: { row: { displayIndex: 0 }, colId: 'b' }, newValue: 'x' },
    ]);
});

test('rectangular clipboard validates row-plus-column membership and expands a lower focused cell', () => {
    const rectangle = { ...merged, lastDisplayIndex: 1, rows: [row, { rowId: 'lower' }] };
    const spans = createSpanProjection(2, [rectangle]);
    const ctx = {
        ...clipboard,
        spans,
        focus: { kind: 'cell', displayIndex: 1, rowId: 'lower', colId: 'c' },
    } as const;
    const copy = prepareClipboardTargets(ctx, 10, true)!;
    assert.deepEqual(copy.rows, [0, 1]);
    assert.equal(copy.cells.length, 6);
    const changes = [0, 1].flatMap((displayIndex) =>
        ['b', 'c', 'd'].map((colId) => ({
            cell: { row: { displayIndex }, colId },
            newValue: displayIndex === 0 && colId === 'b' ? 'x' : '',
        })),
    );
    assert.deepEqual(normalizeSpanWriteChanges(changes, spans), [changes[0]]);
    for (const partial of [
        changes.slice(0, 3),
        changes.slice(3),
        changes.slice(0, -1),
        [changes[0]],
    ])
        assert.throws(() => normalizeSpanWriteChanges(partial, spans), /partial/i);
    assert.throws(() => normalizeSpanWriteChanges([...changes, changes[0]], spans), /duplicate/i);
    assert.throws(
        () =>
            normalizeSpanWriteChanges(
                changes.map((change, i) =>
                    i === 3 ? { ...change, newValue: 'conflict' } : change,
                ),
                spans,
            ),
        /conflict/i,
    );
    assert.throws(() => prepareClipboardTargets(ctx, 5, true), /limit/i);
    const source = {
        start: { row: { displayIndex: 1 }, colId: 'b' },
        end: { row: { displayIndex: 1 }, colId: 'd' },
    };
    assert.throws(() => prepareFillPlan(source, source, ctx, 10), /partial/i);
});
