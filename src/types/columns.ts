import type {
    CellEditParams,
    CellEditorInstance,
    CellEditorParams,
    ValueChangeParams,
} from './editing';
import type { GridApi } from './options';
import type { ColumnFilterModel } from './state';
import type { RegionRowAddress } from './layout';
import type { MenuItemDef, MenuItemsInput } from './menus';

export type CellDataType = 'auto' | 'text' | 'number' | 'boolean' | 'date' | 'dateTime';

export interface ValueGetterParams<T extends object> {
    readonly data: T;
    readonly colId: string;
}

export interface CellClassParams<T extends object> extends ValueGetterParams<T> {
    readonly value: unknown;
    readonly formattedValue: string;
}

export interface CellRendererParams<T extends object> extends ValueGetterParams<T> {
    readonly value: unknown;
    readonly formattedValue: string;
    readonly sourceIndex: number;
    readonly displayIndex: number;
    readonly rowId: string;
    readonly dataEpoch: string;
    readonly document: Document;
    readonly api: GridApi<T>;
}

export interface PinnedCellRendererParams<T extends object> extends ValueGetterParams<T> {
    readonly value: unknown;
    readonly formattedValue: string;
    readonly address: Readonly<RegionRowAddress>;
    readonly document: Document;
    readonly api: GridApi<T>;
}

export interface CellRendererInstance<T extends object, P = CellRendererParams<T>> {
    readonly element: HTMLElement;
    destroy(): void;
    mount?(): void;
    update?(params: Readonly<P>): boolean;
}

export interface ValueFormatterParams<T extends object> extends ValueGetterParams<T> {
    readonly value: unknown;
}

export interface QuickFilterTextGetterParams<T extends object> extends ValueFormatterParams<T> {
    readonly formattedValue: string;
}

export interface FilterPredicateParams<T extends object> {
    readonly value: unknown;
    readonly data: T;
    readonly colId: string;
    readonly sourceIndex: number;
    readonly model: Readonly<ColumnFilterModel>;
}

export interface ComparatorParams<T extends object> {
    readonly valueA: unknown;
    readonly valueB: unknown;
    readonly dataA: T;
    readonly dataB: T;
    readonly colId: string;
}

export type ColumnPin = 'start' | 'end' | null;

/** The optional parts of a `setColumnDefs` call; an omitted one keeps its current value. */
export interface ColumnDefinitionsUpdate<T extends object = Record<string, unknown>> {
    readonly columnGroups?: readonly ColumnGroupDef[];
    readonly defaultColDef?: Readonly<BaseColumnDef<T>>;
}

export interface ColumnGroupDef {
    readonly groupId: string;
    readonly name?: string;
    readonly children: readonly (string | ColumnGroupDef)[];
}

export interface ColumnMenuParams<T extends object> {
    readonly colId: string;
    readonly name: string;
    readonly column: Readonly<ColumnStateItem>;
    readonly api: GridApi<T>;
}

export interface ColumnMenuItem<T extends object> {
    readonly name: string;
    readonly isDisabled?: boolean;
    readonly action: (params: Readonly<ColumnMenuParams<T>>) => void;
}

/** Stable ids of the column menu built-in items, in their default order. */
export type ColumnMenuBuiltinId =
    | 'sort-asc'
    | 'sort-desc'
    | 'clear-sort'
    | 'hide'
    | 'show-all'
    | 'pin-start'
    | 'pin-end'
    | 'unpin'
    | 'autosize'
    | 'fit'
    | 'reset';

export type ColumnMenuItemDef<T extends object> = MenuItemDef<
    ColumnMenuBuiltinId,
    ColumnMenuParams<T>
>;

export type ColumnMenuItemsInput<T extends object> = MenuItemsInput<
    ColumnMenuBuiltinId,
    ColumnMenuParams<T>
>;

/**
 * `getItems` appends custom items after the built-ins. `getMenuItems` returns the complete list,
 * built-ins included; an empty list means no menu. Set at most one of them.
 */
export interface ColumnMenuOptions<T extends object> {
    readonly getItems?: (params: Readonly<ColumnMenuParams<T>>) => readonly ColumnMenuItem<T>[];
    readonly getMenuItems?: (
        input: Readonly<ColumnMenuItemsInput<T>>,
    ) => readonly ColumnMenuItemDef<T>[];
}

export interface ColumnStateItem {
    readonly colId: string;
    readonly width: number;
    readonly isVisible: boolean;
    readonly pinned: ColumnPin;
    readonly flex: number | null;
}

export interface ColumnState {
    readonly version: 1;
    readonly columns: readonly Readonly<ColumnStateItem>[];
}

export type ColumnStateItemPatch = Readonly<
    Pick<ColumnStateItem, 'colId'> & Partial<Omit<ColumnStateItem, 'colId'>>
>;

export interface ColumnStatePatch {
    readonly version: 1;
    readonly columns?: readonly ColumnStateItemPatch[];
    readonly applyOrder?: boolean;
}

export interface BaseColumnDef<T extends object = Record<string, unknown>> {
    name?: string;
    width?: number;
    minWidth?: number;
    maxWidth?: number;
    flex?: number | null;
    pinned?: ColumnPin;
    isVisible?: boolean;
    isMovable?: boolean;
    cellDataType?: CellDataType;
    /** Logical alignment for column cells and the leaf header. Number columns default to end. */
    align?: 'start' | 'center' | 'end';
    /** Static classes or a callback for real data cells. Grid class prefixes are reserved. */
    cellClass?:
        | string
        | readonly string[]
        | ((params: CellClassParams<T>) => string | readonly string[] | null | undefined);
    /** Classes for the leaf header. Grid prefixes and grid-owned header state classes are reserved. */
    headerClass?: string | readonly string[];
    isSortable?: boolean;
    isResizable?: boolean;
    isFilterable?: boolean;
    isEditable?: boolean | ((params: CellEditParams<T>) => boolean);
    valueParser?: (params: ValueChangeParams<T>) => unknown;
    valueValidator?: (params: ValueChangeParams<T>) => string | null;
    valueSetter?: (params: ValueChangeParams<T>) => T;
    valueEquals?: (params: ValueChangeParams<T>) => boolean;
    formatter?: (params: ValueFormatterParams<T>) => string;
    comparator?: (params: ComparatorParams<T>) => number;
    quickFilterTextGetter?: (params: QuickFilterTextGetterParams<T>) => string;
    filterPredicate?: (params: FilterPredicateParams<T>) => boolean;
    editor?: (value: unknown, row: T) => HTMLElement;
    cellEditor?: (params: Readonly<CellEditorParams<T>>) => CellEditorInstance;
    cellRenderer?: (params: Readonly<CellRendererParams<T>>) => CellRendererInstance<T>;
    pinnedCellRenderer?: (
        params: Readonly<PinnedCellRendererParams<T>>,
    ) => CellRendererInstance<T, PinnedCellRendererParams<T>>;
}

export interface DataColumnDef<T extends object> extends BaseColumnDef<T> {
    key: keyof T & string;
    colId?: string;
    valueGetter?: (params: ValueGetterParams<T>) => unknown;
}

export interface ComputedColumnDef<T extends object> extends BaseColumnDef<T> {
    key?: never;
    colId: string;
    valueGetter: (params: ValueGetterParams<T>) => unknown;
}

export type ColumnDef<T extends object = Record<string, unknown>> =
    | DataColumnDef<T>
    | ComputedColumnDef<T>;
