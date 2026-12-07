import type { CommandTransactions } from './CommandTransactions';
import type { PinnedRowCommands } from './PinnedRowCommands';
import type { HierarchyCommands } from './HierarchyCommands';
import type { PivotCommands } from './PivotCommands';
import type { GridCommandPipeline, ServerPivotIntent } from '../GridCommandPipeline';
import type { RemoteDatasource } from '../../data/remote/RemoteTypes';
import type { RemotePivotGeneration } from '../../model/RemoteRowModel';
import { getReachableLeafIds } from '../../model/GridNavigation.ts';
import type { GridEventSource, LegacyGridState, FocusPosition } from '../../types.ts';
import { GridPivotCommands } from './GridPivotCommands.ts';
import { normalizePivotExpansion } from '../GridPivotState.ts';
import { normalizeServerPivot } from '../../data/pivot/PivotNormalization.ts';
import { assertPivotMeasureColumnId, getPivotSchemaKey } from '../../data/pivot/PivotKey.ts';
import type { PreparedRemotePivotView } from '../../data/pivot/PivotTypes';
import { RemotePivotStore } from '../../data/remote/RemotePivotStore.ts';
import { assertRemotePivotColumnLimit } from '../../data/remote/RemotePivotValidation.ts';
import type {
    PivotOptions,
    PivotRequestState,
    ServerPivotCounts,
    PivotResultRowAddress,
} from '../../types';
import { pinnedRegionAddressKey } from '../../model/PinnedRegionAddress.ts';
import { splitGridStateInput } from '../GridStateModel.ts';
import { HierarchyStateModel } from '../../data/hierarchy/HierarchyStateModel.ts';
import { RemoteHierarchyView } from '../../data/hierarchy/RemoteHierarchyView.ts';
import { RemoteRowModel } from '../../model/RemoteRowModel.ts';
import { prepareHierarchyRestore } from '../../data/hierarchy/HierarchyNormalization.ts';

type Pipeline<T extends object> = GridCommandPipeline<T>;

/** Narrow pipeline state and operations used by ServerPivotCommands; the pipeline remains their owner. */
export interface ServerPivotCommandsHost<T extends object> {
    readonly acceptRemoteHierarchyOwner: HierarchyCommands<T>['acceptRemoteHierarchyOwner'];
    readonly captureSuspendedSource: PivotCommands<T>['captureSuspendedSource'];
    cellAnchor: Pipeline<T>['cellAnchor'];
    readonly clearRemoteReadView: HierarchyCommands<T>['clearRemoteReadView'];
    readonly columnCommands: Pipeline<T>['columnCommands'];
    readonly columnModel: Pipeline<T>['columnModel'];
    readonly commitIdentity: Pipeline<T>['commitIdentity'];
    readonly ensurePinnedRowsController: PinnedRowCommands<T>['ensurePinnedRowsController'];
    readonly finishMutation: CommandTransactions<T>['finishMutation'];
    readonly focusModel: Pipeline<T>['focusModel'];
    readonly getFocusPosition: Pipeline<T>['getFocusPosition'];
    readonly getIdentityModel: Pipeline<T>['getIdentityModel'];
    readonly getPivotView: PivotCommands<T>['getPivotView'];
    readonly getState: Pipeline<T>['getState'];
    hierarchy: Pipeline<T>['hierarchy'];
    readonly hierarchyAdapters: Pipeline<T>['hierarchyAdapters'];
    hierarchyRuntime: Pipeline<T>['hierarchyRuntime'];
    hierarchyState: Pipeline<T>['hierarchyState'];
    readonly hooks: Pipeline<T>['hooks'];
    readonly identityConfig: Pipeline<T>['identityConfig'];
    readonly navigationCommands: Pipeline<T>['navigationCommands'];
    pendingPins: Pipeline<T>['pendingPins'];
    readonly pinnedHierarchyOptions: PinnedRowCommands<T>['pinnedHierarchyOptions'];
    readonly pinnedRowsController: Pipeline<T>['pinnedRowsController'];
    readonly pinRowHeight: Pipeline<T>['pinRowHeight'];
    readonly pivotCommands: Pipeline<T>['pivotCommands'];
    readonly prepareIdentity: Pipeline<T>['prepareIdentity'];
    readonly preparePivotPresentation: PivotCommands<T>['preparePivotPresentation'];
    readonly preparePresentation: CommandTransactions<T>['preparePresentation'];
    publishedRemoteHierarchyState: Pipeline<T>['publishedRemoteHierarchyState'];
    readonly remotePivot: Pipeline<T>['remotePivot'];
    remoteSpanScope: Pipeline<T>['remoteSpanScope'];
    readonly rowModel: Pipeline<T>['rowModel'];
    readonly rowSelection: Pipeline<T>['rowSelection'];
    readonly runDatasourceCallback: Pipeline<T>['runDatasourceCallback'];
    readonly runValueProcessing: Pipeline<T>['runValueProcessing'];
    readonly selectionModel: Pipeline<T>['selectionModel'];
    readonly spanCommands: Pipeline<T>['spanCommands'];
    readonly stateModel: Pipeline<T>['stateModel'];
    readonly transactionVersion: Pipeline<T>['transactionVersion'];
    readonly valueService: Pipeline<T>['valueService'];
}

