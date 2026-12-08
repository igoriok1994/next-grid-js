import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GridDetailController } from '../src/grid/GridDetailController.ts';
import { GridDetailGeometryController } from '../src/grid/GridDetailGeometryController.ts';
import { GridDetailRowsController } from '../src/grid/GridDetailRowsController.ts';
import { createDetailProjection } from '../src/grid/GridDetailProjection.ts';
import { ClientSideRowModel, DirectRowModel } from '../src/model/RowModel.ts';
import { RowIdentityModel } from '../src/model/RowIdentityModel.ts';
import { UniformRowGeometry } from '../src/rendering/RowGeometry.ts';
import { ViewportModel } from '../src/rendering/ViewportModel.ts';
import { ColumnModel } from '../src/model/ColumnModel.ts';
import { GridStateModel } from '../src/grid/GridStateModel.ts';
import { GridCommandPipeline } from '../src/grid/GridCommandPipeline.ts';
import { GridEventService } from '../src/grid/GridEventService.ts';
import { ValueService } from '../src/model/ValueService.ts';
import type { DetailState } from '../src/types/layout';
import { normalizeHierarchyOptions } from '../src/data/hierarchy/HierarchyNormalization.ts';
import { GROUPING_FEATURE } from './fixtures/groupingFeature.ts';

interface Row {
    id: string;
}
const processing = new GridStateModel(undefined, () => true).getSnapshot();
const columns = new ColumnModel<Row>([{ key: 'id' }]);

test('WP4 detail projection validates source identity before master callbacks', () => {
    let reads = 0,
        callbacks = 0;
    const rows = new DirectRowModel<Row>({
        getRowCount: (): number => 1_000_000,
        getRow: (index): { id: string } => {
            reads++;
            return { id: String(index) };
        },
    });
    const identity = new RowIdentityModel(rows, null);
    const viewport = new ViewportModel(26, 0);
    viewport.update({ width: 400, height: 52, scrollTop: 0, scrollLeft: 0 });
    const state = new GridDetailController<Row>(() => {
        callbacks++;
        return true;
    });
    const owner = new GridDetailRowsController(
        state,
        new GridDetailGeometryController({
            viewport,
            estimate: 200,
            min: 8,
            max: 1000,
            getOffsets: (): { scrollTop: number; scrollLeft: number } => ({
                scrollTop: 0,
                scrollLeft: 0,
            }),
            writeOffsets: (): void => {},
        }),
    );
    const projection = createDetailProjection({
        candidate: {
            state: processing,
            layout: columns.getLayoutSnapshot(),
            rowCount: 1_000_000,
            totalRowCount: 1_000_000,
            sourceRowCount: 1_000_000,
        },
        rows,
        acceptedRows: rows,
        owner: 'one',
        viewport,
        identity: () => identity,
        key: () => undefined,
        context: () => 'one',
        fingerprint: () => 'one',
    });
    assert.throws(
        () =>
            owner.prepare(
                { geometry: new UniformRowGeometry(1_000_000, 26), commit: () => {} },
                projection,
            ),
        /stable identity/i,
    );
    assert.equal(callbacks, 0);
    assert.ok(reads <= 1);
    owner.destroy();
    state.destroy();
    identity.destroy();
});

