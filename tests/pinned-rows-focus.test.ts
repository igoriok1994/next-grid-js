import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FocusModel } from '../src/model/FocusModel.ts';
import { navigateGrid, getEntryTarget } from '../src/model/GridNavigation.ts';

const top = { kind: 'pinned', region: 'top', id: 'same' } as const;
const bottom = { kind: 'pinned', region: 'bottom', id: 'same' } as const;

test('WP5 region focus keeps qualified identity and clears to body or root on retirement', () => {
    const model = new FocusModel();
    const first = model.prepareFocus({ kind: 'region', row: top, colId: 'a' })!;
    model.commitPrepared(first);
    const second = model.prepareFocus({ kind: 'region', row: bottom, colId: 'a' })!;
    assert.ok(second);
    model.commitPrepared(second);
    const retired = model.prepareReconcile({
        rowCount: 2,
        colIds: ['a'],
        regionRow: null,
        row: { displayIndex: 0, rowId: null },
    })!;
    model.commitPrepared(retired);
    assert.deepEqual(model.getCommittedFocus(), {
        kind: 'cell',
        displayIndex: 0,
        rowId: null,
        colId: 'a',
    });
    model.commitPrepared(model.prepareFocus({ kind: 'region', row: top, colId: 'a' })!);
    const empty = model.prepareReconcile({
        rowCount: 0,
        colIds: ['a'],
        regionRow: null,
        row: null,
    })!;
    model.commitPrepared(empty);
    assert.equal(model.getCommittedFocus(), null);
});

test('WP5 region navigation inserts reachable regions without changing ordinary body paging or range context', () => {
    const context = {
        colIds: ['a', 'b'],
        rowCount: 3,
        direction: 'ltr' as const,
        bodyHeight: 100,
        rowHeight: 26,
        regions: { top: [top], bottom: [bottom] },
    };
    assert.deepEqual(getEntryTarget(context), { kind: 'cell', displayIndex: 0, colId: 'a' });
    assert.deepEqual(navigateGrid({ kind: 'header', colId: 'a' }, 'ArrowDown', context), {
        kind: 'region',
        row: top,
        colId: 'a',
    });
    assert.deepEqual(
        navigateGrid({ kind: 'cell', displayIndex: 0, colId: 'a' }, 'ArrowUp', context),
        { kind: 'region', row: top, colId: 'a' },
    );
    assert.deepEqual(navigateGrid({ kind: 'region', row: top, colId: 'a' }, 'ArrowDown', context), {
        kind: 'cell',
        displayIndex: 0,
        colId: 'a',
    });
    assert.deepEqual(
        navigateGrid({ kind: 'cell', displayIndex: 2, colId: 'a' }, 'ArrowDown', context),
        { kind: 'region', row: bottom, colId: 'a' },
    );
    assert.deepEqual(
        navigateGrid({ kind: 'cell', displayIndex: 1, colId: 'b' }, 'Home', context, true),
        { kind: 'region', row: top, colId: 'a' },
    );
    assert.deepEqual(navigateGrid({ kind: 'header', colId: 'a' }, 'End', context, true), {
        kind: 'region',
        row: bottom,
        colId: 'b',
    });
    assert.deepEqual(
        navigateGrid({ kind: 'cell', displayIndex: 0, colId: 'a' }, 'PageDown', context),
        { kind: 'cell', displayIndex: 2, colId: 'a' },
    );
    assert.deepEqual(
        navigateGrid({ kind: 'cell', displayIndex: 2, colId: 'a' }, 'ArrowDown', {
            ...context,
            regions: undefined,
        }),
        { kind: 'cell', displayIndex: 2, colId: 'a' },
    );
});
