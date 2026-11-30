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
    readonly clipboardController: GridOwner<T>['clipboardController'];
}

/** Every body menu built-in. `copy-with-headers` is available by id only. */
export const BODY_MENU_BUILTIN_IDS: readonly BodyMenuBuiltinId[] = Object.freeze([
    'copy',
    'copy-row',
    'copy-with-headers',
    'paste',
]);
/** The default list when `clipboard` is set. */
const BODY_MENU_DEFAULT_IDS: readonly BodyMenuBuiltinId[] = Object.freeze([
    'copy',
    'copy-row',
    'paste',
]);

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
            (options.getMenuItems !== undefined || this.defaultIds().length > 0)
        );
    }

    /** Built-ins act through the clipboard, so a grid without it has no default items. */
    private defaultIds(): readonly BodyMenuBuiltinId[] {
        return this.host.clipboardController ? BODY_MENU_DEFAULT_IDS : [];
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
                : defaultItems;
            assertSynchronousMenuResult(result);
            return normalizeMenuItemDefs<BodyMenuBuiltinId, BodyMenuParams<T>>(
                result,
                BODY_MENU_BUILTIN_IDS,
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

    /**
     * A built-in entry. Availability is checked when the menu opens; the item runs the frozen
     * target, and its asynchronous clipboard work reports its own errors.
     */
    private builtin(
        id: BodyMenuBuiltinId,
        target: Readonly<BodyMenuTarget>,
        isInSelection: boolean,
    ): MenuEntryItem<'bodyMenuAction'> {
        const clipboard = this.host.clipboardController;
        const entry = (
            name: string,
            isAvailable: boolean,
            run: () => Promise<unknown>,
        ): MenuEntryItem<'bodyMenuAction'> =>
            Object.freeze({
                kind: 'item',
                key: id,
                name,
                isDisabled: !isAvailable,
                operation: 'bodyMenuAction',
                run: (): void => {
                    void run();
                },
            });
        if (id === 'paste')
            return entry('Paste', clipboard?.canPasteTarget(target, isInSelection) ?? false, () =>
                clipboard!.pasteTarget(target, isInSelection),
            );
        const rows = id === 'copy-row';
        const request = Object.freeze({
            target,
            isInSelection,
            rows,
            headers: id === 'copy-with-headers',
        });
        const name =
            id === 'copy-with-headers'
                ? 'Copy with headers'
                : rows
                  ? 'Copy row'
                  : isInSelection
                    ? 'Copy selection'
                    : 'Copy cell';
        return entry(name, clipboard?.canCopyTarget(request) ?? false, () =>
            clipboard!.copyTarget(request),
        );
    }
}
