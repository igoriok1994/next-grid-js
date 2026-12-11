import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { ColumnModel } from '../src/model/ColumnModel.ts';
import { ClientSideRowModel, DirectRowModel } from '../src/model/RowModel.ts';
import { ViewportModel } from '../src/rendering/ViewportModel.ts';
import { RowHeightIndex } from '../src/model/RowHeightIndex.ts';
import { GridRowHeightController } from '../src/grid/GridRowHeightController.ts';
import { DetailRowGeometry } from '../src/rendering/DetailRowGeometry.ts';
import { GridDetailController } from '../src/grid/GridDetailController.ts';
import { DetailContentTask } from '../src/rendering/DetailContentTask.ts';
import type { MountedRowContent } from '../src/types/layout';

interface TestRow {
    id: number;
    name: string;
    notes: string;
}

test('detail task disposes ignored-abort late results without requesting a frame', async () => {
    let resolve!: (value: MountedRowContent<object>) => void;
    const pending = new Promise<MountedRowContent<object>>((done) => {
        resolve = done;
    });
    let signal: AbortSignal | undefined;
    let frames = 0,
        disposed = 0;
    const task = new DetailContentTask<object>(
        (abort) => {
            signal = abort;
            return pending;
        },
        () => {
            frames++;
        },
    );
    task.destroy();
    task.destroy();
    assert.equal(signal!.aborted, true);
    resolve({
        element: {} as HTMLElement,
        destroy: (): void => {
            disposed++;
        },
    });
    await pending;
    assert.equal(disposed, 1);
    assert.equal(frames, 0);
    assert.equal(task.consume(), null);
});

test('detail task schedules once, exposes content once and retains cleanup ownership', async () => {
    let frames = 0,
        disposed = 0;
    const content = {
        element: {} as HTMLElement,
        destroy: (): void => {
            disposed++;
        },
    };
    const task = new DetailContentTask<object>(
        () => content,
        () => {
            frames++;
        },
    );
    assert.equal(task.consume(), null);
    await Promise.resolve();
    assert.equal(frames, 1);
    assert.deepEqual(task.consume(), { kind: 'ready', content });
    assert.equal(task.consume(), null);
    task.destroy();
    task.destroy();
    assert.equal(disposed, 1);
});

test('detail task contains rejected results and does not reschedule errors', async () => {
    const error = new Error('load failed');
    let frames = 0;
    const task = new DetailContentTask<object>(
        () => Promise.reject(error),
        () => {
            frames++;
        },
    );
    await Promise.resolve();
    assert.deepEqual(task.consume(), { kind: 'error', error });
    assert.equal(task.consume(), null);
    assert.equal(frames, 1);
    task.destroy();
});

test('detail expansion candidates retain accepted state until commit and reject stale work', () => {
    const controller = new GridDetailController<{ master: boolean }>(
        ({ data }): boolean => data.master,
    );
    const params = {
        kind: 'data' as const,
        data: { master: true },
        sourceIndex: 0,
        dataVersion: 0,
    };
    const first = controller.prepareExpansion(params, 'first', true)!;
    const stale = controller.prepareExpansion(params, 'second', true)!;
    assert.deepEqual(controller.getState(), { version: 1, expanded: [] });
    first.commit();
    first.commit();
    assert.deepEqual(controller.getState(), { version: 1, expanded: [{ rowId: 'first' }] });
    assert.equal(controller.prepareExpansion(params, 'first', true), null);
    assert.throws(() => stale.assertCanCommit(), /Stale/);
    assert.throws(() => stale.commit(), /Stale/);
    assert.throws(
        () => controller.prepareExpansion({ ...params, data: { master: false } }, 'leaf', true),
        /master/,
    );
    const collapse = controller.prepareExpansion(
        { ...params, data: { master: false } },
        'first',
        false,
    )!;
    assert.equal(controller.isExpanded('first'), true);
    assert.equal(controller.isExpanded('first', collapse.expandedKeys), false);
    collapse.commit();
    assert.deepEqual(controller.getState().expanded, []);
    controller.destroy();
    assert.throws(() => controller.prepareExpansion(params, 'first', true), /destroyed/);
});

