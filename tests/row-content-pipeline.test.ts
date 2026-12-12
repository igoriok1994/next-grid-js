import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GridRowContentController } from '../src/grid/GridRowContentController.ts';
import type { FullWidthRowDescriptor } from '../src/grid/GridRowContentController.ts';
import { GridRowHeightController } from '../src/grid/GridRowHeightController.ts';
import { ViewportModel } from '../src/rendering/ViewportModel.ts';
import { DirectRowModel } from '../src/model/RowModel.ts';
import { GridSourceHeightController } from '../src/grid/GridSourceHeightController.ts';
import type { SourceHeightView } from '../src/grid/GridSourceHeightController';
import type { DataRowHeightParams } from '../src/types/layout';
import { InfiniteRowModel, ServerSideRowModel } from '../src/model/RemoteRowModel.ts';
import { ViewportRowModel } from '../src/model/ViewportRowModel.ts';
import type { SourceRowModel } from '../src/model/RowModel';
import type {
    ViewportConsumer,
    ViewportSubscription,
    RemoteRowsResult,
} from '../src/data/remote/RemoteTypes';

interface Row {
    id: string;
}

function descriptor(
    rank: number,
    context = 'source:1',
    id = `row-${rank}`,
): FullWidthRowDescriptor<Row> {
    return {
        key: `${context}:${id}`,
        address: { rowId: id },
        params: {
            kind: 'data',
            address: { rowId: id },
            data: { id },
            sourceIndex: rank,
            dataVersion: 1,
        },
        displayIndex: rank,
        contentRevision: 'data:1',
        bindingContext: context,
    };
}

test('prepared real contexts publish only after acceptance', () => {
    const controller = new GridRowContentController<Row>(() => 8);
    const rows = [descriptor(1), descriptor(3)];
    const candidate = controller.prepareRows(rows, 'source:1');
    assert.equal(controller.getRows().size, 0);
    assert.equal(candidate.rows.get(1)?.params.data, rows[0].params.data);
    candidate.assertCanCommit();
    candidate.accept();
    assert.equal(controller.getRows().size, 2);
    assert.deepEqual(controller.getRows().get(3)?.address, { rowId: 'row-3' });
    candidate.accept();
    assert.equal(controller.getRows().size, 2);
    controller.destroy();
    assert.equal(controller.getRows().size, 0);
});

test('rejected mixed candidate preserves accepted bindings and rejects duplicate ownership', () => {
    const controller = new GridRowContentController<Row>(() => 8);
    controller.prepareRows([descriptor(1)], 'source:1').accept();
    const before = controller.getRows();
    assert.throws(
        () =>
            controller.prepareRows([descriptor(2), descriptor(4, 'source:1', 'row-2')], 'source:1'),
        /duplicate/i,
    );
    assert.throws(
        () =>
            controller.prepareRows([descriptor(2), descriptor(2, 'source:1', 'other')], 'source:1'),
        /duplicate/i,
    );
    assert.throws(() => controller.prepareRows([descriptor(2, 'retired')], 'source:1'), /context/i);
    assert.equal(controller.getRows(), before);
});

test('RF1 source replacement and eviction retire stale prepared bindings', () => {
    const controller = new GridRowContentController<Row>(() => 8);
    const old = controller.prepareRows([descriptor(1)], 'source:1');
    const next = controller.prepareRows([descriptor(1, 'source:2')], 'source:2');
    next.accept();
    assert.throws(() => old.assertCanCommit(), /stale/i);
    assert.throws(() => old.accept(), /stale/i);
    controller.prepareRows([], 'source:2').accept();
    assert.equal(controller.getRows().size, 0);
    const late = controller.prepareRows([descriptor(2, 'source:2')], 'source:2');
    controller.destroy();
    assert.throws(() => late.accept(), /destroyed|stale/i);
});

