import type { CommandTransactions } from './CommandTransactions';
import type { GridGroupingFeature } from '../modules/GridFeatures';
import type { PinnedRowCommands } from './PinnedRowCommands';
import type { HierarchyCommands } from './HierarchyCommands';
import type { PivotCommands } from './PivotCommands';
import type { ServerPivotCommands } from './ServerPivotCommands';
import type { DatasourceCommands } from './DatasourceCommands';
import type { GridCommandPipeline, GridCommandPipelineHooks } from '../GridCommandPipeline';
import { paginationStatesEqual } from './GridCommandSupport.ts';
import { missingPivotModule } from '../PivotAbsence.ts';
import { type ClientDataResult } from '../../data/client/ClientDataPipeline.ts';
import {
    DEFAULT_PAGE_SIZE,
    createPaginationProjection,
} from '../../data/client/ClientSidePagination.ts';
import {
    ClientSideRowModel,
    DirectRowModel,
    type ClientDisplayView,
} from '../../model/RowModel.ts';
import { isAsyncRowModel, isRemoteRowModel } from '../../model/AsyncRowModel.ts';
import type { PreparedRemoteConfiguration } from '../../model/RemoteRowModel';
import { RowIdentityModel } from '../../model/RowIdentityModel.ts';
import type { GridEventSource, GridState, GridStatePatch, RowSource } from '../../types.ts';
import { snapshotGridRestoreIntent } from '../GridStateV5.ts';
import { normalizeServerPivot } from '../../data/pivot/PivotNormalization.ts';
import {
    splitGridStateInput,
    assertFlatHierarchyState,
    type GridStateChange,
} from '../GridStateModel.ts';
import { HierarchyStateModel } from '../../data/hierarchy/HierarchyStateModel.ts';
import { isClientHierarchy } from '../../data/hierarchy/ClientHierarchyKind.ts';
import { type PreparedTreeInventory } from '../../data/hierarchy/TreeIngestion.ts';
import {
    FLAT_HIERARCHY_STATE,
    prepareHierarchyRestore,
} from '../../data/hierarchy/HierarchyNormalization.ts';

type Pipeline<T extends object> = GridCommandPipeline<T>;

/** Narrow pipeline state and operations used by DataCommands; the pipeline remains their owner. */
export interface DataCommandsHost<T extends object> {
    /** The grouping module, or `missingGroupingModule` without it. */
    requireGrouping(): GridGroupingFeature;
    readonly assertCanMutate: Pipeline<T>['assertCanMutate'];
    readonly cancelServerPivot: ServerPivotCommands<T>['cancelServerPivot'];
    readonly columnCommands: Pipeline<T>['columnCommands'];
    readonly columnModel: Pipeline<T>['columnModel'];
    readonly commitHierarchyView: HierarchyCommands<T>['commitHierarchyView'];
    readonly commitIdentity: Pipeline<T>['commitIdentity'];
    readonly commitPivotCommand: PivotCommands<T>['commitPivotCommand'];
    readonly createClientView: Pipeline<T>['createClientView'];
    readonly discardHierarchyCommand: HierarchyCommands<T>['discardHierarchyCommand'];
    emptySelection: Pipeline<T>['emptySelection'];
    readonly ensurePinnedRowsController: PinnedRowCommands<T>['ensurePinnedRowsController'];
    readonly finishMutation: CommandTransactions<T>['finishMutation'];
    readonly focusModel: Pipeline<T>['focusModel'];
    readonly getClientHierarchy: HierarchyCommands<T>['getClientHierarchy'];
    readonly getFocusPosition: Pipeline<T>['getFocusPosition'];
    readonly getGroupingState: HierarchyCommands<T>['getGroupingState'];
    readonly getHierarchyView: HierarchyCommands<T>['getHierarchyView'];
    readonly getIdentityModel: Pipeline<T>['getIdentityModel'];
    readonly getPivotRequestState: ServerPivotCommands<T>['getPivotRequestState'];
    readonly getPivotView: PivotCommands<T>['getPivotView'];
    readonly getState: Pipeline<T>['getState'];
    hierarchy: Pipeline<T>['hierarchy'];
    readonly hierarchyAdapters: Pipeline<T>['hierarchyAdapters'];
    readonly hierarchyRuntime: Pipeline<T>['hierarchyRuntime'];
    hierarchyState: Pipeline<T>['hierarchyState'];
    readonly historyModel: Pipeline<T>['historyModel'];
    readonly hooks: Pipeline<T>['hooks'];
    readonly identityConfig: Pipeline<T>['identityConfig'];
    readonly identityModel: Pipeline<T>['identityModel'];
    readonly installHierarchyRuntime: HierarchyCommands<T>['installHierarchyRuntime'];
    readonly navigationCommands: Pipeline<T>['navigationCommands'];
    pendingPins: Pipeline<T>['pendingPins'];
    readonly pinnedHierarchyOptions: PinnedRowCommands<T>['pinnedHierarchyOptions'];
    readonly pinnedRowsController: Pipeline<T>['pinnedRowsController'];
    readonly prepareIdentity: Pipeline<T>['prepareIdentity'];
    readonly preparePresentation: CommandTransactions<T>['preparePresentation'];
    readonly prepareSourceHeightTransition: CommandTransactions<T>['prepareSourceHeightTransition'];
    processingVersion: Pipeline<T>['processingVersion'];
    publishedRemoteHierarchyState: Pipeline<T>['publishedRemoteHierarchyState'];
    readonly remotePivot: Pipeline<T>['remotePivot'];
    /** Whether the pivot module is installed. */
    readonly pivotInstalled: boolean;
    readonly replaceRowModel: Pipeline<T>['replaceRowModel'];
    readonly requestServerPivot: ServerPivotCommands<T>['requestServerPivot'];
    readonly resetDatasource: DatasourceCommands<T>['resetDatasource'];
    rowHeights: Pipeline<T>['rowHeights'];
    readonly rowIdGetter: Pipeline<T>['rowIdGetter'];
    readonly rowModel: Pipeline<T>['rowModel'];
    readonly runValueProcessing: Pipeline<T>['runValueProcessing'];
    savedEmptySelection: Pipeline<T>['savedEmptySelection'];
    readonly selectionCommands: Pipeline<T>['selectionCommands'];
    readonly selectionModel: Pipeline<T>['selectionModel'];
    readonly spanCommands: Pipeline<T>['spanCommands'];
    readonly startServerPivotIntent: ServerPivotCommands<T>['startServerPivotIntent'];
    readonly stateModel: Pipeline<T>['stateModel'];
    treeInventory: Pipeline<T>['treeInventory'];
    readonly valueService: Pipeline<T>['valueService'];
}

