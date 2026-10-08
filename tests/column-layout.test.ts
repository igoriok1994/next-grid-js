import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { ColumnModel } from '../src/model/ColumnModel.ts';
import { distributeColumnWidths, type ColumnLayoutContext } from '../src/model/ColumnLayout.ts';

const context: ColumnLayoutContext = {
    availableWidth: 300,
    minCenterWidth: 80,
    isMeasurable: true,
    direction: 'ltr',
};

describe('Column layout boundaries', () => {
    test('empty definitions and all-hidden layouts have finite zero extents', () => {
        const model = new ColumnModel<Record<string, unknown>>([]);
        const change = model.prepareReflow(context);
        assert.ok(change);
        model.commitPrepared(change);
        assert.equal(model.getTotalWidth(), 0);
        assert.deepEqual(model.getLayoutSnapshot().center.renderRange, { first: 0, last: -1 });
        assert.equal(model.prepareReset(context), null);
    });

    test('fractional offsets are exact, input order remains immutable and hidden pins have no budget cost', () => {
        const definitions = [
            { key: 'a', width: 40.5 },
            { key: 'b', width: 60.25 },
            { key: 'c', width: 200, pinned: 'start' as const, isVisible: false },
        ];
        const model = new ColumnModel<Record<string, unknown>>(definitions);
        const reflow = model.prepareReflow(context);
        assert.ok(reflow);
        model.commitPrepared(reflow);
        assert.deepEqual(model.getLayoutSnapshot().center.offsets, [0, 40.5]);
        assert.equal(model.getTotalWidth(), 100.75);
        assert.equal(model.getLayoutSnapshot().start.totalWidth, 0);
        assert.throws(
            () =>
                model.prepareColumnState(
                    { version: 1, columns: [{ colId: 'c', isVisible: true }] },
                    { ...context, availableWidth: 250 },
                ),
            /budget/,
        );
        assert.equal(definitions[2].isVisible, false);
    });

    test('clipped provisional pins expose only intersecting columns and recover authored state', () => {
        const model = new ColumnModel<Record<string, unknown>>([
            { key: 's1', width: 80, pinned: 'start' },
            { key: 's2', width: 80, pinned: 'start' },
            { key: 'center', width: 80 },
            { key: 'e1', width: 80, pinned: 'end' },
            { key: 'e2', width: 80, pinned: 'end' },
        ]);
        assert.equal(model.getLayoutSnapshot().start.clipWidth, 0);
        const state = model.getColumnState();
        const reveal = model.prepareReflow({ ...context, availableWidth: 100 });
        assert.ok(reveal);
        model.commitPrepared(reveal);
        const layout = model.getLayoutSnapshot();
        assert.equal(layout.start.clipWidth + layout.end.clipWidth + layout.center.clipWidth, 100);
        assert.deepEqual(layout.start.renderRange, { first: 0, last: 0 });
        assert.deepEqual(layout.end.renderRange, { first: 1, last: 1 });
        assert.equal(layout.end.clipOffset, 110);
        assert.equal(model.getColumnState(), state);
    });

    test('recovery uses the new host budget even before a resize frame is committed', () => {
        const model = new ColumnModel<Record<string, unknown>>([
            { key: 'pin', width: 100, pinned: 'start' },
        ]);
        const wide = model.prepareReflow(context);
        assert.ok(wide);
        model.commitPrepared(wide);
        const recovering = model.prepareColumnState(
            { version: 1, columns: [{ colId: 'pin', width: 80 }] },
            { ...context, availableWidth: 100 },
        );
        assert.ok(recovering);
        model.commitPrepared(recovering);
        assert.equal(model.getLayoutSnapshot().pinBudgetExceeded, true);
    });

    test('rejects invalid contexts and overflowing aggregate widths atomically', () => {
        const model = new ColumnModel<Record<string, unknown>>([{ key: 'a', width: 80 }]);
        const before = model.getLayoutSnapshot();
        for (const width of [-1, NaN, Infinity]) {
            assert.throws(
                () => model.prepareReflow({ ...context, availableWidth: width }),
                /context/,
            );
        }
        assert.equal(model.getLayoutSnapshot(), before);
        assert.throws(
            () =>
                new ColumnModel<Record<string, unknown>>([
                    { key: 'a', width: Number.MAX_VALUE },
                    { key: 'b', width: Number.MAX_VALUE },
                ]),
            /aggregate/,
        );
    });
});