test('prepared descriptor demand stays bounded by admitted content shells', () => {
    const controller = new GridRowContentController<Row>(() => 2);
    assert.throws(
        () => controller.prepareRows([descriptor(0), descriptor(1), descriptor(2)], 'source:1'),
        /capacity/i,
    );
    assert.equal(controller.getRows().size, 0);
    controller.prepareRows([descriptor(0), descriptor(1)], 'source:1').accept();
    assert.equal(controller.getRows().size, 2);
    assert.throws(
        () => new GridRowContentController<Row>(() => 4097).prepareRows([], 'source:1'),
        /capacity/i,
    );
});

test('prepared descriptors snapshot ownership fields without copying or freezing user data', () => {
    const controller = new GridRowContentController<Row>(() => 8);
    const row = descriptor(0);
    const prepared = controller.prepareRows([row], 'source:1');
    assert.notEqual(prepared.rows.get(0), row);
    assert.equal(prepared.rows.get(0)?.params.data, row.params.data);
    assert.equal(Object.isFrozen(row.params.data), false);
    assert.equal(Object.isFrozen(prepared.rows.get(0)), true);
    prepared.accept();
});

test('classification runs once in preparation and renderer params retain only demanded rows', () => {
    const viewport = new ViewportModel(26);
    let classifierCalls = 0;
    let reads = 0;
    const heights = new GridRowHeightController<Row>({
        viewport,
        getRowHeight: (): number => 26,
        bounds: { minHeight: 8, maxHeight: 100_000 },
        options: {},
        getFullWidth: (): boolean => {
            classifierCalls++;
            return true;
        },
        getFullWidthHeight: (): number => 120,
        getOffsets: (): { scrollLeft: number; scrollTop: number } => ({
            scrollLeft: 0,
            scrollTop: 0,
        }),
        writeOffsets: (): void => {},
    });
    const candidate = heights.prepare(1000, (index) => {
        reads++;
        return { kind: 'data', data: { id: String(index) }, sourceIndex: index, dataVersion: 0 };
    });
    assert.equal(heights.getFullWidthRows({ first: 100, last: 104 }).size, 0);
    candidate.accept!();
    const demanded = heights.getFullWidthRows({ first: 100, last: 104 });
    assert.equal(demanded.size, 5);
    assert.deepEqual([...demanded.keys()], [100, 101, 102, 103, 104]);
    assert.equal(classifierCalls, 1000);
    assert.equal(reads, 1005);
    const retained = Reflect.get(heights, 'fullWidthRows');
    assert.ok(
        retained instanceof Set,
        'the projection retains scalar flags, not all-input row descriptors',
    );
    heights.destroy();
    assert.equal(heights.getFullWidthRows({ first: 0, last: 4 }).size, 0);
});

test('duplicate full-width identities reject before geometry or content publication', () => {
    const viewport = new ViewportModel(26);
    const heights = new GridRowHeightController<Row>({
        viewport,
        getRowHeight: (): number => 26,
        bounds: { minHeight: 8, maxHeight: 100_000 },
        options: {},
        getFullWidth: (): boolean => true,
        getKey: (): string => 'duplicate',
        getFullWidthHeight: (): number => 120,
        getOffsets: (): { scrollLeft: number; scrollTop: number } => ({
            scrollLeft: 0,
            scrollTop: 0,
        }),
        writeOffsets: (): void => {},
    });
    assert.throws(
        () =>
            heights.prepare(2, (index) => ({
                kind: 'data',
                data: { id: String(index) },
                sourceIndex: index,
                dataVersion: 0,
            })),
        /duplicate.*full-width/i,
    );
    assert.equal(heights.getFullWidthRows({ first: 0, last: 1 }).size, 0);
    heights.destroy();
});

