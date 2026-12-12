import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GridDetailGeometryController } from '../src/grid/GridDetailGeometryController.ts';
import { GridRowHeightController } from '../src/grid/GridRowHeightController.ts';
import { UniformRowGeometry } from '../src/rendering/RowGeometry.ts';
import { ViewportModel } from '../src/rendering/ViewportModel.ts';

test('WP4 composed anchor owns one native write instead of replaying the base anchor', () => {
    const viewport = new ViewportModel(26, 0);
    viewport.update({ width: 400, height: 20, scrollTop: 0, scrollLeft: 0 });
    let top = 0;
    const writes: number[] = [];
    const services = {
        viewport,
        getOffsets: (): { scrollTop: number; scrollLeft: number } => ({
            scrollTop: top,
            scrollLeft: 0,
        }),
        writeOffsets: (_left: number, next: number): void => {
            top = next;
            writes.push(next);
        },
    };
    const body = new GridRowHeightController<{ id: string; height: number }>({
        ...services,
        getRowHeight: (): number => 26,
        bounds: { minHeight: 8, maxHeight: 1000 },
        options: {
            getHeight: (params): number | undefined =>
                params.kind === 'data' ? params.data.height : undefined,
        },
        getKey: ({ data }): string => data.id,
    });
    const read =
        (firstHeight: number) =>
        (
            rank: number,
        ): {
            kind: 'data';
            data: { id: string; height: number };
            sourceIndex: number;
            dataVersion: number;
        } => ({
            kind: 'data' as const,
            data: { id: String(rank), height: rank ? 26 : firstHeight },
            sourceIndex: rank,
            dataVersion: 0,
        });
    const initial = body.prepare(4, read(26));
    viewport.setRowGeometry(initial.geometry);
    initial.commit(20);
    top = 30;
    const detail = new GridDetailGeometryController({
        ...services,
        estimate: 200,
        min: 8,
        max: 1000,
    });
    const candidate = detail.prepare(body.prepare(4, read(40)), [{ key: 'a', rank: 0 }], 'one', {
        anchor: { rank: 1, detail: false, intra: 4 },
    });
    candidate.accept!();
    viewport.setRowGeometry(candidate.getCommittedGeometry!());
    candidate.commit(20);
    assert.deepEqual(writes, [244]);
    detail.destroy();
    body.destroy();
});

