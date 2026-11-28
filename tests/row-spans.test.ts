import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GridSpanCommands, type SpanPreparationContext } from '../src/grid/commands/GridSpanCommands.ts';
import { snapshotCellSpans } from '../src/model/SpanIndex.ts';
import type { CellSpan } from '../src/types/layout.ts';
import { RowHeightIndex } from '../src/model/RowHeightIndex.ts';
import { spanRowBounds } from '../src/rendering/RowGeometry.ts';

function rectangle(height = 100, width = 100, spanId = 'rectangle'): CellSpan {
    const rows = Array.from({ length: height }, (_, i) => ({ rowId: `r${i}` }));
    const colIds = Array.from({ length: width }, (_, i) => `c${i}`);
    return { spanId, rows, colIds, anchor: { row: rows[0], colId: colIds[0] } };
}

function context(overrides: Partial<SpanPreparationContext> = {}): SpanPreparationContext {
    return {
        allowRowSpans: true,
        sourceEpoch: 'epoch',
        pivot: false,
        checkboxColId: null,
        resolveRow: (address) =>
            address.kind === undefined
                ? {
                      identity: address.rowId,
                      displayIndex: Number(address.rowId.slice(1)),
                      sibling: null,
                      geometrySlot: Number(address.rowId.slice(1)),
                  }
                : undefined,
        resolveColumn: (id): ReturnType<SpanPreparationContext['resolveColumn']> => {
            const index = Number(id.slice(1));
            return { partition: 'center', index, order: index, offset: index * 80, width: 80 };
        },
        ...overrides,
    };
}

test('projects maximum rectangles with inclusive two dimensional intersections', () => {
    const owner = new GridSpanCommands();
    const prepared = owner.prepare([rectangle()], context());
    const projection = prepared.projection;
    const span = projection.spans[0];
    assert.equal(span.lastDisplayIndex, 99);
    assert.strictEqual(projection.getSpanForCell(99, 'c99'), span);
    assert.equal(projection.getSpanForCell(100, 'c99'), undefined);
    assert.deepEqual(projection.getIntersectingSpans(50, 'center', 99, 100), [span]);
    for (const [a, b, c, d] of [
        [0, 0, 0, 0],
        [99, 100, 99, 100],
        [40, 50, 40, 50],
        [-1, 100, -1, 100],
    ])
        assert.deepEqual(projection.getIntersectingRectangles(a, b, 'center', c, d), [span]);
    for (const [a, b, c, d] of [
        [100, 200, 0, 99],
        [0, 99, 100, 200],
        [1, 0, 0, 99],
        [0, 99, 1, 0],
    ])
        assert.deepEqual(projection.getIntersectingRectangles(a, b, 'center', c, d), []);
    assert.equal(owner.prepare([rectangle(100, 1)], context()).projection.spans.length, 1);
    assert.throws(() => snapshotCellSpans([rectangle(101, 1)]), /100/);
    assert.throws(() => snapshotCellSpans([rectangle(1, 101)]), /100/);
});

test('checks every member for eligibility, aliases, boundaries and restoration', () => {
    const owner = new GridSpanCommands();
    owner.prepare([rectangle(3, 2)], context()).accept();
    const cases: [string, Partial<SpanPreparationContext>][] = [
        [
            'rowMissing',
            {
                resolveRow: (a) =>
                    a.kind === undefined && a.rowId === 'r1' ? undefined : context().resolveRow(a),
            },
        ],
        [
            'rowOrder',
            {
                resolveRow: (a): ReturnType<SpanPreparationContext['resolveRow']> => {
                    const r = context().resolveRow(a);
                    if (!r || r.reason !== undefined) return r;
                    const rank = 2 - r.displayIndex;
                    return { ...r, displayIndex: rank, geometrySlot: rank };
                },
            },
        ],
        [
            'sibling',
            {
                resolveRow: (a): ReturnType<SpanPreparationContext['resolveRow']> => {
                    const r = context().resolveRow(a);
                    return r && r.reason === undefined
                        ? { ...r, sibling: r.displayIndex === 1 ? 42 : null }
                        : r;
                },
            },
        ],
        [
            'detail',
            {
                resolveRow: (a): ReturnType<SpanPreparationContext['resolveRow']> => {
                    const r = context().resolveRow(a);
                    return r && r.reason === undefined
                        ? { ...r, geometrySlot: r.displayIndex * 2 }
                        : r;
                },
            },
        ],
        ['checkbox', { checkboxColId: 'c0' }],
        ['checkbox', { checkboxColId: 'c1' }],
    ];
    for (const [reason, override] of cases) {
        owner.prepare(undefined, context(override)).accept();
        assert.deepEqual(owner.state.suppressed, [{ spanId: 'rectangle', reason }]);
        owner.prepare(undefined, context()).accept();
        assert.deepEqual(owner.state.active, ['rectangle']);
        assert.throws(
            () => new GridSpanCommands().prepare([rectangle(3, 2)], context(override)),
            new RegExp(reason),
        );
    }
    assert.throws(
        () => owner.prepare([rectangle(3, 2), rectangle(1, 1, 'overlap')], context()),
        /overlap/,
    );
    let reads = 0;
    assert.throws(
        () =>
            owner.prepare(
                [rectangle(3, 2)],
                context({
                    rowSpansSupported: false,
                    resolveRow: () => {
                        reads++;
                        throw new Error('read');
                    },
                }),
            ),
        /local|remote/,
    );
    assert.equal(reads, 0);
});

