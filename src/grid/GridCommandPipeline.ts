import {
    RowGeometryCommands,
    type RowGeometryCommandsHost,
} from './commands/RowGeometryCommands.ts';
import {
    CommandTransactions,
    type CommandTransactionsHost,
} from './commands/CommandTransactions.ts';
import { PinnedRowCommands, type PinnedRowCommandsHost } from './commands/PinnedRowCommands.ts';
import { EMPTY_PIN_PROJECTION } from './commands/GridCommandSupport.ts';
import { CellSpanCommands, type CellSpanCommandsHost } from './commands/CellSpanCommands.ts';
import { HierarchyCommands, type HierarchyCommandsHost } from './commands/HierarchyCommands.ts';
import type { PivotCommands, PivotCommandsHost } from './commands/PivotCommands';
import type { ServerPivotCommands, ServerPivotCommandsHost } from './commands/ServerPivotCommands';
import type { DatasourceCommands, DatasourceCommandsHost } from './commands/DatasourceCommands';
import { DataCommands, type DataCommandsHost } from './commands/DataCommands.ts';
import {
    RowMutationCommands,
    type RowMutationCommandsHost,
} from './commands/RowMutationCommands.ts';
import { paginationStatesEqual } from './commands/GridCommandSupport.ts';
import { ViewportCommands, type ViewportCommandsHost } from './commands/ViewportCommands.ts';
import { ColumnCommands, type ColumnCommandsHost } from './commands/ColumnCommands.ts';
import {
    ColumnDefinitionCommands,
    type ColumnDefinitionCommandsHost,
    type PendingDefinitionChange,
} from './commands/ColumnDefinitionCommands.ts';
import { SelectionCommands, type SelectionCommandsHost } from './commands/SelectionCommands.ts';
import { NavigationCommands, type NavigationCommandsHost } from './commands/NavigationCommands.ts';
import { EditCommands, type EditCommandsHost } from './commands/EditCommands.ts';
import { ClipboardCommands, type ClipboardCommandsHost } from './commands/ClipboardCommands.ts';
import { createClientDataView, type ClientDataResult } from '../data/client/ClientDataPipeline.ts';
import { type ClientRowTransactionCandidate } from '../data/client/ClientRowTransactions.ts';
import { ColumnModel, type PreparedColumnTransaction } from '../model/ColumnModel.ts';
import type { ColumnLayoutContext, ColumnLayoutSnapshot } from '../model/ColumnLayout.ts';
import {
    readSpanRowAddress,
    type GridSpanCommands,
    type PreparedSpanChange,
    type StagedSpanRows,
} from './commands/GridSpanCommands.ts';
import { type SpanProjection } from '../model/SpanIndex.ts';
import type { CellSpan, CellSpanState, RealRowAddress } from '../types/layout';
import { ClientSideRowModel, type ClientDisplayView } from '../model/RowModel.ts';
import type { OwnedRowModel } from '../model/RowModel.ts';
import { isAsyncRowModel, isRemoteRowModel } from '../model/AsyncRowModel.ts';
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
import { GridValueError, ValueService } from '../model/ValueService.ts';
import { EditModel } from '../model/EditModel.ts';
import { RowIdentityModel, RowIdentityError } from '../model/RowIdentityModel.ts';
import type { NormalizedRowIdentity } from '../model/RowIdentityModel.ts';
import { FocusModel, type FocusChange } from '../model/FocusModel.ts';
import {
    SelectionModel,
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
    ColumnDef,
    ColumnDefinitionsUpdate,
    ColumnState,
    ColumnStatePatch,
    ColumnPin,
    RowSource,
    RowAddress,
    CellAddress,
    CellKey,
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
    EditSessionChangeReason,
} from '../types.ts';
import { GridEventService } from './GridEventService.ts';
import { phase8StateSnapshot } from './GridStateV5.ts';
import { GridRemotePivotController } from './GridRemotePivotController.ts';
import type { PivotRuntime } from './GridPivotState';
import type {
    GridSpansFeature,
    GridGroupingFeature,
    GridPivotFeature,
    GridRemoteFeature,
} from './modules/GridFeatures';
import { missingGroupingModule } from './GroupingAbsence.ts';
import { NO_PIVOT, missingPivotModule, type CorePivotCommands } from './PivotAbsence.ts';
import { missingRemoteModule } from './RemoteAbsence.ts';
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
} from '../types';
import type { NavigationTarget } from '../model/GridNavigation';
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
import { type PinnedRegionAddress } from '../model/PinnedRegionAddress.ts';
import type { PinnedRowBudget } from '../model/PinnedRowModel';
import type { DatasourceFrameCoordinator } from './DatasourceFrameCoordinator';
import { GridStateModel, splitGridStateInput, type GridStateChange } from './GridStateModel.ts';
import {
    normalizeHistoryOptions,
    UndoRedoModel,
    type HistoryReplay,
} from '../model/UndoRedoModel.ts';
import { type RowHistoryEntry } from '../data/client/RowHistory.ts';
import type { HistoryOptions, HistoryState, HistoryResult } from '../types.ts';
import type { FillOptions, FillRange } from '../types.ts';
import { normalizeFillOptions, type FillSelection } from '../data/client/CellFill.ts';
import type { ClipboardTargetContext } from '../data/clipboard/ClipboardTargets.ts';
import { HierarchyStateModel } from '../data/hierarchy/HierarchyStateModel.ts';
import type { ClientHierarchy, ClientHierarchyInput } from '../data/hierarchy/ClientHierarchy';
import { isClientHierarchy } from '../data/hierarchy/ClientHierarchyKind.ts';
import type { HierarchyAddressView } from '../data/hierarchy/HierarchyView';
import type { RemoteHierarchyView } from '../data/hierarchy/RemoteHierarchyView';
import type { RemoteRowModel } from '../model/RemoteRowModel';
import type { FullWidthFocusPosition, RegionFocusPosition } from '../types/layout';
import {
    type PreparedTreeInventory,
    type PreparedTreeTransaction,
} from '../data/hierarchy/TreeIngestion.ts';
import {
    FLAT_HIERARCHY_STATE,
    type HierarchyRuntimeAdapters,
    type NormalizedHierarchyOptions,
} from '../data/hierarchy/HierarchyNormalization.ts';
import { type PreparedGridHierarchy } from './commands/GridHierarchyCommands.ts';
import type {
    HierarchyCounts,
    HierarchyState,
    HierarchyOptions,
    RowGroupingOptions,
    DisplayNode,
    DisplayNodeAddress,
    DisplayCellAddress,
} from '../types';

import type {
    GridPresentationCandidate,
    GridMutationContext,
    GridFinishMutationContext,
    SourceHeightTransition,
    PreparedPresentation,
} from './GridCommandContext';
import { isRemoteHierarchyView } from '../data/hierarchy/RemoteHierarchyKind.ts';
export type { GridPresentationCandidate } from './GridCommandContext';

export interface PreparedInteractionSource<T extends object> {
    readonly hierarchy: RemoteHierarchyView<T>;
    readonly identity: RowIdentityModel<T>;
    readonly model: SelectionModel | null;
    readonly selection: Readonly<SelectionChange> | null;
    readonly focus: Readonly<FocusChange> | null;
    assertCanCommit(): void;
}

export interface PreparedSelectionSource<T extends object> extends PreparedInteractionSource<T> {
    readonly model: SelectionModel;
    readonly selection: Readonly<SelectionChange>;
}

export interface HierarchySourceCommit<T extends object> {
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
    /**
     * Validates column groups for new source column IDs (the current groups when omitted) and
     * makes them the source header groups until `discard()`.
     */
    readonly stageColumnGroups?: (
        groups: readonly import('../types').ColumnGroupDef[] | undefined,
        columnIds: readonly string[],
    ) => { accept(): void; discard(): void };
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
    /** Pivot classes of the pivot module; without them pivot stays disabled. */
    readonly pivot?: GridPivotFeature;
    /** Remote row model classes of the remote module. */
    readonly remote?: GridRemoteFeature;
    /** Client grouping and tree commands of the grouping module. */
    readonly grouping?: GridGroupingFeature;
    /** Span owner and resolver of the spans module. */
    readonly spans?: GridSpansFeature;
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

export interface ServerPivotIntent<T extends object> {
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

export type AdvancedFocusPosition = FullWidthFocusPosition | RegionFocusPosition;

/** Union of the narrow domain hosts, implemented once by the pipeline. */
type GridCommandHost<T extends object> = ClipboardCommandsHost<T> &
    EditCommandsHost<T> &
    NavigationCommandsHost<T> &
    SelectionCommandsHost<T> &
    ColumnCommandsHost<T> &
    ColumnDefinitionCommandsHost<T> &
    ViewportCommandsHost<T> &
    RowMutationCommandsHost<T> &
    DataCommandsHost<T> &
    DatasourceCommandsHost<T> &
    ServerPivotCommandsHost<T> &
    PivotCommandsHost<T> &
    HierarchyCommandsHost<T> &
    CellSpanCommandsHost<T> &
    PinnedRowCommandsHost<T> &
    CommandTransactionsHost<T> &
    RowGeometryCommandsHost<T>;

export class GridCommandPipeline<T extends object> {
    declare private spanCommands?: GridSpanCommands;
    declare private initialSpans?: readonly Readonly<CellSpan>[];
    declare private remoteSpanScope?: Readonly<{ filters: string; sort: string }>;
    private initialPivot: false | Readonly<PivotOptions>;
    private initialPivotRestore: ReturnType<typeof splitGridStateInput> | undefined;
    private readonly pivotCommands: CorePivotCommands<T>;
    private readonly remotePivot = new GridRemotePivotController<ServerPivotIntent<T>, T>(() => {
        this.remotePivotStatusDirty = true;
        this.hooks.scheduleRender();
    });
    private remotePivotStatusDirty = false;
    declare private pinnedRowsController?: GridPinnedRowsController<T>;
    /** Set by `setColumnDefs` while it hands off; taken by the mutation it delivers with. */
    private pendingDefinitionChange: Readonly<PendingDefinitionChange> | null = null;
    declare private pendingPins?: Readonly<{
        top: readonly Readonly<PinnedRow<T>>[];
        bottom: readonly Readonly<PinnedRow<T>>[];
        totals: false | Readonly<PinnedTotalsOptions>;
    }>;
    private pinRowHeight: number;
    private readonly pinBounds: Readonly<RowHeightBounds> | undefined;
    private rowHeights: ClientHierarchyInput<T>['rowHeights'];
    /** The height input the last `setRowHeightEstimate` replaced. */
    private replacedRowHeights: ClientHierarchyInput<T>['rowHeights'];
    private hierarchyAdapters: Readonly<HierarchyRuntimeAdapters<T>> | undefined;
    private hierarchyRuntime:
        | Readonly<Exclude<NormalizedHierarchyOptions<T>, { mode: 'flat' }>>
        | undefined;
    private hierarchyState: HierarchyStateModel | null = null;
    private hierarchy: HierarchyAddressView<T> | null = null;
    private publishedRemoteHierarchyState: Readonly<HierarchyState> | null = null;
    private treeInventory: Readonly<PreparedTreeInventory<T>> | undefined;
    private readonly fillOptions: false | Readonly<Required<FillOptions>>;
    private readonly historyOptions: false | Readonly<Required<HistoryOptions>>;
    private historyModel: UndoRedoModel<RowHistoryEntry<T>> | null = null;
    private readonly focusModel = new FocusModel();
    private readonly rowSelection: false | Readonly<RowSelectionOptions>;
    private readonly cellSelection: false | Readonly<CellSelectionOptions>;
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
    private rowModelRevision = 0;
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
    private editModel: EditModel | null = null;
    private committingEditToken: number | null = null;
    private datasourceFrames: DatasourceFrameCoordinator | null = null;
    private acceptedDatasourceFrame: {
        readonly emit: (presentationAccepted: boolean) => void;
        readonly isDelivered: () => boolean;
    } | null = null;

