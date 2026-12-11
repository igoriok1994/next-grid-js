import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { GridRowHeightController } from '../src/grid/GridRowHeightController.ts';
import { RowHeightIndex } from '../src/model/RowHeightIndex.ts';
import { ViewportModel } from '../src/rendering/ViewportModel.ts';
import { RowHeightMeasurements } from '../src/rendering/RowHeightMeasurements.ts';

interface Row {
    readonly id: number;
    readonly height: number;
}

test('measurement identity and source context reject old bindings even when pixel revision is unchanged', () => {
    let context = 'source:1';
    const h = harness(16_000_000, () => context);
    const measurements = new RowHeightMeasurements(8, 100);
    const geometry = h.viewport.getRowGeometry(4);
    const mount = measurements.mount('first', {}, geometry.revision);
    const binding = { key: 1, context };
    h.apply([2, 1, 3, 4].map((id) => ({ id, height: 20 })));
    assert.equal(h.viewport.getRowGeometry(4).revision, geometry.revision);
    assert.equal(
        h.controller.prepareMeasuredHeight(measurements, mount, 0, 30, geometry.revision, binding),
        null,
    );
    context = 'source:2';
    h.apply([1, 2, 3, 4].map((id) => ({ id, height: 20 })));
    assert.equal(
        h.controller.prepareMeasuredHeight(measurements, mount, 0, 30, geometry.revision, binding),
        null,
    );
    measurements.destroy();
    h.controller.destroy();
});

test('measured pixel publication shares the anchor/repair participant and consumes quota only at acceptance', () => {
    const h = harness();
    h.scroll(25);
    const measurements = new RowHeightMeasurements(8, 100);
    const epoch = {};
    const geometry = h.viewport.getRowGeometry(4);
    const mount = measurements.mount('first', epoch, geometry.revision);
    const first = h.controller.prepareMeasuredHeight(
        measurements,
        mount,
        0,
        30,
        geometry.revision,
        { key: 1 },
    )!;
    assert.equal(h.viewport.getRowGeometry(4), geometry);
    assert.equal(first.geometry.heightOf(0), 30);
    measurements.unmount(mount);
    assert.throws(() => first.accept!(), /Stale/);
    assert.equal(h.controller.prepareRepair(4)!.geometry, geometry);
    const renewed = measurements.mount('first', epoch, geometry.revision);
    const change = h.controller.prepareMeasuredHeight(
        measurements,
        renewed,
        0,
        30,
        geometry.revision,
        { key: 1 },
    )!;
    change.accept!();
    h.viewport.setRowGeometry(change.geometry);
    h.failWrite();
    assert.throws(() => change.commit(20), /native write failed/);
    const repair = h.controller.prepareRepair(4)!;
    repair.commit(20);
    assert.equal(h.top(), 35);
    assert.equal(repair.geometry.heightOf(0), 30);
    assert.equal(
        h.controller.prepareMeasuredHeight(measurements, renewed, 0, 40, geometry.revision, {
            key: 1,
        }),
        null,
        'stale geometry observation is ignored',
    );
    for (const height of [40, 50]) {
        const current = h.viewport.getRowGeometry(4);
        const mount = measurements.mount('first', epoch, current.revision);
        const next = h.controller.prepareMeasuredHeight(
            measurements,
            mount,
            0,
            height,
            current.revision,
            { key: 1 },
        )!;
        next.accept!();
        h.viewport.setRowGeometry(next.geometry);
        next.commit(20);
    }
    const current = h.viewport.getRowGeometry(4);
    const limited = measurements.mount('first', epoch, current.revision);
    assert.equal(
        h.controller.prepareMeasuredHeight(measurements, limited, 0, 60, current.revision, {
            key: 1,
        }),
        null,
    );
    assert.deepEqual(
        measurements.takeDiagnostics(),
        ['first'],
        'repair did not renew the causal quota',
    );
    measurements.destroy();
    h.controller.destroy();
});

function harness(
    maxPhysicalHeight = 16_000_000,
    getContext?: () => string,
): {
    readonly controller: GridRowHeightController<Row>;
    readonly viewport: ViewportModel;
    readonly prepare: (rows: readonly Row[]) => ReturnType<GridRowHeightController<Row>['prepare']>;
    readonly apply: (rows: readonly Row[]) => void;
    readonly scroll: (top: number) => void;
    readonly top: () => number;
    readonly failWrite: () => void;
} {
    const viewport = new ViewportModel(20, 0, 0, maxPhysicalHeight);
    let top = 0;
    let failWrite = false;
    viewport.update({ width: 100, height: 20, scrollTop: 0, scrollLeft: 0 });
    const controller = new GridRowHeightController<Row>({
        viewport,
        getContext,
        getRowHeight: (): number => 20,
        bounds: { minHeight: 8, maxHeight: 100_000 },
        options: {
            getHeight: (params): number | undefined =>
                params.kind === 'data' ? params.data.height : undefined,
        },
        getKey: ({ data }): number => data.id,
        getOffsets: (): Readonly<{ scrollTop: number; scrollLeft: number }> => ({
            scrollTop: top,
            scrollLeft: 0,
        }),
        writeOffsets: (_left, next): void => {
            if (failWrite) {
                failWrite = false;
                throw new Error('native write failed');
            }
            top = next;
        },
    });
    const prepare = (rows: readonly Row[]): ReturnType<typeof controller.prepare> =>
        controller.prepare(rows.length, (index) => ({
            kind: 'data',
            data: rows[index],
            dataVersion: 0,
            sourceIndex: index,
        }));
    const apply = (rows: readonly Row[]): void => {
        const candidate = prepare(rows);
        viewport.setRowGeometry(candidate.geometry);
        candidate.commit(20);
    };
    apply([1, 2, 3, 4].map((id) => ({ id, height: 20 })));
    return {
        controller,
        viewport,
        prepare,
        apply,
        scroll: (next): void => {
            top = next;
            viewport.update({ ...viewport.getSnapshot(), scrollTop: next });
        },
        top: (): number => top,
        failWrite: (): void => {
            failWrite = true;
        },
    };
}

