import type { GridCommandPipeline } from '../GridCommandPipeline';
import { type PreparedColumnTransaction } from '../../model/ColumnModel.ts';
import { type PreparedSpanChange, type StagedSpanRows } from './GridSpanCommands.ts';
import type { CellSpan } from '../../types/layout';
import { ClientSideRowModel, type ClientDisplayView } from '../../model/RowModel.ts';
import type { OwnedRowModel } from '../../model/RowModel.ts';
import { RowIdentityModel } from '../../model/RowIdentityModel.ts';
import { type FocusChange } from '../../model/FocusModel.ts';
import { type SelectionChange } from '../../model/SelectionModel.ts';
import type {
    GridEventMap,
    GridEventSource,
    GridEventType,
    GridState,
    LegacyGridState,
} from '../../types.ts';
import type { PivotResultView } from '../../data/pivot/PivotResultView';
import { hierarchyStatesEqual } from '../../data/hierarchy/HierarchyStateModel.ts';
import type { ClientHierarchy } from '../../data/hierarchy/ClientHierarchy';
import type { HierarchyAddressView } from '../../data/hierarchy/HierarchyView';
import type { RemoteHierarchyView } from '../../data/hierarchy/RemoteHierarchyView';
import type {
    GridMutationContext,
    GridFinishMutationContext,
    SourceHeightTransition,
    PreparedPresentation,
} from '../GridCommandContext';

type Pipeline<T extends object> = GridCommandPipeline<T>;

/** Narrow pipeline state and operations used by CommandTransactions; the pipeline remains their owner. */
export interface CommandTransactionsHost<T extends object> {
    readonly cellSpanCommands: Pipeline<T>['cellSpanCommands'];
    readonly columnModel: Pipeline<T>['columnModel'];
    readonly committingEditToken: Pipeline<T>['committingEditToken'];
    readonly editCommands: Pipeline<T>['editCommands'];
    readonly editModel: Pipeline<T>['editModel'];
    eventDispatchDepth: Pipeline<T>['eventDispatchDepth'];
    readonly eventService: Pipeline<T>['eventService'];
    readonly focusModel: Pipeline<T>['focusModel'];
    readonly getEditSession: Pipeline<T>['getEditSession'];
    readonly getHierarchyView: Pipeline<T>['getHierarchyView'];
    readonly getHistoryState: Pipeline<T>['getHistoryState'];
    readonly getPivotView: Pipeline<T>['getPivotView'];
    readonly getSpanProjection: Pipeline<T>['getSpanProjection'];
    readonly getState: Pipeline<T>['getState'];
    readonly getVersions: Pipeline<T>['getVersions'];
    readonly hierarchy: Pipeline<T>['hierarchy'];
    readonly hooks: Pipeline<T>['hooks'];
    readonly identityModel: Pipeline<T>['identityModel'];
    readonly initialDetails: Pipeline<T>['initialDetails'];
    readonly initialSpans: Pipeline<T>['initialSpans'];
    readonly isFocusProjectionCurrent: Pipeline<T>['isFocusProjectionCurrent'];
    modelVersion: Pipeline<T>['modelVersion'];
    readonly navigationCommands: Pipeline<T>['navigationCommands'];
    pendingDefinitionChange: Pipeline<T>['pendingDefinitionChange'];
    readonly pendingPins: Pipeline<T>['pendingPins'];
    readonly pinnedRowsController: Pipeline<T>['pinnedRowsController'];
    readonly pivotViewCommands: NonNullable<Pipeline<T>['pivotViewCommands']>;
    readonly preparePinnedRowsPresentation: Pipeline<T>['preparePinnedRowsPresentation'];
    readonly rowModel: Pipeline<T>['rowModel'];
    readonly runDatasourceCallback: Pipeline<T>['runDatasourceCallback'];
    readonly runValueProcessing: Pipeline<T>['runValueProcessing'];
    readonly selectionCommands: Pipeline<T>['selectionCommands'];
    readonly selectionModel: Pipeline<T>['selectionModel'];
    readonly spanCommands: Pipeline<T>['spanCommands'];
    transactionVersion: Pipeline<T>['transactionVersion'];
}