test('real classifier contexts use body addresses and epoch-qualified off-page source addresses', () => {
    for (const stable of [false, true]) {
        const seen: unknown[] = [];
        const viewport = new ViewportModel(26);
        const heights = new GridRowHeightController<Row>({
            viewport,
            getRowHeight: (): number => 26,
            bounds: { minHeight: 8, maxHeight: 100_000 },
            options: {},
            getFullWidth: (params): boolean => {
                seen.push(params.address);
                return true;
            },
            getKey: stable ? (params): string => params.data.id : undefined,
            getFullWidthHeight: (): number => 120,
            getOffsets: (): { scrollLeft: number; scrollTop: number } => ({
                scrollLeft: 0,
                scrollTop: 0,
            }),
            writeOffsets: (): void => {},
        });
        heights.prepare(1, () => ({
            kind: 'data',
            data: { id: 'r0' },
            sourceIndex: 0,
            dataVersion: 0,
        })).accept!();
        const reset = heights.prepareKnownReset(
            [3],
            (sourceIndex) => ({ kind: 'data', data: { id: 'r3' }, sourceIndex, dataVersion: 0 }),
            () => undefined,
            (sourceIndex) => ({ kind: 'source', sourceIndex, dataEpoch: 'accepted:1' }),
        );
        assert.deepEqual(
            seen,
            stable
                ? [{ rowId: 'r0' }, { rowId: 'r3' }]
                : [
                      { displayIndex: 0 },
                      { kind: 'source', sourceIndex: 3, dataEpoch: 'accepted:1' },
                  ],
        );
        assert.equal(reset.heights.size, 0);
        heights.destroy();
    }
});

test('source preparation classifies only loaded demand and publishes scalar full-width ownership atomically', () => {
    const viewport = new ViewportModel(26);
    viewport.update({ width: 400, height: 100, scrollTop: 0, scrollLeft: 0 });
    const rows = new DirectRowModel<Row>({
        getRowCount: (): number => 1_000_000,
        getRow: (index): Row | undefined => (index === 3 ? undefined : { id: String(index) }),
        getRowId: (row): string => row.id,
    });
    const seen: number[] = [];
    let readCount = 0;
    let broken = false;
    const source = new GridSourceHeightController<Row>({
        viewport,
        getRowHeight: (): number => 26,
        bounds: { minHeight: 8, maxHeight: 100_000 },
        options: { getHeight: (): number => 30 },
        getFullWidth: (params): boolean => {
            seen.push(params.sourceIndex);
            assert.deepEqual(params.address, { rowId: params.data.id });
            if (broken) throw new Error('classification failed');
            return params.sourceIndex === 1;
        },
        getFullWidthHeight: (): number => 120,
        getOffsets: (): { scrollTop: number; scrollLeft: number } => ({
            scrollTop: 0,
            scrollLeft: 0,
        }),
        writeOffsets: (): void => {},
    });
    const view = {
        model: rows,
        read: (rank: number): Readonly<DataRowHeightParams<Row>> | undefined => {
            readCount++;
            const data = rows.getRow(rank);
            return (
                data && {
                    kind: 'data' as const,
                    data,
                    sourceIndex: rank,
                    dataVersion: rows.getDataVersion(),
                }
            );
        },
    };
    const candidate = source.prepare(view, 1_000_000, true);
    assert.equal(candidate.geometry.heightOf(1), 120);
    assert.deepEqual([...(candidate.fullWidth?.ranks ?? [])], [1]);
    assert.equal(candidate.fullWidth?.has(1), true);
    assert.equal(candidate.fullWidth?.has(3), false);
    assert.equal(source.getFullWidthRows({ first: 0, last: 10 }).size, 0);
    candidate.accept!();
    assert.equal(source.getFullWidthRows({ first: 0, last: 10 }).size, 1);
    assert.equal(source.getFullWidthKey(1), '1');
    assert.ok(readCount < 64);
    assert.equal(seen.includes(3), false);
    const calls = seen.length;
    source.getFullWidthRows({ first: 0, last: 10 });
    assert.equal(seen.length, calls);
    assert.equal(source.getCommandFullWidthRow(3), undefined);
    assert.throws(() => source.hasFullWidthRows(3, 3), /unavailable/);
    assert.equal(seen.includes(3), false);
    broken = true;
    assert.throws(() => source.prepare(view, 1_000_000, true, true), /classification failed/);
    assert.equal(source.getFullWidthRows({ first: 0, last: 10 }).size, 1);
    source.destroy();
    assert.equal(source.getFullWidthRows({ first: 0, last: 10 }).size, 0);
});

