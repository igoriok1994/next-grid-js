import type { Grid } from '../Grid';
import { type ColumnMenuEntry } from '../ColumnMenuController';
import {
    createBuiltinMenuItems,
    normalizeCustomMenuItems,
    assertSynchronousMenuResult,
    type ColumnMenuCommand,
} from '../ColumnMenuItems';

type GridOwner<T extends object> = Grid<T>;

/** Narrow pipeline state and operations used by ColumnMenuCommands; the pipeline remains their owner. */
export interface ColumnMenuCommandsHost<T extends object> {
    readonly api: GridOwner<T>;
    readonly columnMenuOptions: GridOwner<T>['columnMenuOptions'];
    readonly columnModel: GridOwner<T>['columnModel'];
    readonly commandPipeline: GridOwner<T>['commandPipeline'];
    readonly stateModel: GridOwner<T>['stateModel'];
    readonly supportsProcessing: GridOwner<T>['supportsProcessing'];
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
        const entries: ColumnMenuEntry[] = createBuiltinMenuItems({
            colId: id,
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
                key: item.key,
                name: item.name,
                isDisabled: item.isDisabled,
                operation: 'columnMenuCommand' as const,
                run: (): void => this.executeMenuCommand(item.command),
            }),
        );
        const provider =
            this.host.columnMenuOptions === false
                ? undefined
                : this.host.columnMenuOptions.getItems;
        if (provider) {
            const custom = this.host.commandPipeline.runMenuProvider(() => {
                const result = provider(params);
                assertSynchronousMenuResult(result);
                return normalizeCustomMenuItems<T>(result);
            });
            custom.forEach((item, index) =>
                entries.push(
                    Object.freeze({
                        key: `custom-${index}`,
                        name: item.name,
                        isDisabled: item.isDisabled,
                        operation: 'columnMenuAction',
                        run: (): unknown => item.action(params),
                    }),
                ),
            );
        }
        return Object.freeze(entries);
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
