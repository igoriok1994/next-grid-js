import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
    assertSynchronousMenuResult,
    createBuiltinMenuItems,
    getNextEnabledMenuIndex,
    normalizeCustomMenuItems,
} from '../src/grid/ColumnMenuItems.ts';

const columns = [
    { colId: 'a', width: 100, isVisible: true, pinned: null, flex: null },
    { colId: 'b', width: 100, isVisible: false, pinned: 'start' as const, flex: null },
    { colId: 'c', width: 100, isVisible: true, pinned: 'end' as const, flex: null },
];
const context = {
    colId: 'a',
    isClientSide: true,
    isSortable: true,
    isResizable: true,
    isMovable: true,
    columns,
    resizableCenterIds: ['a'],
    sort: [{ colId: 'c', direction: 'desc' as const }],
};

describe('Column menu commands', () => {
    test('rejects thenable callback results while observing their rejection', async () => {
        assert.doesNotThrow(() => assertSynchronousMenuResult(undefined));
        let observed = false;
        const thenable = {
            then(_resolve: unknown, reject: (cause: Error) => void): void {
                observed = true;
                reject(new Error('unsupported async action'));
            },
        };
        assert.throws(() => assertSynchronousMenuResult(thenable), /synchronous/);
        await new Promise<void>((resolve) => setImmediate(resolve));
        assert.equal(observed, true);
    });
    test('creates bounded built-ins from authored state without one node/item per hidden leaf', () => {
        const items = createBuiltinMenuItems(context);
        assert.equal(items.length, 11);
        assert.deepEqual(items.find((item) => item.key === 'sort-asc')?.command, {
            type: 'sort',
            colId: 'a',
            direction: 'asc',
        });
        assert.equal(items.find((item) => item.key === 'clear-sort')?.isDisabled, true);
        assert.deepEqual(items.find((item) => item.key === 'show-all')?.command, {
            type: 'showAll',
        });
        assert.equal(items.find((item) => item.key === 'show-all')?.isDisabled, false);
        assert.deepEqual(items.find((item) => item.key === 'fit')?.command, {
            type: 'fit',
            colIds: ['a'],
        });
        assert.ok(items.every(Object.isFrozen));
        const wide = createBuiltinMenuItems({
            ...context,
            colId: '0',
            columns: Array.from({ length: 1000 }, (_, index) => ({
                ...columns[0],
                colId: String(index),
                isVisible: false,
            })),
        });
        assert.equal(wide.length, 11);
        assert.equal(context.columns[1].isVisible, false);
    });
    test('direct and locked UI capabilities disable processing, resizing and pinning commands', () => {
        const items = createBuiltinMenuItems({
            ...context,
            isClientSide: false,
            isResizable: false,
            isMovable: false,
            resizableCenterIds: [],
        });
        for (const key of [
            'sort-asc',
            'sort-desc',
            'clear-sort',
            'pin-start',
            'pin-end',
            'unpin',
            'autosize',
            'fit',
        ])
            assert.equal(items.find((item) => item.key === key)?.isDisabled, true, key);
        assert.equal(items.find((item) => item.key === 'hide')?.isDisabled, false);
        assert.equal(items.find((item) => item.key === 'reset')?.isDisabled, false);
    });
    test('already accepted pin choices and all-visible state are explicit no-ops', () => {
        const items = createBuiltinMenuItems({
            ...context,
            colId: 'c',
            columns: columns.map((column) => ({ ...column, isVisible: true })),
        });
        assert.equal(items.find((item) => item.key === 'pin-end')?.isDisabled, true);
        assert.equal(items.find((item) => item.key === 'unpin')?.isDisabled, false);
        assert.equal(items.find((item) => item.key === 'show-all')?.isDisabled, true);
        assert.equal(items.find((item) => item.key === 'clear-sort')?.isDisabled, false);
    });
    test('keyboard traversal wraps, skips disabled entries and handles empty menus', () => {
        const entries = [
            { isDisabled: true },
            { isDisabled: false },
            { isDisabled: true },
            { isDisabled: false },
        ];
        assert.equal(getNextEnabledMenuIndex(entries, -1, 'ArrowDown'), 1);
        assert.equal(getNextEnabledMenuIndex(entries, 3, 'ArrowDown'), 1);
        assert.equal(getNextEnabledMenuIndex(entries, 1, 'ArrowUp'), 3);
        assert.equal(getNextEnabledMenuIndex(entries, 1, 'End'), 3);
        assert.equal(getNextEnabledMenuIndex(entries, 3, 'Home'), 1);
        assert.equal(getNextEnabledMenuIndex(entries, 1, 'x'), null);
        assert.equal(getNextEnabledMenuIndex([{ isDisabled: true }], 0, 'ArrowDown'), null);
        assert.equal(getNextEnabledMenuIndex([], 0, 'Home'), null);
    });
    test('custom entries are strict copied frozen synchronous callback records with a bounded count', () => {
        const action = (): void => undefined;
        const input = [{ name: '<b>not HTML</b>', action }];
        const normalized = normalizeCustomMenuItems(input);
        input[0].name = 'Changed';
        assert.equal(normalized[0].name, '<b>not HTML</b>');
        assert.equal(normalized[0].isDisabled, false);
        assert.equal(normalized[0].action, action);
        assert.ok(Object.isFrozen(normalized));
        assert.ok(Object.isFrozen(normalized[0]));
        const invalid = [
            null,
            {},
            [null],
            [{ name: '', action }],
            [{ name: 'x', action: 1 }],
            [{ name: 'x', isDisabled: 1, action }],
            [{ name: 'x', action, html: '<b>x</b>' }],
            Array.from({ length: 33 }, () => ({ name: 'x', action })),
        ];
        for (const value of invalid) assert.throws(() => normalizeCustomMenuItems(value), /menu/i);
    });
});
