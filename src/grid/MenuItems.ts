/**
 * Shared menu item model. Providers return public item definitions; this module validates them
 * and resolves them into the entries a menu renders. Built-in entries are created by the grid, so
 * their availability and command stay grid-owned wherever a provider places them.
 */

export const MAX_CUSTOM_MENU_ITEMS = 32;
export const MAX_MENU_ITEMS = 64;

export type NormalizedMenuItem<Id extends string, P> =
    | Readonly<{ kind: 'builtin'; id: Id; name: string | undefined }>
    | Readonly<{
          kind: 'custom';
          name: string;
          isDisabled: boolean;
          action: (params: Readonly<P>) => void;
      }>
    | Readonly<{ kind: 'separator' }>;

export interface MenuEntryItem<Operation extends string> {
    readonly kind: 'item';
    readonly key: string;
    readonly name: string;
    readonly isDisabled: boolean;
    readonly operation: Operation;
    readonly run: () => unknown;
    /** True when the item ignores the menu target, such as an export of the whole grid. */
    readonly ignoresTarget?: boolean;
}

export interface MenuEntrySeparator {
    readonly kind: 'separator';
    readonly key: string;
    /** Separators are never focusable. */
    readonly isDisabled: true;
}

export type MenuEntry<Operation extends string> = MenuEntryItem<Operation> | MenuEntrySeparator;

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasOnlyKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
    return Object.keys(value).every((key) => keys.includes(key));
}

function isNonblank(value: unknown): value is string {
    return typeof value === 'string' && value.trim() !== '';
}

/**
 * Validates a `getMenuItems` result into copied, frozen items. `requiredModule` names the
 * module of a reserved id whose module is not installed.
 */
export function normalizeMenuItemDefs<Id extends string, P>(
    value: unknown,
    builtinIds: readonly Id[],
    requiredModule?: (id: string) => string | undefined,
): readonly NormalizedMenuItem<Id, P>[] {
    if (!Array.isArray(value) || value.length > MAX_MENU_ITEMS)
        throw new Error(`Menu provider must return an array of at most ${MAX_MENU_ITEMS} items`);
    const seen = new Set<string>();
    let customCount = 0;
    return Object.freeze(
        value.map((item: unknown): NormalizedMenuItem<Id, P> => {
            if (!isRecord(item)) throw new Error('Menu item must be a record');
            switch (item.kind) {
                case 'builtin': {
                    const id = item.id;
                    const module =
                        typeof id === 'string' && !builtinIds.includes(id as Id)
                            ? requiredModule?.(id)
                            : undefined;
                    if (module) throw new Error(`Built-in menu item "${id}" requires ${module}`);
                    if (
                        !hasOnlyKeys(item, ['kind', 'id', 'name']) ||
                        typeof id !== 'string' ||
                        !builtinIds.includes(id as Id) ||
                        (item.name !== undefined && !isNonblank(item.name))
                    )
                        throw new Error(
                            'Built-in menu item requires a known id and an optional nonblank name',
                        );
                    if (seen.has(id)) throw new Error(`Built-in menu item "${id}" is repeated`);
                    seen.add(id);
                    return Object.freeze({ kind: 'builtin', id: id as Id, name: item.name });
                }
                case 'custom': {
                    if (
                        !hasOnlyKeys(item, ['kind', 'name', 'isDisabled', 'action']) ||
                        !isNonblank(item.name) ||
                        typeof item.action !== 'function' ||
                        (item.isDisabled !== undefined && typeof item.isDisabled !== 'boolean')
                    )
                        throw new Error(
                            'Custom menu item requires a nonblank name, optional boolean isDisabled and action callback',
                        );
                    if (++customCount > MAX_CUSTOM_MENU_ITEMS)
                        throw new Error(
                            `Menu provider can return at most ${MAX_CUSTOM_MENU_ITEMS} custom items`,
                        );
                    return Object.freeze({
                        kind: 'custom',
                        name: item.name,
                        isDisabled: item.isDisabled ?? false,
                        action: item.action as (params: Readonly<P>) => void,
                    });
                }
                case 'separator':
                    if (!hasOnlyKeys(item, ['kind']))
                        throw new Error('Menu separator has no other fields');
                    return Object.freeze({ kind: 'separator' });
                default:
                    throw new Error('Menu item kind must be builtin, custom or separator');
            }
        }),
    );
}

/**
 * Resolves normalized items into entries. Built-ins come from `builtins`; a built-in that does not
 * apply stays in the list as a disabled entry. Leading, trailing and repeated separators are
 * dropped, so a filtered list never shows an empty group.
 */
export function resolveMenuEntries<Id extends string, P, Operation extends string>(
    items: readonly NormalizedMenuItem<Id, P>[],
    builtins: ReadonlyMap<Id, MenuEntryItem<Operation>>,
    custom: (
        item: Extract<NormalizedMenuItem<Id, P>, { kind: 'custom' }>,
        index: number,
    ) => MenuEntryItem<Operation>,
): readonly MenuEntry<Operation>[] {
    const entries: MenuEntry<Operation>[] = [];
    let customIndex = 0;
    let separatorIndex = 0;
    let pendingSeparator = false;
    for (const item of items) {
        if (item.kind === 'separator') {
            pendingSeparator = entries.length > 0;
            continue;
        }
        let entry: MenuEntryItem<Operation>;
        if (item.kind === 'builtin') {
            const builtin = builtins.get(item.id);
            if (!builtin) throw new Error(`Unknown built-in menu item "${item.id}"`);
            entry =
                item.name === undefined ? builtin : Object.freeze({ ...builtin, name: item.name });
        } else entry = custom(item, customIndex++);
        if (pendingSeparator)
            entries.push(
                Object.freeze({
                    kind: 'separator',
                    key: `separator-${separatorIndex++}`,
                    isDisabled: true,
                }),
            );
        pendingSeparator = false;
        entries.push(entry);
    }
    return Object.freeze(entries);
}
