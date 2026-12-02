import type { CommandTransactions } from './CommandTransactions';
import type { HierarchyCommands } from './HierarchyCommands';
import type { DataCommands } from './DataCommands';
import type { GridCommandPipeline } from '../GridCommandPipeline';
import {
    ColumnModel,
    getMovedColumnPatch,
    type PreparedColumnTransaction,
} from '../../model/ColumnModel.ts';
import type { ColumnLayoutContext } from '../../model/ColumnLayout.ts';
import { distributeColumnWidths } from '../../model/ColumnLayout.ts';
import { GridValueError } from '../../model/ValueService.ts';
import type {
    GridEventSource,
    GridState,
    ColumnState,
    ColumnStatePatch,
    ColumnPin,
} from '../../types.ts';
import { RemoteRowModel } from '../../model/RemoteRowModel.ts';

type Pipeline<T extends object> = GridCommandPipeline<T>;

/** Narrow pipeline state and operations used by ColumnCommands; the pipeline remains their owner. */
export interface ColumnCommandsHost<T extends object> {
    readonly applyStatePatch: DataCommands<T>['applyStatePatch'];
    readonly assertCanMutate: Pipeline<T>['assertCanMutate'];
    readonly columnModel: Pipeline<T>['columnModel'];
    readonly emitValueError: Pipeline<T>['emitValueError'];
    readonly finishMutation: CommandTransactions<T>['finishMutation'];
    readonly focusModel: Pipeline<T>['focusModel'];
    readonly getClientHierarchy: HierarchyCommands<T>['getClientHierarchy'];
    readonly getHierarchyView: HierarchyCommands<T>['getHierarchyView'];
    readonly getIdentityModel: Pipeline<T>['getIdentityModel'];
    readonly getState: Pipeline<T>['getState'];
    readonly hierarchy: Pipeline<T>['hierarchy'];
    readonly hooks: Pipeline<T>['hooks'];
    readonly navigationCommands: Pipeline<T>['navigationCommands'];
    readonly pivotCommands: Pipeline<T>['pivotCommands'];
    readonly preparePresentation: CommandTransactions<T>['preparePresentation'];
    readonly rowModel: Pipeline<T>['rowModel'];
    readonly runValueProcessing: Pipeline<T>['runValueProcessing'];
    readonly selectionCommands: Pipeline<T>['selectionCommands'];
    readonly selectionModel: Pipeline<T>['selectionModel'];
    readonly stateModel: Pipeline<T>['stateModel'];
}

/** Column state, pinning, visibility, order, width, flex, fit and autosize. Uses the existing measurement hooks and the shared column transaction path. */
export class ColumnCommands<T extends object> {
    private readonly host: ColumnCommandsHost<T>;

    constructor(host: ColumnCommandsHost<T>) {
        this.host = host;
    }

    applyColumnState(state: Readonly<ColumnState>, source: GridEventSource): void {
        this.host.applyStatePatch({ version: 2, columns: state }, source);
    }

    applyColumnStatePatch(patch: Readonly<ColumnStatePatch>, source: GridEventSource): void {
        this.host.assertCanMutate();
        const previousState = this.host.getState();
        const hierarchyCounts = this.host.getHierarchyView()?.getCounts();
        const count = this.captureDisplayedRowCount();
        const columns = this.host.columnModel.prepareColumnState(
            patch,
            this.captureColumnContext(count),
        );
        if (!columns || columns.state === previousState.columns) return;
        const pending = this.host.selectionCommands.prepareInteractionSource(
            source,
            columns.layout,
        );
        const presentation = this.host.preparePresentation(
            this.host.stateModel.getCommittedState(),
            columns,
            count,
            hierarchyCounts?.visibleNodes,
            this.host.rowModel,
            hierarchyCounts?.eligibleRows,
            hierarchyCounts ? hierarchyCounts.sourceRows : undefined,
            undefined,
            undefined,
            this.host.getClientHierarchy() ?? undefined,
            undefined,
            // Column state never changes row order, membership or height callback inputs.
            { heightUnchanged: true },
        );
        const focus = pending
            ? pending.focus
            : this.host.navigationCommands.prepareFocusReconcile(
                  this.host.rowModel,
                  this.host.getIdentityModel(),
                  columns.layout,
                  count,
                  source,
                  undefined,
                  undefined,
                  presentation,
              );
        const contentSelection = presentation.fullWidth
            ? this.host.runValueProcessing(() =>
                  this.host.selectionCommands.prepareContentSelection(
                      pending?.selection ?? null,
                      presentation,
                      pending?.identity ?? this.host.getIdentityModel(),
                      pending?.model ?? this.host.selectionModel,
                  ),
              )
            : (pending?.selection ?? null);
        const selection = this.host.selectionCommands.prepareSpanSelection(
            presentation,
            source,
            contentSelection,
            pending?.model ?? this.host.selectionModel,
        );
        pending?.assertCanCommit();
        this.host.columnModel.assertCanCommit(columns);
        if (selection) (pending?.model ?? this.host.selectionModel)!.assertCanCommit(selection);
        if (focus) this.host.focusModel.assertCanCommit(focus);
        if (pending) {
            this.host.selectionCommands.acceptInteractionSource(pending);
        }
        if (selection) this.host.selectionModel!.commitPrepared(selection);
        if (pending || selection) this.host.selectionCommands.retainSelectedIdentities();
        this.host.columnModel.commitPrepared(columns);
        this.host.navigationCommands.commitReconciledFocus(focus);
        this.host.finishMutation({
            source,
            state: this.host.stateModel.getCommittedState(),
            change: null,
            columns,
            previousState,
            rowMutation: false,
            presentation,
            selection,
            focus,
        });
    }

