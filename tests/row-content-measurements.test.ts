import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GridRowHeightController } from '../src/grid/GridRowHeightController.ts';
import { GridRowContentController } from '../src/grid/GridRowContentController.ts';
import type {
    FullWidthRowDescriptor,
    MeasuredHeightInput,
} from '../src/grid/GridRowContentController';
import { RowHeightMeasurements } from '../src/rendering/RowHeightMeasurements.ts';
import { ViewportModel } from '../src/rendering/ViewportModel.ts';
import { DirectRowModel } from '../src/model/RowModel.ts';
import type { SourceRowModel } from '../src/model/RowModel';
import { InfiniteRowModel, ServerSideRowModel } from '../src/model/RemoteRowModel.ts';
import { ViewportRowModel } from '../src/model/ViewportRowModel.ts';
import type {
    ViewportConsumer,
    ViewportSubscription,
    RemoteRowsResult,
} from '../src/data/remote/RemoteTypes';
import type { DataRowHeightParams } from '../src/types/layout';
import { bindFullWidthMeasurements } from './fixtures/fullWidthMeasurements.ts';

interface Row {
    id: string;
    height: number;
}
interface FlatHarness {
    heights: GridRowHeightController<Row>;
    viewport: ViewportModel;
    measurements: RowHeightMeasurements;
    inputs: MeasuredHeightInput[];
    setContext(value: string): void;
    destroy(): void;
}
test('batch measurement bounds clamp finite intrinsic values at both configured endpoints', () => {
    const h = flat();
    try {
        const input = h.inputs[0];
        const lower = h.heights.prepareMeasuredHeights(h.measurements, [
            { ...input, measured: 0 },
        ])!;
        lower.accept!();
        h.viewport.setRowGeometry(lower.geometry);
        lower.commit(10);
        assert.equal(lower.geometry.heightOf(0), 8);
        const upper = h.heights.prepareMeasuredHeights(h.measurements, [
            { ...input, geometryRevision: lower.geometry.revision, measured: 100_001 },
        ])!;
        upper.accept!();
        h.viewport.setRowGeometry(upper.geometry);
        upper.commit(10);
        assert.equal(upper.geometry.heightOf(0), 100_000);
        assert.equal(upper.geometry.offsetOf(1), 100_000);
    } finally {
        h.destroy();
    }
});