test('source classification rejects missing IDs, invalid booleans and stale candidates without publishing', () => {
    const viewport = new ViewportModel(26);
    viewport.update({ width: 400, height: 100, scrollTop: 0, scrollLeft: 0 });
    const model = new DirectRowModel<Row>({
        getRowCount: (): number => 2,
        getRow: (): Row => ({ id: 'same' }),
    });
    let classification: unknown = undefined;
    let key: string | undefined;
    const controller = new GridSourceHeightController<Row>({
        viewport,
        getRowHeight: (): number => 26,
        bounds: { minHeight: 8, maxHeight: 100_000 },
        options: {},
        getFullWidth: (): boolean => classification as boolean,
        getFullWidthHeight: (): number => 120,
        getKey: (): string | undefined => key,
        getOffsets: (): { scrollTop: number; scrollLeft: number } => ({
            scrollTop: 0,
            scrollLeft: 0,
        }),
        writeOffsets: (): void => {},
    });
    const view = {
        model,
        read: (sourceIndex: number): Readonly<DataRowHeightParams<Row>> => ({
            kind: 'data' as const,
            data: { id: 'same' },
            sourceIndex,
            dataVersion: model.getDataVersion(),
        }),
    };
    try {
        assert.throws(() => controller.prepare(view, 2, true, true), /boolean/);
        classification = true;
        assert.throws(() => controller.prepare(view, 2, true, true), /stable IDs/);
        key = 'duplicate';
        assert.throws(() => controller.prepare(view, 2, true, true), /duplicate/i);
        classification = false;
        const candidate = controller.prepare(view, 2, true, true);
        model.invalidate();
        assert.throws(() => candidate.accept!(), /stale/i);
        assert.equal(controller.getFullWidthRows({ first: 0, last: 1 }).size, 0);
    } finally {
        controller.destroy();
    }
});

test('explicit source operands classify loaded uncached rows without publishing and reject stale flags', () => {
    const viewport = new ViewportModel(26);
    viewport.update({ width: 400, height: 100, scrollTop: 0, scrollLeft: 0 });
    const model = new DirectRowModel<Row>({
        getRowCount: (): number => 1000,
        getRow: (index): Row => ({ id: String(index) }),
        getRowId: (row): string => row.id,
    });
    let value: unknown = false;
    const source = new GridSourceHeightController<Row>({
        viewport,
        getRowHeight: (): number => 26,
        bounds: { minHeight: 8, maxHeight: 100_000 },
        options: {},
        getFullWidth: (): boolean => value as boolean,
        getFullWidthHeight: (): number => 26,
        getOffsets: (): { scrollTop: number; scrollLeft: number } => ({
            scrollTop: 0,
            scrollLeft: 0,
        }),
        writeOffsets: (): void => {},
    });
    try {
        source.prepare(
            {
                model,
                read: (rank): Readonly<DataRowHeightParams<Row>> => ({
                    kind: 'data',
                    data: { id: String(rank) },
                    sourceIndex: rank,
                    dataVersion: model.getDataVersion(),
                }),
            },
            1000,
            true,
        ).accept!();
        value = undefined;
        assert.throws(() => source.getCommandFullWidthRow(500), /boolean/);
        value = true;
        assert.equal(source.getCommandFullWidthRow(500)?.data.id, '500');
        assert.equal(source.getFullWidthRows({ first: 500, last: 500 }).size, 0);
        assert.equal(source.hasFullWidthRows(500, 500), true);
        model.invalidate();
        assert.throws(() => source.hasFullWidthRows(0, 0), /unavailable|stale/i);
    } finally {
        source.destroy();
    }
});

