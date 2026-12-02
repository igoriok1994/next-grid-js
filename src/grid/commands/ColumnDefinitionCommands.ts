import type { CommandTransactions } from './CommandTransactions';
import type { ColumnCommands } from './ColumnCommands';
import type { DataCommands } from './DataCommands';
import type { GridCommandPipeline } from '../GridCommandPipeline';
import type { PreparedColumnDefinitions } from '../../model/ColumnModel.ts';
import type { SelectionChange } from '../../model/SelectionModel.ts';
import type { GridStateChange } from '../GridStateModel.ts';
import { isAsyncRowModel } from '../../model/AsyncRowModel.ts';
import type {
    ColumnDef,
    ColumnDefinitionsUpdate,
    FilterModel,
    GridEventSource,
    GridState,
    SelectionState,
} from '../../types.ts';

type Pipeline<T extends object> = GridCommandPipeline<T>;

/**
 * What a definition change adds to the mutation that delivers it. The command sets it before it
 * hands off to an existing path (refresh, state, column) and `prepareMutationDelivery` takes it,
 * so the one delivery reports the column, pruning and selection changes against the state from
 * before the call.
 */
export interface PendingDefinitionChange {
    readonly previousState: Readonly<GridState>;
    /** The column state changed (columns were added, removed or reordered). */
    readonly columns: boolean;
    /** Sort and filter pruning committed before a refresh. */
    readonly processing: Readonly<GridStateChange> | null;
    /** Ranges pruned of removed columns, committed before the hand-off. */
    readonly selection: Readonly<SelectionChange> | null;
    /** An edit of a removed or redefined column ends. */
    readonly endEdit: boolean;
}

/** Narrow pipeline state and operations used by ColumnDefinitionCommands. */
export interface ColumnDefinitionCommandsHost<T extends object> {
    readonly applyStatePatch: DataCommands<T>['applyStatePatch'];
    readonly assertCanMutate: Pipeline<T>['assertCanMutate'];
    readonly columnCommands: ColumnCommands<T>;
    readonly columnModel: Pipeline<T>['columnModel'];
    readonly finishMutation: CommandTransactions<T>['finishMutation'];
    readonly getEditSession: Pipeline<T>['getEditSession'];
    readonly getState: Pipeline<T>['getState'];
    readonly hooks: Pipeline<T>['hooks'];
    readonly pivotCommands: Pipeline<T>['pivotCommands'];
    readonly refreshRows: DataCommands<T>['refreshRows'];
    readonly rowModel: Pipeline<T>['rowModel'];
    readonly rowSelection: Pipeline<T>['rowSelection'];
    readonly selectionModel: Pipeline<T>['selectionModel'];
    readonly spanCommands: Pipeline<T>['spanCommands'];
    readonly stateModel: Pipeline<T>['stateModel'];
    pendingDefinitionChange: Readonly<PendingDefinitionChange> | null;
}

/** Replaces column definitions as one transaction through the existing command paths. */
export class ColumnDefinitionCommands<T extends object> {
    private readonly host: ColumnDefinitionCommandsHost<T>;

    constructor(host: ColumnDefinitionCommandsHost<T>) {
        this.host = host;
    }