for (const stable of [false, true]) {
    test(`owned full-width frozen pixels survive layout-only preparation (stable=${stable})`, () => {
        const viewport = new ViewportModel(26);
        viewport.update({ width: 400, height: 100, scrollTop: 0, scrollLeft: 0 });
        const data: Row[] = [
            { id: 'a', height: 26 },
            { id: 'b', height: 26 },
        ];
        const read = (rank: number): DataRowHeightParams<Row> => ({
            kind: 'data',
            data: data[rank],
            sourceIndex: rank,
            dataVersion: 0,
        });
        const owner = {};
        let context = 'layout:1';
        let rows: ReadonlyMap<number, Readonly<FullWidthRowDescriptor<Row>>> = new Map();
        const heights = new GridRowHeightController<Row>({
            viewport,
            getRowHeight: (): number => 26,
            bounds: { minHeight: 8, maxHeight: 100_000 },
            options: {},
            getFullWidth: (): boolean => true,
            getFullWidthHeight: (): number => 26,
            getKey: stable ? (params): string => params.data.id : undefined,
            getContext: (): string => context,
            getContentContext: (): string => 'accepted:1',
            getContentRows: (): typeof rows => rows,
            getOffsets: (): { scrollTop: number; scrollLeft: number } => ({
                scrollTop: 0,
                scrollLeft: 0,
            }),
            writeOffsets: (): void => {},
        });
        const measurements = new RowHeightMeasurements(8, 100_000);
        try {
            const initial = heights.prepare(
                2,
                read,
                undefined,
                undefined,
                undefined,
                undefined,
                owner,
            );
            initial.accept!();
            viewport.setRowGeometry(initial.geometry);
            initial.commit(100);
            const address = stable
                ? { rowId: 'a' }
                : { kind: 'source' as const, sourceIndex: 0, dataEpoch: 'epoch' };
            const descriptor: FullWidthRowDescriptor<Row> = {
                key: 'a',
                address,
                params: { ...read(0), address },
                displayIndex: 0,
                contentRevision: '0',
                bindingContext: 'accepted:1',
            };
            rows = new Map([[0, descriptor]]);
            const input: MeasuredHeightInput = {
                key: 'a',
                address,
                displayIndex: 0,
                context: 'accepted:1',
                mount: measurements.mount('a', {}, initial.geometry.revision),
                measured: 40,
                geometryRevision: initial.geometry.revision,
            };
            const batch = heights.prepareMeasuredHeights(measurements, [input])!;
            batch.accept!();
            viewport.setRowGeometry(batch.geometry);
            batch.commit(100);
            context = 'layout:2';
            const layout = heights.prepare(
                2,
                read,
                undefined,
                undefined,
                undefined,
                undefined,
                owner,
            );
            assert.equal(layout.geometry.heightOf(0), 40);
            layout.accept!();
            viewport.setRowGeometry(layout.geometry);
            layout.commit(100);
            const replacement = heights.prepare(
                2,
                read,
                undefined,
                undefined,
                undefined,
                undefined,
                {},
            );
            assert.equal(replacement.geometry.heightOf(0), 26);
            assert.equal(heights.getOwnedHeightReserveCount(), 1);
            assert.equal(heights.prepareRepair(2)!.geometry.heightOf(0), 40);
            const otherPage = heights.prepare(
                1,
                () => read(1),
                undefined,
                undefined,
                undefined,
                undefined,
                owner,
            );
            otherPage.accept!();
            viewport.setRowGeometry(otherPage.geometry);
            otherPage.commit(100);
            const reset = heights.prepareKnownReset(
                [0],
                read,
                () => undefined,
                (sourceIndex) => ({ kind: 'source', sourceIndex, dataEpoch: 'epoch' }),
            );
            assert.equal(reset.heights.size, 0);
            const returning = heights.prepare(
                1,
                () => read(0),
                undefined,
                undefined,
                undefined,
                undefined,
                owner,
            );
            assert.equal(
                returning.geometry.heightOf(0),
                40,
                'unaccepted off-page invalidation does not publish',
            );
            const acceptedReset = heights.prepare(
                1,
                () => read(1),
                undefined,
                reset.heights,
                reset.fullWidth,
                undefined,
                owner,
                reset.reserveKeys,
            );
            acceptedReset.accept!();
            viewport.setRowGeometry(acceptedReset.geometry);
            acceptedReset.commit(100);
            assert.equal(heights.getOwnedHeightReserveCount(), 0);
            const invalidated = heights.prepare(
                1,
                () => read(0),
                undefined,
                undefined,
                undefined,
                undefined,
                owner,
            );
            assert.equal(
                invalidated.geometry.heightOf(0),
                26,
                'accepted off-page reset invalidates its scalar reserve',
            );
        } finally {
            heights.destroy();
            measurements.destroy();
        }
    });
}

function flat(): FlatHarness {
    const viewport = new ViewportModel(20, 0);
    viewport.update({ width: 400, height: 10, scrollTop: 0, scrollLeft: 0 });
    let context = 'accepted:1';
    const descriptors = new Map<number, FullWidthRowDescriptor<Row>>();
    const data = [10, 30, 20].map((height, i): Row => ({ id: String(i), height }));
    for (const [rank, row] of data.entries())
        descriptors.set(rank, {
            key: `row:${row.id}`,
            address: { rowId: row.id },
            params: {
                kind: 'data',
                data: row,
                address: { rowId: row.id },
                sourceIndex: rank,
                dataVersion: 0,
            },
            displayIndex: rank,
            contentRevision: '0',
            bindingContext: context,
        });
    const heights = new GridRowHeightController<Row>({
        viewport,
        getRowHeight: (): number => 20,
        bounds: { minHeight: 8, maxHeight: 100_000 },
        options: {
            getHeight: (params): number | undefined =>
                params.kind === 'data' ? params.data.height : undefined,
        },
        getKey: (params): string => params.data.id,
        getContext: (): string => context,
        getContentContext: (): string => context,
        getContentRows: (): typeof descriptors => descriptors,
        getOffsets: (): { scrollTop: number; scrollLeft: number } => ({
            scrollTop: 0,
            scrollLeft: 0,
        }),
        writeOffsets: (): void => {},
    });
    const initial = heights.prepare(3, (rank) => descriptors.get(rank)!.params);
    initial.accept!();
    viewport.setRowGeometry(initial.geometry);
    initial.commit(10);
    const measurements = new RowHeightMeasurements(8, 100_000);
    const inputs = [20, 40].map((measured, rank): MeasuredHeightInput => {
        const row = descriptors.get(rank)!;
        return {
            key: row.key,
            address: row.address,
            displayIndex: rank,
            context,
            mount: measurements.mount(row.key, {}, initial.geometry.revision),
            measured,
            geometryRevision: initial.geometry.revision,
        };
    });
    return {
        heights,
        viewport,
        measurements,
        inputs,
        setContext: (value: string): void => {
            context = value;
        },
        destroy: (): void => {
            heights.destroy();
            measurements.destroy();
        },
    };
}

