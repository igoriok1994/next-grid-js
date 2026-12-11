import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SourceRowHeights } from '../src/model/SourceRowHeights.ts';
import { GridSourceHeightController } from '../src/grid/GridSourceHeightController.ts';
import { DirectRowModel } from '../src/model/RowModel.ts';
import { ViewportModel } from '../src/rendering/ViewportModel.ts';
import type { DataRowHeightParams } from '../src/types/layout';

test('measured source reserves survive ordinary LRU eviction in the same pixel owner', () => {
    const cache = new SourceRowHeights(26, 8, 100, 2);
    const owner = {};
    let revision = 1;
    let reads = 0;
    const prepare = (first: number, last: number): ReturnType<SourceRowHeights['prepare']> =>
        cache.prepare({
            owner,
            cohort: 1,
            revision,
            count: 100,
            first,
            last,
            read: (): number => {
                reads++;
                return 26;
            },
            assertCurrent: (): void => {},
        });
    prepare(0, 1).commit();
    const initial = cache.geometry;
    const correction = cache.prepareCorrections(new Map([[0, 40]]), 2);
    assert.equal(cache.geometry, initial);
    correction.assertCanCommit();
    correction.commit();
    for (let rank = 2; rank < 12; rank += 2) prepare(rank, rank + 1).commit();
    assert.equal(cache.geometry!.heightOf(0), 40);
    assert.equal(cache.size, 2);
    assert.equal(cache.reserveSize, 1);
    const before = reads;
    prepare(0, 1).commit();
    assert.equal(reads, before + 1, 'only the ordinary row needs callback work on return');
    assert.equal(cache.geometry!.heightOf(0), 40);
    revision++;
    prepare(0, 1).commit();
    assert.equal(cache.geometry!.heightOf(0), 26);
    assert.equal(cache.reserveSize, 0);
    cache.destroy();
});

type HeightInput = DataRowHeightParams<{ id: number }> & { address: { displayIndex: number } };

test('fresh source projection publishes one prepared index into its committed numeric context', () => {
    const cache = new SourceRowHeights(26, 8, 100, 8);
    const owner = {};
    const base = {
        owner,
        cohort: 1,
        revision: 1,
        count: 3,
        first: 0,
        last: 2,
        assertCurrent: (): void => {},
    };
    cache.prepare({ ...base, read: (rank): number => (rank === 1 ? 80 : 26) }).commit();
    cache.prepareCorrections(new Map([[1, 90]])).commit();
    const before = cache.geometry;
    let reads = 0;
    const page = cache.prepare({
        ...base,
        fresh: true,
        read: (rank): number => {
            reads++;
            return rank === 2 ? 80 : 26;
        },
    });
    assert.equal(cache.geometry, before);
    assert.equal(cache.reserveSize, 1);
    assert.deepEqual(
        [0, 1, 2].map((rank) => page.geometry.heightOf(rank)),
        [26, 26, 80],
    );
    assert.throws(() => page.commit({ cohort: -1, revision: 2 }), /context/);
    assert.equal(cache.geometry, before);
    page.commit({ cohort: 2, revision: 3 });
    assert.equal(cache.hasContext(owner, 2, 3), true);
    assert.equal(cache.geometry, page.geometry);
    assert.equal(cache.reserveSize, 0);
    assert.equal(reads, 3, 'publication reads no source payloads');
    assert.throws(() => page.assertCanCommit(), /stale/i);
    const ordinary = cache.prepare({ ...base, cohort: 2, revision: 3, read: (): number => 26 });
    assert.throws(() => ordinary.commit({ cohort: 9, revision: 9 }), /context/);
    ordinary.commit();
    cache.destroy();
});

test('configured identity outranks a source provider in height callback contexts', () => {
    let providerCalls = 0;
    const model = new DirectRowModel({
        getRowCount: (): number => 1,
        getRow: (): { id: number } => ({ id: 0 }),
        getRowId: (): string => {
            providerCalls++;
            return 'source:0';
        },
    });
    const viewport = new ViewportModel(26);
    viewport.update({ width: 100, height: 200, scrollTop: 0, scrollLeft: 0 });
    const controller = new GridSourceHeightController<{ id: number }>({
        viewport,
        getRowHeight: (): number => 26,
        bounds: { minHeight: 8, maxHeight: 1000 },
        getKey: (params): string => `app:${params.data.id}`,
        options: {
            getHeight: (params): number => {
                assert.equal(params.kind, 'data');
                assert.deepEqual(params.address, { rowId: 'app:0' });
                return 30;
            },
        },
        getOffsets: (): Readonly<{ scrollTop: number; scrollLeft: number }> => ({
            scrollTop: 0,
            scrollLeft: 0,
        }),
        writeOffsets: (): void => {},
    });
    const candidate = controller.prepare(
        {
            model,
            read: () => ({
                kind: 'data',
                data: { id: 0 },
                sourceIndex: 0,
                dataVersion: 0,
                address: { displayIndex: 0 },
            }),
        },
        1,
        true,
    );
    candidate.accept?.();
    assert.equal(providerCalls, 0);
    controller.destroy();
});