    /**
     * Commits the layout of staged column definitions when no data path did: names, renderers,
     * flags and added or removed columns that change no row. The pending definition change
     * reports the column, range and edit changes against the state before `setColumnDefs`.
     */
    commitDefinitionLayout(previousState: Readonly<GridState>, source: GridEventSource): void {
        const hierarchyCounts = this.host.getHierarchyView()?.getCounts();
        const count = this.captureDisplayedRowCount();
        const columns = this.host.columnModel.prepareReflow(this.captureColumnContext(count));
        if (!columns) throw new Error('Staged column definitions produced no column transaction');
        const presentation = this.host.preparePresentation(
            this.host.stateModel.getCommittedState(),
            columns,
            count,
            hierarchyCounts?.visibleNodes,
            this.host.rowModel,
            hierarchyCounts?.eligibleRows,
            hierarchyCounts ? hierarchyCounts.sourceRows : undefined,
            undefined,
            undefined,
            this.host.getClientHierarchy() ?? undefined,
        );
        const focus = this.host.navigationCommands.prepareFocusReconcile(
            this.host.rowModel,
            this.host.getIdentityModel(),
            columns.layout,
            count,
            source,
            undefined,
            undefined,
            presentation,
        );
        const contentSelection = presentation.fullWidth
            ? this.host.runValueProcessing(() =>
                  this.host.selectionCommands.prepareContentSelection(
                      null,
                      presentation,
                      this.host.getIdentityModel(),
                      this.host.selectionModel,
                  ),
              )
            : null;
        const selection = this.host.selectionCommands.prepareSpanSelection(
            presentation,
            source,
            contentSelection,
            this.host.selectionModel,
        );
        this.host.columnModel.assertCanCommit(columns);
        if (selection) this.host.selectionModel!.assertCanCommit(selection);
        if (focus) this.host.focusModel.assertCanCommit(focus);
        if (selection) {
            this.host.selectionModel!.commitPrepared(selection);
            this.host.selectionCommands.retainSelectedIdentities();
        }
        this.host.columnModel.commitPrepared(columns);
        this.host.navigationCommands.commitReconciledFocus(focus);
        this.host.finishMutation({
            source,
            state: this.host.stateModel.getCommittedState(),
            change: null,
            columns: null,
            previousState,
            rowMutation: false,
            presentation,
            selection,
            focus,
        });
    }

    resetColumnState(source: GridEventSource): void {
        this.host.assertCanMutate();
        const columns = this.host.columnModel.prepareReset(
            this.captureColumnContext(this.captureDisplayedRowCount()),
        );
        if (columns) this.applyColumnState(columns.state, source);
    }

    setColumnWidth(colId: string, width: number, source: GridEventSource): void {
        this.applyColumnStatePatch({ version: 1, columns: [{ colId, width, flex: null }] }, source);
    }

    setColumnVisibility(colId: string, isVisible: boolean, source: GridEventSource): void {
        this.applyColumnStatePatch({ version: 1, columns: [{ colId, isVisible }] }, source);
    }

    moveColumn(colId: string, targetIndex: number, source: GridEventSource): void {
        this.host.assertCanMutate();
        const column = this.host.columnModel.getVisualColumnById(colId);
        if (!column) throw new Error(`Unknown column "${colId}"`);
        if (!column.isMovable) throw new Error(`Column "${colId}" is not movable`);
        this.applyColumnStatePatch(
            getMovedColumnPatch(this.host.columnModel.getColumnState(), colId, targetIndex),
            source,
        );
    }

    setColumnFlex(colId: string, flex: number | null, source: GridEventSource): void {
        this.applyColumnStatePatch({ version: 1, columns: [{ colId, flex }] }, source);
    }