test('causal invalidation is prepared and does not renew quotas when a sibling participant rejects', () => {
    const content = new GridRowContentController<Row>(() => 2);
    const measurements = new RowHeightMeasurements(8, 100, 2);
    const token = content.getCausalEpoch('a', 'content:1')!;
    const mount = measurements.mount('a', token, 1);
    let height = 26;
    for (let i = 0; i < 3; i++) {
        const change = measurements.prepare(mount, height + 2, height, 1)!;
        change.commit();
        height += 2;
    }
    const abandoned = content.prepareMeasurementInvalidation(measurements, new Set(['a']));
    abandoned.assertCanCommit();
    assert.equal(content.getCausalEpoch('a', 'content:1'), token);
    assert.equal(measurements.prepare(mount, 50, height, 1), null);
    const accepted = content.prepareMeasurementInvalidation(measurements, new Set(['a']));
    accepted.accept();
    accepted.accept();
    assert.throws(() => abandoned.assertCanCommit(), /stale/i);
    const next = content.getCausalEpoch('a', 'content:1')!;
    assert.notEqual(next, token);
    const renewed = measurements.mount('a', next, 2);
    assert.ok(measurements.prepare(renewed, 50, height, 2));
    content.destroy();
    measurements.destroy();
});

test('causal metric owners retain bounded scalar identity after bindings retire', () => {
    const content = new GridRowContentController<Row>(() => 2);
    const measurements = new RowHeightMeasurements(8, 100, 2);
    content.getCausalEpoch('a', 'content:1', 4, 'a', 'epoch:1');
    content.getCausalEpoch('b', 'content:1', 8, undefined, 'epoch:1');
    content.getCausalEpoch('unbound', 'content:1');
    const owners = content.getMeasuredOwners();
    assert.deepEqual(owners, [
        { sourceIndex: 4, rowId: 'a', sourceEpoch: 'epoch:1' },
        { sourceIndex: 8, rowId: undefined, sourceEpoch: 'epoch:1' },
    ]);
    Reflect.set(owners[0], 'sourceIndex', 999);
    assert.equal(content.getMeasuredOwners()[0].sourceIndex, 4);
    const change = content.prepareMeasurementInvalidation(measurements, new Set(['a']));
    assert.equal(content.getMeasuredOwners().length, 2);
    change.accept();
    assert.equal(content.getMeasuredOwners().length, 1);
    content.destroy();
    assert.deepEqual(content.getMeasuredOwners(), []);
    measurements.destroy();
});

test('one batch composes two corrections and publishes neither pixels nor quotas before acceptance', () => {
    const h = flat();
    try {
        const original = h.viewport.getRowGeometry(3);
        const batch = h.heights.prepareMeasuredHeights(h.measurements, h.inputs)!;
        assert.equal(h.heights.prepareRepair(3)!.geometry, original);
        assert.deepEqual(
            [0, 1, 2].map((i) => batch.geometry.offsetOf(i)),
            [0, 20, 60],
        );
        assert.equal(batch.geometry.totalHeight, 80);
        batch.assertCanCommit!();
        batch.accept!();
        batch.accept!();
        h.viewport.setRowGeometry(batch.geometry);
        batch.commit(10);
        assert.equal(h.heights.prepareRepair(3)!.geometry.totalHeight, 80);
        for (const input of h.inputs)
            assert.ok(h.measurements.isCurrent(input.mount, batch.geometry.revision));
    } finally {
        h.destroy();
    }
});

