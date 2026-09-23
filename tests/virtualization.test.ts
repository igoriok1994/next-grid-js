import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { ColumnModel } from '../src/core/ColumnModel.ts';
import { ArrayRowSource, RowModel } from '../src/core/RowModel.ts';
import { ViewportModel } from '../src/core/ViewportModel.ts';

interface TestRow extends Record<string, unknown> {
    id: number;
    name: string;
    notes: string;
}

const columns = [
    { key: 'id' as const, width: 50 },
    { key: 'name' as const, width: 100 },
    { key: 'notes' as const, width: 75 },
];

describe('ColumnModel', () => {
    test('calculates boundary-exclusive visible columns', () => {
        const model = new ColumnModel<TestRow>(columns);

        assert.deepEqual(model.getVisibleRange(50, 100, 0), { first: 1, last: 1 });
        assert.deepEqual(model.getVisibleRange(49, 1, 0), { first: 0, last: 0 });
        assert.deepEqual(model.getVisibleRange(50, 100, 1), { first: 0, last: 2 });
    });

    test('returns an empty range for no columns', () => {
        const model = new ColumnModel<TestRow>([]);
        assert.deepEqual(model.getVisibleRange(0, 100), { first: 0, last: -1 });
    });

    test('rejects invalid widths and overscan', () => {
        assert.throws(
            () => new ColumnModel<TestRow>([{ key: 'id', width: 0 }]),
            /positive number/,
        );
        const model = new ColumnModel<TestRow>(columns);
        assert.throws(() => model.getVisibleRange(0, 100, -1), /non-negative integer/);
    });

    test('calculates a bounded slot capacity for variable-width columns', () => {
        const model = new ColumnModel<TestRow>(columns);
        assert.equal(model.getMaxVisibleColumnCount(100, 0), 3);
        assert.equal(model.getMaxVisibleColumnCount(100, 2), 3);
    });

    test('capacity covers every horizontal range without using total columns', () => {
        const wideColumns = Array.from({ length: 100 }, (_, index) => ({
            key: `column${index}`,
            width: 60,
        }));
        const model = new ColumnModel<Record<string, unknown>>(wideColumns);
        const capacity = model.getMaxVisibleColumnCount(100, 2);

        assert.equal(capacity, 7);
        assert.ok(capacity < model.getColumnCount());
        for (let scrollLeft = 0; scrollLeft <= model.getTotalWidth() - 100; scrollLeft += 17) {
            const range = model.getVisibleRange(scrollLeft, 100, 2);
            assert.ok(range.last - range.first + 1 <= capacity);
        }
    });

    test('rejects negative viewport dimensions', () => {
        const model = new ColumnModel<TestRow>(columns);
        assert.throws(() => model.getVisibleRange(0, -1), /non-negative number/);
        assert.throws(() => model.getMaxVisibleColumnCount(-1), /non-negative number/);
    });

    test('normalizes names and future column capabilities', () => {
        const editor = (): HTMLElement => {
            throw new Error('Editor factory is not invoked during normalization');
        };
        const model = new ColumnModel<TestRow>(
            [
                { key: 'id', name: 'Identifier', isSortable: true, editor },
                { key: 'name', isResizable: false },
                { key: 'notes', isFilterable: true },
            ],
            { isResizable: true },
        );

        assert.deepEqual(
            model.getColumns().map(
                ({ key, name, isSortable, isResizable, isFilterable }) => ({
                    key,
                    name,
                    isSortable,
                    isResizable,
                    isFilterable,
                }),
            ),
            [
                {
                    key: 'id',
                    name: 'Identifier',
                    isSortable: true,
                    isResizable: true,
                    isFilterable: false,
                },
                {
                    key: 'name',
                    name: 'name',
                    isSortable: false,
                    isResizable: false,
                    isFilterable: false,
                },
                {
                    key: 'notes',
                    name: 'notes',
                    isSortable: false,
                    isResizable: true,
                    isFilterable: true,
                },
            ],
        );
        assert.equal(model.getColumns()[0].editor, editor);
    });
});

