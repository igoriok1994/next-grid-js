/** Shared menu item model used by grid menus. */

import type { FocusPosition } from './interaction';
import type { GridApi } from './options';

/** A built-in item referenced by its stable id. The grid decides its availability and runs it. */
export interface MenuBuiltinItem<Id extends string> {
    readonly kind: 'builtin';
    readonly id: Id;
    /** Replaces the built-in label, for example to translate it. */
    readonly name?: string;
}

/** An application item. Its action must be synchronous. */
export interface MenuCustomItem<P> {
    readonly kind: 'custom';
    readonly name: string;
    readonly isDisabled?: boolean;
    readonly action: (params: Readonly<P>) => void;
}

export interface MenuSeparatorItem {
    readonly kind: 'separator';
}

export type MenuItemDef<Id extends string, P> =
    | MenuBuiltinItem<Id>
    | MenuCustomItem<P>
    | MenuSeparatorItem;

/** Input of a `getMenuItems` callback, which returns the complete list the menu shows. */
export interface MenuItemsInput<Id extends string, P> {
    readonly params: Readonly<P>;
    /** Built-in items in their default order. */
    readonly defaultItems: readonly Readonly<MenuBuiltinItem<Id>>[];
}

/**
 * Where a body menu opened: the focus position that a click on the same spot would set. It covers
 * data and hierarchy cells, pivot result cells, full-width rows and pinned region cells.
 */
export type BodyMenuTarget = Exclude<NonNullable<FocusPosition>, { readonly kind: 'header' }>;

export interface BodyMenuParams<T extends object> {
    readonly target: Readonly<BodyMenuTarget>;
    /** True when the target is inside the current cell or row selection. */
    readonly isInSelection: boolean;
    readonly api: GridApi<T>;
}

/** Body menu built-in ids. Built-in items are added with their commands. */
export type BodyMenuBuiltinId = never;

export type BodyMenuItemDef<T extends object> = MenuItemDef<BodyMenuBuiltinId, BodyMenuParams<T>>;

export type BodyMenuItemsInput<T extends object> = MenuItemsInput<
    BodyMenuBuiltinId,
    BodyMenuParams<T>
>;

/**
 * The menu of cells and rows. `getMenuItems` returns the complete list; without items the
 * native browser menu opens.
 */
export interface BodyMenuOptions<T extends object> {
    readonly getMenuItems?: (
        input: Readonly<BodyMenuItemsInput<T>>,
    ) => readonly BodyMenuItemDef<T>[];
}
