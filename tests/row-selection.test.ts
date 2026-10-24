import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { SelectionModel } from '../src/model/SelectionModel.ts';
import type { SelectionState } from '../src/types.ts';

const stable = { kind: 'stable' as const };
const a = { rowId: 'z', sourceIndex: 0 };
const b = { rowId: 'a', sourceIndex: 2 };

describe('Logical row selection', () => {
    test('row and range commands compose an unpublished reconciliation candidate without an intermediate commit', () => {
        const oldIdentity = {
            kind: 'generated' as const,
            strategy: 'index' as const,
            dataEpoch: 'old',
        };
        const nextIdentity = { ...oldIdentity, dataEpoch: 'next' };
        const model = new SelectionModel('multiple', oldIdentity, { mode: 'range' });
        model.commitPrepared(model.prepareRows([a])!);
        const accepted = model.getSnapshot();
        const base = model.prepareRows([], nextIdentity)!;
        assert.deepEqual(model.getRowEntries(base), []);
        const command = model.prepareRow(b, true, false, base)!;
        assert.equal(model.getSnapshot(), accepted);
        assert.deepEqual(command.selection.rowIds, ['a']);
        assert.equal(command.selection.rowIdentity.kind, 'generated');
        assert.deepEqual(command.selection.rowIdentity, nextIdentity);
        model.commitPrepared(command);
        assert.deepEqual(model.getSnapshot(), command.selection);
        assert.throws(() => model.getRowEntries(base), /stale/i);
        assert.throws(() => model.prepareRow(a, true, false, base), /stale/i);
        const foreign = new SelectionModel('multiple', stable).prepareRows([a])!;
        assert.throws(() => model.prepareRanges([], foreign), /foreign|Invalid/i);
        const cleared = model.prepareRows([], { ...nextIdentity, dataEpoch: 'third' })!;
        const ranges = model.prepareRanges([], cleared)!;
        assert.equal(ranges.selection.rowIdentity.kind, 'generated');
        assert.deepEqual(ranges.selection.rowIds, []);
        assert.equal(model.getSnapshot(), command.selection);
        model.commitPrepared(ranges);
        model.destroy();
    });

    test('prepares without mutation and publishes cached frozen source-ordered snapshots', () => {
        const model = new SelectionModel('multiple', stable);
        const empty = model.getSnapshot();
        const input = [b, a];
        const change = model.prepareRows(input)!;
        assert.equal(model.getSnapshot(), empty);
        input.pop();
        model.commitPrepared(change);
        const state = model.getSnapshot();
        assert.deepEqual(state, {
            version: 1,
            rowIdentity: stable,
            rowIds: ['z', 'a'],
            ranges: [],
        });
        assert.equal(model.getSnapshot(), state);
        assert.equal(model.getVersion(), 1);
        assert.ok(Object.isFrozen(state));
        assert.ok(Object.isFrozen(state.rowIds));
        assert.ok(Object.isFrozen(state.rowIdentity));
        assert.ok(Object.isFrozen(model.getRowEntries()));
        assert.ok(model.getRowEntries().every(Object.isFrozen));
    });

    test('multiple add/toggle and explicit replace preserve independent membership', () => {
        const model = new SelectionModel('multiple', stable);
        model.commitPrepared(model.prepareRow(a, true)!);
        model.commitPrepared(model.prepareRow(b, true)!);
        assert.equal(model.isRowSelected('z'), true);
        model.commitPrepared(model.prepareRow(a, false)!);
        assert.deepEqual(model.getSnapshot().rowIds, ['a']);
        model.commitPrepared(model.prepareRow(a, true, true)!);
        assert.deepEqual(model.getSnapshot().rowIds, ['z']);
    });

    test('a row gesture cannot reassign an existing ID to a different source row', () => {
        const model = new SelectionModel('multiple', stable);
        model.commitPrepared(model.prepareRow(a, true)!);
        const snapshot = model.getSnapshot();
        assert.throws(() => model.prepareRow({ ...a, sourceIndex: 10 }, true));
        assert.throws(() => model.prepareRow({ ...a, sourceIndex: 10 }, false));
        assert.equal(model.getSnapshot(), snapshot);
        assert.throws(() => model.prepareRow({ rowId: '   ', sourceIndex: 1 }, true));
    });

    test('source-position reconciliation preserves an unchanged public snapshot and rejects older candidates', () => {
        const model = new SelectionModel('multiple', stable);
        model.commitPrepared(model.prepareRows([a])!);
        const snapshot = model.getSnapshot();
        const stale = model.prepareRows([b])!;
        const metadata = model.prepareRows([{ ...a, sourceIndex: 10 }])!;
        model.commitPrepared(metadata);
        assert.equal(model.getSnapshot(), snapshot);
        assert.equal(model.getVersion(), 1);
        assert.deepEqual(model.getRowEntries(), [{ ...a, sourceIndex: 10 }]);
        assert.throws(() => model.commitPrepared(stale), /stale/i);
    });

    test('single mode always replaces and rejects a bulk candidate atomically', () => {
        const model = new SelectionModel('single', stable);
        model.commitPrepared(model.prepareRow(a, true)!);
        model.commitPrepared(model.prepareRow(b, true)!);
        const state = model.getSnapshot();
        assert.deepEqual(state.rowIds, ['a']);
        assert.throws(() => model.prepareRows([a, b]), /single/i);
        assert.equal(model.getSnapshot(), state);
        assert.equal(model.getVersion(), 2);
    });

    test('equal unordered input, unchanged membership and repeated clear are no-ops', () => {
        const model = new SelectionModel('multiple', stable);
        assert.equal(model.prepareRows([]), null);
        assert.equal(model.prepareRow(a, false), null);
        model.commitPrepared(model.prepareRows([a, b])!);
        assert.equal(model.prepareRows([b, a]), null);
        assert.equal(model.prepareRow(a, true), null);
        const snapshot = model.getSnapshot();
        assert.equal(model.getSnapshot(), snapshot);
        model.commitPrepared(model.prepareRows([])!);
        assert.equal(model.prepareRows([]), null);
        assert.equal(model.getVersion(), 2);
    });

    test('disabled mode admits empty state only and has no selected membership', () => {
        const model = new SelectionModel(false, stable);
        assert.equal(model.isRowSelected('z'), false);
        assert.equal(model.prepareRows([]), null);
        assert.throws(() => model.prepareRow(a, true), /disabled/i);
        assert.throws(() => model.prepareRows([a]), /disabled/i);
    });

    test('invalid IDs, indices, duplicate identities and unknown fields never publish', () => {
        const model = new SelectionModel('multiple', stable);
        const state = model.getSnapshot();
        for (const entries of [
            [{ ...a, rowId: '' }],
            [{ ...a, sourceIndex: -1 }],
            [{ ...a, sourceIndex: 1.5 }],
            [{ ...a, sourceIndex: Number.MAX_SAFE_INTEGER + 1 }],
            [a, { ...b, rowId: a.rowId }],
            [a, { ...b, sourceIndex: a.sourceIndex }],
            [{ ...a, data: { private: true } }],
        ])
            assert.throws(() => model.prepareRows(entries));
        assert.equal(model.getSnapshot(), state);
        assert.equal(model.getVersion(), 0);
        assert.throws(() => model.prepareRow(a, 'yes' as unknown as boolean), /boolean/i);
    });

    test('foreign, copied, committed and stale candidates cannot overwrite state', () => {
        const first = new SelectionModel('multiple', stable);
        const second = new SelectionModel('multiple', stable);
        const change = first.prepareRows([a])!;
        const stale = first.prepareRows([b])!;
        assert.throws(() => second.commitPrepared(change), /foreign|invalid/i);
        assert.throws(() => first.commitPrepared({ ...change }), /foreign|invalid/i);
        first.commitPrepared(change);
        assert.throws(() => first.commitPrepared(change), /stale|invalid/i);
        assert.throws(() => first.commitPrepared(stale), /stale/i);
        assert.deepEqual(first.getSnapshot().rowIds, ['z']);
    });

    test('epoch-qualified generated descriptors are frozen and can be replaced with empty state', () => {
        const identity = {
            kind: 'generated' as const,
            strategy: 'index' as const,
            dataEpoch: 'one',
        };
        const model = new SelectionModel('multiple', identity);
        model.commitPrepared(model.prepareRows([a])!);
        const previous = model.getSnapshot();
        model.commitPrepared(model.prepareRows([], { ...identity, dataEpoch: 'two' })!);
        assert.equal(previous.rowIdentity.kind, 'generated');
        assert.deepEqual(model.getSnapshot().rowIdentity, { ...identity, dataEpoch: 'two' });
        assert.deepEqual(model.getSnapshot().rowIds, []);
        assert.equal(model.isRowSelected('z'), false);
    });

    test('rejects malformed mode and identity descriptors', () => {
        assert.throws(() => new SelectionModel('bad' as 'single', stable));
        assert.throws(
            () =>
                new SelectionModel('single', {
                    kind: 'generated',
                    strategy: 'uuid',
                    dataEpoch: '',
                }),
        );
        assert.throws(
            () =>
                new SelectionModel('single', {
                    ...stable,
                    extra: true,
                } as unknown as SelectionState['rowIdentity']),
        );
    });

    test('destroy clears membership/snapshots and rejects later preparation', () => {
        const model = new SelectionModel('multiple', stable);
        model.commitPrepared(model.prepareRows([a, b])!);
        model.destroy();
        model.destroy();
        assert.equal(model.isRowSelected('z'), false);
        assert.deepEqual(model.getSnapshot().rowIds, []);
        assert.deepEqual(model.getRowEntries(), []);
        assert.throws(() => model.prepareRows([a]), /destroyed/i);
    });
});
