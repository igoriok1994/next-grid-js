import type { Grid } from '../Grid';
import type { BodyMenuEntry } from '../BodyMenuController';
import { assertSynchronousMenuResult } from '../ColumnMenuItems';
import { normalizeMenuItemDefs, resolveMenuEntries, type MenuEntryItem } from '../MenuItems';
import type { BodyMenuBuiltinId, BodyMenuParams, BodyMenuTarget } from '../../types';

type GridOwner<T extends object> = Grid<T>;

/** Narrow pipeline state used by BodyMenuCommands; the pipeline remains its owner. */
export interface BodyMenuCommandsHost<T extends object> {
    readonly api: GridOwner<T>;
    readonly bodyMenuOptions: GridOwner<T>['bodyMenuOptions'];
    readonly commandPipeline: GridOwner<T>['commandPipeline'];
}

/** Body menu built-ins, in default order. Built-in items are added with their commands. */
const BODY_MENU_BUILTIN_IDS: readonly BodyMenuBuiltinId[] = Object.freeze([]);

/** Body menu entry construction. Popup lifetime and focus stay in BodyMenuController. */
export class BodyMenuCommands<T extends object> {
    private readonly host: BodyMenuCommandsHost<T>;

    constructor(host: BodyMenuCommandsHost<T>) {
        this.host = host;
    }

    /** Whether a menu can have items at all, so the grid knows when to keep the native menu. */
    hasItems(): boolean {
        const options = this.host.bodyMenuOptions;
        return (
            options !== false &&
            (options.getMenuItems !== undefined || BODY_MENU_BUILTIN_IDS.length > 0)
        );
    }

    getEntries(target: Readonly<BodyMenuTarget>, isInSelection: boolean): readonly BodyMenuEntry[] {
        const options = this.host.bodyMenuOptions;
        if (options === false || !options.getMenuItems) return Object.freeze([]);
        const getMenuItems = options.getMenuItems;
        const params: Readonly<BodyMenuParams<T>> = Object.freeze({
            target,
            isInSelection,
            api: this.host.api,
        });
        const input = Object.freeze({
            params,
            defaultItems: Object.freeze(
                BODY_MENU_BUILTIN_IDS.map((id) => Object.freeze({ kind: 'builtin' as const, id })),
            ),
        });
        const items = this.host.commandPipeline.runMenuProvider(() => {
            const result = getMenuItems(input);
            assertSynchronousMenuResult(result);
            return normalizeMenuItemDefs<BodyMenuBuiltinId, BodyMenuParams<T>>(
                result,
                BODY_MENU_BUILTIN_IDS,
            );
        });
        return resolveMenuEntries(
            items,
            new Map<BodyMenuBuiltinId, MenuEntryItem<'bodyMenuAction'>>(),
            (item, index) =>
                Object.freeze({
                    kind: 'item',
                    key: `custom-${index}`,
                    name: item.name,
                    isDisabled: item.isDisabled,
                    operation: 'bodyMenuAction',
                    run: (): unknown => item.action(params),
                }),
        );
    }
}
