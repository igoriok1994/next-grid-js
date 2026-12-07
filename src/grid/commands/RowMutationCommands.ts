import type { CommandTransactions } from './CommandTransactions';
import type { GridGroupingFeature } from '../modules/GridFeatures';
import type { PinnedRowCommands } from './PinnedRowCommands';
import type { HierarchyCommands } from './HierarchyCommands';
import type { PivotCommands } from './PivotCommands';
import type { GridCommandPipeline } from '../GridCommandPipeline';
import {
    prepareClientRowTransactions,
    type ClientRowTransactionCandidate,
} from '../../data/client/ClientRowTransactions.ts';
import { ClientSideRowModel } from '../../model/RowModel.ts';
import type {
    GridEventSource,
    RowDataTransaction,
    RowTransactionResult,
    CellValueChangeRecord,
    ValueChangeOrigin,
} from '../../types.ts';
import { UndoRedoModel, type HistoryReplay } from '../../model/UndoRedoModel.ts';
import { prepareRowHistory, type RowHistoryEntry } from '../../data/client/RowHistory.ts';
import type { HistoryOptions, HistoryChangedEvent } from '../../types.ts';
import { type PreparedTreeTransaction } from '../../data/hierarchy/TreeIngestion.ts';
import { describeRowTransaction, paginationStatesEqual } from './GridCommandSupport.ts';

type Pipeline<T extends object> = GridCommandPipeline<T>;

/** Narrow pipeline state and operations used by RowMutationCommands; the pipeline remains their owner. */
export interface RowMutationCommandsHost<T extends object> {
    /** The grouping module, or `missingGroupingModule` without it. */
    requireGrouping(): GridGroupingFeature;
    readonly assertCanMutate: Pipeline<T>['assertCanMutate'];
    cellAnchor: Pipeline<T>['cellAnchor'];
    readonly columnCommands: Pipeline<T>['columnCommands'];
    readonly columnModel: Pipeline<T>['columnModel'];
    readonly commitHierarchyView: HierarchyCommands<T>['commitHierarchyView'];
    readonly commitIdentity: Pipeline<T>['commitIdentity'];
    readonly commitPivotCommand: PivotCommands<T>['commitPivotCommand'];
    readonly createClientView: Pipeline<T>['createClientView'];
    readonly finishMutation: CommandTransactions<T>['finishMutation'];
    readonly getClientHierarchy: HierarchyCommands<T>['getClientHierarchy'];
    readonly getIdentityModel: Pipeline<T>['getIdentityModel'];
    readonly getPivotView: PivotCommands<T>['getPivotView'];
    readonly getState: Pipeline<T>['getState'];
    readonly hierarchy: Pipeline<T>['hierarchy'];
    readonly hierarchyRuntime: Pipeline<T>['hierarchyRuntime'];
    readonly hierarchyState: Pipeline<T>['hierarchyState'];
    historyModel: Pipeline<T>['historyModel'];
    readonly historyOptions: Pipeline<T>['historyOptions'];
    readonly hooks: Pipeline<T>['hooks'];
    readonly navigationCommands: Pipeline<T>['navigationCommands'];
    readonly pinnedHierarchyOptions: PinnedRowCommands<T>['pinnedHierarchyOptions'];
    readonly preparePresentation: CommandTransactions<T>['preparePresentation'];
    processingVersion: Pipeline<T>['processingVersion'];
    readonly replaceRowModel: Pipeline<T>['replaceRowModel'];
    readonly rowModel: Pipeline<T>['rowModel'];
    readonly runValueProcessing: Pipeline<T>['runValueProcessing'];
    readonly selectionCommands: Pipeline<T>['selectionCommands'];
    readonly selectionModel: Pipeline<T>['selectionModel'];
    readonly spanCommands: Pipeline<T>['spanCommands'];
    readonly stateModel: Pipeline<T>['stateModel'];
    treeInventory: Pipeline<T>['treeInventory'];
    readonly withIdentityErrors: Pipeline<T>['withIdentityErrors'];
}

/** Row add, update and remove commands. Reuses the existing row mutation participants, the async transaction queue and the shared commit path. */
export class RowMutationCommands<T extends object> {
    private readonly host: RowMutationCommandsHost<T>;

