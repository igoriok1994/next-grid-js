import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { ColumnModel } from '../src/model/ColumnModel.ts';
import { ClientSideRowModel, DirectRowModel } from '../src/model/RowModel.ts';
import { ViewportModel } from '../src/rendering/ViewportModel.ts';

interface TestRow {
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
    test('wide range lookup is logarithmic and preserves fractional/exclusive boundaries', () => {
        const model = new ColumnModel<{ value: number }>(
            Array.from({ length: 10_000 }, (_, index) => ({
                key: 'value',
                colId: String(index),
                width: 90.5,
            })),
        );
        const layout = model.getLayoutSnapshot();
        let reads = 0;
        const offsets = new Proxy(layout.center.offsets, {
            get(target, property, receiver): unknown {
                if (typeof property === 'string' && /^\d+$/.test(property)) reads++;
                return Reflect.get(target, property, receiver);
            },
        });
        Reflect.set(model, 'layout', { ...layout, center: { ...layout.center, offsets } });
        for (const [left, width, overscan, first, last] of [
            [9990 * 90.5, 90.5, 0, 9990, 9990],
            [9990 * 90.5 - 0.25, 0.25, 0, 9989, 9989],
            [9990 * 90.5, 90.5, 2, 9988, 9992],
            [model.getTotalWidth() + 1, 100, 0, 9999, 9999],
        ]) {
            reads = 0;
            assert.deepEqual(model.getVisibleRange(left, width, overscan), { first, last });
            assert.ok(reads <= 30, `range lookup read ${reads} offsets`);
        }
        assert.deepEqual(model.getVisibleRange(0, 0), { first: 0, last: -1 });
        model.destroy();
    });

    test('capacity reuses one layout/width/overscan key and invalidates every geometry change', () => {
        const model = new ColumnModel<{ value: number }>(
            Array.from({ length: 40 }, (_, index) => ({
                key: 'value',
                colId: String(index),
                width: index % 2 ? 80 : 120,
                minWidth: 40,
            })),
        );
        const context = {
            availableWidth: 600,
            minCenterWidth: 80,
            isMeasurable: true,
            direction: 'ltr',
        } as const;
        model.commitPrepared(model.prepareReflow(context)!);
        const observe = (): { reads: () => number } => {
            const layout = model.getLayoutSnapshot();
            let reads = 0;
            const offsets = new Proxy(layout.center.offsets, {
                get(target, property, receiver): unknown {
                    if (typeof property === 'string' && /^\d+$/.test(property)) reads++;
                    return Reflect.get(target, property, receiver);
                },
            });
            Reflect.set(model, 'layout', { ...layout, center: { ...layout.center, offsets } });
            return { reads: (): number => reads };
        };
        const verify = (): void => {
            const counter = observe();
            const capacity = model.getMaxVisibleColumnCount(350, 2);
            const first = counter.reads();
            assert.ok(first > 0, 'new layout must recompute capacity');
            assert.equal(model.getMaxVisibleColumnCount(350, 2), capacity);
            assert.equal(counter.reads(), first, 'retained key must not read offsets again');
            for (const left of [0, 79.5, 350, model.getTotalWidth() - 1]) {
                const range = model.getVisibleRange(left, 350, 2);
                assert.ok(range.last - range.first + 1 <= capacity);
            }
        };
        verify();
        for (const columns of [
            [{ colId: '0', width: 200 }],
            [{ colId: '1', isVisible: false }],
            [{ colId: '2', pinned: 'start' as const }],
            [{ colId: '3', flex: 1 }],
        ]) {
            model.commitPrepared(model.prepareColumnState({ version: 1, columns }, context)!);
            verify();
        }
        model.commitPrepared(
            model.prepareColumnState(
                { version: 1, applyOrder: true, columns: [{ colId: '39' }] },
                context,
            )!,
        );
        verify();
        model.commitPrepared(model.prepareReflow({ ...context, availableWidth: 700 })!);
        verify();
        const counter = observe();
        model.getMaxVisibleColumnCount(351, 2);
        const widthReads = counter.reads();
        assert.ok(widthReads > 0);
        model.getMaxVisibleColumnCount(351, 3);
        assert.ok(counter.reads() > widthReads, 'overscan changes the capacity key');
        const cache: unknown = Reflect.get(model, 'capacityCache');
        assert.ok(cache && typeof cache === 'object' && !(cache instanceof Map));
        model.destroy();
        assert.equal(Reflect.get(model, 'capacityCache'), null);
    });