    setColumnPinned(colId: string, pinned: ColumnPin, source: GridEventSource): void {
        this.applyColumnStatePatch({ version: 1, columns: [{ colId, pinned }] }, source);
    }

    sizeColumnsToFit(ids: readonly string[] | undefined, source: GridEventSource): void {
        this.host.assertCanMutate();
        const context = this.captureColumnContext(this.captureDisplayedRowCount());
        if (!context.isMeasurable && ids?.length !== 0)
            throw new Error('Column fit requires a measurable viewport');
        const layout =
            this.host.columnModel.prepareReflow(context)?.layout ??
            this.host.columnModel.getLayoutSnapshot();
        const targets = this.validateSizingIds(
            ids ?? layout.center.columns.map((column) => column.colId),
        );
        if (targets.length === 0) return;
        const selected = new Set(targets.map((column) => column.colId));
        if (targets.some((column) => !column.isVisible || column.pinned !== null))
            throw new Error('Column fit targets must be visible and unpinned');
        const fixed = layout.center.columns
            .filter((column) => !selected.has(column.colId))
            .reduce((sum, column) => sum + column.width, 0);
        const widths = distributeColumnWidths(
            targets.map((column) => ({
                weight:
                    layout.center.columns.find((item) => item.colId === column.colId)?.width ??
                    column.width,
                minWidth: column.minWidth,
                maxWidth: column.maxWidth,
            })),
            Math.max(0, layout.center.clipWidth - fixed),
            true,
        );
        this.applyColumnStatePatch(
            {
                version: 1,
                columns: targets.map((column, index) => ({
                    colId: column.colId,
                    width:
                        Math.abs(widths[index] - column.width) < 1e-7
                            ? column.width
                            : widths[index],
                    flex: null,
                })),
            },
            source,
        );
    }

    autoSizeColumns(ids: readonly string[], source: GridEventSource): void {
        this.host.assertCanMutate();
        const targets = this.validateSizingIds(ids);
        if (targets.length === 0) return;
        const measure = this.host.hooks.measureColumnWidths;
        if (!measure) throw new Error('Column autosize requires a grid measurement owner');
        let widths: readonly number[];
        try {
            widths = this.host.runValueProcessing(() => measure(ids));
        } catch (error) {
            if (error instanceof GridValueError) this.host.emitValueError(error, source);
            throw error;
        }
        if (
            widths.length !== targets.length ||
            widths.some((width) => !Number.isFinite(width) || width < 0)
        ) {
            throw new Error('Column measurement returned invalid widths');
        }
        this.applyColumnStatePatch(
            {
                version: 1,
                columns: targets.map((column, index) => ({
                    colId: column.colId,
                    width: Math.max(
                        column.minWidth,
                        Math.min(column.maxWidth ?? Infinity, widths[index]),
                    ),
                    flex: null,
                })),
            },
            source,
        );
    }

    private validateSizingIds(
        ids: readonly string[],
    ): readonly Readonly<ReturnType<ColumnModel<T>['getColumns']>[number]>[] {
        if (!Array.isArray(ids)) throw new Error('Column sizing IDs must be an array');
        const seen = new Set<string>();
        return ids.map((id) => {
            const column = this.host.columnModel.getVisualColumnById(id);
            if (!column) throw new Error(`Unknown column "${id}"`);
            if (column.kind === 'selection') throw new Error('Selection column cannot be sized');
            if (seen.has(id)) throw new Error(`Duplicate column "${id}"`);
            seen.add(id);
            return column;
        });
    }

    captureDisplayedRowCount(): number {
        const pivot = this.host.pivotCommands.getView();
        if (pivot) return pivot.getCounts().pageRows;
        if (this.host.rowModel instanceof RemoteRowModel && this.host.rowModel.getHierarchyStore())
            return this.host.rowModel.getDisplayedRowCount();
        if (this.host.hierarchy) return this.host.hierarchy.getCounts().pageNodes;
        return this.host.runValueProcessing(() => this.host.rowModel.getDisplayedRowCount());
    }

    captureColumnContext(rowCount: number): Readonly<ColumnLayoutContext> {
        return (
            this.host.hooks.captureColumnContext?.(rowCount) ??
            this.host.columnModel.getLayoutSnapshot().context
        );
    }

    prepareColumns(
        state: Readonly<ColumnState> | undefined,
        rowCount: number,
    ): PreparedColumnTransaction<T> | null {
        const context = this.captureColumnContext(rowCount);
        const columns =
            state === undefined
                ? this.host.columnModel.prepareReflow(context)
                : this.host.columnModel.prepareColumnRestore(state, context);
        return columns;
    }
}