    constructor(host: RowMutationCommandsHost<T>) {
        this.host = host;
    }

    applyRowTransaction(
        transaction: Readonly<RowDataTransaction<T>>,
    ): Readonly<RowTransactionResult> {
        return this.applyRowTransactions([transaction]);
    }

    applyRowTransactions(
        transactions: readonly Readonly<RowDataTransaction<T>>[],
    ): Readonly<RowTransactionResult> {
        this.host.assertCanMutate();
        const previous = this.host.rowModel;
        if (!(previous instanceof ClientSideRowModel))
            throw new Error('Row transactions require an owned client row model');
        const previousIdentity = this.host.getIdentityModel();
        const previousEpoch = previousIdentity.getDataEpoch();
        if (this.host.treeInventory) {
            if (!Array.isArray(transactions))
                throw new TypeError('Row transaction batch must be an array');
            const tree = this.host.withIdentityErrors('api', () =>
                this.host
                    .requireGrouping()
                    .prepareTreeTransactions(
                        this.host.treeInventory!,
                        transactions,
                        previousIdentity,
                    ),
            );
            return this.commitRowTransaction(
                previous,
                tree.source,
                previousEpoch,
                'api',
                undefined,
                undefined,
                tree,
            );
        }
        const candidate = this.host.withIdentityErrors('api', () =>
            prepareClientRowTransactions(previous, previousIdentity, transactions),
        );
        return this.commitRowTransaction(previous, candidate, previousEpoch, 'api');
    }