/** Row source replacement and refresh plus sort, filter, pagination and grid state input. Grouping, expansion and pivot transitions reuse the hierarchy and pivot commands. */
export class DataCommands<T extends object> {
    private readonly host: DataCommandsHost<T>;

    constructor(host: DataCommandsHost<T>) {
        this.host = host;
    }

    private replaceHierarchySource(
        rows: readonly T[],
        tree?: Readonly<PreparedTreeInventory<T>>,
        refresh = false,
    ): void {
        const previous = this.host.rowModel;
        const remote = isRemoteRowModel(previous) && previous.kind === 'serverSide';
        if ((!(previous instanceof ClientSideRowModel) && !remote) || !this.host.hierarchy)
            throw new Error('Hierarchy source is not initialized');
        // Owned rows under a hierarchy, server grouping included, become a client hierarchy.
        this.host.requireGrouping();
        // A staged owner carries the future data version without invalidating accepted caches.
        const rowModel = new ClientSideRowModel(rows, undefined, previous.getDataVersion() + 1);
        const nextTree = tree
            ? this.host.runValueProcessing(() =>
                  refresh
                      ? this.host.requireGrouping().prepareTreeRefresh(tree, rowModel)
                      : Object.freeze({ ...tree, rowModel }),
              )
            : undefined;
        const identity = this.host.prepareIdentity(rowModel);
        const previousEpoch = this.host.getIdentityModel().getDataEpoch();
        const owner = remote
            ? new HierarchyStateModel(this.host.getGroupingState())
            : this.host.hierarchyState!;
        try {
            const current = this.host.getClientHierarchy();
            const state = owner.getSnapshot();
            if (state.mode === 'flat')
                throw new Error('Source replacement requires active hierarchy');
            const command = this.host.runValueProcessing(() =>
                this.host.requireGrouping().prepareGridHierarchy(
                    {
                        ...(current?.getBuildContext().input ?? {
                            columnModel: this.host.columnModel,
                            valueService: this.host.valueService,
                            runtime: this.host.hierarchyRuntime!,
                            state,
                            processing: this.host.stateModel.getCommittedState(),
                            rowHeights: this.host.rowHeights,
                        }),
                        rowModel,
                        identity,
                        tree: nextTree,
                        ...this.host.pinnedHierarchyOptions(),
                    },
                    owner,
                    current ?? undefined,
                ),
            );
            this.host.commitHierarchyView(
                command,
                'api',
                null,
                undefined,
                {
                    previous,
                    candidate: Object.freeze({ rowModel, identity }),
                    previousEpoch,
                    nextTree,
                },
                this.host.hierarchyRuntime!,
                owner,
            );
        } catch (error) {
            if (this.host.rowModel !== rowModel) identity.destroy();
            if (owner !== this.host.hierarchyState) owner.destroy();
            throw error;
        }
    }