/** Server pivot requests, source suspension and committed server pivot views. Remote pivot loading stays with GridRemotePivotController. */
export class ServerPivotCommands<T extends object> {
    private readonly host: ServerPivotCommandsHost<T>;

    constructor(host: ServerPivotCommandsHost<T>) {
        this.host = host;
    }

    getServerPivotCounts(): Readonly<ServerPivotCounts> | null {
        return this.host.getPivotView()?.getServerCounts() ?? null;
    }

    getPivotRequestState(): Readonly<PivotRequestState> {
        return this.host.remotePivot.getRequestState();
    }

    cancelServerPivot(): void {
        const rows = this.host.rowModel;
        this.host.runDatasourceCallback(() => {
            this.host.remotePivot.cancel();
            if (rows instanceof RemoteRowModel) rows.releasePendingPivotDatasource();
        });
    }

    requestServerPivot(
        options: false | Readonly<PivotOptions>,
        operation: 'setPivot' | 'refresh' | 'restore',
        source: GridEventSource,
        patch?: Readonly<import('../../types').LegacyGridStatePatch>,
        restore?: ReturnType<typeof splitGridStateInput>,
        context?: Readonly<{ value: unknown }>,
        replacement?: RemoteDatasource<T>,
    ): void {
        const rows = this.host.rowModel;
        if (
            !(rows instanceof RemoteRowModel) ||
            rows.kind !== 'serverSide' ||
            this.host.hierarchyRuntime?.mode === 'tree' ||
            restore?.hierarchy?.mode === 'tree'
        )
            throw new Error('Server pivot requires non-tree serverSide rows');
        const config =
            options === false ? false : normalizeServerPivot(options, this.host.columnModel);
        const current = this.host.stateModel.getCommittedState();
        const view = this.host.getPivotView();
        const sameSchema = config && view?.kernel.schema.schemaKey === getPivotSchemaKey(config);
        const sort = config
            ? (patch?.sort ?? (sameSchema ? current.sort : []))
            : (patch?.sort ?? this.host.pivotCommands.getSuspended()?.sort ?? current.sort);
        const requested: Readonly<LegacyGridState> = { ...current, ...patch, version: 1, sort };
        const prepared = this.host.stateModel.preparePatch(requested, (id) => {
            if (!config) return this.host.columnModel.hasColumn(id);
            assertPivotMeasureColumnId(id, config);
            return true;
        });
        const processing = prepared?.state ?? current;
        const expansion = normalizePivotExpansion(
            restore?.pivot?.enabled
                ? restore.pivot.expansion
                : sameSchema
                  ? view?.expansion
                  : undefined,
        );
        if (
            !config &&
            (restore?.selection?.version === 3 ||
                restore?.focus?.kind === 'pivotResult' ||
                restore?.suspended)
        )
            throw new Error(
                'Disabled pivot cannot contain result interaction or source suspension',
            );
        const sourceHierarchy = this.prepareServerPivotSourceHierarchy(restore?.hierarchy);
        const intent: Readonly<ServerPivotIntent<T>> = {
            source,
            options: config,
            processing,
            restore,
            wholeRestore: operation === 'restore',
            expansion,
            context,
            replacement,
            sourceHierarchy,
        };
        this.startServerPivotIntent(rows, operation, intent);
    }

