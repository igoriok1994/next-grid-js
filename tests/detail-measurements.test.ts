import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GridDetailController } from '../src/grid/GridDetailController.ts';
import { GridDetailGeometryController } from '../src/grid/GridDetailGeometryController.ts';
import { GridDetailRowsController } from '../src/grid/GridDetailRowsController.ts';
import type { DetailProjection } from '../src/grid/GridDetailRowsController';
import { UniformRowGeometry } from '../src/rendering/RowGeometry.ts';
import { ViewportModel } from '../src/rendering/ViewportModel.ts';
import { RowHeightMeasurements } from '../src/rendering/RowHeightMeasurements.ts';

function fixture(): {
    rows: GridDetailRowsController<{ id: string }>;
    state: GridDetailController<{ id: string }>;
    measurements: RowHeightMeasurements;
    projection: DetailProjection<{ id: string }>;
    base: { geometry: UniformRowGeometry; commit: () => void };
    callbacks: () => number;
    remount: () => void;
    input: (measured: number) => {
        key: string;
        address: Readonly<import('../src/types').RealRowAddress>;
        displayIndex: number;
        context: string;
        mount: import('../src/rendering/RowHeightMeasurements').HeightMount;
        measured: number;
        geometryRevision: number;
    };
    destroy: () => void;
} {
    const viewport = new ViewportModel(26, 0);
    viewport.update({ width: 400, height: 1000, scrollTop: 0, scrollLeft: 0 });
    let callbacks = 0;
    const state = new GridDetailController<{ id: string }>(() => {
        callbacks++;
        return true;
    });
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
    const rows = new GridDetailRowsController(state, pixels);
    const params = [0, 1].map((sourceIndex) => ({
        kind: 'data' as const,
        data: { id: String(sourceIndex) },
        sourceIndex,
        dataVersion: 0,
        address: { rowId: String(sourceIndex) },
    }));
    const projection: DetailProjection<{ id: string }> = {
        owner: 'one',
        count: 2,
        read: (rank) => params[rank],
        resolve: (address) =>
            'rowId' in address && params[Number(address.rowId)]
                ? {
                      params: params[Number(address.rowId)],
                      rank: Number(address.rowId),
                      sourceIndex: Number(address.rowId),
                  }
                : undefined,
        address: (value) => ({ rowId: value.data.id }),
        range: () => ({ first: 0, last: 1 }),
        context: () => 'one',
        fingerprint: () => 'one',
        dataVersion: () => 0,
    };
    const base = { geometry: new UniformRowGeometry(2, 40), commit: (): void => {} };
    rows.prepare(base, projection, {}, { version: 1, expanded: [{ rowId: '0' }, { rowId: '1' }] })
        .accept!();
    const measurements = new RowHeightMeasurements(8, 1000);
    const descriptor = rows.getDetailRows().get(0)!;
    const token = {};
    let mount = measurements.mount(descriptor.key, token, rows.getGeometry()!.revision);
    return {
        rows,
        state,
        measurements,
        projection,
        base,
        callbacks: (): number => callbacks,
        remount: (): void => {
            measurements.unmount(mount);
            mount = measurements.mount(descriptor.key, token, rows.getGeometry()!.revision);
        },
        input: (
            measured: number,
        ): {
            key: string;
            address: Readonly<import('../src/types').RealRowAddress>;
            displayIndex: number;
            context: string;
            mount: import('../src/rendering/RowHeightMeasurements').HeightMount;
            measured: number;
            geometryRevision: number;
        } => ({
            key: descriptor.key,
            address: descriptor.address,
            displayIndex: 0,
            context: 'one',
            mount,
            measured,
            geometryRevision: rows.getGeometry()!.revision,
        }),
        destroy: (): void => {
            rows.destroy();
            state.destroy();
            measurements.destroy();
        },
    };
}

test('WP4 measured detail changes only detail pixels and commits no data callbacks', () => {
    const f = fixture();
    try {
        const before = f.rows.getGeometry()!,
            callbacks = f.callbacks();
        const change = f.rows.prepareMeasuredHeights(f.measurements, [f.input(72)])!;
        assert.equal(f.rows.getGeometry(), before);
        assert.equal(change.geometry.heightOf(0), 40);
        assert.equal(change.geometry.heightOf(1), 72);
        assert.equal(change.geometry.heightOf(2), 40);
        assert.equal(change.geometry.heightOf(3), 200);
        change.accept!();
        assert.equal(f.callbacks(), callbacks);
        assert.equal(f.rows.getGeometry()!.totalHeight, 352);
        assert.equal(f.rows.prepareMeasuredHeights(f.measurements, [f.input(72.4)]), null);
    } finally {
        f.destroy();
    }
});

test('WP4 detail measurements preserve causal cap across remount and reject stale inputs', () => {
    const f = fixture();
    try {
        const stale = f.input(333);
        for (const height of [80, 90, 100])
            f.rows.prepareMeasuredHeights(f.measurements, [f.input(height)])!.accept!();
        assert.equal(f.rows.prepareMeasuredHeights(f.measurements, [f.input(110)]), null);
        f.remount();
        assert.equal(f.rows.prepareMeasuredHeights(f.measurements, [f.input(110)]), null);
        assert.equal(f.rows.prepareMeasuredHeights(f.measurements, [stale]), null);
        const descriptor = f.rows.getDetailRows().get(0)!;
        const token = {};
        const mount = f.measurements.mount(descriptor.key, token, f.rows.getGeometry()!.revision);
        assert.equal(
            f.rows.prepareMeasuredHeights(f.measurements, [
                { ...f.input(111), context: 'retired', mount },
            ]),
            null,
        );
        assert.equal(
            f.rows.prepareMeasuredHeights(f.measurements, [
                { ...f.input(111), address: { rowId: 'other' }, mount },
            ]),
            null,
        );
        const reset = f.rows.prepareMeasurementReset(true);
        reset.accept!();
        assert.equal(f.rows.getGeometry()!.heightOf(1), 200);
    } finally {
        f.destroy();
    }
});