test('WP4 detail publication does not invoke application identity after preparation', () => {
    const rows = new ClientSideRowModel<Row>([{ id: 'a' }, { id: 'b' }]);
    const oldRows = new ClientSideRowModel<Row>([]);
    const identity = new RowIdentityModel(oldRows, null);
    const viewport = new ViewportModel(26, 0);
    viewport.update({ width: 400, height: 52, scrollTop: 0, scrollLeft: 0 });
    const state = new GridDetailController<Row>(() => true);
    const owner = new GridDetailRowsController(
        state,
        new GridDetailGeometryController({
            viewport,
            estimate: 200,
            min: 8,
            max: 1000,
            getOffsets: (): { scrollTop: number; scrollLeft: number } => ({
                scrollTop: 0,
                scrollLeft: 0,
            }),
            writeOffsets: (): void => {},
        }),
    );
    let published = false;
    const projection = createDetailProjection({
        candidate: {
            state: processing,
            layout: columns.getLayoutSnapshot(),
            rowCount: 2,
            totalRowCount: 2,
            sourceRowCount: 2,
        },
        rows,
        acceptedRows: oldRows,
        owner: 'one',
        viewport,
        identity: () => identity,
        key: (params) => {
            assert.equal(published, false, 'callback after logical publication');
            return params.data.id;
        },
        context: () => 'one',
        fingerprint: () => 'one',
    });
    const base = { geometry: new UniformRowGeometry(2, 26), commit: (): void => {} };
    const candidate = owner.prepare(
        base,
        projection,
        {},
        { version: 1, expanded: [{ rowId: 'b' }] },
    );
    assert.equal(state.getState().expanded.length, 0);
    published = true;
    candidate.accept!();
    assert.equal(candidate.getCommittedGeometry!().slotCount, 3);
    assert.deepEqual(owner.getDetailRows().get(1)?.address, { rowId: 'b' });
    assert.equal(state.getState().expanded.length, 1);
    owner.destroy();
    state.destroy();
    identity.destroy();
});

test('WP4 detail restore rejects unknown and malformed state without publication', () => {
    const rows = new ClientSideRowModel<Row>([{ id: 'a' }]);
    const identity = new RowIdentityModel(rows, { kind: 'key', keys: ['id'] });
    identity.prepareClient();
    const viewport = new ViewportModel(26, 0);
    viewport.update({ width: 400, height: 52, scrollTop: 0, scrollLeft: 0 });
    const state = new GridDetailController<Row>(() => true);
    const owner = new GridDetailRowsController(
        state,
        new GridDetailGeometryController({
            viewport,
            estimate: 200,
            min: 8,
            max: 1000,
            getOffsets: (): { scrollTop: number; scrollLeft: number } => ({
                scrollTop: 0,
                scrollLeft: 0,
            }),
            writeOffsets: (): void => {},
        }),
    );
    const projection = createDetailProjection({
        candidate: {
            state: processing,
            layout: columns.getLayoutSnapshot(),
            rowCount: 1,
            totalRowCount: 1,
            sourceRowCount: 1,
        },
        rows,
        acceptedRows: rows,
        owner: 'one',
        viewport,
        identity: () => identity,
        key: () => undefined,
        context: () => 'one',
        fingerprint: () => 'one',
    });
    const base = { geometry: new UniformRowGeometry(1, 26), commit: (): void => {} };
    assert.throws(
        () => owner.prepare(base, projection, {}, { version: 2, expanded: [] } as never),
        /detail state/i,
    );
    assert.throws(
        () => owner.prepare(base, projection, {}, { version: 1, expanded: [{ rowId: 'missing' }] }),
        /master/i,
    );
    assert.equal(state.getState().expanded.length, 0);
    assert.equal(owner.getGeometry(), null);
    owner.destroy();
    state.destroy();
    identity.destroy();
});

