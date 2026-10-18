import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { normalizeHistoryOptions, UndoRedoModel } from '../src/model/UndoRedoModel.ts';
import type { HistoryOptions } from '../src/types.ts';

describe('Bounded history storage', () => {
    test('normalizes strict opt-in options and snapshots consumer getters once', () => {
        assert.equal(normalizeHistoryOptions(undefined), false);
        assert.equal(normalizeHistoryOptions(false), false);
        assert.deepEqual(normalizeHistoryOptions({}), {
            maxEntries: 100,
            maxRows: 10_000,
            maxCells: 10_000,
        });
        let reads = 0;
        const normalized = normalizeHistoryOptions({
            get maxEntries(): number {
                reads++;
                return 2;
            },
        });
        assert.equal(reads, 1);
        assert.ok(Object.isFrozen(normalized));
        for (const invalid of [
            true,
            null,
            [],
            { unknown: 1 },
            { maxEntries: null },
            { maxRows: null },
            { maxCells: null },
            { maxEntries: 0 },
            { maxEntries: 1001 },
            { maxRows: 100_001 },
            { maxCells: 1.1 },
        ])
            assert.throws(() => normalizeHistoryOptions(invalid as HistoryOptions), /history/i);
    });

    test('prepares replay without moving the cursor and accepts exactly one current token', () => {
        const model = new UndoRedoModel<{ name: string }>();
        assert.equal(model.prepare('undo'), null);
        assert.equal(model.prepare('redo'), null);
        model.push({ name: 'one' }, { rows: 2, cells: 1 });
        model.push({ name: 'two' }, { rows: 2, cells: 1 });
        const before = model.getState();
        const undo = model.prepare('undo')!;
        assert.equal(undo.record.value.name, 'two');
        assert.deepEqual(model.getState(), before); // Failed owner preparation simply discards the token.
        model.accept(undo);
        assert.deepEqual(model.getState(), {
            enabled: true,
            undoCount: 1,
            redoCount: 1,
            retainedRows: 4,
            retainedCells: 2,
            version: 3,
        });
        assert.throws(() => model.accept(undo), /stale/i);
        const redo = model.prepare('redo')!;
        assert.equal(redo.record.value.name, 'two');
        model.accept(redo);
        assert.equal(model.getState().undoCount, 2);
        assert.equal(model.getState().redoCount, 0);
    });

    test('evicts oldest complete entries by each independent limit, counting redo storage too', () => {
        for (const limits of [{ maxEntries: 2 }, { maxRows: 4 }, { maxCells: 2 }]) {
            const model = new UndoRedoModel<{ name: string }>(limits);
            for (const name of ['a', 'b', 'c']) model.push({ name }, { rows: 2, cells: 1 });
            assert.equal(model.getState().undoCount, 2);
            const c = model.prepare('undo')!;
            model.accept(c);
            assert.equal(model.getState().retainedRows, 4);
            assert.equal(model.getState().retainedCells, 2);
            const b = model.prepare('undo')!;
            assert.equal(b.record.value.name, 'b');
            model.accept(b);
            assert.equal(model.prepare('undo'), null);
            assert.equal(model.getState().redoCount, 2);
        }
    });

    test('new accepted changes discard redo and oversized changes clear the entire incompatible chain', () => {
        const model = new UndoRedoModel<{ name: string }>({ maxRows: 4, maxCells: 2 });
        model.push({ name: 'a' }, { rows: 2, cells: 1 });
        model.push({ name: 'b' }, { rows: 2, cells: 1 });
        const old = model.prepare('undo')!;
        model.accept(old);
        model.push({ name: 'c' }, { rows: 1, cells: 1 });
        assert.equal(model.prepare('redo'), null);
        assert.equal(model.getState().retainedRows, 3);
        assert.equal(model.getState().retainedCells, 2);
        assert.equal(model.push({ name: 'too big' }, { rows: 5, cells: 1 }), false);
        assert.equal(model.getState().undoCount, 0);
        assert.equal(model.getState().retainedRows, 0);
        assert.equal(model.getState().retainedCells, 0);
        assert.equal(model.prepare('redo'), null);
        assert.throws(() => model.accept(old), /stale/i);
    });

    test('invalid costs cannot invalidate redo or accepted storage', () => {
        const model = new UndoRedoModel<object>();
        model.push({}, { rows: 1, cells: 0 });
        model.accept(model.prepare('undo')!);
        const before = model.getState();
        for (const cost of [
            { rows: -1, cells: 0 },
            { rows: 0, cells: 0 },
            { rows: 1, cells: NaN },
            { rows: Number.MAX_SAFE_INTEGER + 1, cells: 0 },
        ])
            assert.throws(() => model.push({}, cost), /cost/i);
        assert.deepEqual(model.getState(), before);
    });

    test('clear and destroy drop both directions and replay references deterministically', () => {
        const model = new UndoRedoModel<{ payload: object }>();
        model.push({ payload: {} }, { rows: 1, cells: 0 });
        const token = model.prepare('undo')!;
        assert.equal(model.clear(), true);
        assert.equal(model.clear(), false);
        assert.equal(model.getState().undoCount, 0);
        assert.equal(model.getState().redoCount, 0);
        assert.equal((Reflect.get(model, 'records') as unknown[]).length, 0);
        assert.throws(() => model.accept(token), /stale/i);
        model.push({ payload: {} }, { rows: 1, cells: 0 });
        model.destroy();
        model.destroy();
        assert.equal((Reflect.get(model, 'records') as unknown[]).length, 0);
        assert.throws(() => model.prepare('undo'), /destroy/i);
        assert.throws(() => model.push({ payload: {} }, { rows: 1, cells: 0 }), /destroy/i);
    });
});
