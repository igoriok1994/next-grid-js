import type { Grid } from '../Grid';
import { type ColumnMenuEntry } from '../ColumnMenuController';
import {
    COLUMN_MENU_BUILTIN_IDS,
    createBuiltinMenuItems,
    normalizeCustomMenuItems,
    assertSynchronousMenuResult,
    type ColumnMenuCommand,
} from '../ColumnMenuItems';
import {
    normalizeMenuItemDefs,
    resolveMenuEntries,
    type MenuEntryItem,
    type NormalizedMenuItem,
} from '../MenuItems';
import type { ColumnMenuBuiltinId, ColumnMenuParams } from '../../types';

type ColumnMenuOperation = 'columnMenuCommand' | 'columnMenuAction';

type GridOwner<T extends object> = Grid<T>;

/** Narrow pipeline state and operations used by ColumnMenuCommands; the pipeline remains their owner. */
export interface ColumnMenuCommandsHost<T extends object> {
    readonly api: GridOwner<T>;
    readonly columnMenuOptions: GridOwner<T>['columnMenuOptions'];
    readonly columnModel: GridOwner<T>['columnModel'];
    readonly commandPipeline: GridOwner<T>['commandPipeline'];
    readonly stateModel: GridOwner<T>['stateModel'];
    readonly supportsProcessing: GridOwner<T>['supportsProcessing'];
    readonly text: GridOwner<T>['text'];
}

/** Column menu entry construction and dispatch. Preserves the provider guard, custom parameters, built-in commands and the ui event source; popup lifetime and focus stay in ColumnMenuController. */
export class ColumnMenuCommands<T extends object> {
    private readonly host: ColumnMenuCommandsHost<T>;

    constructor(host: ColumnMenuCommandsHost<T>) {
        this.host = host;
    }

    getEntries(id: string): readonly ColumnMenuEntry[] {
        const column = this.host.columnModel.getVisualColumnById(id);
        if (!column) throw new Error(`Unknown menu column "${id}"`);
        const columns = this.host.columnModel.getColumnState().columns;
        const authored = columns.find((item) => item.colId === id)!;
        const params = Object.freeze({
            colId: id,
            name: column.name,
            column: authored,
            api: this.host.api,
        });
        const builtins: MenuEntryItem<ColumnMenuOperation>[] = createBuiltinMenuItems({
            colId: id,
            text: this.host.text,
            isClientSide: this.host.supportsProcessing(),
            isSortable: column.isSortable,
            isResizable: column.isResizable,
            isMovable: column.isMovable,
            columns,
            resizableCenterIds: this.host.columnModel
                .getLayoutSnapshot()
                .center.columns.filter((item) => item.isResizable)
                .map((item) => item.colId),
            sort: this.host.stateModel.getCommittedState().sort,
        }).map((item) =>
            Object.freeze({
                kind: 'item' as const,
                key: item.key,
                name: item.name,
                isDisabled: item.isDisabled,
                operation: 'columnMenuCommand' as const,
                run: (): void => this.executeMenuCommand(item.command),
            }),
        );
        const options = this.host.columnMenuOptions;
        const items = options === false ? undefined : this.providerItems(options, params);
        const byId = new Map<ColumnMenuBuiltinId, MenuEntryItem<ColumnMenuOperation>>(
            builtins.map((entry) => [entry.key as ColumnMenuBuiltinId, entry]),
        );
        return resolveMenuEntries(
            items ??
                COLUMN_MENU_BUILTIN_IDS.map((id) =>
                    Object.freeze({ kind: 'builtin', id, name: undefined }),
                ),
            byId,
            (item, index) =>
                Object.freeze({
                    kind: 'item',
                    key: `custom-${index}`,
                    name: item.name,
                    isDisabled: item.isDisabled,
                    operation: 'columnMenuAction',
                    run: (): unknown => item.action(params),
                }),
        );
    }

    /**
     * The list a provider asks for, or undefined for the default list. `getItems` appends custom
     * items after the built-ins; `getMenuItems` returns the complete list.
     */
    private providerItems(
        options: Exclude<GridOwner<T>['columnMenuOptions'], false>,
        params: Readonly<ColumnMenuParams<T>>,
    ): readonly NormalizedMenuItem<ColumnMenuBuiltinId, ColumnMenuParams<T>>[] | undefined {
        const { getItems, getMenuItems } = options;
        if (getMenuItems) {
            const input = Object.freeze({
                params,
                defaultItems: Object.freeze(
                    COLUMN_MENU_BUILTIN_IDS.map((id) =>
                        Object.freeze({ kind: 'builtin' as const, id }),
                    ),
                ),
            });
            return this.host.commandPipeline.runMenuProvider(() => {
                const result = getMenuItems(input);
                assertSynchronousMenuResult(result);
                return normalizeMenuItemDefs<ColumnMenuBuiltinId, ColumnMenuParams<T>>(
                    result,
                    COLUMN_MENU_BUILTIN_IDS,
                );
            });
        }
        if (!getItems) return undefined;
        const custom = this.host.commandPipeline.runMenuProvider(() => {
            const result = getItems(params);
            assertSynchronousMenuResult(result);
            return normalizeCustomMenuItems<T>(result);
        });
        return Object.freeze([
            ...COLUMN_MENU_BUILTIN_IDS.map((id) =>
                Object.freeze({ kind: 'builtin' as const, id, name: undefined }),
            ),
            ...custom.map((item) => Object.freeze({ kind: 'custom' as const, ...item })),
        ]);
    }

    private executeMenuCommand(command: ColumnMenuCommand): void {
        switch (command.type) {
            case 'sort': {
                const sort = [...this.host.stateModel.getCommittedState().sort];
                const index = sort.findIndex((item) => item.colId === command.colId);
                if (command.direction === null) {
                    if (index >= 0) sort.splice(index, 1);
                } else {
                    const item = { colId: command.colId, direction: command.direction };
                    if (index >= 0) sort[index] = item;
                    else sort.push(item);
                }
                this.host.commandPipeline.applyStatePatch({ version: 1, sort }, 'ui');
                break;
            }
            case 'hide':
                this.host.commandPipeline.setColumnVisibility(command.colId, false, 'ui');
                break;
            case 'showAll':
                this.host.commandPipeline.applyColumnStatePatch(
                    {
                        version: 1,
                        columns: this.host.columnModel
                            .getColumnState()
                            .columns.map((column) => ({ colId: column.colId, isVisible: true })),
                    },
                    'ui',
                );
                break;
            case 'pin':
                this.host.commandPipeline.setColumnPinned(command.colId, command.pinned, 'ui');
                break;
            case 'autosize':
                this.host.commandPipeline.autoSizeColumns([command.colId], 'ui');
                break;
            case 'fit':
                this.host.commandPipeline.sizeColumnsToFit(command.colIds, 'ui');
                break;
            case 'reset':
                this.host.commandPipeline.resetColumnState('ui');
                break;
        }
    }
}