function pipelineHarness(
    initialDetails?: Readonly<DetailState>,
    stable = true,
    grouped = false,
): {
    pipeline: GridCommandPipeline<Row>;
    owner: GridDetailRowsController<Row>;
    detail: GridDetailController<Row>;
    events: GridEventService;
    columns: ColumnModel<Row>;
    failBinding: () => void;
    destroy: () => void;
} {
    const rows = new ClientSideRowModel<Row>([{ id: 'a' }, { id: 'b' }]);
    const config = stable
        ? { kind: 'getter' as const, getRowId: (row: Row): string => row.id, sourceProvided: false }
        : null;
    const identity = new RowIdentityModel(rows, config);
    const viewport = new ViewportModel(26, 0);
    viewport.update({ width: 400, height: 52, scrollTop: 0, scrollLeft: 0 });
    const detail = new GridDetailController<Row>(() => true);
    const pixels = new GridDetailGeometryController({
        viewport,
        estimate: 200,
        min: 8,
        max: 1000,
        getOffsets: (): { scrollTop: number; scrollLeft: number } => ({
            scrollTop: 0,
            scrollLeft: 0,
        }),
        writeOffsets: (): void => {},
    });
    const owner = new GridDetailRowsController(detail, pixels);
    const events = new GridEventService();
    const columns = new ColumnModel<Row>([{ key: 'id' }]);
    const hierarchy = grouped
        ? normalizeHierarchyOptions(
              { rowGrouping: { columns: ['id'] }, defaultExpandedDepth: 'all' },
              columns,
              'client',
              config,
          )
        : undefined;
    let failBinding = false;
    const pipeline: GridCommandPipeline<Row> = new GridCommandPipeline({
        grouping: GROUPING_FEATURE,
        rowModel: rows,
        identityModel: identity,
        rowIdentity: config,
        columnModel: columns,
        stateModel: new GridStateModel(undefined, () => true),
        valueService: new ValueService<Row>(),
        eventService: events,
        initialDetails,
        hierarchy: hierarchy?.mode === 'flat' ? undefined : hierarchy,
        rowHeights: grouped ? { estimate: 26, minHeight: 8, maxHeight: 1000 } : undefined,
        hooks: {
            prepareRowHeights: true,
            detailEnabled: true,
            getDetailState: (): Readonly<DetailState> => detail.getState(),
            preparePresentation: (
                candidate,
            ): (() => void) & {
                detailChange:
                    | import('../src/grid/GridDetailController').PreparedDetailChange
                    | null;
            } => {
                const model = candidate.heightRows ?? rows;
                const projection = createDetailProjection({
                    candidate,
                    rows: model,
                    acceptedRows: pipeline.getRowModel(),
                    owner: 'one',
                    viewport,
                    identity: () => pipeline.getIdentityModel(),
                    key: (params) => (stable ? params.data.id : undefined),
                    context: () => 'one',
                    fingerprint: () => 'one',
                });
                const prepared = owner.prepare(
                    { geometry: new UniformRowGeometry(candidate.rowCount, 26), commit: () => {} },
                    projection,
                    {},
                    candidate.detailState,
                );
                return Object.assign(
                    () => {
                        prepared.accept!();
                        if (failBinding) throw new Error('binding failure');
                    },
                    { detailChange: prepared.detailChange },
                );
            },
            resetScrollTop: (): void => {},
            scheduleRender: (): void => {},
            updatePresentation: (): void => {},
            onPresentationFailure: (): void => {},
        },
    });
    pipeline.initialize();
    return {
        pipeline,
        owner,
        detail,
        events,
        columns,
        failBinding: (): void => {
            failBinding = true;
        },
        destroy: (): void => {
            pipeline.destroy();
            owner.destroy();
            detail.destroy();
        },
    };
}

test('WP4 constructor and mixed restore commit detail state before events without replay', () => {
    const harness = pipelineHarness({ version: 1, expanded: [{ rowId: 'a' }] });
    const { pipeline, detail, events, columns } = harness;
    try {
        assert.equal(detail.getState().expanded.length, 1);
        const trace: string[] = [];
        for (const type of ['detailChanged', 'stateChanged', 'modelUpdated'] as const)
            events.addEventListener(type, () => trace.push(type));
        const widths = columns
            .getColumnState()
            .columns.map((column) => ({ ...column, width: 240 }));
        pipeline.applyStatePatch(
            {
                version: 5,
                columns: { version: 1, columns: widths },
                details: { version: 1, expanded: [{ rowId: 'b' }] },
            },
            'stateRestore',
        );
        assert.deepEqual(trace, ['detailChanged', 'stateChanged', 'modelUpdated']);
        assert.deepEqual(pipeline.getState().details.expanded, [{ rowId: 'b' }]);
        const before = pipeline.getState(),
            versions = pipeline.getVersions();
        trace.length = 0;
        assert.throws(
            () =>
                pipeline.applyStatePatch(
                    {
                        version: 5,
                        columns: {
                            version: 1,
                            columns: widths.map((column) => ({ ...column, width: 360 })),
                        },
                        details: { version: 1, expanded: [{ rowId: 'a' }, { rowId: 'missing' }] },
                    },
                    'stateRestore',
                ),
            /master/,
        );
        assert.deepEqual(pipeline.getState(), before);
        assert.deepEqual(pipeline.getVersions(), versions);
        assert.deepEqual(trace, []);
        harness.failBinding();
        pipeline.applyStatePatch(
            { version: 5, details: { version: 1, expanded: [] } },
            'stateRestore',
        );
        assert.deepEqual(trace, ['detailChanged', 'stateChanged', 'modelUpdated']);
        assert.deepEqual(pipeline.getState().details.expanded, []);
    } finally {
        harness.destroy();
    }
});

