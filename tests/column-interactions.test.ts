import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
    getKeyboardResizeWidth,
    getPointerResizeWidth,
} from '../src/grid/ColumnResizeController.ts';
import { getDropTargetIndex } from '../src/grid/ColumnReorderController.ts';
import { getMovedColumnPatch } from '../src/model/ColumnModel.ts';

describe('Column resize constraints', () => {
    const column = { width: 150, minWidth: 80, maxWidth: 220 };
    test('pointer guide clamps without mutating authored state and honors logical direction', () => {
        assert.equal(getPointerResizeWidth(column, 150, 100, 200, 'ltr'), 220);
        assert.equal(getPointerResizeWidth(column, 150, 100, 200, 'rtl'), 80);
        assert.equal(getPointerResizeWidth(column, 150, 100, 109.5, 'ltr'), 159.5);
        assert.equal(column.width, 150);
    });
    test('keyboard arrows use 10px, Shift 1px, Home minimum and finite End maximum', () => {
        assert.equal(getKeyboardResizeWidth(column, 'ArrowRight', false, 'ltr'), 160);
        assert.equal(getKeyboardResizeWidth(column, 'ArrowLeft', true, 'ltr'), 149);
        assert.equal(getKeyboardResizeWidth(column, 'ArrowRight', true, 'rtl'), 149);
        assert.equal(getKeyboardResizeWidth(column, 'Home', false, 'ltr'), 80);
        assert.equal(getKeyboardResizeWidth(column, 'End', false, 'ltr'), 220);
        assert.equal(
            getKeyboardResizeWidth({ width: 150, minWidth: 40 }, 'End', false, 'ltr'),
            null,
        );
        assert.equal(getKeyboardResizeWidth(column, 'Enter', false, 'ltr'), null);
    });
});

describe('Canonical column reorder', () => {
    const state = {
        version: 1 as const,
        columns: ['a', 'hidden', 'b', 'c'].map((colId) => ({
            colId,
            width: 100,
            isVisible: colId !== 'hidden',
            pinned: null,
            flex: null,
        })),
    };
    test('move indices address all leaves, preserve hidden order and reject malformed targets', () => {
        assert.deepEqual(
            getMovedColumnPatch(state, 'a', 2).columns?.map((c) => c.colId),
            ['hidden', 'b', 'a', 'c'],
        );
        assert.deepEqual(
            getMovedColumnPatch(state, 'c', 0).columns?.map((c) => c.colId),
            ['c', 'a', 'hidden', 'b'],
        );
        assert.throws(() => getMovedColumnPatch(state, 'unknown', 1), /Unknown/);
        for (const index of [-1, 4, 1.5, NaN])
            assert.throws(() => getMovedColumnPatch(state, 'a', index), /index/);
        assert.deepEqual(
            state.columns.map((c) => c.colId),
            ['a', 'hidden', 'b', 'c'],
        );
    });
    test('drop translates visible midpoint geometry into canonical indices', () => {
        const visible = [
            { colId: 'a', width: 100 },
            { colId: 'b', width: 100 },
            { colId: 'c', width: 100 },
        ];
        assert.equal(getDropTargetIndex(state, visible, [0, 100, 200], 'a', 190), 2);
        assert.equal(getDropTargetIndex(state, visible, [0, 100, 200], 'c', 30), 0);
        assert.equal(getDropTargetIndex(state, visible, [0, 100, 200], 'a', 80), 0);
    });
    test('a partition-end drop stops after its last leaf rather than the grid end', () => {
        const start = [
            { colId: 'a', width: 100 },
            { colId: 'b', width: 100 },
        ];
        assert.equal(getDropTargetIndex(state, start, [0, 100], 'a', 190), 2);
        assert.equal(getDropTargetIndex(state, [{ colId: 'a', width: 100 }], [0], 'a', 190), 0);
    });
    test('utility leaves reserve geometry but cannot become persisted drop targets', () => {
        const start = [
            { colId: 'utility', width: 40 },
            { colId: 'a', width: 100 },
            { colId: 'b', width: 100 },
        ];
        assert.equal(getDropTargetIndex(state, start, [0, 40, 140], 'b', 0), 0);
        const end = [
            { colId: 'b', width: 100 },
            { colId: 'c', width: 100 },
            { colId: 'utility', width: 40 },
        ];
        assert.equal(getDropTargetIndex(state, end, [0, 100, 200], 'b', 240), 3);
    });
});
