import type { CommandTransactions } from './CommandTransactions';
import type { CellSpanCommands } from './CellSpanCommands';
import type { HierarchyCommands } from './HierarchyCommands';
import type { PivotCommands } from './PivotCommands';
import type { ServerPivotCommands } from './ServerPivotCommands';
import type { GridCommandPipeline, PreparedDatasourceFrame } from '../GridCommandPipeline';
import { paginationStatesEqual } from './GridCommandSupport.ts';
import type { ColumnLayoutSnapshot } from '../../model/ColumnLayout.ts';
import { isAsyncRowModel } from '../../model/AsyncRowModel.ts';
import type {
    DatasourceState,
    RemoteDatasource,
    ViewportDatasource,
} from '../../data/remote/RemoteTypes';
import type { PreparedRemoteState } from '../../model/RemoteRowModel';
import {
    assertRemoteDatasource,
    assertViewportDatasource,
} from '../../data/remote/RemoteValidation.ts';
import type { RemotePivotStore } from '../../data/remote/RemotePivotStore';
import type { RemotePivotValidationError } from '../../data/remote/RemotePivotValidation';
import { DatasourceFrameCoordinator } from '../DatasourceFrameCoordinator.ts';
import { RemoteRowModel } from '../../model/RemoteRowModel.ts';
import type { PreparedPresentation } from '../GridCommandContext';

type Pipeline<T extends object> = GridCommandPipeline<T>;

/** Narrow pipeline state and operations used by DatasourceCommands; the pipeline remains their owner. */
export interface DatasourceCommandsHost<T extends object> {
    acceptedDatasourceFrame: Pipeline<T>['acceptedDatasourceFrame'];
    readonly acceptRemoteHierarchyOwner: HierarchyCommands<T>['acceptRemoteHierarchyOwner'];
    readonly acceptSpanChange: CellSpanCommands<T>['acceptSpanChange'];
    readonly assertCanMutate: Pipeline<T>['assertCanMutate'];
    readonly cancelServerPivot: ServerPivotCommands<T>['cancelServerPivot'];
    readonly clearRemoteReadView: HierarchyCommands<T>['clearRemoteReadView'];
    readonly columnCommands: Pipeline<T>['columnCommands'];
    readonly columnModel: Pipeline<T>['columnModel'];
    readonly commitIdentity: Pipeline<T>['commitIdentity'];
    readonly commitServerPivot: ServerPivotCommands<T>['commitServerPivot'];
    datasourceFrames: Pipeline<T>['datasourceFrames'];
    readonly destroyed: Pipeline<T>['destroyed'];
    readonly emitEvents: CommandTransactions<T>['emitEvents'];
    readonly finishMutation: CommandTransactions<T>['finishMutation'];
    readonly focusModel: Pipeline<T>['focusModel'];
    readonly getHierarchyView: HierarchyCommands<T>['getHierarchyView'];
    readonly getIdentityModel: Pipeline<T>['getIdentityModel'];
    readonly getPivotRequestState: ServerPivotCommands<T>['getPivotRequestState'];
    readonly getPivotView: PivotCommands<T>['getPivotView'];
    readonly getState: Pipeline<T>['getState'];
    readonly getVersions: Pipeline<T>['getVersions'];
    hierarchy: Pipeline<T>['hierarchy'];
    readonly hierarchyRuntime: Pipeline<T>['hierarchyRuntime'];
    readonly hierarchyState: Pipeline<T>['hierarchyState'];
    readonly hooks: Pipeline<T>['hooks'];
    readonly installRemoteHierarchyRuntime: HierarchyCommands<T>['installRemoteHierarchyRuntime'];
    modelVersion: Pipeline<T>['modelVersion'];
    readonly navigationCommands: Pipeline<T>['navigationCommands'];
    readonly prepareIdentity: Pipeline<T>['prepareIdentity'];
    readonly prepareMutationDelivery: CommandTransactions<T>['prepareMutationDelivery'];
    readonly preparePresentation: CommandTransactions<T>['preparePresentation'];
    readonly prepareSourceHeightTransition: CommandTransactions<T>['prepareSourceHeightTransition'];
    readonly prepareSpanChange: CellSpanCommands<T>['prepareSpanChange'];
    readonly remotePivot: Pipeline<T>['remotePivot'];
    remotePivotStatusDirty: Pipeline<T>['remotePivotStatusDirty'];
    readonly requestServerPivot: ServerPivotCommands<T>['requestServerPivot'];
    readonly rowModel: Pipeline<T>['rowModel'];
    readonly runDatasourceCallback: Pipeline<T>['runDatasourceCallback'];
    readonly runValueProcessing: Pipeline<T>['runValueProcessing'];
    readonly selectionCommands: Pipeline<T>['selectionCommands'];
    selectionModel: Pipeline<T>['selectionModel'];
    readonly spanCommands: Pipeline<T>['spanCommands'];
    readonly stateModel: Pipeline<T>['stateModel'];
    transactionVersion: Pipeline<T>['transactionVersion'];
}