test('batch tolerance, clamping and quota accounting use one proposal per live row', () => {
    const h = flat();
    try {
        const first = h.inputs[0];
        assert.equal(
            h.heights.prepareMeasuredHeights(h.measurements, [{ ...first, measured: 10.4 }]),
            null,
        );
        assert.equal(
            h.heights.prepareMeasuredHeights(h.measurements, [{ ...first, measured: 10.5 }]),
            null,
        );
        let revision = first.geometryRevision;
        for (let i = 0; i < 3; i++) {
            const inputs = [
                { ...first, geometryRevision: revision, measured: 20 + i * 10 },
                { ...first, geometryRevision: revision, measured: 30 + i * 10 },
            ];
            const batch = h.heights.prepareMeasuredHeights(h.measurements, inputs)!;
            batch.accept!();
            h.viewport.setRowGeometry(batch.geometry);
            batch.commit(10);
            assert.equal(batch.geometry.heightOf(0), 30 + i * 10);
            revision = batch.geometry.revision;
        }
        assert.equal(
            h.heights.prepareMeasuredHeights(h.measurements, [
                { ...first, geometryRevision: revision, measured: 100 },
            ]),
            null,
        );
        assert.deepEqual(h.measurements.takeDiagnostics(), [first.key]);
    } finally {
        h.destroy();
    }
});

test('a stale live batch leaves every member untouched; retired deliveries cannot replace the current sample', () => {
    const h = flat();
    try {
        const abandoned = h.heights.prepareMeasuredHeights(h.measurements, h.inputs)!;
        h.measurements.unmount(h.inputs[1].mount);
        assert.throws(() => abandoned.accept!(), /stale/i);
        assert.equal(h.heights.prepareRepair(3)!.geometry.totalHeight, 60);
        const old = h.inputs[0];
        const current = {
            ...old,
            mount: h.measurements.mount(old.key, {}, old.geometryRevision),
            measured: 25,
        };
        const next = h.heights.prepareMeasuredHeights(h.measurements, [current, old])!;
        next.accept!();
        assert.equal(next.geometry.heightOf(0), 25);
        h.setContext('replacement');
        assert.equal(h.heights.prepareMeasuredHeights(h.measurements, [current]), null);
    } finally {
        h.destroy();
    }
});

test('causal roster pressure is bounded, does not renew through LRU/remount, and reports once per cohort', () => {
    const content = new GridRowContentController<Row>(() => 2);
    const first = content.getCausalEpoch('first', 'data:1')!;
    for (let i = 1; i < 2048; i++) assert.ok(content.getCausalEpoch(String(i), 'data:1'));
    assert.equal(content.getCausalEpoch('overflow', 'data:1'), null);
    assert.equal(content.getCausalEpoch('overflow-2', 'data:1'), null);
    assert.deepEqual(content.takeDiagnostics(), ['full-width-metadata-pressure']);
    assert.equal(content.getCausalEpoch('first', 'data:1'), first);
    assert.equal(content.getMetadataCounts().causal, 2048);
    assert.deepEqual(content.takeDiagnostics(), []);
    content.invalidateCausalEpochs();
    assert.ok(content.getCausalEpoch('overflow', 'data:2'));
    content.destroy();
    assert.equal(content.getMetadataCounts().causal, 0);
});