/** The shared command completion path: presentation preparation, accepted mutation commit, version increments, one-time event delivery and presentation repair. Every domain command finishes through this owner. */
export class CommandTransactions<T extends object> {
    private readonly host: CommandTransactionsHost<T>;
    private reportedDatasourceErrors = new Set<string>();

    constructor(host: CommandTransactionsHost<T>) {
        this.host = host;
    }

    createInteractionEvents(
        source: GridEventSource,
        selection: Readonly<SelectionChange> | null,
        focus: Readonly<FocusChange> | null,
        previousState?: Readonly<GridState>,
    ): GridEventMap[GridEventType][] {
        const changedSelection =
            selection?.selection !== selection?.previousSelection ? selection : null;
        const base = { source, state: this.host.getState(), ...this.host.getVersions() };
        return [
            ...(changedSelection
                ? [
                      Object.freeze({
                          ...base,
                          type: 'selectionChanged' as const,
                          selection: changedSelection.selection,
                          previousSelection: changedSelection.previousSelection,
                      }),
                  ]
                : []),
            ...(focus
                ? [
                      Object.freeze({
                          ...base,
                          type: 'focusChanged' as const,
                          focus: focus.focus,
                          previousFocus: focus.previousFocus,
                      }),
                  ]
                : []),
            ...(changedSelection
                ? [
                      Object.freeze({
                          ...base,
                          type: 'stateChanged' as const,
                          previousState: previousState!,
                      }),
                  ]
                : []),
        ];
    }

    finishMutation(context: Readonly<GridFinishMutationContext<T>>): void {
        const {
            source,
            change,
            columns,
            previousState,
            rowMutation = true,
            presentation,
            selection,
            focus,
            resetScrollTop = false,
            rowTransaction,
            cellChanges,
            historyReason,
            detail: suppliedDetail,
        } = context;
        const preparedDetail = presentation?.preparedDetail;
        const preparedPins = presentation?.pinnedRows;
        preparedPins?.assertCanCommit();
        preparedDetail?.assertCanCommit();
        presentation?.spans?.assertCanCommit();
        const currentFocus = presentation?.spans ? this.host.focusModel.getCommittedFocus() : null;
        const normalizedSpanFocus =
            currentFocus?.kind === 'cell' && this.host.isFocusProjectionCurrent()
                ? this.host.navigationCommands.normalizeSpanFocus(
                      currentFocus,
                      presentation!.spans!.projection,
                  )
                : currentFocus;
        const spanFocusChange =
            normalizedSpanFocus !== currentFocus
                ? this.host.focusModel.prepareFocus(normalizedSpanFocus)
                : null;
        preparedDetail?.commit();
        preparedPins?.accept();
        this.host.cellSpanCommands.acceptSpanChange(presentation?.spans);
        let reconciledFocus = focus;
        if (spanFocusChange) {
            const adjusted = spanFocusChange;
            this.host.navigationCommands.commitReconciledFocus(adjusted);
            if (adjusted)
                reconciledFocus = {
                    ...adjusted,
                    previousFocus: focus?.previousFocus ?? adjusted.previousFocus,
                };
        }
        const detail =
            suppliedDetail ??
            (preparedDetail
                ? {
                      state: preparedDetail.state,
                      previousState: preparedDetail.previousState,
                  }
                : undefined);
        const committedVersion = ++this.host.transactionVersion;
        if (rowMutation) this.host.modelVersion++;
        this.host.hooks.onMutationAccepted?.(source, committedVersion, resetScrollTop);
        let presentationFailure: { cause: unknown } | null = null;
        try {
            if (resetScrollTop) this.host.hooks.resetScrollTop();
            if (presentation?.commit) presentation.commit();
            else this.host.hooks.updatePresentation(this.host.getState());
        } catch (cause) {
            presentationFailure = { cause };
        }
        this.host.hooks.scheduleRender();
        let failures: unknown[] | undefined;
        try {
            this.emitMutation({
                resultSelection: context.resultSelection,
                source,
                change,
                columns,
                previousState,
                rowMutation,
                presentation,
                selection,
                focus: reconciledFocus,
                committedVersion,
                rowTransaction,
                cellChanges,
                historyReason,
                detail,
            });
        } catch (cause) {
            failures = [cause];
        }
        if (presentationFailure) {
            try {
                if (this.host.hooks.onPresentationFailure)
                    this.host.hooks.onPresentationFailure(presentationFailure.cause, source);
                else throw presentationFailure.cause;
            } catch (cause) {
                (failures ??= []).push(cause);
            }
        }
        if (failures?.length === 1) throw failures[0];
        if (failures)
            throw new AggregateError(failures, 'Accepted mutation delivery/presentation failed');
    }