/** Remote and viewport datasource configuration, context, retry and frame preparation. Source revision acceptance stays with DatasourceFrameCoordinator. */
export class DatasourceCommands<T extends object> {
    private readonly host: DatasourceCommandsHost<T>;

    constructor(host: DatasourceCommandsHost<T>) {
        this.host = host;
    }

    getDatasourceState(): Readonly<DatasourceState> | null {
        const rows = this.host.rowModel;
        if (!isAsyncRowModel(rows)) return null;
        const request = this.host.getPivotRequestState();
        return Object.freeze({
            ...rows.getRemoteDataState(),
            rowModelType: rows.kind,
            ...(request.status === 'idle' ? {} : { pivotRequest: request }),
        }) as Readonly<DatasourceState>;
    }

    setRemoteDatasource(datasource: RemoteDatasource<T>): void {
        this.host.assertCanMutate();
        const rows = this.host.rowModel;
        if (!isAsyncRowModel(rows) || rows.kind === 'viewport')
            throw new Error('setRemoteDatasource requires infinite or serverSide row model');
        assertRemoteDatasource<T>(datasource);
        if (rows instanceof RemoteRowModel && rows.getPivotStore()) {
            this.host.requestServerPivot(
                this.host.getPivotView()!.kernel.config,
                'refresh',
                'api',
                undefined,
                undefined,
                undefined,
                datasource,
            );
            return;
        }
        this.host.cancelServerPivot();
        this.resetDatasource(rows.prepareRefresh(datasource));
    }

    setViewportDatasource(datasource: ViewportDatasource<T>): void {
        this.host.assertCanMutate();
        const rows = this.host.rowModel;
        if (!isAsyncRowModel(rows) || rows.kind !== 'viewport')
            throw new Error('setViewportDatasource requires viewport row model');
        assertViewportDatasource<T>(datasource);
        this.resetDatasource(rows.prepareRefresh(datasource));
    }

    setDatasourceContext(context: unknown): void {
        this.host.assertCanMutate();
        const rows = this.host.rowModel;
        if (!isAsyncRowModel(rows))
            throw new Error('Datasource context requires an asynchronous row model');
        this.host.cancelServerPivot();
        if (rows instanceof RemoteRowModel && rows.getPivotStore()) {
            this.host.requestServerPivot(
                this.host.getPivotView()!.kernel.config,
                'refresh',
                'api',
                undefined,
                undefined,
                { value: context },
            );
            return;
        }
        this.resetDatasource(rows.prepareRefresh(undefined, { value: context }));
    }

    retryFailedRows(): void {
        this.host.assertCanMutate(true);
        const rows = this.host.rowModel;
        if (!isAsyncRowModel(rows)) throw new Error('Retry requires an asynchronous row model');
        if (this.host.remotePivot.retry() || this.host.getPivotRequestState().status !== 'idle')
            return;
        if (rows.kind === 'viewport') this.resetDatasource(rows.prepareRefresh());
        else this.host.runValueProcessing(() => rows.retryFailedRows());
    }