describe('Detail layout slots', () => {
    test('viewport ranges remain data ranks when only the detail intersects', () => {
        const geometry = new DetailRowGeometry(new RowHeightIndex(3, 20), [0], 100);
        const viewport = new ViewportModel(20, 0, 0, 100);
        viewport.setRowGeometry(geometry);
        viewport.update({ width: 100, height: 40, scrollTop: 30, scrollLeft: 0 });
        assert.equal(viewport.getPhysicalCanvasHeight(3), 100);
        assert.equal(viewport.getVerticalScrollState(3).logicalScrollTop, 60);
        assert.deepEqual(viewport.getRowRange(3), { first: 0, last: 0 });
        viewport.update({ width: 100, height: 40, scrollTop: 60, scrollLeft: 0 });
        assert.deepEqual(viewport.getRowRange(3), { first: 1, last: 2 });
        assert.equal(viewport.getPhysicalScrollTop(120, 3), 60);
    });
    test('viewport ranges remain data ranks when only the detail intersects', () => {
        const geometry = new DetailRowGeometry(new RowHeightIndex(3, 20), [0], 100);
        const viewport = new ViewportModel(20, 0, 0, 100);
        viewport.setRowGeometry(geometry);
        viewport.update({ width: 100, height: 40, scrollTop: 30, scrollLeft: 0 });
        assert.equal(viewport.getPhysicalCanvasHeight(3), 100);
        assert.equal(viewport.getVerticalScrollState(3).logicalScrollTop, 60);
        assert.deepEqual(viewport.getRowRange(3), { first: 0, last: 0 });
        viewport.update({ width: 100, height: 40, scrollTop: 60, scrollLeft: 0 });
        assert.deepEqual(viewport.getRowRange(3), { first: 1, last: 2 });
        assert.equal(viewport.getPhysicalScrollTop(120, 3), 60);
    });
    test('expanded panels add pixels and slots without becoming data records', () => {
        const base = new RowHeightIndex(3, 20).withHeight(0, 10).withHeight(1, 30);
        const geometry = new DetailRowGeometry(base, [0, 2], 50);
        assert.equal(geometry.dataCount, 3);
        assert.equal(geometry.slotCount, 5);
        assert.equal(geometry.totalHeight, 160);
        assert.deepEqual(
            [0, 1, 2, 3, 4].map((slot) => geometry.offsetOf(slot)),
            [0, 10, 60, 90, 110],
        );
        assert.deepEqual(
            [0, 1, 2, 3, 4].map((slot) => geometry.heightOf(slot)),
            [10, 50, 30, 20, 50],
        );
        assert.deepEqual(
            [0, 1, 2, 3, 4].map((slot) => geometry.dataRankOf(slot)),
            [0, 0, 1, 2, 2],
        );
        assert.deepEqual(
            [0, 1, 2].map((rank) => geometry.slotOfDataRank(rank)),
            [0, 2, 3],
        );
        assert.equal(geometry.detailSlotOfDataRank(0), 1);
        assert.equal(geometry.detailSlotOfDataRank(1), undefined);
        assert.equal(geometry.slotAt(10), 1);
        assert.equal(geometry.slotAt(60), 2);
        assert.equal(geometry.slotAt(159), 4);
        assert.equal(geometry.slotAt(160), null);
        assert.equal(base.totalHeight, 60);
    });

    test('sparse expansion of million default rows retains exact distant boundaries', () => {
        const base = new RowHeightIndex(1_000_000, 26);
        const geometry = new DetailRowGeometry(base, [0, 999_999], 200);
        assert.equal(geometry.slotCount, 1_000_002);
        assert.equal(geometry.slotOfDataRank(999_999), 1_000_000);
        assert.equal(geometry.offsetOf(1_000_001), 26_000_200);
        assert.equal(geometry.slotAt(26_000_399), 1_000_001);
        assert.equal(geometry.dataRankOf(1_000_001), 999_999);
        assert.throws(() => new DetailRowGeometry(base, [1, 1], 200));
        assert.throws(() => new DetailRowGeometry(base, [3, 1], 200));
        assert.throws(() => new DetailRowGeometry(base, [1_000_000], 200));
        assert.throws(() => new DetailRowGeometry(base, [1], 0));
    });
});