describe('ViewportModel', () => {
    test('calculates symmetric row overscan and clamps source bounds', () => {
        const viewport = new ViewportModel(20, 2, 0);
        viewport.update({ scrollTop: 25, scrollLeft: 0, width: 100, height: 40 });

        assert.deepEqual(viewport.getRowRange(10), { first: 0, last: 5 });
        assert.equal(viewport.getRequiredRowCapacity(), 7);

        viewport.update({ scrollTop: 160, scrollLeft: 0, width: 100, height: 40 });
        assert.deepEqual(viewport.getRowRange(10), { first: 6, last: 9 });
    });

    test('returns empty ranges when geometry has no renderable area', () => {
        const viewport = new ViewportModel(20);
        assert.deepEqual(viewport.getRowRange(100), { first: 0, last: -1 });

        viewport.update({ scrollTop: 0, scrollLeft: 0, width: 100, height: 100 });
        assert.deepEqual(viewport.getRowRange(0), { first: 0, last: -1 });
    });

    test('uses the same overscan policy for the column model', () => {
        const viewport = new ViewportModel(20, 0, 1);
        viewport.update({ scrollTop: 0, scrollLeft: 50, width: 100, height: 100 });

        assert.deepEqual(
            viewport.getColumnRange(new ColumnModel<TestRow>(columns)),
            { first: 0, last: 2 },
        );
    });

    test('maps a large logical dataset onto a bounded physical canvas', () => {
        const viewport = new ViewportModel(40, 0, 0, 1_000);
        viewport.update({ scrollTop: 450, scrollLeft: 0, width: 100, height: 100 });

        assert.equal(viewport.getPhysicalCanvasHeight(1_000), 1_000);
        assert.deepEqual(viewport.getVerticalScrollState(1_000), {
            logicalScrollTop: 19_950,
            physicalScrollTop: 450,
        });
        assert.deepEqual(viewport.getRowRange(1_000), { first: 498, last: 501 });
    });

    test('reaches the final row at the end of a compressed scroll track', () => {
        const viewport = new ViewportModel(40, 2, 0, 1_000);
        viewport.update({ scrollTop: 900, scrollLeft: 0, width: 100, height: 100 });

        assert.equal(viewport.getVerticalScrollState(1_000).logicalScrollTop, 39_900);
        assert.deepEqual(viewport.getRowRange(1_000), { first: 995, last: 999 });
    });
});

describe('RowModel', () => {
    test('adapts arrays and preserves stable IDs', () => {
        const rows: TestRow[] = [
            { id: 10, name: 'Ada', notes: '' },
            { id: 20, name: 'Linus', notes: '' },
        ];
        const model = new RowModel(new ArrayRowSource(rows, (row) => String(row.id)));

        assert.equal(model.getRowCount(), 2);
        assert.deepEqual(model.getRowNode(1), { id: '20', data: rows[1], index: 1 });
        assert.equal(model.getRow(-1), undefined);
        assert.equal(model.getRow(2), undefined);
    });

    test('reads lazy rows without materializing the dataset', () => {
        let reads = 0;
        const model = new RowModel<TestRow>({
            getRowCount: (): number => 1_000_000,
            getRow: (index): TestRow => {
                reads++;
                return { id: index, name: `Row ${index}`, notes: '' };
            },
            getRowId: (row): string => String(row.id),
        });

        assert.equal(model.getRowCount(), 1_000_000);
        assert.equal(reads, 0);
        assert.equal(model.getRowNode(999_999)?.id, '999999');
        assert.equal(reads, 1);
    });

    test('rejects invalid row counts and versions source replacement', () => {
        assert.throws(
            () =>
                new RowModel<TestRow>({
                    getRowCount: (): number => -1,
                    getRow: (): undefined => undefined,
                }),
            /non-negative safe integer/,
        );

        const model = new RowModel(new ArrayRowSource<TestRow>([]));
        model.replaceSource(new ArrayRowSource<TestRow>([]));
        assert.equal(model.getDataVersion(), 1);
        assert.throws(
            () => model.replaceSource({
                getRowCount: (): number => -1,
                getRow: (): undefined => undefined,
            }),
            /non-negative safe integer/,
        );
        assert.equal(model.getRowCount(), 0);
        assert.equal(model.getDataVersion(), 1);
        model.invalidate();
        assert.equal(model.getDataVersion(), 2);
    });
});
