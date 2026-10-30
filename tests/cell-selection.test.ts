import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { SelectionModel } from '../src/model/SelectionModel.ts';
import type { CellRangeState } from '../src/types.ts';

const stable = { kind: 'stable' as const };
const cells = { mode: 'range' as const };

function range(id = 'r1'): CellRangeState {
    return {
        rangeId: id,
        rows: { kind: 'ids', rowIds: ['a', 'b', 'c'] },
        colIds: ['left', 'center', 'right'],
        anchor: { kind: 'id', rowId: 'c', colId: 'right' },
        focus: { kind: 'id', rowId: 'a', colId: 'left' },
    };
}

describe('Independent cell selection cohorts', () => {
    test('row-factored columns match independent per-cell queries without retaining a stale cohort', () => {
        const model = new SelectionModel(false, stable, cells);
        const ranges = Array.from({ length: 64 }, (_, index) => ({
            ...range(`r${index}`),
            rows: { kind: 'ids' as const, rowIds: [`row${index}`] },
            colIds: ['left', `c${index}`],
            anchor: { kind: 'id' as const, rowId: `row${index}`, colId: 'left' },
            focus: { kind: 'id' as const, rowId: `row${index}`, colId: `c${index}` },
        }));
        model.commitPrepared(model.prepareRanges(ranges)!);
        const output: ReadonlySet<string>[] = [new Set(['stale'])];
        for (const rowId of ['row0', 'row31', 'row63', 'missing', null])
            for (const hasData of [true, false])
                for (const excluded of [undefined, 'r31']) {
                    model.collectCellSelectionColumns(
                        output,
                        rowId,
                        4,
                        'epoch',
                        4,
                        hasData,
                        false,
                        excluded,
                    );
                    for (const colId of ['left', 'c0', 'c31', 'c63', 'missing', 'stale'])
                        assert.equal(
                            output.some((columns) => columns.has(colId)),
                            hasData && model.isCellSelected(rowId, 4, 'epoch', colId, excluded),
                        );
                    assert.ok(output.length <= 1);
                }
        model.commitPrepared(model.prepareRanges([])!);
        model.collectCellSelectionColumns(output, 'row0', 0, 'epoch', 0, true, false);
        assert.deepEqual(output, []);
        model.destroy();
        model.collectCellSelectionColumns(output, 'row0', 0, 'epoch', 0, true, false);
        assert.deepEqual(output, []);
    });

    test('prepares and freezes reversed identity cohorts without expanding cells', () => {
        const model = new SelectionModel(false, stable, cells);
        const input = range();
        const empty = model.getSnapshot();
        const candidate = model.prepareRanges([input])!;
        assert.equal(model.getSnapshot(), empty);
        model.commitPrepared(candidate);
        const snapshot = model.getSnapshot();
        assert.deepEqual(snapshot.ranges, [input]);
        assert.ok(Object.isFrozen(snapshot.ranges));
        assert.ok(Object.isFrozen(snapshot.ranges[0].rows));
        assert.ok(Object.isFrozen(snapshot.ranges[0].colIds));
        assert.ok(Object.isFrozen(snapshot.ranges[0].anchor));
        assert.equal(model.isCellSelected('b', 10, 'epoch', 'center'), true);
        assert.equal(model.isCellSelected('missing', 10, 'epoch', 'center'), false);
        assert.equal(model.isCellSelected('b', 10, 'epoch', 'new-column'), false);
        assert.equal(model.getSnapshot(), snapshot);
        assert.equal(model.getVersion(), 1);
    });

    test('row and cell changes preserve independent cohorts in one atomic candidate', () => {
        const model = new SelectionModel('multiple', stable, cells);
        model.commitPrepared(model.prepareRow({ rowId: 'a', sourceIndex: 0 }, true)!);
        const rows = model.getSnapshot().rowIds;
        model.commitPrepared(model.prepareRanges([range()])!);
        const ranges = model.getSnapshot().ranges;
        assert.equal(model.getSnapshot().rowIds, rows);
        model.commitPrepared(model.prepareRow({ rowId: 'b', sourceIndex: 1 }, true)!);
        assert.equal(model.getSnapshot().ranges, ranges);
        const combined = model.prepareSelection([], [])!;
        const version = model.getVersion();
        model.commitPrepared(combined);
        assert.equal(model.getVersion(), version + 1);
        assert.deepEqual(model.getSnapshot().rowIds, []);
        assert.deepEqual(model.getSnapshot().ranges, []);
    });

    test('equal range snapshots and repeated clears reuse the snapshot and revision', () => {
        const model = new SelectionModel(false, stable, cells);
        model.commitPrepared(model.prepareRanges([range()])!);
        const snapshot = model.getSnapshot();
        assert.equal(model.prepareRanges([range()]), null);
        assert.equal(model.getSnapshot(), snapshot);
        model.commitPrepared(model.prepareRanges([])!);
        assert.equal(model.prepareRanges([]), null);
        assert.equal(model.getVersion(), 2);
    });

    test('overlapping ranges keep creation order and reject overflow atomically', () => {
        const model = new SelectionModel(false, stable, { mode: 'range', maxRanges: 2 });
        model.commitPrepared(model.prepareRanges([range(), range('r2')])!);
        const snapshot = model.getSnapshot();
        assert.equal(model.isCellSelected('a', 0, 'epoch', 'left'), true);
        assert.throws(() => model.prepareRanges([range(), range('r2'), range('r3')]), /limit/i);
        assert.equal(model.getSnapshot(), snapshot);
        assert.equal(model.getVersion(), 1);
        assert.deepEqual(
            snapshot.ranges.map((item) => item.rangeId),
            ['r1', 'r2'],
        );
        const defaults = new SelectionModel(false, stable, cells);
        assert.throws(
            () => defaults.prepareRanges(Array.from({ length: 65 }, (_, i) => range(`r${i}`))),
            /limit/i,
        );
    });

    test('invalid keys, duplicate identities and unsupported disabled/single shapes reject', () => {
        const model = new SelectionModel(false, stable, cells);
        const input = range();
        for (const invalid of [
            { ...input, colIds: ['left', 'left'] },
            { ...input, rangeId: '' },
            { ...input, rows: { kind: 'ids', rowIds: ['a', 'a'] } },
            { ...input, anchor: { kind: 'id', rowId: 'missing', colId: 'left' } },
            { ...input, focus: { kind: 'id', rowId: 'a', colId: 'missing' } },
            { ...input, unexpected: true },
        ])
            assert.throws(() => model.prepareRanges([invalid as CellRangeState]));
        assert.throws(() => model.prepareRanges([input, input]), /duplicate/i);
        const disabled = new SelectionModel(false, stable);
        assert.throws(() => disabled.prepareRanges([input]), /disabled/i);
        const single = new SelectionModel(false, stable, { mode: 'single' });
        assert.throws(() => single.prepareRanges([input]), /single/i);
        const one: CellRangeState = {
            ...input,
            rows: { kind: 'ids', rowIds: ['a'] },
            colIds: ['left'],
            anchor: input.focus,
        };
        single.commitPrepared(single.prepareRanges([one])!);
        assert.equal(single.isCellSelected('a', 0, 'epoch', 'left'), true);
    });

    test('single mode rejects multiple one-cell ranges without changing the snapshot', () => {
        const model = new SelectionModel(false, stable, { mode: 'single' });
        const one: CellRangeState = {
            rangeId: 'one',
            rows: { kind: 'ids', rowIds: ['a'] },
            colIds: ['left'],
            anchor: { kind: 'id', rowId: 'a', colId: 'left' },
            focus: { kind: 'id', rowId: 'a', colId: 'left' },
        };
        model.commitPrepared(model.prepareRanges([one])!);
        const snapshot = model.getSnapshot();
        assert.throws(() => model.prepareRanges([one, { ...one, rangeId: 'two' }]), /single/i);
        assert.equal(model.getSnapshot(), snapshot);
        assert.equal(model.getVersion(), 1);
    });

    test('direct million-row membership uses safe sorted inclusive intervals and an epoch', () => {
        const model = new SelectionModel(false, stable, cells);
        const input: CellRangeState = {
            rangeId: 'direct',
            rows: {
                kind: 'sourceIntervals',
                dataEpoch: 'epoch',
                intervals: [{ first: 0, last: 999_999 }],
            },
            colIds: ['left'],
            anchor: {
                kind: 'sourceIndex',
                sourceIndex: 999_999,
                dataEpoch: 'epoch',
                colId: 'left',
            },
            focus: { kind: 'sourceIndex', sourceIndex: 0, dataEpoch: 'epoch', colId: 'left' },
        };
        model.commitPrepared(model.prepareRanges([input])!);
        assert.equal(model.isCellSelected(null, 999_999, 'epoch', 'left'), true);
        assert.equal(model.isCellSelected(null, 1_000_000, 'epoch', 'left'), false);
        assert.equal(model.isCellSelected('loaded-id', 0, 'epoch', 'left'), true);
        assert.equal(model.isCellSelected(null, 0, 'different-epoch', 'left'), false);
        assert.ok(JSON.stringify(model.getSnapshot()).length < 500);
        const output: ReadonlySet<string>[] = [];
        for (const index of [0, 999_999, 1_000_000])
            for (const epoch of ['epoch', 'new'])
                for (const excluded of [undefined, 'direct']) {
                    model.collectCellSelectionColumns(
                        output,
                        null,
                        index,
                        epoch,
                        index,
                        true,
                        false,
                        excluded,
                    );
                    for (const colId of ['left', 'right'])
                        assert.equal(
                            output.some((columns) => columns.has(colId)),
                            model.isCellSelected(null, index, epoch, colId, excluded),
                        );
                }
        for (const intervals of [
            [{ first: -1, last: 2 }],
            [{ first: 1, last: 0 }],
            [{ first: 0, last: Number.MAX_SAFE_INTEGER + 1 }],
            [
                { first: 0, last: 5 },
                { first: 4, last: 10 },
            ],
            [
                { first: 3, last: 5 },
                { first: 0, last: 2 },
            ],
        ])
            assert.throws(() =>
                model.prepareRanges([
                    { ...input, rows: { kind: 'sourceIntervals', dataEpoch: 'epoch', intervals } },
                ]),
            );
        assert.throws(() =>
            model.prepareRanges([
                { ...input, focus: { ...input.focus, dataEpoch: 'wrong' } } as CellRangeState,
            ]),
        );
    });

    test('generated epoch replacement clears cells and stale/foreign/consumed candidates reject', () => {
        const model = new SelectionModel('multiple', stable, cells);
        const other = new SelectionModel(false, stable, cells);
        const candidate = model.prepareRanges([range()])!;
        assert.throws(() => other.commitPrepared(candidate), /foreign/i);
        assert.throws(() => model.commitPrepared({ ...candidate }), /foreign/i);
        model.commitPrepared(candidate);
        assert.throws(() => model.commitPrepared(candidate), /foreign/i);
        const stale = model.prepareRanges([])!;
        model.commitPrepared(model.prepareRow({ rowId: 'a', sourceIndex: 0 }, true)!);
        assert.throws(() => model.commitPrepared(stale), /stale/i);
        model.commitPrepared(
            model.prepareRows([], { kind: 'generated', strategy: 'index', dataEpoch: 'new' })!,
        );
        assert.deepEqual(model.getSnapshot().ranges, []);
        model.destroy();
        assert.equal(model.isCellSelected('a', 0, 'epoch', 'left'), false);
        assert.throws(() => model.prepareRanges([]), /destroyed/i);
    });

    test('100k by 1000 selected rectangle stores independent membership, not 100m cells', () => {
        const model = new SelectionModel(false, stable, cells);
        const rowIds = Array.from({ length: 100_000 }, (_, i) => String(i));
        const colIds = Array.from({ length: 1000 }, (_, i) => `c${i}`);
        model.commitPrepared(
            model.prepareRanges([
                {
                    rangeId: 'large',
                    rows: { kind: 'ids', rowIds },
                    colIds,
                    anchor: { kind: 'id', rowId: '0', colId: 'c0' },
                    focus: { kind: 'id', rowId: '99999', colId: 'c999' },
                },
            ])!,
        );
        rowIds.pop();
        colIds.pop();
        const snapshot = model.getSnapshot();
        assert.equal(model.isCellSelected('99999', 99_999, 'epoch', 'c999'), true);
        assert.equal(snapshot.ranges.length, 1);
        assert.ok(JSON.stringify(snapshot).length < 900_000);
        assert.equal(model.getSnapshot(), snapshot);
    });
});