describe('Prepared height anchors', () => {
    function harness(): {
        controller: GridRowHeightController<{ id: number; height: number }>;
        apply: (rows: readonly { id: number; height: number }[], fail?: boolean) => void;
        top: () => number;
    } {
        const viewport = new ViewportModel(20, 0);
        viewport.update({ width: 100, height: 20, scrollTop: 0, scrollLeft: 0 });
        let top = 0;
        let fail = false;
        const controller = new GridRowHeightController<{ id: number; height: number }>({
            viewport,
            getRowHeight: (): number => 20,
            bounds: { minHeight: 8, maxHeight: 100000 },
            options: {
                getHeight: (params): number | undefined =>
                    params.kind === 'data' ? params.data.height : undefined,
            },
            getKey: ({ data }): number => data.id,
            getOffsets: (): { scrollTop: number; scrollLeft: number } => ({
                scrollTop: top,
                scrollLeft: 0,
            }),
            writeOffsets: (_left, next): void => {
                if (fail) {
                    fail = false;
                    throw new Error('native write');
                }
                top = next;
            },
        });
        const initial = [1, 2, 3, 4].map((id) => ({ id, height: 20 }));
        const apply = (
            rows: readonly { id: number; height: number }[],
            shouldFail = false,
        ): void => {
            const prepared = controller.prepare(rows.length, (index) => ({
                kind: 'data',
                data: rows[index],
                sourceIndex: index,
                dataVersion: 0,
            }));
            viewport.setRowGeometry(prepared.geometry);
            fail = shouldFail;
            prepared.commit(20);
        };
        apply(initial);
        top = 25;
        return { controller, apply, top: (): number => top };
    }

    test('removed anchor uses its surviving successor rather than a positional replacement', () => {
        const { apply, top } = harness();
        apply([
            { id: 1, height: 20 },
            { id: 3, height: 20 },
            { id: 4, height: 20 },
        ]);
        assert.equal(top(), 20);
    });

    test('failed anchor write is rebased and retried without losing the original row', () => {
        const { apply, top } = harness();
        assert.throws(
            () =>
                apply(
                    [
                        { id: 1, height: 40 },
                        { id: 2, height: 20 },
                        { id: 3, height: 20 },
                        { id: 4, height: 20 },
                    ],
                    true,
                ),
            /native write/,
        );
        assert.equal(top(), 25);
        apply([
            { id: 1, height: 60 },
            { id: 2, height: 20 },
            { id: 3, height: 20 },
            { id: 4, height: 20 },
        ]);
        assert.equal(top(), 65);
    });

    test('unchanged geometry retains its revision and abandoned work cannot advance it', () => {
        const { controller } = harness();
        const read =
            (height: number) =>
            (
                index: number,
            ): {
                kind: 'data';
                data: { id: number; height: number };
                sourceIndex: number;
                dataVersion: number;
            } => ({
                kind: 'data',
                data: { id: index + 1, height: index === 0 ? height : 20 },
                sourceIndex: index,
                dataVersion: 0,
            });
        const same = controller.prepare(4, read(20));
        const abandoned = controller.prepare(4, read(40));
        const stillSame = controller.prepare(4, read(20));
        assert.equal(stillSame.geometry, same.geometry);
        assert.equal(abandoned.geometry.revision, same.geometry.revision + 1);
        controller.destroy();
        assert.throws(() => controller.prepare(4, read(20)), /destroyed/);
        abandoned.commit(20);
    });
});