    commitRowTransaction(
        previous: ClientSideRowModel<T>,
        candidate: Readonly<ClientRowTransactionCandidate<T>>,
        previousEpoch: string,
        source: GridEventSource,
        cellChanges?: Readonly<{
            origin: ValueChangeOrigin;
            changes: readonly Readonly<CellValueChangeRecord>[];
        }>,
        replay?: Readonly<HistoryReplay<RowHistoryEntry<T>>>,
        tree?: Readonly<PreparedTreeTransaction<T>>,
    ): Readonly<RowTransactionResult> {
        if (this.host.getPivotView()) {
            let accepted = false;
            try {
                const report = this.host.withIdentityErrors(source, () =>
                    describeRowTransaction(candidate, previousEpoch),
                );
                if (candidate.kind === 'unchanged') return report;
                this.host.commitPivotCommand(
                    this.host.getPivotView()!.kernel.config,
                    source,
                    undefined,
                    {
                        previous,
                        candidate,
                        transaction: candidate,
                        previousEpoch,
                        report,
                        cellChanges,
                        replay,
                    },
                );
                accepted = true;
                return report;
            } finally {
                if (
                    !accepted &&
                    candidate.kind === 'changed' &&
                    this.host.rowModel !== candidate.rowModel
                )
                    candidate.identity.destroy();
            }
        }
        if (this.host.hierarchy) {
            try {
                const report = this.host.withIdentityErrors(source, () =>
                    describeRowTransaction(candidate, previousEpoch),
                );
                if (candidate.kind === 'unchanged') return report;
                if (this.host.hierarchyRuntime!.mode === 'tree' && !tree)
                    throw new Error(
                        'Tree source mutation requires its prepared sidecar participant',
                    );
                const current = this.host.getClientHierarchy();
                if (!current) throw new Error('Row transactions require client hierarchy');
                const command = this.host.runValueProcessing(() =>
                    this.host.requireGrouping().prepareGridHierarchy(
                        {
                            ...current.getBuildContext().input,
                            ...this.host.pinnedHierarchyOptions(),
                            rowModel: candidate.rowModel,
                            identity: candidate.identity,
                            tree: tree?.inventory,
                        },
                        this.host.hierarchyState!,
                        current,
                        candidate,
                    ),
                );
                this.host.commitHierarchyView(command, source, null, undefined, {
                    previous,
                    candidate,
                    transaction: candidate,
                    previousEpoch,
                    report,
                    tree,
                    cellChanges,
                    replay,
                });
                return report;
            } catch (error) {
                if (candidate.kind === 'changed' && this.host.rowModel !== candidate.rowModel)
                    candidate.identity.destroy();
                throw error;
            }
        }
        let committed = false;
        try {
            const report = this.host.withIdentityErrors(source, () =>
                describeRowTransaction(candidate, previousEpoch),
            );
            if (candidate.kind === 'unchanged') return report;
            const previousState = this.host.getState();
            const state = this.host.stateModel.getCommittedState();
            const result = this.host.createClientView(candidate.rowModel, state, source);
            const processingVersion = this.host.processingVersion + 1;
            // This model is still unpublished; a later preparation failure discards it.
            candidate.rowModel.commitDisplayView(result.view, processingVersion, 'owned');
            const stateChange = paginationStatesEqual(state.pagination, result.pagination)
                ? null
                : this.host.stateModel.preparePatch({ version: 1, pagination: result.pagination });
            const columns = this.host.columnCommands.prepareColumns(
                undefined,
                result.view.windowLength,
            );
            const presentation = this.host.preparePresentation(
                stateChange?.state ?? state,
                columns,
                result.view.windowLength,
                result.view.totalRowCount,
                candidate.rowModel,
                undefined,
                undefined,
                undefined,
                undefined,
                undefined,
                undefined,
                this.host.hooks.detailEnabled || this.host.spanCommands?.hasDeclarations
                    ? { identity: candidate.identity }
                    : undefined,
            );
            const selection = this.host.selectionCommands.prepareSelectionReconcile(
                candidate.rowModel,
                candidate.identity,
                source,
                result.view,
                undefined,
                false,
                presentation,
            );
            const focus = this.host.navigationCommands.prepareFocusReconcile(
                candidate.rowModel,
                candidate.identity,
                presentation.layout,
                result.view.windowLength,
                source,
                result.view,
                undefined,
                presentation,
            );
            const commitRenderer = this.host.hooks.prepareRowTransaction
                ? this.host.runValueProcessing(() =>
                      this.host.hooks.prepareRowTransaction!(previous, candidate.rowModel),
                  )
                : undefined;
            const history =
                this.host.historyOptions !== false && !replay
                    ? this.host.withIdentityErrors(source, () =>
                          prepareRowHistory(
                              candidate,
                              previousEpoch,
                              this.host.historyOptions as Readonly<Required<HistoryOptions>>,
                              cellChanges?.changes,
                              tree,
                          ),
                      )
                    : null;
            committed = true;
            this.host.processingVersion = processingVersion;
            if (stateChange) this.host.stateModel.commitPrepared(stateChange);
            this.host.replaceRowModel(candidate.rowModel);
            this.host.treeInventory = tree?.inventory;
            this.host.commitIdentity(candidate.identity);
            if (selection) this.host.selectionModel!.commitPrepared(selection);
            this.host.selectionCommands.retainSelectedIdentities();
            if (columns) this.host.columnModel.commitPrepared(columns);
            this.host.navigationCommands.commitReconciledFocus(focus);
            this.host.cellAnchor = null;
            commitRenderer?.();
            let historyReason: HistoryChangedEvent['reason'] | undefined;
            if (replay) {
                this.host.historyModel!.accept(replay);
                historyReason = replay.direction;
            } else if (history) {
                this.host.historyModel ??= new UndoRedoModel(
                    this.host.historyOptions as Readonly<Required<HistoryOptions>>,
                );
                this.host.historyModel.push(history, history);
                historyReason = 'record';
            } else if (this.host.historyModel?.clear()) {
                historyReason =
                    candidate.identity.getDataEpoch() === previousEpoch ? 'limit' : 'dataChange';
            }
            this.host.finishMutation({
                source,
                state: stateChange?.state ?? state,
                change: stateChange,
                resetScrollTop: stateChange?.paginationChanged,
                columns: null,
                previousState,
                rowMutation: true,
                presentation,
                selection,
                focus,
                rowTransaction: report,
                cellChanges,
                historyReason,
            });
            return report;
        } catch (error) {
            if (!committed && candidate.kind === 'changed') candidate.identity.destroy();
            throw error;
        }
    }
}