test('known client reset also rejects an undefined classifier result', () => {
    const viewport = new ViewportModel(26);
    const controller = new GridRowHeightController<Row>({
        viewport,
        getRowHeight: (): number => 26,
        bounds: { minHeight: 8, maxHeight: 100_000 },
        options: {},
        getFullWidth: (): boolean => undefined as unknown as boolean,
        getFullWidthHeight: (): number => 120,
        getOffsets: (): { scrollTop: number; scrollLeft: number } => ({
            scrollTop: 0,
            scrollLeft: 0,
        }),
        writeOffsets: (): void => {},
    });
    assert.throws(
        () =>
            controller.prepareKnownReset(
                [0],
                () => ({ kind: 'data', data: { id: 'a' }, sourceIndex: 0, dataVersion: 1 }),
                () => 0,
                () => ({ displayIndex: 0 }),
            ),
        /boolean/,
    );
    controller.destroy();
});

for (const Model of [InfiniteRowModel, ServerSideRowModel]) {
    test(`${Model.name} classifies loaded demand without fetching or acknowledging its revision`, async () => {
        let requests = 0;
        const model = new Model<Row>({
            datasource: {
                getRows: async (request): Promise<RemoteRowsResult<Row>> => {
                    requests++;
                    return {
                        startRow: request.startRow,
                        rows: Array.from({ length: 10 }, (_, i) => ({
                            id: String(request.startRow + i),
                        })),
                    };
                },
            },
            initialRowCount: { kind: 'known', count: 1000 },
            blockSize: 10,
            prefetchBlocks: 0,
            getRowId: (row): string => row.id,
        });
        model.setRange({ first: 0, last: 9 });
        for (let i = 0; i < 10; i++) await Promise.resolve();
        verifyLoadedSource(model, () => requests);
        model.destroy();
    });
}

test('WP4 viewport keeps retained measured content across range requests and payload publication', () => {
    const model = new ViewportRowModel<Row>({
        initialRowCount: { kind: 'known', count: 100_000 },
        getRowId: (row): string => row.id,
        datasource: {
            connect: (consumer): ViewportSubscription => ({
                setViewport: (request): void =>
                    consumer.push({
                        generation: request.generation,
                        version: 1,
                        startRow: request.firstRow,
                        rows: Array.from(
                            { length: request.lastRow - request.firstRow + 1 },
                            (_, i) => ({ id: String(request.firstRow + i) }),
                        ),
                    }),
                destroy: (): void => {},
            }),
        },
    });
    const viewport = new ViewportModel(26, 0);
    viewport.update({ width: 400, height: 200, scrollTop: 0, scrollLeft: 0 });
    const controller = new GridSourceHeightController<Row>({
        viewport,
        getRowHeight: (): number => 26,
        bounds: { minHeight: 8, maxHeight: 100_000 },
        options: {},
        getFullWidth: ({ data }): boolean => data.id === '1',
        getFullWidthHeight: (): number => 26,
        getOffsets: (): { scrollTop: number; scrollLeft: number } => ({
            scrollTop: 0,
            scrollLeft: 0,
        }),
        writeOffsets: (): void => {},
    });
    const view = {
        model,
        read: (rank: number): Readonly<DataRowHeightParams<Row>> | undefined => {
            const data = model.getRow(rank);
            return data
                ? { kind: 'data', data, sourceIndex: rank, dataVersion: model.getDataVersion() }
                : undefined;
        },
    };
    try {
        model.setRange({ first: 0, last: 9 });
        model.flushPendingDatasourceChanges();
        controller.prepare(view, 100_000, true).accept!();
        controller.prepareMeasuredValues(new Map([[1, 120]]), 2048).accept!();
        const revision = model.getDataVersion();
        const pending = model.getPendingDatasourceRevision();
        model.setRange({ first: 0, last: 7 });
        assert.equal(
            model.getDataVersion(),
            revision,
            'request generation is not accepted payload',
        );
        assert.equal(controller.getFullWidthRows({ first: 0, last: 7 }).get(1)?.data.id, '1');
        assert.equal(controller.getMeasurementGeometry()!.heightOf(1), 120);
        assert.notEqual(model.getPendingDatasourceRevision(), pending);
        model.flushPendingDatasourceChanges();
        assert.ok(model.getDataVersion() > revision);
        controller.prepare(view, 100_000, true).accept!();
        assert.equal(
            controller.getMeasurementGeometry()!.heightOf(1),
            120,
            'same-master pixels seed its next content measurement',
        );
        controller.prepareMeasuredValues(new Map([[1, 180]]), 2048).accept!();
        assert.equal(
            controller.getMeasurementGeometry()!.heightOf(1),
            180,
            'new content measurements replace the estimate',
        );
        controller.prepare(view, 100_000, true, true).accept!();
        assert.equal(
            controller.getMeasurementGeometry()!.heightOf(1),
            26,
            'explicit reset discards the seed',
        );
        controller.prepareMeasuredValues(new Map([[1, 180]]), 2048).accept!();
        model.invalidate();
        model.setRange({ first: 0, last: 7 });
        model.flushPendingDatasourceChanges();
        controller.prepare(view, 100_000, true).accept!();
        assert.equal(
            controller.getMeasurementGeometry()!.heightOf(1),
            26,
            'query/refresh retires the old owner estimate',
        );
    } finally {
        controller.destroy();
        model.destroy();
    }
});