    setRowData(rowData: readonly T[]): void {
        if (this.host.getPivotView()?.isRemote())
            throw new Error('Server pivot requires a datasource for row replacement');
        if (this.host.getPivotView()) {
            this.host.assertCanMutate();
            const rows = new ClientSideRowModel(
                rowData,
                undefined,
                this.host.rowModel.getDataVersion() + 1,
            );
            const identity = this.host.prepareIdentity(rows);
            try {
                this.host.commitPivotCommand(
                    this.host.getPivotView()!.kernel.config,
                    'api',
                    undefined,
                    {
                        previous: this.host.rowModel,
                        candidate: { rowModel: rows, identity },
                        previousEpoch: this.host.getIdentityModel().getDataEpoch(),
                    },
                );
            } finally {
                if (this.host.rowModel !== rows) identity.destroy();
            }
            return;
        }
        this.host.assertCanMutate();
        if (this.host.hierarchy) {
            if (!Array.isArray(rowData)) throw new TypeError('Client row data must be an array');
            let tree: Readonly<PreparedTreeInventory<T>> | undefined;
            const rows: readonly T[] = this.host.runValueProcessing(() => {
                if (this.host.hierarchyRuntime!.mode !== 'tree')
                    return Object.freeze(Array.from(rowData));
                tree = this.host.requireGrouping().prepareTreeInput(
                    rowData,
                    {
                        treeData: this.host.hierarchyRuntime!.treeData,
                        identity: this.host.identityConfig,
                    },
                    this.host.treeInventory,
                );
                return tree.sourceRows;
            });
            this.replaceHierarchySource(rows, tree);
            return;
        }
        const previousState = this.host.getState();
        const nextRowModel = new ClientSideRowModel(rowData, this.host.rowIdGetter);
        const identity = this.host.prepareIdentity(nextRowModel);
        const state = this.host.stateModel.getSnapshot();
        const result = this.host.createClientView(nextRowModel, state, 'api');
        const stateChange = paginationStatesEqual(state.pagination, result.pagination)
            ? null
            : this.host.stateModel.preparePatch({
                  version: 1,
                  pagination: result.pagination,
              });
        const columns = this.host.columnCommands.prepareColumns(
            undefined,
            result.view.windowLength,
        );
        const presentation = this.host.preparePresentation(
            stateChange?.state ?? state,
            columns,
            result.view.windowLength,
            result.view.totalRowCount,
            nextRowModel,
            undefined,
            undefined,
            result.view,
            undefined,
            undefined,
            undefined,
            this.host.hooks.detailEnabled || this.host.spanCommands?.hasDeclarations
                ? { identity }
                : undefined,
        );
        const selection = this.host.selectionCommands.prepareSelectionReconcile(
            nextRowModel,
            identity,
            'api',
            result.view,
            undefined,
            false,
            presentation,
        );
        const focus = this.host.navigationCommands.prepareFocusReconcile(
            nextRowModel,
            identity,
            presentation.layout,
            result.view.windowLength,
            'api',
            result.view,
            undefined,
            presentation,
        );
        nextRowModel.commitDisplayView(result.view, ++this.host.processingVersion, 'owned');
        if (stateChange) this.host.stateModel.commitPrepared(stateChange);
        this.host.replaceRowModel(nextRowModel);
        // The tree inventory belongs to the replaced rows; the height input is grid
        // configuration and stays for a hierarchy turned on later.
        this.host.treeInventory = undefined;
        this.host.commitIdentity(identity);
        if (selection) this.host.selectionModel!.commitPrepared(selection);
        this.host.selectionCommands.retainSelectedIdentities();
        if (columns) this.host.columnModel.commitPrepared(columns);
        this.host.navigationCommands.commitReconciledFocus(focus);
        const historyReason = this.host.historyModel?.clear() ? 'dataChange' : undefined;
        this.host.finishMutation({
            source: 'api',
            state: stateChange?.state ?? state,
            change: stateChange,
            resetScrollTop: stateChange?.paginationChanged,
            columns: null,
            previousState,
            rowMutation: true,
            presentation,
            selection,
            focus,
            rowTransaction: undefined,
            cellChanges: undefined,
            historyReason,
        });
    }

    setRowSource(rowSource: RowSource<T>): void {
        this.host.assertCanMutate();
        if (this.host.hierarchy)
            throw new Error('Disable hierarchy before switching to a direct row source');
        const previousState = this.host.getState();
        const nextRowModel = new DirectRowModel(rowSource, this.host.rowIdGetter);
        const identity = this.host.prepareIdentity(nextRowModel);
        const stateChange = this.host.stateModel.preparePatch({
            version: 1,
            sort: [],
            filters: {},
            quickFilter: '',
            pagination: { enabled: false, page: 0, pageSize: DEFAULT_PAGE_SIZE },
        });
        const count = this.host.runValueProcessing(() => nextRowModel.getDisplayedRowCount());
        const columns = this.host.columnCommands.prepareColumns(undefined, count);
        const presentation = this.host.preparePresentation(
            stateChange?.state ?? this.host.stateModel.getCommittedState(),
            columns,
            count,
            count,
            nextRowModel,
            undefined,
            undefined,
            undefined,
            undefined,
            undefined,
            undefined,
            this.host.hooks.detailEnabled || this.host.spanCommands?.hasDeclarations
                ? { identity }
                : undefined,
        );
        const selection = this.host.selectionCommands.prepareSelectionReconcile(
            nextRowModel,
            identity,
            'api',
            undefined,
            undefined,
            false,
            presentation,
        );
        const focus = this.host.navigationCommands.prepareFocusReconcile(
            nextRowModel,
            identity,
            presentation.layout,
            count,
            'api',
            undefined,
            undefined,
            presentation,
        );
        this.host.replaceRowModel(nextRowModel);
        this.host.treeInventory = undefined;
        this.host.commitIdentity(identity);
        if (selection) this.host.selectionModel!.commitPrepared(selection);
        this.host.selectionCommands.retainSelectedIdentities();
        if (stateChange) this.host.stateModel.commitPrepared(stateChange);
        if (columns) this.host.columnModel.commitPrepared(columns);
        this.host.navigationCommands.commitReconciledFocus(focus);
        const historyReason = this.host.historyModel?.clear() ? 'dataChange' : undefined;
        this.host.finishMutation({
            source: 'api',
            state: stateChange?.state ?? this.host.stateModel.getSnapshot(),
            change: stateChange,
            resetScrollTop: stateChange !== null,
            columns: null,
            previousState,
            rowMutation: true,
            presentation,
            selection,
            focus,
            rowTransaction: undefined,
            cellChanges: undefined,
            historyReason,
        });
    }

