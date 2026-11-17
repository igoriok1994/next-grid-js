import assert from 'node:assert/strict';
import { test } from 'node:test';
import { snapshotCellSpans } from '../src/model/SpanIndex.ts';
import type { CellSpan } from '../src/types/layout.ts';

interface TestRectangle {
    spanId: string;
    rows: { rowId: string }[];
    colIds: string[];
    anchor: { row: { rowId: string }; colId: string };
}

function rectangle(spanId: string, height = 1, width = 1): TestRectangle {
    const rows = Array.from({ length: height }, (_, index) => ({ rowId: `${spanId}-${index}` }));
    const colIds = Array.from({ length: width }, (_, index) => `c${index}`);
    return { spanId, rows, colIds, anchor: { row: rows[0], colId: colIds[0] } };
}

test('snapshots canonical rectangles without retaining caller-owned records', () => {
    const wide = rectangle('z', 1, 100);
    const single = rectangle('a');
    const snapshot = snapshotCellSpans([wide, single]);
    assert.deepEqual(snapshot, snapshotCellSpans([single, wide]));
    assert.deepEqual(
        snapshot.map(({ spanId }) => spanId),
        ['a', 'z'],
    );
    for (const value of [
        snapshot,
        snapshot[1],
        snapshot[1].anchor,
        snapshot[1].anchor.row,
        snapshot[1].rows,
        snapshot[1].rows[0],
        snapshot[1].colIds,
    ]) {
        assert.ok(Object.isFrozen(value));
    }
    wide.rows[0].rowId = 'modified';
    wide.colIds.reverse();
    assert.deepEqual(snapshot[1].rows[0], { rowId: 'z-0' });
    assert.equal(snapshot[1].colIds[0], 'c0');
});

test('rejects malformed shapes, non-first anchors and nonpersistent addresses', () => {
    const base = rectangle('a', 2, 2);
    const sparse = new Array<string>(3);
    sparse[0] = 'c0';
    sparse[2] = 'c2';
    const invalid: unknown[] = [
        null,
        {},
        new Array(1),
        [base, base],
        [{ ...base, spanId: ' ' }],
        [{ ...base, rows: [] }],
        [{ ...base, colIds: [] }],
        [{ ...base, rows: [base.rows[0], base.rows[0]] }],
        [{ ...base, colIds: ['c0', 'c0'] }],
        [{ ...base, colIds: ['c0', ''] }],
        [{ ...base, anchor: { ...base.anchor, row: base.rows[1] } }],
        [{ ...base, anchor: { ...base.anchor, colId: 'c1' } }],
        [{ ...base, anchor: { ...base.anchor, extra: true } }],
        [{ ...base, rows: [base.rows[0], { displayIndex: 1 }] }],
        [
            {
                ...base,
                rows: [base.rows[0], { kind: 'source', sourceIndex: 2 ** 53, dataEpoch: 'a' }],
            },
        ],
        [{ ...base, extra: true }],
        [{ ...base, colIds: new Array(2 ** 32 - 1) }],
        [{ ...base, colIds: sparse }],
    ];
    for (const value of invalid) assert.throws(() => snapshotCellSpans(value as CellSpan[]));
});

test('enforces declaration count, rectangle dimensions and total area independently', () => {
    const singles = Array.from({ length: 1000 }, (_, index) => rectangle(String(index)));
    assert.equal(snapshotCellSpans(singles).length, 1000);
    assert.throws(() => snapshotCellSpans([...singles, rectangle('extra')]), /1,000/);
    assert.throws(() => snapshotCellSpans([rectangle('long', 101, 1)]), /100/);
    assert.throws(() => snapshotCellSpans([rectangle('wide', 1, 101)]), /100/);
    const maximum = Array.from({ length: 10 }, (_, index) => rectangle(String(index), 100, 100));
    assert.equal(snapshotCellSpans(maximum).length, 10);
    assert.throws(() => snapshotCellSpans([...maximum, rectangle('extra')]), /100,000/);
});