test('span pixels follow the current fractional geometry revision and safe bounds', () => {
    const span = new GridSpanCommands().prepare([rectangle(3, 1)], context()).projection.spans[0];
    const geometry = new RowHeightIndex(5, 13.5).withHeight(1, 250);
    assert.deepEqual(spanRowBounds(span, geometry), { start: 0, size: 277 });
    assert.deepEqual(spanRowBounds(span, new RowHeightIndex(5, 13.5)), { start: 0, size: 40.5 });
    assert.throws(() => spanRowBounds(span, new RowHeightIndex(2, 13.5)), /span|Span/);
    assert.throws(
        () =>
            spanRowBounds(span, {
                ...geometry,
                slotOfDataRank: () => 0,
                offsetOf: () => Infinity,
                heightOf: () => 26,
                slotAt: (offset) => geometry.slotAt(offset),
                dataRankOf: (slot) => geometry.dataRankOf(slot),
            }),
        /span|Span/,
    );
});

test('all member failures, aliases under suppression and failed preparations leave the accepted projection intact', () => {
    const owner = new GridSpanCommands();
    const declaration = rectangle(3, 2);
    owner.prepare([declaration], context()).accept();
    for (const reason of ['fullWidth', 'unloaded', 'synthetic', 'page', 'rowMissing'] as const) {
        owner
            .prepare(
                undefined,
                context({
                    resolveRow: (address) =>
                        address.kind === undefined && address.rowId === 'r1'
                            ? { identity: 'r1', reason }
                            : context().resolveRow(address),
                }),
            )
            .accept();
        assert.deepEqual(owner.state.suppressed, [{ spanId: 'rectangle', reason }]);
        owner.prepare(undefined, context()).accept();
    }
    const accepted = owner.projection;
    assert.throws(
        () =>
            owner.prepare(
                undefined,
                context({
                    resolveRow: () => {
                        throw new Error('callback failed');
                    },
                }),
            ),
        /callback failed/,
    );
    assert.strictEqual(owner.projection, accepted);
    const hidden = context({ resolveColumn: () => undefined });
    owner.prepare(undefined, hidden).accept();
    assert.throws(
        () =>
            owner.prepare(
                [
                    declaration,
                    {
                        ...rectangle(1, 1, 'alias'),
                        rows: [{ rowId: 'r1' }],
                        anchor: { row: { rowId: 'r1' }, colId: 'c0' },
                    },
                ],
                hidden,
            ),
        /overlap/,
    );
    const staged = owner.prepare(undefined, context());
    owner.prepare([], context()).accept();
    assert.throws(() => staged.assertCanCommit(), /stale/i);
});

test('disjoint rectangles sharing a column are returned once without covered-cell indexing', () => {
    const a = rectangle(3, 2, 'a');
    const bRows = [{ rowId: 'r5' }, { rowId: 'r6' }];
    const b = { ...rectangle(2, 2, 'b'), rows: bRows, anchor: { row: bRows[0], colId: 'c0' } };
    const projection = new GridSpanCommands().prepare([a, b], context()).projection;
    assert.equal(projection.spans.length, 2);
    assert.deepEqual(
        projection.getIntersectingRectangles(2, 5, 'center', 1, 1).map(({ spanId }) => spanId),
        ['a', 'b'],
    );
    assert.deepEqual(projection.getIntersectingRectangles(3, 4, 'center', 0, 1), []);
    assert.equal(projection.getSpanForCell(6, 'c1')?.spanId, 'b');
    assert.equal(projection.retainedRowCapacity, 2);
});

test('maximum rectangle preparation stores column memberships without expanding covered area', () => {
    const original = Set.prototype.add;
    let columnMembers = 0;
    Set.prototype.add = function <T>(this: Set<T>, value: T): Set<T> {
        if (typeof value === 'string' && /^c\d+$/.test(value)) columnMembers++;
        return original.call(this, value) as Set<T>;
    };
    try {
        new GridSpanCommands().prepare([rectangle(100, 100)], context());
    } finally {
        Set.prototype.add = original;
    }
    assert.ok(
        columnMembers <= 500,
        `Expanded ${columnMembers} column memberships for 100 rows x 100 columns`,
    );
});