    refreshRows(): void {
        this.host.assertCanMutate(true);
        if (isRemoteRowModel(this.host.rowModel) && this.host.rowModel.kind === 'serverSide') {
            const intent = this.host.remotePivot.getIntent();
            if (intent) {
                this.host.startServerPivotIntent(this.host.rowModel, 'refresh', intent);
                return;
            }
            const pivot = this.host.getPivotView();
            if (pivot) {
                this.host.requestServerPivot(pivot.kernel.config, 'refresh', 'api');
                return;
            }
        }
        if (this.host.getPivotView() && this.host.rowModel instanceof ClientSideRowModel) {
            const rows = Array.from(
                { length: this.host.rowModel.getSourceRowCount() },
                (_, index) => this.host.rowModel.getSourceRow(index)!,
            );
            this.setRowData(rows);
            return;
        }
        if (isAsyncRowModel(this.host.rowModel)) {
            this.host.resetDatasource(this.host.rowModel.prepareRefresh());
            return;
        }
        if (this.host.hierarchy) {
            const rows =
                this.host.treeInventory?.sourceRows ??
                Object.freeze(
                    Array.from(
                        { length: this.host.rowModel.getSourceRowCount() },
                        (_, index) => this.host.rowModel.getSourceRow(index)!,
                    ),
                );
            this.replaceHierarchySource(rows, this.host.treeInventory, true);
            return;
        }
        const sourceRows = this.host.rowModel;
        const previousTree = this.host.treeInventory;
        const nextTree =
            previousTree && sourceRows instanceof ClientSideRowModel
                ? this.host.runValueProcessing(() =>
                      this.host.requireGrouping().prepareTreeRefresh(previousTree, sourceRows),
                  )
                : previousTree;
        const previousState = this.host.getState();
        const identity = this.host.prepareIdentity(
            this.host.rowModel,
            null,
            this.host.rowModel.getDataVersion() + 1,
        );
        let stateChange: GridStateChange | null = null;
        let result: Readonly<ClientDataResult> | null = null;
        if (this.host.rowModel instanceof ClientSideRowModel) {
            const state = this.host.stateModel.getSnapshot();
            result = this.host.createClientView(this.host.rowModel, state, 'api');
            if (!paginationStatesEqual(state.pagination, result.pagination)) {
                stateChange = this.host.stateModel.preparePatch({
                    version: 1,
                    pagination: result.pagination,
                });
            }
        }
        const count =
            result?.view.windowLength ?? this.host.columnCommands.captureDisplayedRowCount();
        const columns = this.host.columnCommands.prepareColumns(undefined, count);
        const presentation = this.host.preparePresentation(
            stateChange?.state ?? this.host.stateModel.getCommittedState(),
            columns,
            count,
            result?.view.totalRowCount,
            this.host.rowModel,
            undefined,
            undefined,
            result?.view,
            undefined,
            undefined,
            undefined,
            this.host.hooks.detailEnabled || this.host.spanCommands?.hasDeclarations
                ? { identity }
                : undefined,
        );
        const selection = this.host.selectionCommands.prepareSelectionReconcile(
            this.host.rowModel,
            identity,
            'api',
            result?.view,
            undefined,
            false,
            presentation,
        );
        const focus = this.host.navigationCommands.prepareFocusReconcile(
            this.host.rowModel,
            identity,
            presentation.layout,
            count,
            'api',
            result?.view,
            undefined,
            presentation,
        );
        if (result && this.host.rowModel instanceof ClientSideRowModel)
            this.host.rowModel.commitDisplayView(
                result.view,
                ++this.host.processingVersion,
                'owned',
            );
        if (stateChange) this.host.stateModel.commitPrepared(stateChange);
        if (columns) this.host.columnModel.commitPrepared(columns);
        this.host.rowModel.invalidate();
        this.host.treeInventory = nextTree;
        this.host.commitIdentity(identity);
        if (selection) this.host.selectionModel!.commitPrepared(selection);
        this.host.selectionCommands.retainSelectedIdentities();
        this.host.navigationCommands.commitReconciledFocus(focus);
        const historyReason = this.host.historyModel?.clear() ? 'dataChange' : undefined;
        this.host.finishMutation({
            source: 'api',
            state: stateChange?.state ?? this.host.stateModel.getSnapshot(),
            change: stateChange,
            resetScrollTop: stateChange?.paginationChanged,
            columns: null,
            previousState,
            rowMutation: true,
            presentation,
            selection,
            focus,
            rowTransaction: undefined,
            cellChanges: undefined,
            historyReason,
        });
    }