    resetDatasource(candidate: Readonly<PreparedRemoteState>): void {
        if (
            this.host.rowModel instanceof RemoteRowModel &&
            this.host.rowModel.ownsPreparedConfiguration(candidate) &&
            this.host.hierarchyRuntime
        ) {
            const state = candidate.hierarchyStore?.getHierarchyState();
            if (!state || state.mode !== 'group')
                throw new Error('Expected prepared server hierarchy refresh');
            this.host.installRemoteHierarchyRuntime(
                this.host.hierarchyRuntime,
                state,
                this.host.hierarchyState!,
                'api',
                null,
                undefined,
                undefined,
                candidate,
            );
            return;
        }
        const previousState = this.host.getState();
        const change = paginationStatesEqual(previousState.pagination, candidate.pagination)
            ? null
            : this.host.stateModel.preparePatch({ version: 1, pagination: candidate.pagination });
        const identity = this.host.prepareIdentity(this.host.rowModel);
        const columns = this.host.columnCommands.prepareColumns(undefined, candidate.rowCount);
        const sourceTransition = this.host.hooks.prepareRowHeights
            ? this.host.prepareSourceHeightTransition('empty', this.host.rowModel)
            : undefined;
        const presentation = this.host.preparePresentation(
            change?.state ?? this.host.stateModel.getCommittedState(),
            columns,
            candidate.rowCount,
            candidate.totalRowCount,
            this.host.rowModel,
            undefined,
            candidate.totalRowCount,
            undefined,
            undefined,
            undefined,
            sourceTransition?.transition,
            this.host.hooks.detailEnabled || this.host.spanCommands?.hasDeclarations
                ? { identity }
                : undefined,
        );
        const selection =
            this.host.selectionModel?.prepareSelection([], [], identity.getSelectionIdentity()) ??
            null;
        const focus = this.host.focusModel.prepareReconcile({
            rowCount: candidate.rowCount,
            colIds: this.host.navigationCommands.getReconciliationColumns(presentation.layout),
            previousColIds: this.host.navigationCommands.getReconciliationColumns(
                this.host.columnModel.getLayoutSnapshot(),
            ),
            row: null,
        });
        this.host.runValueProcessing(
            sourceTransition
                ? (): void => {
                      candidate.commit();
                      sourceTransition.publish();
                  }
                : candidate.commit,
        );
        if (change) this.host.stateModel.commitPrepared(change);
        this.host.commitIdentity(identity);
        if (selection) this.host.selectionModel!.commitPrepared(selection);
        this.host.selectionCommands.retainSelectedIdentities();
        if (columns) this.host.columnModel.commitPrepared(columns);
        this.host.navigationCommands.commitReconciledFocus(focus);
        this.host.finishMutation({
            source: 'api',
            state: change?.state ?? this.host.stateModel.getCommittedState(),
            change,
            resetScrollTop: change?.paginationChanged,
            columns: null,
            previousState,
            rowMutation: true,
            presentation,
            selection,
            focus,
        });
    }