test('default-only source heights never read/classify demanded rows', () => {
    const viewport = new ViewportModel(26);
    viewport.update({ width: 100, height: 200, scrollTop: 0, scrollLeft: 0 });
    const model = new DirectRowModel({
        getRowCount: (): number => 1_000_000,
        getRow: (): { id: number } => ({ id: 0 }),
    });
    const controller = new GridSourceHeightController({
        viewport,
        getRowHeight: (): number => 26,
        bounds: { minHeight: 8, maxHeight: 1000 },
        options: {},
        getOffsets: (): Readonly<{ scrollTop: number; scrollLeft: number }> => ({
            scrollTop: 0,
            scrollLeft: 0,
        }),
        writeOffsets: (): void => {},
    });
    const view = {
        model,
        read: (): never => {
            throw new Error('unnecessary source read');
        },
    };
    const change = controller.prepare(view, 1_000_000, true);
    change.accept?.();
    viewport.setRowGeometry(change.geometry);
    change.commit(200);
    assert.equal(change.geometry.totalHeight, 26_000_000);
    assert.equal(controller.needsDemand(view, 1_000_000), false);
    controller.destroy();
});

test('a direct count changed by a callback cannot publish a stale height candidate', () => {
    let count = 2;
    const model = new DirectRowModel({
        getRowCount: (): number => count,
        getRow: (index: number): { id: number } => ({ id: index }),
    });
    const viewport = new ViewportModel(26);
    viewport.update({ width: 100, height: 200, scrollTop: 0, scrollLeft: 0 });
    const controller = new GridSourceHeightController({
        viewport,
        getRowHeight: (): number => 26,
        bounds: { minHeight: 8, maxHeight: 1000 },
        options: {
            getHeight: (): number => {
                count = 3;
                return 30;
            },
        },
        getOffsets: (): Readonly<{ scrollTop: number; scrollLeft: number }> => ({
            scrollTop: 0,
            scrollLeft: 0,
        }),
        writeOffsets: (): void => {},
    });
    const view = {
        model,
        read: (rank: number): HeightInput => ({
            kind: 'data' as const,
            data: { id: rank },
            sourceIndex: rank,
            dataVersion: 0,
            address: { displayIndex: rank },
        }),
    };
    assert.throws(() => controller.prepare(view, 2, true), /Stale source/);
    controller.destroy();
});

test('source native-write repair retains the accepted anchor without another demand pass', () => {
    const viewport = new ViewportModel(20, 0, 0);
    viewport.update({ width: 100, height: 40, scrollTop: 0, scrollLeft: 0 });
    const model = new DirectRowModel({
        getRowCount: (): number => 1000,
        getRow: (index: number): { id: number } => ({ id: index }),
    });
    let top = 0;
    let high = false;
    let failWrite = false;
    let reads = 0;
    const controller = new GridSourceHeightController({
        viewport,
        getRowHeight: (): number => 20,
        bounds: { minHeight: 8, maxHeight: 1000 },
        options: {
            getHeight: (params): number =>
                high && params.kind === 'data' && params.sourceIndex === 0 ? 40 : 20,
        },
        getOffsets: (): Readonly<{ scrollTop: number; scrollLeft: number }> => ({
            scrollTop: top,
            scrollLeft: 0,
        }),
        writeOffsets: (_left, next): void => {
            if (failWrite) throw new Error('native');
            top = next;
        },
    });
    const view = {
        model,
        read: (rank: number): HeightInput => {
            reads++;
            return {
                kind: 'data' as const,
                data: { id: rank },
                sourceIndex: rank,
                dataVersion: 0,
                address: { displayIndex: rank },
            };
        },
    };
    const apply = (reset?: ReadonlySet<number>): void => {
        const prepared = controller.prepare(view, 1000, true, reset);
        prepared.accept?.();
        viewport.setRowGeometry(prepared.geometry);
        prepared.commit(40);
    };
    apply();
    top = 2000;
    viewport.update({ ...viewport.getSnapshot(), scrollTop: top });
    apply();
    high = true;
    failWrite = true;
    assert.throws(() => apply(new Set([0])), /native/);
    const before = reads;
    failWrite = false;
    apply();
    assert.equal(reads, before);
    assert.equal(top, 2020);
    controller.destroy();
});