    setColumnDefs(
        columnDefs: readonly ColumnDef<T>[],
        update: Readonly<ColumnDefinitionsUpdate<T>>,
        source: GridEventSource,
    ): void {
        this.host.assertCanMutate();
        if (typeof update !== 'object' || update === null || Array.isArray(update))
            throw new Error('Column definition options must be an object');
        for (const key of Object.keys(update))
            if (key !== 'columnGroups' && key !== 'defaultColDef')
                throw new Error(`Column definition options have unknown property "${key}"`);
        const model = this.host.columnModel;
        const prepared =
            update.defaultColDef === undefined
                ? model.prepareDefinitions(columnDefs)
                : model.prepareDefinitions(columnDefs, update.defaultColDef);
        const groupsChanged = update.columnGroups !== undefined || prepared.structural;
        if (!prepared.changed && !groupsChanged) return;
        this.assertRemovable(prepared);
        const groups = groupsChanged
            ? (this.host.hooks.stageColumnGroups?.(update.columnGroups, prepared.columnIds) ?? null)
            : null;
        const previousState = this.host.getState();
        const committed = this.host.stateModel.getCommittedState();
        const removed = new Set(prepared.removed);
        const sort = committed.sort.filter((item) => !removed.has(item.colId));
        const filters: FilterModel = Object.fromEntries(
            Object.entries(committed.filters).filter(([colId]) => !removed.has(colId)),
        );
        const pruned =
            sort.length !== committed.sort.length ||
            Object.keys(filters).length !== Object.keys(committed.filters).length;
        const ranges = this.pruneRanges(removed);
        const edit = this.host.getEditSession();
        const endEdit =
            edit !== null &&
            (removed.has(edit.colId) || prepared.editingChanged.includes(edit.colId));
        const reprocess =
            !isAsyncRowModel(this.host.rowModel) &&
            (prepared.processingChanged.length > 0 ||
                (committed.quickFilter !== '' && prepared.structural));

        model.stageDefinitions(prepared);
        // In pivot the sort names result columns.
        const hasSortColumn = (colId: string): boolean => model.hasVisualColumn(colId);
        let processing: Readonly<GridStateChange> | null = null;
        let selection: Readonly<SelectionChange> | null = null;
        const suspended = this.host.pivotCommands.getSuspended();
        try {
            // A pivot restores the source columns on exit: their widths follow the new bounds.
            if (suspended) {
                const columns = model.clampColumnWidths(suspended.columns);
                if (columns !== suspended.columns)
                    this.host.pivotCommands.replaceSuspended(
                        Object.freeze({ ...suspended, columns }),
                    );
            }
            // The kept sort and filters must stay valid for the new definitions (a sorted column
            // made unsortable, a filtered one unfilterable or of another type), also when no
            // rows are reprocessed: remote models and display-only changes.
            this.host.stateModel.preparePatch({ version: 1, sort, filters }, hasSortColumn);
            // A pivot keeps the source sort for its exit.
            for (const item of suspended?.sort ?? [])
                if (
                    !removed.has(item.colId) &&
                    model.getColumnById(item.colId)?.isSortable === false
                )
                    throw new Error(`Column "${item.colId}" is not sortable`);
            if (ranges) {
                selection = this.host.selectionModel!.prepareRanges(ranges);
                if (selection) this.host.selectionModel!.commitPrepared(selection);
            }
            if (reprocess && pruned) {
                processing = this.host.stateModel.preparePatch(
                    { version: 1, sort, filters },
                    hasSortColumn,
                );
                if (processing) this.host.stateModel.commitPrepared(processing);
            }
            this.host.pendingDefinitionChange = Object.freeze({
                previousState,
                columns: prepared.stateChanged,
                processing,
                selection,
                endEdit,
            });
            if (reprocess) this.host.refreshRows();
            else if (pruned) this.host.applyStatePatch({ version: 1, sort, filters }, source);
            // A path that committed no column transaction leaves the layout to this one.
            if (model.hasStagedLayout())
                this.host.columnCommands.commitDefinitionLayout(previousState, source);
            model.acceptStagedDefinitions();
            groups?.accept();
        } catch (error) {
            if (model.discardStagedDefinitions()) {
                groups?.discard();
                this.host.pivotCommands.replaceSuspended(suspended);
                if (processing)
                    this.host.stateModel.commitPrepared(
                        this.host.stateModel.preparePatch(
                            { version: 1, sort: committed.sort, filters: committed.filters },
                            hasSortColumn,
                        )!,
                    );
                if (selection)
                    this.host.selectionModel!.commitPrepared(
                        this.host.selectionModel!.prepareRanges(
                            selection.previousSelection.ranges,
                        )!,
                    );
            } else groups?.accept();
            throw error;
        } finally {
            this.host.pendingDefinitionChange = null;
        }
    }

    /** Refuses removing a column that configuration, not view state, still names. */
    private assertRemovable(prepared: Readonly<PreparedColumnDefinitions>): void {
        if (!prepared.removed.length) return;
        const removed = new Set(prepared.removed);
        const options = this.host.rowSelection;
        if (options && options.checkboxColId !== undefined && removed.has(options.checkboxColId))
            throw new Error(`Column "${options.checkboxColId}" is the checkbox column`);
        const hierarchy = this.host.getState().hierarchy;
        if (hierarchy.mode !== 'flat')
            for (const colId of [
                ...hierarchy.columns,
                ...hierarchy.valueColumns.map((value) => value.colId),
            ])
                if (removed.has(colId))
                    throw new Error(`Column "${colId}" is used by row grouping`);
        for (const span of this.host.spanCommands?.declarations ?? [])
            for (const colId of [span.anchor.colId, ...span.colIds])
                if (removed.has(colId))
                    throw new Error(`Column "${colId}" is used by cell span "${span.spanId}"`);
    }

    /** Ranges without removed columns, or null when no range names one. */
    private pruneRanges(removed: ReadonlySet<string>): SelectionState['ranges'] | null {
        const selection = this.host.selectionModel?.getSnapshot();
        if (
            !removed.size ||
            !selection?.ranges.some((range) => range.colIds.some((id) => removed.has(id)))
        )
            return null;
        const ranges: SelectionState['ranges'][number][] = [];
        for (const range of selection.ranges) {
            const colIds = range.colIds.filter((id) => !removed.has(id));
            if (!colIds.length) continue;
            ranges.push({
                ...range,
                colIds,
                anchor: removed.has(range.anchor.colId)
                    ? { ...range.anchor, colId: colIds[0] }
                    : range.anchor,
                focus: removed.has(range.focus.colId)
                    ? { ...range.focus, colId: colIds[colIds.length - 1] }
                    : range.focus,
            } as SelectionState['ranges'][number]);
        }
        return ranges as SelectionState['ranges'];
    }
}