test('a source batch reuses accepted identity and pixels without callbacks and preserves reserve metadata', () => {
    const viewport = new ViewportModel(26, 0);
    viewport.update({ width: 400, height: 100, scrollTop: 0, scrollLeft: 0 });
    const model = new DirectRowModel<Row>({
        getRowCount: (): number => 1_000_000,
        getRow: (rank): Row => ({ id: String(rank), height: 26 }),
        getRowId: (row): string => row.id,
    });
    let calls = 0;
    let reads = 0;
    let capacity = 1;
    let descriptors: ReadonlyMap<number, Readonly<FullWidthRowDescriptor<Row>>> = new Map();
    const heights = new GridRowHeightController<Row>({
        viewport,
        getRowHeight: (): number => 26,
        bounds: { minHeight: 8, maxHeight: 100_000 },
        options: {},
        getFullWidth: (): boolean => {
            calls++;
            return true;
        },
        getFullWidthHeight: (): number => 26,
        getMeasurementCapacity: (): number => capacity,
        getContentContext: (): string => 'accepted:1',
        getContentRows: (): typeof descriptors => descriptors,
        getOffsets: (): { scrollTop: number; scrollLeft: number } => ({
            scrollTop: 0,
            scrollLeft: 0,
        }),
        writeOffsets: (): void => {},
    });
    const measurements = new RowHeightMeasurements(8, 100_000);
    try {
        const prepared = heights.prepareSource(
            {
                model,
                read: (rank) => {
                    reads++;
                    return {
                        kind: 'data',
                        data: model.getRow(rank)!,
                        sourceIndex: rank,
                        dataVersion: model.getDataVersion(),
                    };
                },
            },
            1_000_000,
            true,
        );
        prepared.accept!();
        viewport.setRowGeometry(prepared.geometry);
        prepared.commit(100);
        const bindings = bindFullWidthMeasurements(
            heights.getFullWidthRows({ first: 0, last: 3 }),
            prepared.geometry,
            measurements,
            new Map([
                [0, 40],
                [1, 50],
            ]),
        );
        descriptors = bindings.rows;
        const before = [calls, reads];
        assert.throws(
            () => heights.prepareMeasuredHeights(measurements, bindings.inputs),
            /reserve capacity/i,
        );
        assert.equal(heights.getSourceHeightCounts().reserved, 0);
        capacity = 2048;
        const batch = heights.prepareMeasuredHeights(measurements, bindings.inputs)!;
        batch.assertCanCommit!();
        batch.accept!();
        viewport.setRowGeometry(batch.geometry);
        batch.commit(100);
        assert.deepEqual([calls, reads], before);
        assert.equal(batch.geometry.heightOf(0), 40);
        assert.equal(batch.geometry.heightOf(1), 50);
        assert.equal(heights.getFullWidthRows({ first: 0, last: 1 }).size, 2);
        assert.equal(heights.getSourceHeightCounts().reserved, 2);
        for (let i = 0; i < 2; i++) {
            const inputs = bindings.inputs.map((input) => ({
                ...input,
                geometryRevision: viewport.getRowGeometry(1_000_000).revision,
                measured: input.measured + 10 * (i + 1),
            }));
            const next = heights.prepareMeasuredHeights(measurements, inputs)!;
            next.accept!();
            viewport.setRowGeometry(next.geometry);
            next.commit(100);
        }
        assert.equal(
            heights.prepareMeasuredHeights(
                measurements,
                bindings.inputs.map((input) => ({
                    ...input,
                    geometryRevision: viewport.getRowGeometry(1_000_000).revision,
                    measured: 100,
                })),
            ),
            null,
        );
        assert.equal(
            measurements.takeDiagnostics().length,
            2,
            'the rejected reserve candidate spent no quotas',
        );
        const resetCounts = [calls, reads];
        const reset = heights.prepareFullWidthMeasurementReset();
        reset.assertCanCommit?.();
        reset.accept?.();
        viewport.setRowGeometry(reset.geometry);
        reset.commit(100);
        assert.deepEqual([calls, reads], resetCounts);
        assert.equal(reset.geometry.heightOf(0), 26);
        assert.equal(reset.geometry.heightOf(1), 26);
        assert.equal(heights.getSourceHeightCounts().reserved, 0);
        assert.equal(
            measurements.epochCount,
            2,
            'pixel reset does not independently renew causal quotas',
        );
        model.invalidate();
        assert.equal(heights.prepareMeasuredHeights(measurements, bindings.inputs), null);
    } finally {
        heights.destroy();
        measurements.destroy();
    }
});

for (const Model of [InfiniteRowModel, ServerSideRowModel]) {
    test(`${Model.name} numerical corrections do not fetch, invoke callbacks or acknowledge availability`, async () => {
        let requests = 0;
        const model = new Model<Row>({
            initialRowCount: { kind: 'known', count: 1000 },
            blockSize: 10,
            prefetchBlocks: 0,
            getRowId: (row): string => row.id,
            datasource: {
                getRows: async (request): Promise<RemoteRowsResult<Row>> => {
                    requests++;
                    return {
                        startRow: request.startRow,
                        rows: Array.from(
                            { length: 10 },
                            (_, i): Row => ({ id: String(request.startRow + i), height: 26 }),
                        ),
                    };
                },
            },
        });
        try {
            model.setRange({ first: 0, last: 9 });
            for (let i = 0; i < 10; i++) await Promise.resolve();
            verifyAsyncSourceBatch(model, () => requests);
        } finally {
            model.destroy();
        }
    });
}

