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

/**
 * Body menu built-in ids. They need `clipboard`; without it they are shown disabled and the
 * default list is empty.
 *
 * - `copy`: the selection when the target is inside it, otherwise the target cell.
 * - `copy-row`: the selected rows when the target row is one of them, otherwise the target row,
 *   with every visible column except the selection column.
 * - `copy-with-headers`: like `copy`, with a first line of the copied column names. Not in the
 *   default list.
 * - `paste`: into the selection when the target is inside it, otherwise starting at the target
 *   cell.
 * - `export-csv`, `export-xlsx`, `export-json`, `export-markdown`: download the grid's rows in
 *   that format with the footer's export options, as the footer Export button does. With
 *   `dataExport`, the formats it offers follow the clipboard items in the default list. They do
 *   not depend on the target and are disabled in pivot mode and while an export runs.
 */
export type BodyMenuBuiltinId =
    | 'copy'
    | 'copy-row'
    | 'copy-with-headers'
    | 'paste'
    | 'export-csv'
    | 'export-xlsx'
    | 'export-json'
    | 'export-markdown';

export type BodyMenuItemDef<T extends object> = MenuItemDef<BodyMenuBuiltinId, BodyMenuParams<T>>;

export type BodyMenuItemsInput<T extends object> = MenuItemsInput<
    BodyMenuBuiltinId,
    BodyMenuParams<T>
>;

/**
 * The menu of cells and rows. Without `getMenuItems` it shows the default items, which are
 * `copy`, `copy-row` and `paste` when `clipboard` is set and none otherwise. `getMenuItems`
 * returns the complete list. Without items the native browser menu opens.
 */
export interface BodyMenuOptions<T extends object> {
    readonly getMenuItems?: (
        input: Readonly<BodyMenuItemsInput<T>>,
    ) => readonly BodyMenuItemDef<T>[];
}