test('viewport classifies only flushed loaded demand and leaves pending acknowledgement untouched', () => {
    let consumer: Readonly<ViewportConsumer<Row>> | undefined;
    let generation = 0;
    let requests = 0;
    const model = new ViewportRowModel<Row>({
        initialRowCount: { kind: 'known', count: 1000 },
        getRowId: (row): string => row.id,
        datasource: {
            connect: (next): ViewportSubscription => {
                consumer = next;
                return {
                    setViewport: (request): void => {
                        generation = request.generation;
                        requests++;
                    },
                    destroy: (): void => {},
                };
            },
        },
    });
    try {
        model.setRange({ first: 0, last: 9 });
        consumer!.push({
            generation,
            version: 1,
            startRow: 0,
            rows: Array.from({ length: 10 }, (_, i) => ({ id: String(i) })),
        });
        model.flushPendingDatasourceChanges();
        verifyLoadedSource(model, () => requests);
    } finally {
        model.destroy();
    }
});

function verifyLoadedSource(
    model: SourceRowModel<Row> & { getPendingDatasourceRevision(): number | null },
    requests: () => number,
): void {
    const viewport = new ViewportModel(26);
    viewport.update({ width: 400, height: 200, scrollTop: 0, scrollLeft: 0 });
    const called: string[] = [];
    const controller = new GridSourceHeightController<Row>({
        viewport,
        getRowHeight: (): number => 26,
        bounds: { minHeight: 8, maxHeight: 100_000 },
        options: {},
        getFullWidth: (params): boolean => {
            called.push(params.data.id);
            return params.data.id === '1';
        },
        getFullWidthHeight: (): number => 120,
        getOffsets: (): { scrollTop: number; scrollLeft: number } => ({
            scrollTop: 0,
            scrollLeft: 0,
        }),
        writeOffsets: (): void => {},
    });
    const pending = model.getPendingDatasourceRevision();
    const before = requests();
    const view = {
        model,
        read: (rank: number): Readonly<DataRowHeightParams<Row>> | undefined => {
            const data = model.getRow(rank);
            const sourceIndex = model.getSourceIndex(rank);
            return data && sourceIndex !== undefined
                ? { kind: 'data' as const, data, sourceIndex, dataVersion: model.getDataVersion() }
                : undefined;
        },
    };
    try {
        controller.prepare(view, model.getDisplayedRowCount(), true).accept!();
        assert.equal(controller.getFullWidthRows({ first: 0, last: 20 }).get(1)?.data.id, '1');
        assert.deepEqual(
            called,
            Array.from({ length: 10 }, (_, i) => String(i)),
        );
        assert.equal(requests(), before);
        assert.equal(model.getPendingDatasourceRevision(), pending);
        model.invalidate();
        assert.equal(controller.getFullWidthRows({ first: 0, last: 20 }).size, 0);
    } finally {
        controller.destroy();
    }
}