    private prepareServerPivotSourceHierarchy(
        hierarchy: ReturnType<typeof splitGridStateInput>['hierarchy'],
    ): ServerPivotIntent<T>['sourceHierarchy'] {
        if (hierarchy === undefined) return undefined;
        if (hierarchy.mode === 'flat')
            return {
                runtime: null,
                state: null,
                configuration: {
                    hierarchy: null,
                    processing: {
                        valueCols: [],
                        groupTotals: false,
                        grandTotal: false,
                        aggregationScope: 'filtered',
                    },
                },
            };
        const restored = this.host.runValueProcessing(() =>
            prepareHierarchyRestore(
                hierarchy,
                {
                    columns: this.host.columnModel,
                    identity: this.host.identityConfig,
                    rowMode: 'serverSide',
                    runtime: this.host.hierarchyRuntime,
                    getBranchStatus: () => 'unknown',
                },
                this.host.hierarchyAdapters,
            ),
        );
        if (restored.runtime.mode !== 'group' || restored.state.mode !== 'group')
            throw new Error('Server pivot can restore only a flat or grouped source');
        const state = restored.state;
        return {
            runtime: restored.runtime,
            state,
            configuration: {
                hierarchy: {
                    rowGroupCols: state.columns,
                    expansion: state.expansion,
                    aggregateNames: new Set(Object.keys(restored.runtime.aggregateFunctions)),
                },
                processing: {
                    valueCols: state.valueColumns,
                    aggregationScope: state.aggregationScope,
                    groupTotals: state.groupTotals,
                    grandTotal: state.grandTotal,
                },
            },
        };
    }

    startServerPivotIntent(
        rows: RemoteRowModel<T>,
        operation: 'setPivot' | 'refresh' | 'restore',
        intent: Readonly<ServerPivotIntent<T>>,
    ): void {
        const dataEpoch = this.host.getIdentityModel().getDataEpoch();
        this.host.runDatasourceCallback(() =>
            this.host.remotePivot.start(operation, intent.options, intent, (retryGeneration) =>
                rows.preparePivotGeneration(
                    RemotePivotStore,
                    intent.options,
                    intent.processing,
                    intent.expansion,
                    dataEpoch,
                    this.host.pivotCommands.getRuntime().pivotColumnLimit,
                    () => this.host.hooks.scheduleRender(),
                    intent.context,
                    intent.sourceHierarchy?.configuration,
                    intent.replacement,
                    retryGeneration,
                ),
            ),
        );
    }

    private prepareServerPivotKernel(
        store: RemotePivotStore,
        projection = store.projection,
    ): Readonly<PreparedRemotePivotView> {
        const schema = store.getSchema()!;
        assertRemotePivotColumnLimit(
            schema.schema.length,
            this.host.pivotCommands.getRuntime().pivotColumnLimit,
        );
        const revision = store.getRevision();
        const paths = new Map<string, readonly string[]>();
        for (const { key } of schema.schema)
            if (key.totalKind === 'none') paths.set(JSON.stringify(key.pivotPath), key.pivotPath);
        return Object.freeze({
            config: store.getConfig(),
            base: Object.freeze({
                owner: store,
                dataEpoch: store.getDataEpoch(),
                sourceRevision: revision,
                contextRevision: store.getGeneration(),
            }),
            schema: Object.freeze({
                schemaKey: schema.schemaKey,
                schemaRevision: schema.schemaRevision,
                columns: schema.schema,
                pivotPaths: Object.freeze([...paths.values()]),
            }),
            remote: Object.freeze({ projection, counts: Object.freeze(store.getCounts()) }),
            assertCanCommit: (): void => {
                if (store.getRevision() !== revision || store.getSchema() !== schema)
                    throw new Error('Stale remote pivot projection');
            },
            dispose: (): void => {},
        });
    }