    private readonly commandHost: GridCommandHost<T> = GridCommandPipeline.createCommandHost(this);
    private readonly clipboardCommands: ClipboardCommands<T> = new ClipboardCommands<T>(
        this.commandHost,
    );
    private readonly editCommands: EditCommands<T> = new EditCommands<T>(this.commandHost);
    private readonly navigationCommands: NavigationCommands<T> = new NavigationCommands<T>(
        this.commandHost,
    );
    private readonly selectionCommands: SelectionCommands<T> = new SelectionCommands<T>(
        this.commandHost,
    );
    private readonly columnCommands: ColumnCommands<T> = new ColumnCommands<T>(this.commandHost);
    private readonly columnDefinitionCommands: ColumnDefinitionCommands<T> =
        new ColumnDefinitionCommands<T>(this.commandHost);
    private readonly viewportCommands: ViewportCommands<T> = new ViewportCommands<T>(
        this.commandHost,
    );
    private readonly rowMutationCommands: RowMutationCommands<T> = new RowMutationCommands<T>(
        this.commandHost,
    );
    private readonly dataCommands: DataCommands<T> = new DataCommands<T>(this.commandHost);
    /** Null without the remote module: then no row model is asynchronous. */
    private readonly datasourceCommands: DatasourceCommands<T> | null;
    private readonly grouping: GridGroupingFeature | null;
    private readonly spans: GridSpansFeature | null;
    private readonly serverPivotCommands: ServerPivotCommands<T> | null;
    private readonly pivotViewCommands: PivotCommands<T> | null;
    private readonly hierarchyCommands: HierarchyCommands<T> = new HierarchyCommands<T>(
        this.commandHost,
    );
    private readonly cellSpanCommands: CellSpanCommands<T> = new CellSpanCommands<T>(
        this.commandHost,
    );
    private readonly pinnedRowCommands: PinnedRowCommands<T> = new PinnedRowCommands<T>(
        this.commandHost,
    );
    private readonly commandTransactions: CommandTransactions<T> = new CommandTransactions<T>(
        this.commandHost,
    );
    private readonly rowGeometryCommands: RowGeometryCommands<T> = new RowGeometryCommands<T>(
        this.commandHost,
    );
    constructor(options: GridCommandPipelineOptions<T>) {
        if (options.cellSpans?.length) this.initialSpans = options.cellSpans;
        this.initialPivot = options.initialPivot ?? false;
        this.initialPivotRestore = options.initialPivotRestore;
        const pivot = options.pivot;
        if (pivot) {
            const pivotCommands = new pivot.GridPivotCommands<T>(options.pivotRuntime);
            this.pivotCommands = pivotCommands;
            this.pivotViewCommands = new pivot.PivotCommands<T>(this.commandHost, pivotCommands);
            this.serverPivotCommands = new pivot.ServerPivotCommands<T>(
                this.commandHost,
                pivotCommands,
            );
        } else {
            this.pivotCommands = NO_PIVOT;
            this.pivotViewCommands = null;
            this.serverPivotCommands = null;
        }
        this.datasourceCommands = options.remote
            ? new options.remote.DatasourceCommands<T>(this.commandHost)
            : null;
        this.grouping = options.grouping ?? null;
        this.spans = options.spans ?? null;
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
            const controller = this.pinnedRowCommands.ensurePinnedRowsController();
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
                isRemoteRowModel(this.rowModel) &&
                this.rowModel.kind === 'serverSide' &&
                this.rowModel.getHierarchyStore()
            ) {
                this.hierarchyState = this.rowModel.getHierarchyStore()!.getStateOwner();
                this.publishedRemoteHierarchyState = this.hierarchyState.getSnapshot();
            } else if (this.rowModel instanceof ClientSideRowModel) {
                this.hierarchyState = new HierarchyStateModel(options.hierarchy.state);
            } else throw new Error('Client hierarchy requires owned client source rows');
            this.hierarchyCommands.rememberHierarchyRuntime(options.hierarchy);
        }
    }