test('WP4 no-ID refresh and replacement publish the future source epoch', () => {
    const f = pipelineHarness(undefined, false);
    try {
        const epoch = f.pipeline.getIdentityModel().getDataEpoch();
        f.pipeline.applyStatePatch(
            {
                version: 5,
                details: {
                    version: 1,
                    expanded: [{ kind: 'source', sourceIndex: 0, dataEpoch: epoch }],
                },
            },
            'stateRestore',
        );
        assert.equal(f.pipeline.getState().details.expanded.length, 1);
        f.pipeline.refreshRows();
        assert.notEqual(f.pipeline.getIdentityModel().getDataEpoch(), epoch);
        assert.deepEqual(f.pipeline.getState().details.expanded, []);
        for (const params of f.owner.getMasterRows().values())
            assert.equal(
                'dataEpoch' in params.address && params.address.dataEpoch,
                f.pipeline.getIdentityModel().getDataEpoch(),
            );
        const next = f.pipeline.getIdentityModel().getDataEpoch();
        f.pipeline.applyStatePatch(
            {
                version: 5,
                details: {
                    version: 1,
                    expanded: [{ kind: 'source', sourceIndex: 0, dataEpoch: next }],
                },
            },
            'stateRestore',
        );
        f.pipeline.setRowData([{ id: 'c' }]);
        assert.deepEqual(f.pipeline.getState().details.expanded, []);
        for (const params of f.owner.getMasterRows().values())
            assert.equal(
                'dataEpoch' in params.address && params.address.dataEpoch,
                f.pipeline.getIdentityModel().getDataEpoch(),
            );
    } finally {
        f.destroy();
    }
});

test('WP4 hierarchy detail-only restore survives both no-op guards', () => {
    const f = pipelineHarness({ version: 1, expanded: [{ rowId: 'a' }] }, true, true);
    try {
        const saved = f.pipeline.getState();
        assert.equal(saved.details.expanded.length, 1);
        f.pipeline.applyStatePatch(
            { version: 5, details: { version: 1, expanded: [] } },
            'stateRestore',
        );
        assert.equal(f.pipeline.getState().details.expanded.length, 0);
        const version = f.pipeline.getVersions().modelVersion;
        f.pipeline.applyStatePatch(saved, 'stateRestore');
        assert.equal(f.pipeline.getState().details.expanded.length, 1);
        assert.equal(f.pipeline.getVersions().modelVersion, version + 1);
    } finally {
        f.destroy();
    }
});