test('source eviction bounds scalar flags and replacement retires its reader and unpublished work', () => {
    const viewport = new ViewportModel(26, 0);
    viewport.update({ width: 400, height: 2600, scrollTop: 0, scrollLeft: 0 });
    let top = 0;
    const model = (): DirectRowModel<Row> =>
        new DirectRowModel<Row>({
            getRowCount: (): number => 100_000,
            getRow: (index): Row => ({ id: String(index) }),
            getRowId: (row): string => row.id,
        });
    const controller = new GridSourceHeightController<Row>({
        viewport,
        getRowHeight: (): number => 26,
        bounds: { minHeight: 8, maxHeight: 100_000 },
        options: {},
        getFullWidth: (): boolean => true,
        getFullWidthHeight: (): number => 26,
        getOffsets: (): { scrollTop: number; scrollLeft: number } => ({
            scrollTop: top,
            scrollLeft: 0,
        }),
        writeOffsets: (): void => {},
    });
    const view = (rows: DirectRowModel<Row>): SourceHeightView<Row> => ({
        model: rows,
        read: (rank: number): Readonly<DataRowHeightParams<Row>> => ({
            kind: 'data' as const,
            data: rows.getRow(rank)!,
            sourceIndex: rank,
            dataVersion: rows.getDataVersion(),
        }),
    });
    const first = view(model());
    try {
        for (let batch = 0; batch < 20; batch++) {
            top = batch * 300 * 26;
            const prepared = controller.prepare(first, 100_000, true);
            prepared.accept?.();
            viewport.setRowGeometry(prepared.geometry);
            prepared.commit(2600);
        }
        assert.equal(controller.getFullWidthRows({ first: 0, last: 10 }).size, 0);
        const flags = Reflect.get(controller, 'fullWidthRows');
        assert.ok(flags instanceof Map && flags.size <= 4096);
        const abandoned = controller.prepare(first, 100_000, true);
        const next = view(model());
        controller.prepare(next, 100_000, false).accept!();
        assert.equal(Reflect.get(controller, 'fullWidthRead'), null);
        assert.equal(controller.getFullWidthRows({ first: 0, last: 10 }).size, 0);
        assert.throws(() => abandoned.accept!(), /stale/i);
        top = 0;
        controller.prepare(next, 100_000, true).accept!();
        next.model.invalidate();
        assert.equal(controller.getFullWidthRows({ first: 0, last: 10 }).size, 0);
    } finally {
        controller.destroy();
    }
});

test('detail descriptors may exceed the pool capacity up to an explicit limit', () => {
    const controller = new GridRowContentController<{ id: string }>(() => 8);
    const rows = (count: number): FullWidthRowDescriptor<{ id: string }>[] =>
        Array.from({ length: count }, (_, i) => ({
            key: `k${i}`,
            address: { rowId: `r${i}` },
            displayIndex: i,
            params: {
                kind: 'data' as const,
                address: { rowId: `r${i}` },
                data: { id: `r${i}` },
                sourceIndex: i,
                dataVersion: 0,
            },
            contentRevision: '0',
            bindingContext: 'ctx',
        }));
    // Full-width rows stay bounded by the pool.
    assert.throws(() => controller.prepareRows(rows(100), 'ctx'), /capacity exceeded/);
    // Detail rows are bounded by the demand capacity, not by the pool: only visible ones mount.
    const prepared = controller.prepareRows(rows(100), 'ctx', 4096);
    prepared.accept();
    assert.equal(controller.getRows().size, 100);
    assert.throws(() => controller.prepareRows(rows(4097), 'ctx', 4096), /capacity exceeded/);
    controller.destroy();
});
