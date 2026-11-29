import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
    MAX_CUSTOM_MENU_ITEMS,
    MAX_MENU_ITEMS,
    normalizeMenuItemDefs,
    resolveMenuEntries,
    type MenuEntryItem,
} from '../src/grid/MenuItems.ts';
import { COLUMN_MENU_BUILTIN_IDS } from '../src/grid/ColumnMenuItems.ts';

type Id = 'a' | 'b' | 'c';
const ids: readonly Id[] = ['a', 'b', 'c'];
const builtin = (id: Id, isDisabled = false): MenuEntryItem<'command' | 'action'> =>
    Object.freeze({
        kind: 'item',
        key: id,
        name: `Built-in ${id}`,
        isDisabled,
        operation: 'command',
        run: () => id,
    });
const builtins = new Map<Id, MenuEntryItem<'command' | 'action'>>(
    ids.map((id) => [id, builtin(id, id === 'c')]),
);
const custom = (
    item: { name: string; isDisabled: boolean; action: (params: Readonly<object>) => void },
    index: number,
): MenuEntryItem<'command' | 'action'> =>
    Object.freeze({
        kind: 'item',
        key: `custom-${index}`,
        name: item.name,
        isDisabled: item.isDisabled,
        operation: 'action',
        run: () => item.action({}),
    });
const resolve = (value: unknown): readonly { kind: string; key: string; name?: string }[] =>
    resolveMenuEntries(normalizeMenuItemDefs<Id, object>(value, ids), builtins, custom);

describe('Shared menu item model', () => {
    test('column menu built-in ids keep the existing order and DOM keys', () => {
        assert.deepEqual(COLUMN_MENU_BUILTIN_IDS, [
            'sort-asc',
            'sort-desc',
            'clear-sort',
            'hide',
            'show-all',
            'pin-start',
            'pin-end',
            'unpin',
            'autosize',
            'fit',
            'reset',
        ]);
        assert.ok(Object.isFrozen(COLUMN_MENU_BUILTIN_IDS));
    });

    test('a complete list can add, remove, reorder and rename built-ins', () => {
        const action = (): void => undefined;
        const entries = resolve([
            { kind: 'custom', name: 'First', action },
            { kind: 'separator' },
            { kind: 'builtin', id: 'c' },
            { kind: 'builtin', id: 'a', name: 'Renamed' },
        ]);
        assert.deepEqual(
            entries.map((entry) => [entry.kind, entry.key, entry.name]),
            [
                ['item', 'custom-0', 'First'],
                ['separator', 'separator-0', undefined],
                ['item', 'c', 'Built-in c'],
                ['item', 'a', 'Renamed'],
            ],
        );
        assert.ok(Object.isFrozen(entries) && entries.every(Object.isFrozen));
    });

    test('built-ins keep grid-owned availability and command wherever they are placed', () => {
        const [moved] = resolve([{ kind: 'builtin', id: 'c' }]);
        const [renamed] = resolve([{ kind: 'builtin', id: 'c', name: 'C' }]) as [
            MenuEntryItem<'command' | 'action'>,
        ];
        assert.equal(moved, builtins.get('c'));
        assert.equal(renamed.isDisabled, true);
        assert.equal(renamed.run(), 'c');
        assert.equal(renamed.operation, 'command');
    });

    test('an empty list stays empty, and separators never lead, trail or repeat', () => {
        assert.deepEqual(resolve([]), []);
        assert.deepEqual(resolve([{ kind: 'separator' }, { kind: 'separator' }]), []);
        assert.deepEqual(
            resolve([
                { kind: 'separator' },
                { kind: 'builtin', id: 'a' },
                { kind: 'separator' },
                { kind: 'separator' },
                { kind: 'builtin', id: 'b' },
                { kind: 'separator' },
            ]).map((entry) => entry.key),
            ['a', 'separator-0', 'b'],
        );
    });

    test('provider output is copied and frozen', () => {
        const input = [{ kind: 'builtin', id: 'a', name: 'Before' }];
        const normalized = normalizeMenuItemDefs<Id, object>(input, ids);
        input[0].name = 'After';
        assert.deepEqual(normalized, [{ kind: 'builtin', id: 'a', name: 'Before' }]);
        assert.ok(Object.isFrozen(normalized) && Object.isFrozen(normalized[0]));
    });

    test('rejects malformed, unknown, repeated and oversized lists', () => {
        const action = (): void => undefined;
        const invalid: unknown[] = [
            null,
            {},
            [null],
            [{ name: 'kindless', action }],
            [{ kind: 'other' }],
            [{ kind: 'builtin', id: 'missing' }],
            [{ kind: 'builtin', id: 'a', name: ' ' }],
            [{ kind: 'builtin', id: 'a', isDisabled: false }],
            [
                { kind: 'builtin', id: 'a' },
                { kind: 'builtin', id: 'a' },
            ],
            [{ kind: 'custom', name: '', action }],
            [{ kind: 'custom', name: 'x', action: 1 }],
            [{ kind: 'custom', name: 'x', isDisabled: 1, action }],
            [{ kind: 'custom', name: 'x', action, html: '<b>x</b>' }],
            [{ kind: 'separator', name: 'x' }],
            Array.from({ length: MAX_CUSTOM_MENU_ITEMS + 1 }, () => ({
                kind: 'custom',
                name: 'x',
                action,
            })),
            Array.from({ length: MAX_MENU_ITEMS + 1 }, () => ({ kind: 'separator' })),
        ];
        for (const value of invalid)
            assert.throws(() => normalizeMenuItemDefs(value, ids), /menu/i, JSON.stringify(value));
    });
});