test('WP4 steady detail demand classifies only the new bounded range', () => {
    const data = Array.from({ length: 100 }, (_, sourceIndex) => ({
        kind: 'data' as const,
        data: { id: String(sourceIndex) },
        sourceIndex,
        dataVersion: 0,
        address: { rowId: String(sourceIndex) },
    }));
    const viewport = new ViewportModel(26, 0);
    let callbacks = 0;
    const state = new GridDetailController<Row>(() => {
        callbacks++;
        return true;
    });
    const owner = new GridDetailRowsController(
        state,
        new GridDetailGeometryController({
            viewport,
            estimate: 200,
            min: 8,
            max: 1000,
            getOffsets: (): { scrollTop: number; scrollLeft: number } => ({
                scrollTop: 0,
                scrollLeft: 0,
            }),
            writeOffsets: (): void => {},
        }),
    );
    let range = { first: 0, last: 1 };
    const projection = {
        owner: 'one',
        count: 100,
        read: (
            rank: number,
        ): {
            kind: 'data';
            data: { id: string };
            sourceIndex: number;
            dataVersion: number;
            address: { rowId: string };
        } => data[rank],
        resolve: (
            address: import('../src/types/layout').RealRowAddress,
        ):
            | {
                  params: {
                      kind: 'data';
                      data: { id: string };
                      sourceIndex: number;
                      dataVersion: number;
                      address: { rowId: string };
                  };
                  sourceIndex: number;
                  rank: number;
              }
            | undefined =>
            'rowId' in address
                ? {
                      params: data[Number(address.rowId)],
                      sourceIndex: Number(address.rowId),
                      rank: Number(address.rowId),
                  }
                : undefined,
        address: (
            params: Readonly<import('../src/types/layout').RealRowParams<Row>>,
        ): { rowId: string } => ({
            rowId: params.data.id,
        }),
        range: (): { first: number; last: number } => range,
        context: (): string => 'one',
        fingerprint: (): string => 'one',
        dataVersion: (): number => 0,
    };
    const base = { geometry: new UniformRowGeometry(100, 26), commit: (): void => {} };
    owner.prepare(
        base,
        projection,
        {},
        { version: 1, expanded: data.map((params) => params.address) },
    ).accept!();
    const before = owner.getGeometry();
    callbacks = 0;
    range = { first: 90, last: 91 };
    owner.prepare(base, projection).accept!();
    assert.equal(callbacks, 2);
    assert.equal(owner.getGeometry(), before);
    assert.equal(owner.getDetailRows().size, 2);
    const retained = owner.getDetailRows().get(91)!.params.data;
    callbacks = 0;
    range = { first: 91, last: 92 };
    owner.prepare(base, projection).accept!();
    assert.equal(callbacks, 1);
    assert.equal(owner.getDetailRows().get(91)!.params.data, retained);
    owner.destroy();
    state.destroy();
});

function demandProjection(
    rows: ClientSideRowModel<Row> | DirectRowModel<Row>,
    count: number,
): {
    projection: ReturnType<typeof createDetailProjection<Row>>;
    viewport: ViewportModel;
    geometry: UniformRowGeometry;
} {
    const identity = new RowIdentityModel(rows, null);
    const viewport = new ViewportModel(26, 0);
    viewport.update({ width: 400, height: 52, scrollTop: 0, scrollLeft: 0 });
    const projection = createDetailProjection({
        candidate: {
            state: processing,
            layout: columns.getLayoutSnapshot(),
            rowCount: count,
            totalRowCount: count,
            sourceRowCount: count,
        },
        rows,
        acceptedRows: rows,
        owner: 'one',
        viewport,
        identity: () => identity,
        key: (params) => params.data.id,
        context: () => 'one',
        fingerprint: () => 'one',
    });
    return { projection, viewport, geometry: new UniformRowGeometry(count, 26) };
}

test('detail demand range leaves a margin for in-memory rows so steady scrolling is not a demand per step', () => {
    const count = 5000;
    const rows = new ClientSideRowModel<Row>(
        Array.from({ length: count }, (_, i) => ({ id: `r${i}` })),
    );
    const { projection, viewport, geometry } = demandProjection(rows, count);
    const top = projection.range(geometry);
    assert.equal(top.first, 0);
    assert.ok(top.last >= 256, `margin below the viewport, got ${top.last}`);
    assert.ok(top.last - top.first + 1 <= 4096);
    // Half a viewport of scrolling, in either direction, stays inside the accepted range.
    viewport.update({ width: 400, height: 52, scrollTop: 26 * 2000, scrollLeft: 0 });
    const middle = projection.range(geometry);
    assert.ok(middle.first <= 2000 - 256 && middle.last >= 2000 + 256);
    viewport.update({ width: 400, height: 52, scrollTop: 26 * 2015, scrollLeft: 0 });
    const exact = viewport.getRowRange(count, geometry);
    assert.ok(exact.first >= middle.first && exact.last <= middle.last);
    // The clamp never leaves the row space.
    viewport.update({ width: 400, height: 52, scrollTop: 26 * (count - 2), scrollLeft: 0 });
    const bottom = projection.range(geometry);
    assert.equal(bottom.last, count - 1);
});