    test('returns constructor-computed total widths', () => {
        assert.equal(new ColumnModel<TestRow>([]).getTotalWidth(), 0);
        assert.equal(new ColumnModel<TestRow>([{ key: 'id', width: 42 }]).getTotalWidth(), 42);
        assert.equal(new ColumnModel<TestRow>(columns).getTotalWidth(), 225);
    });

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
        assert.throws(() => new ColumnModel<TestRow>([{ key: 'id', width: 0 }]), /positive number/);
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
            model.getColumns().map(({ key, name, isSortable, isResizable, isFilterable }) => ({
                key,
                name,
                isSortable,
                isResizable,
                isFilterable,
            })),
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
    test('unscaled native and logical offsets are pixel-exact without divide/multiply drift', () => {
        const viewport = new ViewportModel(37);
        for (let height = 200; height <= 410; height++)
            for (const scrollTop of [932, 932.25, 1870.75]) {
                viewport.update({ height, width: 600, scrollTop, scrollLeft: 0 });
                assert.equal(viewport.getVerticalScrollState(100).logicalScrollTop, scrollTop);
                assert.equal(viewport.getPhysicalScrollTop(scrollTop, 100), scrollTop);
            }
    });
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

        assert.deepEqual(viewport.getColumnRange(new ColumnModel<TestRow>(columns)), {
            first: 0,
            last: 2,
        });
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

describe('Renderable row models', () => {
    test('keeps client rows in an allocation-free identity view', () => {
        const rows: TestRow[] = [
            { id: 10, name: 'Ada', notes: '' },
            { id: 20, name: 'Linus', notes: '' },
        ];
        const model = new ClientSideRowModel(rows, (row) => String(row.id));

        assert.equal(model.getSourceRowCount(), 2);
        assert.equal(model.getDisplayedRowCount(), 2);
        assert.equal(model.isIdentityMapping(), true);
        assert.deepEqual(model.getRowNode(1), {
            id: '20',
            data: rows[1],
            displayIndex: 1,
            sourceIndex: 1,
        });
        assert.equal(model.getRow(-1), undefined);
        assert.equal(model.getRow(2), undefined);
        assert.equal(model.getDataVersion(), 0);
        assert.equal(model.getMappingVersion(), 0);
        assert.equal(model.getAcceptedProcessingVersion(), 0);
    });

    test('commits transformed mappings without copying row objects', () => {
        const rows: TestRow[] = [
            { id: 10, name: 'Ada', notes: '' },
            { id: 20, name: 'Linus', notes: '' },
            { id: 30, name: 'Grace', notes: '' },
        ];
        const model = new ClientSideRowModel(rows, (row) => String(row.id));

        assert.equal(
            model.commitDisplayView(
                {
                    mapping: Uint32Array.of(2, 0),
                    totalRowCount: 2,
                    windowStart: 0,
                    windowLength: 2,
                },
                1,
            ),
            true,
        );
        assert.equal(model.getDisplayedRowCount(), 2);
        assert.equal(model.getRow(0), rows[2]);
        assert.deepEqual(model.getRowNode(1), {
            id: '10',
            data: rows[0],
            displayIndex: 1,
            sourceIndex: 0,
        });
        assert.equal(model.getDataVersion(), 0);
        assert.equal(model.getMappingVersion(), 1);
        assert.equal(model.getAcceptedProcessingVersion(), 1);

        assert.equal(
            model.commitDisplayView(
                {
                    mapping: Uint32Array.of(2, 0),
                    totalRowCount: 2,
                    windowStart: 0,
                    windowLength: 2,
                },
                2,
            ),
            false,
        );
        assert.equal(model.getMappingVersion(), 1);
        assert.equal(model.getAcceptedProcessingVersion(), 2);

        assert.equal(
            model.commitDisplayView(
                {
                    mapping: null,
                    totalRowCount: 3,
                    windowStart: 0,
                    windowLength: 3,
                },
                3,
            ),
            true,
        );
        assert.equal(model.isIdentityMapping(), true);
        assert.equal(model.getDisplayedRowCount(), 3);
        assert.equal(model.getMappingVersion(), 2);
        assert.equal(model.getAcceptedProcessingVersion(), 3);
    });

    test('copies borrowed mappings and consumes explicitly owned mappings', () => {
        const rows: TestRow[] = [
            { id: 10, name: 'Ada', notes: '' },
            { id: 20, name: 'Linus', notes: '' },
            { id: 30, name: 'Grace', notes: '' },
        ];
        const borrowedModel = new ClientSideRowModel(rows);
        const borrowedMapping = Uint32Array.of(2, 0);
        borrowedModel.commitDisplayView(
            {
                mapping: borrowedMapping,
                totalRowCount: 2,
                windowStart: 0,
                windowLength: 2,
            },
            1,
        );
        borrowedMapping[0] = 1;
        assert.equal(borrowedModel.getSourceIndex(0), 2);

        const ownedModel = new ClientSideRowModel(rows);
        const ownedMapping = Uint32Array.of(2, 0);
        ownedModel.commitDisplayView(
            {
                mapping: ownedMapping,
                totalRowCount: 2,
                windowStart: 0,
                windowLength: 2,
            },
            1,
            'owned',
        );
        ownedMapping[0] = 1;
        assert.equal(ownedModel.getSourceIndex(0), 1);
    });

    test('rejects invalid mappings atomically and ignores stale results', () => {
        const rows: TestRow[] = [
            { id: 10, name: 'Ada', notes: '' },
            { id: 20, name: 'Linus', notes: '' },
            { id: 30, name: 'Grace', notes: '' },
        ];
        const model = new ClientSideRowModel(rows);
        model.commitDisplayView(
            {
                mapping: Uint32Array.of(2, 0),
                totalRowCount: 2,
                windowStart: 0,
                windowLength: 2,
            },
            5,
        );
        const before = model.getRowNode(0);

        assert.throws(
            () =>
                model.commitDisplayView(
                    {
                        mapping: Uint32Array.of(0, 0),
                        totalRowCount: 2,
                        windowStart: 0,
                        windowLength: 2,
                    },
                    6,
                ),
            /duplicate source index 0/,
        );
        assert.throws(
            () =>
                model.commitDisplayView(
                    {
                        mapping: Uint32Array.of(3),
                        totalRowCount: 1,
                        windowStart: 0,
                        windowLength: 1,
                    },
                    6,
                ),
            /source index 3.*out of range/,
        );
        assert.equal(
            model.commitDisplayView(
                {
                    mapping: Uint32Array.of(1),
                    totalRowCount: 1,
                    windowStart: 0,
                    windowLength: 1,
                },
                4,
            ),
            false,
        );
        assert.deepEqual(model.getRowNode(0), before);
        assert.equal(model.getMappingVersion(), 1);
        assert.equal(model.getAcceptedProcessingVersion(), 5);
    });

    test('reads direct rows without materializing the dataset', () => {
        let reads = 0;
        const model = new DirectRowModel<TestRow>({
            getRowCount: (): number => 1_000_000,
            getRow: (index): TestRow => {
                reads++;
                return { id: index, name: `Row ${index}`, notes: '' };
            },
            getRowId: (row): string => String(row.id),
        });

        assert.equal(model.getSourceRowCount(), 1_000_000);
        assert.equal(model.getDisplayedRowCount(), 1_000_000);
        assert.equal(reads, 0);
        assert.deepEqual(model.getRowNode(999_999), {
            id: '999999',
            data: { id: 999_999, name: 'Row 999999', notes: '' },
            displayIndex: 999_999,
            sourceIndex: 999_999,
        });
        assert.equal(reads, 1);
    });

    test('rejects invalid direct row counts and versions invalidation', () => {
        assert.throws(
            () =>
                new DirectRowModel<TestRow>({
                    getRowCount: (): number => -1,
                    getRow: (): undefined => undefined,
                }),
            /non-negative safe integer/,
        );

        const model = new DirectRowModel<TestRow>({
            getRowCount: (): number => 0,
            getRow: (): undefined => undefined,
        });
        model.invalidate();
        assert.equal(model.getDataVersion(), 1);
        assert.equal(model.getMappingVersion(), 0);
        assert.equal(model.getAcceptedProcessingVersion(), 0);
    });
});