    prepareSourceHeightTransition(
        kind: SourceHeightTransition['kind'],
        rows: OwnedRowModel<T>,
    ):
        | {
              readonly transition: Readonly<SourceHeightTransition>;
              publish(): void;
          }
        | undefined {
        if (!this.host.hooks.prepareRowHeights) return undefined;
        let context: ReturnType<SourceHeightTransition['getCommittedContext']> = null;
        return {
            transition: Object.freeze({ kind, getCommittedContext: (): typeof context => context }),
            publish: (): void => {
                if (context) throw new Error('Source height transition already published');
                context = Object.freeze({
                    cohort: rows.getMappingVersion(),
                    revision: rows.getDataVersion(),
                });
            },
        };
    }

    preparePresentation(
        state: Readonly<LegacyGridState>,
        columns: PreparedColumnTransaction<T> | null,
        rowCount: number,
        totalRowCount?: number,
        model = this.host.rowModel,
        eligibleRowCount?: number | null,
        sourceRowCount: number | null = model.getSourceRowCount(),
        preparedView?: Readonly<ClientDisplayView>,
        preparedPage?: Readonly<{ windowStart: number; windowLength: number }>,
        heightHierarchy?: ClientHierarchy<T> | RemoteHierarchyView<T>,
        heightSourceTransition?: Readonly<SourceHeightTransition>,
        advanced?: Readonly<{
            pivot?: PivotResultView | null;
            identity?: RowIdentityModel<T>;
            details?: Readonly<import('../../types').DetailState>;
            spans?: Readonly<PreparedSpanChange>;
            spanDeclarations?: readonly Readonly<CellSpan>[];
            spanRowReserve?: number;
            spanHierarchy?: HierarchyAddressView<T> | null;
            resumeSpanRows?: Readonly<StagedSpanRows<T>>;
            heightUnchanged?: true;
        }>,
    ): Readonly<PreparedPresentation<T>> {
        const pivot = advanced && 'pivot' in advanced ? advanced.pivot : this.host.getPivotView();
        if (pivot)
            return this.host.pivotViewCommands.preparePivotPresentation(
                pivot,
                state,
                columns,
                undefined,
                advanced?.spans,
            );
        const pinnedRows = this.host.pinnedRowsController
            ? this.host.runDatasourceCallback(() =>
                  this.host.preparePinnedRowsPresentation(heightHierarchy, false, null),
              )
            : undefined;
        const candidate = Object.freeze({
            pivotView: null,
            spanRowReserve:
                advanced?.spanRowReserve ?? this.host.getSpanProjection().retainedRowCapacity,
            state,
            ...(pinnedRows
                ? {
                      pinnedRows,
                      pinnedRowsIntent:
                          this.host.pendingPins || pinnedRows.dataChanged
                              ? ('command' as const)
                              : ('external' as const),
                  }
                : {}),
            ...(this.host.hooks.prepareRowHeights
                ? { heightOwner: model, heightRows: model }
                : undefined),
            ...(advanced?.heightUnchanged ? { heightUnchanged: true as const } : undefined),
            ...(this.host.hooks.detailEnabled
                ? {
                      heightIdentity:
                          advanced?.identity ??
                          heightHierarchy?.getIdentity() ??
                          (model === this.host.rowModel
                              ? (this.host.identityModel ?? undefined)
                              : undefined),
                      detailState: advanced?.details ?? this.host.initialDetails,
                  }
                : undefined),
            layout: columns?.layout ?? this.host.columnModel.getLayoutSnapshot(),
            rowCount,
            totalRowCount: totalRowCount ?? model.getTotalRowCount(),
            sourceRowCount,
            eligibleRowCount,
            heightHierarchy,
            ...(heightSourceTransition ? { heightSourceTransition } : undefined),
            heightSourceModel:
                this.host.hooks.prepareRowHeights && !(model instanceof ClientSideRowModel)
                    ? model
                    : undefined,
            getHeightRow:
                this.host.hooks.prepareRowHeights &&
                (model instanceof ClientSideRowModel ||
                    this.host.hooks.getFullWidthAddress !== undefined ||
                    heightSourceTransition !== undefined)
                    ? (
                          index: number,
                      ):
                          | Readonly<import('../../types/layout').DataRowHeightParams<T>>
                          | undefined => {
                          if (heightSourceTransition?.kind === 'empty') return undefined;
                          if (heightHierarchy) {
                              const node = heightHierarchy.getDisplayedRowNode(index);
                              if (node?.kind !== 'leaf' && !(node?.kind === 'tree' && node.hasData))
                                  return undefined;
                              return Object.freeze({
                                  kind: 'data',
                                  address: Object.freeze({ kind: 'node', key: node.key }),
                                  data: node.data,
                                  sourceIndex: node.sourceIndex,
                                  dataVersion: model.getDataVersion(),
                              });
                          }
                          const rank =
                              (preparedView?.windowStart ?? preparedPage?.windowStart ?? 0) + index;
                          const sourceIndex = preparedView
                              ? (preparedView.mapping?.[rank] ?? rank)
                              : preparedPage
                                ? model instanceof ClientSideRowModel
                                    ? model.getProcessedSourceIndex(rank)
                                    : rank
                                : model.getSourceIndex(index);
                          const data =
                              sourceIndex === undefined
                                  ? undefined
                                  : model.getSourceRow(sourceIndex);
                          if (data === undefined || sourceIndex === undefined) {
                              if (model instanceof ClientSideRowModel)
                                  throw new Error('Missing prepared row for height evaluation');
                              return undefined;
                          }
                          return Object.freeze({
                              kind: 'data' as const,
                              data,
                              sourceIndex,
                              dataVersion: model.getDataVersion(),
                          });
                      }
                    : undefined,
        });
        const commit: import('../GridCommandContext').PreparedPresentationCommit<T> | undefined =
            this.host.hooks.preparePresentation
                ? this.host.runValueProcessing(() =>
                      this.host.hooks.preparePresentation!(candidate),
                  )
                : pinnedRows
                  ? (): void => pinnedRows.accept()
                  : undefined;
        const spans =
            advanced?.spans ??
            (advanced?.spanDeclarations ||
            this.host.initialSpans ||
            this.host.spanCommands?.hasDeclarations
                ? this.host.cellSpanCommands.prepareSpanChange(candidate.layout, rowCount, model, {
                      declarations: advanced?.spanDeclarations ?? this.host.initialSpans,
                      identity: advanced?.identity,
                      hierarchy:
                          advanced && 'spanHierarchy' in advanced
                              ? advanced.spanHierarchy
                              : (heightHierarchy ??
                                (this.host.getPivotView() ? null : this.host.getHierarchyView())),
                      view: preparedView,
                      page: preparedPage,
                      staged: advanced?.resumeSpanRows,
                      geometry: commit?.rowGeometry,
                  })
                : undefined);
        spans?.assertCanCommit();
        if (spans) commit?.validateSpanCapacity?.(spans.projection.retainedRowCapacity);
        return Object.freeze({
            ...candidate,
            commit,
            ...(spans ? { spans } : undefined),
            ...(commit?.fullWidth ? { fullWidth: commit.fullWidth } : undefined),
            ...(commit?.detailChange ? { preparedDetail: commit.detailChange } : undefined),
            ...(commit?.pinnedBudget ? { pinnedBudget: commit.pinnedBudget } : undefined),
        });
    }