describe('Constrained flex and fit', () => {
    test('weighted widths redistribute min/max constraints without corrupting authored values', () => {
        assert.deepEqual(
            distributeColumnWidths(
                [
                    { weight: 1, minWidth: 100, maxWidth: 200 },
                    { weight: 9, minWidth: 40, maxWidth: 250 },
                ],
                300,
                true,
            ),
            [100, 200],
        );
        assert.deepEqual(
            distributeColumnWidths(
                [
                    { weight: 1, minWidth: 40, maxWidth: 80 },
                    { weight: 1, minWidth: 40 },
                ],
                240,
                true,
            ),
            [80, 160],
        );
        const model = new ColumnModel<Record<string, unknown>>([
            { key: 'a', width: 100, flex: 1 },
            { key: 'b', width: 100, flex: 2 },
            { key: 'pin', width: 50, pinned: 'start', flex: 5 },
            { key: 'hidden', width: 100, isVisible: false, flex: 9 },
        ]);
        const state = model.getColumnState();
        const change = model.prepareReflow(context);
        assert.ok(change);
        model.commitPrepared(change);
        assert.ok(Math.abs(model.getLayoutSnapshot().center.columns[0].width - 250 / 3) < 1e-8);
        assert.ok(Math.abs(model.getLayoutSnapshot().center.columns[1].width - 500 / 3) < 1e-8);
        assert.equal(model.getColumnState(), state);
        assert.equal(model.getColumnById('a')?.width, 100);
        assert.equal(model.getLayoutSnapshot().start.columns[0].width, 50);
    });

    test('infeasible flex overflows or leaves spare space, exact fit rejects atomically', () => {
        const items = [
            { weight: 1, minWidth: 80, maxWidth: 100 },
            { weight: 2, minWidth: 80, maxWidth: 100 },
        ];
        assert.deepEqual(distributeColumnWidths(items, 100, false), [80, 80]);
        assert.deepEqual(distributeColumnWidths(items, 300, false), [100, 100]);
        assert.throws(() => distributeColumnWidths(items, 100, true), /fit/);
        assert.throws(() => distributeColumnWidths(items, 300, true), /fit/);
        assert.deepEqual(distributeColumnWidths([], 0, true), []);
    });

    test('fractional widths conserve the budget and extreme finite weights avoid overflow', () => {
        const widths = distributeColumnWidths(
            Array.from({ length: 9 }, () => ({ weight: 1, minWidth: 1 })),
            100,
            true,
        );
        assert.ok(Math.abs(widths.reduce((sum, width) => sum + width, 0) - 100) < 1e-8);
        assert.deepEqual(
            distributeColumnWidths(
                [
                    { weight: 1e308, minWidth: 40, maxWidth: 80 },
                    { weight: 1e-308, minWidth: 40 },
                ],
                200,
                true,
            ),
            [80, 120],
        );
    });

    test('matches an independent bounded weighted reference across deterministic constraint combinations', () => {
        let seed = 12345;
        const random = (): number => {
            seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
            return seed / 2 ** 32;
        };
        for (let sample = 0; sample < 100; sample++) {
            const items = Array.from({ length: 8 }, () => ({
                weight: 1 + Math.floor(random() * 10),
                minWidth: 40 + random() * 80,
                maxWidth: 200 + random() * 400,
            }));
            const min = items.reduce((sum, item) => sum + item.minWidth, 0);
            const max = items.reduce((sum, item) => sum + item.maxWidth, 0);
            const available = min + random() * (max - min);
            let low = 0;
            let high = available;
            for (let iteration = 0; iteration < 80; iteration++) {
                const ratio = (low + high) / 2;
                const sum = items.reduce(
                    (sum, item) =>
                        sum + Math.max(item.minWidth, Math.min(item.maxWidth, item.weight * ratio)),
                    0,
                );
                if (sum < available) low = ratio;
                else high = ratio;
            }
            const actual = distributeColumnWidths(items, available, true);
            actual.forEach((width, index) => {
                const reference = Math.max(
                    items[index].minWidth,
                    Math.min(items[index].maxWidth, (items[index].weight * (low + high)) / 2),
                );
                assert.ok(Math.abs(width - reference) < 1e-6);
            });
            assert.ok(Math.abs(actual.reduce((sum, width) => sum + width, 0) - available) < 1e-6);
        }
    });
});