    commitServerPivot(
        intent: Readonly<ServerPivotIntent<T>>,
        generation?: Readonly<RemotePivotGeneration<T>>,
        dataUpdate = false,
    ): boolean {
        const rows = this.host.rowModel;
        if (!(rows instanceof RemoteRowModel)) return false;
        const pending = generation?.prepare();
        const store = generation ? generation.pivot : rows.getPivotStore();
        const { processing, restore, options, source, sourceHierarchy } = intent;
        const expansion =
            store && JSON.stringify(intent.expansion) !== JSON.stringify(store.getExpansion())
                ? store.prepareExpansion(intent.expansion)
                : undefined;
        const previousState = this.host.getState();
        const previousView = this.host.getPivotView();
        const commandVersion = this.host.transactionVersion;
        const previousPins = this.host.pendingPins;
        if (restore?.pinnedTotals !== undefined) {
            const snapshot = this.host.ensurePinnedRowsController().getSnapshot();
            this.host.pendingPins = {
                top: snapshot.top.supplied,
                bottom: snapshot.bottom.supplied,
                totals: restore.pinnedTotals,
            };
        }
        const identity = this.host.getIdentityModel();
        const nextIdentity = generation ? this.host.prepareIdentity(rows) : null;
        const previousHierarchyState = this.host.hierarchyState;
        const suspended = this.host.pivotCommands.getSuspended();
        let transition: ReturnType<GridPivotCommands<T>['prepare']> | undefined;
        let accepted = false;
        try {
            const remote = store && this.prepareServerPivotKernel(store, expansion?.projection);
            if (
                remote &&
                processing.sort.some(
                    ({ colId }) => !remote.schema.columns.some((column) => column.colId === colId),
                )
            )
                throw new Error('Server pivot response does not contain the requested sort column');
            if (
                restore?.pivot?.enabled &&
                restore.pivot.schema.schemaRevision !== remote?.schema.schemaRevision
            )
                throw new Error('Server pivot restore requires the requested schema revision');
            const sourceColumns = sourceHierarchy
                ? this.host.columnModel.preparePivotSourceColumns(
                      sourceHierarchy.runtime?.autoColumn ?? null,
                      options === false ? restore?.columns : restore?.suspended?.columns,
                  )
                : undefined;
            transition = this.host.runValueProcessing(() =>
                this.host.pivotCommands.prepare({
                    options,
                    processing,
                    rows,
                    dataEpoch: identity.getDataEpoch(),
                    columns: this.host.columnModel,
                    values: this.host.valueService,
                    captureSource: () => this.host.captureSuspendedSource(),
                    captureLayout: (count) => this.host.columnCommands.captureColumnContext(count),
                    rowHeight: this.host.pinRowHeight,
                    runCallback: (work) => this.host.runDatasourceCallback(work),
                    assertCurrent: () => {
                        if (
                            this.host.transactionVersion !== commandVersion ||
                            this.host.rowModel !== rows
                        )
                            throw new Error('Stale server pivot command');
                        pending?.assertCanCommit();
                    },
                    expansion: intent.expansion,
                    restoreColumns: restore?.columns,
                    restorePivot: restore?.pivot,
                    suspended: restore?.suspended,
                    dormantColumns: restore?.dormantColumns,
                    pinnedTotals:
                        this.host.pendingPins?.totals ??
                        this.host.pinnedRowsController?.getSnapshot().totals ??
                        false,
                    remote: remote ?? undefined,
                    sourceRowCount: pending?.rowCount,
                    sourceColumns,
                }),
            );
            const { nextView: view, columns } = transition;
            const spanScope = this.host.spanCommands?.hasDeclarations
                ? previousView
                    ? this.host.remoteSpanScope
                    : {
                          filters: JSON.stringify([
                              previousState.filters,
                              previousState.quickFilter,
                          ]),
                          sort: JSON.stringify(previousState.sort),
                      }
                : undefined;
            const sameSpanSource =
                spanScope &&
                intent.replacement === undefined &&
                intent.context === undefined &&
                sourceHierarchy === undefined &&
                spanScope.filters ===
                    JSON.stringify([processing.filters, processing.quickFilter]) &&
                (view || spanScope.sort === JSON.stringify(processing.sort));
            const pagination = view?.pagination ?? pending?.pagination ?? processing.pagination;
            const change = this.host.stateModel.preparePatch({ ...processing, pagination }, (id) =>
                view
                    ? view.kernel.schema.columns.some((column) => column.colId === id)
                    : this.host.columnModel.hasColumn(id),
            );
            const state = change?.state ?? this.host.stateModel.getCommittedState();
            const runtime = sourceHierarchy ? sourceHierarchy.runtime : this.host.hierarchyRuntime;
            const hierarchy =
                !view && pending?.hierarchyStore && runtime
                    ? this.host.runValueProcessing(
                          () =>
                              new RemoteHierarchyView({
                                  model: rows,
                                  configuration: pending,
                                  ...(sameSpanSource ? { identity: nextIdentity ?? identity } : {}),
                                  autoColumnId: runtime.autoColumn.colId,
                                  labels: runtime.labels,
                                  aggregateFormatter: runtime.aggregateFormatter,
                                  ...this.host.pinnedHierarchyOptions(),
                              }),
                      )
                    : null;
            const presentation = view
                ? this.host.preparePivotPresentation(view, state, columns, {
                      rows,
                      identity,
                      details: restore?.details,
                      spanSourceEpoch: sameSpanSource
                          ? this.host.spanCommands?.sourceEpoch
                          : nextIdentity?.getDataEpoch(),
                  })
                : this.host.preparePresentation(
                      state,
                      columns,
                      hierarchy?.getCounts().pageNodes ?? pending!.rowCount,
                      hierarchy?.getCounts().visibleNodes ?? pending!.totalRowCount,
                      rows,
                      undefined,
                      hierarchy?.getCounts().sourceRows ?? null,
                      undefined,
                      undefined,
                      hierarchy ?? undefined,
                      undefined,
                      {
                          pivot: null,
                          details: restore?.details,
                          identity: nextIdentity ?? identity,
                          spanHierarchy: hierarchy,
                          resumeSpanRows: sameSpanSource ? pending : undefined,
                      },
                  );
            const reachable = getReachableLeafIds(presentation.layout);
            const restoredFocus =
                restore?.focus === undefined ? this.host.getFocusPosition() : restore.focus;
            const restoreAddress = (
                row: Readonly<PivotResultRowAddress>,
            ): Readonly<PivotResultRowAddress> =>
                (restore?.focus?.kind === 'pivotResult' || restore?.selection?.version === 3) &&
                remote &&
                row.key.schemaKey === remote.schema.schemaKey
                    ? { ...row, key: { ...row.key, dataEpoch: remote.base.dataEpoch } }
                    : row;
            let target: Readonly<FocusPosition> = null;
            if (view && restoredFocus?.kind === 'pivotResult') {
                const cell = { ...restoredFocus.cell, row: restoreAddress(restoredFocus.cell.row) };
                if (
                    view.getDisplayIndex(cell.row) !== undefined &&
                    reachable.includes(cell.column.colId)
                )
                    target = { kind: 'pivotResult', cell };
            } else if (restoredFocus?.kind === 'header' && reachable.includes(restoredFocus.colId))
                target = restoredFocus;
            else if (restoredFocus?.kind === 'region') {
                const region = presentation.pinnedRows?.snapshot[restoredFocus.row.region];
                if (
                    region?.rows.some(
                        (row) =>
                            pinnedRegionAddressKey(row.address) ===
                            pinnedRegionAddressKey(restoredFocus.row),
                    )
                )
                    target = restoredFocus;
            }
            if (!view && restore?.focus === undefined && suspended?.focus) {
                const saved = suspended.focus;
                if (saved.kind === 'header' && reachable.includes(saved.colId)) target = saved;
                if (
                    saved.kind === 'cell' &&
                    'rowId' in saved.row &&
                    saved.row.rowId &&
                    reachable.includes(saved.colId)
                ) {
                    const position = pending?.getSourcePosition?.(saved.row.rowId);
                    if (position?.displayIndex !== undefined)
                        target = {
                            kind: 'cell',
                            rowId: saved.row.rowId,
                            displayIndex: position.displayIndex,
                            colId: saved.colId,
                        };
                }
            }
            const focus = dataUpdate ? null : this.host.focusModel.prepareFocus(target);
            const previousSelection = this.host.selectionModel?.getResultSnapshot();
            const restored = restore?.selection?.version === 3 ? restore.selection : undefined;
            const ranges = (restored?.ranges ?? previousSelection?.ranges ?? []).map((range) =>
                restored
                    ? {
                          ...range,
                          rows: range.rows.map(restoreAddress),
                          anchor: { ...range.anchor, row: restoreAddress(range.anchor.row) },
                          focus: { ...range.focus, row: restoreAddress(range.focus.row) },
                      }
                    : range,
            );
            const retainedRanges = ranges.filter(
                (range) =>
                    range.rows.every(
                        (row) =>
                            row.key.dataEpoch === remote?.base.dataEpoch &&
                            row.key.schemaKey === remote?.schema.schemaKey &&
                            (!restored || view?.getDisplayIndex(row) !== undefined),
                    ) && range.columns.every((column) => reachable.includes(column.colId)),
            );
            const sourceSelection =
                !view && restore?.selection?.version !== 3
                    ? (restore?.selection ?? suspended?.selection)
                    : undefined;
            const priorRows =
                sourceSelection?.rowIdentity.kind === 'stable' && pending?.getSourcePosition
                    ? sourceSelection.rowIds.flatMap((rowId) => {
                          const position = pending.getSourcePosition!(rowId);
                          return position &&
                              (position.displayIndex !== undefined ||
                                  (this.host.rowSelection !== false &&
                                      this.host.rowSelection.retainHiddenSelection))
                              ? [{ rowId, sourceIndex: position.sourceIndex }]
                              : [];
                      })
                    : [];
            const sourceSelectionChange =
                sourceSelection &&
                this.host.selectionModel?.prepareSelection(
                    priorRows,
                    [],
                    nextIdentity?.getSelectionIdentity(),
                );
            const selection = dataUpdate
                ? null
                : this.host.selectionModel?.prepareResultSelection(
                      view ? { version: 3, ranges: retainedRanges } : null,
                      sourceSelectionChange,
                  );
            // Supplied pins hidden by the pivot change alone: a pin change without row effects,
            // and nothing at all when the pins are the same.
            const rowsUnchanged =
                !generation &&
                !dataUpdate &&
                !restore &&
                !expansion &&
                !change &&
                !columns &&
                view !== null &&
                previousView !== null &&
                !presentation.pinnedRows?.dataChanged &&
                JSON.stringify(previousState.pivot) === JSON.stringify(transition.nextState) &&
                JSON.stringify(previousState.suspended) === JSON.stringify(transition.suspended) &&
                JSON.stringify(previousState.dormantColumns) ===
                    JSON.stringify(transition.dormantColumns);
            if (
                rowsUnchanged &&
                presentation.pinnedRows?.snapshot === presentation.pinnedRows?.previous
            )
                return false;
            transition.assertCanCommit();
            expansion?.assertCanCommit();
            if (change) this.host.stateModel.assertCanCommit(change);
            if (focus) this.host.focusModel.assertCanCommit(focus);
            if (selection) this.host.selectionModel!.assertResultCanCommit(selection);
            presentation.pinnedRows?.assertCanCommit();
            presentation.preparedDetail?.assertCanCommit();
            const retainedHierarchy = sourceHierarchy
                ? sourceHierarchy.state
                : this.host.publishedRemoteHierarchyState;
            transition.accept();
            if (pending) this.host.runDatasourceCallback(pending.commit);
            expansion?.commit();
            accepted = true;
            if (generation) this.host.remotePivot.accept(generation);
            if (change) this.host.stateModel.commitPrepared(change);
            if (columns) this.host.columnModel.commitPrepared(columns);
            if (view && generation) {
                this.host.hierarchy = null;
                this.host.hierarchyState = retainedHierarchy
                    ? new HierarchyStateModel(retainedHierarchy)
                    : null;
                this.host.publishedRemoteHierarchyState = retainedHierarchy;
            } else if (generation) {
                this.host.hierarchy =
                    rows.getHierarchyStore() && runtime
                        ? new RemoteHierarchyView({
                              model: rows,
                              identity: nextIdentity!,
                              autoColumnId: runtime.autoColumn.colId,
                              labels: runtime.labels,
                              aggregateFormatter: runtime.aggregateFormatter,
                              ...this.host.pinnedHierarchyOptions(),
                          })
                        : null;
                if (!this.host.hierarchy) this.host.hierarchyState = null;
                this.host.acceptRemoteHierarchyOwner();
            }
            if (sourceHierarchy) this.host.hierarchyRuntime = sourceHierarchy.runtime ?? undefined;
            if (generation && previousHierarchyState !== this.host.hierarchyState)
                previousHierarchyState?.destroy();
            if (generation) {
                this.host.clearRemoteReadView();
                this.host.commitIdentity(nextIdentity!);
            }
            if (selection) this.host.selectionModel!.commitResultSelection(selection);
            this.host.navigationCommands.commitReconciledFocus(focus);
            if (!dataUpdate && !rowsUnchanged) this.host.cellAnchor = null;
            this.host.pivotCommands.retire(previousView);
            if (generation?.releasePreviousSource)
                this.host.runDatasourceCallback(generation.releasePreviousSource);
            this.host.remoteSpanScope = view && sameSpanSource ? spanScope : undefined;
            this.host.finishMutation({
                source,
                state,
                change,
                columns,
                previousState,
                rowMutation: !dataUpdate && !rowsUnchanged,
                presentation,
                resultSelection: selection,
                focus,
                resetScrollTop: !!generation || change?.paginationChanged === true,
            });
            return true;
        } finally {
            this.host.pendingPins = previousPins;
            if (!accepted) {
                transition?.dispose();
                nextIdentity?.destroy();
            }
        }
    }
}