    emitMutation(context: Readonly<GridMutationContext<T>>): void {
        this.prepareMutationDelivery(context)();
    }

    prepareMutationDelivery(context: Readonly<GridMutationContext<T>>): () => void {
        const {
            source,
            change,
            columns,
            previousState,
            rowMutation = true,
            presentation,
            selection,
            focus,
            committedVersion,
            rowTransaction,
            cellChanges,
            historyReason,
            datasource,
            detail,
        } = context;
        // A `setColumnDefs` hand-off: this delivery also reports its column, pruning and range
        // changes, against the state from before that call.
        const definitions = this.host.pendingDefinitionChange;
        if (definitions) this.host.pendingDefinitionChange = null;
        const transactionVersion = committedVersion ?? ++this.host.transactionVersion;
        const modelVersion =
            rowMutation && committedVersion === undefined
                ? ++this.host.modelVersion
                : this.host.modelVersion;
        const state = this.host.getState();
        const layoutVersion =
            presentation?.layout.layoutVersion ??
            this.host.columnModel.getLayoutSnapshot().layoutVersion;
        const base = {
            source,
            state,
            transactionVersion,
            modelVersion,
            layoutVersion,
            focusVersion: this.host.focusModel.getVersion(),
            selectionVersion: this.host.selectionModel?.getVersion() ?? 0,
        } as const;
        const events: GridEventMap[GridEventType][] = [];

        const spanChange = presentation?.spans;
        const edit = this.host.getEditSession();
        const before =
            edit && spanChange?.previousProjection.getSpanForCell(edit.displayIndex, edit.colId);
        const after = edit && spanChange?.projection.getSpanForCell(edit.displayIndex, edit.colId);
        const coveredEdit =
            edit &&
            after &&
            (after.anchor.colId !== edit.colId || after.displayIndex !== edit.displayIndex);
        const survivingSpanEditor =
            edit &&
            !coveredEdit &&
            (before || after) &&
            this.host.columnModel.getColumnById(edit.colId)?.isVisible;
        if (
            edit &&
            (rowMutation ||
                coveredEdit ||
                definitions?.endEdit ||
                (columns && !survivingSpanEditor) ||
                (focus && !this.host.editCommands.isEditedFocus(focus.focus)))
        ) {
            const previous = this.host.editModel!.stop()!;
            events.push(
                this.host.editCommands.createEditEvent(
                    previous,
                    this.host.committingEditToken === previous.token
                        ? 'commit'
                        : columns || coveredEdit || definitions?.endEdit
                          ? 'columnChange'
                          : rowMutation
                            ? 'dataChange'
                            : 'focusChange',
                    source,
                ),
            );
        }

        const columnsChanged = columns || definitions?.columns;
        if (columnsChanged)
            events.push(
                Object.freeze({
                    ...base,
                    type: 'columnStateChanged',
                    columns: state.columns,
                    previousColumns:
                        (definitions?.previousState ?? previousState)?.columns ?? state.columns,
                }),
            );

        const pivotChanged =
            previousState !== undefined &&
            JSON.stringify(previousState.pivot) !== JSON.stringify(state.pivot);
        if (pivotChanged)
            events.push(
                Object.freeze({
                    ...base,
                    type: 'pivotChanged',
                    pivot: state.pivot,
                    previousPivot: previousState.pivot,
                }),
            );

        const hierarchyChanged =
            previousState !== undefined &&
            !hierarchyStatesEqual(previousState.hierarchy, state.hierarchy);
        if (hierarchyChanged)
            events.push(
                Object.freeze({
                    ...base,
                    type: 'hierarchyChanged',
                    hierarchy: state.hierarchy,
                    previousHierarchy: previousState.hierarchy,
                }),
            );

        if (detail)
            events.push(
                Object.freeze({
                    ...base,
                    type: 'detailChanged',
                    detail: detail.state,
                    previousDetail: detail.previousState,
                }),
            );
        const pins = presentation?.pinnedRows;
        if (pins?.dataChanged)
            events.push(
                Object.freeze({
                    ...base,
                    type: 'pinnedRowsChanged',
                    pinnedRows: pins.snapshot.metadata,
                    previousPinnedRows: pins.previous.metadata,
                }),
            );
        const pinSettingsChanged =
            pins !== undefined &&
            JSON.stringify(pins.snapshot.totals) !== JSON.stringify(pins.previous.totals);
        const spans = presentation?.spans;
        if (spans && spans.previousState !== spans.state)
            events.push(
                Object.freeze({
                    ...base,
                    type: 'cellSpansChanged',
                    cellSpans: spans.state,
                    previousCellSpans: spans.previousState,
                }),
            );
        const processing = definitions?.processing;
        if (change?.sortChanged || processing?.sortChanged) {
            events.push(Object.freeze({ ...base, type: 'sortChanged', sort: state.sort }));
        }
        if (change?.filterChanged || processing?.filterChanged) {
            events.push(
                Object.freeze({
                    ...base,
                    type: 'filterChanged',
                    filters: state.filters,
                    quickFilter: state.quickFilter,
                }),
            );
        }
        if (change?.paginationChanged) {
            events.push(
                Object.freeze({
                    ...base,
                    type: 'paginationChanged',
                    pagination: state.pagination,
                }),
            );
        }
        const ownSelection =
            selection?.selection !== selection?.previousSelection ? selection : null;
        const prunedSelection = definitions?.selection;
        const changedSelection =
            context.resultSelection ??
            (prunedSelection
                ? {
                      selection: ownSelection?.selection ?? prunedSelection.selection,
                      previousSelection: prunedSelection.previousSelection,
                  }
                : ownSelection);
        if (changedSelection)
            events.push(
                Object.freeze({
                    ...base,
                    type: 'selectionChanged',
                    selection: changedSelection.selection,
                    previousSelection: changedSelection.previousSelection,
                }),
            );
        if (focus)
            events.push(
                Object.freeze({
                    ...base,
                    type: 'focusChanged',
                    focus: focus.focus,
                    previousFocus: focus.previousFocus,
                }),
            );
        if (
            change ||
            definitions ||
            columnsChanged ||
            changedSelection ||
            hierarchyChanged ||
            pivotChanged ||
            detail ||
            pinSettingsChanged
        ) {
            events.push(
                Object.freeze({
                    ...base,
                    type: 'stateChanged',
                    previousState:
                        definitions?.previousState ??
                        previousState ??
                        Object.freeze({
                            ...state,
                            ...change!.previousState,
                            version: 5,
                            hierarchy: state.hierarchy,
                            columns: state.columns,
                            selection: this.host.selectionCommands.getSavedSelection(),
                        }),
                }),
            );
        }
        if (rowTransaction)
            events.push(
                Object.freeze({ ...base, type: 'rowDataChanged', transaction: rowTransaction }),
            );
        if (cellChanges)
            events.push(Object.freeze({ ...base, type: 'cellValuesChanged', ...cellChanges }));
        if (historyReason)
            events.push(
                Object.freeze({
                    ...base,
                    type: 'historyChanged',
                    reason: historyReason,
                    history: this.host.getHistoryState(),
                }),
            );
        if (rowMutation)
            events.push(
                Object.freeze({
                    ...base,
                    type: 'modelUpdated',
                    rowCount:
                        presentation?.rowCount ??
                        this.host.hierarchy?.getCounts().pageNodes ??
                        this.host.rowModel.getDisplayedRowCount(),
                    totalRowCount:
                        presentation?.totalRowCount ??
                        this.host.hierarchy?.getCounts().visibleNodes ??
                        this.host.rowModel.getTotalRowCount(),
                }),
            );
        if (datasource) {
            events.push(Object.freeze({ ...base, type: 'datasourceChanged', data: datasource }));
            const failures =
                datasource.rowModelType === 'viewport'
                    ? datasource.error
                        ? [
                              {
                                  key: `${datasource.generation}:${datasource.error}`,
                                  message: datasource.error,
                              },
                          ]
                        : []
                    : datasource.blocks
                          .filter((block) => block.status === 'error')
                          .map((block) => ({
                              key: `${datasource.generation}:${block.startRow}:${block.error}`,
                              message: block.error ?? 'Datasource block failed',
                          }));
            const previous = this.reportedDatasourceErrors;
            this.reportedDatasourceErrors = new Set(failures.map((failure) => failure.key));
            for (const failure of failures)
                if (!previous.has(failure.key))
                    events.push(
                        Object.freeze({
                            ...base,
                            type: 'error',
                            operation: 'datasource',
                            message: failure.message,
                        }),
                    );
        }
        let delivered = false;
        return (): void => {
            if (delivered) return;
            delivered = true;
            this.emitEvents(events);
        };
    }

    emitEvents(events: readonly GridEventMap[GridEventType][]): void {
        this.host.eventDispatchDepth++;
        try {
            this.host.eventService.emitBatch(events);
        } finally {
            this.host.eventDispatchDepth--;
        }
    }
}
