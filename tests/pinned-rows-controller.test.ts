import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GridPinnedRowsController } from '../src/grid/GridPinnedRowsController.ts';
import type { PinnedTotalRow } from '../src/data/hierarchy/PinnedTotalsProjection';

interface Row {
    amount: number;
}
const empty = Object.freeze({
    top: Object.freeze([]),
    bottom: Object.freeze([]),
    excludedRanks: Object.freeze([]),
});
const base = { top: [], bottom: [], totals: false as const, projection: empty };

function grand(): Readonly<PinnedTotalRow<Row>> {
    const key = { mode: 'group', kind: 'grandTotal', columns: ['amount'], path: [] } as const;
    const row: PinnedTotalRow<Row> = {
        kind: 'total',
        rank: 10,
        handle: 10,
        address: { kind: 'pinnedTotal', region: 'top', owner: { kind: 'node', key } },
        node: {
            kind: 'aggregate',
            totalKind: 'grandTotal',
            key,
            nodeId: 'grand',
            displayIndex: 10,
            level: 1,
            parent: null,
            availability: 'loaded',
            revision: 1,
            values: Object.freeze({ amount: 10 }),
        },
    };
    return Object.freeze(row);
}

test('WP5 region participant rejects late heights atomically and guards stale candidates', () => {
    const controller = new GridPinnedRowsController<Row>(26);
    const initial = controller.getSnapshot();
    assert.throws(
        () =>
            controller.prepare({
                ...base,
                top: [{ id: 'same', data: { amount: 1 } }],
                bottom: [{ id: 'same', data: { amount: 2 } }],
                getHeight: (params): number =>
                    params.kind === 'pinned' && params.address.region === 'bottom' ? NaN : 13.5,
            }),
        /bounds/,
    );
    assert.equal(controller.getSnapshot(), initial);
    const data = { amount: 1 };
    const input = [{ id: 'same', data }];
    const first = controller.prepare({ ...base, top: input });
    const stale = controller.prepare({ ...base, bottom: [{ id: 'same', data }] });
    input.splice(0);
    first.accept();
    first.accept();
    assert.equal(controller.getSnapshot().top.rows.length, 1);
    assert.equal(controller.getSnapshot().top.supplied[0].data, data);
    assert.equal(Object.isFrozen(data), false);
    assert.throws(() => stale.accept(), /Stale/);
    assert.deepEqual(controller.getSnapshot().metadata.top, [
        { kind: 'pinned', region: 'top', id: 'same' },
    ]);
    const pending = controller.prepare({ ...base, top: first.snapshot.top.supplied });
    controller.destroy();
    assert.throws(() => pending.accept(), /destroyed/);
});

test('WP5 height-only region preparation preserves data, metadata and borrowed supplied rows', () => {
    const controller = new GridPinnedRowsController<Row>(26);
    const data = { amount: 1 };
    const first = controller.prepare({
        ...base,
        top: [{ id: 'same', data }],
        bottom: [{ id: 'same', data }],
    });
    first.accept();
    const before = controller.getSnapshot();
    const heights = controller.prepare({
        ...base,
        top: before.top.supplied,
        bottom: before.bottom.supplied,
        getHeight: (params): number => {
            assert.equal(params.kind, 'pinned');
            assert.equal('sourceIndex' in params, false);
            assert.equal('displayIndex' in params, false);
            return 13.5;
        },
    });
    assert.equal(heights.dataChanged, false);
    heights.accept();
    const after = controller.getSnapshot();
    assert.equal(after.top.dataVersion, before.top.dataVersion);
    assert.equal(after.top.rows, before.top.rows);
    assert.equal(after.metadata, before.metadata);
    assert.equal(after.top.geometry.heightOf(0), 13.5);
    const retained = controller.prepareRetained();
    retained.accept();
    assert.equal(controller.getSnapshot(), after);
    assert.equal(retained.dataChanged, false);
    assert.notEqual(after.metadata.top[0], after.metadata.bottom[0]);
    const clear = controller.prepare(base);
    clear.accept();
    assert.equal(controller.getSnapshot().totals, false);
    assert.equal(controller.getSnapshot().metadata.revision, before.metadata.revision + 1);
});

test('WP5 effective cap is shared with synthetic totals and clear disables projection', () => {
    const controller = new GridPinnedRowsController<Row>(26);
    const total = grand();
    const projection = { top: [total], bottom: [], excludedRanks: [10] };
    const totals = { grand: 'top', placement: 'move' } as const;
    const rows = Array.from({ length: 100 }, (_, index) => ({
        id: String(index),
        data: { amount: index },
    }));
    let heightCalls = 0;
    const getHeight = (): number => {
        heightCalls++;
        return 13.5;
    };
    assert.throws(
        () => controller.prepare({ ...base, top: rows, totals, projection, getHeight }),
        /100/,
    );
    assert.equal(heightCalls, 0);
    const accepted = controller.prepare({
        ...base,
        top: rows.slice(1),
        totals,
        projection,
        getHeight: (params): number => {
            if (params.kind === 'synthetic') {
                assert.equal('data' in params, false);
                assert.equal(params.region?.region, 'top');
                return 47.5;
            }
            return 13.5;
        },
    });
    accepted.accept();
    assert.equal(controller.getSnapshot().top.rows.length, 100);
    assert.equal(controller.getSnapshot().top.geometry.heightOf(99), 47.5);
    controller.prepare({ ...base, projection }).accept();
    assert.equal(controller.getSnapshot().top.rows.length, 0);
    assert.equal(controller.getSnapshot().totals, false);
});

test('WP5 replacement and reentrant preparation cannot overwrite accepted region state', () => {
    const controller = new GridPinnedRowsController<Row>(26);
    controller.prepare({ ...base, top: [{ id: 'a', data: { amount: 1 } }] }).accept();
    const before = controller.getSnapshot();
    const replacement = controller.prepare({ ...base, top: [{ id: 'a', data: { amount: 2 } }] });
    assert.equal(replacement.dataChanged, true);
    replacement.accept();
    assert.equal(controller.getSnapshot().metadata.revision, before.metadata.revision + 1);
    const inner = controller.prepare(base);
    assert.throws(
        () =>
            controller.prepare({
                ...base,
                top: [{ id: 'outer', data: { amount: 3 } }],
                getHeight: (): number => {
                    inner.accept();
                    return 13.5;
                },
            }),
        /Stale|invalidated/,
    );
    assert.equal(controller.getSnapshot().top.rows.length, 0);
});