describe('Sparse row height geometry', () => {
    test('prepares independent height candidates and exact inverse boundaries', () => {
        const base = new RowHeightIndex(3, 20);
        const next = base.withHeight(0, 10).withHeight(1, 30);
        assert.equal(base.totalHeight, 60);
        assert.equal(next.totalHeight, 60);
        assert.deepEqual(
            [0, 1, 2].map((slot) => next.offsetOf(slot)),
            [0, 10, 40],
        );
        assert.deepEqual(
            [0, 1, 2].map((slot) => next.heightOf(slot)),
            [10, 30, 20],
        );
        assert.deepEqual(
            [0, 9.5, 10, 39.5, 40, 59.5, 60].map((y) => next.slotAt(y)),
            [0, 0, 1, 1, 2, 2, null],
        );
        assert.equal(next.withHeight(1, 30), next);
        assert.equal(next.withHeight(1, 20).offsetOf(2), 30);
    });

    test('million defaults need only sparse overrides and reject invalid candidates', () => {
        const base = new RowHeightIndex(1_000_000, 26);
        const next = base.withHeight(999_999, 100);
        assert.equal(next.totalHeight, 26_000_074);
        assert.equal(next.slotAt(26_000_073), 999_999);
        assert.equal(next.offsetOf(999_999), 25_999_974);
        assert.equal(next.overrideCount, 1);
        assert.equal(next.withHeight(999_999, 26).overrideCount, 0);
        for (const height of [0, 7, NaN, Infinity, 100_001])
            assert.throws(() => next.withHeight(0, height));
        assert.throws(() => next.withHeight(1_000_000, 26));
        assert.equal(base.overrideCount, 0);
    });

    test('many ordered updates and deletions retain offsets and inverse lookup', () => {
        let geometry = new RowHeightIndex(400, 26);
        const heights = Array<number>(400).fill(26);
        for (let slot = 0; slot < 400; slot++) {
            heights[slot] = 8 + ((slot * 17) % 91);
            geometry = geometry.withHeight(slot, heights[slot]);
        }
        for (let slot = 0; slot < 400; slot += 3) {
            heights[slot] = 26;
            geometry = geometry.withHeight(slot, 26);
        }
        let offset = 0;
        for (let slot = 0; slot < 400; slot++) {
            assert.equal(geometry.offsetOf(slot), offset);
            assert.equal(geometry.slotAt(offset), slot);
            assert.equal(geometry.slotAt(offset + heights[slot] - 0.1), slot);
            offset += heights[slot];
        }
        assert.equal(geometry.totalHeight, offset);
        assert.equal(geometry.slotAt(offset), null);
    });

    test('fractional updates preserve exact boundaries and retained snapshots', () => {
        let geometry = new RowHeightIndex(250, 26);
        const previous = geometry;
        for (let iteration = 0; iteration < 500; iteration++) {
            const slot = (iteration * 137) % 250;
            geometry = geometry.withHeight(slot, 8 + ((iteration * 73) % 500) / 10);
        }
        for (let slot = 0; slot < 250; slot++) {
            const offset = geometry.offsetOf(slot);
            assert.equal(geometry.slotAt(offset), slot, `fractional boundary ${slot}`);
            if (slot > 0) assert.equal(geometry.slotAt(offset - 0.001), slot - 1);
            assert.equal(geometry.slotAt(offset + 0.001), slot);
        }
        assert.equal(previous.totalHeight, 6500);
        assert.equal(previous.overrideCount, 0);
    });
});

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
    test('indexed geometry controls range, capacity, canvas and scaled endpoints together', () => {
        const viewport = new ViewportModel(26, 0, 0, 50);
        const geometry = new RowHeightIndex(3, 20).withHeight(0, 10).withHeight(1, 30);
        viewport.setRowGeometry(geometry);
        viewport.update({ scrollTop: 0, scrollLeft: 0, width: 100, height: 20 });
        assert.deepEqual(viewport.getRowRange(3), { first: 0, last: 1 });
        assert.equal(viewport.getPhysicalCanvasHeight(3), 50);
        assert.equal(viewport.getRequiredRowCapacity(), 4);
        viewport.update({ scrollTop: 30, scrollLeft: 0, width: 100, height: 20 });
        assert.equal(viewport.getVerticalScrollState(3).logicalScrollTop, 40);
        assert.equal(viewport.getPhysicalScrollTop(40, 3), 30);
        assert.deepEqual(viewport.getRowRange(3), { first: 2, last: 2 });
        assert.throws(() => viewport.getRowGeometry(4), /count/);
        viewport.setRowGeometry(null);
        assert.equal(viewport.getRowGeometry(3).totalHeight, 78);
    });

    test('exposes retained uniform geometry with exact exclusive boundaries', () => {
        const viewport = new ViewportModel(13.5, 0);
        const geometry = viewport.getRowGeometry(3);
        assert.equal(geometry, viewport.getRowGeometry(3));
        assert.equal(geometry.slotCount, 3);
        assert.equal(geometry.minHeight, 13.5);
        assert.equal(geometry.totalHeight, 40.5);
        assert.equal(geometry.offsetOf(2), 27);
        assert.equal(geometry.heightOf(2), 13.5);
        assert.equal(geometry.slotAt(13.5), 1);
        assert.equal(geometry.slotAt(40.5), null);
        assert.equal(geometry.slotAt(50), null);
        assert.equal(geometry.dataRankOf(2), 2);
        assert.equal(geometry.slotOfDataRank(2), 2);
        assert.equal(geometry.slotOfDataRank(3), undefined);
        assert.throws(() => geometry.offsetOf(3));
        assert.throws(() => geometry.heightOf(-1));
        assert.throws(() => geometry.slotAt(Number.NaN));
        assert.throws(() => geometry.slotAt(-1));
        const changed = viewport.getRowGeometry(4);
        assert.notEqual(changed, geometry);
        assert.equal(geometry.totalHeight, 40.5, 'old geometry remains unchanged');
        assert.equal(changed.totalHeight, 54);
    });

    test('empty and million-row geometry keep arithmetic identity mappings', () => {
        const viewport = new ViewportModel(26);
        const empty = viewport.getRowGeometry(0);
        assert.equal(empty.slotAt(0), null);
        assert.equal(empty.slotOfDataRank(0), undefined);
        const geometry = viewport.getRowGeometry(1_000_000);
        assert.equal(geometry.offsetOf(999_999), 25_999_974);
        assert.equal(geometry.slotAt(25_999_999), 999_999);
        assert.throws(() => viewport.getRowGeometry(-1));
        assert.throws(() => viewport.getRowGeometry(Number.MAX_SAFE_INTEGER));
    });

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
