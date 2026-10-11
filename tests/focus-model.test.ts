import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { FocusModel } from '../src/model/FocusModel.ts';
import type { FocusPosition } from '../src/types.ts';

const cell = { kind: 'cell', rowId: 'row-3', displayIndex: 2, colId: 'b' } as const;

describe('Logical focus candidates', () => {
    test('preparation is immutable and does not publish until commit', () => {
        const model = new FocusModel();
        const input: { kind: 'cell'; rowId: string | null; displayIndex: number; colId: string } = {
            ...cell,
        };
        const candidate = model.prepareFocus(input);
        assert.ok(candidate);
        input.colId = 'c';
        assert.equal(model.getCommittedFocus(), null);
        assert.equal(model.getVersion(), 0);
        assert.ok(Object.isFrozen(candidate));
        assert.ok(Object.isFrozen(candidate.focus));
        model.commitPrepared(candidate);
        assert.deepEqual(model.getCommittedFocus(), cell);
        assert.notEqual(model.getCommittedFocus(), input);
        assert.equal(model.getVersion(), 1);
        assert.equal(model.prepareFocus({ ...cell }), null);
        assert.equal(model.getVersion(), 1);
    });

    test('row identity, rank, kind and column participate in equality', () => {
        const model = new FocusModel();
        for (const focus of [
            cell,
            { ...cell, rowId: null },
            { ...cell, displayIndex: 3 },
            { ...cell, colId: 'c' },
            { kind: 'header', colId: 'c' },
            null,
        ] satisfies FocusPosition[]) {
            const candidate = model.prepareFocus(focus);
            assert.ok(candidate);
            model.commitPrepared(candidate);
        }
        assert.equal(model.getVersion(), 6);
        assert.equal(model.prepareFocus(null), null);
    });

    test('stale, foreign and fabricated candidates cannot change focus', () => {
        const model = new FocusModel();
        const other = new FocusModel();
        const first = model.prepareFocus(cell);
        const stale = model.prepareFocus({ kind: 'header', colId: 'a' });
        assert.ok(first && stale);
        assert.throws(() => other.commitPrepared(first), /foreign|invalid/i);
        assert.throws(() => model.commitPrepared({ ...first }), /foreign|invalid/i);
        model.commitPrepared(first);
        assert.throws(() => model.commitPrepared(stale), /stale/i);
        const clear = model.prepareFocus(null);
        assert.ok(clear);
        model.commitPrepared(clear);
        assert.throws(() => model.commitPrepared(first), /stale/i);
        assert.equal(model.getCommittedFocus(), null);
    });

    test('bad runtime shapes reject before mutation', () => {
        const model = new FocusModel();
        for (const focus of [
            undefined,
            [],
            {},
            { kind: 'other', colId: 'a' },
            { kind: 'header', colId: '' },
            { kind: 'header', colId: 'a', rowId: 'row' },
            { ...cell, rowId: '' },
            { ...cell, rowId: 1 },
            { ...cell, displayIndex: -1 },
            { ...cell, displayIndex: 0.5 },
            { ...cell, displayIndex: Number.MAX_SAFE_INTEGER + 1 },
            { ...cell, extra: true },
        ]) {
            assert.throws(() => model.prepareFocus(focus as FocusPosition), /focus/i);
        }
        assert.equal(model.getCommittedFocus(), null);
        assert.equal(model.getVersion(), 0);
    });

    test('sorted identity follows externally prepared page-relative projection', () => {
        const model = new FocusModel();
        model.commitPrepared(model.prepareFocus(cell)!);
        const change = model.prepareReconcile({
            rowCount: 8,
            colIds: ['a', 'b', 'c'],
            previousColIds: ['a', 'b', 'c'],
            row: { rowId: 'row-3', displayIndex: 6 },
        });
        assert.ok(change);
        assert.equal(model.getCommittedFocus()?.kind, 'cell');
        model.commitPrepared(change);
        assert.deepEqual(model.getCommittedFocus(), { ...cell, displayIndex: 6 });
    });

    test('removed/off-page row uses clamped rank and supplied fallback identity', () => {
        const model = new FocusModel();
        model.commitPrepared(model.prepareFocus(cell)!);
        const change = model.prepareReconcile({
            rowCount: 2,
            colIds: ['a', 'b'],
            previousColIds: ['a', 'b'],
            row: { rowId: 'survivor', displayIndex: 1 },
        });
        assert.ok(change);
        model.commitPrepared(change);
        assert.deepEqual(model.getCommittedFocus(), {
            ...cell,
            displayIndex: 1,
            rowId: 'survivor',
        });
    });

    test('hidden leaf chooses nearest surviving previous rank, next on ties', () => {
        const model = new FocusModel();
        model.commitPrepared(model.prepareFocus(cell)!);
        const change = model.prepareReconcile({
            rowCount: 3,
            colIds: ['a', 'c'],
            previousColIds: ['a', 'b', 'c'],
            row: { rowId: 'row-3', displayIndex: 2 },
        });
        assert.ok(change);
        model.commitPrepared(change);
        assert.equal(model.getCommittedFocus()?.colId, 'c');
        const reorder = model.prepareReconcile({
            rowCount: 3,
            colIds: ['c', 'a'],
            previousColIds: ['a', 'c'],
            row: { rowId: 'row-3', displayIndex: 2 },
        });
        assert.equal(reorder, null);
    });

    test('empty rows use reachable leaf header and all-hidden state clears to root', () => {
        const model = new FocusModel();
        model.commitPrepared(model.prepareFocus(cell)!);
        const empty = model.prepareReconcile({
            rowCount: 0,
            colIds: ['a', 'b'],
            previousColIds: ['a', 'b'],
            row: null,
        });
        assert.ok(empty);
        model.commitPrepared(empty);
        assert.deepEqual(model.getCommittedFocus(), { kind: 'header', colId: 'b' });
        const hidden = model.prepareReconcile({
            rowCount: 10,
            colIds: [],
            previousColIds: ['a', 'b'],
            row: null,
        });
        assert.ok(hidden);
        model.commitPrepared(hidden);
        assert.equal(model.getCommittedFocus(), null);
        assert.equal(model.prepareReconcile({ rowCount: 10, colIds: ['a'], row: null }), null);
    });

    test('invalid final projection cannot publish and destroy releases logical references', () => {
        const model = new FocusModel();
        model.commitPrepared(model.prepareFocus(cell)!);
        assert.throws(
            () =>
                model.prepareReconcile({
                    rowCount: 2,
                    colIds: ['b'],
                    row: { rowId: 'out', displayIndex: 2 },
                }),
            /projection/i,
        );
        assert.deepEqual(model.getCommittedFocus(), cell);
        model.destroy();
        model.destroy();
        assert.equal(model.getCommittedFocus(), null);
        assert.throws(() => model.prepareFocus(cell), /destroyed/i);
    });
});
