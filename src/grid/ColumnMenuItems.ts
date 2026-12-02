import { DEFAULT_GRID_TEXT, type GridText } from '../locale/GridText.ts';
import type {
    ColumnMenuBuiltinId,
    ColumnMenuItem,
    ColumnPin,
    ColumnStateItem,
    SortDirection,
    SortModel,
} from '../types';

export type ColumnMenuCommand =
    | Readonly<{ type: 'sort'; colId: string; direction: SortDirection | null }>
    | Readonly<{ type: 'hide' | 'autosize'; colId: string }>
    | Readonly<{ type: 'pin'; colId: string; pinned: ColumnPin }>
    | Readonly<{ type: 'fit'; colIds: readonly string[] }>
    | Readonly<{ type: 'showAll' | 'reset' }>;

/** Column menu built-in ids in their default order. */
export const COLUMN_MENU_BUILTIN_IDS: readonly ColumnMenuBuiltinId[] = Object.freeze([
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

export interface BuiltinMenuItem {
    readonly key: ColumnMenuBuiltinId;
    readonly name: string;
    readonly isDisabled: boolean;
    readonly command: ColumnMenuCommand;
}

interface MenuContext {
    readonly colId: string;
    readonly isClientSide: boolean;
    readonly isSortable: boolean;
    readonly isResizable: boolean;
    readonly isMovable: boolean;
    readonly columns: readonly Readonly<ColumnStateItem>[];
    readonly resizableCenterIds: readonly string[];
    readonly sort: SortModel;
    /** The grid's texts; English when omitted. */
    readonly text?: GridText;
}

export function createBuiltinMenuItems(context: Readonly<MenuContext>): readonly BuiltinMenuItem[] {
    const { colId } = context;
    const column = context.columns.find((column) => column.colId === colId);
    if (!column) throw new Error(`Unknown menu column "${colId}"`);
    const sortDisabled = !context.isClientSide || !context.isSortable;
    const text = context.text ?? DEFAULT_GRID_TEXT;
    const item = (
        key: ColumnMenuBuiltinId,
        name: string,
        isDisabled: boolean,
        command: ColumnMenuCommand,
    ): BuiltinMenuItem => Object.freeze({ key, name, isDisabled, command: Object.freeze(command) });
    return Object.freeze([
        item('sort-asc', text.get('columnMenuSortAscending'), sortDisabled, {
            type: 'sort',
            colId,
            direction: 'asc',
        }),
        item('sort-desc', text.get('columnMenuSortDescending'), sortDisabled, {
            type: 'sort',
            colId,
            direction: 'desc',
        }),
        item(
            'clear-sort',
            text.get('columnMenuClearSort'),
            sortDisabled || !context.sort.some((entry) => entry.colId === colId),
            { type: 'sort', colId, direction: null },
        ),
        item('hide', text.get('columnMenuHideColumn'), false, { type: 'hide', colId }),
        item(
            'show-all',
            text.get('columnMenuShowAllColumns'),
            context.columns.every((column) => column.isVisible),
            { type: 'showAll' },
        ),
        item(
            'pin-start',
            text.get('columnMenuPinStart'),
            !context.isMovable || column.pinned === 'start',
            {
                type: 'pin',
                colId,
                pinned: 'start',
            },
        ),
        item(
            'pin-end',
            text.get('columnMenuPinEnd'),
            !context.isMovable || column.pinned === 'end',
            {
                type: 'pin',
                colId,
                pinned: 'end',
            },
        ),
        item('unpin', text.get('columnMenuUnpin'), !context.isMovable || column.pinned === null, {
            type: 'pin',
            colId,
            pinned: null,
        }),
        item('autosize', text.get('columnMenuAutosizeColumn'), !context.isResizable, {
            type: 'autosize',
            colId,
        }),
        item('fit', text.get('columnMenuFitColumns'), context.resizableCenterIds.length === 0, {
            type: 'fit',
            colIds: Object.freeze([...context.resizableCenterIds]),
        }),
        item('reset', 'Reset columns', false, { type: 'reset' }),
    ]);
}

export function getNextEnabledMenuIndex(
    items: readonly Readonly<{ isDisabled: boolean }>[],
    current: number,
    key: string,
): number | null {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(key) || items.length === 0) return null;
    const step = key === 'ArrowUp' || key === 'End' ? -1 : 1;
    let index = key === 'Home' ? -1 : key === 'End' ? items.length : current;
    for (let count = 0; count < items.length; count++) {
        index = (index + step + items.length) % items.length;
        if (!items[index].isDisabled) return index;
    }
    return null;
}

export function normalizeCustomMenuItems<T extends object>(
    value: unknown,
): readonly Readonly<Required<ColumnMenuItem<T>>>[] {
    if (!Array.isArray(value) || value.length > 32)
        throw new Error('Column menu provider must return an array of at most 32 custom items');
    return Object.freeze(
        value.map((item: unknown) => {
            if (typeof item !== 'object' || item === null || Array.isArray(item))
                throw new Error('Column menu item must be a record');
            const entry = item as Partial<ColumnMenuItem<T>>;
            if (
                Object.keys(entry).some((key) => !['name', 'isDisabled', 'action'].includes(key)) ||
                typeof entry.name !== 'string' ||
                !entry.name.trim() ||
                typeof entry.action !== 'function' ||
                (entry.isDisabled !== undefined && typeof entry.isDisabled !== 'boolean')
            )
                throw new Error(
                    'Column menu item requires a nonblank name, optional boolean isDisabled and action callback',
                );
            return Object.freeze({
                name: entry.name,
                isDisabled: entry.isDisabled ?? false,
                action: entry.action,
            });
        }),
    );
}

export function assertSynchronousMenuResult(result: unknown): void {
    if (
        result !== null &&
        (typeof result === 'object' || typeof result === 'function') &&
        typeof (result as { then?: unknown }).then === 'function'
    ) {
        // This contract rejects async callbacks but must still observe a returned rejection.
        void Promise.resolve(result).catch(() => undefined);
        throw new Error('Column menu callbacks must be synchronous');
    }
}