    /** Prepare metadata around accepted asynchronous rows, using the grid's one frame. */
    prepareDatasourceFrame(
        getInvalidationKey?: () => string,
    ): Readonly<PreparedDatasourceFrame<T>> | null {
        const rows = this.host.rowModel;
        if (!isAsyncRowModel(rows)) return null;
        const ready = this.host.runDatasourceCallback(() => this.host.remotePivot.getReady());
        this.emitRemotePivotStatus();
        if (ready) {
            try {
                this.host.commitServerPivot(ready.intent, ready.generation);
            } catch (cause) {
                if (this.host.getPivotRequestState().status === 'idle') throw cause;
                this.host.remotePivot.reject({
                    code: (cause as Partial<RemotePivotValidationError> | null)?.isPivotValidation
                        ? (cause as RemotePivotValidationError).code
                        : 'preparationFailed',
                    message: cause instanceof Error ? cause.message : String(cause),
                });
            }
        }
        const frames = (this.host.datasourceFrames ??= new DatasourceFrameCoordinator());
        const token = frames.prepare(rows, getInvalidationKey);
        if (!token) return null;
        const store = rows instanceof RemoteRowModel ? rows.getPivotStore() : null;
        if (store)
            return this.prepareServerPivotDatasourceFrame(store, frames, token, getInvalidationKey);
        const commandVersion = this.host.transactionVersion;
        const assertCommandCurrent = (): void => {
            if (commandVersion !== this.host.transactionVersion)
                throw new Error('Stale datasource command context');
        };
        const rejectPreparation = (): void => {
            // A superseded candidate says nothing about the validity of the new context.
            if (commandVersion !== this.host.transactionVersion) frames.discardPreparation(token);
            else frames.rejectPreparation(token, getInvalidationKey?.() ?? '');
        };
        try {
            const previousState = this.host.getState();
            const pagination = rows.getPaginationState();
            const change = paginationStatesEqual(previousState.pagination, pagination)
                ? null
                : this.host.stateModel.preparePatch({ version: 1, pagination });
            const state = change?.state ?? this.host.stateModel.getCommittedState();
            const acceptedIdentity = this.host.getIdentityModel();
            const hierarchy =
                rows instanceof RemoteRowModel && rows.getHierarchyStore()
                    ? (this.host.getHierarchyView() ?? undefined)
                    : undefined;
            const identity =
                hierarchy?.getIdentity() ??
                (acceptedIdentity.isSourceCurrent()
                    ? acceptedIdentity
                    : this.host.prepareIdentity(rows));
            identity.invalidateSourceCache();
            return Object.freeze({
                state,
                hierarchy,
                rejectPreparation,
                prepare: (
                    layout: Readonly<ColumnLayoutSnapshot<T>>,
                    presentation?: Readonly<PreparedPresentation<T>>,
                ): { commit: () => void; emit: (presentationAccepted?: boolean) => void } => {
                    try {
                        const preparedDetail = presentation?.preparedDetail;
                        const preparedPins = presentation?.pinnedRows;
                        frames.assertCurrent(token);
                        assertCommandCurrent();
                        const spans = this.host.spanCommands?.hasDeclarations
                            ? this.host.prepareSpanChange(
                                  layout,
                                  hierarchy?.getCounts().pageNodes ?? rows.getDisplayedRowCount(),
                                  rows,
                                  { hierarchy, identity },
                              )
                            : undefined;
                        const entries =
                            this.host.selectionModel?.getRowEntries().flatMap((entry) => {
                                const sourceIndex = identity.getSourceIndexById(entry.rowId);
                                return sourceIndex === undefined
                                    ? []
                                    : [{ rowId: entry.rowId, sourceIndex }];
                            }) ?? [];
                        const ranges = this.host.selectionCommands.reconcileRanges(rows, identity);
                        const hierarchySelection = hierarchy
                            ? this.host.selectionCommands.prepareHierarchySelection(
                                  hierarchy,
                                  layout,
                                  'datasource',
                                  undefined,
                                  presentation,
                              )
                            : undefined;
                        let selection =
                            hierarchySelection?.change ??
                            this.host.selectionModel?.prepareSelection(
                                entries,
                                ranges,
                                identity.getSelectionIdentity(),
                            ) ??
                            null;
                        if (!hierarchy && presentation?.fullWidth)
                            selection = this.host.runDatasourceCallback(() =>
                                this.host.selectionCommands.prepareContentSelection(
                                    selection,
                                    presentation,
                                    identity,
                                ),
                            );
                        const focus = hierarchy
                            ? this.host.navigationCommands.prepareHierarchyFocusReconcile(
                                  hierarchy,
                                  layout,
                                  presentation,
                              )
                            : this.host.navigationCommands.prepareFocusReconcile(
                                  rows,
                                  identity,
                                  layout,
                                  rows.getDisplayedRowCount(),
                                  'datasource',
                                  undefined,
                                  undefined,
                                  presentation,
                              );
                        let transactionVersion = -1;
                        let deliver: (() => void) | null = null;
                        let delivered = false;
                        const record = {
                            isDelivered: (): boolean => delivered,
                            emit: (presentationAccepted: boolean): void => {
                                if (this.host.destroyed) {
                                    deliver = null;
                                    return;
                                }
                                if (transactionVersion < 0)
                                    throw new Error('Datasource frame was not committed');
                                if (presentationAccepted) frames.acknowledgeAccepted(token);
                                try {
                                    if (delivered) return;
                                    delivered = true;
                                    const operation = deliver;
                                    deliver = null;
                                    operation?.();
                                } finally {
                                    if (
                                        presentationAccepted &&
                                        this.host.acceptedDatasourceFrame === record
                                    )
                                        this.host.acceptedDatasourceFrame = null;
                                }
                            },
                        };
                        return {
                            commit: (): void => {
                                if (transactionVersion >= 0)
                                    throw new Error('Datasource frame already committed');
                                if (this.host.rowModel !== rows)
                                    throw new Error('Stale datasource frame');
                                assertCommandCurrent();
                                preparedDetail?.assertCanCommit();
                                preparedPins?.assertCanCommit();
                                spans?.assertCanCommit();
                                if (
                                    this.host.acceptedDatasourceFrame &&
                                    !this.host.acceptedDatasourceFrame.isDelivered()
                                )
                                    throw new Error(
                                        'Previous datasource events have not been delivered',
                                    );
                                frames.accept(token, (): void => {
                                    const data = this.getDatasourceState();
                                    const counts = hierarchy?.getCounts();
                                    const presentation = Object.freeze({
                                        state,
                                        layout,
                                        rowCount: counts?.pageNodes ?? rows.getDisplayedRowCount(),
                                        totalRowCount:
                                            counts?.visibleNodes ?? rows.getTotalRowCount(),
                                        sourceRowCount: counts
                                            ? counts.sourceRows
                                            : rows.getSourceRowCount(),
                                        eligibleRowCount: counts?.eligibleRows,
                                        ...(preparedPins ? { pinnedRows: preparedPins } : {}),
                                        ...(spans ? { spans } : {}),
                                    });
                                    if (change) this.host.stateModel.commitPrepared(change);
                                    if (identity !== acceptedIdentity)
                                        this.host.commitIdentity(identity);
                                    if (hierarchy) {
                                        this.host.hierarchy = hierarchy;
                                        this.host.acceptRemoteHierarchyOwner();
                                        this.host.selectionModel = hierarchySelection!.model;
                                    }
                                    this.host.clearRemoteReadView();
                                    if (selection)
                                        this.host.selectionModel!.commitPrepared(selection);
                                    this.host.selectionCommands.retainSelectedIdentities();
                                    this.host.navigationCommands.commitReconciledFocus(focus);
                                    preparedDetail?.commit();
                                    preparedPins?.accept();
                                    this.host.acceptSpanChange(spans);
                                    transactionVersion = ++this.host.transactionVersion;
                                    this.host.modelVersion++;
                                    deliver = this.host.prepareMutationDelivery({
                                        source: 'datasource',
                                        change,
                                        columns: null,
                                        previousState,
                                        rowMutation: true,
                                        presentation,
                                        selection,
                                        focus,
                                        committedVersion: transactionVersion,
                                        rowTransaction: undefined,
                                        cellChanges: undefined,
                                        historyReason: undefined,
                                        datasource: data ?? undefined,
                                        detail: preparedDetail
                                            ? {
                                                  state: preparedDetail.state,
                                                  previousState: preparedDetail.previousState,
                                              }
                                            : undefined,
                                    });
                                    this.host.acceptedDatasourceFrame = record;
                                });
                            },
                            emit: (presentationAccepted = true): void =>
                                record.emit(presentationAccepted),
                        };
                    } catch (error) {
                        rejectPreparation();
                        throw error;
                    }
                },
            });
        } catch (error) {
            rejectPreparation();
            throw error;
        }
    }