test('WP4 detail pixels prepare atomically and reacquire the committed base', () => {
    const viewport = new ViewportModel(26);
    viewport.update({ width: 400, height: 100, scrollTop: 0, scrollLeft: 0 });
    const controller = new GridDetailGeometryController({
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
    let current = new UniformRowGeometry(3, 26, 0);
    const before = current;
    const calls: boolean[] = [];
    const base = {
        geometry: new UniformRowGeometry(3, 30, 1),
        accept: (): void => {
            current = new UniformRowGeometry(3, 30, 1);
        },
        getCommittedGeometry: (): UniformRowGeometry => current,
        commit: (_height: number, anchor = true): void => {
            calls.push(anchor);
        },
    };
    const candidate = controller.prepare(base, [{ key: 'a', rank: 2 }], 'owner:1', {
        corrections: new Map([['a', 70]]),
        anchor: null,
    });
    assert.equal(current, before);
    assert.equal(candidate.geometry.totalHeight, 160);
    candidate.accept!();
    viewport.setRowGeometry(candidate.getCommittedGeometry!());
    candidate.commit(100);
    assert.equal(controller.getGeometry()!.totalHeight, 160);
    assert.deepEqual(calls, [false]);
    const stale = controller.prepare({ geometry: current, commit: (): void => {} }, [], 'owner:1');
    const next = controller.prepare(
        { geometry: current, commit: (): void => {} },
        [{ key: 'a', rank: 1 }],
        'owner:1',
    );
    next.accept!();
    assert.equal(next.getCommittedGeometry!().heightOf(2), 70);
    assert.throws(() => stale.accept!(), /Stale/);
    assert.throws(
        () =>
            controller.prepare(
                { geometry: current, commit: (): void => {} },
                [
                    { key: 'a', rank: 0 },
                    { key: 'a', rank: 1 },
                ],
                'owner:1',
            ),
        /Duplicate/,
    );
    assert.throws(
        () =>
            controller.prepare({ geometry: current, commit: (): void => {} }, [], 'owner:1', {
                anchor: { rank: NaN, detail: false, intra: 0 },
            }),
        /anchor/i,
    );
    controller.destroy();
});

test('WP4 detail correction cache is bounded and source/reset boundaries discard pixels', () => {
    const viewport = new ViewportModel(26);
    const controller = new GridDetailGeometryController({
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
    const base = { geometry: new UniformRowGeometry(3, 26), commit: (): void => {} };
    const rows = [
        { key: 'a', rank: 0 },
        { key: 'b', rank: 1 },
        { key: 'c', rank: 2 },
    ];
    const first = controller.prepare(base, rows, 'one', {
        corrections: new Map([
            ['a', 40],
            ['b', 50],
            ['c', 60],
        ]),
        capacity: 2,
        mounted: new Set(['c']),
    });
    first.accept!();
    assert.equal(controller.getCachedHeightCount(), 2);
    assert.equal(first.getCommittedGeometry!().heightOf(1), 200);
    assert.equal(first.getCommittedGeometry!().heightOf(5), 60);
    const reset = controller.prepare(base, rows, 'one', { reset: true });
    reset.accept!();
    assert.equal(controller.getCachedHeightCount(), 0);
    const nextOwner = controller.prepare(base, rows, 'two');
    nextOwner.accept!();
    assert.equal(nextOwner.getCommittedGeometry!().heightOf(3), 200);
    controller.destroy();
});

for (const mode of ['before', 'after', 'user-scroll', 'new-owner'] as const) {
    test(`WP4 detail repair anchor ownership (${mode})`, () => {
        const viewport = new ViewportModel(26, 0);
        viewport.update({ width: 400, height: 20, scrollTop: 0, scrollLeft: 0 });
        let top = 0,
            fail = true;
        const controller = new GridDetailGeometryController({
            viewport,
            estimate: 200,
            min: 8,
            max: 1000,
            getOffsets: (): { scrollLeft: number; scrollTop: number } => ({
                scrollLeft: 0,
                scrollTop: top,
            }),
            writeOffsets: (_left, next): void => {
                if (fail && mode !== 'after') throw new Error('native write');
                top = next;
                if (fail) throw new Error('native write');
            },
        });
        const base = { geometry: new UniformRowGeometry(3, 26), commit: (): void => {} };
        const placements = [{ key: 'a', rank: 0 }];
        const first = controller.prepare(base, placements, 'one');
        first.accept!();
        viewport.setRowGeometry(first.getCommittedGeometry!());
        top = 250;
        viewport.update({ width: 400, height: 20, scrollTop: top, scrollLeft: 0 });
        const correction = controller.prepare(base, placements, 'one', {
            corrections: new Map([['a', 100]]),
        });
        correction.accept!();
        viewport.setRowGeometry(correction.getCommittedGeometry!());
        assert.throws(() => correction.commit(20), /native write/);
        fail = false;
        if (mode === 'user-scroll') {
            top = 60;
            viewport.update({ width: 400, height: 20, scrollTop: top, scrollLeft: 0 });
        }
        const repair = controller.prepare(base, placements, mode === 'new-owner' ? 'two' : 'one', {
            repair: true,
        });
        repair.accept!();
        viewport.setRowGeometry(repair.getCommittedGeometry!());
        repair.commit(20);
        assert.equal(top, mode === 'user-scroll' ? 60 : mode === 'new-owner' ? 250 : 150);
        controller.destroy();
    });
}