    applyStatePatch(state: Readonly<GridStatePatch>, source: GridEventSource): void {
        this.host.assertCanMutate();
        const server =
            isRemoteRowModel(this.host.rowModel) && this.host.rowModel.kind === 'serverSide';
        let input = splitGridStateInput(
            server && source === 'stateRestore' ? snapshotGridRestoreIntent(state) : state,
            this.host.hooks.getDetailState?.(),
            this.host.hooks.getFullWidthAddress !== undefined,
            this.host.hooks.detailEnabled,
            true,
            true,
            (this.host.rowModel instanceof ClientSideRowModel ||
                (isRemoteRowModel(this.host.rowModel) &&
                    this.host.rowModel.kind === 'serverSide')) &&
                this.host.hierarchyRuntime?.mode !== 'tree',
        );
        if (input.pivot?.enabled && !this.host.pivotInstalled) throw missingPivotModule();
        const currentFocus = this.host.getFocusPosition();
        if (
            input.focus === null &&
            !this.host.getPivotView() &&
            currentFocus?.kind !== 'fullWidth' &&
            currentFocus?.kind !== 'pivotResult' &&
            currentFocus?.kind !== 'region'
        )
            input = { ...input, focus: undefined };
        const rows = this.host.rowModel;
        if (isRemoteRowModel(rows) && rows.kind === 'serverSide') {
            const view = this.host.getPivotView();
            const options = input.pivot?.enabled
                ? input.pivot
                : input.pivot?.enabled === false
                  ? false
                  : (view?.kernel.config ?? false);
            if (!options && !view && input.pivot?.enabled === false) this.host.cancelServerPivot();
            if (options || view) {
                const processing = input.processing;
                const current = this.host.stateModel.getCommittedState();
                const needsQuery =
                    !options ||
                    !view ||
                    (input.pivot?.enabled &&
                        (input.pivot.schema.schemaRevision !== view.kernel.schema.schemaRevision ||
                            JSON.stringify(
                                normalizeServerPivot(input.pivot, this.host.columnModel),
                            ) !== JSON.stringify(view.kernel.config))) ||
                    (input.hierarchy !== undefined &&
                        JSON.stringify(input.hierarchy) !==
                            JSON.stringify(this.host.getState().hierarchy)) ||
                    (processing.sort !== undefined &&
                        JSON.stringify(processing.sort) !== JSON.stringify(current.sort)) ||
                    (processing.filters !== undefined &&
                        JSON.stringify(processing.filters) !== JSON.stringify(current.filters)) ||
                    (processing.quickFilter !== undefined &&
                        processing.quickFilter !== current.quickFilter);
                if (needsQuery) {
                    this.host.requestServerPivot(
                        options,
                        source === 'stateRestore' ? 'restore' : 'setPivot',
                        source,
                        processing,
                        input,
                    );
                } else {
                    if (
                        processing.pagination !== undefined &&
                        this.host.getPivotRequestState().status !== 'idle'
                    )
                        this.host.cancelServerPivot();
                    this.host.commitPivotCommand(
                        options,
                        source,
                        processing,
                        undefined,
                        input.columns,
                        input.pivot?.enabled ? input.pivot.expansion : undefined,
                        input,
                    );
                }
                return;
            }
            if (
                input.processing.filters !== undefined ||
                input.processing.quickFilter !== undefined ||
                input.processing.sort !== undefined ||
                input.processing.pagination !== undefined ||
                input.hierarchy !== undefined
            )
                this.host.cancelServerPivot();
        }
        const previousPending = this.host.pendingPins;
        if (
            input.pinnedTotals !== undefined &&
            JSON.stringify(input.pinnedTotals) !==
                JSON.stringify(this.host.pinnedRowsController?.getSnapshot().totals ?? false)
        ) {
            const snapshot = this.host.ensurePinnedRowsController().getSnapshot();
            this.host.pendingPins = {
                top: snapshot.top.supplied,
                bottom: snapshot.bottom.supplied,
                totals: input.pinnedTotals,
            };
        }
        try {
            this.applyStateInput(input, source);
        } finally {
            this.host.pendingPins = previousPending;
        }
    }