    private emitRemotePivotStatus(): void {
        if (!this.host.remotePivotStatusDirty) return;
        this.host.remotePivotStatusDirty = false;
        const data = this.getDatasourceState();
        if (!data) return;
        const status = this.host.getPivotRequestState();
        const base = {
            source: 'datasource',
            state: this.host.getState(),
            ...this.host.getVersions(),
        } as const;
        this.host.emitEvents([
            Object.freeze({ ...base, type: 'datasourceChanged', data }),
            ...(status.status === 'error'
                ? [
                      Object.freeze({
                          ...base,
                          type: 'error' as const,
                          operation: 'datasource' as const,
                          message: status.message,
                      }),
                  ]
                : []),
        ]);
    }

    private prepareServerPivotDatasourceFrame(
        store: RemotePivotStore,
        frames: DatasourceFrameCoordinator,
        token: Readonly<import('../DatasourceFrameCoordinator').DatasourceFrameToken>,
        getInvalidationKey?: () => string,
    ): Readonly<PreparedDatasourceFrame<T>> {
        const previousView = this.host.getPivotView()!;
        const rejectPreparation = (): void =>
            frames.rejectPreparation(token, getInvalidationKey?.() ?? '');
        try {
            if (previousView.kernel.base.sourceRevision !== store.getRevision()) {
                this.host.commitServerPivot(
                    {
                        options: store.getConfig(),
                        source: 'datasource',
                        processing: this.host.stateModel.getCommittedState(),
                        expansion: store.getExpansion(),
                    },
                    undefined,
                    true,
                );
            }
            frames.assertCurrent(token);
        } catch (cause) {
            rejectPreparation();
            throw cause;
        }
        const versions = this.host.getVersions();
        const state = this.host.stateModel.getCommittedState();
        return Object.freeze({
            state,
            rejectPreparation,
            prepare: (
                _layout: Readonly<ColumnLayoutSnapshot<T>>,
                presentation?: Readonly<PreparedPresentation<T>>,
            ) => {
                let deliver: (() => void) | null = null;
                let delivered = false;
                const record = {
                    isDelivered: (): boolean => delivered,
                    emit: (accepted: boolean): void => {
                        if (accepted) frames.acknowledgeAccepted(token);
                        try {
                            if (delivered || this.host.destroyed) return;
                            delivered = true;
                            const event = deliver;
                            deliver = null;
                            event?.();
                        } finally {
                            if (accepted && this.host.acceptedDatasourceFrame === record)
                                this.host.acceptedDatasourceFrame = null;
                        }
                    },
                };
                return {
                    commit: (): void => {
                        if (this.host.transactionVersion !== versions.transactionVersion)
                            throw new Error('Stale server pivot frame');
                        frames.accept(token, () => {
                            presentation?.pinnedRows?.accept();
                            presentation?.preparedDetail?.commit();
                            const data = this.getDatasourceState();
                            if (data)
                                deliver = this.host.prepareMutationDelivery({
                                    source: 'datasource',
                                    change: null,
                                    columns: null,
                                    previousState: this.host.getState(),
                                    rowMutation: false,
                                    datasource: data,
                                    committedVersion: versions.transactionVersion,
                                });
                            this.host.acceptedDatasourceFrame = record;
                        });
                    },
                    emit: (accepted = true): void => record.emit(accepted),
                };
            },
        });
    }

    isDatasourceFrameBlocked(): boolean {
        return this.host.datasourceFrames?.isBlocked() ?? false;
    }

    hasPendingDatasourcePresentation(): boolean {
        return this.host.acceptedDatasourceFrame !== null;
    }

    completeDatasourcePresentation(): void {
        this.host.acceptedDatasourceFrame?.emit(true);
    }

    emitAcceptedDatasourceEvents(): void {
        this.host.acceptedDatasourceFrame?.emit(false);
    }
}