test('million-row demand is bounded, sparse and atomic, including stale failures', () => {
    const source = new SourceRowHeights(26, 8, 100, 20);
    const owner = {};
    let calls = 0;
    let revision = 0;
    const prepare = (
        first: number,
        count = 1_000_000,
        fail = false,
    ): ReturnType<SourceRowHeights['prepare']> =>
        source.prepare({
            owner,
            cohort: 0,
            revision,
            count,
            first,
            last: Math.min(count - 1, first + 9),
            read: (index) => {
                calls++;
                if (fail && index === first + 2) throw new Error('callback');
                return index % 2 ? 30 : 40;
            },
            assertCurrent: () => {
                if (revision !== 0) throw new Error('Stale source');
            },
        });
    const first = prepare(999_990);
    assert.equal(calls, 10);
    assert.equal(source.geometry, null);
    first.commit();
    const accepted = source.geometry!;
    assert.equal(accepted.heightOf(999_999), 30);
    prepare(999_990).commit();
    assert.equal(calls, 10);
    assert.throws(() => prepare(50, 1_000_000, true), /callback/);
    assert.equal(source.geometry, accepted);
    const stale = prepare(10);
    revision++;
    assert.throws(stale.commit, /Stale/);
    assert.equal(source.geometry, accepted);
    assert.throws(
        () =>
            source.prepare({
                owner,
                cohort: 0,
                revision,
                count: 1_000_000,
                first: 0,
                last: 21,
                read: () => 26,
                assertCurrent: () => {},
            }),
        /capacity/,
    );
});

test('cache eviction and count shrink restore defaults, refresh cannot resurrect heights', () => {
    const source = new SourceRowHeights(26, 8, 100, 2);
    const owner = {};
    const prepare = (first: number, count = 10, cohort = 0): void =>
        source
            .prepare({
                owner,
                cohort,
                revision: 0,
                count,
                first,
                last: first,
                read: () => 40,
                assertCurrent: () => {},
            })
            .commit();
    prepare(9);
    prepare(8);
    prepare(7);
    assert.equal(source.size, 2);
    assert.equal(source.geometry!.heightOf(9), 26);
    prepare(0, 1);
    prepare(0, 10);
    assert.equal(source.geometry!.heightOf(7), 26);
    prepare(1, 10, 1);
    assert.equal(source.geometry!.heightOf(0), 26);
    source.destroy();
    assert.equal(source.size, 0);
    assert.equal(source.geometry, null);
});

test('reset-all retires cached coordinates removed by a count shrink', () => {
    const source = new SourceRowHeights(26, 8, 100);
    const owner = {};
    source
        .prepare({
            owner,
            cohort: 0,
            revision: 0,
            count: 10,
            first: 9,
            last: 9,
            read: () => 40,
            assertCurrent: () => {},
        })
        .commit();
    source
        .prepare({
            owner,
            cohort: 0,
            revision: 0,
            count: 2,
            first: 0,
            last: 0,
            reset: true,
            additional: source.knownRanks(),
            read: () => 30,
            assertCurrent: () => {},
        })
        .commit();
    assert.equal(source.geometry!.totalHeight, 56);
});
test('cache retirement drops old-owner coordinates and invalidates unpublished candidates', () => {
    const source = new SourceRowHeights(26, 8, 100);
    const owner = {};
    const prepare = (): ReturnType<SourceRowHeights['prepare']> =>
        source.prepare({
            owner,
            cohort: 1,
            revision: 2,
            count: 10,
            first: 3,
            last: 3,
            read: () => 40,
            assertCurrent: () => {},
        });
    prepare().commit();
    assert.equal(source.hasContext(owner, 1, 2), true);
    assert.equal(source.hasContext({}, 1, 2), false);
    assert.equal(source.hasContext(owner, 2, 2), false);
    assert.deepEqual([...source.knownRanks()], [3]);
    const pending = prepare();
    source.retire();
    assert.equal(source.hasContext(owner, 1, 2), false);
    assert.deepEqual([...source.knownRanks()], []);
    assert.equal(source.geometry, null);
    assert.throws(pending.commit, /stale/i);
    prepare().commit();
    assert.equal(source.geometry!.heightOf(3), 40);
    source.destroy();
});