    initialize(): Readonly<GridState> {
        if (this.initialPivot && this.initialSpans)
            throw new Error('Cell span declarations cannot target a pivot result (synthetic)');
        if (this.initialSelection !== undefined)
            this.initialSelection = this.selectionCommands.captureSelectionRestore(
                this.initialSelection,
            );
        const identity = this.prepareIdentity(this.rowModel, this.identityModel);
        let state = this.stateModel.getSnapshot();
        if (this.initialPivot) {
            const server = isRemoteRowModel(this.rowModel) && this.rowModel.kind === 'serverSide';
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
            const initial = this.selectionCommands.prepareInitialSelection(
                identity,
                this.columnModel.getLayoutSnapshot(),
            );
            this.selectionModel = initial.model;
            if (initial.change) initial.model!.commitPrepared(initial.change);
            const restore = this.initialPivotRestore;
            if (server) {
                this.requireServerPivot().requestServerPivot(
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
            this.requirePivotView().commitPivotCommand(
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
        if (this.hierarchyRuntime)
            return this.hierarchyCommands.initializeHierarchy(identity, state);
        if (isAsyncRowModel(this.rowModel)) {
            const candidate = this.rowModel.prepareState(state);
            const change = paginationStatesEqual(state.pagination, candidate.pagination)
                ? null
                : this.stateModel.preparePatch({ version: 1, pagination: candidate.pagination });
            const columns = this.columnCommands.prepareColumns(
                this.initialColumns,
                candidate.rowCount,
            );
            const presentation = this.commandTransactions.preparePresentation(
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
            const initial = this.selectionCommands.prepareInitialSelection(
                identity,
                columns?.layout ?? this.columnModel.getLayoutSnapshot(),
                presentation,
            );
            candidate.commit();
            if (change) this.stateModel.commitPrepared(change);
            if (columns) this.columnModel.commitPrepared(columns);
            this.cellSpanCommands.acceptSpanChange(presentation.spans);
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
            const count = this.columnCommands.captureDisplayedRowCount();
            const columns = this.columnCommands.prepareColumns(this.initialColumns, count);
            const presentation = this.commandTransactions.preparePresentation(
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
            const initial = this.selectionCommands.prepareInitialSelection(
                identity,
                columns?.layout ?? this.columnModel.getLayoutSnapshot(),
                presentation,
            );
            if (columns) this.columnModel.commitPrepared(columns);
            this.cellSpanCommands.acceptSpanChange(presentation.spans);
            presentation.pinnedRows?.accept();
            presentation.commit?.();
            this.selectionModel = initial.model;
            this.commitIdentity(identity);
            if (initial.change) this.selectionModel!.commitPrepared(initial.change);
            this.selectionCommands.retainSelectedIdentities();
            this.initialSelection = undefined;
            this.initialDetails = undefined;
            return this.getState();
        }

        const result = this.createClientView(this.rowModel, state, 'stateRestore');
        const columns = this.columnCommands.prepareColumns(
            this.initialColumns,
            result.view.windowLength,
        );
        const change = !paginationStatesEqual(state.pagination, result.pagination)
            ? this.stateModel.preparePatch({
                  version: 1,
                  pagination: result.pagination,
              })
            : null;
        if (change) state = change.state;
        const presentation = this.commandTransactions.preparePresentation(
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
        const initial = this.selectionCommands.prepareInitialSelection(
            identity,
            columns?.layout ?? this.columnModel.getLayoutSnapshot(),
            presentation,
        );
        if (change) this.stateModel.commitPrepared(change);
        this.rowModel.commitDisplayView(result.view, ++this.processingVersion, 'owned');
        if (columns) this.columnModel.commitPrepared(columns);
        this.cellSpanCommands.acceptSpanChange(presentation.spans);
        presentation.pinnedRows?.accept();
        presentation.commit?.();
        this.selectionModel = initial.model;
        this.commitIdentity(identity);
        if (initial.change) this.selectionModel!.commitPrepared(initial.change);
        this.selectionCommands.retainSelectedIdentities();
        this.initialSelection = undefined;
        this.initialDetails = undefined;
        return this.getState();
    }

    getIdentityModel(): RowIdentityModel<T> {
        if (!this.identityModel) throw new Error('Grid row identity is not initialized');
        return this.identityModel;
    }

    getRowAddress(displayIndex: number): Readonly<RealRowAddress> | null {
        if (this.getPivotView() || this.destroyed) return null;
        const hierarchy = this.hierarchy;
        if (isRemoteHierarchyView(hierarchy) && !hierarchy.isCurrent()) return null;
        const identity = hierarchy?.getIdentity() ?? this.getIdentityModel();
        if (!identity.isSourceCurrent()) return null;
        return this.runValueProcessing(() =>
            readSpanRowAddress(displayIndex, this.rowModel, identity, hierarchy),
        );
    }

    getCellSpanState(): Readonly<CellSpanState> {
        return this.cellSpanCommands.getCellSpanState();
    }

    getSpanProjection(): Readonly<SpanProjection> {
        return this.cellSpanCommands.getSpanProjection();
    }

    hasCellSpanDeclarations(): boolean {
        return this.cellSpanCommands.hasCellSpanDeclarations();
    }

    setCellSpans(declarations: readonly Readonly<CellSpan>[]): void {
        return this.cellSpanCommands.setCellSpans(declarations);
    }

    getCheckboxColumnId(layout: Readonly<ColumnLayoutSnapshot<T>>): string | null {
        return this.selectionCommands.getCheckboxColumnId(layout);
    }

    getSelectionState(): Readonly<SelectionState> {
        return this.selectionCommands.getSelectionState();
    }
    getActiveSelectionState(): Readonly<SelectionState | SelectionStateV3> {
        return this.selectionCommands.getActiveSelectionState();
    }

    applySelectionState(state: Readonly<SelectionState>, source?: GridEventSource): void {
        return this.selectionCommands.applySelectionState(state, source);
    }

    getSelectionModel(): SelectionModel | null {
        return this.selectionCommands.getSelectionModel();
    }

    getRowSelectionSummary(): Readonly<RowSelectionSummary> {
        return this.selectionCommands.getRowSelectionSummary();
    }

    toggleFilteredRowSelection(): void {
        return this.selectionCommands.toggleFilteredRowSelection();
    }

    selectRowFromUi(
        displayIndex: number,
        colId: string,
        action: 'replace' | 'toggle' | 'extend',
        focusDom?: Parameters<SelectionCommands<T>['selectRowFromUi']>[3],
    ): boolean {
        return this.selectionCommands.selectRowFromUi(displayIndex, colId, action, focusDom);
    }

    setRowSelected(
        address: Readonly<RowAddress>,
        selected: boolean,
        source?: GridEventSource,
    ): boolean {
        return this.selectionCommands.setRowSelected(address, selected, source);
    }

    toggleRowSelected(address: Readonly<RowAddress>, source?: GridEventSource): boolean {
        return this.selectionCommands.toggleRowSelected(address, source);
    }

    isRowSelected(address: Readonly<RowAddress>): boolean {
        return this.selectionCommands.isRowSelected(address);
    }

    selectAllRows(scope?: 'filtered' | 'page' | 'all', source?: GridEventSource): void {
        return this.selectionCommands.selectAllRows(scope, source);
    }

    clearRowSelection(source?: GridEventSource): void {
        return this.selectionCommands.clearRowSelection(source);
    }

    canStartCellRange(
        hit: Readonly<{ displayIndex: number; colId: string }>,
        add: boolean,
    ): boolean {
        return this.selectionCommands.canStartCellRange(hit, add);
    }

    canAddCellRange(): boolean {
        return this.selectionCommands.canAddCellRange();
    }

    getCellGestureAnchor(
        fallback: Readonly<{ displayIndex: number; colId: string }>,
    ): Readonly<{ displayIndex: number; colId: string; rangeId?: string | null }> {
        return this.selectionCommands.getCellGestureAnchor(fallback);
    }

    getCellGestureRowKey(displayIndex: number): string | undefined {
        return this.selectionCommands.getCellGestureRowKey(displayIndex);
    }

    selectCellFromUi(
        displayIndex: number,
        colId: string,
        action: 'replace' | 'add' | 'extend',
        selectRow?: Parameters<SelectionCommands<T>['selectCellFromUi']>[3],
        ensureVisible?: Parameters<SelectionCommands<T>['selectCellFromUi']>[4],
        gestureStart?: Readonly<DisplayCellAddress>,
    ): boolean {
        return this.selectionCommands.selectCellFromUi(
            displayIndex,
            colId,
            action,
            selectRow,
            ensureVisible,
            gestureStart,
        );
    }

    setCellRange(
        anchor: Readonly<DisplayCellAddress>,
        focus: Readonly<DisplayCellAddress>,
        add?: Parameters<SelectionCommands<T>['setCellRange']>[2],
        source?: GridEventSource,
    ): boolean {
        return this.selectionCommands.setCellRange(anchor, focus, add, source);
    }

    selectAllCells(source?: GridEventSource): void {
        return this.selectionCommands.selectAllCells(source);
    }

    selectColumnCells(colId: string, source?: GridEventSource): void {
        return this.selectionCommands.selectColumnCells(colId, source);
    }

    clearCellSelection(source?: GridEventSource): void {
        return this.selectionCommands.clearCellSelection(source);
    }

    clearSelection(source?: GridEventSource): void {
        return this.selectionCommands.clearSelection(source);
    }

    private withIdentityErrors<R>(source: GridEventSource, operation: () => R): R {
        try {
            return this.runValueProcessing(operation);
        } catch (error) {
            if (error instanceof RowIdentityError) this.emitValueError(error, source);
            throw error;
        }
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
        return this.rowGeometryCommands.prepareFullWidthHeightReset(
            kinds,
            hierarchy,
            filteredSources,
        );
    }

    getFocusPosition(): Readonly<FocusPosition> {
        return this.navigationCommands.getFocusPosition();
    }

    /** The position a focus command would commit, without committing it. */
    probeFocus(run: () => unknown): Readonly<FocusPosition> | undefined {
        return this.navigationCommands.probeFocus(run);
    }

    isFocusProjectionCurrent(): boolean {
        return this.navigationCommands.isFocusProjectionCurrent();
    }

    getFullWidthDisplayIndex(
        row: Readonly<import('../types/layout').RealRowAddress>,
    ): number | undefined {
        return this.navigationCommands.getFullWidthDisplayIndex(row);
    }

    setFocusedFullWidthRow(
        row: Readonly<import('../types/layout').DisplayNodeOrRowAddress>,
        options?: Readonly<FocusOptions>,
        source?: GridEventSource,
        preferredColId?: string | null,
    ): boolean {
        return this.navigationCommands.setFocusedFullWidthRow(row, options, source, preferredColId);
    }

    setFocusedCell(
        cell: Readonly<CellAddress> | null,
        options?: Readonly<FocusOptions>,
        source?: GridEventSource,
    ): boolean {
        return this.navigationCommands.setFocusedCell(cell, options, source);
    }

    setFocusedDisplayCell(
        cell: Readonly<DisplayCellAddress> | null,
        options?: Readonly<FocusOptions>,
        source?: GridEventSource,
    ): boolean {
        return this.navigationCommands.setFocusedDisplayCell(cell, options, source);
    }

    setFocusedHeader(
        colId: string,
        options?: Readonly<FocusOptions>,
        source?: GridEventSource,
    ): boolean {
        return this.navigationCommands.setFocusedHeader(colId, options, source);
    }

    resolveRowId(id: string): number | undefined {
        return this.navigationCommands.resolveRowId(id);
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

    resolveHeightSourceAddress(
        address: Readonly<import('../types/layout').RowHeightAddress>,
    ): number | undefined {
        return this.rowGeometryCommands.resolveHeightSourceAddress(address);
    }

    ensureRowVisible(address: Readonly<RowAddress>, alignment?: ScrollAlignment): boolean {
        return this.viewportCommands.ensureRowVisible(address, alignment);
    }

    ensureColumnVisible(colId: string, alignment?: ScrollAlignment): boolean {
        return this.viewportCommands.ensureColumnVisible(colId, alignment);
    }

    ensureCellVisible(cell: Readonly<CellAddress>, alignment?: ScrollAlignment): boolean {
        return this.viewportCommands.ensureCellVisible(cell, alignment);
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
                : this.selectionCommands.getSavedSelection(),
        });
    }

    getPinnedRowsSnapshot(): Readonly<PinnedRowsSnapshot<T>> | undefined {
        return this.pinnedRowCommands.getPinnedRowsSnapshot();
    }

    getPinnedCellValue(address: PinnedRegionAddress, colId: string, raw: boolean): unknown {
        return this.clipboardCommands.getPinnedCellValue(address, colId, raw);
    }

    reconcilePinnedRegionFocus(): void {
        return this.navigationCommands.reconcilePinnedRegionFocus();
    }

    getPinnedRegionRank(
        address: PinnedRegionAddress,
        snapshot?: Readonly<PinnedRowsSnapshot<T>> | undefined,
        budget?: Readonly<PinnedRowBudget> | undefined,
    ): number | undefined {
        return this.pinnedRowCommands.getPinnedRegionRank(address, snapshot, budget);
    }

    getPinnedNavigationRegions():
        | Readonly<{ top: readonly PinnedRegionAddress[]; bottom: readonly PinnedRegionAddress[] }>
        | undefined {
        return this.navigationCommands.getPinnedNavigationRegions();
    }

    setFocusedRegionCell(
        address: PinnedRegionAddress,
        colId: string,
        options?: Readonly<FocusOptions>,
        source?: GridEventSource,
    ): boolean {
        return this.navigationCommands.setFocusedRegionCell(address, colId, options, source);
    }

    ensureRegionCellVisible(address: PinnedRegionAddress, colId: string): boolean {
        return this.viewportCommands.ensureRegionCellVisible(address, colId);
    }

    getPinnedRows(region: PinnedRowRegion): readonly Readonly<PinnedRow<T>>[] {
        return this.pinnedRowCommands.getPinnedRows(region);
    }

    setPinnedRows(region: PinnedRowRegion, rows: readonly Readonly<PinnedRow<T>>[]): void {
        return this.pinnedRowCommands.setPinnedRows(region, rows);
    }

    clearPinnedRows(source?: GridEventSource): void {
        return this.pinnedRowCommands.clearPinnedRows(source);
    }

    setPinnedTotals(options: false | Readonly<PinnedTotalsOptions>): void {
        return this.pinnedRowCommands.setPinnedTotals(options);
    }

    preparePinnedRowsPresentation(
        hierarchy?: ClientHierarchy<T> | RemoteHierarchyView<T>,
        retainHeights?: Parameters<PinnedRowCommands<T>['preparePinnedRowsPresentation']>[1],
        pivot?: Parameters<PinnedRowCommands<T>['preparePinnedRowsPresentation']>[2],
    ): PreparedPinnedRowsCommit<T> | undefined {
        return this.pinnedRowCommands.preparePinnedRowsPresentation(
            hierarchy,
            retainHeights,
            pivot,
        );
    }

    applyColumnState(state: Readonly<ColumnState>, source: GridEventSource): void {
        return this.columnCommands.applyColumnState(state, source);
    }

    setColumnDefs(
        columnDefs: readonly ColumnDef<T>[],
        update: Readonly<ColumnDefinitionsUpdate<T>>,
        source: GridEventSource,
    ): void {
        return this.columnDefinitionCommands.setColumnDefs(columnDefs, update, source);
    }

    applyColumnStatePatch(patch: Readonly<ColumnStatePatch>, source: GridEventSource): void {
        return this.columnCommands.applyColumnStatePatch(patch, source);
    }

    resetColumnState(source: GridEventSource): void {
        return this.columnCommands.resetColumnState(source);
    }

    setColumnWidth(colId: string, width: number, source: GridEventSource): void {
        return this.columnCommands.setColumnWidth(colId, width, source);
    }

    setColumnVisibility(colId: string, isVisible: boolean, source: GridEventSource): void {
        return this.columnCommands.setColumnVisibility(colId, isVisible, source);
    }

    moveColumn(colId: string, targetIndex: number, source: GridEventSource): void {
        return this.columnCommands.moveColumn(colId, targetIndex, source);
    }

    setColumnFlex(colId: string, flex: number | null, source: GridEventSource): void {
        return this.columnCommands.setColumnFlex(colId, flex, source);
    }

    setColumnPinned(colId: string, pinned: ColumnPin, source: GridEventSource): void {
        return this.columnCommands.setColumnPinned(colId, pinned, source);
    }

    sizeColumnsToFit(ids: readonly string[] | undefined, source: GridEventSource): void {
        return this.columnCommands.sizeColumnsToFit(ids, source);
    }

    autoSizeColumns(ids: readonly string[], source: GridEventSource): void {
        return this.columnCommands.autoSizeColumns(ids, source);
    }

    getRowModel(): OwnedRowModel<T> {
        return this.rowModel;
    }

    private requirePivotView(): PivotCommands<T> {
        if (!this.pivotViewCommands) throw missingPivotModule();
        return this.pivotViewCommands;
    }
    private requireServerPivot(): ServerPivotCommands<T> {
        if (!this.serverPivotCommands) throw missingPivotModule();
        return this.serverPivotCommands;
    }

    getPivotView(): PivotResultView | null {
        return this.pivotCommands.getView();
    }

    pivotCellAt(
        index: number,
        colId: string,
    ): Readonly<import('../types').PivotResultCellAddress> | undefined {
        return this.pivotViewCommands?.pivotCellAt(index, colId);
    }
    completePivotPresentation(): void {
        this.pivotViewCommands?.completePivotPresentation();
    }
    getPivotState(): Readonly<PivotState> {
        return this.pivotCommands.getState();
    }
    getDisplayedPivotNode(index: number): Readonly<PivotResultNode> | undefined {
        return this.pivotViewCommands?.getDisplayedPivotNode(index);
    }
    getPivotCounts(): Readonly<PivotCounts> | null {
        return this.pivotViewCommands?.getPivotCounts() ?? null;
    }

    preparePivotRowGeometry(
        view: PivotResultView,
        revision?: Parameters<PivotCommands<T>['preparePivotRowGeometry']>[1],
    ): RowHeightIndex | null {
        return this.requirePivotView().preparePivotRowGeometry(view, revision);
    }

    getServerPivotCounts(): Readonly<ServerPivotCounts> | null {
        return this.serverPivotCommands?.getServerPivotCounts() ?? null;
    }
    getPivotRequestState(): Readonly<PivotRequestState> {
        return this.remotePivot.getRequestState();
    }
    setPivotColumnLimit(limit: number): boolean {
        return this.requirePivotView().setPivotColumnLimit(limit);
    }

    setFocusedPivotCell(
        cell: Readonly<PivotResultCellAddress> | null,
        options?: Readonly<FocusOptions>,
        source?: GridEventSource,
    ): boolean {
        if (!this.pivotViewCommands) {
            this.assertCanMutate();
            return false;
        }
        return this.pivotViewCommands.setFocusedPivotCell(cell, options, source);
    }
    ensurePivotCellVisible(cell: Readonly<PivotResultCellAddress>): boolean {
        return this.viewportCommands.ensurePivotCellVisible(cell);
    }
    setPivotCellRange(
        anchor: Readonly<PivotResultCellAddress>,
        focus: Readonly<PivotResultCellAddress>,
        add?: Parameters<PivotCommands<T>['setPivotCellRange']>[2],
        source?: GridEventSource,
    ): boolean {
        if (!this.pivotViewCommands) {
            this.assertCanMutate();
            if (this.cellSelection === false) throw new Error('Cell selection is disabled');
            return false;
        }
        return this.pivotViewCommands.setPivotCellRange(anchor, focus, add, source);
    }
    applyPivotSelectionState(state: Readonly<SelectionStateV3>): void {
        return this.requirePivotView().applyPivotSelectionState(state);
    }
    navigatePivot(
        target: Readonly<NavigationTarget>,
        extend: boolean,
        ensureVisible?: Parameters<PivotCommands<T>['navigatePivot']>[2],
    ): boolean {
        return this.requirePivotView().navigatePivot(target, extend, ensureVisible);
    }
    setPivotGroupExpanded(
        row: Readonly<PivotResultRowAddress>,
        expanded: boolean,
        source?: GridEventSource,
    ): boolean {
        if (!this.pivotViewCommands) {
            this.assertCanMutate();
            return false;
        }
        return this.pivotViewCommands.setPivotGroupExpanded(row, expanded, source);
    }
    getPivotClipboardText(
        raw: boolean,
        maxCells: number,
        maxTextLength: number,
        cell?: Readonly<FocusPosition>,
    ): string | null {
        return this.clipboardCommands.getPivotClipboardText(raw, maxCells, maxTextLength, cell);
    }

    setPivot(options: false | Readonly<PivotOptions>): void {
        if (!this.pivotViewCommands && options === false) {
            // Without the module pivot is never on, so turning it off changes nothing.
            this.assertCanMutate();
            return;
        }
        return this.requirePivotView().setPivot(options);
    }

    getClipboardContext(): Readonly<ClipboardTargetContext> {
        return this.clipboardCommands.getClipboardContext();
    }

    getHierarchyCellValue(displayIndex: number, colId: string, raw: boolean): unknown {
        return this.hierarchyCommands.getHierarchyCellValue(displayIndex, colId, raw);
    }

    getHierarchyCounts(): Readonly<HierarchyCounts> | null {
        return this.hierarchyCommands.getHierarchyCounts();
    }

    getClientHierarchy(): ClientHierarchy<T> | null {
        return this.hierarchyCommands.getClientHierarchy();
    }

    /**
     * Takes a new body row height. Pinned rows and pivot results take it on their next build; a
     * client hierarchy rebuilds its height inventory on the next full height reset, because its
     * height input is a new object.
     */
    setRowHeightEstimate(rowHeight: number, fullWidthHeight: number): void {
        this.pinRowHeight = rowHeight;
        this.pinnedRowsController?.setRowHeight(rowHeight);
        const heights = this.rowHeights;
        if (
            !heights ||
            (heights.estimate === rowHeight && heights.fullWidthHeight === fullWidthHeight)
        )
            return;
        const previous = this.replacedRowHeights;
        this.replacedRowHeights = heights;
        // Returning to the values just replaced (a failed change rolled back) restores the same
        // object, so the client hierarchy does not rebuild its height inventory for nothing.
        this.rowHeights =
            previous?.estimate === rowHeight &&
            previous.fullWidthHeight === fullWidthHeight &&
            previous.getHeight === heights.getHeight &&
            previous.getFullWidth === heights.getFullWidth
                ? previous
                : Object.freeze({ ...heights, estimate: rowHeight, fullWidthHeight });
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
        return this.hierarchyCommands.prepareHierarchyHeightReset(addresses);
    }
    getHierarchyView(): HierarchyAddressView<T> | null {
        return this.hierarchyCommands.getHierarchyView();
    }

    getDisplayedRowCount(): number {
        return this.columnCommands.captureDisplayedRowCount();
    }

    ensureDisplayNodeVisible(
        address: Readonly<DisplayNodeAddress>,
        alignment?: ScrollAlignment,
    ): boolean {
        return this.viewportCommands.ensureDisplayNodeVisible(address, alignment);
    }

    setHierarchyMetadataLimit(limit: number): boolean {
        return this.hierarchyCommands.setHierarchyMetadataLimit(limit);
    }

    getGroupingState(): Readonly<HierarchyState> {
        return this.hierarchyCommands.getGroupingState();
    }

    getDisplayedRowNode(index: number): Readonly<DisplayNode<T>> | undefined {
        return this.hierarchyCommands.getDisplayedRowNode(index);
    }

    handleHierarchyKey(key: string): boolean {
        return this.hierarchyCommands.handleHierarchyKey(key);
    }

    setRowGrouping(options: Readonly<RowGroupingOptions<T>> | false): void {
        return this.hierarchyCommands.setRowGrouping(options);
    }

    setHierarchyOptions(options: Readonly<HierarchyOptions<T>> | false): void {
        return this.hierarchyCommands.setHierarchyOptions(options);
    }

    setGroupExpanded(
        address: Readonly<DisplayNodeAddress>,
        expanded: boolean,
        source?: GridEventSource,
    ): boolean {
        return this.hierarchyCommands.setGroupExpanded(address, expanded, source);
    }

    toggleHierarchyFromUi(address: Readonly<DisplayNodeAddress>): boolean {
        return this.hierarchyCommands.toggleHierarchyFromUi(address);
    }

    expandAllGroups(source?: GridEventSource): boolean {
        return this.hierarchyCommands.expandAllGroups(source);
    }
    collapseAllGroups(source?: GridEventSource): boolean {
        return this.hierarchyCommands.collapseAllGroups(source);
    }

    // Without the remote module the row model is client or direct: the datasource calls answer
    // as they do for such a row model.
    getDatasourceState(): Readonly<DatasourceState> | null {
        return this.datasourceCommands?.getDatasourceState() ?? null;
    }

    setRemoteDatasource(datasource: RemoteDatasource<T>): void {
        if (this.datasourceCommands) return this.datasourceCommands.setRemoteDatasource(datasource);
        this.assertCanMutate();
        throw new Error('setRemoteDatasource requires infinite or serverSide row model');
    }
    setViewportDatasource(datasource: ViewportDatasource<T>): void {
        if (this.datasourceCommands)
            return this.datasourceCommands.setViewportDatasource(datasource);
        this.assertCanMutate();
        throw new Error('setViewportDatasource requires viewport row model');
    }
    setDatasourceContext(context: unknown): void {
        if (this.datasourceCommands) return this.datasourceCommands.setDatasourceContext(context);
        this.assertCanMutate();
        throw new Error('Datasource context requires an asynchronous row model');
    }
    retryFailedRows(): void {
        if (this.datasourceCommands) return this.datasourceCommands.retryFailedRows();
        this.assertCanMutate(true);
        throw new Error('Retry requires an asynchronous row model');
    }

    prepareDatasourceFrame(
        getInvalidationKey?: () => string,
    ): Readonly<PreparedDatasourceFrame<T>> | null {
        return this.datasourceCommands?.prepareDatasourceFrame(getInvalidationKey) ?? null;
    }

    isDatasourceFrameBlocked(): boolean {
        return this.datasourceFrames?.isBlocked() ?? false;
    }

    hasPendingDatasourcePresentation(): boolean {
        return this.acceptedDatasourceFrame !== null;
    }

    completeDatasourcePresentation(): void {
        this.datasourceCommands?.completeDatasourcePresentation();
    }

    emitAcceptedDatasourceEvents(): void {
        this.datasourceCommands?.emitAcceptedDatasourceEvents();
    }

    getEditSession(): Readonly<EditSession> | null {
        return this.editCommands.getEditSession();
    }

    startEditing(
        cell: Readonly<CellAddress>,
        source?: GridEventSource,
        focus?: Parameters<EditCommands<T>['startEditing']>[2],
    ): boolean {
        return this.editCommands.startEditing(cell, source, focus);
    }

    commitEditing(newValue: unknown): Readonly<CellMutationResult> | null {
        return this.editCommands.commitEditing(newValue);
    }

    invalidateEditing(message: string): void {
        return this.editCommands.invalidateEditing(message);
    }

    cancelEditing(reason?: EditSessionChangeReason, source?: GridEventSource): boolean {
        return this.editCommands.cancelEditing(reason, source);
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
        return this.rowMutationCommands.applyRowTransaction(transaction);
    }

    getHistoryState(): Readonly<HistoryState> {
        return this.editCommands.getHistoryState();
    }

    getFillStamp(): string {
        return this.editCommands.getFillStamp();
    }

    getFillSelection(): Readonly<FillSelection> | null {
        return this.editCommands.getFillSelection();
    }

    fillSelectionFromKeyboard(axis: 'down' | 'right'): void {
        return this.editCommands.fillSelectionFromKeyboard(axis);
    }

    fillSelectionFromUi(source: Readonly<FillSelection>, target: Readonly<FillSelection>): void {
        return this.editCommands.fillSelectionFromUi(source, target);
    }

    fillCells(
        source: Readonly<FillRange>,
        target: Readonly<FillRange>,
    ): Readonly<CellMutationResult> | null {
        return this.editCommands.fillCells(source, target);
    }

    clearHistory(): boolean {
        return this.editCommands.clearHistory();
    }

    undo(source?: GridEventSource): Readonly<HistoryResult> {
        return this.editCommands.undo(source);
    }

    redo(source?: GridEventSource): Readonly<HistoryResult> {
        return this.editCommands.redo(source);
    }

    applyRowTransactions(
        transactions: readonly Readonly<RowDataTransaction<T>>[],
    ): Readonly<RowTransactionResult> {
        return this.rowMutationCommands.applyRowTransactions(transactions);
    }

    applyCellChanges(
        changes: readonly Readonly<CellValueChange>[],
        options?: Readonly<CellMutationOptions>,
    ): Readonly<CellMutationResult> {
        return this.editCommands.applyCellChanges(changes, options);
    }

    setRowData(rowData: readonly T[]): void {
        return this.dataCommands.setRowData(rowData);
    }

    setRowSource(rowSource: RowSource<T>): void {
        return this.dataCommands.setRowSource(rowSource);
    }

    refreshRows(): void {
        return this.dataCommands.refreshRows();
    }

    applyStatePatch(state: Readonly<GridStatePatch>, source: GridEventSource): void {
        return this.dataCommands.applyStatePatch(state, source);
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
        operation:
            | 'columnMenuProvider'
            | 'columnMenuAction'
            | 'columnMenuCommand'
            | 'bodyMenuProvider'
            | 'bodyMenuAction',
        colId: string | undefined,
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
            ...(colId === undefined ? {} : { colId }),
            message: error.message,
        });
        try {
            this.commandTransactions.emitEvents([event]);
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

    /** A failed footer export; API callers receive the rejection instead. */
    emitExportError(cause: unknown): void {
        if (cause instanceof GridValueError || cause instanceof RowIdentityError) return;
        this.emitDataCommandError('export', cause, 'ui', 'Export');
    }

    emitPresentationError(cause: unknown, source: GridEventSource): void {
        if (cause instanceof AggregateError && this.valueDeliveryFailures.has(cause)) throw cause;
        if (cause instanceof GridValueError || cause instanceof RowIdentityError) {
            if (!this.reportedValueErrors.has(cause)) this.emitValueError(cause, source);
            return;
        }
        this.commandTransactions.emitEvents([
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
            this.commandTransactions.emitEvents([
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
            this.commandTransactions.emitEvents(events);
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
        this.serverPivotCommands?.cancelServerPivot();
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
        this.hierarchyCommands.clearRemoteReadView();
        this.historyModel?.destroy();
        this.historyModel = null;
        if (isClientHierarchy(this.hierarchy)) this.hierarchy.destroy();
        this.hierarchy = null;
        this.navigationCommands.focusHierarchy = null;
        this.navigationCommands.focusAddress = null;
        this.hierarchyState?.destroy();
        this.hierarchyState = null;
        this.hierarchyRuntime = undefined;
        this.hierarchyAdapters = undefined;
        this.treeInventory = undefined;
        this.editCommands.fillSelectionCache = null;
        this.destroyed = true;
        if (isAsyncRowModel(this.rowModel))
            this.runValueProcessing(() => {
                if (isAsyncRowModel(this.rowModel)) this.rowModel.destroy();
            });
        this.editModel?.stop();
        this.editModel = null;
        this.focusModel.destroy();
        this.selectionModel?.destroy();
        this.selectionCommands.rowSummary = null;
        this.rowAnchor = null;
        this.cellAnchor = null;
        this.initialSelection = undefined;
        this.initialDetails = undefined;
        this.savedEmptySelection = null;
        this.pinnedRowsController?.destroy();
        this.pinnedRowsController = undefined;
        this.pendingPins = undefined;
        this.emptySelection = null;
        this.navigationCommands.focusRowModelRevision = -1;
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
        source?: GridEventSource,
    ): boolean {
        return this.rowGeometryCommands.applyDetailLayout(prepare, source);
    }

    prepareFrameSpanChange(
        candidate: Readonly<
            Pick<
                GridPresentationCandidate<T>,
                'layout' | 'rowCount' | 'heightHierarchy' | 'pivotView'
            > & { readonly rowGeometry?: import('../rendering/RowGeometry').RowGeometry }
        >,
    ): Readonly<PreparedSpanChange> | undefined {
        return this.cellSpanCommands.prepareFrameSpanChange(candidate);
    }

    private replaceRowModel(rowModel: OwnedRowModel<T>): void {
        const previous = this.rowModel;
        if (previous !== rowModel) {
            if (this.getPivotRequestState().status !== 'idle')
                this.serverPivotCommands?.cancelServerPivot();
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

    /**
     * Whether a mutation would be accepted now: no menu provider, value processing, event
     * dispatch or whole server pivot restore is running. Unlike `assertCanMutate` it changes
     * nothing, so it does not cancel the restore.
     */
    isMutationAllowed(): boolean {
        return (
            !this.destroyed &&
            !this.menuProviderActive &&
            !this.valueProcessing &&
            this.eventDispatchDepth === 0 &&
            !(
                this.getPivotRequestState().status !== 'idle' &&
                this.remotePivot.getIntent()?.wholeRestore
            )
        );
    }

    // Keep the busy-state checks in isMutationAllowed aligned with this guard.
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
            this.serverPivotCommands?.cancelServerPivot();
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

    /** One lazy view of pipeline-owned state and operations; each domain receives only its narrow host type. */
    private static createCommandHost<T extends object>(
        pipeline: GridCommandPipeline<T>,
    ): GridCommandHost<T> {
        return {
            get acceptedDatasourceFrame(): GridCommandPipeline<T>['acceptedDatasourceFrame'] {
                return pipeline.acceptedDatasourceFrame;
            },
            set acceptedDatasourceFrame(value: GridCommandPipeline<T>['acceptedDatasourceFrame']) {
                pipeline.acceptedDatasourceFrame = value;
            },
            acceptInteractionSource(pending: Readonly<PreparedInteractionSource<T>>): void {
                return pipeline.selectionCommands.acceptInteractionSource(pending);
            },
            acceptRemoteHierarchyOwner(): void {
                return pipeline.hierarchyCommands.acceptRemoteHierarchyOwner();
            },
            acceptSpanChange(change: Readonly<PreparedSpanChange> | undefined): void {
                return pipeline.cellSpanCommands.acceptSpanChange(change);
            },
            applyStatePatch(state: Readonly<GridStatePatch>, source: GridEventSource): void {
                return pipeline.applyStatePatch(state, source);
            },
            refreshRows(): void {
                return pipeline.refreshRows();
            },
            assertCanMutate(
                preserveRestore?: Parameters<GridCommandPipeline<T>['assertCanMutate']>[0],
            ): void {
                return pipeline.assertCanMutate(preserveRestore);
            },
            assertVisibleColumn(colId: string): void {
                return pipeline.viewportCommands.assertVisibleColumn(colId);
            },
            cancelServerPivot(): void {
                return pipeline.serverPivotCommands?.cancelServerPivot();
            },
            canRetainIdentity(identity: RowIdentityModel<T>): boolean {
                return pipeline.canRetainIdentity(identity);
            },
            captureDisplayedRowCount(): number {
                return pipeline.columnCommands.captureDisplayedRowCount();
            },
            captureSuspendedSource(): Readonly<SuspendedGridViewState> {
                return pipeline.requirePivotView().captureSuspendedSource();
            },
            get cellAnchor(): GridCommandPipeline<T>['cellAnchor'] {
                return pipeline.cellAnchor;
            },
            set cellAnchor(value: GridCommandPipeline<T>['cellAnchor']) {
                pipeline.cellAnchor = value;
            },
            get cellSelection(): GridCommandPipeline<T>['cellSelection'] {
                return pipeline.cellSelection;
            },
            get cellSpanCommands(): GridCommandPipeline<T>['cellSpanCommands'] {
                return pipeline.cellSpanCommands;
            },
            clearRemoteReadView(): void {
                return pipeline.hierarchyCommands.clearRemoteReadView();
            },
            get columnCommands(): GridCommandPipeline<T>['columnCommands'] {
                return pipeline.columnCommands;
            },
            get columnModel(): GridCommandPipeline<T>['columnModel'] {
                return pipeline.columnModel;
            },
            get commandTransactions(): GridCommandPipeline<T>['commandTransactions'] {
                return pipeline.commandTransactions;
            },
            commitHierarchyView(
                command: Readonly<PreparedGridHierarchy<T, HierarchyAddressView<T>>>,
                source: GridEventSource,
                requestedChange?: GridStateChange | null,
                restoreColumns?: Readonly<ColumnState>,
                mutation?: Readonly<HierarchySourceCommit<T>>,
                runtime?: Parameters<HierarchyCommands<T>['commitHierarchyView']>[5],
                owner?: Parameters<HierarchyCommands<T>['commitHierarchyView']>[6],
                nextTree?: Parameters<HierarchyCommands<T>['commitHierarchyView']>[7],
                resetHistory?: Parameters<HierarchyCommands<T>['commitHierarchyView']>[8],
                selectionRestore?: Readonly<SelectionState>,
                nextIdentity?: RowIdentityModel<T>,
                focusRestore?: Readonly<AdvancedFocusPosition> | null,
                detailRestore?: Readonly<import('../types').DetailState>,
            ): boolean {
                return pipeline.hierarchyCommands.commitHierarchyView(
                    command,
                    source,
                    requestedChange,
                    restoreColumns,
                    mutation,
                    runtime,
                    owner,
                    nextTree,
                    resetHistory,
                    selectionRestore,
                    nextIdentity,
                    focusRestore,
                    detailRestore,
                );
            },
            commitIdentity(identity: RowIdentityModel<T>): void {
                return pipeline.commitIdentity(identity);
            },
            commitPivotCommand(
                options: false | Readonly<PivotOptions>,
                source: GridEventSource,
                processingPatch?: Readonly<import('../types').LegacyGridStatePatch>,
                mutation?: Readonly<HierarchySourceCommit<T>>,
                restoreColumns?: Readonly<ColumnState>,
                expansion?: Readonly<PivotExpansionState>,
                restore?: ReturnType<typeof splitGridStateInput>,
                initializing?: Parameters<PivotCommands<T>['commitPivotCommand']>[7],
            ): boolean {
                return pipeline
                    .requirePivotView()
                    .commitPivotCommand(
                        options,
                        source,
                        processingPatch,
                        mutation,
                        restoreColumns,
                        expansion,
                        restore,
                        initializing,
                    );
            },
            commitPivotInteraction(
                selection: Readonly<SelectionStateV3>,
                focus: Readonly<FocusPosition> | undefined,
                source: GridEventSource,
            ): boolean {
                return pipeline.requirePivotView().commitPivotInteraction(selection, focus, source);
            },
            commitReconciledFocus(change: Readonly<FocusChange> | null): void {
                return pipeline.navigationCommands.commitReconciledFocus(change);
            },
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
                return pipeline.rowMutationCommands.commitRowTransaction(
                    previous,
                    candidate,
                    previousEpoch,
                    source,
                    cellChanges,
                    replay,
                    tree,
                );
            },
            commitServerPivot(
                intent: Readonly<ServerPivotIntent<T>>,
                generation?: Readonly<RemotePivotGeneration<T>>,
                dataUpdate?: Parameters<ServerPivotCommands<T>['commitServerPivot']>[2],
            ): boolean {
                return pipeline
                    .requireServerPivot()
                    .commitServerPivot(intent, generation, dataUpdate);
            },
            get committingEditToken(): GridCommandPipeline<T>['committingEditToken'] {
                return pipeline.committingEditToken;
            },
            set committingEditToken(value: GridCommandPipeline<T>['committingEditToken']) {
                pipeline.committingEditToken = value;
            },
            createClientView(
                rowModel: ClientSideRowModel<T>,
                state: Readonly<LegacyGridState>,
                source: GridEventSource,
            ): Readonly<ClientDataResult> {
                return pipeline.createClientView(rowModel, state, source);
            },
            createInteractionEvents(
                source: GridEventSource,
                selection: Readonly<SelectionChange> | null,
                focus: Readonly<FocusChange> | null,
                previousState?: Readonly<GridState>,
            ): GridEventMap[GridEventType][] {
                return pipeline.commandTransactions.createInteractionEvents(
                    source,
                    selection,
                    focus,
                    previousState,
                );
            },
            get datasourceFrames(): GridCommandPipeline<T>['datasourceFrames'] {
                return pipeline.datasourceFrames;
            },
            set datasourceFrames(value: GridCommandPipeline<T>['datasourceFrames']) {
                pipeline.datasourceFrames = value;
            },
            get destroyed(): GridCommandPipeline<T>['destroyed'] {
                return pipeline.destroyed;
            },
            discardHierarchyCommand(
                command: Readonly<PreparedGridHierarchy<T, HierarchyAddressView<T>>> | null,
                interaction:
                    | ReturnType<
                          NonNullable<GridCommandPipelineHooks<T>['prepareHierarchyInteraction']>
                      >
                    | undefined,
                causes?: readonly unknown[],
                selection?: SelectionModel,
            ): void {
                return pipeline.hierarchyCommands.discardHierarchyCommand(
                    command,
                    interaction,
                    causes,
                    selection,
                );
            },
            get editCommands(): GridCommandPipeline<T>['editCommands'] {
                return pipeline.editCommands;
            },
            get editModel(): GridCommandPipeline<T>['editModel'] {
                return pipeline.editModel;
            },
            set editModel(value: GridCommandPipeline<T>['editModel']) {
                pipeline.editModel = value;
            },
            emitDataCommandError(
                operation: NonNullable<GridErrorEvent['operation']>,
                cause: unknown,
                source: GridEventSource,
                label: string,
            ): void {
                return pipeline.emitDataCommandError(operation, cause, source, label);
            },
            emitEvents(events: readonly GridEventMap[GridEventType][]): void {
                return pipeline.commandTransactions.emitEvents(events);
            },
            emitMutation(context: Readonly<GridMutationContext<T>>): void {
                return pipeline.commandTransactions.emitMutation(context);
            },
            emitValueError(
                error: GridValueError | RowIdentityError,
                source?: GridEventSource,
            ): void {
                return pipeline.emitValueError(error, source);
            },
            emitValueErrors(
                errors: readonly (GridValueError | RowIdentityError)[],
                source?: GridEventSource,
            ): void {
                return pipeline.emitValueErrors(errors, source);
            },
            get emptySelection(): GridCommandPipeline<T>['emptySelection'] {
                return pipeline.emptySelection;
            },
            set emptySelection(value: GridCommandPipeline<T>['emptySelection']) {
                pipeline.emptySelection = value;
            },
            ensurePinnedRowsController(): GridPinnedRowsController<T> {
                return pipeline.pinnedRowCommands.ensurePinnedRowsController();
            },
            get eventDispatchDepth(): GridCommandPipeline<T>['eventDispatchDepth'] {
                return pipeline.eventDispatchDepth;
            },
            set eventDispatchDepth(value: GridCommandPipeline<T>['eventDispatchDepth']) {
                pipeline.eventDispatchDepth = value;
            },
            get eventService(): GridCommandPipeline<T>['eventService'] {
                return pipeline.eventService;
            },
            get fillOptions(): GridCommandPipeline<T>['fillOptions'] {
                return pipeline.fillOptions;
            },
            finishMutation(context: Readonly<GridFinishMutationContext<T>>): void {
                return pipeline.commandTransactions.finishMutation(context);
            },
            get focusModel(): GridCommandPipeline<T>['focusModel'] {
                return pipeline.focusModel;
            },
            getActiveSelectionState(): Readonly<SelectionState | SelectionStateV3> {
                return pipeline.getActiveSelectionState();
            },
            getCheckboxColumnId(layout: Readonly<ColumnLayoutSnapshot<T>>): string | null {
                return pipeline.getCheckboxColumnId(layout);
            },
            getClientHierarchy(): ClientHierarchy<T> | null {
                return pipeline.getClientHierarchy();
            },
            getClipboardContext(): Readonly<ClipboardTargetContext> {
                return pipeline.getClipboardContext();
            },
            getDisplayedPivotNode(index: number): Readonly<PivotResultNode> | undefined {
                return pipeline.getDisplayedPivotNode(index);
            },
            getEditSession(): Readonly<EditSession> | null {
                return pipeline.getEditSession();
            },
            getFocusPosition(): Readonly<FocusPosition> {
                return pipeline.getFocusPosition();
            },
            getGroupingState(): Readonly<HierarchyState> {
                return pipeline.getGroupingState();
            },
            getHierarchyView(): HierarchyAddressView<T> | null {
                return pipeline.getHierarchyView();
            },
            getHistoryState(): Readonly<HistoryState> {
                return pipeline.getHistoryState();
            },
            getIdentityModel(): RowIdentityModel<T> {
                return pipeline.getIdentityModel();
            },
            getPinnedRegionRank(
                address: PinnedRegionAddress,
                snapshot?: Parameters<PinnedRowCommands<T>['getPinnedRegionRank']>[1],
                budget?: Parameters<PinnedRowCommands<T>['getPinnedRegionRank']>[2],
            ): number | undefined {
                return pipeline.getPinnedRegionRank(address, snapshot, budget);
            },
            getPinnedRowsSnapshot(): Readonly<PinnedRowsSnapshot<T>> | undefined {
                return pipeline.getPinnedRowsSnapshot();
            },
            getPivotRequestState(): Readonly<PivotRequestState> {
                return pipeline.getPivotRequestState();
            },
            getPivotView(): PivotResultView | null {
                return pipeline.getPivotView();
            },
            getSelectableColumns(layout?: Readonly<ColumnLayoutSnapshot<T>>): readonly string[] {
                return pipeline.selectionCommands.getSelectableColumns(layout);
            },
            getSelectionState(): Readonly<SelectionState> {
                return pipeline.getSelectionState();
            },
            getSpanProjection(): Readonly<SpanProjection> {
                return pipeline.getSpanProjection();
            },
            getState(): Readonly<GridState> {
                return pipeline.getState();
            },
            getVersions(): Readonly<GridCommandVersions> {
                return pipeline.getVersions();
            },
            get hierarchy(): GridCommandPipeline<T>['hierarchy'] {
                return pipeline.hierarchy;
            },
            set hierarchy(value: GridCommandPipeline<T>['hierarchy']) {
                pipeline.hierarchy = value;
            },
            get hierarchyAdapters(): GridCommandPipeline<T>['hierarchyAdapters'] {
                return pipeline.hierarchyAdapters;
            },
            set hierarchyAdapters(value: GridCommandPipeline<T>['hierarchyAdapters']) {
                pipeline.hierarchyAdapters = value;
            },
            get hierarchyCommands(): GridCommandPipeline<T>['hierarchyCommands'] {
                return pipeline.hierarchyCommands;
            },
            hierarchyContentPresentation(
                view: HierarchyAddressView<T>,
                layout: Readonly<ColumnLayoutSnapshot<T>>,
            ): Readonly<PreparedPresentation<T>> | undefined {
                return pipeline.hierarchyCommands.hierarchyContentPresentation(view, layout);
            },
            get hierarchyRuntime(): GridCommandPipeline<T>['hierarchyRuntime'] {
                return pipeline.hierarchyRuntime;
            },
            set hierarchyRuntime(value: GridCommandPipeline<T>['hierarchyRuntime']) {
                pipeline.hierarchyRuntime = value;
            },
            get hierarchyState(): GridCommandPipeline<T>['hierarchyState'] {
                return pipeline.hierarchyState;
            },
            set hierarchyState(value: GridCommandPipeline<T>['hierarchyState']) {
                pipeline.hierarchyState = value;
            },
            get historyModel(): GridCommandPipeline<T>['historyModel'] {
                return pipeline.historyModel;
            },
            set historyModel(value: GridCommandPipeline<T>['historyModel']) {
                pipeline.historyModel = value;
            },
            get historyOptions(): GridCommandPipeline<T>['historyOptions'] {
                return pipeline.historyOptions;
            },
            get hooks(): GridCommandPipeline<T>['hooks'] {
                return pipeline.hooks;
            },
            get identityConfig(): GridCommandPipeline<T>['identityConfig'] {
                return pipeline.identityConfig;
            },
            get identityModel(): GridCommandPipeline<T>['identityModel'] {
                return pipeline.identityModel;
            },
            get initialColumns(): GridCommandPipeline<T>['initialColumns'] {
                return pipeline.initialColumns;
            },
            get initialDetails(): GridCommandPipeline<T>['initialDetails'] {
                return pipeline.initialDetails;
            },
            set initialDetails(value: GridCommandPipeline<T>['initialDetails']) {
                pipeline.initialDetails = value;
            },
            get initialSelection(): GridCommandPipeline<T>['initialSelection'] {
                return pipeline.initialSelection;
            },
            set initialSelection(value: GridCommandPipeline<T>['initialSelection']) {
                pipeline.initialSelection = value;
            },
            get initialSpans(): GridCommandPipeline<T>['initialSpans'] {
                return pipeline.initialSpans;
            },
            set initialSpans(value: GridCommandPipeline<T>['initialSpans']) {
                pipeline.initialSpans = value;
            },
            installHierarchyRuntime(
                runtime: Readonly<Exclude<NormalizedHierarchyOptions<T>, { mode: 'flat' }>>,
                state: Readonly<Exclude<HierarchyState, { mode: 'flat' }>>,
                owner: HierarchyStateModel,
                source?: GridEventSource,
                processing?: GridStateChange | null,
                restoreColumns?: Readonly<ColumnState>,
                selectionRestore?: Readonly<SelectionState>,
                focusRestore?: Readonly<AdvancedFocusPosition> | null,
                detailRestore?: Readonly<import('../types').DetailState>,
            ): void {
                return pipeline.hierarchyCommands.installHierarchyRuntime(
                    runtime,
                    state,
                    owner,
                    source,
                    processing,
                    restoreColumns,
                    selectionRestore,
                    focusRestore,
                    detailRestore,
                );
            },
            installRemoteHierarchyRuntime(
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
                return pipeline.hierarchyCommands.installRemoteHierarchyRuntime(
                    runtime,
                    state,
                    owner,
                    source,
                    processing,
                    restoreColumns,
                    selectionRestore,
                    preparedConfiguration,
                    focusRestore,
                    detailRestore,
                );
            },
            isFocusProjectionCurrent(): boolean {
                return pipeline.isFocusProjectionCurrent();
            },
            get modelVersion(): GridCommandPipeline<T>['modelVersion'] {
                return pipeline.modelVersion;
            },
            set modelVersion(value: GridCommandPipeline<T>['modelVersion']) {
                pipeline.modelVersion = value;
            },
            get navigationCommands(): GridCommandPipeline<T>['navigationCommands'] {
                return pipeline.navigationCommands;
            },
            get pendingDefinitionChange(): GridCommandPipeline<T>['pendingDefinitionChange'] {
                return pipeline.pendingDefinitionChange;
            },
            set pendingDefinitionChange(value: GridCommandPipeline<T>['pendingDefinitionChange']) {
                pipeline.pendingDefinitionChange = value;
            },
            get pendingPins(): GridCommandPipeline<T>['pendingPins'] {
                return pipeline.pendingPins;
            },
            set pendingPins(value: GridCommandPipeline<T>['pendingPins']) {
                pipeline.pendingPins = value;
            },
            get pinBounds(): GridCommandPipeline<T>['pinBounds'] {
                return pipeline.pinBounds;
            },
            pinnedHierarchyOptions():
                | Pick<ClientHierarchyInput<T>, 'pinnedTotals' | 'pinnedSuppliedCounts'>
                | undefined {
                return pipeline.pinnedRowCommands.pinnedHierarchyOptions();
            },
            get pinnedRowsController(): GridCommandPipeline<T>['pinnedRowsController'] {
                return pipeline.pinnedRowsController;
            },
            set pinnedRowsController(value: GridCommandPipeline<T>['pinnedRowsController']) {
                pipeline.pinnedRowsController = value;
            },
            get pinRowHeight(): GridCommandPipeline<T>['pinRowHeight'] {
                return pipeline.pinRowHeight;
            },
            pivotCellAt(
                index: number,
                colId: string,
            ): Readonly<PivotResultCellAddress> | undefined {
                return pipeline.pivotCellAt(index, colId);
            },
            get pivotCommands(): GridCommandPipeline<T>['pivotCommands'] {
                return pipeline.pivotCommands;
            },
            get pivotViewCommands(): PivotCommands<T> {
                return pipeline.requirePivotView();
            },
            prepareIdentity(
                rows: OwnedRowModel<T>,
                existing?: RowIdentityModel<T> | null,
                dataRevision?: number,
            ): RowIdentityModel<T> {
                return pipeline.prepareIdentity(rows, existing, dataRevision);
            },
            prepareInteractionSource(
                source: GridEventSource,
                layout?: Parameters<SelectionCommands<T>['prepareInteractionSource']>[1],
            ): Readonly<PreparedInteractionSource<T>> | null {
                return pipeline.selectionCommands.prepareInteractionSource(source, layout);
            },
            prepareMutationDelivery(context: Readonly<GridMutationContext<T>>): () => void {
                return pipeline.commandTransactions.prepareMutationDelivery(context);
            },
            preparePinnedRowsPresentation(
                hierarchy?: ClientHierarchy<T> | RemoteHierarchyView<T>,
                retainHeights?: Parameters<
                    PinnedRowCommands<T>['preparePinnedRowsPresentation']
                >[1],
                pivot?: Parameters<PinnedRowCommands<T>['preparePinnedRowsPresentation']>[2],
            ): PreparedPinnedRowsCommit<T> | undefined {
                return pipeline.preparePinnedRowsPresentation(hierarchy, retainHeights, pivot);
            },
            preparePivotPresentation(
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
                return pipeline
                    .requirePivotView()
                    .preparePivotPresentation(view, state, columns, source, preparedSpans);
            },
            preparePresentation(
                state: Readonly<LegacyGridState>,
                columns: PreparedColumnTransaction<T> | null,
                rowCount: number,
                totalRowCount?: number,
                model?: Parameters<CommandTransactions<T>['preparePresentation']>[4],
                eligibleRowCount?: number | null,
                sourceRowCount?: number | null,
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
                return pipeline.commandTransactions.preparePresentation(
                    state,
                    columns,
                    rowCount,
                    totalRowCount,
                    model,
                    eligibleRowCount,
                    sourceRowCount,
                    preparedView,
                    preparedPage,
                    heightHierarchy,
                    heightSourceTransition,
                    advanced,
                );
            },
            prepareSourceHeightTransition(
                kind: SourceHeightTransition['kind'],
                rows: OwnedRowModel<T>,
            ):
                | {
                      readonly transition: Readonly<SourceHeightTransition>;
                      publish(): void;
                  }
                | undefined {
                return pipeline.commandTransactions.prepareSourceHeightTransition(kind, rows);
            },
            prepareSpanChange(
                layout: Readonly<ColumnLayoutSnapshot<T>>,
                rowCount: number,
                model: OwnedRowModel<T>,
                input?: Readonly<{
                    declarations?: readonly Readonly<CellSpan>[];
                    pivot?: boolean;
                    identity?: RowIdentityModel<T>;
                    hierarchy?: HierarchyAddressView<T> | null;
                    view?: Readonly<ClientDisplayView>;
                    page?: Readonly<{ windowStart: number; windowLength: number }>;
                    sourceEpoch?: string;
                    staged?: Readonly<StagedSpanRows<T>>;
                    geometry?: import('../rendering/RowGeometry').RowGeometry;
                }>,
            ): Readonly<PreparedSpanChange> | undefined {
                return pipeline.cellSpanCommands.prepareSpanChange(layout, rowCount, model, input);
            },
            get processingVersion(): GridCommandPipeline<T>['processingVersion'] {
                return pipeline.processingVersion;
            },
            set processingVersion(value: GridCommandPipeline<T>['processingVersion']) {
                pipeline.processingVersion = value;
            },
            get publishedRemoteHierarchyState(): GridCommandPipeline<T>['publishedRemoteHierarchyState'] {
                return pipeline.publishedRemoteHierarchyState;
            },
            set publishedRemoteHierarchyState(
                value: GridCommandPipeline<T>['publishedRemoteHierarchyState'],
            ) {
                pipeline.publishedRemoteHierarchyState = value;
            },
            get remotePivot(): GridCommandPipeline<T>['remotePivot'] {
                return pipeline.remotePivot;
            },
            get pivotInstalled(): boolean {
                return pipeline.pivotViewCommands !== null;
            },
            get spans(): GridSpansFeature | null {
                return pipeline.spans;
            },
            requireGrouping: (): GridGroupingFeature => {
                if (!pipeline.grouping) throw missingGroupingModule();
                return pipeline.grouping;
            },
            get remotePivotStatusDirty(): GridCommandPipeline<T>['remotePivotStatusDirty'] {
                return pipeline.remotePivotStatusDirty;
            },
            set remotePivotStatusDirty(value: GridCommandPipeline<T>['remotePivotStatusDirty']) {
                pipeline.remotePivotStatusDirty = value;
            },
            get remoteSpanScope(): GridCommandPipeline<T>['remoteSpanScope'] {
                return pipeline.remoteSpanScope;
            },
            set remoteSpanScope(value: GridCommandPipeline<T>['remoteSpanScope']) {
                pipeline.remoteSpanScope = value;
            },
            replaceRowModel(rowModel: OwnedRowModel<T>): void {
                return pipeline.replaceRowModel(rowModel);
            },
            requestServerPivot(
                options: false | Readonly<PivotOptions>,
                operation: 'setPivot' | 'refresh' | 'restore',
                source: GridEventSource,
                patch?: Readonly<import('../types').LegacyGridStatePatch>,
                restore?: ReturnType<typeof splitGridStateInput>,
                context?: Readonly<{ value: unknown }>,
                replacement?: RemoteDatasource<T>,
            ): void {
                return pipeline
                    .requireServerPivot()
                    .requestServerPivot(
                        options,
                        operation,
                        source,
                        patch,
                        restore,
                        context,
                        replacement,
                    );
            },
            requestVisibility(request: Readonly<VisibilityRequest>): boolean {
                return pipeline.viewportCommands.requestVisibility(request);
            },
            resetDatasource(candidate: Readonly<PreparedRemoteState>): void {
                if (!pipeline.datasourceCommands) throw missingRemoteModule();
                return pipeline.datasourceCommands.resetDatasource(candidate);
            },
            resolveHeightSourceAddress(
                address: Readonly<import('../types/layout').RowHeightAddress>,
            ): number | undefined {
                return pipeline.resolveHeightSourceAddress(address);
            },
            resolveRowAddress(
                address: Readonly<RowAddress>,
                allowUnavailable?: Parameters<GridCommandPipeline<T>['resolveRowAddress']>[1],
            ): number | undefined {
                return pipeline.resolveRowAddress(address, allowUnavailable);
            },
            retainSelectedIdentities(): void {
                return pipeline.selectionCommands.retainSelectedIdentities();
            },
            get rowAnchor(): GridCommandPipeline<T>['rowAnchor'] {
                return pipeline.rowAnchor;
            },
            set rowAnchor(value: GridCommandPipeline<T>['rowAnchor']) {
                pipeline.rowAnchor = value;
            },
            get rowHeights(): GridCommandPipeline<T>['rowHeights'] {
                return pipeline.rowHeights;
            },
            set rowHeights(value: GridCommandPipeline<T>['rowHeights']) {
                pipeline.rowHeights = value;
            },
            get rowIdGetter(): GridCommandPipeline<T>['rowIdGetter'] {
                return pipeline.rowIdGetter;
            },
            get rowModel(): GridCommandPipeline<T>['rowModel'] {
                return pipeline.rowModel;
            },
            get rowModelRevision(): GridCommandPipeline<T>['rowModelRevision'] {
                return pipeline.rowModelRevision;
            },
            get rowSelection(): GridCommandPipeline<T>['rowSelection'] {
                return pipeline.rowSelection;
            },
            runDatasourceCallback<R>(operation: () => R): R {
                return pipeline.runDatasourceCallback(operation);
            },
            runDomFocus(operation: () => void): void {
                return pipeline.runDomFocus(operation);
            },
            runValueProcessing<R>(operation: () => R): R {
                return pipeline.runValueProcessing(operation);
            },
            get savedEmptySelection(): GridCommandPipeline<T>['savedEmptySelection'] {
                return pipeline.savedEmptySelection;
            },
            set savedEmptySelection(value: GridCommandPipeline<T>['savedEmptySelection']) {
                pipeline.savedEmptySelection = value;
            },
            selectCellFromUi(
                displayIndex: number,
                colId: string,
                action: 'replace' | 'add' | 'extend',
                selectRow?: Parameters<SelectionCommands<T>['selectCellFromUi']>[3],
                ensureVisible?: Parameters<SelectionCommands<T>['selectCellFromUi']>[4],
                gestureStart?: Readonly<DisplayCellAddress>,
            ): boolean {
                return pipeline.selectCellFromUi(
                    displayIndex,
                    colId,
                    action,
                    selectRow,
                    ensureVisible,
                    gestureStart,
                );
            },
            get selectionCommands(): GridCommandPipeline<T>['selectionCommands'] {
                return pipeline.selectionCommands;
            },
            selectionHierarchyContext(
                view: HierarchyAddressView<T>,
            ): Readonly<SelectionHierarchyContext> {
                return pipeline.selectionCommands.selectionHierarchyContext(view);
            },
            get selectionModel(): GridCommandPipeline<T>['selectionModel'] {
                return pipeline.selectionModel;
            },
            set selectionModel(value: GridCommandPipeline<T>['selectionModel']) {
                pipeline.selectionModel = value;
            },
            get serverPivotCommands(): ServerPivotCommands<T> {
                return pipeline.requireServerPivot();
            },
            setFocusedDisplayCell(
                cell: Readonly<DisplayCellAddress> | null,
                options?: Readonly<FocusOptions>,
                source?: GridEventSource,
            ): boolean {
                return pipeline.setFocusedDisplayCell(cell, options, source);
            },
            setFocusedHeader(
                colId: string,
                options?: Readonly<FocusOptions>,
                source?: GridEventSource,
            ): boolean {
                return pipeline.setFocusedHeader(colId, options, source);
            },
            setFocusedPivotCell(
                cell: Readonly<PivotResultCellAddress> | null,
                options?: Readonly<FocusOptions>,
                source?: GridEventSource,
            ): boolean {
                return pipeline.setFocusedPivotCell(cell, options, source);
            },
            setFocusedRegionCell(
                address: PinnedRegionAddress,
                colId: string,
                options?: Readonly<FocusOptions>,
                source?: GridEventSource,
            ): boolean {
                return pipeline.setFocusedRegionCell(address, colId, options, source);
            },
            setPivotCellRange(
                anchor: Readonly<PivotResultCellAddress>,
                focus: Readonly<PivotResultCellAddress>,
                add?: Parameters<PivotCommands<T>['setPivotCellRange']>[2],
                source?: GridEventSource,
            ): boolean {
                return pipeline.setPivotCellRange(anchor, focus, add, source);
            },
            setPivotGroupExpanded(
                row: Readonly<PivotResultRowAddress>,
                expanded: boolean,
                source?: GridEventSource,
            ): boolean {
                return pipeline.setPivotGroupExpanded(row, expanded, source);
            },
            get spanCommands(): GridCommandPipeline<T>['spanCommands'] {
                return pipeline.spanCommands;
            },
            set spanCommands(value: GridCommandPipeline<T>['spanCommands']) {
                pipeline.spanCommands = value;
            },
            stampFocusProjection(focus: Readonly<FocusPosition>): void {
                return pipeline.navigationCommands.stampFocusProjection(focus);
            },
            startServerPivotIntent(
                rows: RemoteRowModel<T>,
                operation: 'setPivot' | 'refresh' | 'restore',
                intent: Readonly<ServerPivotIntent<T>>,
            ): void {
                return pipeline
                    .requireServerPivot()
                    .startServerPivotIntent(rows, operation, intent);
            },
            get stateModel(): GridCommandPipeline<T>['stateModel'] {
                return pipeline.stateModel;
            },
            get transactionVersion(): GridCommandPipeline<T>['transactionVersion'] {
                return pipeline.transactionVersion;
            },
            set transactionVersion(value: GridCommandPipeline<T>['transactionVersion']) {
                pipeline.transactionVersion = value;
            },
            get treeInventory(): GridCommandPipeline<T>['treeInventory'] {
                return pipeline.treeInventory;
            },
            set treeInventory(value: GridCommandPipeline<T>['treeInventory']) {
                pipeline.treeInventory = value;
            },
            get valueService(): GridCommandPipeline<T>['valueService'] {
                return pipeline.valueService;
            },
            withIdentityErrors<R>(source: GridEventSource, operation: () => R): R {
                return pipeline.withIdentityErrors(source, operation);
            },
        };
    }
}