test('detail demand range stays exact for rows that may load from a source', () => {
    const count = 5000;
    const rows = new DirectRowModel<Row>({
        getRowCount: (): number => count,
        getRow: (index): Row => ({ id: String(index) }),
    });
    const { projection, viewport, geometry } = demandProjection(rows, count);
    assert.deepEqual(projection.range(geometry), viewport.getRowRange(count, geometry));
});

test('detail demand stays accepted across ordinary scrolling and is bounded when it runs', () => {
    const count = 5000;
    const rows = new ClientSideRowModel<Row>(
        Array.from({ length: count }, (_, i) => ({ id: `r${i}` })),
    );
    const identity = new RowIdentityModel(rows, null);
    const viewport = new ViewportModel(26, 8);
    viewport.update({ width: 400, height: 780, scrollTop: 0, scrollLeft: 0 });
    let callbacks = 0;
    const state = new GridDetailController<Row>(() => {
        callbacks++;
        return false;
    });
    const owner = new GridDetailRowsController(
        state,
        new GridDetailGeometryController({
            viewport,
            estimate: 200,
            min: 8,
            max: 1000,
            getOffsets: (): { scrollTop: number; scrollLeft: number } => ({
                scrollTop: 0,
                scrollLeft: 0,
            }),
            writeOffsets: (): void => {},
        }),
    );
    const geometry = new UniformRowGeometry(count, 26);
    const make = (): ReturnType<typeof createDetailProjection<Row>> =>
        createDetailProjection({
            candidate: {
                state: processing,
                layout: columns.getLayoutSnapshot(),
                rowCount: count,
                totalRowCount: count,
                sourceRowCount: count,
            },
            rows,
            acceptedRows: rows,
            owner: 'one',
            viewport,
            identity: () => identity,
            key: (params) => params.data.id,
            context: () => 'one',
            fingerprint: () => 'one',
        });
    owner.prepare({ geometry, commit: (): void => {} }, make()).accept!();
    const scrollTo = (row: number): void =>
        viewport.update({ width: 400, height: 780, scrollTop: row * 26, scrollLeft: 0 });
    // Half-viewport steps (about 15 rows) for 20 frames never demand another detail pass.
    for (let step = 1; step <= 20; step++) {
        scrollTo(step * 15);
        assert.equal(
            owner.needsDemand('one', viewport.getRowRange(count, geometry)),
            false,
            `step ${step}`,
        );
    }
    // A jump beyond the margin demands one pass, and that pass reads a bounded number of rows.
    scrollTo(3000);
    assert.equal(owner.needsDemand('one', viewport.getRowRange(count, geometry)), true);
    callbacks = 0;
    owner.prepare({ geometry, commit: (): void => {} }, make()).accept!();
    assert.ok(callbacks > 0 && callbacks <= 1100, `master callbacks ${callbacks}`);
    assert.equal(owner.needsDemand('one', viewport.getRowRange(count, geometry)), false);
    // A changed fingerprint always demands, whatever the range.
    assert.equal(owner.needsDemand('two', viewport.getRowRange(count, geometry)), true);
    owner.destroy();
    state.destroy();
    identity.destroy();
});

test('detail demand range clamps for tiny and empty row sets', () => {
    for (const count of [0, 1, 3]) {
        const rows = new ClientSideRowModel<Row>(
            Array.from({ length: count }, (_, i) => ({ id: `r${i}` })),
        );
        const { projection, viewport, geometry } = demandProjection(rows, count);
        const range = projection.range(geometry);
        const visible = viewport.getRowRange(count, geometry);
        if (count === 0) assert.deepEqual(range, visible);
        else {
            assert.ok(range.first <= visible.first && range.last >= visible.last, `count ${count}`);
            assert.deepEqual(range, { first: 0, last: count - 1 });
        }
        assert.ok(range.last <= count - 1 && range.first >= 0);
    }
});