describe('Prepared row-height geometry', () => {
    for (const failBeforeCommit of [false, true])
        test(`accepted flat geometry repair has no source callback pass (beforeCommit=${failBeforeCommit})`, () => {
            let context = 'original';
            const h = harness(16_000_000, (): string => context);
            h.scroll(25);
            const prepared = h.prepare(
                [1, 2, 3, 4].map((id) => ({ id, height: id === 1 ? 10 : 20 })),
            );
            prepared.accept?.();
            h.viewport.setRowGeometry(prepared.geometry);
            if (!failBeforeCommit) {
                h.failWrite();
                assert.throws(() => prepared.commit(20), /native write/);
            }
            const repair = h.controller.prepareRepair(4)!;
            assert.equal(repair.geometry, prepared.geometry);
            h.viewport.setRowGeometry(repair.geometry);
            repair.commit(20);
            assert.equal(h.top(), 15);
            context = 'replaced';
            assert.equal(h.controller.prepareRepair(4), null);
            h.controller.destroy();
        });
    test('unchanged heights reuse the tree and still update source identities', (t) => {
        const h = harness();
        h.scroll(25);
        const previous = h.viewport.getRowGeometry(4);
        const build = t.mock.method(RowHeightIndex, 'fromHeights');
        const heightReads: number[] = [];
        const candidate = h.prepare(
            [2, 1, 3, 4].map((id) => ({
                id,
                get height(): number {
                    heightReads.push(id);
                    return 20;
                },
            })),
        );

        assert.deepEqual(heightReads, [2, 1, 3, 4]);
        assert.equal(build.mock.callCount(), 0);
        assert.equal(candidate.geometry, previous);
        candidate.commit(20);
        assert.equal(h.top(), 5);

        const changed = h.prepare([2, 1, 3, 4].map((id) => ({ id, height: id === 2 ? 30 : 20 })));
        assert.equal(build.mock.callCount(), 1);
        assert.notEqual(changed.geometry, previous);
        assert.equal(changed.geometry.heightOf(0), 30);
        h.controller.destroy();
    });

    test('known-source reset validates off-page rows but patches only the current view', () => {
        const h = harness();
        const rows = [
            { id: 1, height: 10 },
            { id: 2, height: 20 },
            { id: 3, height: 30 },
        ];
        const seen: number[] = [];
        const read = (
            index: number,
        ): { kind: 'data'; data: Row; sourceIndex: number; dataVersion: number } => {
            seen.push(index);
            return { kind: 'data', data: rows[index], sourceIndex: index, dataVersion: 0 };
        };
        const resolve = (index: number): number | undefined => (index === 0 ? 0 : undefined);
        const fallback = (
            index: number,
        ): { kind: 'source'; sourceIndex: number; dataEpoch: string } => ({
            kind: 'source',
            sourceIndex: index,
            dataEpoch: 'test',
        });
        const values = h.controller.prepareKnownReset([0, 2], read, resolve, fallback);
        assert.deepEqual(seen, [0, 2]);
        assert.deepEqual([...values.heights], [[0, 10]]);
        const before = h.viewport.getRowGeometry(4);
        rows[2].height = 1;
        assert.throws(
            () => h.controller.prepareKnownReset([2], read, resolve, fallback),
            /height.*bounds/i,
        );
        assert.equal(h.viewport.getRowGeometry(4), before);
        const prepared = h.controller.prepare(
            4,
            (): never => {
                throw new Error('duplicate callback read');
            },
            new Set(values.heights.keys()),
            values.heights,
        );
        assert.deepEqual(
            [0, 1, 2, 3].map((rank) => prepared.geometry.heightOf(rank)),
            [10, 20, 20, 20],
        );
        h.controller.destroy();
    });
    test('point reset resolves only the addressed flat row and retains other heights', () => {
        const h = harness();
        let reads = 0;
        const prepared = h.controller.prepare(
            4,
            (index) => {
                assert.equal(index, 1);
                reads++;
                return {
                    kind: 'data',
                    data: { id: 2, height: 40 },
                    dataVersion: 0,
                    sourceIndex: index,
                };
            },
            new Set([1]),
        );
        assert.equal(reads, 1);
        assert.deepEqual(
            [0, 1, 2, 3].map((index) => prepared.geometry.heightOf(index)),
            [20, 40, 20, 20],
        );
        h.controller.destroy();
    });
    test('invalid or throwing height preparation preserves accepted geometry and anchor', () => {
        const h = harness();
        h.scroll(25);
        const accepted = h.viewport.getRowGeometry(4);
        assert.throws(
            () =>
                h.prepare([
                    { id: 1, height: 40 },
                    { id: 2, height: NaN },
                ]),
            /height/,
        );
        assert.throws(
            () =>
                h.prepare([
                    {
                        id: 1,
                        get height(): number {
                            throw new Error('application height');
                        },
                    },
                ]),
            /application height/,
        );
        assert.equal(h.viewport.getRowGeometry(4), accepted);
        assert.equal(h.top(), 25);
        h.apply([1, 2, 3, 4].map((id) => ({ id, height: id === 1 ? 40 : 20 })));
        assert.equal(h.top(), 45);
        h.controller.destroy();
    });

    test('shrink clamps intra-row offset below the new half-open end', () => {
        const h = harness();
        h.scroll(39);
        h.apply([1, 2, 3, 4].map((id) => ({ id, height: id === 2 ? 8 : 20 })));
        assert.ok(h.top() >= 27.99 && h.top() < 28, `anchor=${h.top()}`);
        assert.equal(h.viewport.getRowGeometry(4).slotAt(h.top()), 1);
        h.controller.destroy();
    });

    test('shrink clamps against the absolute published boundary at large prefixes', () => {
        const h = harness();
        h.apply([1, 2, 3, 4].map((id) => ({ id, height: id === 1 ? 99_992 : 20 })));
        h.scroll(100_005);
        h.apply([1, 2, 3, 4].map((id) => ({ id, height: id === 1 ? 99_992 : id === 2 ? 8 : 20 })));
        assert.ok(h.top() >= 99_999.99 && h.top() < 100_000, `anchor=${h.top()}`);
        assert.equal(h.viewport.getRowGeometry(4).slotAt(h.top()), 1);
        h.controller.destroy();
    });

    test('removed last anchor falls back to a surviving predecessor; a new cohort resets it', () => {
        const h = harness();
        h.scroll(60);
        h.apply([1, 2, 3].map((id) => ({ id, height: 20 })));
        assert.equal(h.top(), 40);
        h.apply([5, 6, 7].map((id) => ({ id, height: 20 })));
        assert.equal(h.top(), 0);
        h.controller.destroy();
    });

    test('reorder resolves the stable anchor identity rather than its old rank', () => {
        const h = harness();
        h.scroll(25);
        h.apply([4, 3, 1, 2].map((id) => ({ id, height: 20 })));
        // Identity 2 moves to rank3, then the physical viewport clamps to its end.
        assert.equal(h.top(), 60);
        h.controller.destroy();
    });

    test('newer user scroll wins over a prepared anchor correction', () => {
        const h = harness();
        h.scroll(25);
        const candidate = h.prepare([1, 2, 3, 4].map((id) => ({ id, height: id === 1 ? 40 : 20 })));
        h.scroll(50);
        h.viewport.setRowGeometry(candidate.geometry);
        candidate.commit(20);
        assert.equal(h.top(), 50);
        assert.equal(h.viewport.getRowGeometry(4), candidate.geometry);
        h.controller.destroy();
    });

    test('a user scroll after a failed native write retires old correction debt', () => {
        const h = harness();
        h.scroll(25);
        h.failWrite();
        assert.throws(
            () => h.apply([1, 2, 3, 4].map((id) => ({ id, height: id === 1 ? 40 : 20 }))),
            /native write failed/,
        );
        assert.equal(h.top(), 25);
        h.scroll(30);
        h.apply([1, 2, 3, 4].map((id) => ({ id, height: id === 1 ? 60 : 20 })));
        assert.equal(h.top(), 30);
        h.controller.destroy();
    });

    test('scaled anchor resolution uses logical offsets and the new physical extent', () => {
        const h = harness(60);
        h.scroll(20);
        h.apply([1, 2, 3, 4].map((id) => ({ id, height: id === 1 ? 40 : 20 })));
        assert.equal(h.top(), 25);
        h.viewport.update({ ...h.viewport.getSnapshot(), scrollTop: h.top() });
        assert.equal(h.viewport.getVerticalScrollState(4).logicalScrollTop, 50);
        h.controller.destroy();
    });

    test('empty candidates clear the anchor and destroyed controllers ignore prepared commits', () => {
        const h = harness();
        h.scroll(25);
        h.apply([]);
        assert.equal(h.top(), 0);
        assert.equal(h.viewport.getRowGeometry(0).totalHeight, 0);
        const candidate = h.prepare([{ id: 1, height: 80 }]);
        h.controller.destroy();
        candidate.commit(20);
        assert.equal(h.top(), 0);
        assert.throws(() => h.prepare([]), /destroyed/);
    });
});
