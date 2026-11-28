import { createClientDataView, type ClientDataResult } from '../data/client/ClientDataPipeline.ts';
import {
    prepareClientRowTransactions,
    type ClientRowTransactionCandidate,
} from '../data/client/ClientRowTransactions.ts';
import {
    DEFAULT_PAGE_SIZE,
    createPaginationProjection,
} from '../data/client/ClientSidePagination.ts';
import {
    ColumnModel,
    getMovedColumnPatch,
    type PreparedColumnTransaction,
} from '../model/ColumnModel.ts';
import type { ColumnLayoutContext, ColumnLayoutSnapshot } from '../model/ColumnLayout.ts';
import { distributeColumnWidths } from '../model/ColumnLayout.ts';
import {
    GridSpanCommands,
    readSpanRowAddress,
    resolveSpanRow,
    type PreparedSpanChange,
    type ResolvedSpanColumn,
    type StagedSpanRows,
} from './GridSpanCommands.ts';
import {
    EMPTY_CELL_SPAN_STATE,
    EMPTY_SPAN_PROJECTION,
    type SpanProjection,
} from '../model/SpanIndex.ts';
import type { CellSpan, CellSpanState, RealRowAddress, RealRowParams } from '../types/layout';
import { ClientSideRowModel, DirectRowModel, type ClientDisplayView } from '../model/RowModel.ts';
import type { OwnedRowModel } from '../model/RowModel.ts';
import { isAsyncRowModel } from '../model/AsyncRowModel.ts';
import type {
    DatasourceState,
    RemoteDatasource,
    ViewportDatasource,
} from '../data/remote/RemoteTypes';
import type {
    PreparedRemoteState,
    PreparedRemoteConfiguration,
    RemotePivotGeneration,
    RemotePivotSourceConfiguration,
} from '../model/RemoteRowModel';
import {
    assertRemoteDatasource,
    assertViewportDatasource,
} from '../data/remote/RemoteValidation.ts';
import { GridValueError, ValueService } from '../model/ValueService.ts';
import { prepareCellChanges, snapshotCellMutationOptions } from '../model/CellMutationService.ts';
import { EditModel, inspectEditableValue } from '../model/EditModel.ts';
import { RowIdentityModel, RowIdentityError } from '../model/RowIdentityModel.ts';
import type { NormalizedRowIdentity } from '../model/RowIdentityModel.ts';
import { assertAlignment } from '../rendering/ViewportNavigation.ts';
import { FocusModel, type FocusChange, type FocusRowProjection } from '../model/FocusModel.ts';
import { resolveNearestLeaf, getReachableLeafIds } from '../model/GridNavigation.ts';
import {
    prepareFocusReconciliation,
    prepareSelectionReconciliation,
    prepareSelectionRestore,
    reconcileIdentityRanges,
    reconciliationColumns,
} from './SelectionReconciliation.ts';
import {
    SelectionModel,
    CellEligibilityError,
    assertSelectionStateVersion,
    type SelectionChange,
    type SelectedRowEntry,
    type SelectionHierarchyContext,
} from '../model/SelectionModel.ts';
import type {
    GridErrorEvent,
    GridEventMap,
    GridEventSource,
    GridEventType,
    GridState,
    GridStatePatch,
    LegacyGridState,
    ColumnState,
    ColumnStatePatch,
    ColumnPin,
    RowSource,
    RowAddress,
    CellAddress,
    CellKey,
    CellRangeState,
    CellSelectionOptions,
    ScrollAlignment,
    FocusPosition,
    FocusOptions,
    RowSelectionOptions,
    SelectionState,
    RowDataTransaction,
    RowTransactionResult,
    CellValueChange,
    CellMutationOptions,
    CellMutationResult,
    CellValueChangeRecord,
    ValueChangeOrigin,
    EditSession,
    EditSessionChangedEvent,
    EditSessionChangeReason,
} from '../types.ts';
import { GridEventService } from './GridEventService.ts';
import {
    phase8StateSnapshot,
    normalizeResultSelectionState,
    snapshotGridRestoreIntent,
} from './GridStateV5.ts';
import { GridPivotCommands } from './GridPivotCommands.ts';
import { GridRemotePivotController } from './GridRemotePivotController.ts';
import {
    normalizePivotRuntime,
    normalizePivotExpansion,
    type PivotRuntime,
} from './GridPivotState.ts';
import { normalizeServerPivot } from '../data/pivot/PivotNormalization.ts';
import { assertPivotMeasureColumnId, getPivotSchemaKey } from '../data/pivot/PivotKey.ts';
import type { PreparedRemotePivotView } from '../data/pivot/PivotTypes';
import type { RemotePivotStore } from '../data/remote/RemotePivotStore';
import {
    assertRemotePivotColumnLimit,
    RemotePivotValidationError,
} from '../data/remote/RemotePivotValidation.ts';
import type {
    PivotOptions,
    PivotState,
    PivotResultNode,
    PivotCounts,
    PivotConfig,
    PivotRequestState,
    ServerPivotCounts,
    PivotResultRowAddress,
    PivotResultCellAddress,
    PivotExpansionState,
    SelectionStateV3,
    SuspendedGridViewState,
    SourceViewFocusPosition,
} from '../types';
import type { NavigationTarget } from '../model/GridNavigation';
import { encodeTsv } from '../data/clipboard/TsvCodec.ts';
import type { PivotResultView } from '../data/pivot/PivotResultView';
import { RowHeightIndex } from '../model/RowHeightIndex.ts';
import {
    GridPinnedRowsController,
    type PinnedRowsSnapshot,
    type PreparedPinnedRowsCommit,
} from './GridPinnedRowsController.ts';
import type {
    PinnedRow,
    PinnedRowRegion,
    PinnedTotalsOptions,
    RowHeightBounds,
} from '../types/layout';
import {
    snapshotPinnedRegionAddress,
    pinnedRegionAddressKey,
    type PinnedRegionAddress,
} from '../model/PinnedRegionAddress.ts';
import { isPinnedRowReachable } from '../rendering/PinnedRowsWindow.ts';
import type { PinnedRowBudget } from '../model/PinnedRowModel';
import { DatasourceFrameCoordinator } from './DatasourceFrameCoordinator.ts';
import {
    GridStateModel,
    splitGridStateInput,
    assertFlatHierarchyState,
    type GridStateChange,
} from './GridStateModel.ts';
import {
    normalizeHistoryOptions,
    UndoRedoModel,
    type HistoryDirection,
    type HistoryReplay,
} from '../model/UndoRedoModel.ts';
import { prepareRowHistory, type RowHistoryEntry } from '../data/client/RowHistory.ts';
import type { HistoryOptions, HistoryState, HistoryResult, HistoryChangedEvent } from '../types.ts';
import type { FillOptions, FillRange } from '../types.ts';
import { normalizeFillOptions, type FillSelection } from '../data/client/CellFill.ts';
import type { ClipboardTargetContext } from '../data/clipboard/ClipboardTargets.ts';
import {
    prepareHistoryMutation,
    prepareOwnedCellMutation,
    prepareFillMutation,
    prepareFillSelection,
} from './GridRowMutations.ts';
import {
    HierarchyStateModel,
    hierarchyStatesEqual,
} from '../data/hierarchy/HierarchyStateModel.ts';
import {
    ClientHierarchy,
    prepareClientHierarchyHeightReset,
    type ClientHierarchyInput,
} from '../data/hierarchy/ClientHierarchy.ts';
import type { HierarchyAddressView } from '../data/hierarchy/HierarchyView';
import { RemoteHierarchyView } from '../data/hierarchy/RemoteHierarchyView.ts';
import { RemoteRowModel } from '../model/RemoteRowModel.ts';
import { hierarchyFullWidthKinds } from './GridHierarchyHeightController.ts';
import type { FullWidthFocusPosition, RegionFocusPosition } from '../types/layout';
import {
    prepareTreeTransactions,
    prepareTreeInput,
    prepareTreeRefresh,
    type PreparedTreeInventory,
    type PreparedTreeTransaction,
} from '../data/hierarchy/TreeIngestion.ts';
import {
    FLAT_HIERARCHY_STATE,
    prepareHierarchyRestore,
    normalizeHierarchyOptions,
    hierarchyRuntimesEqual,
    type HierarchyRuntimeAdapters,
    type NormalizedHierarchyOptions,
} from '../data/hierarchy/HierarchyNormalization.ts';
import {
    prepareGridHierarchy,
    prepareGridHierarchyPinnedTotals,
    prepareGridHierarchyExpansion,
    prepareRemoteHierarchyExpansion,
    prepareRemoteHierarchyInitialization,
    prepareRemoteHierarchyConfiguration,
    createSelectionHierarchyContext,
    projectHierarchyFocusRow,
    prepareHierarchyFocusParticipant,
    prepareHierarchySelectionParticipant,
    type PreparedGridHierarchy,
} from './GridHierarchyCommands.ts';
import type {
    HierarchyCounts,
    HierarchyState,
    HierarchyOptions,
    RowGroupingOptions,
    DisplayNode,
    DisplayNodeAddress,
    DisplayCellAddress,
    HierarchyNodeKey,
} from '../types';

import type {
    GridPresentationCandidate,
    GridMutationContext,
    GridFinishMutationContext,
    SourceHeightTransition,
    PreparedPresentation,
} from './GridCommandContext';
export type { GridPresentationCandidate } from './GridCommandContext';

interface PreparedInteractionSource<T extends object> {
    readonly hierarchy: RemoteHierarchyView<T>;
    readonly identity: RowIdentityModel<T>;
    readonly model: SelectionModel | null;
    readonly selection: Readonly<SelectionChange> | null;
    readonly focus: Readonly<FocusChange> | null;
    assertCanCommit(): void;
}

interface PreparedSelectionSource<T extends object> extends PreparedInteractionSource<T> {
    readonly model: SelectionModel;
    readonly selection: Readonly<SelectionChange>;
}

interface HierarchySourceCommit<T extends object> {
    readonly previous: OwnedRowModel<T>;
    readonly candidate: Readonly<Pick<ClientRowTransactionCandidate<T>, 'rowModel' | 'identity'>>;
    readonly transaction?: Readonly<ClientRowTransactionCandidate<T>>;
    readonly previousEpoch: string;
    readonly report?: Readonly<RowTransactionResult>;
    readonly tree?: Readonly<PreparedTreeTransaction<T>>;
    readonly nextTree?: Readonly<PreparedTreeInventory<T>>;
    readonly replay?: Readonly<HistoryReplay<RowHistoryEntry<T>>>;
    readonly cellChanges?: Readonly<{
        origin: ValueChangeOrigin;
        changes: readonly Readonly<CellValueChangeRecord>[];
    }>;
}

export interface PreparedGridEditor {
    readonly accept: (session: Readonly<EditSession>) => void;
    readonly dispose: () => void;
}

export interface GridCommandPipelineHooks<T extends object> {
    readonly getPinnedBudget?: () => Readonly<PinnedRowBudget> | undefined;
    readonly prepareRowHeights?: boolean;
    readonly getDetailState?: () => Readonly<import('../types').DetailState>;
    readonly detailEnabled?: boolean;
    readonly assertActive?: () => void;
    readonly onRowModelChanged?: (rowModel: OwnedRowModel<T>) => void;
    readonly onDataEpochChanged?: () => void;
    readonly resetScrollTop: () => void;
    readonly updatePresentation: (state: Readonly<GridState>) => void;
    readonly scheduleRender: () => void;
    readonly onMutationAccepted?: (
        source: GridEventSource,
        version: number,
        resetScrollTop: boolean,
    ) => void;
    readonly onPresentationFailure?: (cause: unknown, source: GridEventSource) => void;
    readonly ensureVisible?: (request: Readonly<VisibilityRequest>) => boolean;
    readonly canFocus?: (position: NonNullable<FocusPosition>) => boolean;
    readonly getFullWidthAddress?: (
        displayIndex: number,
    ) => Readonly<import('../types/layout').RealRowAddress> | undefined;
    readonly assertCellRows?: (first: number, last: number) => void;
    readonly assertCellSource?: (
        sourceIndex: number,
        params?: Readonly<import('../types/layout').RealRowParams<T>>,
    ) => void;
    readonly focusDom?: () => void;
    readonly captureColumnContext?: (rowCount: number) => Readonly<ColumnLayoutContext>;
    readonly measureColumnWidths?: (ids: readonly string[]) => readonly number[];
    readonly preparePresentation?: (
        candidate: Readonly<GridPresentationCandidate<T>>,
    ) => import('./GridCommandContext').PreparedPresentationCommit<T>;
    readonly prepareRowTransaction?: (
        previous: ClientSideRowModel<T>,
        next: ClientSideRowModel<T>,
    ) => () => void;
    readonly prepareHierarchyInteraction?: (
        hierarchy: HierarchyAddressView<T> | null,
        layout: Readonly<ColumnLayoutSnapshot<T>>,
    ) => Readonly<{ assertCanCommit?: () => void; commit: () => void; dispose?: () => void }>;
    readonly prepareEditor?: (
        candidate: Readonly<Omit<EditSession, 'token' | 'validationMessage'>>,
        data: T,
        column: Readonly<ReturnType<ColumnModel<T>['getColumns']>[number]>,
    ) => PreparedGridEditor | false | undefined;
}

export interface VisibilityRequest {
    readonly preserveVisibleSpan?: boolean;
    readonly displayIndex?: number;
    readonly colId?: string;
    readonly alignment: ScrollAlignment;
    readonly header?: boolean;
}

export interface GridCommandPipelineOptions<T extends object> {
    readonly cellSpans?: readonly Readonly<CellSpan>[];
    readonly initialPivot?: false | Readonly<PivotOptions>;
    readonly initialPivotRestore?: ReturnType<typeof splitGridStateInput>;
    readonly pivotRuntime?: Readonly<PivotRuntime<T>>;
    readonly rowHeight?: number;
    readonly rowHeightBounds?: Readonly<import('../types/layout').RowHeightBounds>;
    readonly pinnedRows?: Readonly<{
        top?: readonly Readonly<import('../types/layout').PinnedRow<T>>[];
        bottom?: readonly Readonly<import('../types/layout').PinnedRow<T>>[];
    }>;
    readonly pinnedTotals?: false | Readonly<import('../types/layout').PinnedTotalsOptions>;
    readonly rowHeights?: ClientHierarchyInput<T>['rowHeights'];
    readonly hierarchy?: Readonly<Exclude<NormalizedHierarchyOptions<T>, { mode: 'flat' }>>;
    readonly hierarchyAdapters?: Readonly<HierarchyRuntimeAdapters<T>>;
    readonly tree?: Readonly<PreparedTreeInventory<T>>;
    readonly fill?: false | Readonly<FillOptions>;
    readonly history?: false | Readonly<HistoryOptions>;
    readonly rowModel: OwnedRowModel<T>;
    readonly rowIdGetter?: (row: T, sourceIndex: number) => string;
    readonly rowIdentity?: Readonly<NormalizedRowIdentity<T>> | null;
    readonly identityRequired?: boolean;
    /** Prepare the client reverse ID index with each accepted source, without requiring selection identity. */
    readonly identityEager?: boolean;
    readonly rowSelection?: false | Readonly<RowSelectionOptions>;
    readonly cellSelection?: false | Readonly<CellSelectionOptions>;
    readonly identityModel?: RowIdentityModel<T>;
    readonly createUUID?: () => string;
    readonly stateModel: GridStateModel;
    readonly columnModel: ColumnModel<T>;
    readonly valueService: ValueService<T>;
    readonly eventService: GridEventService;
    readonly hooks: GridCommandPipelineHooks<T>;
    readonly initialColumns?: Readonly<ColumnState>;
    readonly initialSelection?: Readonly<SelectionState>;
    readonly initialDetails?: Readonly<import('../types').DetailState>;
}

export interface GridCommandVersions {
    readonly selectionVersion: number;
    readonly focusVersion: number;
    readonly transactionVersion: number;
    readonly modelVersion: number;
    readonly processingVersion: number;
    readonly layoutVersion: number;
}

export interface RowSelectionSummary {
    readonly loadedOnly?: boolean;
    readonly disabled: boolean;
    readonly checked: boolean;
    readonly mixed: boolean;
}

export interface PreparedDatasourceFrame<T extends object> {
    readonly state: Readonly<LegacyGridState>;
    readonly hierarchy?: HierarchyAddressView<T>;
    readonly rejectPreparation: () => void;
    readonly prepare: (
        layout: Readonly<ColumnLayoutSnapshot<T>>,
        presentation?: Readonly<PreparedPresentation<T>>,
    ) => {
        readonly commit: () => void;
        readonly emit: (presentationAccepted?: boolean) => void;
    };
}

interface ServerPivotIntent<T extends object> {
    readonly source: GridEventSource;
    readonly options: Readonly<PivotConfig> | false;
    readonly processing: Readonly<LegacyGridState>;
    readonly expansion: Readonly<PivotExpansionState>;
    readonly restore?: ReturnType<typeof splitGridStateInput>;
    readonly wholeRestore?: boolean;
    readonly context?: Readonly<{ value: unknown }>;
    readonly replacement?: RemoteDatasource<T>;
    readonly sourceHierarchy?: Readonly<{
        runtime: Readonly<Extract<NormalizedHierarchyOptions<T>, { mode: 'group' }>> | null;
        state: Readonly<Exclude<HierarchyState, { mode: 'flat' }>> | null;
        configuration: Readonly<RemotePivotSourceConfiguration>;
    }>;
}

const DISABLED_ROW_SELECTION: Readonly<RowSelectionSummary> = Object.freeze({
    disabled: true,
    checked: false,
    mixed: false,
});

const EMPTY_PIN_PROJECTION = Object.freeze({
    top: Object.freeze([]),
    bottom: Object.freeze([]),
    excludedRanks: Object.freeze([]),
});
type AdvancedFocusPosition = FullWidthFocusPosition | RegionFocusPosition;

export class GridCommandPipeline<T extends object> {
    declare private spanCommands?: GridSpanCommands;
    declare private initialSpans?: readonly Readonly<CellSpan>[];
    declare private remoteSpanScope?: Readonly<{ filters: string; sort: string }>;
    private initialPivot: false | Readonly<PivotOptions>;
    private initialPivotRestore: ReturnType<typeof splitGridStateInput> | undefined;
    private readonly pivotCommands: GridPivotCommands<T>;
    private readonly remotePivot = new GridRemotePivotController<ServerPivotIntent<T>, T>(() => {
        this.remotePivotStatusDirty = true;
        this.hooks.scheduleRender();
    });
    private remotePivotStatusDirty = false;
    declare private pinnedRowsController?: GridPinnedRowsController<T>;
    declare private pendingPins?: Readonly<{
        top: readonly Readonly<PinnedRow<T>>[];
        bottom: readonly Readonly<PinnedRow<T>>[];
        totals: false | Readonly<PinnedTotalsOptions>;
    }>;
    private readonly pinRowHeight: number;
    private readonly pinBounds: Readonly<RowHeightBounds> | undefined;
    private rowHeights: ClientHierarchyInput<T>['rowHeights'];
    private hierarchyAdapters: Readonly<HierarchyRuntimeAdapters<T>> | undefined;
    private hierarchyRuntime:
        | Readonly<Exclude<NormalizedHierarchyOptions<T>, { mode: 'flat' }>>
        | undefined;
    private hierarchyState: HierarchyStateModel | null = null;
    private hierarchy: HierarchyAddressView<T> | null = null;
    private publishedRemoteHierarchyState: Readonly<HierarchyState> | null = null;
    private remoteReadView: RemoteHierarchyView<T> | null = null;
    private remoteReadIdentity: RowIdentityModel<T> | null = null;
    private treeInventory: Readonly<PreparedTreeInventory<T>> | undefined;
    private readonly fillOptions: false | Readonly<Required<FillOptions>>;
    private fillSelectionCache: {
        readonly stamp: string;
        value: Readonly<FillSelection> | null;
    } | null = null;
    private readonly historyOptions: false | Readonly<Required<HistoryOptions>>;
    private historyModel: UndoRedoModel<RowHistoryEntry<T>> | null = null;
    private readonly focusModel = new FocusModel();
    private readonly rowSelection: false | Readonly<RowSelectionOptions>;
    private readonly cellSelection: false | Readonly<CellSelectionOptions>;
    private rangeSerial = 0;
    private cellAnchor: {
        readonly key: Readonly<CellKey>;
        readonly sourceIndex: number | undefined;
        readonly dataEpoch: string;
        readonly rangeId: string | null;
        readonly spanRangeIds?: readonly string[];
    } | null = null;
    private selectionModel: SelectionModel | null = null;
    private emptySelection: Readonly<SelectionState> | null = null;
    private savedEmptySelection: Readonly<SelectionState> | null = null;
    private initialSelection?: Readonly<SelectionState>;
    private initialDetails?: Readonly<import('../types').DetailState>;
    private rowAnchor: Readonly<SelectedRowEntry & { dataEpoch: string }> | null = null;
    private rowSummary: { stamp: string; value: Readonly<RowSelectionSummary> } | null = null;
    private rowModelRevision = 0;
    private focusRowModelRevision = -1;
    private focusDataVersion = -1;
    private focusMappingVersion = -1;
    private focusHierarchy: HierarchyAddressView<T> | null = null;
    private focusAddress: Readonly<{
        focus: Readonly<FocusPosition>;
        key: Readonly<HierarchyNodeKey>;
    }> | null = null;
    private rowModel: OwnedRowModel<T>;
    private rowIdGetter?: (row: T, sourceIndex: number) => string;
    private identityConfig: Readonly<NormalizedRowIdentity<T>> | null;
    private readonly identityRequired: boolean;
    private readonly identityEager: boolean;
    private createUUID?: () => string;
    private identityModel: RowIdentityModel<T> | null;
    private readonly stateModel: GridStateModel;
    private readonly columnModel: ColumnModel<T>;
    private readonly valueService: ValueService<T>;
    private readonly eventService: GridEventService;
    private readonly hooks: GridCommandPipelineHooks<T>;
    private readonly initialColumns?: Readonly<ColumnState>;
    private transactionVersion = 0;
    private modelVersion = 0;
    private processingVersion = 0;
    private valueProcessing = false;
    private menuProviderActive = false;
    private readonly valueDeliveryFailures = new WeakSet<AggregateError>();
    private readonly reportedValueErrors = new WeakSet<GridValueError | RowIdentityError>();
    private eventDispatchDepth = 0;
    private destroyed = false;
    private editRequestSerial = 0;
    private editModel: EditModel | null = null;
    private committingEditToken: number | null = null;
    private reportedDatasourceErrors = new Set<string>();
    private datasourceFrames: DatasourceFrameCoordinator | null = null;
    private acceptedDatasourceFrame: {
        readonly emit: (presentationAccepted: boolean) => void;
        readonly isDelivered: () => boolean;
    } | null = null;

    constructor(options: GridCommandPipelineOptions<T>) {
        if (options.cellSpans?.length) this.initialSpans = options.cellSpans;
        this.initialPivot = options.initialPivot ?? false;
        this.initialPivotRestore = options.initialPivotRestore;
        this.pivotCommands = new GridPivotCommands(
            options.pivotRuntime ?? normalizePivotRuntime<T>({}),
        );
        this.fillOptions = normalizeFillOptions(options.fill);
        this.historyOptions = normalizeHistoryOptions(options.history);
        this.rowModel = options.rowModel;
        this.rowIdGetter = options.rowIdGetter;
        this.identityConfig =
            options.rowIdentity ??
            (options.rowIdGetter
                ? Object.freeze({
                      kind: 'getter',
                      getRowId: options.rowIdGetter,
                      sourceProvided: false,
                  })
                : null);
        this.rowSelection = options.rowSelection ?? false;
        this.cellSelection = options.cellSelection ?? false;
        this.identityRequired =
            options.identityRequired === true ||
            this.rowSelection !== false ||
            this.cellSelection !== false;
        this.identityEager = options.identityEager === true;
        this.createUUID = options.createUUID;
        this.identityModel = options.identityModel ?? null;
        this.stateModel = options.stateModel;
        this.columnModel = options.columnModel;
        this.valueService = options.valueService;
        this.eventService = options.eventService;
        this.hooks = options.hooks;
        this.rowHeights = options.rowHeights;
        this.pinRowHeight = options.rowHeight ?? options.rowHeights?.estimate ?? 26;
        this.pinBounds = options.rowHeightBounds;
        if (options.pinnedRows || options.pinnedTotals) {
            const controller = this.ensurePinnedRowsController();
            const prepared = controller.prepare({
                top: options.pinnedRows?.top ?? [],
                bottom: options.pinnedRows?.bottom ?? [],
                totals: options.pinnedTotals ?? false,
                projection: EMPTY_PIN_PROJECTION,
            });
            this.pendingPins = {
                top: prepared.snapshot.top.supplied,
                bottom: prepared.snapshot.bottom.supplied,
                totals: prepared.snapshot.totals,
            };
        }
        this.initialColumns = options.initialColumns;
        this.initialSelection = options.initialSelection;
        this.initialDetails = options.initialDetails;
        this.hierarchyAdapters = options.hierarchyAdapters ?? {};
        this.hierarchyRuntime = options.hierarchy;
        this.treeInventory = options.tree;
        if (options.hierarchy) {
            if (
                this.rowModel instanceof RemoteRowModel &&
                this.rowModel.kind === 'serverSide' &&
                this.rowModel.getHierarchyStore()
            ) {
                this.hierarchyState = this.rowModel.getHierarchyStore()!.getStateOwner();
                this.publishedRemoteHierarchyState = this.hierarchyState.getSnapshot();
            } else if (this.rowModel instanceof ClientSideRowModel) {
                this.hierarchyState = new HierarchyStateModel(options.hierarchy.state);
            } else throw new Error('Client hierarchy requires owned client source rows');
            this.rememberHierarchyRuntime(options.hierarchy);
        }
    }

    initialize(): Readonly<GridState> {
        if (this.initialPivot && this.initialSpans)
            throw new Error('Cell span declarations cannot target a pivot result (synthetic)');
        if (this.initialSelection !== undefined)
            this.initialSelection = this.captureSelectionRestore(this.initialSelection);
        const identity = this.prepareIdentity(this.rowModel, this.identityModel);
        let state = this.stateModel.getSnapshot();
        if (this.initialPivot) {
            const server =
                this.rowModel instanceof RemoteRowModel && this.rowModel.kind === 'serverSide';
            if (
                (!(this.rowModel instanceof ClientSideRowModel) && !server) ||
                this.hierarchyRuntime?.mode === 'tree'
            )
                throw new Error('Pivot constructor requires non-tree client or serverSide rows');
            if (this.hierarchyRuntime) {
                const columns = this.columnModel.prepareHierarchyColumn(
                    this.hierarchyRuntime.autoColumn,
                    { ...this.columnModel.getLayoutSnapshot().context, isMeasurable: false },
                    this.initialColumns,
                );
                if (columns) this.columnModel.commitPrepared(columns);
            } else if (this.initialColumns) {
                const columns = this.columnModel.prepareColumnRestore(this.initialColumns);
                if (columns) this.columnModel.commitPrepared(columns);
            }
            this.commitIdentity(identity);
            const initial = this.prepareInitialSelection(
                identity,
                this.columnModel.getLayoutSnapshot(),
            );
            this.selectionModel = initial.model;
            if (initial.change) initial.model!.commitPrepared(initial.change);
            const restore = this.initialPivotRestore;
            if (server) {
                this.requestServerPivot(
                    this.initialPivot,
                    restore ? 'restore' : 'setPivot',
                    'stateRestore',
                    restore?.processing,
                    restore,
                );
                this.initialPivot = false;
                this.initialPivotRestore = undefined;
                this.initialSelection = undefined;
                this.initialDetails = undefined;
                return this.getState();
            }
            this.commitPivotCommand(
                this.initialPivot,
                'stateRestore',
                restore?.processing,
                undefined,
                restore?.columns,
                restore?.pivot?.enabled ? restore.pivot.expansion : undefined,
                restore,
                true,
            );
            this.initialPivot = false;
            this.initialPivotRestore = undefined;
            this.initialSelection = undefined;
            this.initialDetails = undefined;
            return this.getState();
        }
        if (this.hierarchyRuntime) return this.initializeHierarchy(identity, state);
        if (isAsyncRowModel(this.rowModel)) {
            const candidate = this.rowModel.prepareState(state);
            const change = paginationStatesEqual(state.pagination, candidate.pagination)
                ? null
                : this.stateModel.preparePatch({ version: 1, pagination: candidate.pagination });
            const columns = this.prepareColumns(this.initialColumns, candidate.rowCount);
            const presentation = this.preparePresentation(
                change?.state ?? state,
                columns,
                candidate.rowCount,
                candidate.totalRowCount,
                this.rowModel,
                undefined,
                undefined,
                undefined,
                undefined,
                undefined,
                undefined,
                this.initialSpans ? { identity } : undefined,
            );
            const initial = this.prepareInitialSelection(
                identity,
                columns?.layout ?? this.columnModel.getLayoutSnapshot(),
                presentation,
            );
            candidate.commit();
            if (change) this.stateModel.commitPrepared(change);
            if (columns) this.columnModel.commitPrepared(columns);
            this.acceptSpanChange(presentation.spans);
            presentation.pinnedRows?.accept();
            presentation.commit?.();
            this.selectionModel = initial.model;
            this.commitIdentity(identity);
            if (initial.change) this.selectionModel!.commitPrepared(initial.change);
            this.initialSelection = undefined;
            this.initialDetails = undefined;
            return this.getState();
        }
        if (!(this.rowModel instanceof ClientSideRowModel)) {
            const count = this.captureDisplayedRowCount();
            const columns = this.prepareColumns(this.initialColumns, count);
            const presentation = this.preparePresentation(
                state,
                columns,
                count,
                undefined,
                this.rowModel,
                undefined,
                undefined,
                undefined,
                undefined,
                undefined,
                undefined,
                this.initialSpans ? { identity } : undefined,
            );
            const initial = this.prepareInitialSelection(
                identity,
                columns?.layout ?? this.columnModel.getLayoutSnapshot(),
                presentation,
            );
            if (columns) this.columnModel.commitPrepared(columns);
            this.acceptSpanChange(presentation.spans);
            presentation.pinnedRows?.accept();
            presentation.commit?.();
            this.selectionModel = initial.model;
            this.commitIdentity(identity);
            if (initial.change) this.selectionModel!.commitPrepared(initial.change);
            this.retainSelectedIdentities();
            this.initialSelection = undefined;
            this.initialDetails = undefined;
            return this.getState();
        }

        const result = this.createClientView(this.rowModel, state, 'stateRestore');
        const columns = this.prepareColumns(this.initialColumns, result.view.windowLength);
        const change = !paginationStatesEqual(state.pagination, result.pagination)
            ? this.stateModel.preparePatch({
                  version: 1,
                  pagination: result.pagination,
              })
            : null;
        if (change) state = change.state;
        const presentation = this.preparePresentation(
            state,
            columns,
            result.view.windowLength,
            result.view.totalRowCount,
            this.rowModel,
            undefined,
            undefined,
            result.view,
            undefined,
            undefined,
            undefined,
            this.initialSpans ? { identity } : undefined,
        );
        const initial = this.prepareInitialSelection(
            identity,
            columns?.layout ?? this.columnModel.getLayoutSnapshot(),
            presentation,
        );
        if (change) this.stateModel.commitPrepared(change);
        this.rowModel.commitDisplayView(result.view, ++this.processingVersion, 'owned');
        if (columns) this.columnModel.commitPrepared(columns);
        this.acceptSpanChange(presentation.spans);
        presentation.pinnedRows?.accept();
        presentation.commit?.();
        this.selectionModel = initial.model;
        this.commitIdentity(identity);
        if (initial.change) this.selectionModel!.commitPrepared(initial.change);
        this.retainSelectedIdentities();
        this.initialSelection = undefined;
        this.initialDetails = undefined;
        return this.getState();
    }

    private initializeHierarchy(
        identity: RowIdentityModel<T>,
        state: Readonly<LegacyGridState>,
    ): Readonly<GridState> {
        const runtime = this.hierarchyRuntime!;
        const authored = this.hierarchyState!.getSnapshot();
        if (authored.mode === 'flat') throw new Error('Invalid initial client hierarchy');
        // Shape/width validation precedes callbacks; final pin geometry uses the future display count.
        this.columnModel.prepareHierarchyColumn(
            runtime.autoColumn,
            { ...this.columnModel.getLayoutSnapshot().context, isMeasurable: false },
            this.initialColumns,
        );
        const command = this.runValueProcessing(() =>
            this.rowModel instanceof RemoteRowModel
                ? prepareRemoteHierarchyInitialization(
                      this.rowModel,
                      {
                          model: this.rowModel,
                          identity,
                          autoColumnId: runtime.autoColumn.colId,
                          aggregateFormatter: runtime.aggregateFormatter,
                          ...this.pinnedHierarchyOptions(),
                          runCallback: <R>(work: () => R): R => this.runDatasourceCallback(work),
                      },
                      state,
                  )
                : prepareGridHierarchy(
                      {
                          rowModel: this.rowModel as ClientSideRowModel<T>,
                          identity,
                          columnModel: this.columnModel,
                          valueService: this.valueService,
                          runtime,
                          state: authored,
                          processing: state,
                          tree: this.treeInventory,
                          rowHeights: this.rowHeights,
                          ...this.pinnedHierarchyOptions(),
                      },
                      this.hierarchyState!,
                  ),
        );
        let interaction:
            | ReturnType<NonNullable<GridCommandPipelineHooks<T>['prepareHierarchyInteraction']>>
            | undefined;
        let settled = false;
        let initial: ReturnType<GridCommandPipeline<T>['prepareHierarchySelection']> | undefined;
        try {
            const view = command.view;
            const change = paginationStatesEqual(state.pagination, view.pagination)
                ? null
                : this.stateModel.preparePatch({ version: 1, pagination: view.pagination });
            const columns = this.columnModel.prepareHierarchyColumn(
                runtime.autoColumn,
                this.runValueProcessing(() => this.captureColumnContext(view.counts.pageNodes)),
                this.initialColumns,
            );
            const presentation = this.preparePresentation(
                change?.state ?? state,
                columns,
                view.counts.pageNodes,
                view.counts.visibleNodes,
                this.rowModel,
                view.counts.eligibleRows,
                view.counts.sourceRows,
                undefined,
                undefined,
                view.hierarchy instanceof ClientHierarchy ||
                    view.hierarchy instanceof RemoteHierarchyView
                    ? view.hierarchy
                    : undefined,
            );
            initial = this.prepareHierarchySelection(
                view.hierarchy,
                presentation.layout,
                'stateRestore',
                this.initialSelection,
            );
            interaction = this.hooks.prepareHierarchyInteraction
                ? this.runValueProcessing(() =>
                      this.hooks.prepareHierarchyInteraction!(view.hierarchy, presentation.layout),
                  )
                : undefined;
            if (interaction?.assertCanCommit) this.runValueProcessing(interaction.assertCanCommit);
            command.assertCanCommit();
            if (columns) this.columnModel.assertCanCommit(columns);
            if (change) this.stateModel.assertCanCommit(change);
            if (initial.change) initial.model!.assertCanCommit(initial.change);
            presentation.pinnedRows?.assertCanCommit();
            this.hierarchy = this.runValueProcessing(() => command.commit());
            this.acceptRemoteHierarchyOwner();
            settled = true;
            if (change) this.stateModel.commitPrepared(change);
            if (columns) this.columnModel.commitPrepared(columns);
            this.processingVersion++;
            this.selectionModel = initial.model;
            this.commitIdentity(identity);
            if (initial.change) initial.model!.commitPrepared(initial.change);
            this.retainSelectedIdentities();
            interaction?.commit();
            this.acceptSpanChange(presentation.spans);
            presentation.pinnedRows?.accept();
            presentation.commit?.();
            this.initialSelection = undefined;
            this.initialDetails = undefined;
            return this.getState();
        } catch (error) {
            if (!settled) {
                settled = true;
                this.discardHierarchyCommand(
                    command,
                    interaction,
                    [error],
                    initial?.model ?? undefined,
                );
            }
            throw error;
        } finally {
            if (!settled)
                this.discardHierarchyCommand(command, interaction, [], initial?.model ?? undefined);
        }
    }

    getIdentityModel(): RowIdentityModel<T> {
        if (!this.identityModel) throw new Error('Grid row identity is not initialized');
        return this.identityModel;
    }

    getRowAddress(displayIndex: number): Readonly<RealRowAddress> | null {
        if (this.getPivotView() || this.destroyed) return null;
        const hierarchy = this.hierarchy;
        if (hierarchy instanceof RemoteHierarchyView && !hierarchy.isCurrent()) return null;
        const identity = hierarchy?.getIdentity() ?? this.getIdentityModel();
        if (!identity.isSourceCurrent()) return null;
        return this.runValueProcessing(() =>
            readSpanRowAddress(displayIndex, this.rowModel, identity, hierarchy),
        );
    }

    getCellSpanState(): Readonly<CellSpanState> {
        return this.spanCommands?.state ?? EMPTY_CELL_SPAN_STATE;
    }

    getSpanProjection(): Readonly<SpanProjection> {
        return this.spanCommands?.projection ?? EMPTY_SPAN_PROJECTION;
    }

    hasCellSpanDeclarations(): boolean {
        return Boolean(this.initialSpans?.length || this.spanCommands?.hasDeclarations);
    }

    setCellSpans(declarations: readonly Readonly<CellSpan>[]): void {
        this.assertCanMutate();
        if (!Array.isArray(declarations)) throw new Error('Cell spans must be an array');
        const previousState = this.getState();
        const hierarchy = this.getHierarchyView();
        const layout = this.columnModel.getLayoutSnapshot();
        const count = this.captureDisplayedRowCount();
        const spans = this.prepareSpanChange(layout, count, this.rowModel, {
            declarations,
            hierarchy,
            pivot: Boolean(this.getPivotView()),
        })!;
        if (spans.state === spans.previousState) {
            spans.dispose();
            return;
        }
        spans.dispose();
        const presentation = this.preparePresentation(
            this.stateModel.getCommittedState(),
            null,
            count,
            undefined,
            this.rowModel,
            undefined,
            undefined,
            undefined,
            undefined,
            hierarchy instanceof ClientHierarchy || hierarchy instanceof RemoteHierarchyView
                ? hierarchy
                : undefined,
            undefined,
            {
                spanDeclarations: declarations,
                spanRowReserve: spans.projection.retainedRowCapacity,
                // Declarations change cell ownership, not row order or callback inputs.
                heightUnchanged: true,
            },
        );
        let selection: Readonly<SelectionChange> | null = null;
        try {
            selection = this.prepareSpanSelection(presentation, 'api');
            if (selection) this.selectionModel!.assertCanCommit(selection);
            presentation.spans?.assertCanCommit();
        } catch (error) {
            presentation.spans?.dispose();
            throw error;
        }
        if (selection) {
            this.selectionModel!.commitPrepared(selection);
            this.retainSelectedIdentities();
            this.cellAnchor = null;
        }
        this.finishMutation({
            source: 'api',
            state: presentation.state,
            previousState,
            rowMutation: false,
            presentation,
            selection,
        });
    }

    getCheckboxColumnId(layout: Readonly<ColumnLayoutSnapshot<T>>): string | null {
        const options = this.rowSelection;
        if (!options || !options.showCheckbox) return null;
        const columns = [...layout.start.columns, ...layout.center.columns, ...layout.end.columns];
        if (options.checkboxPlacement === 'selectionColumn')
            return columns.find((column) => column.kind === 'selection')?.colId ?? null;
        if (options.checkboxColId !== undefined)
            return columns.some((column) => column.colId === options.checkboxColId)
                ? options.checkboxColId
                : null;
        return columns.find((column) => column.kind !== 'hierarchy')?.colId ?? null;
    }

    getSelectionState(): Readonly<SelectionState> {
        if (this.selectionModel) return this.selectionModel.getSnapshot();
        return (this.emptySelection ??= Object.freeze({
            version: this.hierarchy ? 2 : 1,
            rowIdentity: this.getIdentityModel().getSelectionIdentity(),
            rowIds: Object.freeze([]),
            ranges: Object.freeze([]),
        }));
    }
    getActiveSelectionState(): Readonly<SelectionState | SelectionStateV3> {
        return this.getPivotView()
            ? (this.selectionModel?.getResultSnapshot() ??
                  Object.freeze({ version: 3, ranges: Object.freeze([]) }))
            : this.getSelectionState();
    }

    private getSavedSelection(): Readonly<SelectionState> {
        if (!this.identityModel)
            return Object.freeze({
                version: 1,
                rowIdentity: Object.freeze({ kind: 'stable' }),
                rowIds: Object.freeze([]),
                ranges: Object.freeze([]),
            });
        const selection = this.getSelectionState();
        if (selection.rowIdentity.kind === 'stable') return selection;
        return (this.savedEmptySelection ??= Object.freeze({
            ...selection,
            rowIds: Object.freeze([]),
            ranges: Object.freeze([]),
        }));
    }

    private prepareInitialSelection(
        identity: RowIdentityModel<T>,
        layout: Readonly<ColumnLayoutSnapshot<T>>,
        presentation?: Readonly<PreparedPresentation<T>>,
    ): {
        model: SelectionModel | null;
        change: Readonly<SelectionChange> | null;
    } {
        const model =
            this.rowSelection === false && this.cellSelection === false
                ? null
                : new SelectionModel(
                      this.rowSelection === false ? false : this.rowSelection.mode,
                      identity.getSelectionIdentity(),
                      this.cellSelection,
                  );
        const change =
            this.initialSelection === undefined
                ? null
                : this.prepareRestoredSelection(
                      this.initialSelection,
                      this.rowModel,
                      identity,
                      layout,
                      'stateRestore',
                      true,
                      model,
                  );
        return {
            model,
            change: presentation?.fullWidth
                ? this.prepareContentSelection(change, presentation, identity, model, true)
                : change,
        };
    }

    applySelectionState(state: Readonly<SelectionState>, source: GridEventSource = 'api'): void {
        if (this.getPivotView()) throw new Error('Pivot selection requires result addresses');
        this.assertCanMutate();
        const captured = this.captureSelectionRestore(state);
        const pending = this.prepareSelectionSource(source);
        const change = this.prepareRestoredSelection(
            captured,
            this.rowModel,
            pending?.identity ?? this.getIdentityModel(),
            this.columnModel.getLayoutSnapshot(),
            source,
            false,
        );
        const selection = this.prepareSpanSelection(
            {
                layout: this.columnModel.getLayoutSnapshot(),
                spans: { projection: this.getSpanProjection() },
            },
            source,
            change,
            pending?.model ?? this.selectionModel,
        );
        this.commitSelection(selection, source, pending);
    }

    private prepareRestoredSelection(
        state: Readonly<SelectionState>,
        rows: OwnedRowModel<T>,
        identity: RowIdentityModel<T>,
        layout: Readonly<ColumnLayoutSnapshot<T>>,
        source: GridEventSource,
        saved: boolean,
        model: SelectionModel | null = this.selectionModel,
        hierarchyView: HierarchyAddressView<T> | null = this.getHierarchyView(),
    ): Readonly<SelectionChange> | null {
        // Hidden leaves remain valid cohort members; layout controls only paint.
        void layout;
        return this.withIdentityErrors(source, () => {
            if (this.hooks.assertCellRows)
                for (const range of state.ranges) {
                    const cohort = range.rows;
                    if (cohort.kind === 'ids') {
                        for (const id of cohort.rowIds) {
                            const sourceIndex = identity.getSourceIndexById(id);
                            if (sourceIndex === undefined) continue;
                            const rank = hierarchyView
                                ? hierarchyView.getSourceDisplayIndex(sourceIndex)
                                : rows.getDisplayIndex(sourceIndex);
                            if (rank !== undefined) this.hooks.assertCellRows(rank, rank);
                            else if (this.hooks.assertCellSource) {
                                const data = rows.getSourceRow(sourceIndex);
                                if (data === undefined)
                                    throw new Error('Cell operand row is unavailable');
                                const key = hierarchyView?.getSourceNodeKey(sourceIndex);
                                const rowId = identity.isStable()
                                    ? identity.getRowId(sourceIndex, data)
                                    : undefined;
                                const address = key
                                    ? Object.freeze({ kind: 'node' as const, key })
                                    : rowId !== undefined
                                      ? Object.freeze({ rowId })
                                      : Object.freeze({
                                            kind: 'source' as const,
                                            sourceIndex,
                                            dataEpoch: identity.getDataEpoch(),
                                        });
                                this.hooks.assertCellSource(
                                    sourceIndex,
                                    Object.freeze({
                                        kind: 'data',
                                        data,
                                        sourceIndex,
                                        dataVersion: rows.getDataVersion(),
                                        address,
                                    }),
                                );
                            }
                        }
                    } else if (cohort.kind === 'sourceIntervals')
                        for (const interval of cohort.intervals)
                            this.hooks.assertCellRows(interval.first, interval.last);
                }
            return prepareSelectionRestore({
                state,
                rows,
                identity,
                saved,
                model,
                hierarchyView,
                rowSelection: this.rowSelection,
                cellSelection: this.cellSelection,
                columns: this.columnModel,
                getHierarchyContext: (view) => this.selectionHierarchyContext(view),
            });
        });
    }

    private captureSelectionRestore(state: Readonly<SelectionState>): Readonly<SelectionState> {
        return this.runValueProcessing(() => {
            assertSelectionStateVersion(state);
            if (this.rowSelection === false && state.rowIds.length)
                throw new Error('Row selection is disabled');
            if (this.cellSelection === false && state.ranges.length)
                throw new Error('Cell selection is disabled');
            return structuredClone(state);
        });
    }

    private selectionHierarchyContext(
        view: HierarchyAddressView<T>,
    ): Readonly<SelectionHierarchyContext> {
        return createSelectionHierarchyContext(view);
    }

    private prepareHierarchySelection(
        view: HierarchyAddressView<T>,
        layout: Readonly<ColumnLayoutSnapshot<T>>,
        source: GridEventSource,
        restore?: Readonly<SelectionState>,
        presentation?: Readonly<PreparedPresentation<T>>,
    ): {
        readonly model: SelectionModel | null;
        readonly change: Readonly<SelectionChange> | null;
    } {
        const prepared = prepareHierarchySelectionParticipant({
            view,
            acceptedModel: this.selectionModel,
            acceptedIdentity: this.identityModel,
            rowSelection: this.rowSelection,
            cellSelection: this.cellSelection,
            restore,
            canRetain: (identity): boolean => this.canRetainIdentity(identity),
            reconcileRanges: (rows, identity): SelectionState['ranges'] =>
                this.reconcileRanges(rows, identity),
            prepareRestore: (state, rows, identity, model): Readonly<SelectionChange> | null =>
                this.prepareRestoredSelection(
                    state,
                    rows,
                    identity,
                    layout,
                    source,
                    true,
                    model,
                    view,
                ),
            runIdentity: <R>(work: () => R): R => this.withIdentityErrors(source, work),
        });
        const content = presentation ?? this.hierarchyContentPresentation(view, layout);
        if (!content?.fullWidth) return prepared;
        return {
            model: prepared.model,
            change: this.runDatasourceCallback(() =>
                this.prepareContentSelection(
                    prepared.change,
                    content,
                    view.getIdentity(),
                    prepared.model,
                    restore !== undefined,
                ),
            ),
        };
    }

    private prepareFocusReconcile(
        rows: OwnedRowModel<T>,
        identity: RowIdentityModel<T>,
        layout: Readonly<ColumnLayoutSnapshot<T>>,
        count: number,
        source: GridEventSource,
        view?: Readonly<ClientDisplayView>,
        page?: Readonly<{ windowStart: number; windowLength: number }>,
        presentation?: Readonly<PreparedPresentation<T>>,
    ): Readonly<FocusChange> | null {
        const current = this.getFocusPosition();
        if (!current) return null;
        if (current.kind === 'region')
            return this.prepareRegionFocusReconcile(
                layout,
                count,
                presentation,
                rows,
                presentation
                    ? presentation.heightHierarchy
                    : (this.getHierarchyView() ?? undefined),
            );
        if (this.hierarchy && rows === this.rowModel && !view && !page)
            return this.prepareHierarchyFocusReconcile(
                this.getHierarchyView()!,
                layout,
                presentation,
            );
        if (current.kind === 'fullWidth' && presentation?.fullWidth)
            return this.prepareContentFocus(current, presentation, rows, identity, view, page);
        const replacement = identity !== this.identityModel;
        const synthetic = current.kind === 'cell' && Boolean(current.node);
        const change = prepareFocusReconciliation({
            model: this.focusModel,
            current,
            rows,
            previousRows: this.rowModel,
            identity,
            replacement,
            retainIdentity: !synthetic && replacement ? this.canRetainIdentity(identity) : true,
            projectionCurrent:
                current.kind === 'cell' &&
                !current.node &&
                rows === this.rowModel &&
                !replacement &&
                !view &&
                !page &&
                current.displayIndex < count &&
                this.isFocusProjectionCurrent(),
            layout,
            previousLayout: this.columnModel.getLayoutSnapshot(),
            count,
            view,
            page,
            runIdentity: <R>(work: () => R): R => this.withIdentityErrors(source, work),
        });
        const focus = change ? change.focus : current;
        return focus?.kind === 'cell' && presentation?.fullWidth?.has(focus.displayIndex)
            ? this.prepareContentFocus(focus, presentation, rows, identity, view, page)
            : change;
    }

    private prepareContentFocus(
        focus: NonNullable<FocusPosition>,
        presentation: Readonly<PreparedPresentation<T>>,
        rows: OwnedRowModel<T>,
        identity: RowIdentityModel<T>,
        view?: Readonly<ClientDisplayView>,
        page?: Readonly<{ windowStart: number; windowLength: number }>,
        onlyFullWidth = false,
    ): Readonly<FocusChange> | null {
        if (focus.kind === 'pivotResult') return this.focusModel.prepareFocus(null);
        if (focus.kind === 'region') {
            const snapshot = presentation.pinnedRows?.snapshot ?? this.getPinnedRowsSnapshot();
            const rank = this.getPinnedRegionRank(
                focus.row,
                snapshot,
                presentation.pinnedBudget ?? this.hooks.getPinnedBudget?.(),
            );
            return this.focusModel.prepareFocus(
                rank !== undefined && getReachableLeafIds(presentation.layout).includes(focus.colId)
                    ? {
                          kind: 'region',
                          row: snapshot![focus.row.region].rows[rank].address,
                          colId: focus.colId,
                      }
                    : null,
            );
        }
        return this.runDatasourceCallback(() => {
            if (presentation.heightSourceTransition?.kind === 'empty')
                return this.focusModel.prepareFocus(null);
            const columns = this.getReconciliationColumns(presentation.layout);
            const preferred = focus.kind === 'fullWidth' ? focus.preferredColId : focus.colId;
            const colId =
                preferred === null
                    ? columns[0]
                    : resolveNearestLeaf(
                          preferred,
                          columns,
                          this.getReconciliationColumns(this.columnModel.getLayoutSnapshot()),
                      );
            if (!colId || focus.kind === 'header') return this.focusModel.prepareFocus(null);
            let index: number | undefined;
            if (focus.kind === 'cell') index = focus.displayIndex;
            else {
                const row = focus.row;
                if (row.kind === 'node')
                    index = presentation.heightHierarchy?.getNodeDisplayIndex(row.key);
                else {
                    const sourceIndex =
                        row.kind === 'source'
                            ? !identity.isStable() && row.dataEpoch === identity.getDataEpoch()
                                ? row.sourceIndex
                                : undefined
                            : identity.getSourceIndexById(row.rowId);
                    if (sourceIndex !== undefined) {
                        if (view) {
                            const rank = view.mapping?.indexOf(sourceIndex) ?? sourceIndex;
                            if (
                                rank >= view.windowStart &&
                                rank < view.windowStart + view.windowLength
                            )
                                index = rank - view.windowStart;
                        } else if (page && rows instanceof ClientSideRowModel)
                            index = rows.getDisplayIndexInWindow(
                                sourceIndex,
                                page.windowStart,
                                page.windowLength,
                            );
                        else
                            index = presentation.heightHierarchy
                                ? presentation.heightHierarchy.getSourceDisplayIndex(sourceIndex)
                                : rows.getDisplayIndex(sourceIndex);
                    }
                }
            }
            if (index === undefined || index >= presentation.rowCount)
                return this.focusModel.prepareFocus(null);
            const params = presentation.getHeightRow?.(index);
            if (!params) return this.focusModel.prepareFocus(null);
            const rowId = identity.getRowId(params.sourceIndex, params.data);
            if (!presentation.fullWidth?.has(index) && onlyFullWidth)
                return this.focusModel.prepareFocus(null);
            if (!presentation.fullWidth?.has(index))
                return this.focusModel.prepareFocus({
                    kind: 'cell',
                    displayIndex: index,
                    colId,
                    rowId: rowId ?? null,
                });
            const nodeKey = presentation.heightHierarchy?.getDisplayNodeKey(index);
            const row =
                nodeKey?.kind === 'data'
                    ? Object.freeze({ kind: 'node' as const, key: nodeKey })
                    : nodeKey?.kind === 'branch' && nodeKey.mode === 'tree'
                      ? Object.freeze({
                            kind: 'node' as const,
                            key: Object.freeze({ ...nodeKey, kind: 'branch' as const }),
                        })
                      : identity.isStable() && rowId !== undefined
                        ? Object.freeze({ rowId })
                        : Object.freeze({
                              kind: 'source' as const,
                              sourceIndex: params.sourceIndex,
                              dataEpoch: identity.getDataEpoch(),
                          });
            return this.focusModel.prepareFocus({
                kind: 'fullWidth',
                row,
                preferredColId: preferred === null ? null : colId,
            });
        });
    }

    private prepareContentSelection(
        base: Readonly<SelectionChange> | null,
        presentation: Readonly<PreparedPresentation<T>> | undefined,
        identity: RowIdentityModel<T>,
        model = this.selectionModel,
        reject = false,
    ): Readonly<SelectionChange> | null {
        const kinds = presentation?.fullWidth;
        const state = base?.selection ?? model?.getSnapshot();
        if (!model || !kinds || !state?.ranges.length) return base;
        const ids = new Set<string>();
        const sources = new Set<number>(kinds.sourceIndices);
        const ranks: number[] = [];
        for (const rank of kinds.ranks) {
            const params = presentation?.getHeightRow?.(rank);
            if (!params) continue;
            ranks.push(rank);
            sources.add(params.sourceIndex);
            const id = identity.getRowId(params.sourceIndex, params.data);
            if (id !== undefined) ids.add(id);
        }
        const kept = state.ranges.filter((range) => {
            const cohort = range.rows;
            if (cohort.kind === 'ids')
                return !cohort.rowIds.some((id) => {
                    if (ids.has(id)) return true;
                    if (!kinds.sourceIndices || !sources.size) return false;
                    const source = identity.getSourceIndexById(id);
                    return source !== undefined && sources.has(source);
                });
            if (cohort.kind === 'sourceIntervals')
                return ![...sources].some((source) =>
                    cohort.intervals.some(
                        (interval) => source >= interval.first && source <= interval.last,
                    ),
                );
            if (range.anchor.kind !== 'node' || range.focus.kind !== 'node') return false;
            const a = presentation?.heightHierarchy?.getNodeDisplayIndex(range.anchor.node.key);
            const b = presentation?.heightHierarchy?.getNodeDisplayIndex(range.focus.node.key);
            return (
                a === undefined ||
                b === undefined ||
                !ranks.some((rank) => rank >= Math.min(a, b) && rank <= Math.max(a, b))
            );
        });
        if (kept.length === state.ranges.length) return base;
        if (reject) throw new Error('Restored cell ranges intersect full-width rows');
        return model.prepareRanges(kept, base ?? undefined);
    }

    private getReconciliationColumns(layout: Readonly<ColumnLayoutSnapshot<T>>): readonly string[] {
        return reconciliationColumns(layout);
    }

    private commitReconciledFocus(change: Readonly<FocusChange> | null): void {
        if (change) {
            this.focusModel.commitPrepared(change);
            this.cellAnchor = null;
        }
        this.stampFocusProjection(this.getFocusPosition());
    }

    getSelectionModel(): SelectionModel | null {
        return this.selectionModel;
    }

    getRowSelectionSummary(): Readonly<RowSelectionSummary> {
        if (this.getPivotView()) return DISABLED_ROW_SELECTION;
        if (
            !this.selectionModel ||
            this.rowSelection === false ||
            this.rowSelection.mode !== 'multiple' ||
            (!(this.rowModel instanceof ClientSideRowModel) && !isAsyncRowModel(this.rowModel))
        )
            return DISABLED_ROW_SELECTION;
        const sourceRevision =
            this.rowModel instanceof RemoteRowModel
                ? this.rowModel.getChangeVersion()
                : isAsyncRowModel(this.rowModel)
                  ? this.rowModel.getDataVersion()
                  : 0;
        const stamp = `${this.modelVersion}:${this.processingVersion}:${this.selectionModel.getVersion()}:${sourceRevision}`;
        if (this.rowSummary?.stamp === stamp) return this.rowSummary.value;
        if (isAsyncRowModel(this.rowModel)) {
            const identity = this.getHierarchyView()?.getIdentity() ?? this.getIdentityModel();
            const loaded = Array.from(this.rowModel.getLoadedSourceIndices());
            const selected = loaded.filter((index) => {
                const id = identity.getRowId(index);
                return id !== undefined && this.selectionModel!.isRowSelected(id);
            }).length;
            const value = Object.freeze({
                loadedOnly: true,
                disabled: loaded.length === 0,
                checked: loaded.length > 0 && selected === loaded.length,
                mixed: selected > 0 && selected < loaded.length,
            });
            this.rowSummary = { stamp, value };
            return value;
        }
        const count = this.hierarchy?.getCounts().eligibleRows ?? this.rowModel.getTotalRowCount();
        let selected = 0;
        for (const entry of this.selectionModel.getRowEntries())
            if (
                this.hierarchy
                    ? this.hierarchy.isSourceEligible(entry.sourceIndex)
                    : this.rowModel.getDisplayIndexInWindow(entry.sourceIndex, 0, count) !==
                      undefined
            )
                selected++;
        const value = Object.freeze({
            disabled: count === 0,
            checked: count > 0 && selected === count,
            mixed: selected > 0 && selected < count,
        });
        this.rowSummary = { stamp, value };
        return value;
    }

    toggleFilteredRowSelection(): void {
        this.assertCanMutate();
        const model = this.assertRowSelection();
        if (
            isAsyncRowModel(this.rowModel) &&
            this.rowSelection !== false &&
            this.rowSelection.mode === 'multiple'
        ) {
            if (this.getRowSelectionSummary().checked)
                this.commitSelection(model.prepareRows([]), 'ui');
            else this.selectAllRows('filtered', 'ui');
            return;
        }
        if (
            !(this.rowModel instanceof ClientSideRowModel) ||
            this.rowSelection === false ||
            this.rowSelection.mode !== 'multiple'
        )
            throw new Error('Header row select-all is unsupported');
        const rowModel = this.rowModel;
        const summary = this.getRowSelectionSummary();
        if (summary.disabled) return;
        if (this.hierarchy) {
            const hierarchy = this.hierarchy;
            const retained = model
                .getRowEntries()
                .filter((entry) => !hierarchy.isSourceEligible(entry.sourceIndex));
            const entries = summary.checked
                ? retained
                : this.withIdentityErrors('ui', () => {
                      const result: SelectedRowEntry[] = [...retained];
                      for (const sourceIndex of hierarchy.getEligibleSourceIndices()) {
                          const rowId = this.getIdentityModel().getRowId(sourceIndex);
                          if (rowId !== undefined) result.push({ rowId, sourceIndex });
                      }
                      return result;
                  });
            this.commitSelection(model.prepareRows(entries), 'ui');
            return;
        }
        const count = rowModel.getTotalRowCount();
        const retained = model
            .getRowEntries()
            .filter(
                (entry) =>
                    rowModel.getDisplayIndexInWindow(entry.sourceIndex, 0, count) === undefined,
            );
        const entries = summary.checked
            ? retained
            : this.withIdentityErrors('ui', () => {
                  const result: SelectedRowEntry[] = [...retained];
                  for (let rank = 0; rank < count; rank++) {
                      const sourceIndex = rowModel.getProcessedSourceIndex(rank)!;
                      const rowId = this.getIdentityModel().getRowId(sourceIndex);
                      if (rowId !== undefined) result.push({ rowId, sourceIndex });
                  }
                  return result;
              });
        this.commitSelection(model.prepareRows(entries), 'ui');
    }

    selectRowFromUi(
        displayIndex: number,
        colId: string,
        action: 'replace' | 'toggle' | 'extend',
        focusDom = true,
    ): boolean {
        this.assertCanMutate();
        const model = this.assertRowSelection();
        this.assertVisibleColumn(colId);
        if (action !== 'replace' && action !== 'toggle' && action !== 'extend')
            throw new Error('Invalid row selection gesture');
        const pending = this.prepareSelectionSource('ui');
        const row = this.resolveSelectionRow({ displayIndex }, 'ui');
        if (!row) return false;
        const hierarchy = this.getHierarchyView();
        const focus = this.normalizeSpanFocus(
            Object.freeze({
                kind: 'cell' as const,
                displayIndex,
                rowId: row.rowId,
                colId,
            }),
            this.getSpanProjection(),
        );
        if (!this.hooks.canFocus?.(focus)) return false;
        const identity = hierarchy?.getIdentity() ?? this.getIdentityModel();
        const anchor =
            this.rowAnchor?.dataEpoch === identity.getDataEpoch() ? this.rowAnchor : null;
        const anchorIndex = anchor
            ? this.withIdentityErrors('ui', () =>
                  hierarchy
                      ? hierarchy.getSourceDisplayIndex(anchor.sourceIndex)
                      : this.rowModel.getDisplayIndex(anchor.sourceIndex),
              )
            : undefined;
        let selection: Readonly<SelectionChange> | null;
        if (
            action === 'extend' &&
            this.rowSelection !== false &&
            this.rowSelection.mode === 'multiple' &&
            anchorIndex !== undefined
        ) {
            const entries = this.withIdentityErrors('ui', () => {
                const result: SelectedRowEntry[] = [];
                const first = Math.min(anchorIndex, displayIndex);
                const last = Math.max(anchorIndex, displayIndex);
                const include = (index: number): void => {
                    const sourceIndex = hierarchy
                        ? hierarchy.getSourceIndex(index)
                        : this.rowModel.getSourceIndex(index);
                    if (sourceIndex === undefined) return;
                    const data = this.rowModel.getSourceRow(sourceIndex);
                    const rowId =
                        data === undefined ? undefined : identity.getRowId(sourceIndex, data);
                    if (rowId !== undefined) result.push({ rowId, sourceIndex });
                };
                if (isAsyncRowModel(this.rowModel)) {
                    for (const sourceIndex of this.rowModel.getLoadedSourceIndices()) {
                        const index = this.rowModel.getDisplayIndex(sourceIndex);
                        if (index !== undefined && index >= first && index <= last) include(index);
                    }
                } else for (let index = first; index <= last; index++) include(index);
                return result;
            });
            selection = model.prepareRows(entries, undefined, pending?.selection);
        } else {
            selection = model.prepareRow(
                row,
                action === 'toggle' ? !model.isRowSelected(row.rowId) : true,
                action !== 'toggle',
                pending?.selection,
            );
        }
        const focusChange = this.focusModel.prepareFocus(focus);
        const previousState = this.getState();
        pending?.assertCanCommit();
        if (selection) model.assertCanCommit(selection);
        if (focusChange) this.focusModel.assertCanCommit(focusChange);
        if (pending) this.acceptInteractionSource(pending);
        if (selection) model.commitPrepared(selection);
        if (focusChange) this.focusModel.commitPrepared(focusChange);
        if (selection) this.retainSelectedIdentities();
        if (action !== 'extend' || anchorIndex === undefined)
            this.rowAnchor = Object.freeze({ ...row, dataEpoch: identity.getDataEpoch() });
        this.stampFocusProjection(focus);
        const committedVersion = selection || focusChange ? ++this.transactionVersion : undefined;
        if (focusDom && this.hooks.focusDom) {
            this.eventDispatchDepth++;
            try {
                this.hooks.focusDom();
            } finally {
                this.eventDispatchDepth--;
            }
        }
        if (selection || focusChange) {
            this.hooks.scheduleRender();
            this.emitMutation({
                source: 'ui',
                change: null,
                columns: null,
                previousState,
                rowMutation: false,
                presentation: undefined,
                selection,
                focus: focusChange,
                committedVersion,
            });
        }
        return true;
    }

    setRowSelected(
        address: Readonly<RowAddress>,
        selected: boolean,
        source: GridEventSource = 'api',
    ): boolean {
        if (this.getPivotView()) return false;
        this.assertCanMutate();
        if (typeof selected !== 'boolean') throw new Error('Row selected flag must be boolean');
        const model = this.assertRowSelection();
        const pending = this.prepareSelectionSource(source);
        const row = this.resolveSelectionRow(address, source);
        if (!row) return false;
        this.commitSelection(
            model.prepareRow(row, selected, false, pending?.selection),
            source,
            pending,
        );
        return true;
    }

    toggleRowSelected(address: Readonly<RowAddress>, source: GridEventSource = 'ui'): boolean {
        this.assertCanMutate();
        const model = this.assertRowSelection();
        const pending = this.prepareSelectionSource(source);
        const row = this.resolveSelectionRow(address, source);
        if (!row) return false;
        const selected = pending
            ? pending.selection.selection.rowIds.includes(row.rowId)
            : model.isRowSelected(row.rowId);
        this.commitSelection(
            model.prepareRow(row, !selected, false, pending?.selection),
            source,
            pending,
        );
        return true;
    }

    isRowSelected(address: Readonly<RowAddress>): boolean {
        if (this.destroyed) throw new Error('Cannot use a destroyed grid');
        this.hooks.assertActive?.();
        assertRowAddress(address);
        if (!this.selectionModel) return false;
        const row = this.resolveSelectionRow(address, 'api');
        return row !== undefined && this.selectionModel.isRowSelected(row.rowId);
    }

    selectAllRows(
        scope: 'filtered' | 'page' | 'all' = 'filtered',
        source: GridEventSource = 'api',
    ): void {
        if (this.getPivotView()) throw new Error('Pivot result rows are not selectable');
        this.assertCanMutate();
        const selection = this.assertRowSelection();
        if (scope !== 'filtered' && scope !== 'page' && scope !== 'all')
            throw new Error('Invalid row select-all scope');
        if (isAsyncRowModel(this.rowModel)) {
            const rows = this.rowModel;
            const pending = this.prepareSelectionSource(source);
            const identity = this.getHierarchyView()?.getIdentity() ?? this.getIdentityModel();
            const entries = this.withIdentityErrors(source, () =>
                Array.from(rows.getLoadedSourceIndices()).flatMap((sourceIndex) => {
                    if (scope === 'page' && rows.getDisplayIndex(sourceIndex) === undefined)
                        return [];
                    const rowId = identity.getRowId(sourceIndex);
                    return rowId === undefined ? [] : [{ rowId, sourceIndex }];
                }),
            );
            this.commitSelection(
                selection.prepareRows(entries, undefined, pending?.selection),
                source,
                pending,
            );
            return;
        }
        if (!(this.rowModel instanceof ClientSideRowModel))
            throw new Error('Direct source row select-all is unsupported');
        const rowModel = this.rowModel;
        if (this.hierarchy) {
            const hierarchy = this.hierarchy;
            const entries = this.withIdentityErrors(source, () => {
                const result: SelectedRowEntry[] = [];
                const include = (sourceIndex: number | undefined): void => {
                    if (sourceIndex === undefined) return;
                    const rowId = this.getIdentityModel().getRowId(sourceIndex);
                    if (rowId !== undefined) result.push({ rowId, sourceIndex });
                };
                if (scope === 'filtered') {
                    for (const index of hierarchy.getEligibleSourceIndices()) include(index);
                } else {
                    const count =
                        scope === 'all'
                            ? rowModel.getSourceRowCount()
                            : hierarchy.getCounts().pageNodes;
                    for (let index = 0; index < count; index++)
                        include(scope === 'all' ? index : hierarchy.getSourceIndex(index));
                }
                return result;
            });
            this.commitSelection(selection.prepareRows(entries), source);
            return;
        }
        const count =
            scope === 'all'
                ? rowModel.getSourceRowCount()
                : scope === 'page'
                  ? rowModel.getDisplayedRowCount()
                  : rowModel.getTotalRowCount();
        const entries = this.withIdentityErrors(source, () => {
            const result: SelectedRowEntry[] = [];
            for (let index = 0; index < count; index++) {
                const sourceIndex =
                    scope === 'all'
                        ? index
                        : scope === 'page'
                          ? rowModel.getSourceIndex(index)!
                          : rowModel.getProcessedSourceIndex(index)!;
                const rowId = this.getIdentityModel().getRowId(sourceIndex);
                if (rowId !== undefined) result.push({ rowId, sourceIndex });
            }
            return result;
        });
        this.commitSelection(selection.prepareRows(entries), source);
    }

    clearRowSelection(source: GridEventSource = 'api'): void {
        if (this.getPivotView()) return;
        this.assertCanMutate();
        this.rowAnchor = null;
        if (!this.selectionModel) return;
        const pending = this.prepareSelectionSource(source);
        this.commitSelection(
            this.selectionModel.prepareRows([], undefined, pending?.selection),
            source,
            pending,
        );
    }

    canStartCellRange(
        hit: Readonly<{ displayIndex: number; colId: string }>,
        add: boolean,
    ): boolean {
        if (this.getPivotView())
            return (
                this.cellSelection !== false &&
                this.cellSelection.mode === 'range' &&
                this.getDisplayedPivotNode(hit.displayIndex) !== undefined &&
                this.columnModel.getVisualColumnById(hit.colId)?.isVisible === true &&
                (!add || this.canAddCellRange())
            );
        this.assertCanMutate();
        if (
            this.cellSelection === false ||
            this.cellSelection.mode !== 'range' ||
            !this.columnModel.hasColumn(hit.colId)
        )
            return false;
        if (add && !this.canAddCellRange()) return false;
        const end = this.resolveRangeEndpoint(
            { row: { displayIndex: hit.displayIndex }, colId: hit.colId },
            'ui',
        );
        return (
            end !== undefined &&
            (this.hooks.canFocus?.(this.rangeEndpointFocus(end, hit.colId)) ?? false)
        );
    }

    canAddCellRange(): boolean {
        return (
            this.cellSelection !== false &&
            this.cellSelection.mode === 'range' &&
            this.getActiveSelectionState().ranges.length < (this.cellSelection.maxRanges ?? 64)
        );
    }

    getCellGestureAnchor(
        fallback: Readonly<{ displayIndex: number; colId: string }>,
    ): Readonly<{ displayIndex: number; colId: string; rangeId?: string | null }> {
        const pivot = this.getPivotView();
        const result = this.selectionModel?.getResultSnapshot()?.ranges.at(-1);
        if (pivot && result) {
            const index = pivot.getDisplayIndex(result.anchor.row);
            if (index !== undefined)
                return {
                    displayIndex: index,
                    colId: result.anchor.column.colId,
                    rangeId: result.rangeId,
                };
        }
        const anchor = this.cellAnchor;
        const current = this.getFocusPosition();
        const index =
            anchor && anchor.dataEpoch === this.getIdentityModel().getDataEpoch()
                ? this.withIdentityErrors('ui', () => this.getRangeAnchorDisplayIndex(anchor))
                : !anchor && current?.kind === 'cell' && this.isFocusProjectionCurrent()
                  ? current.displayIndex
                  : undefined;
        const colId = anchor?.key.colId ?? (current?.kind === 'cell' ? current.colId : undefined);
        if (
            index === undefined ||
            !colId ||
            !this.columnModel.hasColumn(colId) ||
            !this.hooks.canFocus?.({ kind: 'cell', displayIndex: index, colId, rowId: null })
        )
            return fallback;
        return { displayIndex: index, colId, rangeId: anchor?.rangeId ?? null };
    }

    getCellGestureRowKey(displayIndex: number): string | undefined {
        if (this.getPivotView()) return this.getDisplayedPivotNode(displayIndex)?.nodeId;
        return this.withIdentityErrors('ui', () => {
            const hierarchy = this.getHierarchyView();
            if (hierarchy) {
                const node = hierarchy.getDisplayedRowNode(displayIndex);
                return node?.availability === 'loaded' ? node.nodeId : undefined;
            }
            const rows = this.rowModel;
            const sourceIndex = rows.getSourceIndex(displayIndex);
            const data = rows.getRow(displayIndex);
            const identity = this.getIdentityModel();
            if (sourceIndex === undefined || data === undefined || !identity.isSourceCurrent())
                return undefined;
            // Accepted IDs bypass a cache that may still describe the previous payload.
            if (!(rows instanceof ClientSideRowModel) && rows.getAcceptedRowId)
                return rows.getAcceptedRowId(sourceIndex);
            return identity.getRowId(sourceIndex, data) ?? `source:${sourceIndex}`;
        });
    }

    selectCellFromUi(
        displayIndex: number,
        colId: string,
        action: 'replace' | 'add' | 'extend',
        selectRow = false,
        ensureVisible = false,
        gestureStart?: Readonly<DisplayCellAddress>,
    ): boolean {
        if (this.getPivotView()) {
            const cell = this.pivotCellAt(displayIndex, colId);
            if (!cell) return false;
            const focus = this.getFocusPosition();
            const previous = this.selectionModel?.getResultSnapshot()?.ranges.at(-1);
            const anchor =
                gestureStart && 'displayIndex' in gestureStart.row
                    ? this.pivotCellAt(gestureStart.row.displayIndex!, gestureStart.colId)
                    : action === 'extend'
                      ? (previous?.anchor ?? (focus?.kind === 'pivotResult' ? focus.cell : cell))
                      : cell;
            return anchor ? this.setPivotCellRange(anchor, cell, action === 'add', 'ui') : false;
        }
        this.assertCanMutate();
        const model = this.assertCellSelection();
        if (action !== 'replace' && action !== 'add' && action !== 'extend')
            throw new Error('Invalid cell selection gesture');
        const pending = this.prepareSelectionSource('ui');
        const end = this.resolveRangeEndpoint({ row: { displayIndex }, colId }, 'ui');
        if (!end) return false;
        const hierarchy = this.getHierarchyView();
        const identity = hierarchy?.getIdentity() ?? this.getIdentityModel();
        const sourceIndex =
            end.key.kind === 'sourceIndex'
                ? end.key.sourceIndex
                : this.withIdentityErrors('ui', () =>
                      hierarchy
                          ? hierarchy.getSourceIndex(displayIndex)
                          : this.rowModel.getSourceIndex(displayIndex),
                  );
        const rowId =
            end.key.kind === 'id'
                ? end.key.rowId
                : sourceIndex === undefined
                  ? undefined
                  : this.withIdentityErrors('ui', () => identity.getRowId(sourceIndex));
        const focus = this.rangeEndpointFocus(end, colId);
        if (!this.hooks.canFocus?.(focus)) return false;
        const columns = this.getSelectableColumns();
        const extending =
            action === 'extend' &&
            this.cellSelection !== false &&
            this.cellSelection.mode === 'range';
        const adding =
            action === 'add' && this.cellSelection !== false && this.cellSelection.mode === 'range';
        let anchor = extending ? this.cellAnchor : null;
        let startIndex =
            anchor &&
            anchor.dataEpoch === identity.getDataEpoch() &&
            columns.includes(anchor.key.colId)
                ? this.withIdentityErrors('ui', () => this.getRangeAnchorDisplayIndex(anchor!))
                : undefined;
        if (gestureStart && !extending) {
            const start = this.resolveRangeEndpoint(gestureStart, 'ui');
            if (!start) return false;
            startIndex = start.displayIndex;
            anchor = {
                key: start.key,
                sourceIndex:
                    start.key.kind === 'sourceIndex'
                        ? start.key.sourceIndex
                        : this.withIdentityErrors('ui', () =>
                              hierarchy
                                  ? hierarchy.getSourceIndex(start.displayIndex)
                                  : this.rowModel.getSourceIndex(start.displayIndex),
                          ),
                dataEpoch: identity.getDataEpoch(),
                rangeId: null,
            };
        }
        if (extending && !anchor) {
            const current = this.getFocusPosition();
            if (
                current?.kind === 'cell' &&
                columns.includes(current.colId) &&
                this.isFocusProjectionCurrent()
            ) {
                const start = this.resolveRangeEndpoint(
                    { row: { displayIndex: current.displayIndex }, colId: current.colId },
                    'ui',
                );
                if (start) {
                    startIndex = start.displayIndex;
                    anchor = {
                        key: start.key,
                        sourceIndex:
                            start.key.kind === 'sourceIndex'
                                ? start.key.sourceIndex
                                : this.withIdentityErrors('ui', () =>
                                      hierarchy
                                          ? hierarchy.getSourceIndex(start.displayIndex)
                                          : this.rowModel.getSourceIndex(start.displayIndex),
                                  ),
                        dataEpoch: identity.getDataEpoch(),
                        rangeId: null,
                    };
                }
            }
        }
        if (startIndex === undefined) {
            startIndex = displayIndex;
            anchor = null;
        }
        const startKey = anchor?.key ?? end.key;
        const a = columns.indexOf(startKey.colId);
        const b = columns.indexOf(colId);
        let range: Readonly<CellRangeState>;
        try {
            range = this.createCellRange(
                Math.min(startIndex, displayIndex),
                Math.max(startIndex, displayIndex),
                columns.slice(Math.min(a, b), Math.max(a, b) + 1),
                startKey,
                end.key,
                'ui',
                adding,
            );
        } catch (error) {
            if (error instanceof CellEligibilityError) return false;
            throw error;
        }
        const previousRanges = pending?.selection.selection.ranges ?? model.getSnapshot().ranges;
        const activeIndex =
            extending && anchor?.rangeId
                ? previousRanges.findIndex((item) => item.rangeId === anchor.rangeId)
                : -1;
        const activeRange =
            activeIndex < 0 ? range : { ...range, rangeId: previousRanges[activeIndex].rangeId };
        const supplementIds = activeIndex < 0 ? undefined : anchor?.spanRangeIds;
        const supplements = supplementIds?.length ? new Set(supplementIds) : null;
        const retained = supplements
            ? previousRanges.filter((item) => !supplements.has(item.rangeId))
            : previousRanges;
        const expanded = this.expandSpanRange(activeRange, 'ui', retained);
        const ranges = adding
            ? [...retained, ...expanded]
            : activeIndex < 0
              ? expanded
              : retained.flatMap((item) =>
                    item.rangeId === activeRange.rangeId ? expanded : [item],
                );
        let entries = model.getRowEntries(pending?.selection);
        const rowGesture =
            selectRow &&
            this.rowSelection !== false &&
            !extending &&
            sourceIndex !== undefined &&
            rowId !== undefined;
        if (rowGesture) {
            const row = { rowId, sourceIndex };
            const toggle = action === 'add';
            if (toggle && model.isRowSelected(rowId))
                entries = entries.filter((entry) => entry.rowId !== rowId);
            else if (!toggle || this.rowSelection.mode === 'single') entries = [row];
            else entries = [...entries, row];
        }
        // All participants validate before any focus, selection or scroll effect.
        const selection = model.prepareSelection(
            entries,
            ranges,
            identity.getSelectionIdentity(),
            hierarchy ? this.selectionHierarchyContext(hierarchy) : null,
        );
        const focusChange = this.focusModel.prepareFocus(focus);
        const nextSerial = previousRanges.some((item) => item.rangeId === activeRange.rangeId)
            ? undefined
            : this.nextRangeSerial(previousRanges);
        const nextAnchor = Object.freeze({
            key: startKey,
            sourceIndex: anchor?.sourceIndex ?? sourceIndex,
            dataEpoch: identity.getDataEpoch(),
            rangeId: activeRange.rangeId,
            spanRangeIds:
                expanded.length > 1 ? expanded.slice(1).map((item) => item.rangeId) : undefined,
        });
        if (ensureVisible && !this.requestVisibility({ colId, displayIndex, alignment: 'nearest' }))
            return false;
        const previousState = this.getState();
        pending?.assertCanCommit();
        if (selection) model.assertCanCommit(selection);
        if (focusChange) this.focusModel.assertCanCommit(focusChange);
        if (pending) this.acceptInteractionSource(pending);
        if (selection) model.commitPrepared(selection);
        if (focusChange) this.focusModel.commitPrepared(focusChange);
        if (selection) this.retainSelectedIdentities();
        if (nextSerial !== undefined) this.rangeSerial = nextSerial;
        this.cellAnchor = nextAnchor;
        if (rowGesture)
            this.rowAnchor = Object.freeze({
                rowId,
                sourceIndex,
                dataEpoch: identity.getDataEpoch(),
            });
        this.stampFocusProjection(focus);
        const committedVersion = selection || focusChange ? ++this.transactionVersion : undefined;
        if (this.hooks.focusDom) this.runDomFocus(this.hooks.focusDom);
        if (selection || focusChange) {
            this.hooks.scheduleRender();
            this.emitMutation({
                source: 'ui',
                change: null,
                columns: null,
                previousState,
                rowMutation: false,
                presentation: undefined,
                selection,
                focus: focusChange,
                committedVersion,
            });
        }
        return true;
    }

    setCellRange(
        anchor: Readonly<DisplayCellAddress>,
        focus: Readonly<DisplayCellAddress>,
        add = false,
        source: GridEventSource = 'api',
    ): boolean {
        this.assertCanMutate();
        const model = this.assertCellSelection();
        if (typeof add !== 'boolean') throw new Error('Cell range add flag must be boolean');
        const start = this.resolveRangeEndpoint(anchor, source);
        const end = this.resolveRangeEndpoint(focus, source);
        if (!start || !end) return false;
        const columns = this.getSelectableColumns();
        const a = columns.indexOf(anchor.colId);
        const b = columns.indexOf(focus.colId);
        const range = this.createCellRange(
            Math.min(start.displayIndex, end.displayIndex),
            Math.max(start.displayIndex, end.displayIndex),
            columns.slice(Math.min(a, b), Math.max(a, b) + 1),
            start.key,
            end.key,
            source,
            add,
        );
        this.publishCellRange(model, range, add, source);
        return true;
    }

    selectAllCells(source: GridEventSource = 'ui'): void {
        const view = this.getPivotView();
        if (view) {
            const columns = getReachableLeafIds(this.columnModel.getLayoutSnapshot());
            const first = this.pivotCellAt(0, columns[0]),
                last = this.pivotCellAt(view.getCounts().pageRows - 1, columns.at(-1)!);
            if (first && last) this.setPivotCellRange(first, last, false, source);
            return;
        }
        this.assertCanMutate();
        this.selectExtentCells(this.getSelectableColumns(), source);
    }

    selectColumnCells(colId: string, source: GridEventSource = 'ui'): void {
        const view = this.getPivotView();
        if (view) {
            const first = this.pivotCellAt(0, colId),
                last = this.pivotCellAt(view.getCounts().pageRows - 1, colId);
            if (first && last) this.setPivotCellRange(first, last, false, source);
            return;
        }
        this.assertCanMutate();
        this.assertVisibleColumn(colId);
        if (!this.columnModel.hasColumn(colId))
            throw new Error('Utility columns cannot belong to cell ranges');
        this.selectExtentCells([colId], source);
    }

    private selectExtentCells(columns: readonly string[], source: GridEventSource): void {
        this.assertCanMutate();
        const model = this.assertCellSelection();
        if (this.cellSelection !== false && this.cellSelection.mode !== 'range')
            throw new Error('Cell select-all requires range mode');
        const count = this.captureDisplayedRowCount();
        if (count === 0 || columns.length === 0) return;
        if (this.hierarchy) {
            const anchor = this.resolveRangeEndpoint(
                { row: { displayIndex: 0 }, colId: columns[0] },
                source,
            )!;
            const focus = this.resolveRangeEndpoint(
                { row: { displayIndex: count - 1 }, colId: columns.at(-1)! },
                source,
            )!;
            this.publishCellRange(
                model,
                this.createCellRange(0, count - 1, columns, anchor.key, focus.key, source, false),
                false,
                source,
            );
            return;
        }
        if (isAsyncRowModel(this.rowModel)) {
            const rows = this.rowModel;
            const indices = Array.from(rows.getLoadedSourceIndices())
                .flatMap((index) => {
                    const display = rows.getDisplayIndex(index);
                    return display === undefined ? [] : [display];
                })
                .sort((a, b) => a - b);
            if (!indices.length) return;
            const first = indices[0];
            const last = indices.at(-1)!;
            const identity = this.getIdentityModel();
            const anchor: CellKey = {
                kind: 'id',
                rowId: identity.getRowId(rows.getSourceIndex(first)!)!,
                colId: columns[0],
            };
            const focus: CellKey = {
                kind: 'id',
                rowId: identity.getRowId(rows.getSourceIndex(last)!)!,
                colId: columns.at(-1)!,
            };
            this.publishCellRange(
                model,
                this.createCellRange(first, last, columns, anchor, focus, source, false),
                false,
                source,
            );
            return;
        }
        const identity = this.getIdentityModel();
        const startIndex =
            this.rowModel instanceof DirectRowModel ? 0 : this.rowModel.getSourceIndex(0)!;
        const endIndex =
            this.rowModel instanceof DirectRowModel
                ? count - 1
                : this.rowModel.getSourceIndex(count - 1)!;
        const key = (index: number, colId: string): Readonly<CellKey> =>
            this.rowModel instanceof DirectRowModel
                ? {
                      kind: 'sourceIndex',
                      sourceIndex: index,
                      dataEpoch: identity.getDataEpoch(),
                      colId,
                  }
                : { kind: 'id', rowId: identity.getRowId(index)!, colId };
        const [anchor, focus] = this.withIdentityErrors(source, () => [
            key(startIndex, columns[0]),
            key(endIndex, columns.at(-1)!),
        ]);
        const range = this.createCellRange(0, count - 1, columns, anchor, focus, source, false);
        this.publishCellRange(model, range, false, source);
    }

    clearCellSelection(source: GridEventSource = 'api'): void {
        if (this.getPivotView()) {
            this.commitPivotInteraction({ version: 3, ranges: [] }, undefined, source);
            return;
        }
        this.assertCanMutate();
        this.cellAnchor = null;
        if (this.selectionModel) {
            const pending = this.prepareSelectionSource(source);
            this.commitSelection(
                this.selectionModel.prepareRanges([], pending?.selection),
                source,
                pending,
            );
        }
    }

    clearSelection(source: GridEventSource = 'api'): void {
        if (this.getPivotView()) {
            this.clearCellSelection(source);
            return;
        }
        this.assertCanMutate();
        this.cellAnchor = null;
        this.rowAnchor = null;
        if (this.selectionModel) {
            const pending = this.prepareSelectionSource(source);
            const change = pending
                ? this.selectionModel.prepareSelection(
                      [],
                      [],
                      pending.identity.getSelectionIdentity(),
                      this.selectionHierarchyContext(pending.hierarchy),
                  )
                : this.selectionModel.prepareSelection([], []);
            this.commitSelection(change, source, pending);
        }
    }

    private assertCellSelection(): SelectionModel {
        if (!this.selectionModel || this.cellSelection === false)
            throw new Error('Cell selection is disabled');
        return this.selectionModel;
    }

    private getSelectableColumns(
        layout: Readonly<ColumnLayoutSnapshot<T>> = this.columnModel.getLayoutSnapshot(),
    ): readonly string[] {
        return [...layout.start.columns, ...layout.center.columns, ...layout.end.columns]
            .filter((column) => column.kind !== 'selection')
            .map((column) => column.colId);
    }

    private getRangeAnchorDisplayIndex(
        anchor: NonNullable<GridCommandPipeline<T>['cellAnchor']>,
    ): number | undefined {
        const hierarchy = this.getHierarchyView();
        if (anchor.key.kind === 'node') return hierarchy?.getNodeDisplayIndex(anchor.key.node.key);
        return anchor.sourceIndex === undefined
            ? undefined
            : hierarchy
              ? hierarchy.getSourceDisplayIndex(anchor.sourceIndex)
              : this.rowModel.getDisplayIndex(anchor.sourceIndex);
    }

    private rangeEndpointFocus(
        end: Readonly<{ displayIndex: number; key: Readonly<CellKey> }>,
        colId: string,
    ): Exclude<FocusPosition, null | { kind: 'header' }> {
        const hierarchy = this.getHierarchyView();
        if (hierarchy) {
            const row = this.hierarchyFocusRow(hierarchy, end.displayIndex);
            if (!row) throw new Error('Cell range endpoint is unavailable');
            return this.normalizeSpanFocus(
                Object.freeze({ kind: 'cell', ...row, colId }),
                this.getSpanProjection(),
            );
        }
        return this.normalizeSpanFocus(
            Object.freeze({
                kind: 'cell',
                displayIndex: end.displayIndex,
                colId,
                rowId: end.key.kind === 'id' ? end.key.rowId : null,
            }),
            this.getSpanProjection(),
        );
    }

    private resolveRangeEndpoint(
        cell: Readonly<DisplayCellAddress>,
        source: GridEventSource,
        layout?: Readonly<ColumnLayoutSnapshot<T>>,
    ): { readonly displayIndex: number; readonly key: Readonly<CellKey> } | undefined {
        if (
            cell === null ||
            typeof cell !== 'object' ||
            Array.isArray(cell) ||
            Object.keys(cell).some((key) => key !== 'row' && key !== 'colId')
        )
            throw new Error('Cell address must contain only row and colId');
        if (layout) {
            if (!this.getSelectableColumns(layout).includes(cell.colId))
                throw new Error(`Unknown or hidden column "${cell.colId}"`);
        } else this.assertVisibleColumn(cell.colId);
        if (!this.columnModel.hasColumn(cell.colId))
            throw new Error('Selection utility columns cannot belong to cell ranges');
        if (!cell.row || typeof cell.row !== 'object' || Array.isArray(cell.row))
            throw new Error('Cell range requires a row address');
        const address = cell.row;
        const hierarchy = this.getHierarchyView();
        if ('kind' in address) {
            if (!hierarchy) throw new Error('Structural ranges require active hierarchy');
            if (
                address.kind !== 'node' ||
                Object.keys(address).some((key) => key !== 'kind' && key !== 'key')
            )
                throw new Error('Structural ranges require a node address');
            const displayIndex = this.runValueProcessing(() =>
                hierarchy.getNodeDisplayIndex(address.key),
            );
            if (displayIndex === undefined) return undefined;
            const key = hierarchy.getDisplayNodeKey(displayIndex)!;
            return {
                displayIndex,
                key: { kind: 'node', node: { kind: 'node', key }, colId: cell.colId },
            };
        }
        if (hierarchy) {
            assertRowAddress(address);
            const displayIndex =
                address.rowId === undefined
                    ? address.displayIndex
                    : this.withIdentityErrors(source, () => {
                          const index = hierarchy.getIdentity().getSourceIndexById(address.rowId);
                          return index === undefined
                              ? undefined
                              : hierarchy.getSourceDisplayIndex(index);
                      });
            const key =
                displayIndex === undefined ? undefined : hierarchy.getDisplayNodeKey(displayIndex);
            return key === undefined
                ? undefined
                : {
                      displayIndex: displayIndex!,
                      key: { kind: 'node', node: { kind: 'node', key }, colId: cell.colId },
                  };
        }
        const row = this.resolveSelectionRow(address, source);
        if (!row) return undefined;
        const displayIndex = this.withIdentityErrors(source, () =>
            this.rowModel.getDisplayIndex(row.sourceIndex),
        );
        if (displayIndex === undefined) return undefined;
        const key: CellKey =
            this.rowModel instanceof DirectRowModel
                ? {
                      kind: 'sourceIndex',
                      sourceIndex: row.sourceIndex,
                      dataEpoch: this.getIdentityModel().getDataEpoch(),
                      colId: cell.colId,
                  }
                : { kind: 'id', rowId: row.rowId, colId: cell.colId };
        return { displayIndex, key };
    }

    private createCellRange(
        first: number,
        last: number,
        colIds: readonly string[],
        anchor: Readonly<CellKey>,
        focus: Readonly<CellKey>,
        source: GridEventSource,
        add: boolean,
        spans: Readonly<SpanProjection> = this.getSpanProjection(),
        candidateLayout: Readonly<ColumnLayoutSnapshot<T>> = this.columnModel.getLayoutSnapshot(),
    ): Readonly<CellRangeState> {
        if (first === last && spans.revision) {
            for (const partition of ['start', 'center', 'end'] as const) {
                const layout = candidateLayout[partition];
                const intersections = spans.getIntersectingSpans(
                    first,
                    partition,
                    0,
                    layout.columns.length - 1,
                );
                for (const span of intersections) {
                    if (!span.colIds.some((id) => colIds.includes(id))) continue;
                    if (
                        this.cellSelection &&
                        this.cellSelection.mode === 'single' &&
                        colIds.length === 1
                    ) {
                        const colId = span.anchor.colId;
                        first = last = span.displayIndex;
                        const endpoint = this.resolveRangeEndpoint(
                            { row: { displayIndex: first }, colId },
                            source,
                            candidateLayout,
                        );
                        if (!endpoint) throw new Error('Span selection anchor is unavailable');
                        colIds = [colId];
                        anchor = endpoint.key;
                        focus = endpoint.key;
                    } else {
                        const selected = new Set([...colIds, ...span.colIds]);
                        colIds = this.getSelectableColumns(candidateLayout).filter((id) =>
                            selected.has(id),
                        );
                    }
                }
            }
        }
        if (this.hooks.assertCellRows)
            this.runValueProcessing(() => this.hooks.assertCellRows!(first, last));
        const identity = this.getIdentityModel();
        const previous = this.getSelectionState().ranges;
        const rangeId =
            !add && previous.length === 1
                ? previous[0].rangeId
                : `range-${this.nextRangeSerial(previous)}`;
        const hierarchy = this.getHierarchyView();
        if (hierarchy)
            return {
                rangeId,
                colIds,
                anchor,
                focus,
                rows: {
                    kind: 'hierarchy',
                    schemaKey: this.selectionHierarchyContext(hierarchy).schemaKey,
                },
            };
        if (this.rowModel instanceof DirectRowModel)
            return {
                rangeId,
                colIds,
                anchor,
                focus,
                rows: {
                    kind: 'sourceIntervals',
                    dataEpoch: identity.getDataEpoch(),
                    intervals: [
                        {
                            first,
                            last,
                        },
                    ],
                },
            };
        const rowIds = this.withIdentityErrors(source, () => {
            const rows: SelectedRowEntry[] = [];
            const model = this.rowModel;
            const indices = isAsyncRowModel(model)
                ? Array.from(model.getLoadedSourceIndices()).flatMap((sourceIndex) => {
                      const displayIndex = model.getDisplayIndex(sourceIndex);
                      return displayIndex !== undefined &&
                          displayIndex >= first &&
                          displayIndex <= last
                          ? [displayIndex]
                          : [];
                  })
                : undefined;
            const include = (index: number): void => {
                const sourceIndex = this.rowModel.getSourceIndex(index)!;
                const rowId = identity.getRowId(sourceIndex);
                if (rowId !== undefined) rows.push({ rowId, sourceIndex });
            };
            if (indices) indices.forEach(include);
            else for (let index = first; index <= last; index++) include(index);
            rows.sort((a, b) => a.sourceIndex - b.sourceIndex);
            return rows.map((row) => row.rowId);
        });
        return { rangeId, rows: { kind: 'ids', rowIds }, colIds, anchor, focus };
    }

    private expandSpanRange(
        range: Readonly<CellRangeState>,
        source: GridEventSource,
        reserved: readonly Readonly<CellRangeState>[],
        projection: Readonly<SpanProjection> = this.getSpanProjection(),
        layout: Readonly<ColumnLayoutSnapshot<T>> = this.columnModel.getLayoutSnapshot(),
    ): readonly Readonly<CellRangeState>[] {
        const spans = projection.spans;
        if (!spans.length || !this.cellSelection) return [range];
        const hierarchy = this.getHierarchyView();
        const identity = this.getIdentityModel();
        const rank = (key: Readonly<CellKey>): number | undefined => {
            if (key.kind === 'node') return hierarchy?.getNodeDisplayIndex(key.node.key);
            const sourceIndex =
                key.kind === 'sourceIndex'
                    ? key.sourceIndex
                    : identity.getSourceIndexById(key.rowId);
            return sourceIndex === undefined
                ? undefined
                : this.rowModel.getDisplayIndex(sourceIndex);
        };
        const a = rank(range.anchor);
        const b = rank(range.focus);
        if (a === undefined || b === undefined) return [range];
        if (this.cellSelection.mode === 'single') {
            return [
                {
                    ...this.createCellRange(
                        a,
                        a,
                        range.colIds,
                        range.anchor,
                        range.focus,
                        source,
                        true,
                        projection,
                        layout,
                    ),
                    rangeId: range.rangeId,
                },
            ];
        }
        const selected = new Set(range.colIds);
        const rows = new Map<string, { first: number; last: number; columns: Set<string> }>();
        // Visit bounded declarations, not every row in a potentially million-row range.
        for (const span of spans) {
            if (span.lastDisplayIndex < Math.min(a, b) || span.displayIndex > Math.max(a, b))
                continue;
            if (
                !span.colIds.some((id) => selected.has(id)) ||
                (span.colIds.every((id) => selected.has(id)) &&
                    span.displayIndex >= Math.min(a, b) &&
                    span.lastDisplayIndex <= Math.max(a, b))
            )
                continue;
            const key = `${span.displayIndex}:${span.lastDisplayIndex}`;
            let item = rows.get(key);
            if (!item)
                rows.set(
                    key,
                    (item = {
                        first: span.displayIndex,
                        last: span.lastDisplayIndex,
                        columns: new Set(),
                    }),
                );
            span.colIds.forEach((id) => item.columns.add(id));
        }
        const result = [range];
        if (!rows.size) return result;
        const selectable = this.getSelectableColumns(layout);
        const used = new Set([...reserved.map((item) => item.rangeId), range.rangeId]);
        for (const { first: displayIndex, last, columns } of rows.values()) {
            const colIds = selectable.filter((id) => columns.has(id));
            const anchor = this.resolveRangeEndpoint(
                { row: { displayIndex }, colId: colIds[0] },
                source,
                layout,
            );
            const focus = this.resolveRangeEndpoint(
                { row: { displayIndex: last }, colId: colIds.at(-1)! },
                source,
                layout,
            );
            if (!anchor || !focus) throw new Error('Span selection row is unavailable');
            const baseId = `${range.rangeId}:span:${displayIndex}`;
            let rangeId = baseId;
            for (let suffix = 1; used.has(rangeId); suffix++) rangeId = `${baseId}:${suffix}`;
            used.add(rangeId);
            result.push({
                ...this.createCellRange(
                    displayIndex,
                    last,
                    colIds,
                    anchor.key,
                    focus.key,
                    source,
                    true,
                    projection,
                    layout,
                ),
                rangeId,
            });
        }
        return result;
    }

    private prepareSpanSelection(
        presentation: Readonly<{
            layout: Readonly<ColumnLayoutSnapshot<T>>;
            spans?: Readonly<Pick<PreparedSpanChange, 'projection'>>;
        }>,
        source: GridEventSource,
        base: Readonly<SelectionChange> | null = null,
        model: SelectionModel | null = this.selectionModel,
    ): Readonly<SelectionChange> | null {
        const projection = presentation.spans?.projection;
        if (!model || !projection?.spans.length) return base;
        const previous = base?.selection.ranges ?? model.getSnapshot().ranges;
        const ranges: Readonly<CellRangeState>[] = [];
        const extras: Readonly<CellRangeState>[] = [];
        const key = (range: Readonly<CellRangeState>): string =>
            JSON.stringify([range.rows, range.colIds]);
        const members = new Set(previous.map(key));
        for (const range of previous) {
            const expanded = this.expandSpanRange(
                range,
                source,
                [...previous, ...extras],
                projection,
                presentation.layout,
            );
            ranges.push(expanded[0]);
            for (const extra of expanded.slice(1)) {
                const membership = key(extra);
                if (members.has(membership)) continue;
                members.add(membership);
                extras.push(extra);
            }
        }
        return model.prepareRanges([...ranges, ...extras], base ?? undefined) ?? base;
    }

    private publishCellRange(
        model: SelectionModel,
        range: Readonly<CellRangeState>,
        add: boolean,
        source: GridEventSource,
    ): void {
        const pending = this.prepareSelectionSource(source);
        const previous = pending?.selection.selection ?? model.getSnapshot();
        const expanded = this.expandSpanRange(range, source, previous.ranges);
        const ranges = add ? [...previous.ranges, ...expanded] : expanded;
        const hierarchy = this.getHierarchyView();
        const change = pending
            ? model.prepareRanges(ranges, pending.selection)
            : hierarchy
              ? model.prepareSelection(
                    model.getRowEntries(),
                    ranges,
                    hierarchy.getIdentity().getSelectionIdentity(),
                    this.selectionHierarchyContext(hierarchy),
                )
              : model.prepareRanges(ranges);
        if (!change) return;
        // Reserve creation identity before event callbacks, including failing listeners.
        if (!change.previousSelection.ranges.some((item) => item.rangeId === range.rangeId))
            this.rangeSerial = this.nextRangeSerial(change.previousSelection.ranges);
        this.commitSelection(change, source, pending);
    }

    private nextRangeSerial(ranges: SelectionState['ranges']): number {
        const ids = new Set(ranges.map((range) => range.rangeId));
        let serial = this.rangeSerial + 1;
        while (ids.has(`range-${serial}`)) serial++;
        if (!Number.isSafeInteger(serial))
            throw new Error('Cell range identity sequence exhausted');
        return serial;
    }

    private assertRowSelection(): SelectionModel {
        if (!this.selectionModel || this.rowSelection === false)
            throw new Error('Row selection is disabled');
        return this.selectionModel;
    }

    private resolveSelectionRow(
        address: Readonly<RowAddress>,
        source: GridEventSource,
    ): SelectedRowEntry | undefined {
        assertRowAddress(address);
        const hierarchy = this.getHierarchyView();
        return this.withIdentityErrors(source, () => {
            const identity = hierarchy?.getIdentity() ?? this.getIdentityModel();
            const sourceIndex =
                address.rowId !== undefined
                    ? identity.getSourceIndexById(address.rowId)
                    : hierarchy
                      ? hierarchy.getSourceIndex(address.displayIndex)
                      : this.rowModel.getSourceIndex(address.displayIndex);
            if (sourceIndex === undefined) return undefined;
            const data = this.rowModel.getSourceRow(sourceIndex);
            if (data === undefined) return undefined;
            const rowId = identity.getRowId(sourceIndex, data);
            return rowId === undefined ? undefined : { rowId, sourceIndex };
        });
    }

    private withIdentityErrors<R>(source: GridEventSource, operation: () => R): R {
        try {
            return this.runValueProcessing(operation);
        } catch (error) {
            if (error instanceof RowIdentityError) this.emitValueError(error, source);
            throw error;
        }
    }

    private commitSelection(
        change: Readonly<SelectionChange> | null,
        source: GridEventSource,
        pending: Readonly<PreparedSelectionSource<T>> | null = null,
    ): void {
        change ??= pending?.selection ?? null;
        if (!change) return;
        const previousState = this.getState();
        pending?.assertCanCommit();
        this.selectionModel!.assertCanCommit(change);
        if (pending) this.acceptInteractionSource(pending);
        this.selectionModel!.commitPrepared(change);
        if (pending?.focus) this.commitReconciledFocus(pending.focus);
        if (change.selection.ranges !== change.previousSelection.ranges) this.cellAnchor = null;
        this.retainSelectedIdentities();
        if (change.selection === change.previousSelection && !pending?.focus) return;
        this.hooks.scheduleRender();
        this.emitMutation({
            source,
            change: null,
            columns: null,
            previousState,
            rowMutation: false,
            presentation: undefined,
            selection: change,
            focus: pending?.focus,
        });
    }

    private prepareSelectionSource(
        source: GridEventSource,
    ): Readonly<PreparedSelectionSource<T>> | null {
        if (!this.selectionModel) return null;
        const pending = this.prepareInteractionSource(source);
        if (!pending) return null;
        if (!pending.model || !pending.selection)
            throw new Error('Pending source identity requires a prepared selection participant');
        return Object.freeze({ ...pending, model: pending.model, selection: pending.selection });
    }

    private prepareInteractionSource(
        source: GridEventSource,
        layout = this.columnModel.getLayoutSnapshot(),
    ): Readonly<PreparedInteractionSource<T>> | null {
        const hierarchy = this.getHierarchyView();
        if (!(hierarchy instanceof RemoteHierarchyView)) return null;
        const identity = hierarchy.getIdentity();
        const previousIdentity = this.getIdentityModel();
        if (identity === previousIdentity) return null;
        const rows = hierarchy.getSourceModel();
        const revision = rows.getChangeVersion();
        const prepared = this.prepareHierarchySelection(hierarchy, layout, source);
        const focus = this.prepareHierarchyFocusReconcile(hierarchy, layout);
        return Object.freeze({
            hierarchy,
            identity,
            model: prepared.model,
            selection: prepared.change,
            focus,
            assertCanCommit: (): void => {
                if (
                    this.rowModel !== rows ||
                    rows.getChangeVersion() !== revision ||
                    this.identityModel !== previousIdentity
                )
                    throw new Error('Selection source candidate is stale');
                hierarchy.getCounts();
                if (focus) this.focusModel.assertCanCommit(focus);
            },
        });
    }

    private acceptInteractionSource(pending: Readonly<PreparedInteractionSource<T>>): void {
        this.commitIdentity(pending.identity);
        this.hierarchy = pending.hierarchy;
        this.selectionModel = pending.model;
        this.acceptRemoteHierarchyOwner();
        this.clearRemoteReadView();
        this.cellAnchor = null;
    }

    private retainSelectedIdentities(): void {
        if (!this.selectionModel) return;
        const identity = this.getIdentityModel();
        const entries = this.selectionModel.getRowEntries();
        function* sourceIndices(): Generator<number> {
            for (const entry of entries) yield entry.sourceIndex;
        }
        identity.retainSourceIndices(sourceIndices());
    }

    private prepareSelectionReconcile(
        rows: OwnedRowModel<T>,
        identity: RowIdentityModel<T>,
        source: GridEventSource,
        view?: Readonly<ClientDisplayView>,
        page?: Readonly<{ windowStart: number; windowLength: number }>,
        disableHierarchy = false,
        presentation?: Readonly<PreparedPresentation<T>>,
    ): Readonly<SelectionChange> | null {
        const selection = this.selectionModel;
        if (!selection) return null;
        return this.withIdentityErrors(source, () => {
            const replacement = identity !== this.identityModel;
            const change = prepareSelectionReconciliation({
                model: selection,
                rows,
                identity,
                replacement,
                retainIdentity: replacement ? this.canRetainIdentity(identity) : true,
                rowSelection: this.rowSelection,
                view,
                page,
                disableHierarchy,
                getReconciledRanges: () => this.reconcileRanges(rows, identity),
            });
            return presentation?.fullWidth
                ? this.prepareContentSelection(change, presentation, identity)
                : change;
        });
    }

    private reconcileRanges(
        rows: OwnedRowModel<T>,
        identity: RowIdentityModel<T>,
    ): SelectionState['ranges'] {
        if (!identity.isStable() && !isAsyncRowModel(rows))
            return this.canRetainIdentity(identity) ? this.getSelectionState().ranges : [];
        return reconcileIdentityRanges(rows, identity, this.getSelectionState().ranges);
    }

    prepareFullWidthHeightReset(
        kinds: Readonly<import('./GridCommandContext').PreparedFullWidthKinds> | undefined,
        hierarchy?: ClientHierarchy<T> | RemoteHierarchyView<T>,
        filteredSources?: ReadonlySet<number>,
    ):
        | {
              assertCanCommit(): void;
              accept(): void;
              emit(): void;
          }
        | undefined {
        if (!kinds) return undefined;
        if (filteredSources?.size) {
            const indexed = kinds;
            kinds = {
                ...indexed,
                sourceIndices: {
                    *[Symbol.iterator](): IterableIterator<number> {
                        yield* indexed.sourceIndices ?? [];
                        yield* filteredSources;
                    },
                },
            };
        }
        const rows = this.rowModel;
        const identity = hierarchy?.getIdentity() ?? this.getIdentityModel();
        const previousState = this.getState();
        const version = this.transactionVersion;
        const content = hierarchy
            ? this.hierarchyContentPresentation(hierarchy, this.columnModel.getLayoutSnapshot())
            : undefined;
        const presentation: Readonly<PreparedPresentation<T>> = content
            ? { ...content, fullWidth: kinds }
            : {
                  state: this.stateModel.getCommittedState(),
                  layout: this.columnModel.getLayoutSnapshot(),
                  rowCount: rows.getDisplayedRowCount(),
                  totalRowCount: rows.getTotalRowCount(),
                  sourceRowCount: rows.getSourceRowCount(),
                  fullWidth: kinds,
                  getHeightRow: (
                      index,
                  ): Readonly<import('../types/layout').DataRowHeightParams<T>> => {
                      const sourceIndex = rows.getSourceIndex(index);
                      const data =
                          sourceIndex === undefined ? undefined : rows.getSourceRow(sourceIndex);
                      if (sourceIndex === undefined || data === undefined)
                          throw new Error('Reset content row is unavailable');
                      return {
                          kind: 'data',
                          data,
                          sourceIndex,
                          dataVersion: rows.getDataVersion(),
                      };
                  },
              };
        const selection = this.prepareContentSelection(null, presentation, identity);
        const current = this.getFocusPosition();
        const focus =
            current?.kind === 'fullWidth' ||
            (current?.kind === 'cell' && kinds.has(current.displayIndex))
                ? this.prepareContentFocus(current, presentation, rows, identity)
                : null;
        let accepted = false,
            emitted = false;
        const assertCanCommit = (): void => {
            if (this.transactionVersion !== version || this.rowModel !== rows)
                throw new Error('Stale full-width reset interaction');
            if (selection) this.selectionModel!.assertCanCommit(selection);
            if (focus) this.focusModel.assertCanCommit(focus);
        };
        return {
            assertCanCommit,
            accept: (): void => {
                if (accepted) return;
                assertCanCommit();
                if (selection) this.selectionModel!.commitPrepared(selection);
                this.commitReconciledFocus(focus);
                if (selection || focus) this.transactionVersion++;
                accepted = true;
            },
            emit: (): void => {
                if (!accepted || emitted) return;
                emitted = true;
                this.emitEvents(
                    this.createInteractionEvents('api', selection, focus, previousState),
                );
            },
        };
    }

    getFocusPosition(): Readonly<FocusPosition> {
        return this.focusModel.getCommittedFocus();
    }

    private hierarchyFocusRow(
        view: HierarchyAddressView<T>,
        index: number,
    ): Readonly<FocusRowProjection> | null {
        return projectHierarchyFocusRow(view, index);
    }

    private prepareHierarchyFocusReconcile(
        view: HierarchyAddressView<T>,
        layout: Readonly<ColumnLayoutSnapshot<T>>,
        presentation?: Readonly<PreparedPresentation<T>>,
    ): Readonly<FocusChange> | null {
        const focus = this.getFocusPosition();
        if (!focus) return null;
        if (focus.kind === 'region')
            return this.prepareRegionFocusReconcile(
                layout,
                view.getCounts().pageNodes,
                presentation,
                view.getSourceModel(),
                view,
            );
        const content = presentation ?? this.hierarchyContentPresentation(view, layout);
        if (focus.kind === 'fullWidth' && content?.fullWidth)
            return this.prepareContentFocus(
                focus,
                content,
                view.getSourceModel(),
                view.getIdentity(),
            );
        const change = prepareHierarchyFocusParticipant({
            model: this.focusModel,
            focus,
            view,
            layout,
            previousLayout: this.columnModel.getLayoutSnapshot(),
            previousHierarchy: this.hierarchy,
            previousRows: this.rowModel,
            focusAddress: this.focusAddress,
            getAcceptedIdentity: (): RowIdentityModel<T> => this.getIdentityModel(),
            runValue: <R>(work: () => R): R => this.runValueProcessing(work),
        });
        const next = change ? change.focus : focus;
        return next?.kind === 'cell' && content?.fullWidth?.has(next.displayIndex)
            ? this.prepareContentFocus(next, content, view.getSourceModel(), view.getIdentity())
            : change;
    }

    private prepareRegionFocusReconcile(
        layout: Readonly<ColumnLayoutSnapshot<T>>,
        count: number,
        presentation?: Readonly<PreparedPresentation<T>>,
        rows = this.rowModel,
        hierarchy?: HierarchyAddressView<T>,
        pivot?: PivotResultView,
    ): Readonly<FocusChange> | null {
        const focus = this.getFocusPosition();
        if (focus?.kind !== 'region') return null;
        const snapshot = presentation?.pinnedRows?.snapshot ?? this.getPinnedRowsSnapshot();
        const budget = presentation?.pinnedBudget ?? this.hooks.getPinnedBudget?.();
        const rank = this.getPinnedRegionRank(focus.row, snapshot, budget);
        const columns = getReachableLeafIds(layout);
        const retained =
            rank !== undefined && columns.includes(focus.colId)
                ? snapshot![focus.row.region].rows[rank].address
                : null;
        if (pivot && !retained) {
            const colId = resolveNearestLeaf(focus.colId, columns);
            const cell = colId === undefined ? undefined : this.pivotCellAt(0, colId);
            return this.focusModel.prepareFocus(cell ? { kind: 'pivotResult', cell } : null);
        }
        const fallback: Readonly<FocusRowProjection> | null =
            retained || count === 0
                ? null
                : hierarchy
                  ? this.hierarchyFocusRow(hierarchy, 0)
                  : { displayIndex: 0, rowId: null };
        const change = this.focusModel.prepareReconcile({
            rowCount: count,
            colIds: columns,
            previousColIds: getReachableLeafIds(this.columnModel.getLayoutSnapshot()),
            row: fallback,
            regionRow: retained,
        });
        const next = change?.focus;
        return next?.kind === 'cell' && presentation?.fullWidth?.has(next.displayIndex)
            ? this.prepareContentFocus(
                  next,
                  presentation,
                  rows,
                  hierarchy?.getIdentity() ?? this.getIdentityModel(),
              )
            : change;
    }

    private hierarchyContentPresentation(
        view: HierarchyAddressView<T>,
        layout: Readonly<ColumnLayoutSnapshot<T>>,
    ): Readonly<PreparedPresentation<T>> | undefined {
        if (
            !this.hooks.getFullWidthAddress ||
            (!(view instanceof ClientHierarchy) && !(view instanceof RemoteHierarchyView))
        )
            return undefined;
        const counts = view.getCounts();
        return {
            state: this.stateModel.getCommittedState(),
            layout,
            rowCount: counts.pageNodes,
            totalRowCount: counts.visibleNodes,
            sourceRowCount: counts.sourceRows,
            heightHierarchy: view,
            fullWidth: hierarchyFullWidthKinds(view),
            getHeightRow: (
                rank,
            ): Readonly<import('../types/layout').DataRowHeightParams<T>> | undefined => {
                const node = view.getDisplayedRowNode(rank);
                if (node?.kind !== 'leaf' && !(node?.kind === 'tree' && node.hasData))
                    return undefined;
                return {
                    kind: 'data',
                    data: node.data,
                    sourceIndex: node.sourceIndex,
                    dataVersion: view.getSourceModel().getDataVersion(),
                };
            },
        };
    }

    isFocusProjectionCurrent(): boolean {
        const focus = this.getFocusPosition();
        return (
            (focus?.kind !== 'cell' && focus?.kind !== 'fullWidth') ||
            (this.focusRowModelRevision === this.rowModelRevision &&
                this.focusDataVersion === this.rowModel.getDataVersion() &&
                this.focusMappingVersion === this.rowModel.getMappingVersion() &&
                this.focusHierarchy === this.hierarchy)
        );
    }

    getFullWidthDisplayIndex(
        row: Readonly<import('../types/layout').RealRowAddress>,
    ): number | undefined {
        const hierarchy = this.getHierarchyView();
        if (row.kind === 'node') return hierarchy?.getNodeDisplayIndex(row.key);
        const identity = hierarchy?.getIdentity() ?? this.getIdentityModel();
        const sourceIndex =
            row.kind === 'source'
                ? row.dataEpoch === identity.getDataEpoch()
                    ? row.sourceIndex
                    : undefined
                : identity.getSourceIndexById(row.rowId);
        if (sourceIndex === undefined) return undefined;
        return hierarchy
            ? hierarchy.getSourceDisplayIndex(sourceIndex)
            : this.rowModel.getDisplayIndex(sourceIndex);
    }

    setFocusedFullWidthRow(
        row: Readonly<import('../types/layout').DisplayNodeOrRowAddress>,
        options: Readonly<FocusOptions> = {},
        source: GridEventSource = 'api',
        preferredColId?: string | null,
    ): boolean {
        this.assertCanMutate();
        const normalized = normalizeFocusOptions(options);
        if (!row || typeof row !== 'object' || Array.isArray(row))
            throw new Error('Full-width focus requires a row address');
        const index =
            'key' in row
                ? this.getHierarchyView()?.getNodeDisplayIndex(row.key)
                : this.resolveRowAddress(row, true);
        if (index === undefined) return false;
        const address = this.runValueProcessing(() => this.hooks.getFullWidthAddress?.(index));
        if (!address) return false;
        const previous = this.getFocusPosition();
        return this.commitFocus(
            {
                kind: 'fullWidth',
                row: address,
                preferredColId:
                    preferredColId === undefined
                        ? previous?.kind === 'fullWidth'
                            ? previous.preferredColId
                            : previous?.kind === 'pivotResult'
                              ? null
                              : (previous?.colId ?? null)
                        : preferredColId,
            },
            normalized,
            source,
        );
    }

    setFocusedCell(
        cell: Readonly<CellAddress> | null,
        options: Readonly<FocusOptions> = {},
        source: GridEventSource = 'api',
    ): boolean {
        if (this.getPivotView())
            return cell === null ? this.setFocusedPivotCell(null, options, source) : false;
        if (this.hierarchy) return this.setFocusedDisplayCell(cell, options, source);
        this.assertCanMutate();
        const normalized = normalizeFocusOptions(options);
        if (cell === null) return this.commitFocus(null, normalized, source);
        if (
            typeof cell !== 'object' ||
            Array.isArray(cell) ||
            Object.keys(cell).some((key) => key !== 'row' && key !== 'colId')
        )
            throw new Error('Cell address must contain only row and colId');
        this.assertVisibleColumn(cell.colId);
        const displayIndex = this.resolveRowAddress(cell.row, true);
        if (displayIndex === undefined) return false;
        if (
            this.hooks.getFullWidthAddress &&
            this.runValueProcessing(() => this.hooks.getFullWidthAddress!(displayIndex))
        )
            return false;
        let rowId: string | null;
        try {
            rowId = this.runValueProcessing(() => {
                const index = this.rowModel.getSourceIndex(displayIndex)!;
                const data = this.rowModel.getSourceRow(index);
                if (data === undefined) return null;
                return this.getIdentityModel().hasExplicitIdentity()
                    ? (this.getIdentityModel().getRowId(index, data) ?? null)
                    : String(index);
            });
        } catch (error) {
            if (error instanceof RowIdentityError) this.emitValueError(error, source);
            throw error;
        }
        return this.commitFocus(
            { kind: 'cell', displayIndex, rowId, colId: cell.colId },
            normalized,
            source,
        );
    }

    setFocusedDisplayCell(
        cell: Readonly<DisplayCellAddress> | null,
        options: Readonly<FocusOptions> = {},
        source: GridEventSource = 'api',
    ): boolean {
        this.assertCanMutate();
        const normalized = normalizeFocusOptions(options);
        if (cell === null) return this.commitFocus(null, normalized, source);
        if (
            typeof cell !== 'object' ||
            Array.isArray(cell) ||
            Object.keys(cell).some((key) => key !== 'row' && key !== 'colId') ||
            !cell.row ||
            typeof cell.row !== 'object' ||
            Array.isArray(cell.row)
        )
            throw new Error('Display cell requires only a row address and colId');
        this.assertVisibleColumn(cell.colId);
        const row = cell.row;
        const hierarchy = this.getHierarchyView();
        if (!hierarchy) {
            if ('kind' in row) throw new Error('Structural focus requires active hierarchy');
            return this.setFocusedCell({ row, colId: cell.colId }, options, source);
        }
        let index: number | undefined;
        if ('kind' in row) {
            if (
                row.kind !== 'node' ||
                Object.keys(row).some((key) => key !== 'kind' && key !== 'key')
            )
                throw new Error('Structural focus requires a node address');
            index = this.runValueProcessing(() => hierarchy.getNodeDisplayIndex(row.key));
        } else {
            assertRowAddress(row);
            index =
                row.rowId === undefined
                    ? hierarchy.getDisplayRow(row.displayIndex)
                        ? row.displayIndex
                        : undefined
                    : this.resolveRowAddress(row);
        }
        if (index === undefined) return false;
        if (
            this.hooks.getFullWidthAddress &&
            this.runValueProcessing(() => this.hooks.getFullWidthAddress!(index))
        )
            return false;
        const projection = this.hierarchyFocusRow(hierarchy, index);
        return (
            projection !== null &&
            this.commitFocus({ kind: 'cell', colId: cell.colId, ...projection }, normalized, source)
        );
    }

    setFocusedHeader(
        colId: string,
        options: Readonly<FocusOptions> = {},
        source: GridEventSource = 'api',
    ): boolean {
        this.assertCanMutate();
        const normalized = normalizeFocusOptions(options);
        this.assertVisibleColumn(colId);
        return this.commitFocus({ kind: 'header', colId }, normalized, source);
    }

    private commitFocus(
        focus: Readonly<FocusPosition>,
        options: Required<FocusOptions>,
        source: GridEventSource,
    ): boolean {
        if (focus?.kind === 'cell') {
            focus = this.normalizeSpanFocus(focus, this.getSpanProjection());
        }
        const pending = focus?.kind === 'region' ? null : this.prepareInteractionSource(source);
        const change = this.focusModel.prepareFocus(focus);
        if (focus) {
            if (!this.hooks.canFocus) throw new Error('Grid focus bridge is not configured');
            if (!this.hooks.canFocus(focus)) return false;
            if (
                options.ensureVisible &&
                !this.requestVisibility({
                    colId:
                        focus.kind === 'fullWidth'
                            ? undefined
                            : focus.kind === 'pivotResult'
                              ? focus.cell.column.colId
                              : focus.colId,
                    displayIndex:
                        focus.kind === 'pivotResult'
                            ? this.getPivotView()?.getDisplayIndex(focus.cell.row)
                            : focus.kind === 'fullWidth'
                              ? this.getFullWidthDisplayIndex(focus.row)
                              : focus.kind === 'cell'
                                ? focus.displayIndex
                                : undefined,
                    header: focus.kind === 'header' || focus.kind === 'region',
                    alignment: 'nearest',
                })
            )
                return false;
        }
        if (pending) {
            pending.assertCanCommit();
            if (pending.selection) pending.model!.assertCanCommit(pending.selection);
            if (change) this.focusModel.assertCanCommit(change);
            const previousState = this.getState();
            this.acceptInteractionSource(pending);
            if (pending.selection) pending.model!.commitPrepared(pending.selection);
            if (change) this.focusModel.commitPrepared(change);
            this.retainSelectedIdentities();
            this.stampFocusProjection(focus);
            this.cellAnchor = null;
            const transactionVersion = ++this.transactionVersion;
            this.hooks.scheduleRender();
            if (options.focusDom && this.hooks.focusDom) this.runDomFocus(this.hooks.focusDom);
            this.emitMutation({
                source,
                change: null,
                columns: null,
                previousState,
                rowMutation: false,
                presentation: undefined,
                selection: pending.selection,
                focus: change,
                committedVersion: transactionVersion,
            });
            return true;
        }
        if (change) {
            this.focusModel.commitPrepared(change);
            this.transactionVersion++;
            this.hooks.scheduleRender();
        }
        const previousEdit = change && !this.isEditedFocus(focus) ? this.editModel?.stop() : null;
        this.stampFocusProjection(focus);
        this.cellAnchor = null;
        if (options.focusDom && this.hooks.focusDom) {
            // Native focus handlers run synchronously and must obey the same transaction guard.
            this.eventDispatchDepth++;
            try {
                this.hooks.focusDom();
            } finally {
                this.eventDispatchDepth--;
            }
        }
        if (change)
            this.emitEvents([
                ...(previousEdit
                    ? [this.createEditEvent(previousEdit, 'focusChange', source)]
                    : []),
                Object.freeze({
                    type: 'focusChanged',
                    source,
                    state: this.getState(),
                    transactionVersion: this.transactionVersion,
                    modelVersion: this.modelVersion,
                    layoutVersion: this.columnModel.getLayoutSnapshot().layoutVersion,
                    focusVersion: this.focusModel.getVersion(),
                    selectionVersion: this.selectionModel?.getVersion() ?? 0,
                    focus: change.focus,
                    previousFocus: change.previousFocus,
                }),
            ]);
        return true;
    }

    private stampFocusProjection(focus: Readonly<FocusPosition>): void {
        if (focus?.kind !== 'cell' || !this.hierarchy) this.focusAddress = null;
        else {
            const current = this.getFocusPosition();
            const hierarchy = this.getHierarchyView();
            if (this.focusAddress?.focus !== current || this.focusHierarchy !== hierarchy) {
                const key = focus.node?.key ?? hierarchy?.getDisplayNodeKey(focus.displayIndex);
                this.focusAddress = key ? Object.freeze({ focus: current, key }) : null;
            }
        }
        this.focusRowModelRevision =
            focus?.kind === 'cell' || focus?.kind === 'fullWidth' ? this.rowModelRevision : -1;
        this.focusDataVersion = this.rowModel.getDataVersion();
        this.focusMappingVersion = this.rowModel.getMappingVersion();
        this.focusHierarchy =
            focus?.kind === 'cell' || focus?.kind === 'fullWidth' ? this.hierarchy : null;
    }

    resolveRowId(id: string): number | undefined {
        this.assertCanMutate();
        const hierarchy = this.getHierarchyView();
        const identity = hierarchy?.getIdentity() ?? this.getIdentityModel();
        try {
            return this.runValueProcessing(() => {
                if (!hierarchy) return identity.getDisplayIndexById(id);
                const index = identity.getSourceIndexById(id);
                return index === undefined ? undefined : hierarchy.getSourceDisplayIndex(index);
            });
        } catch (error) {
            if (error instanceof RowIdentityError) this.emitValueError(error);
            throw error;
        }
    }

    resolveRowAddress(address: Readonly<RowAddress>, allowUnavailable = false): number | undefined {
        this.assertCanMutate();
        if (typeof address !== 'object' || address === null || Array.isArray(address))
            throw new Error('Row address must contain a display index or row identity');
        const keys = Object.keys(address);
        if (keys.length !== 1 || (keys[0] !== 'displayIndex' && keys[0] !== 'rowId'))
            throw new Error('Row address requires exactly one display index or row identity');
        if (keys[0] === 'rowId') {
            if (typeof address.rowId !== 'string' || address.rowId.length === 0)
                throw new Error('Row address identity must be nonempty');
            if (!this.getIdentityModel().hasExplicitIdentity())
                throw new Error(
                    'Row identity addressing is not supported without an identity strategy',
                );
            return this.resolveRowId(address.rowId);
        }
        const index = address.displayIndex;
        if (!Number.isSafeInteger(index) || index === undefined || index < 0)
            throw new Error('Row address requires a non-negative safe display index');
        const hierarchy = this.getHierarchyView();
        return this.runValueProcessing(() => {
            const sourceIndex = hierarchy
                ? hierarchy.getSourceIndex(index)
                : this.rowModel.getSourceIndex(index);
            if (sourceIndex === undefined) return undefined;
            if (!allowUnavailable && this.rowModel.getSourceRow(sourceIndex) === undefined)
                return undefined;
            return index;
        });
    }

    /** Height invalidation can address known input outside the current display projection. */
    resolveHeightSourceAddress(
        address: Readonly<import('../types/layout').RowHeightAddress>,
    ): number | undefined {
        this.assertCanMutate();
        if (!address || typeof address !== 'object' || Array.isArray(address))
            throw new Error('Invalid height row address');
        if ('kind' in address && address.kind === 'source') {
            const keys = Object.keys(address);
            if (
                keys.length !== 3 ||
                keys.some((key) => !['kind', 'sourceIndex', 'dataEpoch'].includes(key)) ||
                !Number.isSafeInteger(address.sourceIndex) ||
                address.sourceIndex < 0 ||
                typeof address.dataEpoch !== 'string' ||
                !address.dataEpoch
            )
                throw new Error('Invalid epoch-qualified height address');
            const identity = this.getIdentityModel();
            if (identity.isStable())
                throw new Error('Stable height identity requires rowId, not source coordinates');
            if (!identity.isSourceCurrent() || address.dataEpoch !== identity.getDataEpoch())
                throw new Error('Stale height source epoch');
            return this.runValueProcessing(() =>
                address.sourceIndex < this.rowModel.getSourceRowCount()
                    ? address.sourceIndex
                    : undefined,
            );
        }
        if ('kind' in address && address.kind === 'node')
            throw new Error('Node height address requires an active hierarchy');
        const rank = this.resolveRowAddress(address, true);
        if ('rowId' in address && address.rowId !== undefined)
            return this.runValueProcessing(() =>
                this.getIdentityModel().getSourceIndexById(address.rowId!),
            );
        return rank === undefined ? undefined : this.rowModel.getSourceIndex(rank);
    }

    ensureRowVisible(
        address: Readonly<RowAddress>,
        alignment: ScrollAlignment = 'nearest',
    ): boolean {
        this.assertCanMutate();
        assertAlignment(alignment);
        const displayIndex = this.resolveRowAddress(address);
        return displayIndex !== undefined && this.requestVisibility({ displayIndex, alignment });
    }

    ensureColumnVisible(colId: string, alignment: ScrollAlignment = 'nearest'): boolean {
        this.assertCanMutate();
        assertAlignment(alignment);
        this.assertVisibleColumn(colId);
        return this.requestVisibility({ colId, alignment });
    }

    ensureCellVisible(
        cell: Readonly<CellAddress>,
        alignment: ScrollAlignment = 'nearest',
    ): boolean {
        this.assertCanMutate();
        assertAlignment(alignment);
        if (
            typeof cell !== 'object' ||
            cell === null ||
            Array.isArray(cell) ||
            Object.keys(cell).some((key) => key !== 'row' && key !== 'colId')
        )
            throw new Error('Cell address must contain only row and colId');
        this.assertVisibleColumn(cell.colId);
        const displayIndex = this.resolveRowAddress(cell.row);
        return (
            displayIndex !== undefined &&
            this.requestVisibility({ displayIndex, colId: cell.colId, alignment })
        );
    }

    private requestVisibility(request: Readonly<VisibilityRequest>): boolean {
        if (!this.hooks.ensureVisible) throw new Error('Grid visibility bridge is not configured');
        return this.hooks.ensureVisible(Object.freeze(request));
    }

    private assertVisibleColumn(colId: string): void {
        if (typeof colId !== 'string' || colId.length === 0)
            throw new Error('Visibility requires a nonempty column ID');
        const column = this.columnModel.getVisualColumnById(colId);
        if (!column || !column.isVisible) throw new Error(`Unknown or hidden column "${colId}"`);
    }

    getState(): Readonly<GridState> {
        const focus = this.getFocusPosition();
        return Object.freeze({
            ...this.stateModel.getSnapshot(),
            version: 5,
            ...phase8StateSnapshot(
                this.hooks.getDetailState?.(),
                focus?.kind === 'fullWidth' || focus?.kind === 'region' ? focus : null,
            ),
            pivot: this.pivotCommands.getState(),
            suspended: this.pivotCommands.getSuspended(),
            dormantColumns: this.pivotCommands.getDormantColumns(),
            ...(focus?.kind === 'pivotResult' ? { focus } : {}),
            ...(this.pinnedRowsController
                ? { pinnedTotals: this.pinnedRowsController.getSnapshot().totals }
                : {}),
            hierarchy:
                this.publishedRemoteHierarchyState ??
                this.hierarchyState?.getSnapshot() ??
                FLAT_HIERARCHY_STATE,
            columns: this.columnModel.getColumnState(),
            selection: this.getPivotView()
                ? this.getActiveSelectionState()
                : this.getSavedSelection(),
        });
    }

    getPinnedRowsSnapshot(): Readonly<PinnedRowsSnapshot<T>> | undefined {
        return this.pinnedRowsController?.getSnapshot();
    }

    getPinnedCellValue(address: PinnedRegionAddress, colId: string, raw: boolean): unknown {
        const rowAddress = snapshotPinnedRegionAddress(address);
        const rank = this.getPinnedRegionRank(rowAddress);
        const row =
            rank === undefined
                ? undefined
                : this.getPinnedRowsSnapshot()?.[rowAddress.region].rows[rank];
        const column = this.columnModel.getVisualColumnById(colId);
        if (!row || !column) return undefined;
        if (column.kind === 'selection') return '';
        if (row.kind === 'supplied') {
            if (column.kind === 'hierarchy') return '';
            const value = this.valueService.resolvePinnedCell(column, row.data, row.address, !raw);
            return raw ? value.value : value.formattedValue;
        }
        if (row.kind === 'pivotTotal')
            return this.getPivotView()?.getNodeCellValue(row.node, colId, raw);
        const view = this.getHierarchyView();
        const current = view
            ?.getPinnedTotals?.()
            ?.[
                rowAddress.region
            ].find((entry) => JSON.stringify(entry.address) === JSON.stringify(row.address));
        if (
            !current ||
            current.node.values !== row.node.values ||
            current.node.revision !== row.node.revision
        )
            return undefined;
        return view?.getPinnedTotalCellValue?.(row, colId, raw);
    }

    reconcilePinnedRegionFocus(): void {
        if (this.getFocusPosition()?.kind !== 'region') return;
        const previousState = this.getState();
        const count = this.captureDisplayedRowCount();
        const view = this.getHierarchyView() ?? undefined;
        const change = this.runDatasourceCallback(() =>
            this.prepareRegionFocusReconcile(
                this.columnModel.getLayoutSnapshot(),
                count,
                undefined,
                this.rowModel,
                view,
                this.getPivotView() ?? undefined,
            ),
        );
        if (!change) return;
        this.commitReconciledFocus(change);
        this.transactionVersion++;
        this.emitEvents(this.createInteractionEvents('api', null, change, previousState));
    }

    getPinnedRegionRank(
        address: PinnedRegionAddress,
        snapshot = this.getPinnedRowsSnapshot(),
        budget = this.hooks.getPinnedBudget?.(),
    ): number | undefined {
        const row = snapshotPinnedRegionAddress(address);
        if (!snapshot || !budget) return undefined;
        const region = snapshot[row.region];
        const key = pinnedRegionAddressKey(row);
        const rank = region.rows.findIndex((entry) => JSON.stringify(entry.address) === key);
        return rank >= 0 &&
            isPinnedRowReachable(
                region.geometry,
                rank,
                row.region === 'top' ? budget.topClip : budget.bottomClip,
            )
            ? rank
            : undefined;
    }

    getPinnedNavigationRegions():
        | Readonly<{ top: readonly PinnedRegionAddress[]; bottom: readonly PinnedRegionAddress[] }>
        | undefined {
        const snapshot = this.getPinnedRowsSnapshot();
        const budget = this.hooks.getPinnedBudget?.();
        if (!snapshot || !budget) return undefined;
        const rows = (region: PinnedRowRegion): readonly PinnedRegionAddress[] =>
            snapshot[region].rows
                .filter((_, rank) =>
                    isPinnedRowReachable(
                        snapshot[region].geometry,
                        rank,
                        region === 'top' ? budget.topClip : budget.bottomClip,
                    ),
                )
                .map((row) => row.address);
        return Object.freeze({
            top: Object.freeze(rows('top')),
            bottom: Object.freeze(rows('bottom')),
        });
    }

    setFocusedRegionCell(
        address: PinnedRegionAddress,
        colId: string,
        options: Readonly<FocusOptions> = {},
        source: GridEventSource = 'api',
    ): boolean {
        this.assertCanMutate();
        const row = snapshotPinnedRegionAddress(address);
        const normalized = normalizeFocusOptions(options);
        if (
            this.getPinnedRegionRank(row) === undefined ||
            !getReachableLeafIds(this.columnModel.getLayoutSnapshot()).includes(colId)
        )
            return false;
        return this.commitFocus({ kind: 'region', row, colId }, normalized, source);
    }

    ensureRegionCellVisible(address: PinnedRegionAddress, colId: string): boolean {
        this.assertCanMutate();
        const row = snapshotPinnedRegionAddress(address);
        if (
            this.getPinnedRegionRank(row) === undefined ||
            !getReachableLeafIds(this.columnModel.getLayoutSnapshot()).includes(colId)
        )
            return false;
        return this.requestVisibility({ colId, header: true, alignment: 'nearest' });
    }

    getPinnedRows(region: PinnedRowRegion): readonly Readonly<PinnedRow<T>>[] {
        if (region !== 'top' && region !== 'bottom')
            throw new Error('Pinned region must be top or bottom');
        return (
            this.pinnedRowsController?.getSnapshot()[region].supplied ?? EMPTY_PIN_PROJECTION.top
        );
    }

    setPinnedRows(region: PinnedRowRegion, rows: readonly Readonly<PinnedRow<T>>[]): void {
        this.assertCanMutate();
        if (region !== 'top' && region !== 'bottom')
            throw new Error('Pinned region must be top or bottom');
        const current = this.ensurePinnedRowsController().getSnapshot();
        this.changePinnedRows(
            region === 'top' ? rows : current.top.supplied,
            region === 'bottom' ? rows : current.bottom.supplied,
            current.totals,
        );
    }

    clearPinnedRows(source: GridEventSource = 'api'): void {
        this.assertCanMutate();
        if (!this.pinnedRowsController) return;
        this.changePinnedRows([], [], false, source);
    }

    setPinnedTotals(options: false | Readonly<PinnedTotalsOptions>): void {
        this.assertCanMutate();
        const current = this.ensurePinnedRowsController().getSnapshot();
        this.changePinnedRows(current.top.supplied, current.bottom.supplied, options);
    }

    private ensurePinnedRowsController(): GridPinnedRowsController<T> {
        return (this.pinnedRowsController ??= new GridPinnedRowsController(
            this.pinRowHeight,
            this.pinBounds,
        ));
    }

    private pinnedHierarchyOptions():
        | Pick<ClientHierarchyInput<T>, 'pinnedTotals' | 'pinnedSuppliedCounts'>
        | undefined {
        const snapshot = this.pinnedRowsController?.getSnapshot();
        if (!snapshot) return undefined;
        return {
            pinnedTotals: this.pendingPins?.totals ?? snapshot.totals,
            pinnedSuppliedCounts: {
                top: this.pendingPins?.top.length ?? snapshot.top.supplied.length,
                bottom: this.pendingPins?.bottom.length ?? snapshot.bottom.supplied.length,
            },
        };
    }

    preparePinnedRowsPresentation(
        hierarchy?: ClientHierarchy<T> | RemoteHierarchyView<T>,
        retainHeights = false,
        pivot = this.getPivotView(),
    ): PreparedPinnedRowsCommit<T> | undefined {
        const controller = this.pinnedRowsController;
        if (!controller) return undefined;
        if (retainHeights) return controller.prepareRetained();
        const before = controller.getSnapshot();
        const pending = this.pendingPins;
        const prepared = controller.prepare({
            top: pending?.top ?? before.top.supplied,
            bottom: pending?.bottom ?? before.bottom.supplied,
            totals: pending?.totals ?? before.totals,
            projection: hierarchy?.getPinnedTotals() ?? EMPTY_PIN_PROJECTION,
            ...(pivot ? { projection: pivot.getPinnedTotals(), suspendSupplied: true } : {}),
            getHeight: this.rowHeights?.getHeight,
        });
        return Object.freeze({
            ...prepared,
            accept: (): void => {
                prepared.accept();
                if (this.pendingPins === pending) this.pendingPins = undefined;
            },
        });
    }

    private changePinnedRows(
        top: readonly Readonly<PinnedRow<T>>[],
        bottom: readonly Readonly<PinnedRow<T>>[],
        totals: false | Readonly<PinnedTotalsOptions>,
        source: GridEventSource = 'api',
    ): void {
        const controller = this.ensurePinnedRowsController();
        const captured = this.runValueProcessing(() =>
            controller.prepare({ top, bottom, totals, projection: EMPTY_PIN_PROJECTION }),
        );
        const previousState = this.getState();
        this.pendingPins = {
            top: captured.snapshot.top.supplied,
            bottom: captured.snapshot.bottom.supplied,
            totals: captured.snapshot.totals,
        };
        try {
            if (this.getPivotView()) {
                this.commitPivotCommand(this.getPivotView()!.kernel.config, source);
                return;
            }
            const current = this.getHierarchyView();
            if (current instanceof ClientHierarchy) {
                const options = this.pinnedHierarchyOptions()!;
                const command = this.runValueProcessing(() =>
                    prepareGridHierarchyPinnedTotals(
                        current,
                        this.pendingPins!.totals,
                        options.pinnedSuppliedCounts!,
                    ),
                );
                this.commitHierarchyView(command, source);
            } else if (current instanceof RemoteHierarchyView) {
                const options = this.pinnedHierarchyOptions()!;
                const next = this.runValueProcessing(() =>
                    current.withPinnedTotals(
                        this.pendingPins!.totals,
                        options.pinnedSuppliedCounts,
                    ),
                );
                let consumed = false;
                const assertCanCommit = (): void => {
                    if (consumed) throw new Error('Pinned hierarchy candidate is consumed');
                    next.getIndex();
                };
                this.commitHierarchyView(
                    {
                        view: {
                            hierarchy: next,
                            index: next.getIndex(),
                            counts: next.getCounts(),
                            pagination: next.getPagination(),
                        },
                        assertCanCommit,
                        commit: (): RemoteHierarchyView<T> => {
                            assertCanCommit();
                            consumed = true;
                            return next;
                        },
                        dispose: (): void => {
                            consumed = true;
                        },
                    },
                    source,
                );
            } else {
                const state = this.stateModel.getCommittedState();
                // Supplied pins neither reorder rows nor change their data, so heights stay accepted.
                const presentation = this.preparePresentation(
                    state,
                    null,
                    this.captureDisplayedRowCount(),
                    undefined,
                    undefined,
                    undefined,
                    undefined,
                    undefined,
                    undefined,
                    undefined,
                    undefined,
                    { heightUnchanged: true },
                );
                if (presentation.pinnedRows?.snapshot === presentation.pinnedRows?.previous) return;
                const focus = this.prepareRegionFocusReconcile(
                    presentation.layout,
                    presentation.rowCount,
                    presentation,
                );
                presentation.pinnedRows?.assertCanCommit();
                if (focus) this.focusModel.assertCanCommit(focus);
                this.commitReconciledFocus(focus);
                this.finishMutation({
                    source,
                    state,
                    previousState,
                    rowMutation: false,
                    presentation,
                    focus,
                });
            }
        } finally {
            this.pendingPins = undefined;
        }
    }

    applyColumnState(state: Readonly<ColumnState>, source: GridEventSource): void {
        this.applyStatePatch({ version: 2, columns: state }, source);
    }

    applyColumnStatePatch(patch: Readonly<ColumnStatePatch>, source: GridEventSource): void {
        this.assertCanMutate();
        const previousState = this.getState();
        const hierarchyCounts = this.getHierarchyView()?.getCounts();
        const count = this.captureDisplayedRowCount();
        const columns = this.columnModel.prepareColumnState(
            patch,
            this.captureColumnContext(count),
        );
        if (!columns || columns.state === previousState.columns) return;
        const pending = this.prepareInteractionSource(source, columns.layout);
        const presentation = this.preparePresentation(
            this.stateModel.getCommittedState(),
            columns,
            count,
            hierarchyCounts?.visibleNodes,
            this.rowModel,
            hierarchyCounts?.eligibleRows,
            hierarchyCounts ? hierarchyCounts.sourceRows : undefined,
            undefined,
            undefined,
            this.getClientHierarchy() ?? undefined,
            undefined,
            // Column state never changes row order, membership or height callback inputs.
            { heightUnchanged: true },
        );
        const focus = pending
            ? pending.focus
            : this.prepareFocusReconcile(
                  this.rowModel,
                  this.getIdentityModel(),
                  columns.layout,
                  count,
                  source,
                  undefined,
                  undefined,
                  presentation,
              );
        const contentSelection = presentation.fullWidth
            ? this.runValueProcessing(() =>
                  this.prepareContentSelection(
                      pending?.selection ?? null,
                      presentation,
                      pending?.identity ?? this.getIdentityModel(),
                      pending?.model ?? this.selectionModel,
                  ),
              )
            : (pending?.selection ?? null);
        const selection = this.prepareSpanSelection(
            presentation,
            source,
            contentSelection,
            pending?.model ?? this.selectionModel,
        );
        pending?.assertCanCommit();
        this.columnModel.assertCanCommit(columns);
        if (selection) (pending?.model ?? this.selectionModel)!.assertCanCommit(selection);
        if (focus) this.focusModel.assertCanCommit(focus);
        if (pending) {
            this.acceptInteractionSource(pending);
        }
        if (selection) this.selectionModel!.commitPrepared(selection);
        if (pending || selection) this.retainSelectedIdentities();
        this.columnModel.commitPrepared(columns);
        this.commitReconciledFocus(focus);
        this.finishMutation({
            source,
            state: this.stateModel.getCommittedState(),
            change: null,
            columns,
            previousState,
            rowMutation: false,
            presentation,
            selection,
            focus,
        });
    }

    resetColumnState(source: GridEventSource): void {
        this.assertCanMutate();
        const columns = this.columnModel.prepareReset(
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
        this.assertCanMutate();
        const column = this.columnModel.getVisualColumnById(colId);
        if (!column) throw new Error(`Unknown column "${colId}"`);
        if (!column.isMovable) throw new Error(`Column "${colId}" is not movable`);
        this.applyColumnStatePatch(
            getMovedColumnPatch(this.columnModel.getColumnState(), colId, targetIndex),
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
        this.assertCanMutate();
        const context = this.captureColumnContext(this.captureDisplayedRowCount());
        if (!context.isMeasurable && ids?.length !== 0)
            throw new Error('Column fit requires a measurable viewport');
        const layout =
            this.columnModel.prepareReflow(context)?.layout ?? this.columnModel.getLayoutSnapshot();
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
        this.assertCanMutate();
        const targets = this.validateSizingIds(ids);
        if (targets.length === 0) return;
        const measure = this.hooks.measureColumnWidths;
        if (!measure) throw new Error('Column autosize requires a grid measurement owner');
        let widths: readonly number[];
        try {
            widths = this.runValueProcessing(() => measure(ids));
        } catch (error) {
            if (error instanceof GridValueError) this.emitValueError(error, source);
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
            const column = this.columnModel.getVisualColumnById(id);
            if (!column) throw new Error(`Unknown column "${id}"`);
            if (column.kind === 'selection') throw new Error('Selection column cannot be sized');
            if (seen.has(id)) throw new Error(`Duplicate column "${id}"`);
            seen.add(id);
            return column;
        });
    }

    private captureDisplayedRowCount(): number {
        const pivot = this.pivotCommands.getView();
        if (pivot) return pivot.getCounts().pageRows;
        if (this.rowModel instanceof RemoteRowModel && this.rowModel.getHierarchyStore())
            return this.rowModel.getDisplayedRowCount();
        if (this.hierarchy) return this.hierarchy.getCounts().pageNodes;
        return this.runValueProcessing(() => this.rowModel.getDisplayedRowCount());
    }

    getRowModel(): OwnedRowModel<T> {
        return this.rowModel;
    }

    getPivotView(): PivotResultView | null {
        return this.pivotCommands.getView();
    }
    completePivotPresentation(): void {
        this.pivotCommands.completePresentation();
    }
    getPivotState(): Readonly<PivotState> {
        return this.pivotCommands.getState();
    }
    getDisplayedPivotNode(index: number): Readonly<PivotResultNode> | undefined {
        return this.getPivotView()?.getDisplayedRowNode(index);
    }
    getPivotCounts(): Readonly<PivotCounts> | null {
        return this.getPivotView()?.getClientCounts() ?? null;
    }

    preparePivotRowGeometry(view: PivotResultView, revision = 0): RowHeightIndex | null {
        const heights = this.rowHeights;
        if (!heights?.getHeight || view.isRemote()) return null;
        let geometry = new RowHeightIndex(
            view.getCounts().pageRows,
            this.pinRowHeight,
            heights.minHeight,
            heights.maxHeight,
            null,
            revision,
        );
        for (let index = 0; index < geometry.dataCount; index++) {
            const node = view.getDisplayedRowNode(index)!;
            const height = this.runValueProcessing(() =>
                heights.getHeight!({ kind: 'synthetic', address: node.address, node }),
            );
            if (height !== undefined) geometry = geometry.withHeight(index, height);
        }
        return geometry;
    }

    getServerPivotCounts(): Readonly<ServerPivotCounts> | null {
        return this.getPivotView()?.getServerCounts() ?? null;
    }
    getPivotRequestState(): Readonly<PivotRequestState> {
        return this.remotePivot.getRequestState();
    }
    setPivotColumnLimit(limit: number): boolean {
        this.assertCanMutate(true);
        return this.pivotCommands.setColumnLimit(limit);
    }

    private pivotCellAt(
        index: number,
        colId: string,
    ): Readonly<PivotResultCellAddress> | undefined {
        const view = this.getPivotView();
        const row = view?.getRowAddress(index);
        return row && this.columnModel.getVisualColumnById(colId)?.isVisible
            ? Object.freeze({
                  row,
                  column: Object.freeze({
                      kind: 'pivotColumn',
                      schemaKey: view!.kernel.schema.schemaKey,
                      colId,
                  }),
              })
            : undefined;
    }
    setFocusedPivotCell(
        cell: Readonly<PivotResultCellAddress> | null,
        options: Readonly<FocusOptions> = {},
        source: GridEventSource = 'api',
    ): boolean {
        this.assertCanMutate();
        const view = this.getPivotView();
        if (!view) return false;
        if (
            cell &&
            (cell.column.schemaKey !== view.kernel.schema.schemaKey ||
                cell.column.kind !== 'pivotColumn' ||
                view.getDisplayIndex(cell.row) === undefined ||
                !this.columnModel.getVisualColumnById(cell.column.colId)?.isVisible)
        )
            return false;
        return this.commitFocus(
            cell ? { kind: 'pivotResult', cell } : null,
            normalizeFocusOptions(options),
            source,
        );
    }
    ensurePivotCellVisible(cell: Readonly<PivotResultCellAddress>): boolean {
        const view = this.getPivotView();
        const index = view?.getDisplayIndex(cell.row);
        return (
            view !== null &&
            cell.column.schemaKey === view.kernel.schema.schemaKey &&
            index !== undefined &&
            this.columnModel.getVisualColumnById(cell.column.colId)?.isVisible === true &&
            this.requestVisibility({
                displayIndex: index,
                colId: cell.column.colId,
                alignment: 'nearest',
            })
        );
    }
    setPivotCellRange(
        anchor: Readonly<PivotResultCellAddress>,
        focus: Readonly<PivotResultCellAddress>,
        add = false,
        source: GridEventSource = 'api',
    ): boolean {
        this.assertCanMutate();
        if (this.cellSelection === false) throw new Error('Cell selection is disabled');
        const view = this.getPivotView();
        if (
            !view ||
            anchor.column.schemaKey !== view.kernel.schema.schemaKey ||
            focus.column.schemaKey !== view.kernel.schema.schemaKey
        )
            return false;
        const first = view.getDisplayIndex(anchor.row),
            last = view.getDisplayIndex(focus.row);
        const columns = getReachableLeafIds(this.columnModel.getLayoutSnapshot());
        const a = columns.indexOf(anchor.column.colId),
            b = columns.indexOf(focus.column.colId);
        if (first === undefined || last === undefined || a < 0 || b < 0) return false;
        const rows: Readonly<PivotResultRowAddress>[] = [];
        for (let rank = Math.min(first, last); rank <= Math.max(first, last); rank++) {
            const row = view.getRowAddress(rank);
            if (!row) return false;
            rows.push(row);
        }
        const cols = columns.slice(Math.min(a, b), Math.max(a, b) + 1).map((colId) =>
            Object.freeze({
                kind: 'pivotColumn' as const,
                schemaKey: view.kernel.schema.schemaKey,
                colId,
            }),
        );
        const current = this.getActiveSelectionState();
        const ranges = add && current.version === 3 ? current.ranges : [];
        const serial = this.rangeSerial + 1;
        const state: Readonly<SelectionStateV3> = {
            version: 3,
            ranges: [...ranges, { rangeId: `pivot:${serial}`, rows, columns: cols, anchor, focus }],
        };
        const accepted = this.commitPivotInteraction(
            state,
            { kind: 'pivotResult', cell: focus },
            source,
        );
        if (accepted) this.rangeSerial = serial;
        return accepted;
    }
    private commitPivotInteraction(
        selection: Readonly<SelectionStateV3>,
        focus: Readonly<FocusPosition> | undefined,
        source: GridEventSource,
    ): boolean {
        const model = this.selectionModel;
        if (!model) throw new Error('Cell selection is disabled');
        const next = model.prepareResultSelection(selection);
        const nextFocus = focus === undefined ? null : this.focusModel.prepareFocus(focus);
        if (!next && !nextFocus) return false;
        if (next) model.assertResultCanCommit(next);
        if (nextFocus) this.focusModel.assertCanCommit(nextFocus);
        const previousState = this.getState();
        if (next) model.commitResultSelection(next);
        if (nextFocus) {
            this.focusModel.commitPrepared(nextFocus);
            this.stampFocusProjection(nextFocus.focus);
        }
        if (source === 'ui' && this.hooks.focusDom) this.runDomFocus(this.hooks.focusDom);
        this.finishMutation({
            source,
            previousState,
            state: this.stateModel.getCommittedState(),
            rowMutation: false,
            resultSelection: next,
            focus: nextFocus,
        });
        return true;
    }
    applyPivotSelectionState(state: Readonly<SelectionStateV3>): void {
        this.assertCanMutate();
        const view = this.getPivotView();
        if (!view) throw new Error('Result selection requires an enabled pivot');
        const normalized = normalizeResultSelectionState(state, true);
        const columns = getReachableLeafIds(this.columnModel.getLayoutSnapshot());
        for (const range of normalized.ranges)
            if (
                range.rows.some((row) => view.getDisplayIndex(row) === undefined) ||
                range.columns.some(
                    (column) =>
                        column.schemaKey !== view.kernel.schema.schemaKey ||
                        !columns.includes(column.colId),
                )
            )
                throw new Error('Result selection contains an unavailable row or column');
        this.commitPivotInteraction(normalized, undefined, 'api');
    }
    navigatePivot(
        target: Readonly<NavigationTarget>,
        extend: boolean,
        ensureVisible = true,
    ): boolean {
        const options = { focusDom: false, ensureVisible };
        if (target?.kind === 'header') return this.setFocusedHeader(target.colId, options, 'ui');
        if (target?.kind === 'region')
            return !extend && this.setFocusedRegionCell(target.row, target.colId, options, 'ui');
        if (!target) return this.setFocusedPivotCell(null, options, 'ui');
        const cell = this.pivotCellAt(target.displayIndex, target.colId);
        return cell
            ? extend
                ? this.selectCellFromUi(target.displayIndex, target.colId, 'extend')
                : this.setFocusedPivotCell(cell, options, 'ui')
            : false;
    }
    setPivotGroupExpanded(
        row: Readonly<PivotResultRowAddress>,
        expanded: boolean,
        source: GridEventSource = 'api',
    ): boolean {
        this.assertCanMutate();
        const view = this.getPivotView(),
            node = view?.getNode(row);
        if (
            !view ||
            !node ||
            node.address.key.totalKind !== 'none' ||
            (!node.childCount.count && node.childCount.kind !== 'estimated') ||
            node.expanded === expanded
        )
            return false;
        const overrides = [
            ...view.expansion.overrides.filter(
                (item) => JSON.stringify(item.groupPath) !== JSON.stringify(row.key.groupPath),
            ),
            { groupPath: row.key.groupPath, expanded },
        ];
        if (view.isRemote() && this.getPivotRequestState().status !== 'idle')
            this.cancelServerPivot();
        return this.commitPivotCommand(
            view.kernel.config,
            source,
            undefined,
            undefined,
            undefined,
            { ...view.expansion, overrides },
        );
    }
    getPivotClipboardText(raw: boolean, maxCells: number, maxTextLength: number): string | null {
        const view = this.getPivotView();
        if (!view) return null;
        const focus = this.getFocusPosition();
        if (focus?.kind === 'region') {
            const value = this.getPinnedCellValue(focus.row, focus.colId, raw);
            if (value === undefined) throw new Error('Cannot copy unavailable pivot total cells');
            return encodeTsv([[value == null ? '' : String(value)]], maxCells, maxTextLength);
        }
        const state = this.getActiveSelectionState();
        const ranges = state.version === 3 ? state.ranges : [];
        const read = (rank: number, colId: string): unknown => {
            if (view.isRemote() && view.getCellValue(rank, colId, true) === undefined)
                throw new Error('Cannot copy unavailable server pivot cells');
            return view.getCellValue(rank, colId, raw);
        };
        if (!ranges.length) {
            if (focus?.kind !== 'pivotResult') return null;
            const rank = view.getDisplayIndex(focus.cell.row);
            const value = rank === undefined ? undefined : read(rank, focus.cell.column.colId);
            return rank === undefined
                ? null
                : encodeTsv([[value == null ? '' : String(value)]], maxCells, maxTextLength);
        }
        const rangesByRank = new Map<number, ReadonlySet<string>[]>(),
            colIds = new Set<string>();
        for (const range of ranges) {
            const rangeColumns = new Set<string>();
            for (const column of range.columns) {
                rangeColumns.add(column.colId);
                colIds.add(column.colId);
            }
            for (const row of range.rows) {
                const rank = view.getDisplayIndex(row);
                if (rank === undefined) {
                    if (view.isRemote()) throw new Error('Cannot copy unloaded server pivot rows');
                    continue;
                }
                const rowRanges = rangesByRank.get(rank);
                if (rowRanges) rowRanges.push(rangeColumns);
                else rangesByRank.set(rank, [rangeColumns]);
            }
        }
        const columns = getReachableLeafIds(this.columnModel.getLayoutSnapshot()).filter((id) =>
            colIds.has(id),
        );
        if (rangesByRank.size * columns.length > maxCells)
            throw new RangeError('Clipboard cell limit exceeded');
        const rows = [...rangesByRank].sort(([a], [b]) => a - b);
        return encodeTsv(
            rows.map(([rank, rowRanges]) =>
                columns.map((colId) => {
                    const value = rowRanges.some((rangeColumns) => rangeColumns.has(colId))
                        ? read(rank, colId)
                        : '';
                    return value == null ? '' : String(value);
                }),
            ),
            maxCells,
            maxTextLength,
        );
    }

    setPivot(options: false | Readonly<PivotOptions>): void {
        this.assertCanMutate();
        if (this.rowModel instanceof RemoteRowModel && this.rowModel.kind === 'serverSide') {
            if (options === false && !this.getPivotView()) this.cancelServerPivot();
            else this.requestServerPivot(options, 'setPivot', 'api');
            return;
        }
        if (!(this.rowModel instanceof ClientSideRowModel))
            throw new Error('Pivot requires client source rows');
        if (options !== false && this.hierarchyRuntime?.mode === 'tree')
            throw new Error('Pivot is incompatible with treeData');
        if (options === false && !this.getPivotView()) return;
        this.commitPivotCommand(options, 'api');
    }

    private cancelServerPivot(): void {
        const rows = this.rowModel;
        this.runDatasourceCallback(() => {
            this.remotePivot.cancel();
            if (rows instanceof RemoteRowModel) rows.releasePendingPivotDatasource();
        });
    }

    private requestServerPivot(
        options: false | Readonly<PivotOptions>,
        operation: 'setPivot' | 'refresh' | 'restore',
        source: GridEventSource,
        patch?: Readonly<import('../types').LegacyGridStatePatch>,
        restore?: ReturnType<typeof splitGridStateInput>,
        context?: Readonly<{ value: unknown }>,
        replacement?: RemoteDatasource<T>,
    ): void {
        const rows = this.rowModel;
        if (
            !(rows instanceof RemoteRowModel) ||
            rows.kind !== 'serverSide' ||
            this.hierarchyRuntime?.mode === 'tree' ||
            restore?.hierarchy?.mode === 'tree'
        )
            throw new Error('Server pivot requires non-tree serverSide rows');
        const config = options === false ? false : normalizeServerPivot(options, this.columnModel);
        const current = this.stateModel.getCommittedState();
        const view = this.getPivotView();
        const sameSchema = config && view?.kernel.schema.schemaKey === getPivotSchemaKey(config);
        const sort = config
            ? (patch?.sort ?? (sameSchema ? current.sort : []))
            : (patch?.sort ?? this.pivotCommands.getSuspended()?.sort ?? current.sort);
        const requested: Readonly<LegacyGridState> = { ...current, ...patch, version: 1, sort };
        const prepared = this.stateModel.preparePatch(requested, (id) => {
            if (!config) return this.columnModel.hasColumn(id);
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
        const restored = this.runValueProcessing(() =>
            prepareHierarchyRestore(
                hierarchy,
                {
                    columns: this.columnModel,
                    identity: this.identityConfig,
                    rowMode: 'serverSide',
                    runtime: this.hierarchyRuntime,
                    getBranchStatus: () => 'unknown',
                },
                this.hierarchyAdapters,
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

    private startServerPivotIntent(
        rows: RemoteRowModel<T>,
        operation: 'setPivot' | 'refresh' | 'restore',
        intent: Readonly<ServerPivotIntent<T>>,
    ): void {
        const dataEpoch = this.getIdentityModel().getDataEpoch();
        this.runDatasourceCallback(() =>
            this.remotePivot.start(operation, intent.options, intent, (retryGeneration) =>
                rows.preparePivotGeneration(
                    intent.options,
                    intent.processing,
                    intent.expansion,
                    dataEpoch,
                    this.pivotCommands.getRuntime().pivotColumnLimit,
                    () => this.hooks.scheduleRender(),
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
            this.pivotCommands.getRuntime().pivotColumnLimit,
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

    private commitServerPivot(
        intent: Readonly<ServerPivotIntent<T>>,
        generation?: Readonly<RemotePivotGeneration<T>>,
        dataUpdate = false,
    ): boolean {
        const rows = this.rowModel;
        if (!(rows instanceof RemoteRowModel)) return false;
        const pending = generation?.prepare();
        const store = generation ? generation.pivot : rows.getPivotStore();
        const { processing, restore, options, source, sourceHierarchy } = intent;
        const expansion =
            store && JSON.stringify(intent.expansion) !== JSON.stringify(store.getExpansion())
                ? store.prepareExpansion(intent.expansion)
                : undefined;
        const previousState = this.getState();
        const previousView = this.getPivotView();
        const commandVersion = this.transactionVersion;
        const previousPins = this.pendingPins;
        if (restore?.pinnedTotals !== undefined) {
            const snapshot = this.ensurePinnedRowsController().getSnapshot();
            this.pendingPins = {
                top: snapshot.top.supplied,
                bottom: snapshot.bottom.supplied,
                totals: restore.pinnedTotals,
            };
        }
        const identity = this.getIdentityModel();
        const nextIdentity = generation ? this.prepareIdentity(rows) : null;
        const previousHierarchyState = this.hierarchyState;
        const suspended = this.pivotCommands.getSuspended();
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
                ? this.columnModel.preparePivotSourceColumns(
                      sourceHierarchy.runtime?.autoColumn ?? null,
                      options === false ? restore?.columns : restore?.suspended?.columns,
                  )
                : undefined;
            transition = this.runValueProcessing(() =>
                this.pivotCommands.prepare({
                    options,
                    processing,
                    rows,
                    dataEpoch: identity.getDataEpoch(),
                    columns: this.columnModel,
                    values: this.valueService,
                    captureSource: () => this.captureSuspendedSource(),
                    captureLayout: (count) => this.captureColumnContext(count),
                    rowHeight: this.pinRowHeight,
                    runCallback: (work) => this.runDatasourceCallback(work),
                    assertCurrent: () => {
                        if (this.transactionVersion !== commandVersion || this.rowModel !== rows)
                            throw new Error('Stale server pivot command');
                        pending?.assertCanCommit();
                    },
                    expansion: intent.expansion,
                    restoreColumns: restore?.columns,
                    restorePivot: restore?.pivot,
                    suspended: restore?.suspended,
                    dormantColumns: restore?.dormantColumns,
                    pinnedTotals:
                        this.pendingPins?.totals ??
                        this.pinnedRowsController?.getSnapshot().totals ??
                        false,
                    remote: remote ?? undefined,
                    sourceRowCount: pending?.rowCount,
                    sourceColumns,
                }),
            );
            const { nextView: view, columns } = transition;
            const spanScope = this.spanCommands?.hasDeclarations
                ? previousView
                    ? this.remoteSpanScope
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
            const change = this.stateModel.preparePatch({ ...processing, pagination }, (id) =>
                view
                    ? view.kernel.schema.columns.some((column) => column.colId === id)
                    : this.columnModel.hasColumn(id),
            );
            const state = change?.state ?? this.stateModel.getCommittedState();
            const runtime = sourceHierarchy ? sourceHierarchy.runtime : this.hierarchyRuntime;
            const hierarchy =
                !view && pending?.hierarchyStore && runtime
                    ? this.runValueProcessing(
                          () =>
                              new RemoteHierarchyView({
                                  model: rows,
                                  configuration: pending,
                                  ...(sameSpanSource ? { identity: nextIdentity ?? identity } : {}),
                                  autoColumnId: runtime.autoColumn.colId,
                                  aggregateFormatter: runtime.aggregateFormatter,
                                  ...this.pinnedHierarchyOptions(),
                              }),
                      )
                    : null;
            const presentation = view
                ? this.preparePivotPresentation(view, state, columns, {
                      rows,
                      identity,
                      details: restore?.details,
                      spanSourceEpoch: sameSpanSource
                          ? this.spanCommands?.sourceEpoch
                          : nextIdentity?.getDataEpoch(),
                  })
                : this.preparePresentation(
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
                restore?.focus === undefined ? this.getFocusPosition() : restore.focus;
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
            const focus = dataUpdate ? null : this.focusModel.prepareFocus(target);
            const previousSelection = this.selectionModel?.getResultSnapshot();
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
                                  (this.rowSelection !== false &&
                                      this.rowSelection.retainHiddenSelection))
                              ? [{ rowId, sourceIndex: position.sourceIndex }]
                              : [];
                      })
                    : [];
            const sourceSelectionChange =
                sourceSelection &&
                this.selectionModel?.prepareSelection(
                    priorRows,
                    [],
                    nextIdentity?.getSelectionIdentity(),
                );
            const selection = dataUpdate
                ? null
                : this.selectionModel?.prepareResultSelection(
                      view ? { version: 3, ranges: retainedRanges } : null,
                      sourceSelectionChange,
                  );
            transition.assertCanCommit();
            expansion?.assertCanCommit();
            if (change) this.stateModel.assertCanCommit(change);
            if (focus) this.focusModel.assertCanCommit(focus);
            if (selection) this.selectionModel!.assertResultCanCommit(selection);
            presentation.pinnedRows?.assertCanCommit();
            presentation.preparedDetail?.assertCanCommit();
            const retainedHierarchy = sourceHierarchy
                ? sourceHierarchy.state
                : this.publishedRemoteHierarchyState;
            transition.accept();
            if (pending) this.runDatasourceCallback(pending.commit);
            expansion?.commit();
            accepted = true;
            if (generation) this.remotePivot.accept(generation);
            if (change) this.stateModel.commitPrepared(change);
            if (columns) this.columnModel.commitPrepared(columns);
            if (view && generation) {
                this.hierarchy = null;
                this.hierarchyState = retainedHierarchy
                    ? new HierarchyStateModel(retainedHierarchy)
                    : null;
                this.publishedRemoteHierarchyState = retainedHierarchy;
            } else if (generation) {
                this.hierarchy =
                    rows.getHierarchyStore() && runtime
                        ? new RemoteHierarchyView({
                              model: rows,
                              identity: nextIdentity!,
                              autoColumnId: runtime.autoColumn.colId,
                              aggregateFormatter: runtime.aggregateFormatter,
                              ...this.pinnedHierarchyOptions(),
                          })
                        : null;
                if (!this.hierarchy) this.hierarchyState = null;
                this.acceptRemoteHierarchyOwner();
            }
            if (sourceHierarchy) this.hierarchyRuntime = sourceHierarchy.runtime ?? undefined;
            if (generation && previousHierarchyState !== this.hierarchyState)
                previousHierarchyState?.destroy();
            if (generation) {
                this.clearRemoteReadView();
                this.commitIdentity(nextIdentity!);
            }
            if (selection) this.selectionModel!.commitResultSelection(selection);
            this.commitReconciledFocus(focus);
            if (!dataUpdate) this.cellAnchor = null;
            this.pivotCommands.retire(previousView);
            if (generation?.releasePreviousSource)
                this.runDatasourceCallback(generation.releasePreviousSource);
            this.remoteSpanScope = view && sameSpanSource ? spanScope : undefined;
            this.finishMutation({
                source,
                state,
                change,
                columns,
                previousState,
                rowMutation: !dataUpdate,
                presentation,
                resultSelection: selection,
                focus,
                resetScrollTop: !!generation || change?.paginationChanged === true,
            });
            return true;
        } finally {
            this.pendingPins = previousPins;
            if (!accepted) {
                transition?.dispose();
                nextIdentity?.destroy();
            }
        }
    }

    private captureSuspendedSource(): Readonly<SuspendedGridViewState> {
        const focus = this.getFocusPosition();
        let saved: Readonly<SourceViewFocusPosition> = null;
        if (focus?.kind === 'header' || focus?.kind === 'fullWidth') saved = focus;
        else if (focus?.kind === 'cell') {
            const sourceIndex =
                this.hierarchy?.getSourceIndex(focus.displayIndex) ??
                this.rowModel.getSourceIndex(focus.displayIndex);
            const row =
                focus.node ??
                (focus.rowId !== null
                    ? { rowId: focus.rowId }
                    : sourceIndex === undefined
                      ? undefined
                      : {
                            kind: 'source' as const,
                            sourceIndex,
                            dataEpoch: this.getIdentityModel().getDataEpoch(),
                        });
            if (row) saved = Object.freeze({ kind: 'cell', row, colId: focus.colId });
        }
        return Object.freeze({
            columns: this.columnModel.getColumnState(),
            selection: this.getSelectionState(),
            sort: this.stateModel.getCommittedState().sort,
            focus: saved,
        });
    }

    private commitPivotCommand(
        options: false | Readonly<PivotOptions>,
        source: GridEventSource,
        processingPatch?: Readonly<import('../types').LegacyGridStatePatch>,
        mutation?: Readonly<HierarchySourceCommit<T>>,
        restoreColumns?: Readonly<ColumnState>,
        expansion?: Readonly<PivotExpansionState>,
        restore?: ReturnType<typeof splitGridStateInput>,
        initializing = false,
    ): boolean {
        const rows = mutation?.candidate.rowModel ?? this.rowModel;
        if (rows instanceof RemoteRowModel && rows.getPivotStore()) {
            if (mutation || options === false)
                throw new Error('Server pivot requires a staged generation for this command');
            return this.commitServerPivot({
                source,
                options: rows.getPivotStore()!.getConfig(),
                processing: {
                    ...this.stateModel.getCommittedState(),
                    ...processingPatch,
                    version: 1,
                },
                expansion: normalizePivotExpansion(expansion ?? this.getPivotView()?.expansion),
                restore,
            });
        }
        if (!(rows instanceof ClientSideRowModel))
            throw new Error('Pivot requires client source rows');
        const identity = mutation?.candidate.identity ?? this.getIdentityModel();
        const previousState = this.getState();
        const previousView = this.getPivotView();
        const suspended = this.pivotCommands.getSuspended();
        const baseVersion = this.transactionVersion;
        const baseRows = this.rowModel;
        const current = this.stateModel.getCommittedState();
        const requested = {
            ...current,
            ...processingPatch,
            version: 1 as const,
            sort:
                options === false
                    ? (suspended?.sort ?? current.sort)
                    : restore
                      ? (processingPatch?.sort ?? current.sort)
                      : previousView
                        ? (processingPatch?.sort ?? current.sort)
                        : [],
        };
        let change = this.stateModel.preparePatch(requested, (id) =>
            restore
                ? true
                : options === false
                  ? this.columnModel.hasColumn(id)
                  : previousView?.kernel.schema.columns.some((column) => column.colId === id) ===
                    true,
        );
        let transition: ReturnType<GridPivotCommands<T>['prepare']> | undefined;
        let hierarchyCommand: Readonly<PreparedGridHierarchy<T>> | undefined;
        let sourceRuntime = this.hierarchyRuntime;
        let sourceHierarchyState = this.hierarchyState;
        let accepted = false;
        try {
            if (restore?.hierarchy !== undefined) {
                if (restore.hierarchy.mode === 'flat') {
                    sourceRuntime = undefined;
                    sourceHierarchyState = null;
                } else {
                    const restored = this.runValueProcessing(() =>
                        prepareHierarchyRestore(
                            restore.hierarchy!,
                            {
                                columns: this.columnModel,
                                identity: this.identityConfig,
                                rowMode: 'client',
                                runtime: sourceRuntime,
                                getBranchStatus: () => 'present',
                            },
                            this.hierarchyAdapters,
                        ),
                    );
                    if (options !== false && restored.runtime.mode === 'tree')
                        throw new Error('Pivot is incompatible with treeData');
                    sourceRuntime = restored.runtime;
                    sourceHierarchyState = new HierarchyStateModel(restored.state);
                }
            }
            let retainedSuspended = restore?.suspended;
            if (retainedSuspended === undefined && mutation && suspended) {
                const selection = this.prunePivotSourceSelection(
                    suspended.selection,
                    rows,
                    identity,
                );
                let focus = suspended.focus;
                if (focus?.kind === 'cell' || focus?.kind === 'fullWidth') {
                    const row = focus.row;
                    const present =
                        'rowId' in row
                            ? typeof row.rowId === 'string' &&
                              identity.getSourceIndexById(row.rowId) !== undefined
                            : row.kind === 'source'
                              ? row.dataEpoch === identity.getDataEpoch() &&
                                row.sourceIndex < rows.getSourceRowCount()
                              : row.key.kind !== 'data' ||
                                (row.key.dataIdentity.kind === 'stable'
                                    ? identity.getSourceIndexById(row.key.dataIdentity.rowId) !==
                                      undefined
                                    : row.key.dataIdentity.dataEpoch === identity.getDataEpoch() &&
                                      row.key.dataIdentity.sourceIndex < rows.getSourceRowCount());
                    if (!present) focus = null;
                }
                retainedSuspended =
                    JSON.stringify(selection) === JSON.stringify(suspended.selection) &&
                    focus === suspended.focus
                        ? suspended
                        : Object.freeze({ ...suspended, selection, focus });
            }
            const sourceColumns =
                restore?.hierarchy === undefined
                    ? undefined
                    : this.columnModel.preparePivotSourceColumns(
                          sourceRuntime?.autoColumn ?? null,
                          options === false ? restoreColumns : restore?.suspended?.columns,
                      );
            transition = this.runValueProcessing(() =>
                this.pivotCommands.prepare({
                    options,
                    rows,
                    dataEpoch: identity.getDataEpoch(),
                    columns: this.columnModel,
                    values: this.valueService,
                    processing: change?.state ?? requested,
                    captureSource: () => this.captureSuspendedSource(),
                    captureLayout: (count) => this.captureColumnContext(count),
                    rowHeight: this.pinRowHeight,
                    runCallback: <R>(work: () => R): R => this.runDatasourceCallback(work),
                    assertCurrent: (): void => {
                        if (this.transactionVersion !== baseVersion || this.rowModel !== baseRows)
                            throw new Error('Stale pivot command context');
                    },
                    restoreColumns,
                    expansion,
                    restorePivot: restore?.pivot,
                    sourceColumns,
                    suspended: retainedSuspended,
                    dormantColumns: restore?.dormantColumns,
                    pinnedTotals:
                        this.pendingPins?.totals ??
                        this.pinnedRowsController?.getSnapshot().totals ??
                        false,
                    rebuild: mutation !== undefined || change?.filterChanged === true,
                }),
            );
            const view = transition.nextView;
            let sourceView: Readonly<ClientDataResult> | undefined;
            if (
                !view ||
                mutation ||
                change?.filterChanged ||
                restore?.hierarchy !== undefined ||
                (sourceRuntime && !this.hierarchy)
            ) {
                const processing = {
                    ...(change?.state ?? requested),
                    sort: view ? (suspended?.sort ?? []) : requested.sort,
                };
                if (sourceRuntime && sourceHierarchyState) {
                    const previous =
                        this.hierarchy instanceof ClientHierarchy ? this.hierarchy : undefined;
                    const authored = sourceHierarchyState.getSnapshot();
                    if (authored.mode === 'flat')
                        throw new Error('Suspended hierarchy requires its source state');
                    hierarchyCommand = this.runValueProcessing(() =>
                        prepareGridHierarchy(
                            {
                                rowModel: rows,
                                identity,
                                columnModel: this.columnModel,
                                valueService: this.valueService,
                                runtime: sourceRuntime!,
                                state: authored,
                                processing,
                                rowHeights: this.rowHeights,
                                ...this.pinnedHierarchyOptions(),
                            },
                            sourceHierarchyState!,
                            previous,
                        ),
                    );
                } else sourceView = this.createClientView(rows, processing, source);
            }
            const pagination =
                view?.pagination ?? hierarchyCommand?.view.pagination ?? sourceView!.pagination;
            const sort = view?.sort ?? requested.sort;
            change = this.stateModel.preparePatch({ ...requested, pagination, sort }, (id) =>
                view
                    ? view.kernel.schema.columns.some((column) => column.colId === id)
                    : this.columnModel.hasColumn(id),
            );
            const state = change?.state ?? current;
            const columns = transition.columns;
            const rowCount =
                view?.getCounts().pageRows ??
                hierarchyCommand?.view.counts.pageNodes ??
                sourceView!.view.windowLength;
            if (
                !restore &&
                !mutation &&
                !change &&
                !columns &&
                this.pendingPins === undefined &&
                JSON.stringify(previousState.pivot) === JSON.stringify(transition.nextState)
            )
                return false;
            const geometry = view && this.preparePivotRowGeometry(view);
            if (geometry) view.setPreparedGeometry(geometry);
            const presentation = view
                ? this.preparePivotPresentation(view, state, columns, {
                      rows,
                      identity,
                      details: restore?.details ?? this.initialDetails,
                      hierarchy: hierarchyCommand?.view.hierarchy,
                  })
                : this.preparePresentation(
                      state,
                      columns,
                      rowCount,
                      hierarchyCommand?.view.counts.visibleNodes ?? sourceView?.view.totalRowCount,
                      rows,
                      undefined,
                      rows.getSourceRowCount(),
                      sourceView?.view,
                      undefined,
                      hierarchyCommand?.view.hierarchy,
                      undefined,
                      {
                          pivot: null,
                          identity,
                          spanHierarchy: hierarchyCommand?.view.hierarchy ?? null,
                      },
                  );
            let restoredFocus: Readonly<FocusPosition> = null;
            if (view) {
                const requestedFocus =
                    restore?.focus === undefined ? this.getFocusPosition() : restore.focus;
                if (requestedFocus?.kind === 'pivotResult') {
                    if (
                        requestedFocus.cell.column.schemaKey !== view.kernel.schema.schemaKey &&
                        restore?.focus
                    )
                        throw new Error('Pivot focus belongs to a foreign schema');
                    const original = requestedFocus.cell.row;
                    let row = original;
                    let rank = view.getDisplayIndex(row);
                    while (rank === undefined && row.key.groupPath.length > 1) {
                        row = {
                            kind: 'pivotResult',
                            key: {
                                ...row.key,
                                groupPath: row.key.groupPath.slice(0, -1),
                                totalKind: 'none',
                            },
                        };
                        rank = view.getDisplayIndex(row);
                    }
                    const cols = getReachableLeafIds(presentation.layout);
                    const colId = resolveNearestLeaf(
                        requestedFocus.cell.column.colId,
                        cols,
                        getReachableLeafIds(this.columnModel.getLayoutSnapshot()),
                    );
                    if (rank !== undefined && colId)
                        restoredFocus = {
                            kind: 'pivotResult',
                            cell: {
                                row,
                                column: {
                                    kind: 'pivotColumn',
                                    schemaKey: view.kernel.schema.schemaKey,
                                    colId,
                                },
                            },
                        };
                } else if (
                    requestedFocus?.kind === 'header' &&
                    getReachableLeafIds(presentation.layout).includes(requestedFocus.colId)
                )
                    restoredFocus = requestedFocus;
                else if (requestedFocus?.kind === 'region') {
                    const snapshot = presentation.pinnedRows?.snapshot;
                    const rank = snapshot?.[requestedFocus.row.region].rows.findIndex(
                        (row) => JSON.stringify(row.address) === JSON.stringify(requestedFocus.row),
                    );
                    if (rank !== undefined && rank >= 0) restoredFocus = requestedFocus;
                }
            }
            if (!view && restore?.focus === undefined && suspended?.focus) {
                const saved = suspended.focus;
                const reachable = getReachableLeafIds(presentation.layout);
                if (saved.kind === 'header' && reachable.includes(saved.colId))
                    restoredFocus = saved;
                else if (saved.kind === 'fullWidth')
                    restoredFocus =
                        this.prepareContentFocus(
                            saved,
                            presentation,
                            rows,
                            identity,
                            sourceView?.view,
                        )?.focus ?? null;
                else if (saved.kind === 'cell' && reachable.includes(saved.colId)) {
                    const row = saved.row;
                    let index: number | undefined;
                    if ('kind' in row && row.kind === 'node')
                        index = hierarchyCommand?.view.hierarchy.getNodeDisplayIndex(row.key);
                    else {
                        const sourceIndex =
                            'kind' in row && row.kind === 'source'
                                ? row.dataEpoch === identity.getDataEpoch()
                                    ? row.sourceIndex
                                    : undefined
                                : 'rowId' in row
                                  ? identity.getSourceIndexById(row.rowId)
                                  : undefined;
                        if (sourceIndex !== undefined) {
                            if (hierarchyCommand)
                                index =
                                    hierarchyCommand.view.hierarchy.getSourceDisplayIndex(
                                        sourceIndex,
                                    );
                            else if (sourceView) {
                                const rank =
                                    sourceView.view.mapping?.indexOf(sourceIndex) ?? sourceIndex;
                                if (
                                    rank >= sourceView.view.windowStart &&
                                    rank <
                                        sourceView.view.windowStart + sourceView.view.windowLength
                                )
                                    index = rank - sourceView.view.windowStart;
                            }
                        }
                    }
                    if (index !== undefined)
                        restoredFocus =
                            'kind' in row && row.kind === 'node'
                                ? {
                                      kind: 'cell',
                                      node: row,
                                      colId: saved.colId,
                                      displayIndex: index,
                                  }
                                : {
                                      kind: 'cell',
                                      rowId: 'rowId' in row ? (row.rowId ?? null) : null,
                                      colId: saved.colId,
                                      displayIndex: index,
                                  };
                }
            }
            const focus = this.focusModel.prepareFocus(restoredFocus);
            const selection =
                !view && suspended
                    ? this.prepareRestoredSelection(
                          this.prunePivotSourceSelection(
                              suspended.selection,
                              rows,
                              identity,
                              sourceView?.view,
                              hierarchyCommand?.view.hierarchy,
                          ),
                          rows,
                          identity,
                          presentation.layout,
                          source,
                          false,
                          this.selectionModel,
                          hierarchyCommand?.view.hierarchy ?? null,
                      )
                    : null;
            if (restore?.suspended) {
                this.stateModel.preparePatch({ ...current, sort: restore.suspended.sort }, (id) =>
                    this.columnModel.hasColumn(id),
                );
                this.prepareRestoredSelection(
                    restore.suspended.selection,
                    rows,
                    identity,
                    presentation.layout,
                    source,
                    true,
                    this.selectionModel,
                    null,
                );
            }
            const restoredResult =
                restore?.selection?.version === 3 ? restore.selection : undefined;
            if (
                view &&
                restoredResult?.ranges.some(
                    (range) =>
                        range.rows.some(
                            (row) => row.key.schemaKey !== view.kernel.schema.schemaKey,
                        ) ||
                        range.columns.some(
                            (column) => column.schemaKey !== view.kernel.schema.schemaKey,
                        ),
                )
            )
                throw new Error('Result selection belongs to a foreign schema');
            const activeResult = restoredResult ?? this.selectionModel?.getResultSnapshot();
            const resultSelection = this.selectionModel?.prepareResultSelection(
                view
                    ? {
                          version: 3,
                          ranges: (activeResult?.ranges ?? []).filter(
                              (range) =>
                                  range.rows.every(
                                      (row) => view.getDisplayIndex(row) !== undefined,
                                  ) &&
                                  range.columns.every(
                                      (column) =>
                                          column.schemaKey === view.kernel.schema.schemaKey &&
                                          getReachableLeafIds(presentation.layout).includes(
                                              column.colId,
                                          ),
                                  ),
                          ),
                      }
                    : null,
                selection,
            );
            const history =
                mutation?.transaction && this.historyOptions !== false && !mutation.replay
                    ? this.withIdentityErrors(source, () =>
                          prepareRowHistory(
                              mutation.transaction!,
                              mutation.previousEpoch,
                              this.historyOptions as Readonly<Required<HistoryOptions>>,
                              mutation.cellChanges?.changes,
                          ),
                      )
                    : null;
            const renderer =
                mutation &&
                mutation.previous instanceof ClientSideRowModel &&
                this.hooks.prepareRowTransaction
                    ? this.runValueProcessing(() =>
                          this.hooks.prepareRowTransaction!(
                              mutation.previous as ClientSideRowModel<T>,
                              rows,
                          ),
                      )
                    : undefined;
            if (
                !initializing &&
                !mutation &&
                !change &&
                !columns &&
                !focus &&
                !resultSelection &&
                !hierarchyCommand &&
                restore?.hierarchy === undefined &&
                !presentation.pinnedRows?.dataChanged &&
                JSON.stringify(previousState.pivot) === JSON.stringify(transition.nextState) &&
                JSON.stringify(previousState.suspended) === JSON.stringify(transition.suspended) &&
                JSON.stringify(previousState.dormantColumns) ===
                    JSON.stringify(transition.dormantColumns)
            )
                return false;
            transition.assertCanCommit();
            hierarchyCommand?.assertCanCommit();
            if (change) this.stateModel.assertCanCommit(change);
            if (focus) this.focusModel.assertCanCommit(focus);
            if (selection) this.selectionModel!.assertCanCommit(selection);
            if (resultSelection) this.selectionModel!.assertResultCanCommit(resultSelection);
            presentation.pinnedRows?.assertCanCommit();
            presentation.preparedDetail?.assertCanCommit();
            transition.accept();
            accepted = true;
            if (change) this.stateModel.commitPrepared(change);
            if (columns) this.columnModel.commitPrepared(columns);
            if (hierarchyCommand) {
                const old = this.hierarchy;
                this.hierarchy = hierarchyCommand.commit();
                if (old instanceof ClientHierarchy) old.destroy();
            } else if (restore?.hierarchy?.mode === 'flat') {
                const old = this.hierarchy;
                this.hierarchy = null;
                if (old instanceof ClientHierarchy) old.destroy();
            }
            if (sourceHierarchyState !== this.hierarchyState) {
                this.hierarchyState?.destroy();
                this.hierarchyState = sourceHierarchyState;
            }
            this.hierarchyRuntime = sourceRuntime;
            if (sourceView)
                rows.commitDisplayView(sourceView.view, ++this.processingVersion, 'owned');
            else if (view) this.processingVersion++;
            if (mutation) {
                this.replaceRowModel(rows);
                this.commitIdentity(identity);
            }
            if (resultSelection) this.selectionModel!.commitResultSelection(resultSelection);
            else if (selection) this.selectionModel!.commitPrepared(selection);
            this.commitReconciledFocus(focus);
            this.cellAnchor = null;
            renderer?.();
            let historyReason: HistoryChangedEvent['reason'] | undefined;
            if (mutation?.replay) {
                this.historyModel!.accept(mutation.replay);
                historyReason = mutation.replay.direction;
            } else if (history) {
                this.historyModel ??= new UndoRedoModel(
                    this.historyOptions as Readonly<Required<HistoryOptions>>,
                );
                this.historyModel.push(history, history);
                historyReason = 'record';
            } else if (mutation && this.historyModel?.clear()) historyReason = 'dataChange';
            if (initializing) {
                presentation.pinnedRows?.accept();
                presentation.preparedDetail?.commit();
                presentation.commit?.();
            } else
                this.finishMutation({
                    source,
                    state,
                    change,
                    columns,
                    previousState,
                    rowMutation: true,
                    presentation,
                    selection,
                    resultSelection,
                    focus,
                    resetScrollTop: !(
                        previousView &&
                        view &&
                        previousView.kernel === view.kernel &&
                        !restore?.pivot &&
                        source !== 'stateRestore' &&
                        !mutation &&
                        !change?.filterChanged &&
                        !change?.paginationChanged
                    ),
                    rowTransaction: mutation?.report,
                    cellChanges: mutation?.cellChanges,
                    historyReason,
                });
            this.pivotCommands.retire(previousView);
            return true;
        } finally {
            if (!accepted) {
                transition?.dispose();
                hierarchyCommand?.dispose();
                if (sourceHierarchyState !== this.hierarchyState) sourceHierarchyState?.destroy();
            }
        }
    }

    private prunePivotSourceSelection(
        saved: Readonly<SelectionState>,
        rows: ClientSideRowModel<T>,
        identity: RowIdentityModel<T>,
        view?: Readonly<ClientDisplayView>,
        hierarchy?: ClientHierarchy<T>,
    ): Readonly<SelectionState> {
        return this.runValueProcessing(() => {
            const nextIdentity = identity.getSelectionIdentity();
            const retain =
                saved.rowIdentity.kind === 'stable'
                    ? nextIdentity.kind === 'stable'
                    : nextIdentity.kind === 'generated' &&
                      saved.rowIdentity.dataEpoch === nextIdentity.dataEpoch &&
                      saved.rowIdentity.strategy === nextIdentity.strategy;
            const exists = (id: string): boolean => identity.getSourceIndexById(id) !== undefined;
            const selected = retain ? saved.rowIds.filter(exists) : [];
            const visible = new Set<number>();
            if (
                view &&
                this.rowSelection !== false &&
                !this.rowSelection.retainHiddenSelection &&
                selected.length
            ) {
                const wanted = new Set(selected.map((id) => identity.getSourceIndexById(id)!));
                for (
                    let rank = view.windowStart;
                    rank < view.windowStart + view.windowLength;
                    rank++
                ) {
                    const index = view.mapping?.[rank] ?? rank;
                    if (wanted.has(index)) visible.add(index);
                }
            }
            const rowIds =
                view && this.rowSelection !== false && !this.rowSelection.retainHiddenSelection
                    ? selected.filter((id) => visible.has(identity.getSourceIndexById(id)!))
                    : selected;
            const validKey = (key: Readonly<CellKey>): boolean =>
                key.kind === 'id'
                    ? exists(key.rowId)
                    : key.kind === 'node'
                      ? hierarchy?.hasNode(key.node.key) === true
                      : key.dataEpoch === identity.getDataEpoch() &&
                        key.sourceIndex < rows.getSourceRowCount();
            const ranges = retain
                ? saved.ranges.filter(
                      (range) =>
                          range.colIds.every((id) => this.columnModel.hasColumn(id)) &&
                          validKey(range.anchor) &&
                          validKey(range.focus) &&
                          (range.rows.kind === 'ids'
                              ? range.rows.rowIds.every(exists)
                              : range.rows.kind === 'hierarchy' &&
                                hierarchy !== undefined &&
                                range.rows.schemaKey ===
                                    JSON.stringify([
                                        hierarchy.getState().mode,
                                        hierarchy.getState().columns,
                                    ])),
                  )
                : [];
            return Object.freeze({
                ...saved,
                rowIdentity: nextIdentity,
                rowIds: Object.freeze(rowIds),
                ...(saved.version === 1
                    ? {
                          version: 1 as const,
                          ranges: Object.freeze(
                              saved.ranges.filter((range) => ranges.includes(range)),
                          ),
                      }
                    : { version: 2 as const, ranges: Object.freeze(ranges) }),
            });
        });
    }

    private preparePivotPresentation(
        view: PivotResultView,
        state: Readonly<LegacyGridState>,
        columns: PreparedColumnTransaction<T> | null,
        source?: Readonly<{
            rows: OwnedRowModel<T>;
            identity: RowIdentityModel<T>;
            details?: Readonly<import('../types').DetailState>;
            hierarchy?: ClientHierarchy<T>;
            spanSourceEpoch?: string;
        }>,
        preparedSpans?: Readonly<PreparedSpanChange>,
    ): Readonly<PreparedPresentation<T>> {
        const counts = view.getCounts();
        const pins = this.runDatasourceCallback(() =>
            this.preparePinnedRowsPresentation(undefined, false, view),
        );
        const candidate: Readonly<GridPresentationCandidate<T>> = Object.freeze({
            state,
            pivotView: view,
            heightRows: source?.rows ?? this.rowModel,
            heightIdentity: source?.identity ?? this.getIdentityModel(),
            heightHierarchy:
                source?.hierarchy ??
                (this.hierarchy instanceof ClientHierarchy ? this.hierarchy : undefined),
            detailState: source?.details,
            ...(pins
                ? {
                      pinnedRows: pins,
                      pinnedRowsIntent:
                          this.pendingPins || pins.dataChanged
                              ? ('command' as const)
                              : ('external' as const),
                  }
                : {}),
            layout: columns?.layout ?? this.columnModel.getLayoutSnapshot(),
            rowCount: counts.pageRows,
            totalRowCount: counts.bodyRows,
            sourceRowCount: counts.sourceRows,
            eligibleRowCount: view.getEligibleRowCountForOverlay(),
        });
        const commit = this.hooks.preparePresentation
            ? this.runValueProcessing(() => this.hooks.preparePresentation!(candidate))
            : undefined;
        const spans =
            preparedSpans ??
            (this.spanCommands?.hasDeclarations
                ? this.prepareSpanChange(
                      candidate.layout,
                      counts.pageRows,
                      source?.rows ?? this.rowModel,
                      {
                          pivot: true,
                          identity: source?.identity,
                          sourceEpoch:
                              source?.spanSourceEpoch ??
                              (this.remoteSpanScope ? this.spanCommands.sourceEpoch : undefined),
                      },
                  )
                : undefined);
        spans?.assertCanCommit();
        return Object.freeze({
            ...candidate,
            commit,
            ...(spans ? { spans } : {}),
            ...(commit?.detailChange ? { preparedDetail: commit.detailChange } : {}),
            ...(commit?.pinnedBudget ? { pinnedBudget: commit.pinnedBudget } : {}),
        });
    }

    getClipboardContext(): Readonly<ClipboardTargetContext> {
        const model = this.rowModel;
        const hierarchy = this.getHierarchyView();
        const identity = hierarchy?.getIdentity() ?? this.getIdentityModel();
        return {
            spans: this.getSpanProjection(),
            columns: this.getSelectableColumns(),
            assertCellRows: this.hooks.assertCellRows,
            rowCount: hierarchy ? hierarchy.getCounts().pageNodes : model.getDisplayedRowCount(),
            ranges:
                this.getFocusPosition()?.kind === 'region' ? [] : this.getSelectionState().ranges,
            focus: this.getFocusPosition(),
            dataEpoch: identity.getDataEpoch(),
            getSourceIndex: (index) =>
                hierarchy
                    ? hierarchy.getSourceIndex(index)
                    : model instanceof DirectRowModel
                      ? index
                      : model.getSourceIndex(index),
            getDisplayIndexById: (id): number | undefined => {
                if (!hierarchy) return identity.getDisplayIndexById(id);
                const sourceIndex = identity.getSourceIndexById(id);
                return sourceIndex === undefined
                    ? undefined
                    : hierarchy.getSourceDisplayIndex(sourceIndex);
            },
            ...(hierarchy
                ? {
                      hierarchy: {
                          schemaKey: this.selectionHierarchyContext(hierarchy).schemaKey,
                          getDisplayIndex: (key: Readonly<HierarchyNodeKey>): number | undefined =>
                              hierarchy.getNodeDisplayIndex(key),
                          isSynthetic: (index: number): boolean =>
                              hierarchy.getDisplayNodeKey(index) !== undefined &&
                              hierarchy.getSourceIndex(index) === undefined,
                      },
                  }
                : {}),
        };
    }

    getHierarchyCellValue(displayIndex: number, colId: string, raw: boolean): unknown {
        const hierarchy = this.getHierarchyView();
        if (!hierarchy) throw new Error('Hierarchy display value requires hierarchy');
        return hierarchy.getHierarchyCellValue(displayIndex, colId, raw);
    }

    getHierarchyCounts(): Readonly<HierarchyCounts> | null {
        return this.getHierarchyView()?.getCounts() ?? null;
    }

    getClientHierarchy(): ClientHierarchy<T> | null {
        if (this.getPivotView()) return null;
        return this.hierarchy instanceof ClientHierarchy ? this.hierarchy : null;
    }

    prepareHierarchyHeightReset(
        addresses?: readonly import('../types/layout').RowHeightAddress[],
    ): {
        view: ClientHierarchy<T> | RemoteHierarchyView<T>;
        handles?: ReadonlySet<number> | true;
        sourceIndices?: ReadonlySet<number>;
        filteredFullWidthSourceIndices?: ReadonlySet<number>;
        commit: () => void;
        dispose: () => void;
    } | null {
        const current =
            this.hierarchy instanceof ClientHierarchy ? this.hierarchy : this.getHierarchyView();
        if (!(current instanceof ClientHierarchy) && !(current instanceof RemoteHierarchyView))
            return null;
        const handles =
            addresses === undefined
                ? undefined
                : new Set(
                      addresses.map((address) => {
                          const key =
                              'kind' in address && address.kind === 'node'
                                  ? address.key
                                  : ((): Readonly<HierarchyNodeKey> | undefined => {
                                        const source = this.resolveHeightSourceAddress(address);
                                        return source === undefined
                                            ? undefined
                                            : current.getSourceNodeKey(source);
                                    })();
                          const handle =
                              key === undefined ? undefined : current.getHeightHandle(key);
                          if (handle === undefined) throw new Error('Unknown row for height reset');
                          return handle;
                      }),
                  );
        const sourceIndices =
            handles && (this.hooks.getFullWidthAddress || this.hooks.detailEnabled)
                ? new Set(
                      [...handles].flatMap((handle) => {
                          const source = current.getHeightSourceIndex(handle);
                          return source === undefined ? [] : [source];
                      }),
                  )
                : undefined;
        if (current instanceof RemoteHierarchyView)
            return {
                view: current,
                handles: handles ?? true,
                sourceIndices,
                commit: (): void => {},
                dispose: (): void => {},
            };
        return this.runValueProcessing(() => {
            const change = prepareClientHierarchyHeightReset(current, handles);
            const version = this.transactionVersion;
            return {
                view: change.hierarchy,
                sourceIndices,
                filteredFullWidthSourceIndices: change.filteredFullWidthSourceIndices,
                commit: (): void => {
                    if (this.hierarchy !== current || version !== this.transactionVersion)
                        throw new Error('Stale height reset');
                    change.assertCanCommit();
                    this.hierarchy = change.commit();
                },
                dispose: change.dispose,
            };
        });
    }
    getHierarchyView(): HierarchyAddressView<T> | null {
        if (this.getPivotView()) return null;
        const current = this.hierarchy;
        if (!(current instanceof RemoteHierarchyView) || current.isCurrent()) return current;
        if (this.remoteReadView?.isCurrent()) return this.remoteReadView;
        const model = this.rowModel;
        const runtime = this.hierarchyRuntime;
        if (!(model instanceof RemoteRowModel) || !runtime || !model.getHierarchyStore())
            throw new Error('Remote hierarchy read projection requires its active source');
        const acceptedIdentity = this.getIdentityModel();
        let identity = this.remoteReadIdentity;
        if (!identity?.isSourceCurrent()) {
            this.clearRemoteReadView();
            identity = acceptedIdentity.isSourceCurrent()
                ? acceptedIdentity
                : this.prepareIdentity(model);
            // Read candidates target an already accepted source, unlike staged query owners.
            identity.acceptSourceRevision();
        }
        this.remoteReadIdentity = identity;
        return (this.remoteReadView = new RemoteHierarchyView({
            model,
            identity,
            autoColumnId: runtime.autoColumn.colId,
            aggregateFormatter: runtime.aggregateFormatter,
            ...this.pinnedHierarchyOptions(),
            runCallback: <R>(work: () => R): R => this.runDatasourceCallback(work),
        }));
    }
    private clearRemoteReadView(): void {
        if (this.remoteReadIdentity && this.remoteReadIdentity !== this.identityModel)
            this.remoteReadIdentity.destroy();
        this.remoteReadView = null;
        this.remoteReadIdentity = null;
    }
    private acceptRemoteHierarchyOwner(): void {
        if (this.rowModel instanceof RemoteRowModel && this.rowModel.getHierarchyStore()) {
            this.hierarchyState = this.rowModel.getHierarchyStore()!.getStateOwner();
            this.publishedRemoteHierarchyState = this.hierarchyState.getSnapshot();
        } else this.publishedRemoteHierarchyState = null;
    }

    getDisplayedRowCount(): number {
        return this.captureDisplayedRowCount();
    }

    ensureDisplayNodeVisible(
        address: Readonly<DisplayNodeAddress>,
        alignment: ScrollAlignment = 'nearest',
    ): boolean {
        this.assertCanMutate();
        assertAlignment(alignment);
        const hierarchy = this.getHierarchyView();
        if (!hierarchy) return false;
        if (
            !address ||
            address.kind !== 'node' ||
            Object.keys(address).some((key) => key !== 'kind' && key !== 'key')
        )
            throw new Error('Visibility requires a structural node address');
        const index = this.runValueProcessing(() => hierarchy.getNodeDisplayIndex(address.key));
        return index !== undefined && this.requestVisibility({ displayIndex: index, alignment });
    }

    setHierarchyMetadataLimit(limit: number): boolean {
        this.assertCanMutate();
        if (!Number.isSafeInteger(limit) || limit < 1)
            throw new RangeError('Hierarchy metadata limit must be a positive safe integer');
        if (this.rowModel instanceof RemoteRowModel && this.rowModel.getHierarchyStore())
            return this.runValueProcessing(
                () =>
                    this.rowModel instanceof RemoteRowModel &&
                    this.rowModel.setHierarchyMetadataLimit(limit),
            );
        throw new Error('Hierarchy metadata limits apply only to server-side hierarchy');
    }

    getGroupingState(): Readonly<HierarchyState> {
        return (
            this.publishedRemoteHierarchyState ??
            this.hierarchyState?.getSnapshot() ??
            FLAT_HIERARCHY_STATE
        );
    }
    private prepareExpansionCommand(
        handle: number | null,
        expanded: boolean,
    ): Readonly<PreparedGridHierarchy<T, HierarchyAddressView<T>>> | null {
        if (this.hierarchy instanceof ClientHierarchy)
            return prepareGridHierarchyExpansion(
                this.hierarchy,
                this.hierarchyState!,
                handle,
                expanded,
            );
        const rows = this.rowModel;
        if (!(rows instanceof RemoteRowModel) || !this.hierarchyRuntime)
            throw new Error('Expansion requires an indexed row strategy');
        return prepareRemoteHierarchyExpansion(
            rows,
            {
                model: rows,
                identity: this.getHierarchyView()!.getIdentity(),
                autoColumnId: this.hierarchyRuntime.autoColumn.colId,
                aggregateFormatter: this.hierarchyRuntime.aggregateFormatter,
                ...this.pinnedHierarchyOptions(),
                runCallback: <R>(work: () => R): R => this.runDatasourceCallback(work),
            },
            handle,
            expanded,
        );
    }

    getDisplayedRowNode(index: number): Readonly<DisplayNode<T>> | undefined {
        if (this.pivotCommands.getView()) return undefined;
        return this.getHierarchyView()?.getDisplayedRowNode(index);
    }

    handleHierarchyKey(key: string): boolean {
        this.assertCanMutate();
        const hierarchy = this.getHierarchyView();
        const focus = this.getFocusPosition();
        const pivot = this.getPivotView();
        if (pivot && focus?.kind === 'pivotResult') {
            if (
                this.columnModel.getVisualColumnById(focus.cell.column.colId)?.kind !== 'pivotGroup'
            )
                return false;
            const node = pivot.getNode(focus.cell.row);
            if (!node) return false;
            const rtl = this.columnModel.getLayoutSnapshot().context.direction === 'rtl';
            const forward = key === (rtl ? 'ArrowLeft' : 'ArrowRight'),
                backward = key === (rtl ? 'ArrowRight' : 'ArrowLeft'),
                toggle = key === 'Enter' || key === ' ';
            if (
                (node.childCount.count > 0 || node.childCount.kind === 'estimated') &&
                (toggle || (forward && !node.expanded) || (backward && node.expanded))
            ) {
                this.setPivotGroupExpanded(node.address, toggle ? !node.expanded : forward, 'ui');
                return true;
            }
            const index = pivot.getDisplayIndex(node.address);
            const target =
                forward && node.expanded && index !== undefined
                    ? pivot.getDisplayedRowNode(index + 1)?.address
                    : backward
                      ? node.parent
                      : undefined;
            if (target) {
                this.setFocusedPivotCell({ ...focus.cell, row: target }, { focusDom: false }, 'ui');
                return true;
            }
            return false;
        }
        if (!hierarchy || focus?.kind !== 'cell' || focus.colId !== hierarchy.getAutoColumnId())
            return false;
        const node = hierarchy.getDisplayedRowNode(focus.displayIndex);
        if (!node || node.kind === 'aggregate') return false;
        const branch = node.kind === 'group' || node.kind === 'tree';
        const hasChildren = branch && node.childCount.count > 0;
        const rtl = this.columnModel.getLayoutSnapshot().context.direction === 'rtl';
        const forward = key === (rtl ? 'ArrowLeft' : 'ArrowRight');
        const backward = key === (rtl ? 'ArrowRight' : 'ArrowLeft');
        const toggle = key === 'Enter' || key === ' ';
        if (hasChildren && (toggle || (forward && !node.expanded) || (backward && node.expanded))) {
            this.setGroupExpanded(
                { kind: 'node', key: node.key },
                toggle ? !node.expanded : forward,
                'ui',
            );
            return true;
        }
        if (forward && hasChildren && node.expanded) {
            const child = hierarchy.getDisplayedRowNode(focus.displayIndex + 1);
            if (
                child?.parent &&
                hierarchy.getNodeDisplayIndex(child.parent.key) === focus.displayIndex
            )
                this.setFocusedDisplayCell(
                    { row: { kind: 'node', key: child.key }, colId: focus.colId },
                    { focusDom: false },
                    'ui',
                );
            return true;
        }
        if (backward && node.parent && hierarchy.getNodeDisplayIndex(node.parent.key) !== undefined)
            return this.setFocusedDisplayCell(
                { row: node.parent, colId: focus.colId },
                { focusDom: false },
                'ui',
            );
        return false;
    }

    setRowGrouping(options: Readonly<RowGroupingOptions<T>> | false): void {
        if (this.getPivotView())
            throw new Error('Source grouping cannot change while pivot is active');
        this.assertCanMutate();
        if (options === false) {
            if (this.hierarchy?.getState().mode === 'group') this.setHierarchyOptions(false);
            return;
        }
        if (this.hierarchy?.getState().mode === 'tree')
            throw new Error(
                'setRowGrouping cannot replace active tree mode; use setHierarchyOptions',
            );
        const runtime = this.hierarchyRuntime;
        const state = this.hierarchyState?.getSnapshot();
        const common = state && state.mode !== 'flat' ? state : runtime?.state;
        this.setHierarchyOptions({
            rowGrouping: options,
            valueColumns: common?.valueColumns,
            aggregationScope: common?.aggregationScope,
            groupTotals: common?.groupTotals,
            grandTotal: common?.grandTotal,
            defaultExpandedDepth: common?.expansion.defaultExpandedDepth,
            aggregateFunctions: runtime?.aggregateFunctions,
            aggregateFormatter: runtime?.aggregateFormatter,
        });
    }

    setHierarchyOptions(options: Readonly<HierarchyOptions<T>> | false): void {
        if (this.getPivotView())
            throw new Error('Source hierarchy cannot change while pivot is active');
        this.assertCanMutate();
        if (this.getPivotRequestState().status !== 'idle') this.cancelServerPivot();
        if (options === false) {
            if (this.hierarchy)
                this.applyStatePatch({ version: 4, hierarchy: FLAT_HIERARCHY_STATE }, 'api');
            return;
        }
        const remote =
            this.rowModel instanceof RemoteRowModel && this.rowModel.kind === 'serverSide';
        if (!(this.rowModel instanceof ClientSideRowModel) && !remote)
            throw new Error('Hierarchy requires owned client or serverSide rows');
        const runtime = normalizeHierarchyOptions(
            options,
            this.columnModel,
            remote ? 'serverSide' : 'client',
            this.identityConfig,
        );
        if (runtime.mode === 'flat') throw new Error('Expected active hierarchy configuration');
        const owner = this.hierarchyState ?? new HierarchyStateModel(FLAT_HIERARCHY_STATE);
        const previous = owner.getSnapshot();
        const sameSchema =
            previous.mode === runtime.mode &&
            previous.columns.length === runtime.state.columns.length &&
            previous.columns.every((id, index) => id === runtime.state.columns[index]);
        const state = sameSchema
            ? Object.freeze({
                  ...runtime.state,
                  expansion: Object.freeze({
                      ...runtime.state.expansion,
                      overrides: previous.expansion.overrides,
                  }),
              })
            : runtime.state;
        const authored = owner.prepareState(state)?.state ?? previous;
        if (authored.mode === 'flat') throw new Error('Expected active hierarchy state');
        if (
            this.hierarchy &&
            authored === previous &&
            this.hierarchyRuntime &&
            hierarchyRuntimesEqual(this.hierarchyRuntime, runtime)
        )
            return;
        this.installHierarchyRuntime(runtime, authored, owner);
    }

    private installHierarchyRuntime(
        runtime: Readonly<Exclude<NormalizedHierarchyOptions<T>, { mode: 'flat' }>>,
        state: Readonly<Exclude<HierarchyState, { mode: 'flat' }>>,
        owner: HierarchyStateModel,
        source: GridEventSource = 'api',
        processing: GridStateChange | null = null,
        restoreColumns?: Readonly<ColumnState>,
        selectionRestore?: Readonly<SelectionState>,
        focusRestore?: Readonly<AdvancedFocusPosition> | null,
        detailRestore?: Readonly<import('../types').DetailState>,
    ): void {
        const previous = this.rowModel;
        if (previous instanceof RemoteRowModel && previous.kind === 'serverSide') {
            this.installRemoteHierarchyRuntime(
                runtime,
                state,
                owner,
                source,
                processing,
                restoreColumns,
                selectionRestore,
                undefined,
                focusRestore,
                detailRestore,
            );
            return;
        }
        if (!(previous instanceof ClientSideRowModel))
            throw new Error('Hierarchy requires owned client rows');
        let model = previous;
        let identity = this.getIdentityModel();
        let tree = this.treeInventory;
        let resetHistory = false;
        try {
            const columns = this.columnModel.prepareHierarchyColumn(
                runtime.autoColumn,
                { ...this.columnModel.getLayoutSnapshot().context, isMeasurable: false },
                restoreColumns,
            );
            const columnState =
                restoreColumns === undefined
                    ? undefined
                    : (columns?.state ?? this.columnModel.getColumnState());
            if (runtime.mode === 'tree') {
                const adapter = runtime.treeData;
                // DF-006 tracks atomic kind migration; configuration cannot re-ingest stale children.
                if (tree && (tree.inputKind === 'path') !== (adapter.getDataPath !== undefined))
                    throw new Error(
                        'Changing tree input kind requires disabling hierarchy, explicit setRowData(newInput), then installing the new adapter',
                    );
                if (tree) {
                    const old = tree.options.treeData;
                    if (
                        old.getDataPath !== adapter.getDataPath ||
                        old.getChildren !== adapter.getChildren ||
                        old.getTreeKey !== adapter.getTreeKey
                    ) {
                        resetHistory = true;
                        tree = this.runValueProcessing(() =>
                            prepareTreeRefresh(
                                Object.freeze({
                                    ...tree!,
                                    options: Object.freeze({ ...tree!.options, treeData: adapter }),
                                }),
                                model,
                            ),
                        );
                    }
                } else {
                    resetHistory = true;
                    const prepared = this.runValueProcessing(() =>
                        prepareTreeInput(
                            Object.freeze(
                                Array.from(
                                    { length: previous.getSourceRowCount() },
                                    (_, index) => previous.getSourceRow(index)!,
                                ),
                            ),
                            { treeData: adapter, identity: this.identityConfig },
                        ),
                    );
                    const sameRows =
                        prepared.sourceRows.length === previous.getSourceRowCount() &&
                        prepared.sourceRows.every(
                            (row, index) => row === previous.getSourceRow(index),
                        );
                    if (!sameRows) {
                        model = new ClientSideRowModel(
                            prepared.sourceRows,
                            undefined,
                            previous.getDataVersion() + 1,
                        );
                        identity = this.prepareIdentity(model);
                    }
                    tree = Object.freeze({ ...prepared, rowModel: model });
                }
            }
            const command = this.runValueProcessing(() =>
                prepareGridHierarchy(
                    {
                        rowModel: model,
                        identity,
                        columnModel: this.columnModel,
                        valueService: this.valueService,
                        runtime,
                        state,
                        processing: processing?.state ?? this.stateModel.getCommittedState(),
                        tree: runtime.mode === 'tree' ? tree : undefined,
                        rowHeights: this.rowHeights,
                        ...this.pinnedHierarchyOptions(),
                    },
                    owner,
                    this.getClientHierarchy() ?? undefined,
                ),
            );
            this.commitHierarchyView(
                command,
                source,
                processing,
                columnState,
                model !== previous
                    ? {
                          previous,
                          candidate: { rowModel: model, identity },
                          previousEpoch: this.getIdentityModel().getDataEpoch(),
                          nextTree: tree,
                      }
                    : undefined,
                runtime,
                owner,
                tree,
                resetHistory,
                selectionRestore,
                undefined,
                focusRestore,
                detailRestore,
            );
        } catch (error) {
            if (identity !== this.identityModel) identity.destroy();
            if (owner !== this.hierarchyState) owner.destroy();
            throw error;
        }
    }

    private installRemoteHierarchyRuntime(
        runtime: Readonly<Exclude<NormalizedHierarchyOptions<T>, { mode: 'flat' }>>,
        state: Readonly<Exclude<HierarchyState, { mode: 'flat' }>>,
        owner: HierarchyStateModel,
        source: GridEventSource,
        processing: GridStateChange | null,
        restoreColumns?: Readonly<ColumnState>,
        selectionRestore?: Readonly<SelectionState>,
        preparedConfiguration?: Readonly<PreparedRemoteConfiguration<T>>,
        focusRestore?: Readonly<AdvancedFocusPosition> | null,
        detailRestore?: Readonly<import('../types').DetailState>,
    ): void {
        const model = this.rowModel;
        if (
            !(model instanceof RemoteRowModel) ||
            model.kind !== 'serverSide' ||
            runtime.mode !== 'group'
        )
            throw new Error('Remote hierarchy requires serverSide grouping');
        const requested = processing?.state ?? this.stateModel.getCommittedState();
        const configuration =
            preparedConfiguration ??
            model.prepareHierarchyConfiguration(
                {
                    rowGroupCols: state.columns,
                    aggregateNames: new Set(Object.keys(runtime.aggregateFunctions)),
                    expansion: state.expansion,
                },
                {
                    valueCols: state.valueColumns,
                    aggregationScope: state.aggregationScope,
                    groupTotals: state.groupTotals,
                    grandTotal: state.grandTotal,
                },
                requested,
            );
        let identity = this.getIdentityModel();
        let command: Readonly<PreparedGridHierarchy<T, RemoteHierarchyView<T>>> | undefined;
        try {
            this.columnModel.prepareHierarchyColumn(
                runtime.autoColumn,
                { ...this.columnModel.getLayoutSnapshot().context, isMeasurable: false },
                restoreColumns,
            );
            if (configuration?.queryChanged) identity = this.prepareIdentity(model);
            if (
                configuration?.queryChanged &&
                selectionRestore &&
                (selectionRestore.rowIds.length || selectionRestore.ranges.length)
            )
                throw new Error('Cannot restore unloaded selection while changing a remote query');
            const options = {
                model,
                identity,
                autoColumnId: runtime.autoColumn.colId,
                aggregateFormatter: runtime.aggregateFormatter,
                ...this.pinnedHierarchyOptions(),
                runCallback: <R>(work: () => R): R => this.runDatasourceCallback(work),
            };
            command = configuration
                ? prepareRemoteHierarchyConfiguration(model, options, configuration)
                : prepareRemoteHierarchyInitialization(model, options, requested);
            this.commitHierarchyView(
                command,
                source,
                processing,
                restoreColumns,
                undefined,
                runtime,
                owner,
                undefined,
                false,
                selectionRestore,
                identity,
                focusRestore,
                detailRestore,
            );
        } catch (error) {
            if (!command) configuration?.dispose();
            if (identity !== this.identityModel) identity.destroy();
            throw error;
        }
    }

    private rememberHierarchyRuntime(
        runtime: Readonly<Exclude<NormalizedHierarchyOptions<T>, { mode: 'flat' }>>,
    ): void {
        // Dormant adapters must not retain old expansion snapshots or replaced aggregate callbacks.
        const adapter = Object.freeze({
            ...runtime,
            aggregateFunctions: Object.freeze({}),
            aggregateFormatter: undefined,
            state: Object.freeze({
                ...runtime.state,
                expansion: Object.freeze({
                    defaultExpandedDepth: runtime.state.expansion.defaultExpandedDepth,
                    overrides: Object.freeze([]),
                }),
            }),
        });
        this.hierarchyAdapters =
            adapter.mode === 'group'
                ? Object.freeze({ ...this.hierarchyAdapters, group: adapter })
                : Object.freeze({ ...this.hierarchyAdapters, tree: adapter });
    }

    setGroupExpanded(
        address: Readonly<DisplayNodeAddress>,
        expanded: boolean,
        source: GridEventSource = 'api',
    ): boolean {
        this.assertCanMutate();
        if (!this.hierarchy || !this.hierarchyState)
            throw new Error('Expansion requires active hierarchy');
        if (address?.kind !== 'node' || address.key.kind !== 'branch')
            throw new Error('Expansion requires a branch address');
        const handle = this.getHierarchyView()!.getBranchHandle({ ...address.key, kind: 'branch' });
        if (handle === undefined) throw new Error('Unknown hierarchy branch');
        const command = this.runValueProcessing(() =>
            this.prepareExpansionCommand(handle, expanded),
        );
        return command ? this.commitHierarchyView(command, source) : false;
    }

    toggleHierarchyFromUi(address: Readonly<DisplayNodeAddress>): boolean {
        this.assertCanMutate();
        const hierarchy = this.getHierarchyView();
        if (
            !hierarchy ||
            !this.hierarchyState ||
            address?.kind !== 'node' ||
            address.key.kind !== 'branch'
        )
            return false;
        const handle = hierarchy.getBranchHandle({ ...address.key, kind: 'branch' });
        if (handle === undefined || hierarchy.getNodeDisplayIndex(address.key) === undefined)
            return false;
        const command = this.runValueProcessing(() =>
            this.prepareExpansionCommand(handle, !hierarchy.getIndex().isExpanded(handle)),
        );
        if (!command) return false;
        let focus: Readonly<FocusChange> | null;
        try {
            const index = command.view.hierarchy.getNodeDisplayIndex(address.key);
            const row = this.hierarchyFocusRow(command.view.hierarchy, index ?? 0);
            focus = this.focusModel.prepareFocus(
                row
                    ? { kind: 'cell', ...row, colId: this.hierarchyRuntime!.autoColumn.colId }
                    : null,
            );
        } catch (error) {
            this.discardHierarchyCommand(command, undefined, [error]);
            throw error;
        }
        const accepted = this.commitHierarchyView(Object.freeze({ ...command, focus }), 'ui');
        if (accepted && this.hooks.focusDom) this.runDomFocus(this.hooks.focusDom);
        return accepted;
    }

    expandAllGroups(source: GridEventSource = 'api'): boolean {
        return this.setKnownExpansion(true, source);
    }
    collapseAllGroups(source: GridEventSource = 'api'): boolean {
        return this.setKnownExpansion(false, source);
    }
    private setKnownExpansion(expanded: boolean, source: GridEventSource): boolean {
        const pivot = this.getPivotView();
        if (pivot?.isRemote()) {
            this.assertCanMutate();
            if (this.getPivotRequestState().status !== 'idle') this.cancelServerPivot();
        }
        if (pivot)
            return this.commitPivotCommand(
                pivot.kernel.config,
                source,
                undefined,
                undefined,
                undefined,
                { defaultExpandedDepth: expanded ? 'all' : 0, overrides: [] },
            );
        this.assertCanMutate();
        if (!this.hierarchy || !this.hierarchyState)
            throw new Error('Expansion requires active hierarchy');
        const command = this.runValueProcessing(() => this.prepareExpansionCommand(null, expanded));
        return command ? this.commitHierarchyView(command, source) : false;
    }

    private commitHierarchyView(
        command: Readonly<PreparedGridHierarchy<T, HierarchyAddressView<T>>>,
        source: GridEventSource,
        requestedChange: GridStateChange | null = null,
        restoreColumns?: Readonly<ColumnState>,
        mutation?: Readonly<HierarchySourceCommit<T>>,
        runtime = this.hierarchyRuntime!,
        owner = this.hierarchyState!,
        nextTree = this.treeInventory,
        resetHistory = false,
        selectionRestore?: Readonly<SelectionState>,
        nextIdentity?: RowIdentityModel<T>,
        focusRestore?: Readonly<AdvancedFocusPosition> | null,
        detailRestore?: Readonly<import('../types').DetailState>,
    ): boolean {
        const previousState = this.getState();
        const view = command.view;
        const current = this.getHierarchyView();
        const projectedIdentity =
            nextIdentity ??
            (view.hierarchy instanceof RemoteHierarchyView
                ? view.hierarchy.getIdentity()
                : undefined);
        let interaction:
            | ReturnType<NonNullable<GridCommandPipelineHooks<T>['prepareHierarchyInteraction']>>
            | undefined;
        let settled = false;
        try {
            const requested = requestedChange?.state ?? this.stateModel.getCommittedState();
            const change = paginationStatesEqual(requested.pagination, view.pagination)
                ? requestedChange
                : this.stateModel.preparePatch({ ...requested, pagination: view.pagination });
            const columns = this.columnModel.prepareHierarchyColumn(
                runtime.autoColumn,
                this.runValueProcessing(() => this.captureColumnContext(view.counts.pageNodes)),
                restoreColumns,
            );
            const modelChanged =
                current === null ||
                (projectedIdentity !== undefined && projectedIdentity !== this.identityModel) ||
                !hierarchyRuntimesEqual(this.hierarchyRuntime!, runtime) ||
                view.index !== current.getIndex() ||
                view.aggregates !==
                    (current instanceof ClientHierarchy ? current.getAggregates() : undefined) ||
                !paginationStatesEqual(current.getPagination(), view.pagination);
            const authoredChanged = !hierarchyStatesEqual(
                view.hierarchy.getState(),
                previousState.hierarchy,
            );
            if (
                !change &&
                !columns &&
                !modelChanged &&
                !authoredChanged &&
                selectionRestore === undefined &&
                focusRestore === undefined &&
                detailRestore === undefined &&
                this.pendingPins === undefined
            )
                return false;
            const state = change?.state ?? requested;
            let presentation = this.preparePresentation(
                state,
                columns,
                view.counts.pageNodes,
                view.counts.visibleNodes,
                mutation?.candidate.rowModel ?? this.rowModel,
                view.counts.eligibleRows,
                view.counts.sourceRows,
                undefined,
                undefined,
                view.hierarchy instanceof ClientHierarchy ||
                    view.hierarchy instanceof RemoteHierarchyView
                    ? view.hierarchy
                    : undefined,
                undefined,
                this.hooks.detailEnabled
                    ? { identity: projectedIdentity, details: detailRestore }
                    : undefined,
            );
            interaction = this.hooks.prepareHierarchyInteraction
                ? this.runValueProcessing(() =>
                      this.hooks.prepareHierarchyInteraction!(view.hierarchy, presentation.layout),
                  )
                : undefined;
            const previousClient =
                mutation?.previous instanceof ClientSideRowModel ? mutation.previous : undefined;
            const commitRenderer =
                mutation && previousClient && this.hooks.prepareRowTransaction
                    ? this.runValueProcessing(() =>
                          this.hooks.prepareRowTransaction!(
                              previousClient,
                              mutation.candidate.rowModel,
                          ),
                      )
                    : undefined;
            const focus = focusRestore
                ? this.prepareContentFocus(
                      focusRestore,
                      presentation,
                      view.hierarchy.getSourceModel(),
                      view.hierarchy.getIdentity(),
                      undefined,
                      undefined,
                      true,
                  )
                : focusRestore === null &&
                    (this.getFocusPosition()?.kind === 'fullWidth' ||
                        this.getFocusPosition()?.kind === 'region')
                  ? this.focusModel.prepareFocus(null)
                  : command.focus === undefined
                    ? this.prepareHierarchyFocusReconcile(
                          view.hierarchy,
                          presentation.layout,
                          presentation,
                      )
                    : command.focus;
            const selection = this.prepareHierarchySelection(
                view.hierarchy,
                presentation.layout,
                source,
                selectionRestore,
                presentation,
            );
            if (
                !change &&
                !columns &&
                !modelChanged &&
                !authoredChanged &&
                !focus &&
                !presentation.preparedDetail &&
                this.pendingPins === undefined &&
                (!selection.change ||
                    selection.change.selection === selection.change.previousSelection)
            )
                return false;
            const history =
                mutation?.transaction && this.historyOptions !== false && !mutation.replay
                    ? this.withIdentityErrors(source, () =>
                          prepareRowHistory(
                              mutation.transaction!,
                              mutation.previousEpoch,
                              this.historyOptions as Readonly<Required<HistoryOptions>>,
                              mutation.cellChanges?.changes,
                              mutation.tree,
                          ),
                      )
                    : null;
            if (interaction?.assertCanCommit) this.runValueProcessing(interaction.assertCanCommit);
            command.assertCanCommit();
            if (columns) this.columnModel.assertCanCommit(columns);
            if (change) this.stateModel.assertCanCommit(change);
            if (focus) this.focusModel.assertCanCommit(focus);
            if (selection.change) selection.model!.assertCanCommit(selection.change);
            const nextMode = view.hierarchy.getState().mode;
            this.hierarchy = this.runValueProcessing(() => command.commit());
            this.hierarchyState = owner;
            this.hierarchyRuntime = runtime;
            this.rememberHierarchyRuntime(runtime);
            this.treeInventory = nextTree;
            if (previousState.hierarchy.mode !== nextMode) {
                this.emptySelection = null;
                this.savedEmptySelection = null;
            }
            settled = true;
            if (current instanceof ClientHierarchy) current.destroy();
            if (mutation) {
                this.replaceRowModel(mutation.candidate.rowModel);
                this.commitIdentity(mutation.candidate.identity);
                this.treeInventory = mutation.nextTree ?? mutation.tree?.inventory;
                this.cellAnchor = null;
            }
            if (projectedIdentity && projectedIdentity !== this.identityModel) {
                this.commitIdentity(projectedIdentity);
                this.cellAnchor = null;
            }
            this.acceptRemoteHierarchyOwner();
            this.clearRemoteReadView();
            if (change) this.stateModel.commitPrepared(change);
            if (columns) this.columnModel.commitPrepared(columns);
            this.selectionModel = selection.model;
            if (selection.change) selection.model!.commitPrepared(selection.change);
            this.retainSelectedIdentities();
            if (modelChanged) this.processingVersion++;
            this.commitReconciledFocus(focus);
            let historyReason: HistoryChangedEvent['reason'] | undefined;
            if (resetHistory && this.historyModel?.clear()) {
                historyReason = 'dataChange';
            } else if (mutation?.replay) {
                this.historyModel!.accept(mutation.replay);
                historyReason = mutation.replay.direction;
            } else if (mutation && history) {
                this.historyModel ??= new UndoRedoModel(
                    this.historyOptions as Readonly<Required<HistoryOptions>>,
                );
                this.historyModel.push(history, history);
                historyReason = 'record';
            } else if (mutation && this.historyModel?.clear())
                historyReason =
                    mutation.transaction &&
                    mutation.candidate.identity.getDataEpoch() === mutation.previousEpoch
                        ? 'limit'
                        : 'dataChange';
            if (interaction || commitRenderer) {
                const prepared = presentation;
                const acceptInteraction = interaction?.commit;
                presentation = {
                    ...prepared,
                    commit: (): void => {
                        acceptInteraction?.();
                        commitRenderer?.();
                        if (prepared.commit) prepared.commit();
                        else this.hooks.updatePresentation(this.getState());
                    },
                };
            }
            this.finishMutation({
                source,
                state,
                change,
                resetScrollTop:
                    !!change &&
                    (change.sortChanged || change.filterChanged || change.paginationChanged),
                columns: columns?.state !== previousState.columns ? columns : null,
                previousState,
                rowMutation: modelChanged || presentation.preparedDetail != null,
                presentation,
                selection: selection.change,
                focus,
                rowTransaction: mutation?.report,
                cellChanges: mutation?.cellChanges,
                historyReason,
            });
            return true;
        } catch (error) {
            if (!settled) {
                settled = true;
                this.discardHierarchyCommand(command, interaction, [error]);
            }
            throw error;
        } finally {
            if (!settled) this.discardHierarchyCommand(command, interaction);
        }
    }

    private discardHierarchyCommand(
        command: Readonly<PreparedGridHierarchy<T, HierarchyAddressView<T>>> | null,
        interaction:
            | ReturnType<NonNullable<GridCommandPipelineHooks<T>['prepareHierarchyInteraction']>>
            | undefined,
        causes: readonly unknown[] = [],
        selection?: SelectionModel,
    ): void {
        const errors = [...causes];
        try {
            if (interaction?.dispose) this.runValueProcessing(() => interaction.dispose!());
        } catch (error) {
            errors.push(error);
        }
        try {
            selection?.destroy();
        } catch (error) {
            errors.push(error);
        }
        try {
            command?.dispose();
        } catch (error) {
            errors.push(error);
        }
        if (errors.length === 1) throw errors[0];
        if (errors.length > 1)
            throw new AggregateError(errors, 'Hierarchy preparation and cleanup failed');
    }

    getDatasourceState(): Readonly<DatasourceState> | null {
        const rows = this.rowModel;
        if (!isAsyncRowModel(rows)) return null;
        const request = this.getPivotRequestState();
        return Object.freeze({
            ...rows.getRemoteDataState(),
            rowModelType: rows.kind,
            ...(request.status === 'idle' ? {} : { pivotRequest: request }),
        }) as Readonly<DatasourceState>;
    }

    setRemoteDatasource(datasource: RemoteDatasource<T>): void {
        this.assertCanMutate();
        const rows = this.rowModel;
        if (!isAsyncRowModel(rows) || rows.kind === 'viewport')
            throw new Error('setRemoteDatasource requires infinite or serverSide row model');
        assertRemoteDatasource<T>(datasource);
        if (rows instanceof RemoteRowModel && rows.getPivotStore()) {
            this.requestServerPivot(
                this.getPivotView()!.kernel.config,
                'refresh',
                'api',
                undefined,
                undefined,
                undefined,
                datasource,
            );
            return;
        }
        this.cancelServerPivot();
        this.resetDatasource(rows.prepareRefresh(datasource));
    }
    setViewportDatasource(datasource: ViewportDatasource<T>): void {
        this.assertCanMutate();
        const rows = this.rowModel;
        if (!isAsyncRowModel(rows) || rows.kind !== 'viewport')
            throw new Error('setViewportDatasource requires viewport row model');
        assertViewportDatasource<T>(datasource);
        this.resetDatasource(rows.prepareRefresh(datasource));
    }
    setDatasourceContext(context: unknown): void {
        this.assertCanMutate();
        const rows = this.rowModel;
        if (!isAsyncRowModel(rows))
            throw new Error('Datasource context requires an asynchronous row model');
        this.cancelServerPivot();
        if (rows instanceof RemoteRowModel && rows.getPivotStore()) {
            this.requestServerPivot(
                this.getPivotView()!.kernel.config,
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
        this.assertCanMutate(true);
        const rows = this.rowModel;
        if (!isAsyncRowModel(rows)) throw new Error('Retry requires an asynchronous row model');
        if (this.remotePivot.retry() || this.getPivotRequestState().status !== 'idle') return;
        if (rows.kind === 'viewport') this.resetDatasource(rows.prepareRefresh());
        else this.runValueProcessing(() => rows.retryFailedRows());
    }
    private resetDatasource(candidate: Readonly<PreparedRemoteState>): void {
        if (
            this.rowModel instanceof RemoteRowModel &&
            this.rowModel.ownsPreparedConfiguration(candidate) &&
            this.hierarchyRuntime
        ) {
            const state = candidate.hierarchyStore?.getHierarchyState();
            if (!state || state.mode !== 'group')
                throw new Error('Expected prepared server hierarchy refresh');
            this.installRemoteHierarchyRuntime(
                this.hierarchyRuntime,
                state,
                this.hierarchyState!,
                'api',
                null,
                undefined,
                undefined,
                candidate,
            );
            return;
        }
        const previousState = this.getState();
        const change = paginationStatesEqual(previousState.pagination, candidate.pagination)
            ? null
            : this.stateModel.preparePatch({ version: 1, pagination: candidate.pagination });
        const identity = this.prepareIdentity(this.rowModel);
        const columns = this.prepareColumns(undefined, candidate.rowCount);
        const sourceTransition = this.hooks.prepareRowHeights
            ? this.prepareSourceHeightTransition('empty', this.rowModel)
            : undefined;
        const presentation = this.preparePresentation(
            change?.state ?? this.stateModel.getCommittedState(),
            columns,
            candidate.rowCount,
            candidate.totalRowCount,
            this.rowModel,
            undefined,
            candidate.totalRowCount,
            undefined,
            undefined,
            undefined,
            sourceTransition?.transition,
            this.hooks.detailEnabled || this.spanCommands?.hasDeclarations
                ? { identity }
                : undefined,
        );
        const selection =
            this.selectionModel?.prepareSelection([], [], identity.getSelectionIdentity()) ?? null;
        const focus = this.focusModel.prepareReconcile({
            rowCount: candidate.rowCount,
            colIds: this.getReconciliationColumns(presentation.layout),
            previousColIds: this.getReconciliationColumns(this.columnModel.getLayoutSnapshot()),
            row: null,
        });
        this.runValueProcessing(
            sourceTransition
                ? (): void => {
                      candidate.commit();
                      sourceTransition.publish();
                  }
                : candidate.commit,
        );
        if (change) this.stateModel.commitPrepared(change);
        this.commitIdentity(identity);
        if (selection) this.selectionModel!.commitPrepared(selection);
        this.retainSelectedIdentities();
        if (columns) this.columnModel.commitPrepared(columns);
        this.commitReconciledFocus(focus);
        this.finishMutation({
            source: 'api',
            state: change?.state ?? this.stateModel.getCommittedState(),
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
        const rows = this.rowModel;
        if (!isAsyncRowModel(rows)) return null;
        const ready = this.runDatasourceCallback(() => this.remotePivot.getReady());
        this.emitRemotePivotStatus();
        if (ready) {
            try {
                this.commitServerPivot(ready.intent, ready.generation);
            } catch (cause) {
                if (this.getPivotRequestState().status === 'idle') throw cause;
                this.remotePivot.reject({
                    code:
                        cause instanceof RemotePivotValidationError
                            ? cause.code
                            : 'preparationFailed',
                    message: cause instanceof Error ? cause.message : String(cause),
                });
            }
        }
        const frames = (this.datasourceFrames ??= new DatasourceFrameCoordinator());
        const token = frames.prepare(rows, getInvalidationKey);
        if (!token) return null;
        const store = rows instanceof RemoteRowModel ? rows.getPivotStore() : null;
        if (store)
            return this.prepareServerPivotDatasourceFrame(store, frames, token, getInvalidationKey);
        const commandVersion = this.transactionVersion;
        const assertCommandCurrent = (): void => {
            if (commandVersion !== this.transactionVersion)
                throw new Error('Stale datasource command context');
        };
        const rejectPreparation = (): void => {
            // A superseded candidate says nothing about the validity of the new context.
            if (commandVersion !== this.transactionVersion) frames.discardPreparation(token);
            else frames.rejectPreparation(token, getInvalidationKey?.() ?? '');
        };
        try {
            const previousState = this.getState();
            const pagination = rows.getPaginationState();
            const change = paginationStatesEqual(previousState.pagination, pagination)
                ? null
                : this.stateModel.preparePatch({ version: 1, pagination });
            const state = change?.state ?? this.stateModel.getCommittedState();
            const acceptedIdentity = this.getIdentityModel();
            const hierarchy =
                rows instanceof RemoteRowModel && rows.getHierarchyStore()
                    ? (this.getHierarchyView() ?? undefined)
                    : undefined;
            const identity =
                hierarchy?.getIdentity() ??
                (acceptedIdentity.isSourceCurrent()
                    ? acceptedIdentity
                    : this.prepareIdentity(rows));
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
                        const spans = this.spanCommands?.hasDeclarations
                            ? this.prepareSpanChange(
                                  layout,
                                  hierarchy?.getCounts().pageNodes ?? rows.getDisplayedRowCount(),
                                  rows,
                                  { hierarchy, identity },
                              )
                            : undefined;
                        const entries =
                            this.selectionModel?.getRowEntries().flatMap((entry) => {
                                const sourceIndex = identity.getSourceIndexById(entry.rowId);
                                return sourceIndex === undefined
                                    ? []
                                    : [{ rowId: entry.rowId, sourceIndex }];
                            }) ?? [];
                        const ranges = this.reconcileRanges(rows, identity);
                        const hierarchySelection = hierarchy
                            ? this.prepareHierarchySelection(
                                  hierarchy,
                                  layout,
                                  'datasource',
                                  undefined,
                                  presentation,
                              )
                            : undefined;
                        let selection =
                            hierarchySelection?.change ??
                            this.selectionModel?.prepareSelection(
                                entries,
                                ranges,
                                identity.getSelectionIdentity(),
                            ) ??
                            null;
                        if (!hierarchy && presentation?.fullWidth)
                            selection = this.runDatasourceCallback(() =>
                                this.prepareContentSelection(selection, presentation, identity),
                            );
                        const focus = hierarchy
                            ? this.prepareHierarchyFocusReconcile(hierarchy, layout, presentation)
                            : this.prepareFocusReconcile(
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
                                if (this.destroyed) {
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
                                        this.acceptedDatasourceFrame === record
                                    )
                                        this.acceptedDatasourceFrame = null;
                                }
                            },
                        };
                        return {
                            commit: (): void => {
                                if (transactionVersion >= 0)
                                    throw new Error('Datasource frame already committed');
                                if (this.rowModel !== rows)
                                    throw new Error('Stale datasource frame');
                                assertCommandCurrent();
                                preparedDetail?.assertCanCommit();
                                preparedPins?.assertCanCommit();
                                spans?.assertCanCommit();
                                if (
                                    this.acceptedDatasourceFrame &&
                                    !this.acceptedDatasourceFrame.isDelivered()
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
                                    if (change) this.stateModel.commitPrepared(change);
                                    if (identity !== acceptedIdentity)
                                        this.commitIdentity(identity);
                                    if (hierarchy) {
                                        this.hierarchy = hierarchy;
                                        this.acceptRemoteHierarchyOwner();
                                        this.selectionModel = hierarchySelection!.model;
                                    }
                                    this.clearRemoteReadView();
                                    if (selection) this.selectionModel!.commitPrepared(selection);
                                    this.retainSelectedIdentities();
                                    this.commitReconciledFocus(focus);
                                    preparedDetail?.commit();
                                    preparedPins?.accept();
                                    this.acceptSpanChange(spans);
                                    transactionVersion = ++this.transactionVersion;
                                    this.modelVersion++;
                                    deliver = this.prepareMutationDelivery({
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
                                    this.acceptedDatasourceFrame = record;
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
        if (!this.remotePivotStatusDirty) return;
        this.remotePivotStatusDirty = false;
        const data = this.getDatasourceState();
        if (!data) return;
        const status = this.getPivotRequestState();
        const base = {
            source: 'datasource',
            state: this.getState(),
            ...this.getVersions(),
        } as const;
        this.emitEvents([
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
        token: Readonly<import('./DatasourceFrameCoordinator').DatasourceFrameToken>,
        getInvalidationKey?: () => string,
    ): Readonly<PreparedDatasourceFrame<T>> {
        const previousView = this.getPivotView()!;
        const rejectPreparation = (): void =>
            frames.rejectPreparation(token, getInvalidationKey?.() ?? '');
        try {
            if (previousView.kernel.base.sourceRevision !== store.getRevision()) {
                this.commitServerPivot(
                    {
                        options: store.getConfig(),
                        source: 'datasource',
                        processing: this.stateModel.getCommittedState(),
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
        const versions = this.getVersions();
        const state = this.stateModel.getCommittedState();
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
                            if (delivered || this.destroyed) return;
                            delivered = true;
                            const event = deliver;
                            deliver = null;
                            event?.();
                        } finally {
                            if (accepted && this.acceptedDatasourceFrame === record)
                                this.acceptedDatasourceFrame = null;
                        }
                    },
                };
                return {
                    commit: (): void => {
                        if (this.transactionVersion !== versions.transactionVersion)
                            throw new Error('Stale server pivot frame');
                        frames.accept(token, () => {
                            presentation?.pinnedRows?.accept();
                            presentation?.preparedDetail?.commit();
                            const data = this.getDatasourceState();
                            if (data)
                                deliver = this.prepareMutationDelivery({
                                    source: 'datasource',
                                    change: null,
                                    columns: null,
                                    previousState: this.getState(),
                                    rowMutation: false,
                                    datasource: data,
                                    committedVersion: versions.transactionVersion,
                                });
                            this.acceptedDatasourceFrame = record;
                        });
                    },
                    emit: (accepted = true): void => record.emit(accepted),
                };
            },
        });
    }

    isDatasourceFrameBlocked(): boolean {
        return this.datasourceFrames?.isBlocked() ?? false;
    }

    hasPendingDatasourcePresentation(): boolean {
        return this.acceptedDatasourceFrame !== null;
    }

    completeDatasourcePresentation(): void {
        this.acceptedDatasourceFrame?.emit(true);
    }

    emitAcceptedDatasourceEvents(): void {
        this.acceptedDatasourceFrame?.emit(false);
    }

    getEditSession(): Readonly<EditSession> | null {
        return this.editModel?.getSnapshot() ?? null;
    }

    private isEditedFocus(focus: Readonly<FocusPosition>): boolean {
        const edit = this.getEditSession();
        return Boolean(
            edit &&
            focus?.kind === 'cell' &&
            !focus.node &&
            focus.colId === edit.colId &&
            focus.displayIndex === edit.displayIndex &&
            (!this.getIdentityModel().hasExplicitIdentity() || focus.rowId === edit.rowId),
        );
    }

    startEditing(
        cell: Readonly<CellAddress>,
        source: GridEventSource = 'api',
        focus = false,
    ): boolean {
        if (this.getPivotView()) return false;
        this.assertCanMutate();
        if (
            !cell ||
            typeof cell !== 'object' ||
            Array.isArray(cell) ||
            Reflect.ownKeys(cell).some((key) => key !== 'row' && key !== 'colId')
        )
            throw new TypeError('Edit address requires row and colId');
        const requested = cell.colId;
        assertRowAddress(cell.row);
        const address: Readonly<RowAddress> =
            cell.row.rowId !== undefined
                ? { rowId: cell.row.rowId }
                : { displayIndex: cell.row.displayIndex! };
        const requestedColumn = this.columnModel.getColumnById(requested);
        if (!requestedColumn) throw new Error(`Unknown column "${requested}"`);
        if (!requestedColumn.isVisible || requestedColumn.kind !== undefined) return false;
        let displayIndex = this.resolveRowAddress(address, true);
        if (displayIndex === undefined) return false;
        const span = this.getSpanProjection().getSpanForCell(displayIndex, requested);
        const colId = span?.anchor.colId ?? requested;
        displayIndex = span?.displayIndex ?? displayIndex;
        const column =
            colId === requested ? requestedColumn : this.columnModel.getColumnById(colId)!;
        if (
            this.hooks.getFullWidthAddress &&
            this.runValueProcessing(() => this.hooks.getFullWidthAddress!(displayIndex))
        )
            return false;
        if (this.hooks.assertCellRows)
            this.runValueProcessing(() => this.hooks.assertCellRows!(displayIndex, displayIndex));
        const pending = this.prepareInteractionSource(source);
        const hierarchy = pending?.hierarchy ?? this.getHierarchyView();
        const identity = hierarchy?.getIdentity() ?? this.getIdentityModel();
        let candidate: Omit<EditSession, 'token' | 'validationMessage'> | null;
        let editor: PreparedGridEditor | undefined;
        let focusChange: Readonly<FocusChange> | null = null;
        try {
            candidate = this.runValueProcessing(() => {
                const sourceIndex = hierarchy
                    ? hierarchy.getSourceIndex(displayIndex)
                    : this.rowModel.getSourceIndex(displayIndex);
                const data =
                    sourceIndex === undefined ? undefined : this.rowModel.getSourceRow(sourceIndex);
                if (sourceIndex === undefined || data === undefined) return null;
                const rowId = identity.getRowId(sourceIndex, data);
                if (rowId === undefined) return null;
                const dataEpoch = identity.getDataEpoch();
                const value = inspectEditableValue(
                    column,
                    Object.freeze({ data, colId, sourceIndex, rowId, dataEpoch, origin: 'edit' }),
                    this.valueService,
                    !(this.rowModel instanceof ClientSideRowModel),
                );
                const prepared =
                    value === null
                        ? null
                        : {
                              rowId,
                              colId,
                              sourceIndex,
                              displayIndex,
                              dataEpoch,
                              modelVersion: this.modelVersion,
                              initialValue: value.value,
                          };
                if (prepared) {
                    const preparedEditor = this.hooks.prepareEditor?.(
                        Object.freeze(prepared),
                        data,
                        column,
                    );
                    if (preparedEditor === false) return null;
                    editor = preparedEditor;
                }
                return prepared;
            });
            if (candidate && focus) {
                const position = {
                    kind: 'cell' as const,
                    rowId: identity.hasExplicitIdentity()
                        ? candidate.rowId
                        : String(candidate.sourceIndex),
                    displayIndex: candidate.displayIndex,
                    colId: candidate.colId,
                };
                if (!this.hooks.canFocus) throw new Error('Grid focus bridge is not configured');
                if (!this.hooks.canFocus(position)) candidate = null;
                else {
                    focusChange = this.focusModel.prepareFocus(position);
                    if (
                        !this.requestVisibility({
                            colId: position.colId,
                            displayIndex: position.displayIndex,
                            alignment: 'nearest',
                            preserveVisibleSpan: true,
                        })
                    )
                        candidate = null;
                }
            }
            if (candidate) {
                pending?.assertCanCommit();
                if (pending?.selection) pending.model!.assertCanCommit(pending.selection);
                focusChange = focus ? focusChange : (pending?.focus ?? null);
                if (focusChange) this.focusModel.assertCanCommit(focusChange);
            }
        } catch (error) {
            const errors: unknown[] = [error];
            try {
                editor?.dispose();
            } catch (cleanup) {
                errors.push(cleanup);
            }
            this.emitValueErrors(
                errors.filter(
                    (entry): entry is GridValueError | RowIdentityError =>
                        entry instanceof GridValueError || entry instanceof RowIdentityError,
                ),
                source,
            );
            throw errors.length === 1
                ? error
                : new AggregateError(errors, 'Edit preparation and cleanup failed');
        }
        if (candidate === null) {
            try {
                editor?.dispose();
            } catch (error) {
                if (error instanceof GridValueError) this.emitValueError(error, source);
                throw error;
            }
            return false;
        }
        const previousState = pending ? this.getState() : undefined;
        const previous = this.getEditSession();
        if (pending) {
            this.acceptInteractionSource(pending);
            if (pending.selection) pending.model!.commitPrepared(pending.selection);
            this.retainSelectedIdentities();
        }
        this.editModel ??= new EditModel();
        const session = this.editModel.start(candidate);
        editor?.accept(session);
        if (focusChange) this.focusModel.commitPrepared(focusChange);
        if (focus || pending) {
            this.stampFocusProjection(this.focusModel.getCommittedFocus());
            this.cellAnchor = null;
        }
        this.publishEditChange(
            previous,
            'start',
            source,
            focusChange,
            pending?.selection,
            previousState,
        );
        return true;
    }

    commitEditing(newValue: unknown): Readonly<CellMutationResult> | null {
        this.assertCanMutate();
        const session = this.getEditSession();
        if (!session) return null;
        this.committingEditToken = session.token;
        let result: Readonly<CellMutationResult>;
        try {
            result = this.applyCellChanges(
                [
                    {
                        cell: { row: { displayIndex: session.displayIndex }, colId: session.colId },
                        newValue,
                    },
                ],
                {
                    origin: 'edit',
                    dataEpoch: session.dataEpoch,
                    modelVersion: session.modelVersion,
                },
            );
        } finally {
            this.committingEditToken = null;
        }
        if (this.getEditSession()?.token !== session.token) return result;
        if (
            result.status === 'invalid' ||
            result.status === 'readonly' ||
            result.status === 'unavailable'
        ) {
            this.editModel!.invalidate(result.message);
            this.publishEditChange(session, 'validation', 'ui');
        } else {
            this.editModel!.stop();
            this.publishEditChange(session, result.status === 'stale' ? 'stale' : 'commit', 'ui');
        }
        return result;
    }

    invalidateEditing(message: string): void {
        this.assertCanMutate();
        if (typeof message !== 'string' || !message.trim())
            throw new TypeError('Edit validation message must be nonblank');
        const previous = this.getEditSession();
        if (!previous) return;
        this.editModel!.invalidate(message);
        this.publishEditChange(previous, 'validation', 'ui');
    }

    cancelEditing(
        reason: EditSessionChangeReason = 'cancel',
        source: GridEventSource = 'api',
    ): boolean {
        this.assertCanMutate();
        const previous = this.editModel?.stop();
        if (!previous) return false;
        this.publishEditChange(previous, reason, source);
        return true;
    }

    private createEditEvent(
        previousSession: Readonly<EditSession>,
        reason: EditSessionChangeReason,
        source: GridEventSource,
    ): Readonly<EditSessionChangedEvent> {
        return Object.freeze({
            type: 'editSessionChanged',
            source,
            state: this.getState(),
            ...this.getVersions(),
            session: this.getEditSession(),
            previousSession,
            reason,
        });
    }

    private publishEditChange(
        previousSession: Readonly<EditSession> | null,
        reason: EditSessionChangeReason,
        source: GridEventSource,
        focusChange: Readonly<FocusChange> | null = null,
        selection: Readonly<SelectionChange> | null = null,
        previousState?: Readonly<GridState>,
    ): void {
        this.transactionVersion++;
        this.hooks.scheduleRender();
        this.emitEvents([
            Object.freeze({
                type: 'editSessionChanged',
                source,
                state: this.getState(),
                ...this.getVersions(),
                session: this.getEditSession(),
                previousSession,
                reason,
            }),
            ...this.createInteractionEvents(source, selection, focusChange, previousState),
        ]);
    }

    private createInteractionEvents(
        source: GridEventSource,
        selection: Readonly<SelectionChange> | null,
        focus: Readonly<FocusChange> | null,
        previousState?: Readonly<GridState>,
    ): GridEventMap[GridEventType][] {
        const changedSelection =
            selection?.selection !== selection?.previousSelection ? selection : null;
        const base = { source, state: this.getState(), ...this.getVersions() };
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

    getVersions(): Readonly<GridCommandVersions> {
        return Object.freeze({
            selectionVersion: this.selectionModel?.getVersion() ?? 0,
            focusVersion: this.focusModel.getVersion(),
            transactionVersion: this.transactionVersion,
            modelVersion: this.modelVersion,
            processingVersion: this.processingVersion,
            layoutVersion: this.columnModel.getLayoutSnapshot().layoutVersion,
        });
    }

    /** Payload/status updates do not invalidate coordinates within the same source epoch. */
    getRowProjectionStamp(): string {
        const rows = this.rowModel;
        const identity = this.getIdentityModel();
        const source = isAsyncRowModel(rows)
            ? rows.getSourceIdentityRevision()
            : rows.getDataVersion();
        return `${identity.getDataEpoch()}:${source}:${rows.getMappingVersion()}:${this.processingVersion}`;
    }

    applyRowTransaction(
        transaction: Readonly<RowDataTransaction<T>>,
    ): Readonly<RowTransactionResult> {
        return this.applyRowTransactions([transaction]);
    }

    getHistoryState(): Readonly<HistoryState> {
        return (
            this.historyModel?.getState() ??
            Object.freeze({
                enabled: this.historyOptions !== false,
                undoCount: 0,
                redoCount: 0,
                retainedRows: 0,
                retainedCells: 0,
                version: 0,
            })
        );
    }

    getFillStamp(): string {
        const v = this.getVersions();
        return `${v.modelVersion}:${v.processingVersion}:${v.layoutVersion}:${v.selectionVersion}:${v.focusVersion}:${v.transactionVersion}`;
    }

    getFillSelection(): Readonly<FillSelection> | null {
        if (!this.fillOptions || !this.cellSelection || this.cellSelection.mode !== 'range')
            return null;
        const stamp = this.getFillStamp();
        if (this.fillSelectionCache?.stamp === stamp) return this.fillSelectionCache.value;
        this.fillSelectionCache = { stamp, value: null };
        if (this.getEditSession()) return null;
        const selection = this.getSelectionState();
        if (selection.ranges.length !== 1) return null;
        const options = this.fillOptions;
        let bounds: Readonly<FillSelection> | null;
        try {
            bounds = this.withIdentityErrors('ui', () =>
                prepareFillSelection(
                    this.getClipboardContext(),
                    this.columnModel,
                    options.maxCells,
                ),
            );
        } catch (error) {
            if (error instanceof RangeError) return null;
            throw error;
        }
        this.fillSelectionCache.value = bounds;
        return bounds;
    }

    fillSelectionFromKeyboard(axis: 'down' | 'right'): void {
        this.assertCanMutate();
        if (this.getFocusPosition()?.kind === 'region') return;
        const target = this.getFillSelection();
        if (!target) {
            if (this.fillOptions && this.getSelectionState().ranges.length)
                this.emitDataCommandError(
                    'fill',
                    new Error('Fill requires one bounded rectangular selection'),
                    'ui',
                    'Fill',
                );
            return;
        }
        this.fillSelectionFromUi(
            {
                start: target.start,
                end:
                    axis === 'down'
                        ? { displayIndex: target.start.displayIndex, colId: target.end.colId }
                        : { displayIndex: target.end.displayIndex, colId: target.start.colId },
            },
            target,
        );
    }

    fillSelectionFromUi(source: Readonly<FillSelection>, target: Readonly<FillSelection>): void {
        const range = (value: Readonly<FillSelection>): Readonly<FillRange> => ({
            start: { row: { displayIndex: value.start.displayIndex }, colId: value.start.colId },
            end: { row: { displayIndex: value.end.displayIndex }, colId: value.end.colId },
        });
        try {
            const result = this.fillCells(range(source), range(target));
            if (
                result &&
                (result.status === 'readonly' ||
                    result.status === 'invalid' ||
                    result.status === 'unavailable')
            )
                this.emitDataCommandError('fill', new Error(result.message), 'ui', 'Fill');
        } catch (error) {
            if (error instanceof AggregateError) throw error;
            if (!(error instanceof GridValueError || error instanceof RowIdentityError))
                this.emitDataCommandError('fill', error, 'ui', 'Fill');
        }
    }

    fillCells(
        source: Readonly<FillRange>,
        target: Readonly<FillRange>,
    ): Readonly<CellMutationResult> | null {
        if (this.getPivotView())
            return Object.freeze({
                status: 'readonly',
                index: 0,
                message: 'Pivot results are read-only',
            });
        this.assertCanMutate();
        const options = this.fillOptions;
        if (!options) return null;
        let prepared:
            | { readonly changes: readonly Readonly<CellValueChange>[] }
            | { readonly result: Readonly<CellMutationResult> };
        try {
            prepared = this.runValueProcessing(() =>
                prepareFillMutation({
                    model: this.rowModel,
                    identity: this.getIdentityModel(),
                    context: this.getClipboardContext(),
                    layout: this.columnModel.getLayoutSnapshot(),
                    columns: this.columnModel,
                    values: this.valueService,
                    maxCells: options.maxCells,
                    source,
                    target,
                }),
            );
        } catch (error) {
            if (error instanceof GridValueError || error instanceof RowIdentityError)
                this.emitValueError(error, 'ui');
            throw error;
        }
        return 'result' in prepared
            ? prepared.result
            : this.applyCellChanges(prepared.changes, { origin: 'fill' });
    }

    clearHistory(): boolean {
        this.assertCanMutate();
        if (!this.historyModel?.clear()) return false;
        this.transactionVersion++;
        this.emitEvents([
            Object.freeze({
                type: 'historyChanged',
                source: 'api',
                state: this.getState(),
                ...this.getVersions(),
                reason: 'clear',
                history: this.getHistoryState(),
            }),
        ]);
        return true;
    }

    undo(source: GridEventSource = 'api'): Readonly<HistoryResult> {
        return this.replayHistory('undo', source);
    }

    redo(source: GridEventSource = 'api'): Readonly<HistoryResult> {
        return this.replayHistory('redo', source);
    }

    private replayHistory(
        direction: HistoryDirection,
        source: GridEventSource,
    ): Readonly<HistoryResult> {
        this.assertCanMutate();
        if (this.historyOptions === false) return Object.freeze({ status: 'disabled' });
        const replay = this.historyModel?.prepare(direction);
        if (!replay) return Object.freeze({ status: 'empty' });
        const previous = this.rowModel;
        if (!(previous instanceof ClientSideRowModel))
            throw new Error('History requires owned rows');
        const identity = this.getIdentityModel();
        const epoch = identity.getDataEpoch();
        if (epoch !== replay.record.value.dataEpoch) throw new Error('History data epoch is stale');
        const { candidate, cellChanges, tree } = prepareHistoryMutation({
            previous,
            identity,
            replay,
            inventory: this.treeInventory,
            runIdentity: <R>(work: () => R): R => this.withIdentityErrors(source, work),
            runValue: <R>(work: () => R): R => this.runValueProcessing(work),
        });
        const transaction = this.commitRowTransaction(
            previous,
            candidate,
            epoch,
            source,
            cellChanges ? { origin: direction, changes: cellChanges } : undefined,
            replay,
            tree,
        );
        return Object.freeze({ status: 'applied', direction, transaction });
    }

    applyRowTransactions(
        transactions: readonly Readonly<RowDataTransaction<T>>[],
    ): Readonly<RowTransactionResult> {
        this.assertCanMutate();
        const previous = this.rowModel;
        if (!(previous instanceof ClientSideRowModel))
            throw new Error('Row transactions require an owned client row model');
        const previousIdentity = this.getIdentityModel();
        const previousEpoch = previousIdentity.getDataEpoch();
        if (this.treeInventory) {
            if (!Array.isArray(transactions))
                throw new TypeError('Row transaction batch must be an array');
            const tree = this.withIdentityErrors('api', () =>
                prepareTreeTransactions(this.treeInventory!, transactions, previousIdentity),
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
        const candidate = this.withIdentityErrors('api', () =>
            prepareClientRowTransactions(previous, previousIdentity, transactions),
        );
        return this.commitRowTransaction(previous, candidate, previousEpoch, 'api');
    }

    applyCellChanges(
        changes: readonly Readonly<CellValueChange>[],
        options: Readonly<CellMutationOptions> = {},
    ): Readonly<CellMutationResult> {
        this.assertCanMutate();
        const config = this.runValueProcessing(() => snapshotCellMutationOptions(options));
        if (this.getPivotView() && config.origin !== 'api')
            return Object.freeze({
                status: 'readonly',
                index: 0,
                message: 'Pivot results are read-only',
            });
        const hierarchy = this.getPivotView() ? this.hierarchy : this.getHierarchyView();
        const identity = hierarchy?.getIdentity() ?? this.getIdentityModel();
        const dataEpoch = identity.getDataEpoch();
        if (
            (config.dataEpoch !== undefined && config.dataEpoch !== dataEpoch) ||
            (config.modelVersion !== undefined && config.modelVersion !== this.modelVersion)
        )
            return Object.freeze({ status: 'stale' });
        const origin = config.origin!;
        const source = origin === 'api' ? 'api' : 'ui';
        let prepared: ReturnType<typeof prepareCellChanges<T>>;
        try {
            prepared = this.runValueProcessing(() =>
                prepareCellChanges(
                    changes,
                    config,
                    this.rowModel,
                    identity,
                    this.columnModel,
                    this.valueService,
                    hierarchy
                        ? (index): number | undefined => hierarchy.getSourceIndex(index)
                        : undefined,
                ),
            );
        } catch (error) {
            if (error instanceof GridValueError || error instanceof RowIdentityError)
                this.emitValueError(error, source);
            throw error;
        }
        const result = prepared.result;
        if (result.status === 'requested') {
            const pending = this.prepareInteractionSource(source);
            pending?.assertCanCommit();
            if (pending?.selection) pending.model!.assertCanCommit(pending.selection);
            const previousState = pending ? this.getState() : undefined;
            if (pending) {
                this.acceptInteractionSource(pending);
                if (pending.selection) pending.model!.commitPrepared(pending.selection);
                if (pending.focus) this.commitReconciledFocus(pending.focus);
                this.retainSelectedIdentities();
            }
            const session = this.getEditSession();
            const previousEdit =
                session?.token === this.committingEditToken ? this.editModel!.stop() : null;
            if (previousEdit || pending) {
                // Request delivery is accepted before observers run, just like an owned commit.
                this.transactionVersion++;
                this.hooks.scheduleRender();
            }
            this.emitEvents([
                ...this.createInteractionEvents(
                    source,
                    pending?.selection ?? null,
                    pending?.focus ?? null,
                    previousState,
                ),
                Object.freeze({
                    type: 'cellEditRequest',
                    source,
                    state: this.getState(),
                    ...this.getVersions(),
                    requestId: ++this.editRequestSerial,
                    dataEpoch,
                    origin,
                    changes: result.changes,
                }),
                ...(previousEdit ? [this.createEditEvent(previousEdit, 'commit', source)] : []),
            ]);
            return result;
        }
        if (result.status !== 'applied') return result;
        const previous = this.rowModel;
        if (!(previous instanceof ClientSideRowModel))
            throw new Error('Cell writes require owned rows');
        const { candidate, accepted, tree } = prepareOwnedCellMutation({
            previous,
            identity,
            updates: prepared.updates,
            changes: result.changes,
            inventory: this.treeInventory,
            runIdentity: <R>(work: () => R): R => this.withIdentityErrors(source, work),
        });
        this.commitRowTransaction(
            previous,
            candidate,
            dataEpoch,
            source,
            {
                origin,
                changes: accepted.changes,
            },
            undefined,
            tree,
        );
        return accepted;
    }

    private commitRowTransaction(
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
        if (this.getPivotView()) {
            let accepted = false;
            try {
                const report = this.withIdentityErrors(source, () =>
                    describeRowTransaction(candidate, previousEpoch),
                );
                if (candidate.kind === 'unchanged') return report;
                this.commitPivotCommand(this.getPivotView()!.kernel.config, source, undefined, {
                    previous,
                    candidate,
                    transaction: candidate,
                    previousEpoch,
                    report,
                    cellChanges,
                    replay,
                });
                accepted = true;
                return report;
            } finally {
                if (
                    !accepted &&
                    candidate.kind === 'changed' &&
                    this.rowModel !== candidate.rowModel
                )
                    candidate.identity.destroy();
            }
        }
        if (this.hierarchy) {
            try {
                const report = this.withIdentityErrors(source, () =>
                    describeRowTransaction(candidate, previousEpoch),
                );
                if (candidate.kind === 'unchanged') return report;
                if (this.hierarchyRuntime!.mode === 'tree' && !tree)
                    throw new Error(
                        'Tree source mutation requires its prepared sidecar participant',
                    );
                const current = this.getClientHierarchy();
                if (!current) throw new Error('Row transactions require client hierarchy');
                const command = this.runValueProcessing(() =>
                    prepareGridHierarchy(
                        {
                            ...current.getBuildContext().input,
                            ...this.pinnedHierarchyOptions(),
                            rowModel: candidate.rowModel,
                            identity: candidate.identity,
                            tree: tree?.inventory,
                        },
                        this.hierarchyState!,
                        current,
                        candidate,
                    ),
                );
                this.commitHierarchyView(command, source, null, undefined, {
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
                if (candidate.kind === 'changed' && this.rowModel !== candidate.rowModel)
                    candidate.identity.destroy();
                throw error;
            }
        }
        let committed = false;
        try {
            const report = this.withIdentityErrors(source, () =>
                describeRowTransaction(candidate, previousEpoch),
            );
            if (candidate.kind === 'unchanged') return report;
            const previousState = this.getState();
            const state = this.stateModel.getCommittedState();
            const result = this.createClientView(candidate.rowModel, state, source);
            const processingVersion = this.processingVersion + 1;
            // This model is still unpublished; a later preparation failure discards it.
            candidate.rowModel.commitDisplayView(result.view, processingVersion, 'owned');
            const stateChange = paginationStatesEqual(state.pagination, result.pagination)
                ? null
                : this.stateModel.preparePatch({ version: 1, pagination: result.pagination });
            const columns = this.prepareColumns(undefined, result.view.windowLength);
            const presentation = this.preparePresentation(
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
                this.hooks.detailEnabled || this.spanCommands?.hasDeclarations
                    ? { identity: candidate.identity }
                    : undefined,
            );
            const selection = this.prepareSelectionReconcile(
                candidate.rowModel,
                candidate.identity,
                source,
                result.view,
                undefined,
                false,
                presentation,
            );
            const focus = this.prepareFocusReconcile(
                candidate.rowModel,
                candidate.identity,
                presentation.layout,
                result.view.windowLength,
                source,
                result.view,
                undefined,
                presentation,
            );
            const commitRenderer = this.hooks.prepareRowTransaction
                ? this.runValueProcessing(() =>
                      this.hooks.prepareRowTransaction!(previous, candidate.rowModel),
                  )
                : undefined;
            const history =
                this.historyOptions !== false && !replay
                    ? this.withIdentityErrors(source, () =>
                          prepareRowHistory(
                              candidate,
                              previousEpoch,
                              this.historyOptions as Readonly<Required<HistoryOptions>>,
                              cellChanges?.changes,
                              tree,
                          ),
                      )
                    : null;
            committed = true;
            this.processingVersion = processingVersion;
            if (stateChange) this.stateModel.commitPrepared(stateChange);
            this.replaceRowModel(candidate.rowModel);
            this.treeInventory = tree?.inventory;
            this.commitIdentity(candidate.identity);
            if (selection) this.selectionModel!.commitPrepared(selection);
            this.retainSelectedIdentities();
            if (columns) this.columnModel.commitPrepared(columns);
            this.commitReconciledFocus(focus);
            this.cellAnchor = null;
            commitRenderer?.();
            let historyReason: HistoryChangedEvent['reason'] | undefined;
            if (replay) {
                this.historyModel!.accept(replay);
                historyReason = replay.direction;
            } else if (history) {
                this.historyModel ??= new UndoRedoModel(
                    this.historyOptions as Readonly<Required<HistoryOptions>>,
                );
                this.historyModel.push(history, history);
                historyReason = 'record';
            } else if (this.historyModel?.clear()) {
                historyReason =
                    candidate.identity.getDataEpoch() === previousEpoch ? 'limit' : 'dataChange';
            }
            this.finishMutation({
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

    private replaceHierarchySource(
        rows: readonly T[],
        tree?: Readonly<PreparedTreeInventory<T>>,
        refresh = false,
    ): void {
        const previous = this.rowModel;
        const remote = previous instanceof RemoteRowModel && previous.kind === 'serverSide';
        if ((!(previous instanceof ClientSideRowModel) && !remote) || !this.hierarchy)
            throw new Error('Hierarchy source is not initialized');
        // A staged owner carries the future data version without invalidating accepted caches.
        const rowModel = new ClientSideRowModel(rows, undefined, previous.getDataVersion() + 1);
        const nextTree = tree
            ? this.runValueProcessing(() =>
                  refresh
                      ? prepareTreeRefresh(tree, rowModel)
                      : Object.freeze({ ...tree, rowModel }),
              )
            : undefined;
        const identity = this.prepareIdentity(rowModel);
        const previousEpoch = this.getIdentityModel().getDataEpoch();
        const owner = remote
            ? new HierarchyStateModel(this.getGroupingState())
            : this.hierarchyState!;
        try {
            const current = this.getClientHierarchy();
            const state = owner.getSnapshot();
            if (state.mode === 'flat')
                throw new Error('Source replacement requires active hierarchy');
            const command = this.runValueProcessing(() =>
                prepareGridHierarchy(
                    {
                        ...(current?.getBuildContext().input ?? {
                            columnModel: this.columnModel,
                            valueService: this.valueService,
                            runtime: this.hierarchyRuntime!,
                            state,
                            processing: this.stateModel.getCommittedState(),
                            rowHeights: this.rowHeights,
                        }),
                        rowModel,
                        identity,
                        tree: nextTree,
                        ...this.pinnedHierarchyOptions(),
                    },
                    owner,
                    current ?? undefined,
                ),
            );
            this.commitHierarchyView(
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
                this.hierarchyRuntime!,
                owner,
            );
        } catch (error) {
            if (this.rowModel !== rowModel) identity.destroy();
            if (owner !== this.hierarchyState) owner.destroy();
            throw error;
        }
    }

    setRowData(rowData: readonly T[]): void {
        if (this.getPivotView()?.isRemote())
            throw new Error('Server pivot requires a datasource for row replacement');
        if (this.getPivotView()) {
            this.assertCanMutate();
            const rows = new ClientSideRowModel(
                rowData,
                undefined,
                this.rowModel.getDataVersion() + 1,
            );
            const identity = this.prepareIdentity(rows);
            try {
                this.commitPivotCommand(this.getPivotView()!.kernel.config, 'api', undefined, {
                    previous: this.rowModel,
                    candidate: { rowModel: rows, identity },
                    previousEpoch: this.getIdentityModel().getDataEpoch(),
                });
            } finally {
                if (this.rowModel !== rows) identity.destroy();
            }
            return;
        }
        this.assertCanMutate();
        if (this.hierarchy) {
            if (!Array.isArray(rowData)) throw new TypeError('Client row data must be an array');
            let tree: Readonly<PreparedTreeInventory<T>> | undefined;
            const rows: readonly T[] = this.runValueProcessing(() => {
                if (this.hierarchyRuntime!.mode !== 'tree')
                    return Object.freeze(Array.from(rowData));
                tree = prepareTreeInput(
                    rowData,
                    { treeData: this.hierarchyRuntime!.treeData, identity: this.identityConfig },
                    this.treeInventory,
                );
                return tree.sourceRows;
            });
            this.replaceHierarchySource(rows, tree);
            return;
        }
        const previousState = this.getState();
        const nextRowModel = new ClientSideRowModel(rowData, this.rowIdGetter);
        const identity = this.prepareIdentity(nextRowModel);
        const state = this.stateModel.getSnapshot();
        const result = this.createClientView(nextRowModel, state, 'api');
        const stateChange = paginationStatesEqual(state.pagination, result.pagination)
            ? null
            : this.stateModel.preparePatch({
                  version: 1,
                  pagination: result.pagination,
              });
        const columns = this.prepareColumns(undefined, result.view.windowLength);
        const presentation = this.preparePresentation(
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
            this.hooks.detailEnabled || this.spanCommands?.hasDeclarations
                ? { identity }
                : undefined,
        );
        const selection = this.prepareSelectionReconcile(
            nextRowModel,
            identity,
            'api',
            result.view,
            undefined,
            false,
            presentation,
        );
        const focus = this.prepareFocusReconcile(
            nextRowModel,
            identity,
            presentation.layout,
            result.view.windowLength,
            'api',
            result.view,
            undefined,
            presentation,
        );
        nextRowModel.commitDisplayView(result.view, ++this.processingVersion, 'owned');
        if (stateChange) this.stateModel.commitPrepared(stateChange);
        this.replaceRowModel(nextRowModel);
        this.treeInventory = undefined;
        this.rowHeights = undefined;
        this.commitIdentity(identity);
        if (selection) this.selectionModel!.commitPrepared(selection);
        this.retainSelectedIdentities();
        if (columns) this.columnModel.commitPrepared(columns);
        this.commitReconciledFocus(focus);
        const historyReason = this.historyModel?.clear() ? 'dataChange' : undefined;
        this.finishMutation({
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
        this.assertCanMutate();
        if (this.hierarchy)
            throw new Error('Disable hierarchy before switching to a direct row source');
        const previousState = this.getState();
        const nextRowModel = new DirectRowModel(rowSource, this.rowIdGetter);
        const identity = this.prepareIdentity(nextRowModel);
        const stateChange = this.stateModel.preparePatch({
            version: 1,
            sort: [],
            filters: {},
            quickFilter: '',
            pagination: { enabled: false, page: 0, pageSize: DEFAULT_PAGE_SIZE },
        });
        const count = this.runValueProcessing(() => nextRowModel.getDisplayedRowCount());
        const columns = this.prepareColumns(undefined, count);
        const presentation = this.preparePresentation(
            stateChange?.state ?? this.stateModel.getCommittedState(),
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
            this.hooks.detailEnabled || this.spanCommands?.hasDeclarations
                ? { identity }
                : undefined,
        );
        const selection = this.prepareSelectionReconcile(
            nextRowModel,
            identity,
            'api',
            undefined,
            undefined,
            false,
            presentation,
        );
        const focus = this.prepareFocusReconcile(
            nextRowModel,
            identity,
            presentation.layout,
            count,
            'api',
            undefined,
            undefined,
            presentation,
        );
        this.replaceRowModel(nextRowModel);
        this.treeInventory = undefined;
        this.commitIdentity(identity);
        if (selection) this.selectionModel!.commitPrepared(selection);
        this.retainSelectedIdentities();
        if (stateChange) this.stateModel.commitPrepared(stateChange);
        if (columns) this.columnModel.commitPrepared(columns);
        this.commitReconciledFocus(focus);
        const historyReason = this.historyModel?.clear() ? 'dataChange' : undefined;
        this.finishMutation({
            source: 'api',
            state: stateChange?.state ?? this.stateModel.getSnapshot(),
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
        this.assertCanMutate(true);
        if (this.rowModel instanceof RemoteRowModel && this.rowModel.kind === 'serverSide') {
            const intent = this.remotePivot.getIntent();
            if (intent) {
                this.startServerPivotIntent(this.rowModel, 'refresh', intent);
                return;
            }
            const pivot = this.getPivotView();
            if (pivot) {
                this.requestServerPivot(pivot.kernel.config, 'refresh', 'api');
                return;
            }
        }
        if (this.getPivotView() && this.rowModel instanceof ClientSideRowModel) {
            const rows = Array.from(
                { length: this.rowModel.getSourceRowCount() },
                (_, index) => this.rowModel.getSourceRow(index)!,
            );
            this.setRowData(rows);
            return;
        }
        if (isAsyncRowModel(this.rowModel)) {
            this.resetDatasource(this.rowModel.prepareRefresh());
            return;
        }
        if (this.hierarchy) {
            const rows =
                this.treeInventory?.sourceRows ??
                Object.freeze(
                    Array.from(
                        { length: this.rowModel.getSourceRowCount() },
                        (_, index) => this.rowModel.getSourceRow(index)!,
                    ),
                );
            this.replaceHierarchySource(rows, this.treeInventory, true);
            return;
        }
        const sourceRows = this.rowModel;
        const previousTree = this.treeInventory;
        const nextTree =
            previousTree && sourceRows instanceof ClientSideRowModel
                ? this.runValueProcessing(() => prepareTreeRefresh(previousTree, sourceRows))
                : previousTree;
        const previousState = this.getState();
        const identity = this.prepareIdentity(
            this.rowModel,
            null,
            this.rowModel.getDataVersion() + 1,
        );
        let stateChange: GridStateChange | null = null;
        let result: Readonly<ClientDataResult> | null = null;
        if (this.rowModel instanceof ClientSideRowModel) {
            const state = this.stateModel.getSnapshot();
            result = this.createClientView(this.rowModel, state, 'api');
            if (!paginationStatesEqual(state.pagination, result.pagination)) {
                stateChange = this.stateModel.preparePatch({
                    version: 1,
                    pagination: result.pagination,
                });
            }
        }
        const count = result?.view.windowLength ?? this.captureDisplayedRowCount();
        const columns = this.prepareColumns(undefined, count);
        const presentation = this.preparePresentation(
            stateChange?.state ?? this.stateModel.getCommittedState(),
            columns,
            count,
            result?.view.totalRowCount,
            this.rowModel,
            undefined,
            undefined,
            result?.view,
            undefined,
            undefined,
            undefined,
            this.hooks.detailEnabled || this.spanCommands?.hasDeclarations
                ? { identity }
                : undefined,
        );
        const selection = this.prepareSelectionReconcile(
            this.rowModel,
            identity,
            'api',
            result?.view,
            undefined,
            false,
            presentation,
        );
        const focus = this.prepareFocusReconcile(
            this.rowModel,
            identity,
            presentation.layout,
            count,
            'api',
            result?.view,
            undefined,
            presentation,
        );
        if (result && this.rowModel instanceof ClientSideRowModel)
            this.rowModel.commitDisplayView(result.view, ++this.processingVersion, 'owned');
        if (stateChange) this.stateModel.commitPrepared(stateChange);
        if (columns) this.columnModel.commitPrepared(columns);
        this.rowModel.invalidate();
        this.treeInventory = nextTree;
        this.commitIdentity(identity);
        if (selection) this.selectionModel!.commitPrepared(selection);
        this.retainSelectedIdentities();
        this.commitReconciledFocus(focus);
        const historyReason = this.historyModel?.clear() ? 'dataChange' : undefined;
        this.finishMutation({
            source: 'api',
            state: stateChange?.state ?? this.stateModel.getSnapshot(),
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
        this.assertCanMutate();
        const server =
            this.rowModel instanceof RemoteRowModel && this.rowModel.kind === 'serverSide';
        let input = splitGridStateInput(
            server && source === 'stateRestore' ? snapshotGridRestoreIntent(state) : state,
            this.hooks.getDetailState?.(),
            this.hooks.getFullWidthAddress !== undefined,
            this.hooks.detailEnabled,
            true,
            true,
            (this.rowModel instanceof ClientSideRowModel ||
                (this.rowModel instanceof RemoteRowModel && this.rowModel.kind === 'serverSide')) &&
                this.hierarchyRuntime?.mode !== 'tree',
        );
        const currentFocus = this.getFocusPosition();
        if (
            input.focus === null &&
            !this.getPivotView() &&
            currentFocus?.kind !== 'fullWidth' &&
            currentFocus?.kind !== 'pivotResult' &&
            currentFocus?.kind !== 'region'
        )
            input = { ...input, focus: undefined };
        const rows = this.rowModel;
        if (rows instanceof RemoteRowModel && rows.kind === 'serverSide') {
            const view = this.getPivotView();
            const options = input.pivot?.enabled
                ? input.pivot
                : input.pivot?.enabled === false
                  ? false
                  : (view?.kernel.config ?? false);
            if (!options && !view && input.pivot?.enabled === false) this.cancelServerPivot();
            if (options || view) {
                const processing = input.processing;
                const current = this.stateModel.getCommittedState();
                const needsQuery =
                    !options ||
                    !view ||
                    (input.pivot?.enabled &&
                        (input.pivot.schema.schemaRevision !== view.kernel.schema.schemaRevision ||
                            JSON.stringify(normalizeServerPivot(input.pivot, this.columnModel)) !==
                                JSON.stringify(view.kernel.config))) ||
                    (input.hierarchy !== undefined &&
                        JSON.stringify(input.hierarchy) !==
                            JSON.stringify(this.getState().hierarchy)) ||
                    (processing.sort !== undefined &&
                        JSON.stringify(processing.sort) !== JSON.stringify(current.sort)) ||
                    (processing.filters !== undefined &&
                        JSON.stringify(processing.filters) !== JSON.stringify(current.filters)) ||
                    (processing.quickFilter !== undefined &&
                        processing.quickFilter !== current.quickFilter);
                if (needsQuery) {
                    this.requestServerPivot(
                        options,
                        source === 'stateRestore' ? 'restore' : 'setPivot',
                        source,
                        processing,
                        input,
                    );
                } else {
                    if (
                        processing.pagination !== undefined &&
                        this.getPivotRequestState().status !== 'idle'
                    )
                        this.cancelServerPivot();
                    this.commitPivotCommand(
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
                this.cancelServerPivot();
        }
        const previousPending = this.pendingPins;
        if (
            input.pinnedTotals !== undefined &&
            JSON.stringify(input.pinnedTotals) !==
                JSON.stringify(this.pinnedRowsController?.getSnapshot().totals ?? false)
        ) {
            const snapshot = this.ensurePinnedRowsController().getSnapshot();
            this.pendingPins = {
                top: snapshot.top.supplied,
                bottom: snapshot.bottom.supplied,
                totals: input.pinnedTotals,
            };
        }
        try {
            this.applyStateInput(input, source);
        } finally {
            this.pendingPins = previousPending;
        }
    }

    private applyStateInput(
        input: ReturnType<typeof splitGridStateInput>,
        source: GridEventSource,
    ): void {
        if (input.pivot !== undefined || this.getPivotView()) {
            const options =
                input.pivot?.enabled === false
                    ? false
                    : input.pivot?.enabled
                      ? input.pivot
                      : this.getPivotView()!.kernel.config;
            if (options === false && !this.getPivotView()) {
                if (input.selection?.version === 3 || input.suspended)
                    throw new Error(
                        'Disabled pivot cannot contain result interaction or source suspension',
                    );
            } else {
                this.commitPivotCommand(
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
                : this.captureSelectionRestore(input.selection);
        if ((this.hierarchy || input.hierarchy !== undefined) && input.hierarchy?.mode !== 'flat') {
            const remote =
                this.rowModel instanceof RemoteRowModel && this.rowModel.kind === 'serverSide';
            if (!(this.rowModel instanceof ClientSideRowModel) && !remote)
                throw new Error('Hierarchy requires owned client or serverSide rows');
            let runtime = this.hierarchyRuntime;
            let owner = this.hierarchyState;
            let authored = owner?.getSnapshot() ?? FLAT_HIERARCHY_STATE;
            const current = this.getHierarchyView();
            const currentSchema = authored;
            if (input.hierarchy !== undefined) {
                const restored = prepareHierarchyRestore(
                    input.hierarchy,
                    {
                        columns: this.columnModel,
                        identity: this.identityConfig,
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
                    this.hierarchyAdapters,
                );
                runtime = restored.runtime;
                owner ??= new HierarchyStateModel(FLAT_HIERARCHY_STATE);
                authored = owner.prepareState(restored.state)?.state ?? authored;
            }
            const change = this.stateModel.preparePatch(input.processing);
            if (
                !change &&
                input.columns === undefined &&
                authored === owner?.getSnapshot() &&
                restoredSelection === undefined &&
                input.focus === undefined &&
                input.details === undefined &&
                this.pendingPins === undefined
            )
                return;
            if (authored.mode === 'flat' || !runtime || !owner)
                throw new Error('Expected active hierarchy state');
            this.installHierarchyRuntime(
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
            const previousHierarchy = this.hierarchy;
            const disableHierarchy = previousHierarchy !== null && input.hierarchy?.mode === 'flat';
            const remoteDisable = disableHierarchy && this.rowModel instanceof RemoteRowModel;
            const flatHierarchy =
                disableHierarchy && !remoteDisable
                    ? this.hierarchyState!.prepareState(FLAT_HIERARCHY_STATE)
                    : null;
            // Shape/identity/width failures must precede expensive row callbacks.
            const restoreColumns = disableHierarchy
                ? (this.columnModel.prepareHierarchyColumn(
                      null,
                      { ...this.columnModel.getLayoutSnapshot().context, isMeasurable: false },
                      input.columns,
                  )?.state ?? this.columnModel.getColumnState())
                : input.columns;
            if (!disableHierarchy && input.columns !== undefined)
                this.columnModel.prepareColumnRestore(input.columns);
            const previousState = this.getState();
            const requestedChange = this.stateModel.preparePatch(input.processing);
            let change = requestedChange;
            let commitRows: (() => void) | null = null;
            let finalRowCount = this.captureDisplayedRowCount();
            let totalRowCount: number | undefined;
            let candidateView: Readonly<ClientDisplayView> | undefined;
            let candidatePage: Readonly<{ windowStart: number; windowLength: number }> | undefined;
            let asyncQueryChanged = false;
            let sourceTransition: ReturnType<
                GridCommandPipeline<T>['prepareSourceHeightTransition']
            >;
            if ((requestedChange || remoteDisable) && isAsyncRowModel(this.rowModel)) {
                const requested = requestedChange?.state ?? this.stateModel.getCommittedState();
                if (remoteDisable && this.rowModel instanceof RemoteRowModel)
                    remoteConfiguration = this.rowModel.prepareHierarchyConfiguration(
                        null,
                        {},
                        requested,
                    );
                const candidate = remoteConfiguration ?? this.rowModel.prepareState(requested);
                change = paginationStatesEqual(requested.pagination, candidate.pagination)
                    ? requestedChange
                    : this.stateModel.preparePatch({
                          ...requested,
                          pagination: candidate.pagination,
                      });
                finalRowCount = candidate.rowCount;
                totalRowCount = candidate.totalRowCount;
                asyncQueryChanged = candidate.queryChanged;
                if (candidate.queryChanged) asyncIdentity = this.prepareIdentity(this.rowModel);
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
                    sourceTransition = this.hooks.prepareRowHeights
                        ? this.prepareSourceHeightTransition(
                              candidate.queryChanged ? 'empty' : 'page',
                              this.rowModel,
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
                this.rowModel instanceof ClientSideRowModel
            ) {
                const rowModel = this.rowModel;
                const paginationOnly =
                    !disableHierarchy &&
                    requestedChange?.paginationChanged &&
                    !requestedChange.sortChanged &&
                    !requestedChange.filterChanged;
                if (paginationOnly) {
                    const projection = createPaginationProjection(
                        this.rowModel.getTotalRowCount(),
                        requestedChange.state.pagination,
                    );
                    const normalizedChange = this.normalizePaginationChange(
                        requestedChange,
                        projection.pagination,
                    );
                    change = normalizedChange;
                    candidatePage = projection;
                    finalRowCount = projection.windowLength;
                    totalRowCount = this.rowModel.getTotalRowCount();
                    if (change)
                        commitRows = (): void => {
                            rowModel.commitPaginationWindow(
                                projection.windowStart,
                                projection.windowLength,
                                ++this.processingVersion,
                            );
                        };
                } else {
                    const requested = requestedChange?.state ?? this.stateModel.getCommittedState();
                    const result = this.createClientView(this.rowModel, requested, source);
                    change = paginationStatesEqual(requested.pagination, result.pagination)
                        ? requestedChange
                        : this.stateModel.preparePatch({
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
                                ++this.processingVersion,
                                'owned',
                            );
                        };
                }
            }
            const columns = disableHierarchy
                ? this.columnModel.prepareHierarchyColumn(
                      null,
                      this.runValueProcessing(() => this.captureColumnContext(finalRowCount)),
                      restoreColumns,
                  )
                : this.prepareColumns(input.columns, finalRowCount);
            const columnChange = columns?.state !== previousState.columns ? columns : null;
            if (
                !change &&
                !columnChange &&
                !disableHierarchy &&
                input.focus === undefined &&
                input.details === undefined &&
                this.pendingPins === undefined
            ) {
                if (restoredSelection !== undefined)
                    this.commitSelection(
                        this.prepareRestoredSelection(
                            restoredSelection,
                            this.rowModel,
                            this.getIdentityModel(),
                            this.columnModel.getLayoutSnapshot(),
                            source,
                            true,
                        ),
                        source,
                    );
                return;
            }
            let presentation = this.preparePresentation(
                change?.state ?? this.stateModel.getCommittedState(),
                columns,
                finalRowCount,
                totalRowCount,
                this.rowModel,
                undefined,
                // A reset targets an unloaded future source, not the old hierarchy's leaf cache.
                asyncQueryChanged ? null : undefined,
                candidateView,
                candidatePage,
                undefined,
                sourceTransition?.transition,
                this.hooks.detailEnabled || this.spanCommands?.hasDeclarations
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
                ? (this.selectionModel?.prepareSelection(
                      [],
                      [],
                      asyncIdentity!.getSelectionIdentity(),
                  ) ?? null)
                : restoredSelection !== undefined
                  ? this.prepareRestoredSelection(
                        restoredSelection,
                        this.rowModel,
                        this.getIdentityModel(),
                        presentation.layout,
                        source,
                        true,
                        this.selectionModel,
                        null,
                    )
                  : change || disableHierarchy
                    ? this.prepareSelectionReconcile(
                          this.rowModel,
                          this.getIdentityModel(),
                          source,
                          candidateView,
                          candidatePage,
                          disableHierarchy,
                          presentation,
                      )
                    : null;
            if (presentation.fullWidth)
                selection = this.runValueProcessing(() =>
                    this.prepareContentSelection(
                        selection,
                        presentation,
                        this.getIdentityModel(),
                        this.selectionModel,
                        restoredSelection !== undefined,
                    ),
                );
            const focus = input.focus
                ? this.runValueProcessing(() =>
                      this.prepareContentFocus(
                          input.focus!,
                          presentation,
                          this.rowModel,
                          this.getIdentityModel(),
                          candidateView,
                          candidatePage,
                          true,
                      ),
                  )
                : input.focus === null &&
                    (this.getFocusPosition()?.kind === 'fullWidth' ||
                        this.getFocusPosition()?.kind === 'region')
                  ? this.focusModel.prepareFocus(null)
                  : asyncQueryChanged
                    ? this.focusModel.prepareReconcile({
                          rowCount: finalRowCount,
                          colIds: this.getReconciliationColumns(presentation.layout),
                          previousColIds: this.getReconciliationColumns(
                              this.columnModel.getLayoutSnapshot(),
                          ),
                          row: null,
                      })
                    : this.prepareFocusReconcile(
                          this.rowModel,
                          this.getIdentityModel(),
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
                if (disableHierarchy && this.hooks.prepareHierarchyInteraction)
                    interaction = this.runValueProcessing(() =>
                        this.hooks.prepareHierarchyInteraction!(null, presentation.layout),
                    );
                if (interaction?.assertCanCommit)
                    this.runValueProcessing(interaction.assertCanCommit);
                remoteConfiguration?.assertCanCommit();
                if (flatHierarchy) this.hierarchyState!.assertCanCommit(flatHierarchy);
                if (disableHierarchy) {
                    if (columns) this.columnModel.assertCanCommit(columns);
                    if (change) this.stateModel.assertCanCommit(change);
                    if (selection) this.selectionModel!.assertCanCommit(selection);
                    if (focus) this.focusModel.assertCanCommit(focus);
                }
                // Async commits can synchronously dispatch application AbortSignal listeners.
                // Keep their reentrant commands outside the accepted prepare/commit transaction.
                if (commitRows) this.runValueProcessing(commitRows);
                if (asyncIdentity) this.commitIdentity(asyncIdentity);
                if (change) this.stateModel.commitPrepared(change);
                if (columns) this.columnModel.commitPrepared(columns);
                if (disableHierarchy) {
                    if (flatHierarchy) this.hierarchyState!.commitPrepared(flatHierarchy);
                    else this.hierarchyState = new HierarchyStateModel(FLAT_HIERARCHY_STATE);
                    this.publishedRemoteHierarchyState = null;
                    this.hierarchy = null;
                    this.emptySelection = null;
                    this.savedEmptySelection = null;
                    if (previousHierarchy instanceof ClientHierarchy) previousHierarchy.destroy();
                }
                settled = true;
                if (selection) this.selectionModel!.commitPrepared(selection);
                if (selection) this.retainSelectedIdentities();
                this.commitReconciledFocus(focus);
                if (interaction) {
                    const prepared = presentation;
                    const accept = interaction.commit;
                    presentation = {
                        ...prepared,
                        commit: (): void => {
                            accept();
                            if (prepared.commit) prepared.commit();
                            else this.hooks.updatePresentation(this.getState());
                        },
                    };
                }
                this.finishMutation({
                    source,
                    state: change?.state ?? this.stateModel.getCommittedState(),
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
                if (!settled) this.discardHierarchyCommand(null, interaction, [error]);
                throw error;
            }
        } finally {
            remoteConfiguration?.dispose();
            if (asyncIdentity && asyncIdentity !== this.identityModel) asyncIdentity.destroy();
        }
    }

    runDomFocus(operation: () => void): void {
        this.eventDispatchDepth++;
        try {
            operation();
        } finally {
            this.eventDispatchDepth--;
        }
    }

    runDatasourceCallback<R>(operation: () => R): R {
        // Source pushes and hierarchy formatting can already be inside the frame guard.
        return this.valueProcessing ? operation() : this.runValueProcessing(operation);
    }

    runValueProcessing<R>(operation: () => R): R {
        if (this.valueProcessing) {
            throw new Error('Nested grid value processing is not supported');
        }
        this.valueProcessing = true;
        try {
            return operation();
        } finally {
            this.valueProcessing = false;
        }
    }

    runMenuProvider<R>(operation: () => R): R {
        this.assertCanMutate();
        this.menuProviderActive = true;
        try {
            return operation();
        } finally {
            this.menuProviderActive = false;
        }
    }

    emitMenuError(
        operation: 'columnMenuProvider' | 'columnMenuAction' | 'columnMenuCommand',
        colId: string,
        cause: unknown,
    ): void {
        if (this.destroyed) return;
        // Preserve the original aggregate without reporting an already delivered value error twice.
        if (cause instanceof AggregateError && this.valueDeliveryFailures.has(cause)) throw cause;
        const error = cause instanceof Error ? cause : new Error(String(cause));
        const event: GridErrorEvent = Object.freeze({
            type: 'error',
            source: 'ui',
            state: this.getState(),
            transactionVersion: this.transactionVersion,
            modelVersion: this.modelVersion,
            layoutVersion: this.columnModel.getLayoutSnapshot().layoutVersion,
            focusVersion: this.focusModel.getVersion(),
            selectionVersion: this.selectionModel?.getVersion() ?? 0,
            operation,
            colId,
            message: error.message,
        });
        try {
            this.emitEvents([event]);
        } catch (listenerError) {
            throw new AggregateError(
                [error, listenerError],
                'Grid menu callback and error listener delivery failed',
            );
        }
    }

    emitValueError(
        error: GridValueError | RowIdentityError,
        source: GridEventSource = 'api',
    ): void {
        this.emitValueErrors([error], source);
    }

    emitClipboardError(
        operation: 'clipboardRead' | 'clipboardWrite' | 'clipboardData',
        cause: unknown,
        source: GridEventSource,
    ): void {
        this.emitDataCommandError(operation, cause, source, 'Clipboard');
    }

    emitPresentationError(cause: unknown, source: GridEventSource): void {
        if (cause instanceof AggregateError && this.valueDeliveryFailures.has(cause)) throw cause;
        if (cause instanceof GridValueError || cause instanceof RowIdentityError) {
            if (!this.reportedValueErrors.has(cause)) this.emitValueError(cause, source);
            return;
        }
        this.emitEvents([
            Object.freeze({
                type: 'error',
                source,
                state: this.getState(),
                ...this.getVersions(),
                message: cause instanceof Error ? cause.message : String(cause),
            }),
        ]);
    }

    private emitDataCommandError(
        operation: NonNullable<GridErrorEvent['operation']>,
        cause: unknown,
        source: GridEventSource,
        label: string,
    ): void {
        if (this.destroyed) return;
        const error = cause instanceof Error ? cause : new Error(String(cause));
        try {
            this.emitEvents([
                Object.freeze({
                    type: 'error',
                    source,
                    state: this.getState(),
                    ...this.getVersions(),
                    operation,
                    message: error.message,
                }),
            ]);
        } catch (listenerError) {
            throw new AggregateError(
                [error, listenerError],
                `${label} error listener delivery failed`,
            );
        }
    }

    emitValueErrors(
        errors: readonly (GridValueError | RowIdentityError)[],
        source: GridEventSource = 'api',
    ): void {
        if (errors.length === 0) return;
        for (const error of errors) this.reportedValueErrors.add(error);
        // A failing listener must not suppress later, already-deduplicated cell errors.
        const state = this.getState();
        const events: readonly GridErrorEvent[] = errors.map((error) =>
            Object.freeze({
                type: 'error',
                source,
                state,
                transactionVersion: this.transactionVersion,
                modelVersion: this.modelVersion,
                layoutVersion: this.columnModel.getLayoutSnapshot().layoutVersion,
                focusVersion: this.focusModel.getVersion(),
                selectionVersion: this.selectionModel?.getVersion() ?? 0,
                message: error.message,
                operation: error.operation,
                colId: error.colId,
                sourceIndices: error.sourceIndices,
            }),
        );
        try {
            this.emitEvents(events);
        } catch (listenerError) {
            const failure = new AggregateError(
                [...errors, listenerError],
                'Grid value processing and error listener delivery failed',
            );
            this.valueDeliveryFailures.add(failure);
            throw failure;
        }
    }

    assertCanDestroy(): void {
        if (this.menuProviderActive) throw new Error('Cannot mutate grid during menu provider');
        if (this.eventDispatchDepth > 0) {
            throw new Error('Cannot mutate grid during event dispatch');
        }
        if (this.valueProcessing) {
            throw new Error('Cannot mutate grid during value processing');
        }
    }

    destroy(): void {
        this.cancelServerPivot();
        this.assertCanDestroy();
        if (this.destroyed) return;
        this.spanCommands?.clear();
        this.spanCommands = undefined;
        this.initialSpans = undefined;
        this.remoteSpanScope = undefined;
        this.pivotCommands.destroy();
        this.datasourceFrames?.destroy();
        this.datasourceFrames = null;
        this.acceptedDatasourceFrame = null;
        this.clearRemoteReadView();
        this.historyModel?.destroy();
        this.historyModel = null;
        if (this.hierarchy instanceof ClientHierarchy) this.hierarchy.destroy();
        this.hierarchy = null;
        this.focusHierarchy = null;
        this.focusAddress = null;
        this.hierarchyState?.destroy();
        this.hierarchyState = null;
        this.hierarchyRuntime = undefined;
        this.hierarchyAdapters = undefined;
        this.treeInventory = undefined;
        this.fillSelectionCache = null;
        this.destroyed = true;
        if (isAsyncRowModel(this.rowModel))
            this.runValueProcessing(() => {
                if (isAsyncRowModel(this.rowModel)) this.rowModel.destroy();
            });
        this.editModel?.stop();
        this.editModel = null;
        this.focusModel.destroy();
        this.selectionModel?.destroy();
        this.rowSummary = null;
        this.rowAnchor = null;
        this.cellAnchor = null;
        this.initialSelection = undefined;
        this.initialDetails = undefined;
        this.savedEmptySelection = null;
        this.pinnedRowsController?.destroy();
        this.pinnedRowsController = undefined;
        this.pendingPins = undefined;
        this.emptySelection = null;
        this.focusRowModelRevision = -1;
        this.identityModel?.destroy();
        this.identityModel = null;
        this.identityConfig = null;
        this.rowIdGetter = undefined;
        this.createUUID = undefined;
        // Release source rows, accepted mappings, and validation buffers even if Grid is retained.
        this.replaceRowModel(new ClientSideRowModel<T>([]));
    }

    applyDetailLayout(
        prepare: () => Readonly<{
            presentation: PreparedPresentation<T>;
            change?: import('./GridDetailController').PreparedDetailChange;
        }> | null,
        source: GridEventSource = 'api',
    ): boolean {
        this.assertCanMutate();
        const prepared = this.runValueProcessing(prepare);
        if (!prepared) return false;
        const previousState = this.getState();
        prepared.presentation.spans?.assertCanCommit();
        prepared.change?.assertCanCommit();
        prepared.change?.commit();
        this.finishMutation({
            state: this.stateModel.getCommittedState(),
            source,
            previousState,
            rowMutation: Boolean(prepared.change),
            presentation: prepared.presentation,
            detail: prepared.change
                ? { state: prepared.change.state, previousState: prepared.change.previousState }
                : undefined,
        });
        return true;
    }

    prepareFrameSpanChange(
        candidate: Readonly<
            Pick<
                GridPresentationCandidate<T>,
                'layout' | 'rowCount' | 'heightHierarchy' | 'pivotView'
            > & { readonly rowGeometry?: import('../rendering/RowGeometry').RowGeometry }
        >,
    ): Readonly<PreparedSpanChange> | undefined {
        if (!this.spanCommands?.hasDeclarations) return undefined;
        const change = this.prepareSpanChange(candidate.layout, candidate.rowCount, this.rowModel, {
            hierarchy: candidate.heightHierarchy ?? this.getHierarchyView(),
            pivot: Boolean(candidate.pivotView),
            geometry: candidate.rowGeometry,
            sourceEpoch:
                candidate.pivotView && this.remoteSpanScope
                    ? this.spanCommands.sourceEpoch
                    : undefined,
        });
        if (
            change &&
            change.state === change.previousState &&
            change.projection === change.previousProjection
        ) {
            change.dispose();
            return undefined;
        }
        return change;
    }

    private finishMutation(context: Readonly<GridFinishMutationContext<T>>): void {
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
        const currentFocus = presentation?.spans ? this.focusModel.getCommittedFocus() : null;
        const normalizedSpanFocus =
            currentFocus?.kind === 'cell' && this.isFocusProjectionCurrent()
                ? this.normalizeSpanFocus(currentFocus, presentation!.spans!.projection)
                : currentFocus;
        const spanFocusChange =
            normalizedSpanFocus !== currentFocus
                ? this.focusModel.prepareFocus(normalizedSpanFocus)
                : null;
        preparedDetail?.commit();
        preparedPins?.accept();
        this.acceptSpanChange(presentation?.spans);
        let reconciledFocus = focus;
        if (spanFocusChange) {
            const adjusted = spanFocusChange;
            this.commitReconciledFocus(adjusted);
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
        const committedVersion = ++this.transactionVersion;
        if (rowMutation) this.modelVersion++;
        this.hooks.onMutationAccepted?.(source, committedVersion, resetScrollTop);
        let presentationFailure: { cause: unknown } | null = null;
        try {
            if (resetScrollTop) this.hooks.resetScrollTop();
            if (presentation?.commit) presentation.commit();
            else this.hooks.updatePresentation(this.getState());
        } catch (cause) {
            presentationFailure = { cause };
        }
        this.hooks.scheduleRender();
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
                if (this.hooks.onPresentationFailure)
                    this.hooks.onPresentationFailure(presentationFailure.cause, source);
                else throw presentationFailure.cause;
            } catch (cause) {
                (failures ??= []).push(cause);
            }
        }
        if (failures?.length === 1) throw failures[0];
        if (failures)
            throw new AggregateError(failures, 'Accepted mutation delivery/presentation failed');
    }

    private captureColumnContext(rowCount: number): Readonly<ColumnLayoutContext> {
        return (
            this.hooks.captureColumnContext?.(rowCount) ??
            this.columnModel.getLayoutSnapshot().context
        );
    }

    private prepareColumns(
        state: Readonly<ColumnState> | undefined,
        rowCount: number,
    ): PreparedColumnTransaction<T> | null {
        const context = this.captureColumnContext(rowCount);
        const columns =
            state === undefined
                ? this.columnModel.prepareReflow(context)
                : this.columnModel.prepareColumnRestore(state, context);
        return columns;
    }

    private prepareSourceHeightTransition(
        kind: SourceHeightTransition['kind'],
        rows: OwnedRowModel<T>,
    ):
        | {
              readonly transition: Readonly<SourceHeightTransition>;
              publish(): void;
          }
        | undefined {
        if (!this.hooks.prepareRowHeights) return undefined;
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

    private preparePresentation(
        state: Readonly<LegacyGridState>,
        columns: PreparedColumnTransaction<T> | null,
        rowCount: number,
        totalRowCount?: number,
        model = this.rowModel,
        eligibleRowCount?: number | null,
        sourceRowCount: number | null = model.getSourceRowCount(),
        preparedView?: Readonly<ClientDisplayView>,
        preparedPage?: Readonly<{ windowStart: number; windowLength: number }>,
        heightHierarchy?: ClientHierarchy<T> | RemoteHierarchyView<T>,
        heightSourceTransition?: Readonly<SourceHeightTransition>,
        advanced?: Readonly<{
            pivot?: PivotResultView | null;
            identity?: RowIdentityModel<T>;
            details?: Readonly<import('../types').DetailState>;
            spans?: Readonly<PreparedSpanChange>;
            spanDeclarations?: readonly Readonly<CellSpan>[];
            spanRowReserve?: number;
            spanHierarchy?: HierarchyAddressView<T> | null;
            resumeSpanRows?: Readonly<StagedSpanRows<T>>;
            heightUnchanged?: true;
        }>,
    ): Readonly<PreparedPresentation<T>> {
        const pivot = advanced && 'pivot' in advanced ? advanced.pivot : this.getPivotView();
        if (pivot)
            return this.preparePivotPresentation(pivot, state, columns, undefined, advanced?.spans);
        const pinnedRows = this.pinnedRowsController
            ? this.runDatasourceCallback(() =>
                  this.preparePinnedRowsPresentation(heightHierarchy, false, null),
              )
            : undefined;
        const candidate = Object.freeze({
            pivotView: null,
            spanRowReserve:
                advanced?.spanRowReserve ?? this.getSpanProjection().retainedRowCapacity,
            state,
            ...(pinnedRows
                ? {
                      pinnedRows,
                      pinnedRowsIntent:
                          this.pendingPins || pinnedRows.dataChanged
                              ? ('command' as const)
                              : ('external' as const),
                  }
                : {}),
            ...(this.hooks.prepareRowHeights
                ? { heightOwner: model, heightRows: model }
                : undefined),
            ...(advanced?.heightUnchanged ? { heightUnchanged: true as const } : undefined),
            ...(this.hooks.detailEnabled
                ? {
                      heightIdentity:
                          advanced?.identity ??
                          heightHierarchy?.getIdentity() ??
                          (model === this.rowModel ? (this.identityModel ?? undefined) : undefined),
                      detailState: advanced?.details ?? this.initialDetails,
                  }
                : undefined),
            layout: columns?.layout ?? this.columnModel.getLayoutSnapshot(),
            rowCount,
            totalRowCount: totalRowCount ?? model.getTotalRowCount(),
            sourceRowCount,
            eligibleRowCount,
            heightHierarchy,
            ...(heightSourceTransition ? { heightSourceTransition } : undefined),
            heightSourceModel:
                this.hooks.prepareRowHeights && !(model instanceof ClientSideRowModel)
                    ? model
                    : undefined,
            getHeightRow:
                this.hooks.prepareRowHeights &&
                (model instanceof ClientSideRowModel ||
                    this.hooks.getFullWidthAddress !== undefined ||
                    heightSourceTransition !== undefined)
                    ? (
                          index: number,
                      ): Readonly<import('../types/layout').DataRowHeightParams<T>> | undefined => {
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
        const commit: import('./GridCommandContext').PreparedPresentationCommit<T> | undefined =
            this.hooks.preparePresentation
                ? this.runValueProcessing(() => this.hooks.preparePresentation!(candidate))
                : pinnedRows
                  ? (): void => pinnedRows.accept()
                  : undefined;
        const spans =
            advanced?.spans ??
            (advanced?.spanDeclarations || this.initialSpans || this.spanCommands?.hasDeclarations
                ? this.prepareSpanChange(candidate.layout, rowCount, model, {
                      declarations: advanced?.spanDeclarations ?? this.initialSpans,
                      identity: advanced?.identity,
                      hierarchy:
                          advanced && 'spanHierarchy' in advanced
                              ? advanced.spanHierarchy
                              : (heightHierarchy ??
                                (this.getPivotView() ? null : this.getHierarchyView())),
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

    private prepareSpanChange(
        layout: Readonly<ColumnLayoutSnapshot<T>>,
        rowCount: number,
        model: OwnedRowModel<T>,
        input: Readonly<{
            declarations?: readonly Readonly<CellSpan>[];
            pivot?: boolean;
            identity?: RowIdentityModel<T>;
            hierarchy?: HierarchyAddressView<T> | null;
            view?: Readonly<ClientDisplayView>;
            page?: Readonly<{ windowStart: number; windowLength: number }>;
            sourceEpoch?: string;
            staged?: Readonly<StagedSpanRows<T>>;
            geometry?: import('../rendering/RowGeometry').RowGeometry;
        }> = {},
    ): Readonly<PreparedSpanChange> | undefined {
        if (input.declarations === undefined && !this.spanCommands?.hasDeclarations)
            return undefined;
        const { view, page, hierarchy } = input;
        const identity = hierarchy?.getIdentity() ?? input.identity ?? this.getIdentityModel();
        const owner = (this.spanCommands ??= new GridSpanCommands());
        const columns = new Map<string, ResolvedSpanColumn>();
        let order = 0;
        for (const partition of ['start', 'center', 'end'] as const) {
            const { columns: leaves, offsets } = layout[partition];
            for (const [index, column] of leaves.entries()) {
                if (!column.kind)
                    columns.set(column.colId, {
                        partition,
                        index,
                        order,
                        offset: offsets[index],
                        width: column.width,
                    });
                order++;
            }
        }
        const displayIndex = (sourceIndex: number): number | undefined => {
            if (hierarchy) return hierarchy.getSourceDisplayIndex(sourceIndex);
            if (view) {
                const rank =
                    model instanceof ClientSideRowModel
                        ? model.getRankInPreparedView(sourceIndex, view)
                        : sourceIndex;
                return rank !== undefined &&
                    rank >= view.windowStart &&
                    rank < view.windowStart + rowCount
                    ? rank - view.windowStart
                    : undefined;
            }
            if (page) {
                if (model instanceof ClientSideRowModel)
                    return model.getDisplayIndexInWindow(
                        sourceIndex,
                        page.windowStart,
                        page.windowLength,
                    );
                const rank = sourceIndex - page.windowStart;
                return rank >= 0 && rank < rowCount ? rank : undefined;
            }
            const rank = model.getDisplayIndex(sourceIndex);
            return rank !== undefined && rank < rowCount ? rank : undefined;
        };
        const isFilteredOut = (index: number): boolean =>
            hierarchy
                ? !hierarchy.isSourceEligible(index)
                : model instanceof ClientSideRowModel &&
                  (view
                      ? model.getRankInPreparedView(index, view) === undefined
                      : model.getDisplayIndexInWindow(index, 0, model.getTotalRowCount()) ===
                        undefined);
        const assertSource = this.hooks.assertCellSource;
        const isFullWidth = assertSource
            ? (params: Readonly<RealRowParams<T>>): boolean => {
                  try {
                      assertSource(params.sourceIndex, params);
                      return false;
                  } catch (error) {
                      if (error instanceof CellEligibilityError) return true;
                      throw error;
                  }
              }
            : undefined;
        return this.runDatasourceCallback(() =>
            owner.prepare(input.declarations, {
                allowRowSpans: true,
                rowSpansSupported:
                    model instanceof ClientSideRowModel || model instanceof DirectRowModel,
                sourceEpoch: input.sourceEpoch ?? identity.getDataEpoch(),
                pivot: Boolean(input.pivot),
                resumeStableMembers: Boolean(input.staged),
                checkboxColId: input.pivot ? null : this.getCheckboxColumnId(layout),
                resolveRow: (address, previous) =>
                    resolveSpanRow(
                        address,
                        {
                            rows: model,
                            identity,
                            hierarchy,
                            displayIndex,
                            isFilteredOut,
                            isFullWidth,
                            staged: input.staged,
                            geometry: input.geometry,
                        },
                        previous,
                    ),
                resolveColumn: (id) => columns.get(id),
            }),
        );
    }

    private acceptSpanChange(change: Readonly<PreparedSpanChange> | undefined): void {
        if (!change) return;
        change.accept();
        this.initialSpans = undefined;
        if (!this.spanCommands?.hasDeclarations) {
            this.spanCommands = undefined;
            this.remoteSpanScope = undefined;
        }
    }

    private normalizeSpanFocus(
        focus: Readonly<Extract<FocusPosition, { kind: 'cell' }>>,
        projection: Readonly<SpanProjection>,
    ): Readonly<Extract<FocusPosition, { kind: 'cell' }>> {
        const span = projection.getSpanForCell(focus.displayIndex, focus.colId);
        if (
            !span ||
            (span.displayIndex === focus.displayIndex && span.anchor.colId === focus.colId)
        )
            return focus;
        if (span.anchorRow)
            return Object.freeze({ kind: 'cell', ...span.anchorRow, colId: span.anchor.colId });
        if (span.displayIndex === focus.displayIndex)
            return Object.freeze({ ...focus, colId: span.anchor.colId });
        const displayIndex = span.displayIndex;
        const hierarchy = this.getHierarchyView();
        const row = hierarchy
            ? this.hierarchyFocusRow(hierarchy, displayIndex)
            : this.runValueProcessing(() => {
                  const index = this.rowModel.getSourceIndex(displayIndex)!;
                  const data = this.rowModel.getSourceRow(index);
                  return {
                      displayIndex,
                      rowId:
                          data === undefined
                              ? null
                              : this.getIdentityModel().hasExplicitIdentity()
                                ? (this.getIdentityModel().getRowId(index, data) ?? null)
                                : String(index),
                  };
              });
        if (!row) throw new Error('Span anchor row is unavailable');
        return Object.freeze({ kind: 'cell', ...row, colId: span.anchor.colId });
    }

    private replaceRowModel(rowModel: OwnedRowModel<T>): void {
        const previous = this.rowModel;
        if (previous !== rowModel) {
            if (this.getPivotRequestState().status !== 'idle') this.cancelServerPivot();
            this.datasourceFrames?.reset();
            this.acceptedDatasourceFrame = null;
        }
        this.rowModel = rowModel;
        this.rowModelRevision++;
        this.hooks.onRowModelChanged?.(rowModel);
        if (previous !== rowModel && isAsyncRowModel(previous))
            this.runValueProcessing(() => previous.destroy());
    }

    private prepareIdentity(
        rows: OwnedRowModel<T>,
        existing: RowIdentityModel<T> | null = null,
        dataRevision?: number,
    ): RowIdentityModel<T> {
        try {
            return this.runDatasourceCallback(() => {
                const identity =
                    existing ??
                    new RowIdentityModel(rows, this.identityConfig, {
                        required: this.identityRequired,
                        createUUID: this.createUUID,
                        dataRevision,
                        deferSourceRevision: true,
                    });
                if (
                    (this.hooks.getFullWidthAddress || this.hooks.detailEnabled) &&
                    !(rows instanceof ClientSideRowModel) &&
                    !identity.isStable()
                )
                    throw new RowIdentityError(
                        this.hooks.detailEnabled
                            ? 'Detail source rows require stable identity'
                            : 'Full-width source rows require stable identity',
                        [],
                    );
                if (this.identityRequired || this.identityEager) identity.prepareClient();
                return identity;
            });
        } catch (error) {
            if (error instanceof RowIdentityError) this.emitValueError(error);
            throw error;
        }
    }

    private commitIdentity(identity: RowIdentityModel<T>): void {
        identity.acceptSourceRevision();
        const previousEpoch = this.identityModel?.getDataEpoch();
        if (identity !== this.identityModel) this.rowAnchor = null;
        if (identity !== this.identityModel) this.identityModel?.destroy();
        this.identityModel = identity;
        if (previousEpoch !== undefined && previousEpoch !== identity.getDataEpoch())
            this.hooks.onDataEpochChanged?.();
        this.emptySelection = null;
        this.savedEmptySelection = null;
        if ((this.rowSelection !== false || this.cellSelection !== false) && !this.selectionModel)
            this.selectionModel = new SelectionModel(
                this.rowSelection === false ? false : this.rowSelection.mode,
                identity.getSelectionIdentity(),
                this.cellSelection,
            );
        // Setter performs no user work; all client IDs were prepared before commit.
        this.rowModel.setIdentityGetter(
            identity.hasExplicitIdentity()
                ? (row, index): string => {
                      try {
                          return this.runValueProcessing(() => identity.getRowId(index, row))!;
                      } catch (error) {
                          if (error instanceof RowIdentityError) this.emitValueError(error);
                          throw error;
                      }
                  }
                : undefined,
        );
    }

    private canRetainIdentity(identity: RowIdentityModel<T>): boolean {
        return (
            identity.isStable() || identity.getDataEpoch() === this.identityModel?.getDataEpoch()
        );
    }

    assertCanMutate(preserveRestore = false): void {
        if (this.destroyed) throw new Error('Cannot use a destroyed grid');
        this.hooks.assertActive?.();
        if (this.menuProviderActive) throw new Error('Cannot mutate grid during menu provider');
        if (this.valueProcessing) {
            throw new Error('Cannot mutate grid during value processing');
        }
        if (this.eventDispatchDepth > 0) {
            throw new Error('Cannot mutate grid during event dispatch');
        }
        const request = this.getPivotRequestState();
        if (
            !preserveRestore &&
            request.status !== 'idle' &&
            this.remotePivot.getIntent()?.wholeRestore
        )
            this.cancelServerPivot();
    }

    private createClientView(
        rowModel: ClientSideRowModel<T>,
        state: Readonly<LegacyGridState>,
        source: GridEventSource,
    ): Readonly<ClientDataResult> {
        try {
            return this.runValueProcessing(() =>
                createClientDataView(rowModel, this.columnModel, this.valueService, state),
            );
        } catch (error) {
            if (error instanceof GridValueError) this.emitValueError(error, source);
            throw error;
        }
    }

    private normalizePaginationChange(
        requestedChange: GridStateChange,
        pagination: Readonly<GridState['pagination']>,
    ): GridStateChange | null {
        if (paginationStatesEqual(requestedChange.state.pagination, pagination)) {
            return requestedChange;
        }
        return this.stateModel.preparePatch({
            ...requestedChange.state,
            pagination,
        });
    }

    private emitMutation(context: Readonly<GridMutationContext<T>>): void {
        this.prepareMutationDelivery(context)();
    }

    private prepareMutationDelivery(context: Readonly<GridMutationContext<T>>): () => void {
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
        const transactionVersion = committedVersion ?? ++this.transactionVersion;
        const modelVersion =
            rowMutation && committedVersion === undefined ? ++this.modelVersion : this.modelVersion;
        const state = this.getState();
        const layoutVersion =
            presentation?.layout.layoutVersion ??
            this.columnModel.getLayoutSnapshot().layoutVersion;
        const base = {
            source,
            state,
            transactionVersion,
            modelVersion,
            layoutVersion,
            focusVersion: this.focusModel.getVersion(),
            selectionVersion: this.selectionModel?.getVersion() ?? 0,
        } as const;
        const events: GridEventMap[GridEventType][] = [];

        const spanChange = presentation?.spans;
        const edit = this.getEditSession();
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
            this.columnModel.getColumnById(edit.colId)?.isVisible;
        if (
            edit &&
            (rowMutation ||
                coveredEdit ||
                (columns && !survivingSpanEditor) ||
                (focus && !this.isEditedFocus(focus.focus)))
        ) {
            const previous = this.editModel!.stop()!;
            events.push(
                this.createEditEvent(
                    previous,
                    this.committingEditToken === previous.token
                        ? 'commit'
                        : columns || coveredEdit
                          ? 'columnChange'
                          : rowMutation
                            ? 'dataChange'
                            : 'focusChange',
                    source,
                ),
            );
        }

        if (columns)
            events.push(
                Object.freeze({
                    ...base,
                    type: 'columnStateChanged',
                    columns: state.columns,
                    previousColumns: previousState?.columns ?? state.columns,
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
        if (change?.sortChanged) {
            events.push(Object.freeze({ ...base, type: 'sortChanged', sort: state.sort }));
        }
        if (change?.filterChanged) {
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
        const changedSelection =
            context.resultSelection ??
            (selection?.selection !== selection?.previousSelection ? selection : null);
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
            columns ||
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
                        previousState ??
                        Object.freeze({
                            ...state,
                            ...change!.previousState,
                            version: 5,
                            hierarchy: state.hierarchy,
                            columns: state.columns,
                            selection: this.getSavedSelection(),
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
                    history: this.getHistoryState(),
                }),
            );
        if (rowMutation)
            events.push(
                Object.freeze({
                    ...base,
                    type: 'modelUpdated',
                    rowCount:
                        presentation?.rowCount ??
                        this.hierarchy?.getCounts().pageNodes ??
                        this.rowModel.getDisplayedRowCount(),
                    totalRowCount:
                        presentation?.totalRowCount ??
                        this.hierarchy?.getCounts().visibleNodes ??
                        this.rowModel.getTotalRowCount(),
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

    private emitEvents(events: readonly GridEventMap[GridEventType][]): void {
        this.eventDispatchDepth++;
        try {
            this.eventService.emitBatch(events);
        } finally {
            this.eventDispatchDepth--;
        }
    }
}

function describeRowTransaction<T extends object>(
    candidate: Readonly<ClientRowTransactionCandidate<T>>,
    previousDataEpoch: string,
): Readonly<RowTransactionResult> {
    return Object.freeze({
        status: candidate.kind === 'changed' ? 'applied' : 'unchanged',
        previousDataEpoch,
        dataEpoch: candidate.identity.getDataEpoch(),
        added: Object.freeze(
            candidate.added.map((item) =>
                Object.freeze({
                    rowId: candidate.identity.getRowId(item.sourceIndex)!,
                    sourceIndex: item.sourceIndex,
                }),
            ),
        ),
        updated: Object.freeze(
            candidate.updated.map((item) =>
                Object.freeze({
                    previousRowId: item.rowId,
                    rowId: candidate.identity.getRowId(item.sourceIndex)!,
                    previousSourceIndex: item.previousSourceIndex,
                    sourceIndex: item.sourceIndex,
                }),
            ),
        ),
        removed: Object.freeze(
            candidate.removed.map((item) =>
                Object.freeze({
                    rowId: item.rowId,
                    sourceIndex: item.sourceIndex,
                }),
            ),
        ),
    });
}

function assertRowAddress(address: Readonly<RowAddress>): void {
    if (address === null || typeof address !== 'object' || Array.isArray(address))
        throw new Error('Row address requires a display index or identity');
    const keys = Object.keys(address);
    if (keys.length !== 1 || (keys[0] !== 'displayIndex' && keys[0] !== 'rowId'))
        throw new Error('Row address requires exactly one display index or identity');
    if (keys[0] === 'rowId') {
        if (typeof address.rowId !== 'string' || address.rowId.length === 0)
            throw new Error('Row address identity must be nonempty');
    } else if (
        address.displayIndex === undefined ||
        !Number.isSafeInteger(address.displayIndex) ||
        address.displayIndex < 0
    )
        throw new Error('Row address requires a non-negative safe display index');
}

function normalizeFocusOptions(value: Readonly<FocusOptions>): Required<FocusOptions> {
    if (typeof value !== 'object' || value === null || Array.isArray(value))
        throw new Error('Focus options must be an object');
    for (const key of Object.keys(value)) {
        if (key !== 'focusDom' && key !== 'ensureVisible')
            throw new Error(`Unknown focus option "${key}"`);
        const option = value[key];
        if (option !== undefined && typeof option !== 'boolean')
            throw new Error(`Focus option "${key}" must be boolean`);
    }
    return { focusDom: value.focusDom ?? true, ensureVisible: value.ensureVisible ?? true };
}

function paginationStatesEqual(
    left: Readonly<GridState['pagination']>,
    right: Readonly<GridState['pagination']>,
): boolean {
    return (
        left.enabled === right.enabled &&
        left.page === right.page &&
        left.pageSize === right.pageSize
    );
}
