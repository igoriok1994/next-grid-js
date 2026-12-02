import type { Grid } from '../Grid';
import type { BodyMenuEntry } from '../BodyMenuController';
import { assertSynchronousMenuResult } from '../ColumnMenuItems';
import { normalizeMenuItemDefs, resolveMenuEntries, type MenuEntryItem } from '../MenuItems';
import type {
    BodyMenuBuiltinId,
    BodyMenuParams,
    BodyMenuTarget,
    MenuBuiltinItem,
    MenuItemDef,
} from '../../types';
import { requiredMenuModule } from '../modules/ModuleRequirements.ts';

type GridOwner<T extends object> = Grid<T>;

/** Narrow pipeline state used by BodyMenuCommands; the pipeline remains its owner. */
export interface BodyMenuCommandsHost<T extends object> {
    readonly api: GridOwner<T>;
    readonly bodyMenuOptions: GridOwner<T>['bodyMenuOptions'];
    readonly commandPipeline: GridOwner<T>['commandPipeline'];
    readonly bodyMenuModules: GridOwner<T>['bodyMenuModules'];
}

/** The default list groups clipboard and export items, with a separator between them. */
function withGroupSeparators(
    items: readonly Readonly<MenuBuiltinItem<BodyMenuBuiltinId>>[],
): readonly Readonly<MenuItemDef<BodyMenuBuiltinId, never>>[] {
    const result: Readonly<MenuItemDef<BodyMenuBuiltinId, never>>[] = [];
    let previousGroup: string | null = null;
    for (const item of items) {
        const group = item.id.startsWith('export-') ? 'export' : 'clipboard';
        if (previousGroup !== null && group !== previousGroup) result.push({ kind: 'separator' });
        result.push(item);
        previousGroup = group;
    }
    return result;
}

/** Body menu entry construction. Popup lifetime and focus stay in BodyMenuController. */
export class BodyMenuCommands<T extends object> {
    private readonly host: BodyMenuCommandsHost<T>;
    /** Core and module built-ins, resolved on first use; modules are fixed at construction. */
    private builtinIds: readonly BodyMenuBuiltinId[] | null = null;

    constructor(host: BodyMenuCommandsHost<T>) {
        this.host = host;
    }

    private getBuiltinIds(): readonly BodyMenuBuiltinId[] {
        this.builtinIds ??= Object.freeze(
            this.host.bodyMenuModules.flatMap((module) => module.ids as BodyMenuBuiltinId[]),
        );
        return this.builtinIds;
    }

    /** Whether a menu can have items at all, so the grid knows when to keep the native menu. */
    hasItems(): boolean {
        const options = this.host.bodyMenuOptions;
        return (
            options !== false &&
            (options.getMenuItems !== undefined || this.defaultIds().length > 0)
        );
    }

    /**
     * Every built-in belongs to a module: clipboard items need `clipboard`, and export items
     * follow the formats of `dataExport`, so a grid with neither has no default items.
     */
    private defaultIds(): readonly BodyMenuBuiltinId[] {
        return this.host.bodyMenuModules.flatMap(
            (module) => module.defaultIds as BodyMenuBuiltinId[],
        );
    }

    getEntries(target: Readonly<BodyMenuTarget>, isInSelection: boolean): readonly BodyMenuEntry[] {
        const options = this.host.bodyMenuOptions;
        if (options === false) return Object.freeze([]);
        const getMenuItems = options.getMenuItems;
        const params: Readonly<BodyMenuParams<T>> = Object.freeze({
            target,
            isInSelection,
            api: this.host.api,
        });
        const defaultItems = Object.freeze(
            this.defaultIds().map((id) => Object.freeze({ kind: 'builtin' as const, id })),
        );
        const items = this.host.commandPipeline.runMenuProvider(() => {
            const result = getMenuItems
                ? getMenuItems(Object.freeze({ params, defaultItems }))
                : withGroupSeparators(defaultItems);
            assertSynchronousMenuResult(result);
            return normalizeMenuItemDefs<BodyMenuBuiltinId, BodyMenuParams<T>>(
                result,
                this.getBuiltinIds(),
                requiredMenuModule,
            );
        });
        const builtins = new Map<BodyMenuBuiltinId, MenuEntryItem<'bodyMenuAction'>>();
        for (const item of items)
            if (item.kind === 'builtin')
                builtins.set(item.id, this.builtin(item.id, target, isInSelection));
        return resolveMenuEntries(items, builtins, (item, index) =>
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

    /** A built-in entry, created by the module that owns the id. */
    private builtin(
        id: BodyMenuBuiltinId,
        target: Readonly<BodyMenuTarget>,
        isInSelection: boolean,
    ): MenuEntryItem<'bodyMenuAction'> {
        const module = this.host.bodyMenuModules.find((entry) => entry.ids.includes(id));
        // normalizeMenuItemDefs accepts only installed ids, so an owner exists.
        return module!.createItem(id, target, isInSelection);
    }
}