    private applyStateInput(
        input: ReturnType<typeof splitGridStateInput>,
        source: GridEventSource,
    ): void {
        if (input.pivot !== undefined || this.host.getPivotView()) {
            const options =
                input.pivot?.enabled === false
                    ? false
                    : input.pivot?.enabled
                      ? input.pivot
                      : this.host.getPivotView()!.kernel.config;
            if (options === false && !this.host.getPivotView()) {
                if (input.selection?.version === 3 || input.suspended)
                    throw new Error(
                        'Disabled pivot cannot contain result interaction or source suspension',
                    );
            } else {
                this.host.commitPivotCommand(
                    options,
                    source,
                    input.processing,
                    undefined,
                    input.columns,
                    input.pivot?.enabled ? input.pivot.expansion : undefined,
                    input,
                );
                return;
            }
        }
        if (input.selection?.version === 3 || input.focus?.kind === 'pivotResult')
            throw new Error('Result interaction requires an enabled pivot');
        const restoredSelection =
            input.selection === undefined
                ? undefined
                : this.host.selectionCommands.captureSelectionRestore(input.selection);
        if (
            (this.host.hierarchy || input.hierarchy !== undefined) &&
            input.hierarchy?.mode !== 'flat'
        ) {
            const remote =
                isRemoteRowModel(this.host.rowModel) && this.host.rowModel.kind === 'serverSide';
            if (!(this.host.rowModel instanceof ClientSideRowModel) && !remote)
                throw new Error('Hierarchy requires owned client or serverSide rows');
            let runtime = this.host.hierarchyRuntime;
            let owner = this.host.hierarchyState;
            let authored = owner?.getSnapshot() ?? FLAT_HIERARCHY_STATE;
            const current = this.host.getHierarchyView();
            const currentSchema = authored;
            if (input.hierarchy !== undefined) {
                const restored = prepareHierarchyRestore(
                    input.hierarchy,
                    {
                        columns: this.host.columnModel,
                        identity: this.host.identityConfig,
                        rowMode: remote ? 'serverSide' : 'client',
                        runtime,
                        // The accepted inventory includes filtered-out branches. For a new
                        // schema only snapshot shape here; preparation validates membership.
                        getBranchStatus: (key) => {
                            if (
                                currentSchema.mode === 'flat' ||
                                key.mode !== currentSchema.mode ||
                                key.columns.length !== currentSchema.columns.length ||
                                key.columns.some((id, index) => id !== currentSchema.columns[index])
                            )
                                return 'present';
                            return !current || current.getBranchHandle(key) === undefined
                                ? remote
                                    ? 'unknown'
                                    : 'absent'
                                : 'present';
                        },
                    },
                    this.host.hierarchyAdapters,
                );
                runtime = restored.runtime;
                owner ??= new HierarchyStateModel(FLAT_HIERARCHY_STATE);
                authored = owner.prepareState(restored.state)?.state ?? authored;
            }
            const change = this.host.stateModel.preparePatch(input.processing);
            if (
                !change &&
                input.columns === undefined &&
                authored === owner?.getSnapshot() &&
                restoredSelection === undefined &&
                input.focus === undefined &&
                input.details === undefined &&
                this.host.pendingPins === undefined
            )
                return;
            if (authored.mode === 'flat' || !runtime || !owner)
                throw new Error('Expected active hierarchy state');
            this.host.installHierarchyRuntime(
                runtime,
                authored,
                owner,
                source,
                change,
                input.columns,
                restoredSelection,
                input.focus,
                input.details,
            );
            return;
        }
        assertFlatHierarchyState(input.hierarchy);
        let remoteConfiguration: Readonly<PreparedRemoteConfiguration<T>> | null = null;
        let asyncIdentity: RowIdentityModel<T> | undefined;
        try {
            const previousHierarchy = this.host.hierarchy;
            const disableHierarchy = previousHierarchy !== null && input.hierarchy?.mode === 'flat';
            const remoteDisable = disableHierarchy && isRemoteRowModel(this.host.rowModel);
            const flatHierarchy =
                disableHierarchy && !remoteDisable
                    ? this.host.hierarchyState!.prepareState(FLAT_HIERARCHY_STATE)
                    : null;
            // Shape/identity/width failures must precede expensive row callbacks.
            const restoreColumns = disableHierarchy
                ? (this.host.columnModel.prepareHierarchyColumn(
                      null,
                      { ...this.host.columnModel.getLayoutSnapshot().context, isMeasurable: false },
                      input.columns,
                  )?.state ?? this.host.columnModel.getColumnState())
                : input.columns;
            if (!disableHierarchy && input.columns !== undefined)
                this.host.columnModel.prepareColumnRestore(input.columns);
            const previousState = this.host.getState();
            const requestedChange = this.host.stateModel.preparePatch(input.processing);
            let change = requestedChange;
            let commitRows: (() => void) | null = null;
            let finalRowCount = this.host.columnCommands.captureDisplayedRowCount();
            let totalRowCount: number | undefined;
            let candidateView: Readonly<ClientDisplayView> | undefined;
            let candidatePage: Readonly<{ windowStart: number; windowLength: number }> | undefined;
            let asyncQueryChanged = false;
            let sourceTransition: ReturnType<
                CommandTransactions<T>['prepareSourceHeightTransition']
            >;
            if ((requestedChange || remoteDisable) && isAsyncRowModel(this.host.rowModel)) {
                const requested =
                    requestedChange?.state ?? this.host.stateModel.getCommittedState();
                if (remoteDisable && isRemoteRowModel(this.host.rowModel))
                    remoteConfiguration = this.host.rowModel.prepareHierarchyConfiguration(
                        null,
                        {},
                        requested,
                    );
                const candidate = remoteConfiguration ?? this.host.rowModel.prepareState(requested);
                change = paginationStatesEqual(requested.pagination, candidate.pagination)
                    ? requestedChange
                    : this.host.stateModel.preparePatch({
                          ...requested,
                          pagination: candidate.pagination,
                      });
                finalRowCount = candidate.rowCount;
                totalRowCount = candidate.totalRowCount;
                asyncQueryChanged = candidate.queryChanged;
                if (candidate.queryChanged)
                    asyncIdentity = this.host.prepareIdentity(this.host.rowModel);
                else
                    candidateView = {
                        mapping: null,
                        totalRowCount: candidate.totalRowCount,
                        windowStart: candidate.pagination.enabled
                            ? candidate.pagination.page * candidate.pagination.pageSize
                            : 0,
                        windowLength: candidate.rowCount,
                    };
                if (change || remoteConfiguration) {
                    sourceTransition = this.host.hooks.prepareRowHeights
                        ? this.host.prepareSourceHeightTransition(
                              candidate.queryChanged ? 'empty' : 'page',
                              this.host.rowModel,
                          )
                        : undefined;
                    commitRows = (): void => {
                        candidate.commit();
                        sourceTransition?.publish();
                        remoteConfiguration = null;
                    };
                }
            }
            if (
                (requestedChange || disableHierarchy) &&
                this.host.rowModel instanceof ClientSideRowModel
            ) {
                const rowModel = this.host.rowModel;
                const paginationOnly =
                    !disableHierarchy &&
                    requestedChange?.paginationChanged &&
                    !requestedChange.sortChanged &&
                    !requestedChange.filterChanged;
                if (paginationOnly) {
                    const projection = createPaginationProjection(
                        this.host.rowModel.getTotalRowCount(),
                        requestedChange.state.pagination,
                    );
                    const normalizedChange = this.normalizePaginationChange(
                        requestedChange,
                        projection.pagination,
                    );
                    change = normalizedChange;
                    candidatePage = projection;
                    finalRowCount = projection.windowLength;
                    totalRowCount = this.host.rowModel.getTotalRowCount();
                    if (change)
                        commitRows = (): void => {
                            rowModel.commitPaginationWindow(
                                projection.windowStart,
                                projection.windowLength,
                                ++this.host.processingVersion,
                            );
                        };
                } else {
                    const requested =
                        requestedChange?.state ?? this.host.stateModel.getCommittedState();
                    const result = this.host.createClientView(
                        this.host.rowModel,
                        requested,
                        source,
                    );
                    change = paginationStatesEqual(requested.pagination, result.pagination)
                        ? requestedChange
                        : this.host.stateModel.preparePatch({
                              ...requested,
                              pagination: result.pagination,
                          });
                    candidateView = result.view;
                    finalRowCount = result.view.windowLength;
                    totalRowCount = result.view.totalRowCount;
                    if (change || disableHierarchy)
                        commitRows = (): void => {
                            rowModel.commitDisplayView(
                                result.view,
                                ++this.host.processingVersion,
                                'owned',
                            );
                        };
                }
            }
            const columns = disableHierarchy
                ? this.host.columnModel.prepareHierarchyColumn(
                      null,
                      this.host.runValueProcessing(() =>
                          this.host.columnCommands.captureColumnContext(finalRowCount),
                      ),
                      restoreColumns,
                  )
                : this.host.columnCommands.prepareColumns(input.columns, finalRowCount);
            const columnChange = columns?.state !== previousState.columns ? columns : null;
            if (
                !change &&
                !columnChange &&
                !disableHierarchy &&
                input.focus === undefined &&
                input.details === undefined &&
                this.host.pendingPins === undefined
            ) {
                if (restoredSelection !== undefined)
                    this.host.selectionCommands.commitSelection(
                        this.host.selectionCommands.prepareRestoredSelection(
                            restoredSelection,
                            this.host.rowModel,
                            this.host.getIdentityModel(),
                            this.host.columnModel.getLayoutSnapshot(),
                            source,
                            true,
                        ),
                        source,
                    );
                return;
            }
            let presentation = this.host.preparePresentation(
                change?.state ?? this.host.stateModel.getCommittedState(),
                columns,
                finalRowCount,
                totalRowCount,
                this.host.rowModel,
                undefined,
                // A reset targets an unloaded future source, not the old hierarchy's leaf cache.
                asyncQueryChanged ? null : undefined,
                candidateView,
                candidatePage,
                undefined,
                sourceTransition?.transition,
                this.host.hooks.detailEnabled || this.host.spanCommands?.hasDeclarations
                    ? {
                          identity: asyncIdentity,
                          details: input.details,
                          ...(disableHierarchy ? { spanHierarchy: null } : {}),
                      }
                    : undefined,
            );
            if (
                !change &&
                !columnChange &&
                !disableHierarchy &&
                input.focus === undefined &&
                restoredSelection === undefined &&
                !presentation.preparedDetail
            )
                return;
            if (
                asyncQueryChanged &&
                restoredSelection &&
                (restoredSelection.rowIds.length || restoredSelection.ranges.length)
            )
                throw new Error('Cannot restore unloaded selection while changing a remote query');
            let selection = asyncQueryChanged
                ? (this.host.selectionModel?.prepareSelection(
                      [],
                      [],
                      asyncIdentity!.getSelectionIdentity(),
                  ) ?? null)
                : restoredSelection !== undefined
                  ? this.host.selectionCommands.prepareRestoredSelection(
                        restoredSelection,
                        this.host.rowModel,
                        this.host.getIdentityModel(),
                        presentation.layout,
                        source,
                        true,
                        this.host.selectionModel,
                        null,
                    )
                  : change || disableHierarchy
                    ? this.host.selectionCommands.prepareSelectionReconcile(
                          this.host.rowModel,
                          this.host.getIdentityModel(),
                          source,
                          candidateView,
                          candidatePage,
                          disableHierarchy,
                          presentation,
                      )
                    : null;
            if (presentation.fullWidth)
                selection = this.host.runValueProcessing(() =>
                    this.host.selectionCommands.prepareContentSelection(
                        selection,
                        presentation,
                        this.host.getIdentityModel(),
                        this.host.selectionModel,
                        restoredSelection !== undefined,
                    ),
                );
            const focus = input.focus
                ? this.host.runValueProcessing(() =>
                      this.host.navigationCommands.prepareContentFocus(
                          input.focus!,
                          presentation,
                          this.host.rowModel,
                          this.host.getIdentityModel(),
                          candidateView,
                          candidatePage,
                          true,
                      ),
                  )
                : input.focus === null &&
                    (this.host.getFocusPosition()?.kind === 'fullWidth' ||
                        this.host.getFocusPosition()?.kind === 'region')
                  ? this.host.focusModel.prepareFocus(null)
                  : asyncQueryChanged
                    ? this.host.focusModel.prepareReconcile({
                          rowCount: finalRowCount,
                          colIds: this.host.navigationCommands.getReconciliationColumns(
                              presentation.layout,
                          ),
                          previousColIds: this.host.navigationCommands.getReconciliationColumns(
                              this.host.columnModel.getLayoutSnapshot(),
                          ),
                          row: null,
                      })
                    : this.host.navigationCommands.prepareFocusReconcile(
                          this.host.rowModel,
                          this.host.getIdentityModel(),
                          presentation.layout,
                          finalRowCount,
                          source,
                          candidateView,
                          candidatePage,
                          presentation,
                      );
            let interaction:
                | ReturnType<
                      NonNullable<GridCommandPipelineHooks<T>['prepareHierarchyInteraction']>
                  >
                | undefined;
            let settled = false;
            try {
                if (disableHierarchy && this.host.hooks.prepareHierarchyInteraction)
                    interaction = this.host.runValueProcessing(() =>
                        this.host.hooks.prepareHierarchyInteraction!(null, presentation.layout),
                    );
                if (interaction?.assertCanCommit)
                    this.host.runValueProcessing(interaction.assertCanCommit);
                remoteConfiguration?.assertCanCommit();
                if (flatHierarchy) this.host.hierarchyState!.assertCanCommit(flatHierarchy);
                if (disableHierarchy) {
                    if (columns) this.host.columnModel.assertCanCommit(columns);
                    if (change) this.host.stateModel.assertCanCommit(change);
                    if (selection) this.host.selectionModel!.assertCanCommit(selection);
                    if (focus) this.host.focusModel.assertCanCommit(focus);
                }
                // Async commits can synchronously dispatch application AbortSignal listeners.
                // Keep their reentrant commands outside the accepted prepare/commit transaction.
                if (commitRows) this.host.runValueProcessing(commitRows);
                if (asyncIdentity) this.host.commitIdentity(asyncIdentity);
                if (change) this.host.stateModel.commitPrepared(change);
                if (columns) this.host.columnModel.commitPrepared(columns);
                if (disableHierarchy) {
                    if (flatHierarchy) this.host.hierarchyState!.commitPrepared(flatHierarchy);
                    else this.host.hierarchyState = new HierarchyStateModel(FLAT_HIERARCHY_STATE);
                    this.host.publishedRemoteHierarchyState = null;
                    this.host.hierarchy = null;
                    this.host.emptySelection = null;
                    this.host.savedEmptySelection = null;
                    if (isClientHierarchy(previousHierarchy)) previousHierarchy.destroy();
                }
                settled = true;
                if (selection) this.host.selectionModel!.commitPrepared(selection);
                if (selection) this.host.selectionCommands.retainSelectedIdentities();
                this.host.navigationCommands.commitReconciledFocus(focus);
                if (interaction) {
                    const prepared = presentation;
                    const accept = interaction.commit;
                    presentation = {
                        ...prepared,
                        commit: (): void => {
                            accept();
                            if (prepared.commit) prepared.commit();
                            else this.host.hooks.updatePresentation(this.host.getState());
                        },
                    };
                }
                this.host.finishMutation({
                    source,
                    state: change?.state ?? this.host.stateModel.getCommittedState(),
                    change,
                    resetScrollTop:
                        !!change &&
                        (change.sortChanged || change.filterChanged || change.paginationChanged),
                    columns: columnChange,
                    previousState,
                    rowMutation:
                        change !== null || disableHierarchy || presentation.preparedDetail != null,
                    presentation,
                    selection,
                    focus,
                });
            } catch (error) {
                if (!settled) this.host.discardHierarchyCommand(null, interaction, [error]);
                throw error;
            }
        } finally {
            remoteConfiguration?.dispose();
            if (asyncIdentity && asyncIdentity !== this.host.identityModel) asyncIdentity.destroy();
        }
    }

    private normalizePaginationChange(
        requestedChange: GridStateChange,
        pagination: Readonly<GridState['pagination']>,
    ): GridStateChange | null {
        if (paginationStatesEqual(requestedChange.state.pagination, pagination)) {
            return requestedChange;
        }
        return this.host.stateModel.preparePatch({
            ...requestedChange.state,
            pagination,
        });
    }
}