test('viewport numerical corrections retain the exact pending push revision', () => {
    let consumer: Readonly<ViewportConsumer<Row>> | undefined;
    let generation = 0,
        requests = 0;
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
            rows: Array.from({ length: 10 }, (_, i): Row => ({ id: String(i), height: 26 })),
        });
        model.flushPendingDatasourceChanges();
        verifyAsyncSourceBatch(model, () => requests);
    } finally {
        model.destroy();
    }
});

function verifyAsyncSourceBatch(
    model: SourceRowModel<Row> & { getPendingDatasourceRevision(): number | null },
    requests: () => number,
): void {
    const viewport = new ViewportModel(26, 0);
    viewport.update({ width: 400, height: 100, scrollTop: 0, scrollLeft: 0 });
    let calls = 0;
    let rows: ReadonlyMap<number, Readonly<FullWidthRowDescriptor<Row>>> = new Map();
    const measurements = new RowHeightMeasurements(8, 100_000);
    const heights = new GridRowHeightController<Row>({
        viewport,
        getRowHeight: (): number => 26,
        bounds: { minHeight: 8, maxHeight: 100_000 },
        options: {},
        getFullWidthHeight: (): number => 26,
        getFullWidth: (): boolean => {
            calls++;
            return true;
        },
        getContentRows: (): typeof rows => rows,
        getContentContext: (): string => 'accepted:1',
        getOffsets: (): { scrollTop: number; scrollLeft: number } => ({
            scrollTop: 0,
            scrollLeft: 0,
        }),
        writeOffsets: (): void => {},
    });
    try {
        const prepared = heights.prepareSource(
            {
                model,
                read: (rank): DataRowHeightParams<Row> | undefined => {
                    const data = model.getRow(rank);
                    return (
                        data && {
                            kind: 'data',
                            data,
                            sourceIndex: model.getSourceIndex(rank)!,
                            dataVersion: model.getDataVersion(),
                        }
                    );
                },
            },
            model.getDisplayedRowCount(),
            true,
        );
        prepared.accept!();
        viewport.setRowGeometry(prepared.geometry);
        prepared.commit(100);
        const bindings = bindFullWidthMeasurements(
            heights.getFullWidthRows({ first: 0, last: 9 }),
            prepared.geometry,
            measurements,
            new Map([
                [0, 40],
                [1, 50],
            ]),
        );
        rows = bindings.rows;
        const before = [
            calls,
            requests(),
            model.getDataVersion(),
            model.getMappingVersion(),
            model.getPendingDatasourceRevision(),
        ];
        const batch = heights.prepareMeasuredHeights(measurements, bindings.inputs)!;
        batch.assertCanCommit!();
        batch.accept!();
        viewport.setRowGeometry(batch.geometry);
        batch.commit(100);
        assert.equal(batch.geometry.heightOf(0), 40);
        assert.equal(batch.geometry.heightOf(1), 50);
        assert.deepEqual(
            [
                calls,
                requests(),
                model.getDataVersion(),
                model.getMappingVersion(),
                model.getPendingDatasourceRevision(),
            ],
            before,
        );
    } finally {
        heights.destroy();
        measurements.destroy();
    }
}

test('measurement capacity never drops below the retained causal roster when the viewport shrinks', () => {
    let capacity = 3000;
    const content = new GridRowContentController<Row>(() => capacity);
    for (let i = 0; i < 2500; i++) assert.ok(content.getCausalEpoch(String(i), 'data:1'));
    capacity = 100;
    const measurements = new RowHeightMeasurements(8, 100, 2);
    assert.ok(content.getMeasurementCapacity() >= content.getMetadataCounts().causal);
    measurements.setEpochCapacity(content.getMeasurementCapacity());
    content.destroy();
    measurements.destroy();
});
