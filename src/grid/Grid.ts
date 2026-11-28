import type {
    FilterModel,
    GridApi,
    GridDiagnosticsOptions,
    GridEventListener,
    GridEventType,
    GridEventSource,
    GridOptions,
    GridRenderDiagnostics,
    GridState,
    GridStatePatch,
    LegacyGridState,
    ColumnState,
    ColumnStatePatch,
    ColumnPin,
    ColumnMenuOptions,
    PaginationState,
    RowSource,
    SortModel,
    ViewportSnapshot,
    VerticalScrollState,
    RowAddress,
    CellAddress,
    ScrollAlignment,
    FocusPosition,
    FocusOptions,
    SelectionState,
    SelectionStateV3,
    RowSelectionOptions,
    RowDataTransaction,
    RowTransactionResult,
    AsyncRowTransactionResult,
    ClipboardCopyOptions,
    HistoryState,
    HistoryResult,
    FillRange,
    CellValueChange,
    CellMutationOptions,
    CellMutationResult,
    EditSession,
    DatasourceState,
    RemoteDatasource,
    ViewportDatasource,
    DisplayCellAddress,
    DisplayNodeAddress,
    DisplayNode,
    HierarchyState,
    HierarchyCounts,
    HierarchyOptions,
    RowGroupingOptions,
    IndexRange,
    PivotOptions,
    PivotState,
    PivotCounts,
    PivotRequestState,
    ServerPivotCounts,
    PivotResultNode,
    PivotResultRowAddress,
    PivotResultCellAddress,
} from '../types';
import { ColumnModel, SELECTION_COLUMN_WIDTH, type NormalizedColumn } from '../model/ColumnModel';
import { ColumnGroupModel } from '../model/ColumnGroupModel';
import { GroupHeaderRenderer } from '../rendering/GroupHeaderRenderer';
import { assertFilterModelCompatible } from '../data/client/ClientSideFilter.ts';
import { DomBuilder } from '../rendering/DomBuilder';
import { FooterRenderer } from '../rendering/FooterRenderer.ts';
import { GridEventService } from './GridEventService';
import {
    GridCommandPipeline,
    type GridPresentationCandidate,
    type PreparedGridEditor,
    type VisibilityRequest,
} from './GridCommandPipeline.ts';
import { CellEligibilityError } from '../model/SelectionModel.ts';
import { HeaderInteractionController } from './HeaderInteractionController.ts';
import { FooterInteractionController } from './FooterInteractionController.ts';
import { ColumnResizeController } from './ColumnResizeController.ts';
import { ColumnReorderController } from './ColumnReorderController.ts';
import { ColumnMenuController, type ColumnMenuEntry } from './ColumnMenuController';
import {
    createBuiltinMenuItems,
    normalizeCustomMenuItems,
    assertSynchronousMenuResult,
    type ColumnMenuCommand,
} from './ColumnMenuItems';
import { ColumnMeasurement } from '../rendering/ColumnMeasurement.ts';
import {
    captureConstructionViewportMetrics,
    type ConstructionViewportMetrics,
} from '../rendering/ConstructionViewportMetrics.ts';
import type { GridPresentationMetrics } from '../rendering/GridLayoutMeasurement.ts';
import { GridPresentationCoordinator } from './GridPresentationCoordinator';
import { GridRenderPipeline, type GridFrameContext } from './GridRenderPipeline';
import { SurfaceCoordinator } from '../rendering/SurfaceCoordinator';
import { GridPinnedRowsRenderer } from '../rendering/GridPinnedRowsRenderer';
import type { RendererOwnership } from '../rendering/CellRendererLifecycle';
import type { PinnedRowsSnapshot } from './GridPinnedRowsController';
import type {
    CellSpan,
    CellSpanState,
    PinnedRow,
    PinnedRowRegion,
    PinnedTotalsOptions,
    RealRowAddress,
} from '../types/layout';
import type { RegionFocusPosition } from '../types/layout';
import type { PinnedRegionAddress } from '../model/PinnedRegionAddress';
import { toLogicalCenterOffset } from '../model/PinnedSurfaceGeometry';
import { PinnedInputController } from './PinnedInputController';
import type { ColumnLayoutContext, ColumnPartition } from '../model/ColumnLayout';
import { normalizeGridOptions } from './GridOptionsModel';
import { GridStateModel, splitGridStateInput } from './GridStateModel';
import {
    normalizeHierarchyOptions,
    prepareHierarchyRestore,
    FLAT_HIERARCHY_STATE,
} from '../data/hierarchy/HierarchyNormalization';
import { prepareTreeInput } from '../data/hierarchy/TreeIngestion';
import { hierarchyNodeKeysEqual } from '../data/hierarchy/HierarchyKey';
import { HeaderRenderer } from '../rendering/HeaderRenderer';
import { resolveOverlayState } from '../rendering/OverlayModel.ts';
import { OverlayRenderer } from '../rendering/OverlayRenderer.ts';
import { ClientSideRowModel, type OwnedRowModel } from '../model/RowModel';
import { isAsyncRowModel } from '../model/AsyncRowModel';
import { RemoteRowModel } from '../model/RemoteRowModel';
import type { RemoteHierarchyAnchor } from '../data/remote/RemoteHierarchyStore';
import { createGridRowModel } from './GridRowModels';
import { RowIdentityModel, getRowKeyId } from '../model/RowIdentityModel';
import { RowPool } from '../rendering/RowPool';
import { RowRenderer, type RowRenderResult } from '../rendering/RowRenderer';
import { ViewportModel } from '../rendering/ViewportModel';
import type { PivotResultView } from '../data/pivot/PivotResultView';
import { RowHeightMeasurements } from '../rendering/RowHeightMeasurements';
import { GridRowHeightController, type PreparedRowHeights } from './GridRowHeightController';
import {
    GridRowContentController,
    type FullWidthRowDescriptor,
    type ContentMetricSnapshot,
} from './GridRowContentController.ts';
import { RemoteHierarchyView } from '../data/hierarchy/RemoteHierarchyView.ts';
import { ClientHierarchy } from '../data/hierarchy/ClientHierarchy.ts';
import {
    cellPoolCapacity,
    LayoutCapacityError,
    assertAdvancedPoolTotals,
} from '../rendering/LayoutCapacity.ts';
import { pinnedRowsWindow } from '../rendering/PinnedRowsWindow';
import { RowHeightPreparationError } from './GridSourceHeightController.ts';
import { RowContentLifecycle } from '../rendering/RowContentLifecycle';
import { GridDetailController } from './GridDetailController';
import {
    DETAIL_DEMAND_CAPACITY,
    GridDetailRowsController,
    type DetailProjection,
} from './GridDetailRowsController';
import { GridDetailGeometryController } from './GridDetailGeometryController';
import { createDetailProjection } from './GridDetailProjection';
import type { DataRowHeightParams } from '../types/layout';
import { snapshotRealRowAddress } from '../model/RealRowAddress';
import { DetailContentLifecycle } from '../rendering/DetailContentLifecycle';
import { DetailRowGeometry } from '../rendering/DetailRowGeometry';
import { spanRowBounds } from '../rendering/RowGeometry';
import { resolveRowVisibility, resolveColumnVisibility } from '../rendering/ViewportNavigation';
import {
    getReachableLeafIds,
    getSpanBoundaryIndex,
    resolveNearestLeaf,
    type NavigationContext,
    type NavigationTarget,
} from '../model/GridNavigation';
import { GridFocusController } from './GridFocusController';
import { RowHoverController } from './RowHoverController';
import { GridEditController } from './GridEditController.ts';
import { GridTransactionQueue } from './GridTransactionQueue.ts';
import { GridClipboardController } from './GridClipboardController.ts';
import { GridKeyboardController } from './GridKeyboardController';
import { GridSelectionController, type SelectionFrame } from './GridSelectionController';
import { GridValueError, ValueService } from '../model/ValueService';
import { EMPTY_DETAIL_STATE, snapshotGridRestoreIntent } from './GridStateV5';
import { createPivotColumnGroups } from '../model/PivotColumnState';

interface GridHierarchyScrollAnchor<T extends object> {
    readonly model: RemoteRowModel<T>;
    readonly token: Readonly<RemoteHierarchyAnchor>;
    readonly displayIndex: number;
    readonly intraRow: number;
    readonly physicalTop: number;
    readonly mappingVersion: number;
    readonly geometryRevision: number;
    readonly pagination: Readonly<PaginationState>;
}

export class Grid<T extends object> implements GridApi<T> {
    private readonly container: HTMLElement;
    private readonly dom: ReturnType<typeof DomBuilder.build>;
    private readonly columnModel: ColumnModel<T>;
    private readonly commandPipeline: GridCommandPipeline<T>;
    private readonly viewportModel: ViewportModel;
    private readonly valueService: ValueService<T>;
    private readonly rowPool: RowPool;
    private readonly rowRenderer: RowRenderer<T>;
    declare private pinnedRowsRenderer?: GridPinnedRowsRenderer<T>;
    declare private rendererOwnership?: RendererOwnership;
    declare private pinnedHostObserved?: boolean;
    private readonly headerRenderer: HeaderRenderer<T>;
    private readonly groupHeaderRenderer: GroupHeaderRenderer;
    private headerRowCount: number;
    private readonly sourceHeaderGroups: ColumnGroupModel;
    private headerSchema = '';
    private readonly footerRenderer: FooterRenderer;
    private readonly overlayRenderer: OverlayRenderer;
    private readonly headerInteractionController: HeaderInteractionController;
    private readonly footerInteractionController: FooterInteractionController;
    private readonly columnResizeController: ColumnResizeController;
    private readonly columnReorderController: ColumnReorderController;
    private readonly columnMenuController: ColumnMenuController | null;
    private columnMenuOptions: false | Readonly<ColumnMenuOptions<T>>;
    private readonly resizeObserver: ResizeObserver;
    private diagnostics?: GridDiagnosticsOptions;
    private readonly eventService = new GridEventService();
    private readonly stateModel: GridStateModel;
    private rafId: number | null = null;
    private frame = 0;
    private readonly direction: 'ltr' | 'rtl';
    private readonly minCenterWidth: number;
    private readonly presentation: GridPresentationCoordinator<T>;
    private readonly renderPipeline: GridRenderPipeline<T>;
    private readonly renderContext: GridFrameContext<T> = {
        rowModel: null,
        viewport: null,
        rowCount: 0,
        headerRowHeight: 0,
    };
    private get calibration(): Readonly<ConstructionViewportMetrics> {
        return this.presentation.getCalibration();
    }
    private get committedMetrics(): Readonly<GridPresentationMetrics> | null {
        return this.presentation?.getMetrics() ?? null;
    }
    private readonly surfaceCoordinator: SurfaceCoordinator;
    private readonly pinnedInput: PinnedInputController;
    private readonly focusController: GridFocusController;
    private readonly rowHover: RowHoverController;
    private readonly keyboardController: GridKeyboardController;
    private readonly selectionController: GridSelectionController | null;
    private editController: GridEditController<T> | null = null;
    private transactionQueue: GridTransactionQueue<T> | null = null;
    private clipboardController: GridClipboardController<T> | null = null;
    private readonly rowSelectionOptions: false | Readonly<RowSelectionOptions>;
    private readonly cellSelectionEnabled: boolean;
    private displayedRowCount = 0;
    private destroyed = false;
    private initialized = false;
    private rowHeightController: GridRowHeightController<T> | null = null;
    private rowContentController: GridRowContentController<T> | null = null;
    private pendingHeightPresentation = false;
    private measurementFailureKey: string | null = null;
    private fullWidthBinding: {
        first: number;
        last: number;
        context: string;
        projection: number;
    } | null = null;
    private rowHeightResetVersion = 0;
    private layoutLimit: {
        hostWidth: number;
        hostHeight: number;
        width: number;
        height: number;
    } | null = null;
    private pendingHeightVisibility: {
        request: Readonly<VisibilityRequest>;
        model: import('../model/RowModel').SourceRowModel<T>;
        geometry?: import('../rendering/RowGeometry').RowGeometry;
    } | null = null;
    private detailController: GridDetailController<T> | null = null;
    private detailRows: GridDetailRowsController<T> | null = null;
    private detailContentController: GridRowContentController<T> | null = null;
    private detailContentProjection: ReadonlyMap<
        number,
        Readonly<FullWidthRowDescriptor<T>>
    > | null = null;
    private preferDetailMeasurement = false;
    private detailOwners: WeakMap<object, number> | null = null;
    private detailOwnerSequence = 0;
    private detailRowKey:
        | ((params: Readonly<DataRowHeightParams<T>>, rows: OwnedRowModel<T>) => unknown)
        | null = null;
    private framePresentationActive = false;
    private pendingCommandPresentation: {
        readonly source: GridEventSource;
        readonly version: number;
        resetScrollTop: boolean;
    } | null = null;
    private presentationFailure: {
        attempts: number;
        invalidationKey: string;
        source: GridEventSource;
    } | null = null;
    private hierarchyInputEnabled = false;
    private hierarchyScrollAnchor: Readonly<GridHierarchyScrollAnchor<T>> | null = null;

    constructor(options: GridOptions<T>) {
        const normalized = normalizeGridOptions(options);
        // Long-lived input closures must not capture options containing the original dataset.
        const {
            rowHeight,
            rowSelection,
            cellSelection,
            getFullWidth: fullWidthClassifier,
        } = normalized;
        const variableHeights = normalized.variableRowHeights;
        const advancedRows =
            variableHeights !== false ||
            normalized.getFullWidth !== undefined ||
            normalized.detail !== undefined;
        const heightBounds = normalized.rowHeightBounds;
        const columnOverscan = normalized.columnOverscan;
        const detailEnabled = normalized.detail !== undefined;
        this.diagnostics = normalized.diagnostics;
        this.container = normalized.container;
        this.direction = normalized.direction;
        this.minCenterWidth = normalized.minCenterWidth;
        this.columnMenuOptions = normalized.columnMenu;
        this.rowSelectionOptions = normalized.rowSelection;
        this.cellSelectionEnabled = normalized.cellSelection !== false;
        const selectionColumn =
            normalized.rowSelection !== false &&
            normalized.rowSelection.showCheckbox &&
            normalized.rowSelection.checkboxPlacement === 'selectionColumn';
        this.columnModel = new ColumnModel(
            normalized.columnDefs,
            normalized.defaultColDef,
            selectionColumn
                ? {
                      pinned:
                          normalized.rowSelection !== false
                              ? (normalized.rowSelection.checkboxPinned ?? 'start')
                              : 'start',
                  }
                : undefined,
        );
        if (
            normalized.rowSelection !== false &&
            normalized.rowSelection.checkboxColId !== undefined &&
            !this.columnModel.hasColumn(normalized.rowSelection.checkboxColId)
        )
            throw new Error(`Unknown checkbox column "${normalized.rowSelection.checkboxColId}"`);
        const groups = new ColumnGroupModel(
            normalized.columnGroups,
            this.columnModel.getColumnState().columns.map((column) => column.colId),
        );
        this.sourceHeaderGroups = groups;
        this.headerRowCount = groups.getDepth() + 1;
        const initialState = options.initialState
            ? structuredClone(
                  splitGridStateInput(
                      normalized.rowMode === 'serverSide'
                          ? snapshotGridRestoreIntent(options.initialState)
                          : options.initialState,
                      undefined,
                      normalized.getFullWidth !== undefined,
                      detailEnabled,
                      true,
                      true,
                      (normalized.rowMode === 'client' || normalized.rowMode === 'serverSide') &&
                          normalized.hierarchy?.treeData === undefined,
                  ),
              )
            : undefined;
        const configuredHierarchy = normalizeHierarchyOptions(
            normalized.hierarchy,
            this.columnModel,
            normalized.rowMode,
            normalized.rowIdentity,
        );
        const stagedConstructorRestore =
            normalized.rowMode === 'serverSide' && initialState?.pivot?.enabled === true;
        let hierarchy = configuredHierarchy;
        if (initialState?.hierarchy && !stagedConstructorRestore) {
            if (initialState.hierarchy.mode === 'flat') hierarchy = FLAT_HIERARCHY_STATE;
            else {
                const restored = prepareHierarchyRestore(
                    initialState.hierarchy,
                    {
                        columns: this.columnModel,
                        rowMode: normalized.rowMode,
                        identity: normalized.rowIdentity,
                        runtime: configuredHierarchy,
                    },
                    configuredHierarchy.mode === 'flat'
                        ? undefined
                        : { [configuredHierarchy.mode]: configuredHierarchy },
                );
                hierarchy = Object.freeze({ ...restored.runtime, state: restored.state });
            }
        }
        const calibration = Object.freeze({
            ...captureConstructionViewportMetrics(this.container, this.direction),
            minCenterWidth: this.minCenterWidth,
        });
        const restoredPivot = initialState?.pivot;
        const sourceInitialColumns = stagedConstructorRestore
            ? undefined
            : restoredPivot?.enabled
              ? initialState?.suspended?.columns
              : initialState?.columns;
        if (hierarchy.mode !== 'flat')
            this.columnModel.prepareHierarchyColumn(
                hierarchy.autoColumn,
                { ...calibration, isMeasurable: false },
                sourceInitialColumns,
            );
        else
            this.columnModel.prepareColumnRestore(
                sourceInitialColumns ?? this.columnModel.getColumnState(),
                calibration,
            );
        let currentRowModel = createGridRowModel(
            normalized,
            (): void => this.scheduleRender(),
            (work) => this.commandPipeline.runDatasourceCallback(work),
            hierarchy,
            stagedConstructorRestore,
        );
        this.stateModel = new GridStateModel(
            stagedConstructorRestore
                ? undefined
                : restoredPivot?.enabled
                  ? { ...initialState!.processing, sort: initialState?.suspended?.sort ?? [] }
                  : initialState?.processing,
            (colId) => this.columnModel.hasColumn(colId),
            (state) => this.assertStateCompatible(state, currentRowModel),
        );
        const sourceSelection = stagedConstructorRestore
            ? undefined
            : initialState?.selection?.version === 3
              ? initialState.suspended?.selection
              : initialState?.selection;
        const initialSelection = sourceSelection ? structuredClone(sourceSelection) : undefined;
        const tree =
            hierarchy.mode === 'tree' && normalized.rowMode === 'client'
                ? prepareTreeInput(normalized.rowData, {
                      treeData: hierarchy.treeData,
                      identity: normalized.rowIdentity,
                  })
                : undefined;
        if (tree) currentRowModel = tree.rowModel;
        const owningCrypto = this.container.ownerDocument.defaultView?.crypto;
        const createUUID = (): string => {
            if (!owningCrypto?.randomUUID)
                throw new Error('UUID generation is unavailable in this environment');
            return owningCrypto.randomUUID();
        };
        const identityRequired =
            normalized.rowSelection !== false || normalized.cellSelection !== false;
        const identityModel = new RowIdentityModel(currentRowModel, normalized.rowIdentity, {
            deferSourceRevision: true,
            required: identityRequired,
            createUUID,
            createEpoch: (): string => {
                if (!owningCrypto)
                    throw new Error('Cryptographic row identity epochs are unavailable');
                return Array.from(owningCrypto.getRandomValues(new Uint32Array(4)), (value) =>
                    value.toString(16).padStart(8, '0'),
                ).join('');
            },
        });
        // Row-ID lookups (detail, height resets, full-width) would otherwise build the reverse index
        // inside the first user command; pay for it once at construction instead.
        const identityEager =
            identityRequired ||
            (normalized.rowIdentity !== null &&
                (normalized.variableRowHeights !== false ||
                    normalized.getFullWidth !== undefined ||
                    normalized.detail !== undefined));
        if (identityEager) identityModel.prepareClient();
        this.registerOptionListeners(options);

        const promoteCenterRows = normalized.rowMode !== 'serverSide';
        this.dom = DomBuilder.build(
            this.container,
            normalized.getFullWidth !== undefined || normalized.detail !== undefined,
        );
        this.dom.gridContainer.dir = this.direction;
        this.dom.gridContainer.classList.add('grid-separated-surfaces');
        if (!promoteCenterRows) this.dom.bodyCenterContent.classList.add('grid-server-side');
        if (selectionColumn)
            this.dom.gridContainer.style.setProperty(
                '--next-grid-selection-column-width',
                `${SELECTION_COLUMN_WIDTH}px`,
            );
        if (groups.getDepth() > 0) {
            this.dom.gridContainer.classList.add('grid-grouped-headers');
            this.dom.gridContainer.style.setProperty(
                '--next-grid-header-height',
                `calc(var(--next-grid-header-row-height, 30px) * ${this.headerRowCount})`,
            );
        }
        this.groupHeaderRenderer = new GroupHeaderRenderer(groups, this.dom);
        this.surfaceCoordinator = new SurfaceCoordinator(this.dom);
        this.dom.gridContainer.style.setProperty(
            '--next-grid-row-height',
            `${normalized.rowHeight}px`,
        );

        this.valueService = new ValueService();
        const showCheckbox =
            normalized.rowSelection !== false && normalized.rowSelection.showCheckbox === true;
        const columnMeasurement = new ColumnMeasurement(
            this.dom.gridContainer,
            this.columnModel,
            this.valueService,
            normalized.columnMenu !== false,
            showCheckbox ? (): string | null => this.getCheckboxColumnId() : undefined,
        );
        this.viewportModel = new ViewportModel(
            normalized.rowHeight,
            normalized.rowOverscan,
            normalized.columnOverscan,
        );

        const hasCellRenderers = this.columnModel
            .getColumns()
            .some((column) => Boolean(column.cellRenderer));
        if (
            hasCellRenderers ||
            this.columnModel.getColumns().some((column) => column.pinnedCellRenderer)
        )
            this.rendererOwnership = {
                instances: new WeakSet<object>(),
                roots: new WeakSet<HTMLElement>(),
            };
        this.rowPool = new RowPool(
            normalized.rowSelection !== false || this.cellSelectionEnabled,
            showCheckbox,
            hasCellRenderers || normalized.detail !== undefined,
            advancedRows,
        );
        this.rowRenderer = new RowRenderer(
            this.rowPool,
            this.columnModel,
            this.valueService,
            this.dom.bodyContent,
            normalized.rowHeight,
            this.headerRowCount,
            this.dom.bodyViewport,
            hasCellRenderers
                ? {
                      api: this,
                      ownership: this.rendererOwnership,
                      getIdentity: (): RowIdentityModel<T> =>
                          this.commandPipeline.getIdentityModel(),
                  }
                : undefined,
            normalized.fullWidthRenderer
                ? new RowContentLifecycle(normalized.fullWidthRenderer, {
                      api: this,
                      attach: (slot, params, inner): void =>
                          this.rowContentController?.attach(slot, params, inner),
                      detach: (slot): void => this.rowContentController?.detach(slot),
                      beforeRetire: (slot): void => {
                          if (
                              !this.destroyed &&
                              slot.contentHost?.contains(this.container.ownerDocument.activeElement)
                          )
                              this.focusController.requestDomFocus();
                      },
                  })
                : undefined,
            normalized.detail
                ? new DetailContentLifecycle(
                      normalized.detail,
                      (): void => this.scheduleRender(),
                      this,
                      {
                          attach: (slot, params, inner): void =>
                              this.detailContentController?.attach(slot, params, inner),
                          detach: (slot): void => this.detailContentController?.detach(slot),
                      },
                  )
                : undefined,
            promoteCenterRows,
        );
        this.rowHover = new RowHoverController(this.dom.gridRoot, this.rowRenderer.getActiveRows());
        this.footerRenderer = new FooterRenderer(this.dom.footerWrapper, this.dom.footer);
        this.overlayRenderer = new OverlayRenderer(
            this.dom.overlayWrapper,
            this.dom.overlayNoRows,
            this.dom.overlayLoading,
        );
        this.commandPipeline = new GridCommandPipeline({
            cellSpans: normalized.cellSpans,
            initialPivot:
                restoredPivot === undefined
                    ? normalized.pivot
                    : restoredPivot.enabled
                      ? restoredPivot
                      : false,
            initialPivotRestore: restoredPivot?.enabled ? initialState : undefined,
            pivotRuntime: normalized.pivotRuntime,
            rowHeight,
            rowHeightBounds: heightBounds,
            pinnedRows: normalized.pinnedRows,
            pinnedTotals: initialState?.pinnedTotals ?? normalized.pinnedTotals,
            rowHeights: !advancedRows
                ? undefined
                : Object.freeze({
                      estimate: rowHeight,
                      minHeight: heightBounds.minHeight,
                      maxHeight: heightBounds.maxHeight,
                      getHeight: variableHeights === false ? undefined : variableHeights.getHeight,
                      getFullWidth: normalized.getFullWidth,
                      fullWidthHeight: normalized.fullWidthHeight,
                  }),
            rowModel: currentRowModel,
            hierarchy: hierarchy.mode === 'flat' ? undefined : hierarchy,
            hierarchyAdapters:
                configuredHierarchy.mode === 'flat'
                    ? undefined
                    : { [configuredHierarchy.mode]: configuredHierarchy },
            tree,
            rowIdGetter: normalized.getRowId,
            rowIdentity: normalized.rowIdentity,
            identityRequired,
            identityEager,
            identityModel,
            rowSelection: normalized.rowSelection,
            cellSelection: normalized.cellSelection,
            history: normalized.history,
            fill: normalized.fill,
            createUUID,
            stateModel: this.stateModel,
            columnModel: this.columnModel,
            valueService: this.valueService,
            eventService: this.eventService,
            hooks: {
                getPinnedBudget: ():
                    | import('../model/PinnedRowModel').PinnedRowBudget
                    | undefined => this.committedMetrics?.pinnedRows,
                prepareRowHeights: advancedRows,
                detailEnabled,
                getDetailState: (): Readonly<import('../types').DetailState> =>
                    this.destroyed
                        ? (this.detailController?.getState() ?? EMPTY_DETAIL_STATE)
                        : this.getDetailState(),
                measureColumnWidths: (ids): readonly number[] =>
                    columnMeasurement.measure(
                        ids,
                        this.commandPipeline.getRowModel(),
                        this.stateModel.getCommittedState().sort,
                        this.commandPipeline.getHierarchyView(),
                        this.commandPipeline.getPivotView(),
                        this.commandPipeline.getSpanProjection(),
                    ),
                captureColumnContext: (): Readonly<ColumnLayoutContext> =>
                    this.captureColumnContext(),
                preparePresentation: (candidate): (() => void) =>
                    this.preparePresentation(candidate),
                prepareHierarchyInteraction: (view): Readonly<{ commit: () => void }> => ({
                    commit: (): void => this.setHierarchyInputEnabled(view !== null),
                }),
                prepareRowTransaction: (previous, next): (() => void) =>
                    this.rowRenderer.prepareRowTransaction(previous, next),
                prepareEditor: (candidate, data, column): PreparedGridEditor | false | undefined =>
                    !this.editController
                        ? undefined
                        : this.canFocus({
                                kind: 'cell',
                                rowId: candidate.rowId,
                                displayIndex: candidate.displayIndex,
                                colId: candidate.colId,
                            })
                          ? this.editController.prepare(candidate, data, column)
                          : false,
                assertActive: (): void => this.assertActive(),
                onRowModelChanged: (rowModel): void => {
                    this.hierarchyScrollAnchor = null;
                    currentRowModel = rowModel;
                },
                onDataEpochChanged: (): void => this.transactionQueue?.cancel('dataEpochChanged'),
                resetScrollTop: (): void => {
                    this.resetCommandScrollTop();
                },
                updatePresentation: (state): void => this.updatePresentation(state),
                scheduleRender: (): void => this.scheduleRender(),
                onMutationAccepted: (source, version, resetScrollTop): void => {
                    // A newer presentation must not discard an unfinished accepted reset.
                    this.pendingCommandPresentation = {
                        source,
                        version,
                        resetScrollTop:
                            resetScrollTop ||
                            this.pendingCommandPresentation?.resetScrollTop === true,
                    };
                },
                onPresentationFailure: (cause, source): void => {
                    if (!this.initialized) throw cause;
                    this.handlePresentationFailure(cause, source);
                },
                ensureVisible: (request): boolean => this.ensureVisibility(request),
                canFocus: (position): boolean => this.canFocus(position),
                getFullWidthAddress: normalized.getFullWidth
                    ? (index): Readonly<import('../types/layout').RealRowAddress> | undefined =>
                          this.getFullWidthFocusAddress(index)
                    : undefined,
                assertCellRows: normalized.getFullWidth
                    ? (first, last): void => {
                          if (this.rowHeightController?.hasFullWidthRows(first, last))
                              throw new CellEligibilityError();
                      }
                    : undefined,
                assertCellSource: normalized.getFullWidth
                    ? (index, params): void =>
                          this.assertFullWidthSourceCell(index, fullWidthClassifier!, params)
                    : undefined,
                focusDom: (): void => this.focusController.requestDomFocus(),
            },
            initialColumns: sourceInitialColumns,
            initialDetails: stagedConstructorRestore ? undefined : initialState?.details,
            initialSelection,
        });
        this.columnMenuController =
            normalized.columnMenu === false
                ? null
                : new ColumnMenuController({
                      root: this.dom.gridContainer,
                      header: this.dom.header,
                      getItems: (id): readonly ColumnMenuEntry[] => this.getMenuEntries(id),
                      getLayoutVersion: (): number =>
                          this.columnModel.getLayoutSnapshot().layoutVersion,
                      isAnchorVisible: (id): boolean =>
                          this.hasActiveContentColumn(id) && this.isMenuAnchorVisible(id),
                      getDirection: (): 'ltr' | 'rtl' => this.direction,
                      requestFrame: (): void => this.scheduleRender(),
                      onReturnFocus: (id): void => this.focusController.restoreHeaderFocus(id),
                      onOpen: (id): void => this.focusController.captureHeaderAnchor(id),
                      onError: (operation, id, cause): void => {
                          if (!(cause instanceof GridValueError))
                              this.commandPipeline.emitMenuError(operation, id, cause);
                      },
                  });
        this.headerRenderer = new HeaderRenderer(
            this.columnModel,
            this.dom.headerRow,
            this.headerRowCount,
            this.columnMenuController?.getId(),
            showCheckbox,
        );
        this.headerInteractionController = new HeaderInteractionController({
            root: this.dom.header,
            isClientSide: (): boolean => this.supportsProcessing(),
            getColumn: (colId): Readonly<NormalizedColumn<T>> | undefined =>
                this.columnModel.getVisualColumnById(colId),
            getSortModel: (): SortModel => this.stateModel.getSnapshot().sort,
            onCommand: (command): void =>
                this.applyUiState({
                    version: 1,
                    sort: command.sort,
                }),
        });
        this.footerInteractionController = new FooterInteractionController({
            root: this.dom.footer,
            getPaginationState: (): Readonly<PaginationState> =>
                this.stateModel.getSnapshot().pagination,
            getTotalRowCount: (): number =>
                this.commandPipeline.getHierarchyCounts()?.visibleNodes ??
                this.commandPipeline.getRowModel().getTotalRowCount(),
            onCommand: (command): void =>
                this.applyUiState({
                    version: 1,
                    pagination: command.pagination,
                }),
            onUnpinAll: (): void =>
                this.commandPipeline.applyColumnStatePatch(
                    {
                        version: 1,
                        columns: this.columnModel
                            .getColumnState()
                            .columns.map((column) => ({ colId: column.colId, pinned: null })),
                    },
                    'ui',
                ),
            onClearPinnedRows: (): void => {
                const doc = this.container.ownerDocument;
                const owned = this.dom.footer.contains(doc.activeElement);
                const before = this.commandPipeline.getPinnedRowsSnapshot();
                try {
                    this.commandPipeline.clearPinnedRows('ui');
                } finally {
                    const active = doc.activeElement;
                    if (
                        owned &&
                        before !== this.commandPipeline.getPinnedRowsSnapshot() &&
                        (active === doc.body || this.dom.gridContainer.contains(active))
                    )
                        this.focusController.requestDomFocus();
                }
            },
        });
        this.columnResizeController = new ColumnResizeController({
            root: this.dom.gridContainer,
            header: this.dom.header,
            getColumn: (id): Readonly<NormalizedColumn<T>> | undefined =>
                [
                    this.columnModel.getLayoutSnapshot().start,
                    this.columnModel.getLayoutSnapshot().center,
                    this.columnModel.getLayoutSnapshot().end,
                ]
                    .flatMap((partition) => partition.columns)
                    .find((column) => column.colId === id) ??
                this.columnModel.getVisualColumnById(id),
            getLayoutVersion: (): number => this.columnModel.getLayoutSnapshot().layoutVersion,
            getDirection: (): 'ltr' | 'rtl' => this.direction,
            onWidth: (id, width): void => this.commandPipeline.setColumnWidth(id, width, 'ui'),
            onAutoSize: (id): void => {
                try {
                    this.commandPipeline.autoSizeColumns([id], 'ui');
                } catch (error) {
                    if (!(error instanceof GridValueError)) throw error;
                }
            },
        });
        this.columnReorderController = new ColumnReorderController({
            root: this.dom.gridContainer,
            header: this.dom.header,
            getColumn: (id): Readonly<NormalizedColumn<T>> | undefined =>
                this.columnModel.getVisualColumnById(id),
            getState: (): Readonly<ColumnState> => this.columnModel.getColumnState(),
            getLayout: (id): Readonly<ColumnPartition<T>> => {
                const pin = this.columnModel.getVisualColumnById(id)?.pinned;
                const layout = this.columnModel.getLayoutSnapshot();
                return pin === 'start' ? layout.start : pin === 'end' ? layout.end : layout.center;
            },
            getDirection: (): 'ltr' | 'rtl' => this.direction,
            getSurface: (id): Readonly<{ left: number; right: number; scrollable: boolean }> => {
                const pin = this.columnModel.getVisualColumnById(id)?.pinned;
                const node =
                    pin === 'start'
                        ? this.dom.headerPinnedStart
                        : pin === 'end'
                          ? this.dom.headerPinnedEnd
                          : this.dom.headerViewport;
                const rect = node.getBoundingClientRect();
                return { left: rect.left, right: rect.right, scrollable: !pin };
            },
            getScrollOffset: (id): number => {
                const pin = this.columnModel.getVisualColumnById(id)?.pinned;
                const layout = this.columnModel.getLayoutSnapshot();
                return pin === 'start'
                    ? layout.start.clipOffset
                    : pin === 'end'
                      ? layout.end.clipOffset
                      : this.surfaceCoordinator.getViewportSnapshot().scrollLeft;
            },
            writeScrollOffset: (offset): void =>
                this.surfaceCoordinator.writeOffsets(
                    offset,
                    this.surfaceCoordinator.getNativeOffsets().scrollTop,
                ),
            getLayoutVersion: (): number => this.columnModel.getLayoutSnapshot().layoutVersion,
            onMove: (id, index): void => this.commandPipeline.moveColumn(id, index, 'ui'),
            requestFrame: (): void => this.scheduleRender(),
        });

        this.onScroll = this.onScroll.bind(this);
        this.dom.bodyViewport.addEventListener('scroll', this.onScroll, { passive: true });

        this.pinnedInput = new PinnedInputController({
            surfaces: [
                this.dom.bodyPinnedStart,
                this.dom.bodyPinnedEnd,
                this.dom.headerPinnedStart,
                this.dom.headerPinnedEnd,
            ],
            document: this.container.ownerDocument,
            rowHeight: normalized.rowHeight,
            interactionRoot: this.dom.gridRoot,
            getPosition: (): Readonly<{ x: number; y: number }> => {
                const offsets = this.surfaceCoordinator.getNativeOffsets();
                return { x: offsets.scrollLeft, y: offsets.scrollTop };
            },
            moveNative: (dx, dy): boolean =>
                this.surfaceCoordinator.moveNativeOffsets(dx, dy, this.onExternalScroll),
            getBounds: (): Readonly<{
                maxX: number;
                maxY: number;
                width: number;
                height: number;
            }> => ({
                maxX: this.surfaceCoordinator.getGeometry().maxScrollX,
                maxY: Math.max(
                    0,
                    (this.committedMetrics?.canvasHeight ?? 0) -
                        (this.committedMetrics?.nativeHeight ?? 0),
                ),
                width: this.surfaceCoordinator.getGeometry().centerWidth,
                height: this.committedMetrics?.nativeHeight ?? 0,
            }),
            writePosition: (x, y): void =>
                this.surfaceCoordinator.writeOffsets(
                    toLogicalCenterOffset(
                        x,
                        this.surfaceCoordinator.getGeometry().maxScrollX,
                        this.direction,
                    ),
                    y,
                ),
            requestFrame: (): void => this.scheduleRender(),
        });

        if (normalized.detail) {
            this.detailController = new GridDetailController(normalized.detail.isMaster);
            this.detailOwners = new WeakMap();
            const getter = normalized.getRowId;
            const config = normalized.rowIdentity;
            this.detailRowKey = getter
                ? (params): string => getter(params.data, params.sourceIndex)
                : config?.kind === 'key'
                  ? (params): string => getRowKeyId(params.data, config.keys)
                  : (params, rows): string | undefined =>
                        rows instanceof ClientSideRowModel
                            ? undefined
                            : rows.getProvidedRowId(params.data, params.sourceIndex);
            this.detailRows = new GridDetailRowsController(
                this.detailController,
                new GridDetailGeometryController({
                    viewport: this.viewportModel,
                    estimate: normalized.detail.estimatedHeight ?? 200,
                    min: heightBounds.minHeight,
                    max: heightBounds.maxHeight,
                    getOffsets: (): Readonly<{ scrollLeft: number; scrollTop: number }> =>
                        this.surfaceCoordinator.getNativeOffsets(),
                    writeOffsets: (left, top): void =>
                        this.surfaceCoordinator.writeOffsets(left, top),
                }),
            );
            this.detailContentController = new GridRowContentController(
                () => this.rowPool.getRowCapacity(),
                normalized.detail.measureHeight !== false
                    ? {
                          root: this.dom.gridContainer,
                          measurements: new RowHeightMeasurements(
                              heightBounds.minHeight,
                              heightBounds.maxHeight,
                          ),
                          getGeometry: (): import('../rendering/RowGeometry').RowGeometry | null =>
                              this.detailRows?.getGeometry() ?? null,
                          getContext: (): string => this.commandPipeline.getRowProjectionStamp(),
                          requestFrame: (): void => this.scheduleRender(),
                      }
                    : undefined,
            );
        }
        if (advancedRows) {
            if (normalized.getFullWidth)
                this.rowContentController = new GridRowContentController(
                    () => this.rowPool.getRowCapacity(),
                    normalized.fullWidthMeasureHeight
                        ? {
                              root: this.dom.gridContainer,
                              measurements: new RowHeightMeasurements(
                                  heightBounds.minHeight,
                                  heightBounds.maxHeight,
                              ),
                              getGeometry: ():
                                  | import('../rendering/RowGeometry').RowGeometry
                                  | null =>
                                  this.rowHeightController?.getMeasurementGeometry(
                                      this.displayedRowCount,
                                  ) ?? null,
                              getContext: (): string =>
                                  this.commandPipeline.getRowProjectionStamp(),
                              requestFrame: (): void => this.scheduleRender(),
                          }
                        : undefined,
                );
            // Keep optional identity callbacks out of the shared constructor context.
            const heightIdGetter = normalized.getRowId;
            const heightIdentity = normalized.rowIdentity;
            this.rowHeightController = new GridRowHeightController({
                viewport: this.viewportModel,
                rowHeight,
                bounds: heightBounds,
                options: variableHeights === false ? {} : variableHeights,
                getContext: (): string =>
                    `${this.commandPipeline.getRowProjectionStamp()}:${this.columnModel.getLayoutSnapshot().layoutVersion}`,
                getContentContext: normalized.getFullWidth
                    ? (): string => this.commandPipeline.getRowProjectionStamp()
                    : undefined,
                getContentRows: normalized.getFullWidth
                    ? (): ReadonlyMap<number, Readonly<FullWidthRowDescriptor<T>>> =>
                          this.rowContentController!.getRows()
                    : undefined,
                getMeasurementCapacity: normalized.getFullWidth
                    ? (): number => this.rowContentController!.getMeasurementCapacity()
                    : undefined,
                getHierarchy: normalized.getFullWidth
                    ? ():
                          | ReturnType<GridCommandPipeline<T>['getClientHierarchy']>
                          | RemoteHierarchyView<T> => {
                          const view = this.commandPipeline.getHierarchyView();
                          return view instanceof RemoteHierarchyView
                              ? view
                              : this.commandPipeline.getClientHierarchy();
                      }
                    : undefined,
                getFullWidth: normalized.getFullWidth,
                fullWidthHeight: normalized.fullWidthHeight,
                getKey: heightIdGetter
                    ? (params): string => heightIdGetter(params.data, params.sourceIndex)
                    : heightIdentity?.kind === 'key'
                      ? (params): string => getRowKeyId(params.data, heightIdentity.keys)
                      : undefined,
                getOffsets: (): Readonly<{ scrollTop: number; scrollLeft: number }> =>
                    this.surfaceCoordinator.getNativeOffsets(),
                writeOffsets: (left, top): void => {
                    this.surfaceCoordinator.writeOffsets(left, top);
                },
            });
        }
        this.presentation = new GridPresentationCoordinator<T>(
            {
                container: this.container,
                dom: this.dom,
                direction: this.direction,
                minCenterWidth: this.minCenterWidth,
                minBodyHeight: normalized.minBodyHeight,
                commitPinnedRowsLayout: (snapshot, metrics): void =>
                    this.commitPinnedRowsLayout(snapshot, metrics),
                acceptRowGeometry: !advancedRows
                    ? undefined
                    : (heights, invalidation): void => {
                          this.commandPipeline.runDatasourceCallback(() => {
                              heights?.assertCanCommit?.();
                              invalidation?.assertCanCommit();
                              heights?.accept?.();
                          });
                      },
                validatePoolCapacity: (candidate, metrics, geometry): void => {
                    const pins = candidate.pinnedRows?.snapshot;
                    if (
                        !advancedRows &&
                        (!pins || pins.top.rows.length + pins.bottom.rows.length === 0) &&
                        !candidate.spanRowReserve
                    )
                        return;
                    this.rowPool.assertCanEnsureCapacity(
                        this.viewportModel.getRequiredRowCapacityFor(
                            metrics.nativeHeight,
                            geometry,
                        ) + (candidate.spanRowReserve ?? 0),
                        cellPoolCapacity(
                            candidate.layout,
                            Math.max(
                                0,
                                metrics.nativeWidth -
                                    (metrics.nativeGutter > 0 ? 0 : metrics.overlayGuard) -
                                    candidate.layout.start.clipWidth -
                                    candidate.layout.end.clipWidth,
                            ),
                            columnOverscan,
                        ),
                        this.dom.bodyRowContent !== undefined,
                        detailEnabled,
                    );
                    if (pins || candidate.spanRowReserve) {
                        const cells = cellPoolCapacity(
                            candidate.layout,
                            Math.max(
                                0,
                                metrics.nativeWidth -
                                    (metrics.nativeGutter > 0 ? 0 : metrics.overlayGuard) -
                                    candidate.layout.start.clipWidth -
                                    candidate.layout.end.clipWidth,
                            ),
                            columnOverscan,
                        );
                        const bodyRows = Math.max(
                            this.rowPool.getRowCapacity(),
                            this.viewportModel.getRequiredRowCapacityFor(
                                metrics.nativeHeight,
                                geometry,
                            ) + (candidate.spanRowReserve ?? 0),
                        );
                        let shells =
                            bodyRows *
                            (1 +
                                Number(this.dom.bodyRowContent !== undefined) +
                                Number(detailEnabled));
                        let pooledCells =
                            bodyRows * Math.max(cells, this.rowPool.getCellCapacityPerRow());
                        const hasColumns =
                            candidate.layout.start.columns.length +
                                candidate.layout.center.columns.length +
                                candidate.layout.end.columns.length >
                            0;
                        for (const region of ['top', 'bottom'] as const) {
                            if (!pins?.[region].rows.length) continue;
                            const range = hasColumns
                                ? pinnedRowsWindow(
                                      pins[region].geometry,
                                      region === 'top'
                                          ? (metrics.pinnedRows?.topClip ?? 0)
                                          : (metrics.pinnedRows?.bottomClip ?? 0),
                                  )
                                : { first: 0, last: -1 };
                            const retained = this.pinnedRowsRenderer?.getRetainedCapacity(
                                region,
                            ) ?? [0, 0];
                            const rows = Math.max(range.last + 1, retained[0]);
                            shells += rows;
                            pooledCells += rows * Math.max(cells, retained[1]);
                        }
                        assertAdvancedPoolTotals(shells, pooledCells);
                    }
                },
                prepareRowGeometry: !advancedRows
                    ? undefined
                    : (candidate): PreparedRowHeights => this.prepareAdvancedRowGeometry(candidate),
                viewport: this.viewportModel,
                surfaces: this.surfaceCoordinator,
                footer: this.footerRenderer,
                overlay: this.overlayRenderer,
                pinnedInput: this.pinnedInput,
                cancelInteraction: (): void => this.cancelPresentationInteraction(),
                getProjectionStamp: (): string => this.commandPipeline.getRowProjectionStamp(),
                getPivotView: (): ReturnType<GridCommandPipeline<T>['getPivotView']> =>
                    this.commandPipeline.getPivotView(),
                isEstimated: (): boolean => this.hasEstimatedCount(),
                setRowCount: (count): void => {
                    this.displayedRowCount = count;
                },
                updatePresentation: (state): void => this.updatePresentation(state),
                getOverlayFlags: (
                    state,
                ): { filtered?: boolean; loading?: boolean; error?: boolean } =>
                    this.getRemoteOverlayFlags(state),
            },
            calibration,
        );

        this.resizeObserver = new ResizeObserver(() => {
            // Initial/unchanged observer delivery is not a geometry change. The measured
            // presentation commit owns menu cancellation when dimensions actually change.
            this.scheduleRender();
        });
        this.resizeObserver.observe(this.dom.bodyViewport);
        if (advancedRows) this.resizeObserver.observe(this.container);

        this.focusController = new GridFocusController({
            root: this.dom.gridRoot,
            ownedUiRoot: this.dom.gridContainer,
            isOwnedPopup: (target): boolean =>
                this.columnMenuController?.ownsTarget(target) ?? false,
            ariaLabel: normalized.ariaLabel,
            getRegionControl: (position): HTMLElement | null =>
                Array.from(
                    this.getBoundFocusTarget(position)?.querySelectorAll<HTMLElement>(
                        'button, input, select, textarea, a[href], [tabindex]',
                    ) ?? [],
                ).find(
                    (element) =>
                        !element.hidden &&
                        !element.hasAttribute('disabled') &&
                        element.getAttribute('aria-disabled') !== 'true' &&
                        element.closest('.grid-interaction-root') === this.dom.gridRoot &&
                        element.getClientRects().length > 0,
                ) ?? null,
            onRegionCellClick: (region, rank, colId, focusDom): boolean => {
                const row = this.commandPipeline.getPinnedRowsSnapshot()?.[region].rows[rank];
                return (
                    row !== undefined &&
                    this.commandPipeline.setFocusedRegionCell(
                        row.address,
                        colId,
                        { focusDom, ensureVisible: false },
                        'ui',
                    )
                );
            },
            ariaLabelledBy: normalized.ariaLabelledBy,
            getPosition: (): Readonly<FocusPosition> => this.commandPipeline.getFocusPosition(),
            getBoundTarget: (position): HTMLElement | null => this.getBoundFocusTarget(position),
            getBodyControl: (position): HTMLElement | null =>
                position.kind === 'pivotResult'
                    ? this.columnModel.getVisualColumnById(position.cell.column.colId)?.kind !==
                          'pivotGroup' ||
                      this.commandPipeline.getPivotView()?.getDisplayIndex(position.cell.row) ===
                          undefined
                        ? null
                        : this.rowRenderer.getBoundGroupToggle(
                              this.commandPipeline
                                  .getPivotView()!
                                  .getDisplayIndex(position.cell.row)!,
                          )
                    : this.getBoundFocusTarget(position)
                      ? this.columnModel.getColumnById(position.colId)?.kind === 'hierarchy'
                          ? this.rowRenderer.getBoundGroupToggle(position.displayIndex)
                          : (this.rowRenderer.getBoundDetailToggle(
                                position.displayIndex,
                                position.colId,
                            ) ??
                            this.rowRenderer.getBoundCheckbox(
                                position.displayIndex,
                                position.colId,
                            ))
                      : null,
            getHeaderControls: (id): readonly HTMLElement[] =>
                this.isMenuAnchorVisible(id)
                    ? Array.from(
                          this.headerRenderer
                              .getBoundHeader(id)
                              ?.querySelectorAll<HTMLElement>('[data-header-control]') ?? [],
                      ).filter(
                          (control) =>
                              !control.hidden &&
                              !control.hasAttribute('disabled') &&
                              control.getAttribute('aria-disabled') !== 'true',
                      )
                    : [],
            getColumnOrder: (): readonly string[] =>
                getReachableLeafIds(this.columnModel.getLayoutSnapshot()),
            hasHeaderControls: (id): boolean => {
                const column = this.columnModel.getVisualColumnById(id);
                return (
                    this.canFocus({ kind: 'header', colId: id }) &&
                    Boolean(
                        column?.isResizable ||
                        column?.isMovable ||
                        (this.columnMenuController && column?.kind !== 'selection') ||
                        (this.getCheckboxColumnId() === id &&
                            !this.commandPipeline.getRowSelectionSummary().disabled),
                    )
                );
            },
            canOpenMenu: (id): boolean =>
                this.columnMenuController !== null &&
                this.hasActiveContentColumn(id) &&
                this.canFocus({ kind: 'header', colId: id }),
            openMenu: (id): boolean =>
                this.hasActiveContentColumn(id) && (this.columnMenuController?.open(id) ?? false),
            onHeaderReturn: (id, previous): string | null => {
                const resolved = resolveNearestLeaf(
                    id,
                    getReachableLeafIds(this.columnModel.getLayoutSnapshot()),
                    previous,
                );
                if (resolved)
                    this.commandPipeline.setFocusedHeader(
                        resolved,
                        { focusDom: false, ensureVisible: false },
                        'ui',
                    );
                else
                    this.commandPipeline.setFocusedCell(
                        null,
                        { focusDom: false, ensureVisible: false },
                        'ui',
                    );
                return resolved ?? null;
            },
            cancelHeaderGestures: (): void => {
                this.columnResizeController.cancel();
                this.columnReorderController.cancel();
            },
            onEntry: (): void => this.enterNavigationFocus(),
            onBodyCellClick:
                cellSelection === false &&
                (rowSelection === false || !rowSelection.selectOnRowClick)
                    ? (displayIndex, colId): boolean =>
                          this.commandPipeline.setFocusedCell(
                              { row: { displayIndex }, colId },
                              { ensureVisible: false },
                              'ui',
                          )
                    : undefined,
            requestFrame: (): void => this.scheduleRender(),
            focusElement: (element): void =>
                this.commandPipeline.runDomFocus(() => element.focus({ preventScroll: true })),
        });
        if (
            this.columnModel
                .getColumns()
                .some((column) => column.kind !== 'selection' && column.isEditable !== false)
        )
            this.editController = new GridEditController({
                root: this.dom.gridRoot,
                api: this,
                commands: this.commandPipeline,
                events: this.eventService,
                getColumn: (id): Readonly<NormalizedColumn<T>> | undefined =>
                    this.columnModel.getVisualColumnById(id),
                getBoundCell: (session): HTMLElement | null =>
                    this.getBoundFocusTarget({
                        kind: 'cell',
                        rowId: session.rowId,
                        displayIndex: session.displayIndex,
                        colId: session.colId,
                    }),
                getSpanInsets: (
                    session,
                ):
                    | Readonly<{ left: number; right: number; top: number; bottom: number }>
                    | undefined => {
                    const span = this.commandPipeline
                        .getSpanProjection()
                        .getSpanForCell(session.displayIndex, session.colId);
                    if (!span) return undefined;
                    const partition = this.columnModel.getLayoutSnapshot()[span.partition];
                    const start =
                        span.partition === 'center'
                            ? this.captureViewport().scrollLeft
                            : partition.clipOffset;
                    const fromStart = Math.max(0, start - span.logicalStart);
                    const fromEnd = Math.max(0, span.logicalEnd - start - partition.clipWidth);
                    const snapshot = this.captureViewport();
                    this.viewportModel.update(snapshot);
                    const count = this.commandPipeline.getDisplayedRowCount();
                    const bounds = spanRowBounds(span, this.viewportModel.getRowGeometry(count));
                    const logical = this.rowRenderer.getRenderedScrollTop(
                        this.viewportModel.getVerticalScrollState(count),
                    );
                    const top = Math.max(0, logical - bounds.start);
                    const bottom = Math.max(
                        0,
                        bounds.start + bounds.size - logical - snapshot.height,
                    );
                    return this.direction === 'ltr'
                        ? { left: fromStart, right: fromEnd, top, bottom }
                        : { left: fromEnd, right: fromStart, top, bottom };
                },
                focusRoot: (): void => this.focusController.requestDomFocus(),
                startEditing: (cell): boolean => this.startCellEditing(cell, 'ui'),
                nextCell: (session, direction): Readonly<CellAddress> | null => {
                    const columns = getReachableLeafIds(
                        this.columnModel.getLayoutSnapshot(),
                    ).filter((id) => this.columnModel.hasColumn(id));
                    const focus = this.commandPipeline.getFocusPosition();
                    let row = focus?.kind === 'cell' ? focus.displayIndex : session.displayIndex;
                    let index =
                        getSpanBoundaryIndex(
                            columns,
                            focus?.kind === 'cell' ? focus.colId : session.colId,
                            row,
                            direction,
                            this.commandPipeline.getSpanProjection(),
                        ) + direction;
                    if (index < 0) {
                        row--;
                        index = columns.length - 1;
                    } else if (index >= columns.length) {
                        row++;
                        index = 0;
                    }
                    return row < 0 || row >= this.displayedRowCount || columns.length === 0
                        ? null
                        : { row: { displayIndex: row }, colId: columns[index] };
                },
            });
        if (normalized.clipboard !== false)
            this.clipboardController = new GridClipboardController({
                root: this.dom.gridRoot,
                config: normalized.clipboard,
                commands: this.commandPipeline,
                columns: this.columnModel,
                values: this.valueService,
            });
        const historyEnabled = normalized.history !== false;
        const fillEnabled = normalized.fill !== false;
        this.keyboardController = new GridKeyboardController({
            root: this.dom.gridRoot,
            getPosition: (): Readonly<NavigationTarget> => {
                const focus = this.commandPipeline.getFocusPosition();
                if (focus?.kind === 'pivotResult') {
                    const index = this.commandPipeline
                        .getPivotView()
                        ?.getDisplayIndex(focus.cell.row);
                    return index === undefined
                        ? null
                        : { kind: 'cell', displayIndex: index, colId: focus.cell.column.colId };
                }
                if (focus?.kind !== 'fullWidth') return focus;
                const displayIndex = this.commandPipeline.getFullWidthDisplayIndex(focus.row);
                const colId =
                    focus.preferredColId ??
                    getReachableLeafIds(this.columnModel.getLayoutSnapshot())[0];
                return displayIndex !== undefined && colId
                    ? { kind: 'cell', displayIndex, colId }
                    : null;
            },
            getContext: (): Readonly<NavigationContext> => ({
                spans: this.commandPipeline.getSpanProjection(),
                regions: this.commandPipeline.getPinnedNavigationRegions(),
                colIds: getReachableLeafIds(this.columnModel.getLayoutSnapshot()),
                rowCount: this.commandPipeline.getDisplayedRowCount(),
                direction: this.direction,
                bodyHeight: this.dom.bodyViewport.clientHeight,
                rowHeight,
                rowGeometry: this.viewportModel.getRowGeometry(
                    this.commandPipeline.getDisplayedRowCount(),
                ),
            }),
            getRangeContext:
                cellSelection !== false && cellSelection.mode === 'range'
                    ? (): Readonly<NavigationContext> => ({
                          spans: this.commandPipeline.getSpanProjection(),
                          colIds: getReachableLeafIds(this.columnModel.getLayoutSnapshot()).filter(
                              (id) => this.hasActiveContentColumn(id),
                          ),
                          rowCount: this.displayedRowCount,
                          direction: this.direction,
                          bodyHeight: this.committedMetrics?.nativeHeight ?? 0,
                          rowHeight,
                          rowGeometry: this.viewportModel.getRowGeometry(this.displayedRowCount),
                      })
                    : undefined,
            onNavigate: (target, extend): boolean =>
                this.commandPipeline.getPivotView()
                    ? this.commandPipeline.navigatePivot(target, extend)
                    : target?.kind === 'region'
                      ? !extend &&
                        this.commandPipeline.setFocusedRegionCell(
                            target.row,
                            target.colId,
                            { focusDom: false },
                            'ui',
                        )
                      : extend && this.commandPipeline.getFocusPosition()?.kind === 'fullWidth'
                        ? false
                        : !extend &&
                            target?.kind === 'cell' &&
                            this.getFullWidthFocusAddress(target.displayIndex)
                          ? this.commandPipeline.setFocusedFullWidthRow(
                                { displayIndex: target.displayIndex },
                                { focusDom: false },
                                'ui',
                                target.colId,
                            )
                          : extend && target?.kind === 'cell'
                            ? this.commandPipeline.selectCellFromUi(
                                  target.displayIndex,
                                  target.colId,
                                  'extend',
                                  false,
                                  true,
                              )
                            : target?.kind === 'header'
                              ? this.commandPipeline.setFocusedHeader(
                                    target.colId,
                                    { focusDom: false },
                                    'ui',
                                )
                              : this.commandPipeline.setFocusedCell(
                                    target
                                        ? {
                                              row: { displayIndex: target.displayIndex },
                                              colId: target.colId,
                                          }
                                        : null,
                                    { focusDom: false },
                                    'ui',
                                ),
            onControlKey: (event): boolean =>
                (this.editController?.handleActiveKey(event) ?? false) ||
                this.focusController.handleControlKey(event) ||
                (this.editController?.handleStartKey(event) ?? false) ||
                (this.clipboardController?.handleKey(event) ?? false) ||
                (historyEnabled && this.handleHistoryKey(event)) ||
                (fillEnabled && this.handleFillKey(event)),
            onHierarchyKey: (event): boolean =>
                this.hierarchyInputEnabled && this.commandPipeline.handleHierarchyKey(event.key),
            onHeaderSort: (id, additive): boolean =>
                this.headerInteractionController.activateColumn(id, additive),
            onHeaderMenu: (id): boolean => this.focusController.requestHeaderMenu(id),
            onSelectionKey: (event, position): boolean => {
                if (position?.kind === 'region')
                    return (
                        event.key === ' ' ||
                        ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'a')
                    );
                if (position?.kind !== 'cell' || event.altKey) return false;
                if (
                    this.commandPipeline.getFocusPosition()?.kind === 'fullWidth' &&
                    event.key === ' ' &&
                    !event.ctrlKey &&
                    !event.metaKey &&
                    rowSelection !== false
                )
                    return this.commandPipeline.toggleRowSelected(
                        { displayIndex: position.displayIndex },
                        'ui',
                    );
                if (
                    event.key === ' ' &&
                    event.shiftKey &&
                    !event.ctrlKey &&
                    !event.metaKey &&
                    rowSelection !== false
                )
                    return this.commandPipeline.toggleRowSelected(
                        { displayIndex: position.displayIndex },
                        'ui',
                    );
                if (
                    (event.ctrlKey || event.metaKey) &&
                    !event.shiftKey &&
                    event.key.toLowerCase() === 'a'
                ) {
                    if (cellSelection !== false) {
                        if (cellSelection.mode !== 'range') return false;
                        this.commandPipeline.selectAllCells('ui');
                        return true;
                    }
                    if (
                        rowSelection === false ||
                        rowSelection.mode === 'single' ||
                        !this.supportsProcessing()
                    )
                        return false;
                    this.commandPipeline.selectAllRows('filtered', 'ui');
                    return true;
                }
                if (
                    event.key === ' ' &&
                    (event.ctrlKey || event.metaKey) &&
                    !event.shiftKey &&
                    cellSelection !== false &&
                    cellSelection.mode === 'range' &&
                    this.hasActiveContentColumn(position.colId)
                ) {
                    this.commandPipeline.selectColumnCells(position.colId, 'ui');
                    return true;
                }
                if (event.key === 'Escape' && !event.shiftKey && !event.ctrlKey && !event.metaKey) {
                    const selection = this.commandPipeline.getActiveSelectionState();
                    if (selection.ranges.length > 0) {
                        this.commandPipeline.clearCellSelection('ui');
                        return true;
                    }
                    if (selection.version === 3 || selection.rowIds.length === 0) return false;
                    this.commandPipeline.clearRowSelection('ui');
                    return true;
                }
                return false;
            },
        });
        this.selectionController =
            normalized.rowSelection === false && normalized.cellSelection === false
                ? null
                : new GridSelectionController({
                      root: this.dom.gridRoot,
                      getPointerRow: (event): number | undefined => {
                          const viewport = this.dom.bodyViewport;
                          const y = event.clientY - viewport.getBoundingClientRect().top;
                          if (y < 0 || y >= viewport.clientHeight) return undefined;
                          const count = this.commandPipeline.getDisplayedRowCount();
                          this.viewportModel.update(this.captureViewport());
                          const logical = this.rowRenderer.getRenderedScrollTop(
                              this.viewportModel.getVerticalScrollState(count),
                          );
                          const geometry = this.viewportModel.getRowGeometry(count);
                          const slot = geometry.slotAt(Math.max(0, logical + y));
                          return slot === null ? undefined : geometry.dataRankOf(slot);
                      },
                      selectOnRowClick:
                          normalized.rowSelection !== false &&
                          (normalized.rowSelection.selectOnRowClick ?? true),
                      cellSelectionEnabled: normalized.cellSelection !== false,
                      showCheckbox:
                          normalized.rowSelection !== false && normalized.rowSelection.showCheckbox,
                      rangeEnabled:
                          normalized.cellSelection !== false &&
                          normalized.cellSelection.mode === 'range',
                      fill:
                          normalized.fill !== false &&
                          normalized.fill.showHandle &&
                          cellSelection !== false &&
                          cellSelection.mode === 'range'
                              ? {
                                    getSource: (): ReturnType<
                                        GridCommandPipeline<T>['getFillSelection']
                                    > => this.commandPipeline.getFillSelection(),
                                    getStamp: (): string => this.commandPipeline.getFillStamp(),
                                    getCell: (hit): HTMLElement | null =>
                                        this.getBoundFocusTarget({
                                            kind: 'cell',
                                            ...hit,
                                            rowId: null,
                                        }),
                                    onFill: (source, target): void =>
                                        this.commandPipeline.fillSelectionFromUi(source, target),
                                }
                              : undefined,
                      getStamp: (): string => {
                          const versions = this.commandPipeline.getVersions();
                          return `${this.commandPipeline.getRowProjectionStamp()}:${versions.layoutVersion}:${versions.selectionVersion}:${versions.focusVersion}`;
                      },
                      getRowKey: (index): string | undefined =>
                          this.commandPipeline.getCellGestureRowKey(index),
                      canStartRange: (hit, add): boolean =>
                          Boolean(
                              this.getBoundFocusTarget({ kind: 'cell', ...hit, rowId: null }),
                          ) && this.commandPipeline.canStartCellRange(hit, add),
                      getRangeAnchor: (
                          hit,
                      ): Readonly<{
                          displayIndex: number;
                          colId: string;
                          rangeId?: string | null;
                      }> => this.commandPipeline.getCellGestureAnchor(hit),
                      cancelMotion: (): void => this.pinnedInput.cancel(),
                      requestFrame: (): void => this.scheduleRender(),
                      guardDom: (operation): void => this.commandPipeline.runDomFocus(operation),
                      onDrag: (start, end, action): boolean =>
                          this.commandPipeline.selectCellFromUi(
                              end.displayIndex,
                              end.colId,
                              action,
                              false,
                              false,
                              { row: { displayIndex: start.displayIndex }, colId: start.colId },
                          ),
                      onCheckbox: (index, id, extend): boolean =>
                          Boolean(
                              this.getBoundFocusTarget({
                                  kind: 'cell',
                                  displayIndex: index,
                                  colId: id,
                                  rowId: null,
                              }),
                          ) &&
                          this.commandPipeline.selectRowFromUi(
                              index,
                              id,
                              extend ? 'extend' : 'toggle',
                              false,
                          ),
                      onHeaderCheckbox: (): void =>
                          this.commandPipeline.toggleFilteredRowSelection(),
                      onRowClick: (index, id, action): boolean => {
                          if (this.commandPipeline.getPivotView())
                              return this.commandPipeline.selectCellFromUi(
                                  index,
                                  id,
                                  action === 'toggle' ? 'add' : action,
                              );
                          const span = this.commandPipeline
                              .getSpanProjection()
                              .getSpanForCell(index, id);
                          if (
                              !this.getBoundFocusTarget({
                                  kind: 'cell',
                                  displayIndex: span?.displayIndex ?? index,
                                  colId: span?.anchor.colId ?? id,
                                  rowId: null,
                              })
                          )
                              return false;
                          if (
                              action === 'toggle' &&
                              cellSelection !== false &&
                              cellSelection.mode === 'range' &&
                              this.columnModel.hasColumn(id) &&
                              !this.commandPipeline.canAddCellRange()
                          )
                              return false;
                          return cellSelection !== false && this.columnModel.hasColumn(id)
                              ? this.commandPipeline.selectCellFromUi(
                                    index,
                                    id,
                                    action === 'toggle' ? 'add' : action,
                                    rowSelection !== false &&
                                        (rowSelection.selectOnRowClick ?? true),
                                )
                              : rowSelection !== false && (rowSelection.selectOnRowClick ?? true)
                                ? this.commandPipeline.selectRowFromUi(index, id, action)
                                : false;
                      },
                  });
        if (normalized.rowSelection !== false || normalized.cellSelection !== false)
            this.dom.gridRoot.setAttribute(
                'aria-multiselectable',
                String(
                    (normalized.rowSelection !== false &&
                        normalized.rowSelection.mode === 'multiple') ||
                        (normalized.cellSelection !== false &&
                            normalized.cellSelection.mode === 'range'),
                ),
            );

        this.renderPipeline = new GridRenderPipeline({
            dom: this.dom,
            columns: this.columnModel,
            viewport: this.viewportModel,
            surfaces: this.surfaceCoordinator,
            pool: this.rowPool,
            rows: this.rowRenderer,
            renderPinnedRows: (
                range,
            ):
                | readonly Readonly<import('../rendering/RowRenderer').RowRenderResult>[]
                | undefined => this.renderPinnedRows(range),
            paintPinnedFocus: (position, version): void =>
                this.pinnedRowsRenderer?.paintFocus(position, version),
            headers: this.headerRenderer,
            groups: this.groupHeaderRenderer,
            headerRowCount: this.headerRowCount,
            commands: this.commandPipeline,
            state: this.stateModel,
            focus: this.focusController,
            edit: this.editController,
            selection: this.selectionController,
            menu: this.columnMenuController,
            rowSelectionEnabled: this.rowSelectionOptions !== false,
            cellSelectionEnabled: this.cellSelectionEnabled,
            getCheckboxColumnId: (): string | null => this.getCheckboxColumnId(),
            getBoundFocusTarget: (position): HTMLElement | null =>
                this.getBoundFocusTarget(position),
            getFullWidthRows: normalized.getFullWidth
                ? (range): ReadonlyMap<number, Readonly<FullWidthRowDescriptor<T>>> | undefined =>
                      this.prepareFullWidthRows(range)
                : undefined,
            getDetailRows: normalized.detail
                ? (): ReturnType<GridDetailRowsController<T>['getDetailRows']> | undefined =>
                      this.prepareDetailContentRows()
                : undefined,
            detailEnabled: normalized.detail !== undefined,
            getMasterRows: normalized.detail
                ? (): ReturnType<GridDetailRowsController<T>['getMasterRows']> | undefined =>
                      this.detailRows?.getMasterRows()
                : undefined,
            onDetailFocusRetiring: (index): void => this.returnDetailFocus(index),
        });
        if (normalized.detail) {
            this.dom.gridRoot.addEventListener('click', this.onDetailClick);
            this.dom.gridRoot.addEventListener('keydown', this.onDetailEscape);
        }
        try {
            this.commandPipeline.initialize();
            if (
                initialState?.focus !== undefined &&
                !this.commandPipeline.getPivotView() &&
                !stagedConstructorRestore
            )
                this.commandPipeline.applyStatePatch(
                    { version: 5, focus: initialState.focus },
                    'api',
                );
            this.renderFrame();
            this.initialized = true;
        } catch (error) {
            this.destroy();
            throw error;
        }
        this.scheduleRender();
    }

    private onScroll(): void {
        this.rowHover.clear();
        const previous = this.surfaceCoordinator.getNativeOffsets();
        this.surfaceCoordinator.captureOffsets();
        const current = this.surfaceCoordinator.getNativeOffsets();
        if (current.scrollLeft !== previous.scrollLeft || current.scrollTop !== previous.scrollTop)
            this.onExternalScroll();
    }

    private readonly onExternalScroll = (): void => {
        this.rowHeightController?.cancelAnchor();
        this.pendingHeightVisibility = null;
        this.pinnedInput.cancel();
        this.columnResizeController.cancel();
        this.columnMenuController?.cancel();
        this.scheduleRender();
    };

    private returnDetailFocus(index: number | null): void {
        if (this.destroyed) return;
        const colId = getReachableLeafIds(this.columnModel.getLayoutSnapshot())[0];
        const button = index === null ? null : this.rowRenderer.getBoundDetailToggle(index);
        const geometry = this.viewportModel.getRowGeometry(this.displayedRowCount);
        const scroll = this.viewportModel.getVerticalScrollState(this.displayedRowCount);
        const slot = index === null ? undefined : geometry.slotOfDataRank(index);
        const top = slot === undefined ? -1 : geometry.offsetOf(slot);
        const visible =
            slot !== undefined &&
            top + geometry.heightOf(slot) > scroll.logicalScrollTop &&
            top < scroll.logicalScrollTop + this.viewportModel.getSnapshot().height;
        this.commandPipeline.setFocusedCell(
            index !== null && colId && button && visible
                ? { row: { displayIndex: index }, colId }
                : null,
            { focusDom: false, ensureVisible: false },
            'ui',
        );
        this.focusController.requestDomFocus();
        if (button && visible)
            this.commandPipeline.runDomFocus(() => button.focus({ preventScroll: true }));
    }

    private readonly onDetailClick = (event: MouseEvent): void => {
        const ElementClass = this.container.ownerDocument.defaultView?.Element;
        if (
            event.defaultPrevented ||
            event.button !== 0 ||
            !ElementClass ||
            !(event.target instanceof ElementClass)
        )
            return;
        const button = event.target.closest<HTMLButtonElement>('.grid-detail-toggle');
        if (!button || button.closest('.grid-interaction-root') !== this.dom.gridRoot) return;
        const index = Number(button.dataset.rowIndex);
        if (this.rowRenderer.getBoundDetailToggle(index) !== button) return;
        event.preventDefault();
        this.changeDetailExpanded(
            { displayIndex: index },
            button.getAttribute('aria-expanded') !== 'true',
            'ui',
        );
    };

    private readonly onDetailEscape = (event: KeyboardEvent): void => {
        if (
            event.defaultPrevented ||
            event.isComposing ||
            event.key !== 'Escape' ||
            event.altKey ||
            event.ctrlKey ||
            event.metaKey ||
            event.shiftKey
        )
            return;
        const target = event.target as Node | null;
        for (const [index, slot] of this.rowRenderer.getActiveRows()) {
            if (!slot.detailContent?.contentHost?.contains(target)) continue;
            event.preventDefault();
            event.stopPropagation();
            this.returnDetailFocus(index);
            return;
        }
    };

    private readonly onHierarchyClick = (event: MouseEvent): void => {
        const ElementClass = this.container.ownerDocument.defaultView?.Element;
        if (!ElementClass || !(event.target instanceof ElementClass)) return;
        const button = event.target.closest<HTMLButtonElement>('.grid-group-toggle');
        if (!button || !this.dom.gridRoot.contains(button)) return;
        const row = button.closest<HTMLElement>('.grid-row');
        const index = Number(row?.dataset.rowIndex);
        if (!Number.isSafeInteger(index) || this.rowRenderer.getBoundGroupToggle(index) !== button)
            return;
        const hierarchy = this.commandPipeline.getHierarchyView();
        const pivot = this.commandPipeline.getPivotView();
        if (pivot) {
            const node = pivot.getDisplayedRowNode(index);
            if (node) {
                event.preventDefault();
                this.commandPipeline.setPivotGroupExpanded(node.address, !node.expanded, 'ui');
            }
            return;
        }
        if (!hierarchy) return;
        const colId = hierarchy.getAutoColumnId();
        if (!this.getBoundFocusTarget({ kind: 'cell', displayIndex: index, colId, rowId: null }))
            return;
        const node = hierarchy.getDisplayedRowNode(index);
        if (!node || (node.kind !== 'group' && node.kind !== 'tree')) return;
        event.preventDefault();
        this.commandPipeline.toggleHierarchyFromUi({ kind: 'node', key: node.key });
    };

    private setHierarchyInputEnabled(enabled: boolean): void {
        if (enabled === this.hierarchyInputEnabled) return;
        this.hierarchyInputEnabled = enabled;
        if (enabled) this.dom.gridRoot.addEventListener('click', this.onHierarchyClick);
        else this.dom.gridRoot.removeEventListener('click', this.onHierarchyClick);
    }

    private applyUiState(state: Readonly<GridStatePatch>): void {
        try {
            this.commandPipeline.applyStatePatch(state, 'ui');
        } catch (error) {
            if (!(error instanceof GridValueError)) throw error;
        }
    }

    private scheduleRender(): void {
        if (this.destroyed || this.rafId !== null) return;
        this.rafId = this.container.ownerDocument.defaultView!.requestAnimationFrame((time) => {
            this.rafId = null;
            try {
                this.pinnedInput.advance(time);
                this.renderFrame(time);
            } catch (error) {
                // Value errors have already been delivered through the public error event.
                if (!(error instanceof GridValueError)) throw error;
            }
            if (this.pinnedInput.isActive() || this.selectionController?.needsFrame())
                this.scheduleRender();
        });
    }

    private renderFrame(
        time = this.container.ownerDocument.defaultView?.performance.now() ?? 0,
    ): void {
        if (this.destroyed) return;
        this.framePresentationActive = true;
        try {
            this.renderFrameUnsafe(time);
        } catch (error) {
            if (this.initialized && error instanceof RowHeightPreparationError) {
                this.cancelPresentationInteraction();
                this.overlayRenderer.render({
                    kind: 'error',
                    message: 'Unable to prepare row heights',
                });
                if (!error.reported) {
                    error.reported = true;
                    this.commandPipeline.emitPresentationError(
                        error,
                        isAsyncRowModel(this.commandPipeline.getRowModel()) ? 'datasource' : 'api',
                    );
                }
                return;
            }
            const blocked = this.commandPipeline.isDatasourceFrameBlocked();
            const acceptedDatasource = this.commandPipeline.hasPendingDatasourcePresentation();
            const acceptedCommand = blocked ? null : this.pendingCommandPresentation;
            if (
                this.initialized &&
                this.framePresentationActive &&
                (this.presentationFailure ||
                    acceptedDatasource ||
                    acceptedCommand ||
                    blocked ||
                    this.pendingHeightPresentation)
            ) {
                if (
                    this.presentationFailure ||
                    acceptedDatasource ||
                    acceptedCommand ||
                    this.pendingHeightPresentation
                ) {
                    this.handlePresentationFailure(
                        error,
                        this.presentationFailure?.source ??
                            (acceptedDatasource
                                ? 'datasource'
                                : (acceptedCommand?.source ?? 'api')),
                    );
                } else {
                    this.cancelPresentationInteraction();
                    this.overlayRenderer.render(
                        resolveOverlayState({
                            sourceRowCount: null,
                            totalRowCount: null,
                            rowCount: null,
                            error: true,
                        }),
                    );
                    this.commandPipeline.emitPresentationError(error, 'datasource');
                }
                return;
            }
            if (error instanceof GridValueError)
                this.commandPipeline.emitPresentationError(error, 'api');
            throw error;
        } finally {
            this.framePresentationActive = false;
        }
    }

    private handlePresentationFailure(cause: unknown, source: GridEventSource): void {
        const attempts = (this.presentationFailure?.attempts ?? 0) + 1;
        this.cancelPresentationInteraction();
        this.presentationFailure = {
            attempts,
            source,
            invalidationKey: this.getPresentationInvalidationKey(),
        };
        if (attempts === 1) this.scheduleRender();
        else this.overlayRenderer.render({ kind: 'error', message: 'Unable to display rows' });
        const failures: unknown[] = [];
        try {
            this.commandPipeline.emitAcceptedDatasourceEvents();
        } catch (error) {
            failures.push(error);
        }
        try {
            this.commandPipeline.emitPresentationError(cause, source);
        } catch (error) {
            failures.push(error);
        }
        if (failures.length === 1) throw failures[0];
        if (failures.length > 1)
            throw new AggregateError(failures, 'Presentation failure listener delivery failed');
    }

    // Only evaluated while a frame is failed/blocked, never on healthy steady scrolling.
    private readonly getPresentationInvalidationKey = (): string => {
        const versions = this.commandPipeline.getVersions();
        const pivot = this.commandPipeline.getPivotRequestState();
        const rootStyle = getComputedStyle(this.dom.gridContainer);
        return JSON.stringify([
            this.rowHeightResetVersion,
            this.rowContentController?.getSignalVersion() ?? 0,
            this.detailContentController?.getSignalVersion() ?? 0,
            versions.modelVersion,
            versions.layoutVersion,
            versions.focusVersion,
            versions.selectionVersion,
            pivot.status === 'idle' ? 0 : pivot.generation,
            pivot.status,
            // A pin-only recovery can change payloads without changing any pixels.
            this.commandPipeline.getPinnedRowsSnapshot()?.metadata.revision ?? 0,
            this.container.clientWidth,
            this.container.clientHeight,
            this.dom.bodyViewport.clientWidth,
            this.dom.bodyViewport.clientHeight,
            this.dom.bodyViewport.offsetWidth,
            this.dom.bodyViewport.offsetHeight,
            this.dom.header.parentElement!.offsetHeight,
            this.dom.headerRow.getBoundingClientRect().height,
            this.dom.footerWrapper.hidden ? 0 : this.dom.footerWrapper.offsetHeight,
            getComputedStyle(this.dom.bodyViewport).scrollbarWidth,
            rootStyle.getPropertyValue('--next-grid-overlay-scrollbar-guard'),
            rootStyle.getPropertyValue('--next-grid-header-row-height'),
            rootStyle.font,
            rootStyle.color,
            rootStyle.colorScheme,
        ]);
    };

    private resetCommandScrollTop(): void {
        this.presentation.cancelPivotAnchor();
        this.rowHeightController?.cancelAnchor();
        this.pendingHeightVisibility = null;
        const command = this.pendingCommandPresentation;
        this.hierarchyScrollAnchor = null;
        this.dom.bodyViewport.scrollTop = 0;
        this.surfaceCoordinator.captureOffsets();
        if (command) command.resetScrollTop = false;
    }

    private renderFrameUnsafe(time: number): void {
        const startedAt = this.diagnostics ? performance.now() : 0;
        const scrollTopAtStart = this.surfaceCoordinator.getNativeOffsets().scrollTop;
        if (this.presentationFailure && this.presentationFailure.attempts > 1) {
            if (this.presentationFailure.invalidationKey === this.getPresentationInvalidationKey())
                return;
            this.presentationFailure.attempts = 0;
        }
        const repairPresentation = this.presentationFailure !== null;
        const presentationFailureAtStart = this.presentationFailure;
        const datasourceFrame = this.commandPipeline.prepareDatasourceFrame(
            this.getPresentationInvalidationKey,
        );
        if (this.commandPipeline.isDatasourceFrameBlocked()) return;
        // Retry only unfinished presentation work, never its accepted logical command.
        if (repairPresentation && this.pendingCommandPresentation?.resetScrollTop)
            this.resetCommandScrollTop();
        const viewport = this.dom.bodyViewport;
        const rawHostSize = {
            width: this.container.clientWidth,
            height: this.container.clientHeight,
        };
        const admittedCalibration = this.calibration;
        let hostSize = rawHostSize;
        if (this.layoutLimit) {
            if (
                this.layoutLimit.hostWidth !== rawHostSize.width ||
                this.layoutLimit.hostHeight !== rawHostSize.height
            )
                this.clearLayoutLimit();
            else hostSize = { width: this.layoutLimit.width, height: this.layoutLimit.height };
        }
        const width = viewport.clientWidth;
        const height = viewport.clientHeight;
        const gutter = Math.max(0, viewport.offsetWidth - width);
        const pivotView = this.commandPipeline.getPivotView();
        const contentMetrics = pivotView
            ? undefined
            : this.rowContentController?.readMetrics(rawHostSize, width);
        const detailMetrics = pivotView
            ? undefined
            : this.detailContentController?.readMetrics(rawHostSize, width);
        const selectionRect = this.selectionController?.isActive()
            ? viewport.getBoundingClientRect()
            : null;
        const bottomLane = selectionRect ? Math.max(0, viewport.offsetHeight - height) : 0;
        let rowModel = this.commandPipeline.getRowModel();
        let rowCount = this.commandPipeline.getDisplayedRowCount();
        this.displayedRowCount = rowCount;
        const geometryChanged =
            !this.committedMetrics ||
            this.calibration.hostWidth !== hostSize.width ||
            this.calibration.hostHeight !== hostSize.height ||
            this.committedMetrics.nativeWidth !== width ||
            this.committedMetrics.nativeHeight !== height ||
            this.committedMetrics.nativeGutter !== gutter;
        if (
            this.rowHeightController &&
            (!(rowModel instanceof ClientSideRowModel) || this.detailRows)
        )
            this.viewportModel.update({ ...this.captureViewport(), height });
        const detailDemand =
            !pivotView && this.detailRows && !datasourceFrame
                ? this.detailRows.needsDemand(
                      this.getDetailFingerprint(),
                      this.viewportModel.getRowRange(rowCount),
                  )
                : false;
        const hierarchyView =
            !pivotView && this.rowHeightController
                ? this.commandPipeline.getHierarchyView()
                : undefined;
        const remoteHeightView =
            hierarchyView instanceof RemoteHierarchyView ? hierarchyView : undefined;
        const heightSource =
            !pivotView &&
            this.rowHeightController &&
            !remoteHeightView &&
            !(rowModel instanceof ClientSideRowModel)
                ? this.getSourceHeightView(rowModel)
                : undefined;
        const sourceHeightDemand = remoteHeightView
            ? this.rowHeightController!.needsRemoteHierarchyDemand(remoteHeightView)
            : heightSource && this.rowHeightController!.needsSourceDemand(heightSource, rowCount);
        const deferContentMetricReset =
            sourceHeightDemand &&
            contentMetrics &&
            this.rowContentController!.needsMetricReset(contentMetrics);
        let contentChange =
            contentMetrics &&
            !deferContentMetricReset &&
            !datasourceFrame &&
            !repairPresentation &&
            !this.preferDetailMeasurement
                ? this.commandPipeline.runValueProcessing(() =>
                      this.prepareContentMeasurements(contentMetrics),
                  )
                : null;
        if (
            !contentChange &&
            detailMetrics &&
            !datasourceFrame &&
            !repairPresentation &&
            !sourceHeightDemand
        )
            contentChange = this.commandPipeline.runValueProcessing(() =>
                this.prepareDetailMeasurements(detailMetrics),
            );
        if (
            !contentChange &&
            this.preferDetailMeasurement &&
            contentMetrics &&
            !deferContentMetricReset &&
            !datasourceFrame &&
            !repairPresentation
        )
            contentChange = this.commandPipeline.runValueProcessing(() =>
                this.prepareContentMeasurements(contentMetrics),
            );
        if (
            datasourceFrame ||
            geometryChanged ||
            repairPresentation ||
            sourceHeightDemand ||
            detailDemand ||
            contentChange
        ) {
            try {
                const hierarchyCounts =
                    datasourceFrame?.hierarchy?.getCounts() ??
                    this.commandPipeline.getHierarchyCounts();
                const pivotCounts = pivotView?.getCounts();
                const candidate = {
                    pivotView,
                    state: datasourceFrame?.state ?? this.stateModel.getCommittedState(),
                    layout: this.columnModel.getLayoutSnapshot(),
                    rowCount,
                    totalRowCount:
                        pivotCounts?.bodyRows ??
                        hierarchyCounts?.visibleNodes ??
                        rowModel.getTotalRowCount(),
                    sourceRowCount: pivotCounts
                        ? pivotCounts.sourceRows
                        : hierarchyCounts
                          ? hierarchyCounts.sourceRows
                          : rowModel.getSourceRowCount(),
                    eligibleRowCount: pivotView
                        ? pivotView.getEligibleRowCountForOverlay()
                        : hierarchyCounts?.eligibleRows,
                    heightHierarchy: this.rowHeightController
                        ? (remoteHeightView ??
                          this.commandPipeline.getClientHierarchy() ??
                          undefined)
                        : undefined,
                    heightSourceModel: heightSource?.model,
                    heightDemand: true,
                    heightDetailDemand:
                        detailDemand &&
                        !geometryChanged &&
                        !repairPresentation &&
                        !datasourceFrame &&
                        !sourceHeightDemand &&
                        !contentChange,
                    heightRepair:
                        repairPresentation &&
                        admittedCalibration.hostWidth === hostSize.width &&
                        admittedCalibration.hostHeight === hostSize.height,
                };
                let commit: import('./GridCommandContext').PreparedPresentationCommit<T>;
                let reflow: ReturnType<ColumnModel<T>['prepareReflow']> = null;
                if (
                    !geometryChanged &&
                    !repairPresentation &&
                    this.presentation.canReuse(candidate)
                ) {
                    commit = (): void => {
                        this.presentation.commitDataOnly(candidate);
                    };
                } else {
                    this.captureColumnContext(hostSize);
                    reflow = this.columnModel.prepareReflow(this.calibration);
                    candidate.layout = reflow?.layout ?? candidate.layout;
                    // A layout-only pivot frame has no new source detail state to validate.
                    const heights =
                        pivotView && !datasourceFrame
                            ? { geometry: pivotView.getRowGeometry(), commit: (): void => {} }
                            : contentChange?.heights;
                    commit = this.commandPipeline.runValueProcessing(() =>
                        this.preparePresentation(candidate, heights),
                    );
                }
                const dataCommit = datasourceFrame?.prepare(
                    candidate.layout,
                    commit.fullWidth || commit.detailChange || commit.pinnedRows
                        ? {
                              ...candidate,
                              fullWidth: commit.fullWidth,
                              preparedDetail: commit.detailChange,
                              pinnedRows: commit.pinnedRows,
                              pinnedBudget: commit.pinnedBudget,
                              getHeightRow: (
                                  index,
                              ):
                                  | Readonly<import('../types/layout').DataRowHeightParams<T>>
                                  | undefined => {
                                  const view = candidate.heightHierarchy;
                                  if (!view) return heightSource?.read(index);
                                  const node = view.getDisplayedRowNode(index);
                                  if (
                                      node?.kind !== 'leaf' &&
                                      !(node?.kind === 'tree' && node.hasData)
                                  )
                                      return undefined;
                                  return {
                                      kind: 'data',
                                      data: node.data,
                                      sourceIndex: node.sourceIndex,
                                      dataVersion: view.getSourceModel().getDataVersion(),
                                  };
                              },
                          }
                        : undefined,
                );
                const spans =
                    !datasourceFrame && (reflow || commit.rowGeometry)
                        ? this.commandPipeline.prepareFrameSpanChange({
                              ...candidate,
                              rowGeometry: commit.rowGeometry,
                          })
                        : undefined;
                spans?.assertCanCommit();
                if (spans) commit.validateSpanCapacity?.(spans.projection.retainedRowCapacity);
                dataCommit?.commit();
                if (reflow) this.columnModel.commitPrepared(reflow);
                if (!datasourceFrame && (commit.detailChange || spans)) {
                    this.commandPipeline.applyDetailLayout(() => ({
                        change: commit.detailChange ?? undefined,
                        presentation: {
                            ...candidate,
                            commit,
                            preparedDetail: commit.detailChange,
                            spans,
                        },
                    }));
                } else commit();
                this.commandPipeline.reconcilePinnedRegionFocus();
                if (contentChange) {
                    this.preferDetailMeasurement = !this.preferDetailMeasurement;
                    if (this.detailContentController && this.rowContentController)
                        this.scheduleRender();
                }
                // A new source must own its numeric demand before old content epochs reset.
                if (deferContentMetricReset) this.scheduleRender();
            } catch (error) {
                datasourceFrame?.rejectPreparation();
                if (contentChange && !this.pendingHeightPresentation) {
                    this.measurementFailureKey = contentChange.key;
                    throw new RowHeightPreparationError(error);
                }
                if (
                    error instanceof LayoutCapacityError &&
                    this.committedMetrics &&
                    !datasourceFrame &&
                    !repairPresentation &&
                    !this.pendingCommandPresentation
                ) {
                    this.layoutLimit = {
                        hostWidth: rawHostSize.width,
                        hostHeight: rawHostSize.height,
                        width: Math.min(rawHostSize.width, admittedCalibration.hostWidth),
                        height: Math.min(rawHostSize.height, admittedCalibration.hostHeight),
                    };
                    this.dom.gridContainer.style.setProperty(
                        '--next-grid-layout-width',
                        `${this.layoutLimit.width}px`,
                    );
                    this.dom.gridContainer.style.setProperty(
                        '--next-grid-layout-height',
                        `${this.layoutLimit.height}px`,
                    );
                    this.dom.gridContainer.classList.add('grid-layout-limited');
                    this.captureColumnContext({
                        width: this.layoutLimit.width,
                        height: this.layoutLimit.height,
                    });
                    this.scheduleRender();
                    this.commandPipeline.emitPresentationError(error, 'api');
                    return;
                }
                throw error;
            }
        }
        this.columnResizeController.validateActive();
        this.columnReorderController.onFrame();
        const pendingHeight = this.pendingHeightVisibility;
        if (pendingHeight) {
            if (pendingHeight.model === rowModel) this.ensureVisibility(pendingHeight.request);
            else this.pendingHeightVisibility = null;
        }
        let snapshot = this.captureViewport();
        this.viewportModel.update(
            this.calibration.isMeasurable ? snapshot : { ...snapshot, height: 0 },
        );
        if (this.calibration.isMeasurable && this.hierarchyScrollAnchor)
            snapshot = this.restoreHierarchyScrollAnchor(
                rowModel,
                rowCount,
                snapshot,
                scrollTopAtStart,
            );
        let releasedSelectionFrame: Readonly<SelectionFrame<T>> | null = null;
        if (selectionRect) {
            const selectionFrame: Readonly<SelectionFrame<T>> = {
                spans: this.commandPipeline.getSpanProjection(),
                layout: this.columnModel.getLayoutSnapshot(),
                geometry: this.surfaceCoordinator.getGeometry(),
                rowCount,
                rowHeight: this.viewportModel.getRowHeight(),
                rowGeometry: this.viewportModel.getRowGeometry(rowCount),
                logicalTop: this.rowRenderer.getRenderedScrollTop(
                    this.viewportModel.getVerticalScrollState(rowCount),
                ),
                logicalLeft: snapshot.scrollLeft,
                bodyHeight: snapshot.height,
                bottomLane,
                left: selectionRect.left,
                top: selectionRect.top,
                physicalTop: snapshot.scrollTop,
                maxPhysicalTop: Math.max(
                    0,
                    this.viewportModel.getPhysicalCanvasHeight(rowCount) - snapshot.height,
                ),
                writeOffsets: (left, top) => {
                    this.surfaceCoordinator.writeOffsets(left, top);
                    const actual = this.captureViewport();
                    this.viewportModel.update(actual);
                    return {
                        logicalLeft: actual.scrollLeft,
                        logicalTop: this.rowRenderer.getRenderedScrollTop(
                            this.viewportModel.getVerticalScrollState(rowCount),
                        ),
                        physicalTop: actual.scrollTop,
                    };
                },
            };
            // Do not interleave a new logical command before accepted metadata is delivered.
            // Held gestures still advance normally; a release finishes later in this same frame.
            if (datasourceFrame && this.selectionController?.hasReleasedGesture())
                releasedSelectionFrame = selectionFrame;
            else this.selectionController?.advance(selectionFrame, time);
            // A released fill gesture can accept a new row/view candidate in this frame.
            if (rowModel !== this.commandPipeline.getRowModel()) {
                rowModel = this.commandPipeline.getRowModel();
                rowCount = this.commandPipeline.getDisplayedRowCount();
                this.displayedRowCount = rowCount;
            }
            snapshot = this.captureViewport();
            this.viewportModel.update(snapshot);
        }
        const acceptedCommand = this.pendingCommandPresentation;
        const frameContext = this.renderContext;
        frameContext.rowModel = rowModel;
        frameContext.viewport = snapshot;
        frameContext.rowCount = rowCount;
        frameContext.headerRowHeight = this.committedMetrics?.headerRowHeight ?? 0;
        let rowStats: Readonly<RowRenderResult>;
        try {
            rowStats = this.renderPipeline.render(frameContext);
            this.commandPipeline.completePivotPresentation();
        } finally {
            frameContext.rowModel = null;
            frameContext.viewport = null;
        }
        const verticalScroll = this.renderPipeline.getVerticalScroll();
        const currentHeightHierarchy = remoteHeightView
            ? this.commandPipeline.getHierarchyView()
            : undefined;
        const heightDemandPending =
            currentHeightHierarchy instanceof RemoteHierarchyView
                ? this.rowHeightController!.needsRemoteHierarchyDemand(currentHeightHierarchy)
                : heightSource &&
                  this.rowHeightController!.needsSourceDemand(heightSource, rowCount);
        if (heightDemandPending) this.scheduleRender();
        const settling = this.pendingHeightVisibility;
        if (settling && settling.model === rowModel) {
            const geometry = this.viewportModel.getRowGeometry(rowCount);
            const status = settling.model.getRowStatus?.(settling.request.displayIndex!);
            const loaded = status === undefined || status === 'loaded';
            const demanded = heightDemandPending;
            if (loaded && !demanded && settling.geometry === geometry)
                this.pendingHeightVisibility = null;
            else {
                settling.geometry = geometry;
                if (loaded && !demanded) this.scheduleRender();
            }
        }
        const rowRange = this.renderPipeline.getRowRange();
        const columnRange = this.renderPipeline.getColumnRange();
        if (this.hierarchyScrollAnchor || this.commandPipeline.getHierarchyView())
            this.captureHierarchyScrollAnchor(rowModel, rowCount, verticalScroll);

        // DOM work is complete. Diagnostics/listener failures must not trigger DOM repair.
        if (this.presentationFailure === presentationFailureAtStart)
            this.presentationFailure = null;
        if (this.pendingCommandPresentation === acceptedCommand)
            this.pendingCommandPresentation = null;
        this.pendingHeightPresentation = false;
        this.framePresentationActive = false;
        let finalizationFailures: unknown[] | undefined;
        try {
            if (this.diagnostics) {
                const frameWrites = this.renderPipeline.getWrites();
                const diagnostics: GridRenderDiagnostics = {
                    frame: ++this.frame,
                    viewport: { ...snapshot },
                    rowRange: { ...rowRange },
                    columnRange: { ...columnRange },
                    dom: {
                        allocatedRows: this.rowPool.getRowCapacity(),
                        allocatedCells: this.rowPool.getAllocatedCellCount(),
                        allocatedHeaders: this.headerRenderer.getCapacity(),
                        activeRows: this.rowPool.getActiveRowCount(),
                        activeCells: this.rowPool.getActiveCellCount(),
                        activeHeaders: this.headerRenderer.getActiveCellCount(),
                        allocatedHeaderGroups: this.groupHeaderRenderer?.getCapacity() ?? 0,
                        activeHeaderGroups: this.groupHeaderRenderer?.getActiveCount() ?? 0,
                    },
                    writes: {
                        canvasHeight: frameWrites.canvasHeight,
                        headerOffset: frameWrites.headerOffset,
                        rowLayout: rowStats.rowLayoutWrites,
                        cellLayout: rowStats.cellLayoutWrites,
                        cellContent: rowStats.cellContentWrites,
                        headerBindings: frameWrites.headerBindings,
                    },
                    renderDurationMs: performance.now() - startedAt,
                    ...(this.rowContentController
                        ? {
                              rowContent: {
                                  ...this.rowContentController.getMetadataCounts(),
                                  sourceOrdinary:
                                      this.rowHeightController?.getSourceHeightCounts().ordinary ??
                                      0,
                                  sourceReserved:
                                      this.rowHeightController?.getSourceHeightCounts().reserved ??
                                      0,
                                  ownedReserved:
                                      this.rowHeightController?.getOwnedHeightReserveCount() ?? 0,
                              },
                          }
                        : undefined),
                };
                this.commandPipeline.runDomFocus(() => this.diagnostics?.onFrame(diagnostics));
            }
        } catch (cause) {
            finalizationFailures = [cause];
        }
        try {
            this.commandPipeline.completeDatasourcePresentation();
        } catch (cause) {
            (finalizationFailures ??= []).push(cause);
        }
        if (releasedSelectionFrame) {
            try {
                this.selectionController?.advance(releasedSelectionFrame, time);
            } catch (cause) {
                (finalizationFailures ??= []).push(cause);
            }
        }
        if (finalizationFailures?.length === 1) throw finalizationFailures[0];
        if (finalizationFailures)
            throw new AggregateError(finalizationFailures, 'Frame finalization failed');
        this.commandPipeline.emitValueErrors(rowStats.errors);
        for (const diagnostic of this.rowContentController?.takeDiagnostics() ?? [])
            this.commandPipeline.emitPresentationError(new Error(diagnostic), 'api');
        for (const diagnostic of this.detailContentController?.takeDiagnostics('detail') ?? [])
            this.commandPipeline.emitPresentationError(new Error(diagnostic), 'api');
    }

    private prepareContentMeasurements(
        metrics: Readonly<ContentMetricSnapshot>,
    ): { heights: PreparedRowHeights; key: string } | null {
        const controller = this.rowContentController;
        const measurements = controller?.getMeasurements();
        const heights = this.rowHeightController;
        if (!controller || !measurements || !heights || metrics.inlineWidth === 0) return null;
        let key: string | null = null;
        try {
            let pixels: PreparedRowHeights | null;
            let invalidation: { assertCanCommit(): void; accept(): void } | undefined;
            if (controller.needsMetricReset(metrics)) {
                key = `metrics:${metrics.externalRevision}`;
                if (key === this.measurementFailureKey) return null;
                invalidation = controller.prepareMetricReset(metrics);
                pixels = heights.prepareFullWidthMeasurementReset(controller.getMeasuredOwners());
            } else {
                const inputs = controller.captureMeasurements(metrics);
                if (!inputs.length) return null;
                key = JSON.stringify(
                    inputs.map((input) => [
                        input.key,
                        input.mount.generation,
                        input.geometryRevision,
                        input.measured,
                    ]),
                );
                if (key === this.measurementFailureKey) return null;
                pixels = heights.prepareMeasuredHeights(measurements, inputs);
            }
            if (!pixels) return null;
            let accepted = false;
            const assertCanCommit = (): void => {
                pixels.assertCanCommit?.();
                invalidation?.assertCanCommit();
            };
            const accept = (): void => {
                if (accepted) return;
                assertCanCommit();
                pixels.accept?.();
                invalidation?.accept();
                this.pendingHeightPresentation = true;
                this.measurementFailureKey = null;
                accepted = true;
            };
            return {
                key: key!,
                heights: {
                    ...pixels,
                    assertCanCommit,
                    accept,
                    commit: (height, preserveAnchor): void => {
                        accept();
                        pixels.commit(height, preserveAnchor);
                    },
                },
            };
        } catch (cause) {
            this.measurementFailureKey = key;
            throw new RowHeightPreparationError(cause);
        }
    }

    private prepareDetailMeasurements(
        metrics: Readonly<ContentMetricSnapshot>,
    ): { heights: PreparedRowHeights; key: string } | null {
        const controller = this.detailContentController,
            rows = this.detailRows;
        const measurements = controller?.getMeasurements();
        if (!controller || !measurements || !rows || metrics.inlineWidth === 0) return null;
        let key: string | null = null;
        try {
            let pixels: PreparedRowHeights | null;
            let invalidation: { assertCanCommit(): void; accept(): void } | undefined;
            if (controller.needsMetricReset(metrics)) {
                key = `detail:metrics:${metrics.externalRevision}`;
                if (key === this.measurementFailureKey) return null;
                invalidation = controller.prepareMetricReset(metrics);
                pixels = rows.prepareMeasurementReset(true);
            } else {
                const inputs = controller.captureMeasurements(metrics);
                if (!inputs.length) return null;
                key = `detail:${JSON.stringify(inputs.map((input) => [input.key, input.mount.generation, input.geometryRevision, input.measured]))}`;
                if (key === this.measurementFailureKey) return null;
                pixels = rows.prepareMeasuredHeights(
                    measurements,
                    inputs,
                    controller.getMeasurementCapacity(),
                );
            }
            if (!pixels) return null;
            let accepted = false;
            const assertCanCommit = (): void => {
                pixels.assertCanCommit?.();
                invalidation?.assertCanCommit();
            };
            const accept = (): void => {
                if (accepted) return;
                assertCanCommit();
                pixels.accept?.();
                invalidation?.accept();
                this.pendingHeightPresentation = true;
                this.measurementFailureKey = null;
                accepted = true;
            };
            return {
                key: key!,
                heights: {
                    ...pixels,
                    assertCanCommit,
                    accept,
                    commit: (height, preserveAnchor): void => {
                        accept();
                        pixels.commit(height, preserveAnchor);
                    },
                },
            };
        } catch (cause) {
            this.measurementFailureKey = key;
            throw new RowHeightPreparationError(cause);
        }
    }

    private prepareDetailContentRows():
        | ReadonlyMap<number, Readonly<FullWidthRowDescriptor<T>>>
        | undefined {
        const rows = this.detailRows?.getDetailRows(),
            controller = this.detailContentController;
        if (!rows || !controller) return undefined;
        if (this.detailContentProjection !== rows) {
            controller
                .prepareRows(
                    [...rows.values()],
                    this.commandPipeline.getRowProjectionStamp(),
                    DETAIL_DEMAND_CAPACITY,
                )
                .accept();
            this.detailContentProjection = rows;
        }
        return rows;
    }

    private captureViewport(): ViewportSnapshot {
        return this.surfaceCoordinator.getViewportSnapshot();
    }

    private restoreHierarchyScrollAnchor(
        model: OwnedRowModel<T>,
        rowCount: number,
        snapshot: ViewportSnapshot,
        topAtStart: number,
    ): ViewportSnapshot {
        const anchor = this.hierarchyScrollAnchor;
        if (
            !anchor ||
            model !== anchor.model ||
            !(model instanceof RemoteRowModel) ||
            !model.getHierarchyStore() ||
            (model.getMappingVersion() === anchor.mappingVersion &&
                this.viewportModel.getRowGeometry(rowCount).revision === anchor.geometryRevision) ||
            topAtStart !== anchor.physicalTop
        )
            return snapshot;
        const page = model.getPaginationState();
        if (
            page.enabled !== anchor.pagination.enabled ||
            page.page !== anchor.pagination.page ||
            page.pageSize !== anchor.pagination.pageSize
        )
            return snapshot;
        const index =
            model.resolveHierarchyAnchor(anchor.token) ??
            Math.min(anchor.displayIndex, Math.max(0, rowCount - 1));
        const geometry = this.viewportModel.getRowGeometry(rowCount);
        const slot = rowCount ? geometry.slotOfDataRank(index)! : 0;
        const start = rowCount ? geometry.offsetOf(slot) : 0;
        const end = rowCount ? start + geometry.heightOf(slot) : 0;
        const logical = rowCount
            ? Math.min(start + anchor.intraRow, Math.max(start, end - end * (Number.EPSILON / 2)))
            : 0;
        const physical = this.viewportModel.getPhysicalScrollTop(logical, rowCount);
        if (physical === snapshot.scrollTop) return snapshot;
        this.surfaceCoordinator.writeOffsets(snapshot.scrollLeft, physical);
        const next = this.captureViewport();
        this.viewportModel.update(next);
        return next;
    }

    private captureHierarchyScrollAnchor(
        model: OwnedRowModel<T>,
        rowCount: number,
        scroll: Readonly<VerticalScrollState>,
    ): void {
        if (!(model instanceof RemoteRowModel) || !model.getHierarchyStore() || !rowCount) {
            this.hierarchyScrollAnchor = null;
            return;
        }
        if (!this.calibration.isMeasurable) return;
        const geometry = this.viewportModel.getRowGeometry(rowCount);
        const slot = geometry.slotAt(scroll.logicalScrollTop) ?? geometry.slotCount - 1;
        const index = geometry.dataRankOf(slot);
        const mappingVersion = model.getMappingVersion();
        const physicalTop = this.surfaceCoordinator.getNativeOffsets().scrollTop;
        const previous = this.hierarchyScrollAnchor;
        const samePosition =
            previous?.model === model &&
            previous.displayIndex === index &&
            previous.mappingVersion === mappingVersion &&
            previous.geometryRevision === geometry.revision;
        if (samePosition && previous.physicalTop === physicalTop) return;
        const token = samePosition ? previous.token : model.captureHierarchyAnchor(index);
        this.hierarchyScrollAnchor = token
            ? Object.freeze({
                  model,
                  token,
                  displayIndex: index,
                  intraRow:
                      scroll.logicalScrollTop - geometry.offsetOf(geometry.slotOfDataRank(index)!),
                  physicalTop,
                  mappingVersion,
                  geometryRevision: geometry.revision,
                  pagination: model.getPaginationState(),
              })
            : null;
    }

    private captureColumnContext(
        hostSize?: Readonly<{ width: number; height: number }>,
    ): Readonly<ColumnLayoutContext> {
        return this.presentation.captureContext(hostSize);
    }

    private preparePresentation(
        candidate: Readonly<GridPresentationCandidate<T>>,
        heights?: PreparedRowHeights,
    ): import('./GridCommandContext').PreparedPresentationCommit<T> {
        const pivot = candidate.pivotView;
        const headerSchema = pivot?.kernel.schema.schemaRevision ?? '';
        const groups =
            headerSchema === this.headerSchema
                ? null
                : pivot
                  ? new ColumnGroupModel(
                        createPivotColumnGroups(pivot.kernel.schema),
                        pivot.kernel.schema.columns.map((column) => column.colId),
                    )
                  : this.sourceHeaderGroups;
        candidate = {
            ...candidate,
            spanRowReserve:
                candidate.spanRowReserve ??
                this.commandPipeline.getSpanProjection().retainedRowCapacity,
            // Without a schema change the probe must keep the live header's theme styles.
            headerRowCount: groups ? groups.getDepth() + 1 : undefined,
        };
        if (!candidate.pinnedRows && this.commandPipeline.getPinnedRowsSnapshot()) {
            const view = candidate.heightHierarchy ?? this.commandPipeline.getHierarchyView();
            const pinnedRows = this.commandPipeline.runDatasourceCallback(() =>
                this.commandPipeline.preparePinnedRowsPresentation(
                    view instanceof ClientHierarchy || view instanceof RemoteHierarchyView
                        ? view
                        : undefined,
                    candidate.retainPinnedHeights,
                ),
            );
            candidate = {
                ...candidate,
                pinnedRows,
                pinnedRowsIntent:
                    candidate.pinnedRowsIntent ??
                    (pinnedRows?.dataChanged ? 'command' : 'external'),
            };
        }
        if (
            !heights &&
            !candidate.spanRowReserve &&
            !this.commandPipeline.hasCellSpanDeclarations() &&
            this.presentation.canReuse(candidate)
        )
            return (): void => this.presentation.commitDataOnly(candidate);
        if (heights && !pivot && this.detailRows && !heights.detailOverlay) {
            const rows =
                candidate.heightHierarchy?.getSourceModel() ??
                candidate.heightRows ??
                candidate.heightSourceModel ??
                this.commandPipeline.getRowModel();
            heights = this.detailRows.prepare(
                heights,
                this.createDetailProjection(candidate, rows),
                { reset: candidate.detailHeightReset, repair: candidate.heightRepair },
                candidate.detailState,
                candidate.detailChange,
            );
        }
        const commit = this.presentation.prepare(candidate, heights);
        const clearsLimit =
            this.layoutLimit &&
            this.calibration.hostWidth === this.container.clientWidth &&
            this.calibration.hostHeight === this.container.clientHeight;
        const apply: import('./GridCommandContext').PreparedPresentationCommit<T> = (): void => {
            this.setHierarchyInputEnabled(
                Boolean(pivot || this.commandPipeline.getHierarchyView()),
            );
            if (groups) {
                this.headerSchema = headerSchema;
                this.headerRowCount = groups.getDepth() + 1;
                this.groupHeaderRenderer.setGroups(groups);
                this.headerRenderer.setHeaderRowCount(this.headerRowCount);
                this.renderPipeline?.setHeaderRowCount(this.headerRowCount);
                this.dom.gridContainer.classList.toggle(
                    'grid-grouped-headers',
                    this.headerRowCount > 1,
                );
                this.dom.gridContainer.style.setProperty(
                    '--next-grid-header-height',
                    `calc(var(--next-grid-header-row-height, 30px) * ${this.headerRowCount})`,
                );
            }
            if (clearsLimit) this.clearLayoutLimit();
            commit();
        };
        if (commit.rowGeometry) Object.assign(apply, { rowGeometry: commit.rowGeometry });
        if (commit.validateSpanCapacity)
            Object.assign(apply, { validateSpanCapacity: commit.validateSpanCapacity });
        if (commit.fullWidth) Object.assign(apply, { fullWidth: commit.fullWidth });
        if (commit.detailChange) Object.assign(apply, { detailChange: commit.detailChange });
        if (commit.pinnedRows) Object.assign(apply, { pinnedRows: commit.pinnedRows });
        if (commit.pinnedBudget) Object.assign(apply, { pinnedBudget: commit.pinnedBudget });
        return apply;
    }

    private clearLayoutLimit(): void {
        this.layoutLimit = null;
        this.dom.gridContainer.classList.remove('grid-layout-limited');
        this.dom.gridContainer.style.removeProperty('--next-grid-layout-width');
        this.dom.gridContainer.style.removeProperty('--next-grid-layout-height');
    }

    private getSourceHeightView(
        model: import('../model/RowModel').SourceRowModel<T>,
        heightValues?: ReadonlyMap<number, number>,
        fullWidthValues?: ReadonlyMap<number, boolean>,
    ): import('./GridSourceHeightController').SourceHeightView<T> {
        return {
            model,
            heightValues,
            fullWidthValues,
            knownRanks: isAsyncRowModel(model)
                ? function* (): IterableIterator<number> {
                      for (const sourceIndex of model.getLoadedSourceIndices()) {
                          const rank = model.getDisplayIndex(sourceIndex);
                          if (rank !== undefined) yield rank;
                      }
                  }
                : undefined,
            read: (
                rank,
            ): Readonly<import('../types/layout').DataRowHeightParams<T>> | undefined => {
                const data = model.getRow(rank);
                const sourceIndex = model.getSourceIndex(rank);
                if (data === undefined || sourceIndex === undefined) return undefined;
                return Object.freeze({
                    kind: 'data' as const,
                    data,
                    sourceIndex,
                    dataVersion: model.getDataVersion(),
                });
            },
        };
    }

    private prepareFullWidthRows(
        range: Readonly<IndexRange>,
    ): ReadonlyMap<number, Readonly<FullWidthRowDescriptor<T>>> | undefined {
        if (this.commandPipeline.getPivotView()) return undefined;
        const controller = this.rowContentController;
        const heights = this.rowHeightController;
        if (!controller || !heights) return undefined;
        const context = this.commandPipeline.getRowProjectionStamp();
        const hierarchy = this.commandPipeline.getHierarchyView();
        const projection = heights.getFullWidthVersion(hierarchy);
        const previous = this.fullWidthBinding;
        if (
            previous?.context === context &&
            previous.projection === projection &&
            previous.first === range.first &&
            previous.last === range.last
        )
            return controller.getRows();
        const epoch = this.commandPipeline.getIdentityModel().getDataEpoch();
        const descriptors: FullWidthRowDescriptor<T>[] = [];
        for (const [displayIndex, params] of heights.getFullWidthRows(range, hierarchy)) {
            const key = heights.getFullWidthKey(displayIndex);
            const nodeKey =
                'kind' in params.address && params.address.kind === 'node'
                    ? params.address.key
                    : undefined;
            if (
                nodeKey &&
                nodeKey.kind !== 'data' &&
                !(nodeKey.mode === 'tree' && nodeKey.kind === 'branch')
            )
                throw new Error('Full-width content requires a real hierarchy node');
            const address =
                nodeKey?.kind === 'data'
                    ? Object.freeze({ kind: 'node' as const, key: nodeKey })
                    : nodeKey?.mode === 'tree' && nodeKey.kind === 'branch'
                      ? Object.freeze({
                            kind: 'node' as const,
                            key: Object.freeze({ ...nodeKey, kind: 'branch' as const }),
                        })
                      : typeof key === 'string'
                        ? Object.freeze({ rowId: key })
                        : Object.freeze({
                              kind: 'source' as const,
                              sourceIndex: params.sourceIndex,
                              dataEpoch: epoch,
                          });
            const node = hierarchy?.getDisplayRow(displayIndex)?.node;
            const rowId = this.commandPipeline.getIdentityModel().isStable()
                ? node && (node.kind === 'leaf' || (node.kind === 'tree' && node.hasData))
                    ? node.rowId
                    : typeof key === 'string'
                      ? key
                      : undefined
                : undefined;
            descriptors.push({
                key: `${epoch}:${JSON.stringify(address)}`,
                address,
                params: Object.freeze({
                    ...params,
                    address: params.address,
                }),
                displayIndex,
                contentRevision: String(params.dataVersion),
                bindingContext: context,
                sourceEpoch: epoch,
                rowId,
            });
        }
        const prepared = controller.prepareRows(descriptors, context);
        prepared.assertCanCommit();
        prepared.accept();
        this.fullWidthBinding = { first: range.first, last: range.last, context, projection };
        return controller.getRows();
    }

    private cancelPresentationInteraction(): void {
        this.focusController?.beforePresentation();
        this.selectionController?.cancel();
        this.pinnedInput.cancel();
        this.columnMenuController?.cancel();
    }

    private updatePresentation(
        state: Readonly<
            Pick<LegacyGridState, 'pagination' | 'quickFilter' | 'filters'>
        > = this.commandPipeline.getState(),
    ): void {
        const rowModel = this.commandPipeline.getRowModel();
        const counts = this.commandPipeline.getHierarchyCounts();
        const pivotView = this.commandPipeline.getPivotView();
        const pivotCounts = pivotView?.getCounts();
        this.footerRenderer.render(
            state.pagination,
            pivotCounts?.bodyRows ?? counts?.visibleNodes ?? rowModel.getTotalRowCount(),
            this.columnModel.getLayoutSnapshot().pinBudgetExceeded,
            this.hasEstimatedCount(),
            this.committedMetrics?.pinnedRows?.recoveryVisible ?? false,
        );
        this.overlayRenderer.render(
            resolveOverlayState({
                sourceRowCount: pivotCounts
                    ? pivotCounts.sourceRows
                    : counts
                      ? counts.sourceRows
                      : rowModel.getSourceRowCount(),
                totalRowCount: pivotView
                    ? pivotView.getEligibleRowCountForOverlay()
                    : counts
                      ? counts.eligibleRows
                      : rowModel.getTotalRowCount(),
                rowCount: pivotCounts
                    ? pivotCounts.matchingRows === null
                        ? null
                        : Math.min(pivotCounts.matchingRows, pivotCounts.pageRows)
                    : counts
                      ? counts.eligibleRows === null
                          ? null
                          : Math.min(counts.eligibleRows, this.displayedRowCount)
                      : rowModel.getDisplayedRowCount(),
                ...this.getRemoteOverlayFlags(state),
            }),
        );
    }

    private hasEstimatedCount(): boolean {
        const rows = this.commandPipeline.getRowModel();
        return isAsyncRowModel(rows) && rows.getRowCountState().kind === 'estimated';
    }

    private getRemoteOverlayFlags(
        state: Readonly<Pick<LegacyGridState, 'quickFilter' | 'filters'>>,
    ): { filtered?: boolean; loading?: boolean; error?: boolean } {
        const data = this.commandPipeline.getDatasourceState();
        if (!data) return {};
        const empty = data.loadedRows === 0;
        const pivot = data.rowModelType === 'serverSide' ? data.pivotRequest : undefined;
        const error =
            data.rowModelType === 'viewport'
                ? Boolean(data.error)
                : data.blocks.some((block) => block.status === 'error') ||
                  pivot?.status === 'error';
        const emptyView = this.commandPipeline.getDisplayedRowCount() === 0;
        return {
            filtered: Boolean(state.quickFilter) || Object.keys(state.filters).length > 0,
            loading:
                empty &&
                !error &&
                ((emptyView && pivot?.status === 'pending') ||
                    (data.rowCount.count === 0 && data.rowCount.kind === 'estimated')),
            error: empty && (data.rowCount.count === 0 || emptyView) && error,
        };
    }

    private prepareAdvancedRowGeometry(
        candidate: Readonly<GridPresentationCandidate<T>>,
    ): PreparedRowHeights {
        if (candidate.pivotView) {
            const base = { geometry: candidate.pivotView.getRowGeometry(), commit: (): void => {} };
            if (!this.detailController) return base;
            const rows = candidate.heightRows ?? this.commandPipeline.getRowModel();
            const source = {
                ...candidate,
                pivotView: null,
                rowCount:
                    candidate.heightHierarchy?.getCounts().pageNodes ?? rows.getDisplayedRowCount(),
            };
            const projection = createDetailProjection({
                candidate: source,
                rows,
                acceptedRows: this.commandPipeline.getRowModel(),
                owner: this.getDetailOwner(rows, candidate.state),
                viewport: this.viewportModel,
                identity: () => candidate.heightIdentity ?? this.commandPipeline.getIdentityModel(),
                key: this.detailRowKey!,
                context: () => this.commandPipeline.getRowProjectionStamp(),
                fingerprint: () => this.getDetailFingerprint(),
            });
            const detail = candidate.detailState
                ? this.detailController.prepareRestore(
                      candidate.detailState,
                      (address) => projection.resolve(address)?.params,
                  )
                : this.detailController.prepareKnownState(
                      this.detailController.getState().expanded.filter((address) => {
                          const params = projection.resolve(address)?.params;
                          return params !== undefined && this.detailController!.isMaster(params);
                      }),
                  );
            return { ...base, detailChange: detail };
        }
        const base = this.prepareBaseRowGeometry(candidate);
        if (!this.detailRows) return base;
        const rows =
            candidate.heightHierarchy?.getSourceModel() ??
            candidate.heightRows ??
            candidate.heightSourceModel ??
            this.commandPipeline.getRowModel();
        const projection = this.createDetailProjection(candidate, rows);
        return this.detailRows.prepare(
            base,
            projection,
            { reset: candidate.detailHeightReset, repair: candidate.heightRepair },
            candidate.detailState,
            candidate.detailChange,
        );
    }

    private prepareBaseRowGeometry(
        candidate: Readonly<GridPresentationCandidate<T>>,
    ): PreparedRowHeights {
        const heights = this.rowHeightController!;
        if (candidate.heightDetailDemand) {
            const geometry = heights.getMeasurementGeometry(candidate.rowCount);
            if (geometry) return { geometry, commit: (): void => {} };
        }
        if (candidate.heightHierarchy instanceof RemoteHierarchyView)
            return heights.prepareRemoteHierarchy(
                candidate.heightHierarchy,
                candidate.heightRepair,
                candidate.heightHandles,
            );
        if (candidate.heightSourceModel) {
            const source = this.getSourceHeightView(
                candidate.heightSourceModel,
                candidate.heightValues,
                candidate.fullWidthValues,
            );
            return heights.prepareSource(
                candidate.heightSourceTransition
                    ? {
                          ...source,
                          transition: candidate.heightSourceTransition,
                          read: candidate.getHeightRow ?? ((): undefined => undefined),
                      }
                    : source,
                candidate.rowCount,
                candidate.heightDemand ?? false,
                candidate.heightReset,
            );
        }
        if (candidate.heightHierarchy) return heights.prepareHierarchy(candidate.heightHierarchy);
        const rows = candidate.heightRows ?? this.commandPipeline.getRowModel();
        if (candidate.heightRepair || candidate.heightUnchanged) {
            // Same projection stamp and count: keep the accepted geometry instead of re-reading rows.
            const repair = heights.prepareRepair(candidate.rowCount);
            if (repair) return repair;
        }
        return heights.prepare(
            candidate.rowCount,
            (index) => {
                const prepared = candidate.getHeightRow?.(index);
                if (prepared) return prepared;
                const data = rows.getRow(index),
                    sourceIndex = rows.getSourceIndex(index);
                if (data === undefined || sourceIndex === undefined)
                    throw new Error('Missing row for height evaluation');
                return Object.freeze({
                    kind: 'data',
                    data,
                    sourceIndex,
                    dataVersion: rows.getDataVersion(),
                });
            },
            candidate.heightIndices,
            candidate.heightValues,
            candidate.fullWidthValues,
            undefined,
            candidate.heightOwner ?? rows,
            candidate.heightReserveKeys,
        );
    }

    private getDetailOwner(rows: OwnedRowModel<T>, state: Readonly<LegacyGridState>): string {
        let owner = this.detailOwners!.get(rows);
        if (owner === undefined) {
            owner = ++this.detailOwnerSequence;
            this.detailOwners!.set(rows, owner);
        }
        return rows instanceof ClientSideRowModel
            ? String(owner)
            : `${owner}:${rows.getSourceIdentityRevision?.() ?? 0}:${JSON.stringify([state.sort, state.filters, state.quickFilter])}`;
    }

    private getDetailFingerprint(): string {
        return `${this.commandPipeline.getRowProjectionStamp()}:${this.commandPipeline.getRowModel().getDataVersion()}:${this.columnModel.getLayoutSnapshot().layoutVersion}`;
    }

    private createDetailProjection(
        candidate: Readonly<GridPresentationCandidate<T>>,
        rows: OwnedRowModel<T>,
    ): DetailProjection<T> {
        const projection = createDetailProjection({
            candidate,
            rows,
            acceptedRows: this.commandPipeline.getRowModel(),
            owner: this.getDetailOwner(rows, candidate.state),
            viewport: this.viewportModel,
            identity: () => this.commandPipeline.getIdentityModel(),
            key: this.detailRowKey!,
            context: () => this.commandPipeline.getRowProjectionStamp(),
            fingerprint: () => this.getDetailFingerprint(),
        });
        const previous = this.detailRows?.getGeometry();
        if (!previous || !previous.dataCount || candidate.heightDetailDemand) return projection;
        const top = this.viewportModel.getVerticalScrollState(
            previous.dataCount,
            previous,
        ).logicalScrollTop;
        const slot = previous.slotAt(top) ?? previous.slotCount - 1;
        const rank = previous.dataRankOf(slot);
        const hierarchy = this.commandPipeline.getHierarchyView();
        const node = hierarchy?.getDisplayedRowNode(rank);
        let nextRank: number | undefined;
        if (node && node.kind !== 'leaf' && !(node.kind === 'tree' && node.hasData)) {
            nextRank = candidate.heightHierarchy?.getNodeDisplayIndex(node.key);
        } else {
            const currentRows = this.commandPipeline.getRowModel();
            const sourceIndex = node?.sourceIndex ?? currentRows.getSourceIndex(rank);
            const data =
                node?.data ??
                (sourceIndex === undefined ? undefined : currentRows.getSourceRow(sourceIndex));
            if (sourceIndex !== undefined && data !== undefined) {
                const identity =
                    hierarchy?.getIdentity() ?? this.commandPipeline.getIdentityModel();
                const address = node
                    ? snapshotRealRowAddress({ kind: 'node', key: node.key })
                    : identity.isStable()
                      ? { rowId: identity.getRowId(sourceIndex, data)! }
                      : {
                            kind: 'source' as const,
                            sourceIndex,
                            dataEpoch: identity.getDataEpoch(),
                        };
                nextRank = projection.resolve(address)?.rank;
            }
        }
        let parent = node?.parent;
        while (nextRank === undefined && parent) {
            nextRank = candidate.heightHierarchy?.getNodeDisplayIndex(parent.key);
            const oldRank = hierarchy?.getNodeDisplayIndex(parent.key);
            parent = oldRank === undefined ? null : hierarchy?.getDisplayedRowNode(oldRank)?.parent;
        }
        return {
            ...projection,
            anchor:
                nextRank === undefined
                    ? null
                    : {
                          rank: nextRank,
                          detail:
                              previous instanceof DetailRowGeometry &&
                              previous.detailSlotOfDataRank(rank) === slot,
                          intra: Math.max(0, top - previous.offsetOf(slot)),
                      },
        };
    }

    setRowData(rowData: readonly T[]): void {
        this.commandPipeline.setRowData(rowData);
    }

    setDetailExpanded(
        row: Readonly<import('../types/layout').DisplayNodeOrRowAddress>,
        expanded: boolean,
    ): boolean {
        return this.changeDetailExpanded(row, expanded, 'api');
    }

    private changeDetailExpanded(
        row: Readonly<import('../types/layout').DisplayNodeOrRowAddress>,
        expanded: boolean,
        source: GridEventSource,
    ): boolean {
        this.commandPipeline.assertCanMutate();
        const details = this.detailController;
        if (!details) return false;
        return this.commandPipeline.applyDetailLayout(() => {
            const rows = this.commandPipeline.getRowModel();
            const hierarchy = this.commandPipeline.getHierarchyView();
            const counts = this.commandPipeline.getHierarchyCounts();
            const candidate: GridPresentationCandidate<T> = {
                state: this.stateModel.getCommittedState(),
                layout: this.columnModel.getLayoutSnapshot(),
                rowCount: counts?.pageNodes ?? rows.getDisplayedRowCount(),
                totalRowCount: counts?.visibleNodes ?? rows.getTotalRowCount(),
                sourceRowCount: counts ? counts.sourceRows : rows.getSourceRowCount(),
                eligibleRowCount: counts?.eligibleRows,
                heightRows: rows,
                heightDetailDemand: true,
                heightIdentity: hierarchy?.getIdentity() ?? this.commandPipeline.getIdentityModel(),
                heightHierarchy:
                    hierarchy instanceof RemoteHierarchyView
                        ? hierarchy
                        : (this.commandPipeline.getClientHierarchy() ?? undefined),
                heightSourceModel: rows instanceof ClientSideRowModel ? undefined : rows,
            };
            const projection = this.createDetailProjection(candidate, rows);
            if (!row || typeof row !== 'object' || Array.isArray(row))
                throw new Error('Invalid detail master address');
            const params =
                'displayIndex' in row && row.displayIndex !== undefined
                    ? projection.read(row.displayIndex)
                    : projection.resolve(snapshotRealRowAddress(row))?.params;
            if (!params) throw new Error('Unknown or unavailable detail master');
            const change = details.prepareExpansion(params, projection.address(params), expanded);
            if (!change) return null;
            const detailCandidate = { ...candidate, detailChange: change };
            const commit = this.preparePresentation(detailCandidate);
            const spans = this.commandPipeline.prepareFrameSpanChange({
                ...detailCandidate,
                rowGeometry: commit.rowGeometry,
            });
            spans?.assertCanCommit();
            if (spans) commit.validateSpanCapacity?.(spans.projection.retainedRowCapacity);
            return {
                change,
                presentation: {
                    ...detailCandidate,
                    commit,
                    preparedDetail: commit.detailChange,
                    pinnedRows: commit.pinnedRows,
                    pinnedBudget: commit.pinnedBudget,
                    spans,
                },
            };
        }, source);
    }

    getDetailState(): Readonly<import('../types/layout').DetailState> {
        this.assertActive();
        return this.detailController?.getState() ?? EMPTY_DETAIL_STATE;
    }

    setPinnedRows(region: PinnedRowRegion, rows: readonly Readonly<PinnedRow<T>>[]): void {
        this.commandPipeline.setPinnedRows(region, rows);
    }

    getPinnedRows(region: PinnedRowRegion): readonly Readonly<PinnedRow<T>>[] {
        this.assertActive();
        return this.commandPipeline.getPinnedRows(region);
    }

    clearPinnedRows(): void {
        this.commandPipeline.clearPinnedRows();
    }

    setPinnedTotals(options: false | Readonly<PinnedTotalsOptions>): void {
        this.commandPipeline.setPinnedTotals(options);
    }

    setFocusedRegionCell(
        address: PinnedRegionAddress,
        colId: string,
        options?: Readonly<FocusOptions>,
    ): boolean {
        return this.commandPipeline.setFocusedRegionCell(address, colId, options);
    }

    ensureRegionCellVisible(address: PinnedRegionAddress, colId: string): boolean {
        return this.commandPipeline.ensureRegionCellVisible(address, colId);
    }

    private commitPinnedRowsLayout(
        snapshot: Readonly<PinnedRowsSnapshot<T>>,
        metrics: Readonly<GridPresentationMetrics>,
    ): void {
        if (
            !this.pinnedRowsRenderer &&
            snapshot.top.rows.length + snapshot.bottom.rows.length > 0
        ) {
            this.pinnedRowsRenderer = new GridPinnedRowsRenderer(
                this.dom,
                this.columnModel,
                this.valueService,
                this.surfaceCoordinator,
                {
                    api: this,
                    ownership: this.rendererOwnership,
                    getIdentity: (): RowIdentityModel<T> => this.commandPipeline.getIdentityModel(),
                },
                this.viewportModel.getRowHeight(),
            );
            if (!this.pinnedHostObserved) {
                this.resizeObserver.observe(this.container);
                this.pinnedHostObserved = true;
            }
        }
        this.pinnedRowsRenderer?.commitClips({
            top: {
                rowCount: snapshot.top.rows.length,
                clipHeight: metrics.pinnedRows?.topClip ?? 0,
            },
            bottom: {
                rowCount: snapshot.bottom.rows.length,
                clipHeight: metrics.pinnedRows?.bottomClip ?? 0,
            },
        });
        this.pinnedInput.setSurfaces([
            this.dom.bodyPinnedStart,
            this.dom.bodyPinnedEnd,
            this.dom.headerPinnedStart,
            this.dom.headerPinnedEnd,
            ...(this.pinnedRowsRenderer?.getInputSurfaces() ?? []),
        ]);
    }

    private renderPinnedRows(
        columns: Readonly<IndexRange>,
    ): readonly Readonly<import('../rendering/RowRenderer').RowRenderResult>[] | undefined {
        const renderer = this.pinnedRowsRenderer;
        const snapshot = this.commandPipeline.getPinnedRowsSnapshot();
        if (!renderer || !snapshot) return undefined;
        const hierarchy = this.commandPipeline.getHierarchyView();
        const totalValue: import('../rendering/PinnedRowsRenderContext').PinnedRowsRenderContext<T>['totalValue'] =
            (row, colId, raw) => {
                if (row.kind === 'pivotTotal')
                    return this.commandPipeline
                        .getPivotView()
                        ?.getNodeCellValue(row.node, colId, raw);
                if (!hierarchy?.getPinnedTotalCellValue)
                    throw new Error('Pinned total owner is unavailable');
                return hierarchy.getPinnedTotalCellValue(row, colId, raw);
            };
        return renderer.render({
            top: {
                ...snapshot.top,
                region: 'top',
                clipHeight: this.committedMetrics?.pinnedRows?.topClip ?? 0,
                ariaRowOffset: this.headerRowCount,
                totalValue,
            },
            bottom: {
                ...snapshot.bottom,
                region: 'bottom',
                clipHeight: this.committedMetrics?.pinnedRows?.bottomClip ?? 0,
                ariaRowOffset:
                    this.headerRowCount + snapshot.top.rows.length + this.displayedRowCount,
                totalValue,
            },
            columns,
            overscan: this.viewportModel.getColumnOverscan(),
        });
    }

    resetRowHeights(addresses?: readonly import('../types/layout').RowHeightAddress[]): void {
        this.commandPipeline.assertCanMutate();
        if (addresses !== undefined && !Array.isArray(addresses))
            throw new Error('Height reset addresses must be an array');
        if (!this.rowHeightController || addresses?.length === 0) return;
        const pivot = this.commandPipeline.getPivotView();
        if (pivot && addresses === undefined) {
            this.resetPivotRowHeights(pivot);
            return;
        }
        const rows = this.commandPipeline.getRowModel();
        if (pivot) {
            if (!(rows instanceof ClientSideRowModel))
                throw new Error('Addressed height resets require an active client source');
            if (
                addresses?.some(
                    (address) =>
                        address && typeof address === 'object' && 'displayIndex' in address,
                )
            )
                throw new Error('A display index is ambiguous while pivot is active');
        }
        const hierarchy = this.commandPipeline.prepareHierarchyHeightReset(addresses);
        let accepted = false;
        try {
            const heightReset = hierarchy
                ? undefined
                : this.prepareFlatHeightReset(rows, addresses);
            const heightValues = heightReset?.heights;
            // A full reset replaces every height positionally; only partial resets need the key set.
            const heightIndices =
                heightValues === undefined || addresses === undefined
                    ? undefined
                    : new Set(heightValues.keys());
            const counts = hierarchy?.view.getCounts() ?? this.commandPipeline.getHierarchyCounts();
            const content = this.rowContentController;
            const measurements = content?.getMeasurements();
            const oldMeasurementRevision = this.commandPipeline.runDatasourceCallback(
                () =>
                    this.rowHeightController?.getMeasurementGeometry(
                        counts?.pageNodes ?? rows.getDisplayedRowCount(),
                    )?.revision,
            );
            const keys =
                addresses === undefined
                    ? undefined
                    : content?.keysForSources(
                          hierarchy?.sourceIndices ?? heightReset?.sourceIndices ?? new Set(),
                      );
            const invalidation =
                measurements && content
                    ? content.prepareMeasurementInvalidation(measurements, keys)
                    : undefined;
            const detailContent = this.detailContentController;
            const detailMeasurements = detailContent?.getMeasurements();
            const resetSources =
                hierarchy?.sourceIndices ?? heightReset?.sourceIndices ?? new Set<number>();
            const detailKeys =
                addresses === undefined ? undefined : detailContent?.keysForSources(resetSources);
            const detailInvalidation =
                detailContent && detailMeasurements
                    ? detailContent.prepareMeasurementInvalidation(detailMeasurements, detailKeys)
                    : undefined;
            const oldDetailRevision = this.detailRows?.getGeometry()?.revision;
            const detailHeightReset =
                addresses === undefined
                    ? true
                    : this.detailRows?.keysForSources(resetSources, detailKeys);
            if (pivot) {
                // Grouped heights belong to the retained hierarchy. Flat geometry is rebuilt
                // on source restoration, so only its measured reserves need invalidation here.
                const detail =
                    detailHeightReset !== true && detailHeightReset?.size
                        ? this.commandPipeline.runValueProcessing(() =>
                              this.detailRows?.prepareMeasurementReset(detailHeightReset),
                          )
                        : undefined;
                this.commandPipeline.runDatasourceCallback(() => {
                    detail?.assertCanCommit?.();
                    invalidation?.assertCanCommit();
                    detailInvalidation?.assertCanCommit();
                    hierarchy?.commit();
                    this.rowHeightController?.invalidateFullWidthReserves(heightReset?.reserveKeys);
                    detail?.accept?.();
                    invalidation?.accept();
                    detailInvalidation?.accept();
                });
                accepted = true;
                this.rowHeightResetVersion++;
                this.measurementFailureKey = null;
                return;
            }
            let contentChange: ReturnType<GridCommandPipeline<T>['prepareFullWidthHeightReset']>;
            const commit = this.commandPipeline.runValueProcessing(() =>
                this.preparePresentation({
                    state: this.stateModel.getCommittedState(),
                    layout: this.columnModel.getLayoutSnapshot(),
                    rowCount: counts?.pageNodes ?? rows.getDisplayedRowCount(),
                    totalRowCount: counts?.visibleNodes ?? rows.getTotalRowCount(),
                    sourceRowCount: counts ? counts.sourceRows : rows.getSourceRowCount(),
                    eligibleRowCount: counts?.eligibleRows,
                    heightHierarchy: hierarchy?.view,
                    heightHandles: hierarchy?.handles,
                    retainPinnedHeights: addresses !== undefined,
                    heightIndices,
                    heightValues,
                    fullWidthValues: heightReset?.fullWidth,
                    heightReserveKeys: heightReset?.reserveKeys,
                    detailHeightReset,
                    heightInvalidation:
                        content || detailContent
                            ? {
                                  assertCanCommit: (): void => {
                                      invalidation?.assertCanCommit();
                                      detailInvalidation?.assertCanCommit();
                                      contentChange?.assertCanCommit();
                                  },
                                  accept: (): void => {
                                      invalidation?.accept();
                                      detailInvalidation?.accept();
                                      const revision = this.commandPipeline.runDatasourceCallback(
                                          () =>
                                              this.rowHeightController?.getMeasurementGeometry(
                                                  counts?.pageNodes ?? rows.getDisplayedRowCount(),
                                              )?.revision,
                                      );
                                      if (
                                          measurements &&
                                          oldMeasurementRevision !== undefined &&
                                          revision !== undefined
                                      )
                                          measurements.rearm(oldMeasurementRevision, revision);
                                      if (invalidation) content?.rearmInvalidatedBindings(keys);
                                      const newDetailRevision =
                                          this.detailRows?.getGeometry()?.revision;
                                      if (
                                          detailMeasurements &&
                                          oldDetailRevision !== undefined &&
                                          newDetailRevision !== undefined
                                      )
                                          detailMeasurements.rearm(
                                              oldDetailRevision,
                                              newDetailRevision,
                                          );
                                      if (detailInvalidation)
                                          detailContent?.rearmInvalidatedBindings(detailKeys);
                                      this.measurementFailureKey = null;
                                      contentChange?.accept();
                                      contentChange?.emit();
                                  },
                              }
                            : undefined,
                    heightSourceModel: rows instanceof ClientSideRowModel ? undefined : rows,
                    heightDemand: true,
                    heightReset: addresses === undefined ? true : heightIndices,
                }),
            );
            if (commit.fullWidth)
                contentChange = this.commandPipeline.runValueProcessing(() =>
                    this.commandPipeline.prepareFullWidthHeightReset(
                        commit.fullWidth,
                        hierarchy?.view,
                        hierarchy?.filteredFullWidthSourceIndices,
                    ),
                );
            contentChange?.assertCanCommit();
            const rowCount = counts?.pageNodes ?? rows.getDisplayedRowCount();
            const layout = this.columnModel.getLayoutSnapshot();
            const spans = this.commandPipeline.prepareFrameSpanChange({
                layout,
                rowCount,
                heightHierarchy: hierarchy?.view,
                rowGeometry: commit.rowGeometry,
            });
            spans?.assertCanCommit();
            hierarchy?.commit();
            accepted = true;
            this.rowHeightResetVersion++;
            if (spans)
                this.commandPipeline.applyDetailLayout(() => ({
                    presentation: {
                        state: this.stateModel.getCommittedState(),
                        layout,
                        rowCount,
                        totalRowCount: counts?.visibleNodes ?? rows.getTotalRowCount(),
                        sourceRowCount: counts ? counts.sourceRows : rows.getSourceRowCount(),
                        spans,
                        commit,
                    },
                }));
            else commit();
        } catch (error) {
            if (accepted && !pivot) this.handlePresentationFailure(error, 'api');
            throw error;
        } finally {
            if (!accepted) hierarchy?.dispose();
            // Presentation recovery uses the existing frame/debt path; no data events or ack.
            if (accepted && !pivot) this.scheduleRender();
        }
    }

    private resetPivotRowHeights(view: PivotResultView): void {
        const geometry = this.commandPipeline.preparePivotRowGeometry(
            view,
            view.getRowGeometry().revision + 1,
        );
        if (!geometry) return;
        const counts = view.getCounts();
        const commit = this.commandPipeline.runValueProcessing(() =>
            this.preparePresentation(
                {
                    state: this.stateModel.getCommittedState(),
                    layout: this.columnModel.getLayoutSnapshot(),
                    rowCount: counts.pageRows,
                    totalRowCount: counts.bodyRows,
                    sourceRowCount: counts.sourceRows,
                    eligibleRowCount: view.getEligibleRowCountForOverlay(),
                    pivotView: view,
                },
                {
                    geometry,
                    accept: (): void => view.setPreparedGeometry(geometry),
                    commit: (): void => {},
                },
            ),
        );
        this.rowHeightResetVersion++;
        try {
            commit();
            this.commandPipeline.reconcilePinnedRegionFocus();
        } catch (error) {
            this.handlePresentationFailure(error, 'api');
            throw error;
        } finally {
            this.scheduleRender();
        }
    }

    private prepareFlatHeightReset(
        rows: OwnedRowModel<T>,
        addresses?: readonly import('../types/layout').RowHeightAddress[],
    ): import('./GridRowHeightController').PreparedHeightReset {
        const sourceSuspended = this.commandPipeline.getPivotView() !== null;
        const snapshot = this.commandPipeline.runValueProcessing(() => ({
            count: rows.getSourceRowCount(),
            version: rows.getDataVersion(),
            mapping: rows.getMappingVersion(),
        }));
        const indices =
            addresses === undefined
                ? rows instanceof ClientSideRowModel
                    ? (function* (): IterableIterator<number> {
                          for (let index = 0; index < snapshot.count; index++) yield index;
                      })()
                    : isAsyncRowModel(rows)
                      ? Array.from(rows.getLoadedSourceIndices())
                      : Array.from(this.rowHeightController!.getKnownSourceIndices(rows))
                : new Set(
                      addresses.map((address) => {
                          const sourceIndex =
                              this.commandPipeline.resolveHeightSourceAddress(address);
                          if (sourceIndex === undefined)
                              throw new Error('Unknown row for height reset');
                          return sourceIndex;
                      }),
                  );
        return this.commandPipeline.runValueProcessing(() => {
            const identity = this.commandPipeline.getIdentityModel();
            const values = this.rowHeightController!.prepareKnownReset(
                indices,
                (sourceIndex) => {
                    const data = rows.getSourceRow(sourceIndex);
                    // Internal only: callbacks receive the frozen copy built with their address.
                    return data === undefined
                        ? undefined
                        : {
                              kind: 'data' as const,
                              data,
                              sourceIndex,
                              dataVersion: snapshot.version,
                          };
                },
                (sourceIndex) => rows.getDisplayIndex(sourceIndex),
                (sourceIndex, rank, data) => {
                    if (identity.isStable()) {
                        const rowId = identity.getRowId(sourceIndex, data);
                        if (rowId === undefined) throw new Error('Missing height reset identity');
                        return Object.freeze({ rowId });
                    }
                    return sourceSuspended || rank === undefined
                        ? Object.freeze({
                              kind: 'source' as const,
                              sourceIndex,
                              dataEpoch: identity.getDataEpoch(),
                          })
                        : Object.freeze({ displayIndex: rank });
                },
            );
            if (
                rows !== this.commandPipeline.getRowModel() ||
                rows.getSourceRowCount() !== snapshot.count ||
                rows.getDataVersion() !== snapshot.version ||
                rows.getMappingVersion() !== snapshot.mapping
            )
                throw new Error('Stale source height reset context');
            return indices instanceof Set ? { ...values, sourceIndices: indices } : values;
        });
    }

    applyRowTransaction(
        transaction: Readonly<RowDataTransaction<T>>,
    ): Readonly<RowTransactionResult> {
        return this.commandPipeline.applyRowTransaction(transaction);
    }

    applyRowTransactionAsync(
        transaction: Readonly<RowDataTransaction<T>>,
    ): Promise<Readonly<AsyncRowTransactionResult>> {
        this.commandPipeline.assertCanMutate();
        if (!(this.commandPipeline.getRowModel() instanceof ClientSideRowModel))
            return Promise.reject(
                new Error('Async row transactions require an owned client row model'),
            );
        this.transactionQueue ??= new GridTransactionQueue<T>({
            getDataEpoch: (): string => this.commandPipeline.getIdentityModel().getDataEpoch(),
            runValueProcessing: <R>(work: () => R): R =>
                this.commandPipeline.runValueProcessing(work),
            apply: (commands): Readonly<RowTransactionResult> =>
                this.commandPipeline.applyRowTransactions(commands),
            scheduleMicrotask: (work): void => queueMicrotask(work),
        });
        return this.transactionQueue.enqueue(transaction);
    }

    flushAsyncTransactions(): Promise<Readonly<AsyncRowTransactionResult> | null> {
        this.commandPipeline.assertCanMutate();
        return this.transactionQueue?.flush() ?? Promise.resolve(null);
    }

    getClipboardText(options?: Readonly<ClipboardCopyOptions>): string | null {
        this.commandPipeline.assertCanMutate();
        return this.clipboardController?.getText(options) ?? null;
    }

    copyToClipboard(options?: Readonly<ClipboardCopyOptions>): Promise<string | null> {
        this.commandPipeline.assertCanMutate();
        return this.clipboardController?.copy(options) ?? Promise.resolve(null);
    }

    cutToClipboard(
        options?: Readonly<ClipboardCopyOptions>,
    ): Promise<Readonly<CellMutationResult> | null> {
        this.commandPipeline.assertCanMutate();
        return this.clipboardController?.cut(options) ?? Promise.resolve(null);
    }

    pasteFromText(text: string): Readonly<CellMutationResult> | null {
        this.commandPipeline.assertCanMutate();
        return this.clipboardController?.pasteText(text) ?? null;
    }

    pasteFromClipboard(): Promise<Readonly<CellMutationResult> | null> {
        this.commandPipeline.assertCanMutate();
        return this.clipboardController?.paste() ?? Promise.resolve(null);
    }

    deleteSelectedCells(): Readonly<CellMutationResult> | null {
        this.commandPipeline.assertCanMutate();
        return this.clipboardController?.delete() ?? null;
    }

    getHistoryState(): Readonly<HistoryState> {
        this.assertActive();
        return this.commandPipeline.getHistoryState();
    }

    canUndo(): boolean {
        return this.getHistoryState().undoCount > 0;
    }

    canRedo(): boolean {
        return this.getHistoryState().redoCount > 0;
    }

    undo(): Readonly<HistoryResult> {
        return this.commandPipeline.undo();
    }

    redo(): Readonly<HistoryResult> {
        return this.commandPipeline.redo();
    }

    clearHistory(): boolean {
        return this.commandPipeline.clearHistory();
    }

    fillCells(
        source: Readonly<FillRange>,
        target: Readonly<FillRange>,
    ): Readonly<CellMutationResult> | null {
        return this.commandPipeline.fillCells(source, target);
    }

    private handleFillKey(event: KeyboardEvent): boolean {
        if (
            event.defaultPrevented ||
            event.altKey ||
            event.shiftKey ||
            event.isComposing ||
            (!event.ctrlKey && !event.metaKey) ||
            event.target !== this.dom.gridRoot ||
            this.dom.gridRoot.ownerDocument.activeElement !== this.dom.gridRoot ||
            this.dom.gridRoot.ownerDocument.defaultView?.getSelection()?.isCollapsed === false
        )
            return false;
        const key = event.key.toLowerCase();
        if (key !== 'd' && key !== 'r') return false;
        if (this.commandPipeline.getFocusPosition()?.kind === 'region') return true;
        this.commandPipeline.fillSelectionFromKeyboard(key === 'd' ? 'down' : 'right');
        return true;
    }

    private handleHistoryKey(event: KeyboardEvent): boolean {
        if (
            event.defaultPrevented ||
            event.altKey ||
            event.isComposing ||
            (!event.ctrlKey && !event.metaKey) ||
            event.target !== this.dom.gridRoot ||
            this.dom.gridRoot.ownerDocument.activeElement !== this.dom.gridRoot ||
            this.dom.gridRoot.ownerDocument.defaultView?.getSelection()?.isCollapsed === false
        )
            return false;
        const key = event.key.toLowerCase();
        if (key === 'z' && !event.shiftKey) this.commandPipeline.undo('ui');
        else if ((key === 'z' && event.shiftKey) || (key === 'y' && !event.shiftKey))
            this.commandPipeline.redo('ui');
        else return false;
        return true;
    }

    applyCellChanges(
        changes: readonly Readonly<CellValueChange>[],
        options?: Readonly<CellMutationOptions>,
    ): Readonly<CellMutationResult> {
        return this.commandPipeline.applyCellChanges(changes, options);
    }

    startEditing(cell: Readonly<CellAddress>): boolean {
        return this.startCellEditing(cell, 'api');
    }

    private startCellEditing(cell: Readonly<CellAddress>, source: 'api' | 'ui'): boolean {
        return this.commandPipeline.startEditing(cell, source, true);
    }

    getEditSession(): Readonly<EditSession> | null {
        return this.commandPipeline.getEditSession();
    }

    commitEditing(newValue: unknown): Readonly<CellMutationResult> | null {
        return this.commandPipeline.commitEditing(newValue);
    }

    cancelEditing(): boolean {
        return this.commandPipeline.cancelEditing();
    }

    getFocusPosition(): Readonly<FocusPosition> {
        this.assertActive();
        return this.commandPipeline.getFocusPosition();
    }

    setCellSpans(spans: readonly Readonly<CellSpan>[]): void {
        this.commandPipeline.setCellSpans(spans);
    }

    getCellSpanState(): Readonly<CellSpanState> {
        this.assertActive();
        return this.commandPipeline.getCellSpanState();
    }

    getRowAddress(displayIndex: number): Readonly<RealRowAddress> | null {
        this.assertActive();
        return this.commandPipeline.getRowAddress(displayIndex);
    }

    setPivot(options: false | Readonly<PivotOptions>): void {
        this.commandPipeline.setPivot(options);
    }
    getPivotState(): Readonly<PivotState> {
        return this.commandPipeline.getPivotState();
    }
    setPivotColumnLimit(limit: number): boolean {
        return this.commandPipeline.setPivotColumnLimit(limit);
    }
    getDisplayedPivotNode(index: number): Readonly<PivotResultNode> | undefined {
        return this.commandPipeline.getDisplayedPivotNode(index);
    }
    getPivotCounts(): Readonly<PivotCounts> | null {
        return this.commandPipeline.getPivotCounts();
    }
    getServerPivotCounts(): Readonly<ServerPivotCounts> | null {
        return this.commandPipeline.getServerPivotCounts();
    }
    getPivotRequestState(): Readonly<PivotRequestState> {
        return this.commandPipeline.getPivotRequestState();
    }
    setPivotGroupExpanded(row: Readonly<PivotResultRowAddress>, expanded: boolean): boolean {
        return this.commandPipeline.setPivotGroupExpanded(row, expanded);
    }
    setFocusedPivotCell(
        cell: Readonly<PivotResultCellAddress> | null,
        options?: Readonly<FocusOptions>,
    ): boolean {
        return this.commandPipeline.setFocusedPivotCell(cell, options);
    }
    ensurePivotCellVisible(cell: Readonly<PivotResultCellAddress>): boolean {
        return this.commandPipeline.ensurePivotCellVisible(cell);
    }
    setPivotCellRange(
        anchor: Readonly<PivotResultCellAddress>,
        focus: Readonly<PivotResultCellAddress>,
        add = false,
    ): boolean {
        return this.commandPipeline.setPivotCellRange(anchor, focus, add);
    }

    getSelectionState(): Readonly<SelectionState | SelectionStateV3> {
        this.assertActive();
        return this.commandPipeline.getActiveSelectionState();
    }

    setRowSelected(row: Readonly<RowAddress>, selected: boolean): boolean {
        return this.commandPipeline.setRowSelected(row, selected);
    }

    isRowSelected(row: Readonly<RowAddress>): boolean {
        return this.commandPipeline.isRowSelected(row);
    }

    selectAllRows(scope?: 'filtered' | 'page' | 'all'): void {
        this.commandPipeline.selectAllRows(scope);
    }

    clearRowSelection(): void {
        this.commandPipeline.clearRowSelection();
    }

    applySelectionState(state: Readonly<SelectionState | SelectionStateV3>): void {
        if (state.version === 3) {
            this.commandPipeline.applyPivotSelectionState(state);
            return;
        }
        this.commandPipeline.applySelectionState(state);
    }

    setCellRange(
        anchor: Readonly<DisplayCellAddress>,
        focus: Readonly<DisplayCellAddress>,
        add = false,
    ): boolean {
        return this.commandPipeline.setCellRange(anchor, focus, add);
    }

    clearCellSelection(): void {
        this.commandPipeline.clearCellSelection();
    }

    clearSelection(): void {
        this.commandPipeline.clearSelection();
    }

    setFocusedCell(cell: Readonly<CellAddress> | null, options?: Readonly<FocusOptions>): boolean {
        return this.commandPipeline.setFocusedCell(cell, options);
    }

    setFocusedHeader(colId: string, options?: Readonly<FocusOptions>): boolean {
        return this.commandPipeline.setFocusedHeader(colId, options);
    }

    getDisplayedRowNode(index: number): Readonly<DisplayNode<T>> | undefined {
        this.assertActive();
        return this.commandPipeline.getDisplayedRowNode(index);
    }
    getGroupingState(): Readonly<HierarchyState> {
        this.assertActive();
        return this.commandPipeline.getGroupingState();
    }
    getHierarchyCounts(): Readonly<HierarchyCounts> | null {
        this.assertActive();
        return this.commandPipeline.getHierarchyCounts();
    }
    setRowGrouping(options: Readonly<RowGroupingOptions<T>> | false): void {
        this.commandPipeline.setRowGrouping(options);
    }
    setHierarchyOptions(options: Readonly<HierarchyOptions<T>> | false): void {
        this.commandPipeline.setHierarchyOptions(options);
    }
    setGroupExpanded(address: Readonly<DisplayNodeAddress>, expanded: boolean): boolean {
        return this.commandPipeline.setGroupExpanded(address, expanded);
    }
    expandAllGroups(): boolean {
        return this.commandPipeline.expandAllGroups();
    }
    collapseAllGroups(): boolean {
        return this.commandPipeline.collapseAllGroups();
    }
    setHierarchyMetadataLimit(limit: number): boolean {
        return this.commandPipeline.setHierarchyMetadataLimit(limit);
    }
    setFocusedDisplayCell(
        cell: Readonly<DisplayCellAddress> | null,
        options?: Readonly<FocusOptions>,
    ): boolean {
        return this.commandPipeline.setFocusedDisplayCell(cell, options);
    }
    ensureDisplayNodeVisible(
        address: Readonly<DisplayNodeAddress>,
        alignment?: ScrollAlignment,
    ): boolean {
        return this.commandPipeline.ensureDisplayNodeVisible(address, alignment);
    }

    private getCheckboxColumnId(): string | null {
        if (this.commandPipeline.getPivotView()) return null;
        const options = this.rowSelectionOptions;
        if (options === false || !options.showCheckbox) return null;
        if (options.checkboxPlacement === 'selectionColumn')
            return this.columnModel.getSelectionColumn()?.colId ?? null;
        const layout = this.columnModel.getLayoutSnapshot();
        return options.checkboxColId !== undefined
            ? this.columnModel.getColumnById(options.checkboxColId)?.isVisible
                ? options.checkboxColId
                : null
            : ([...layout.start.columns, ...layout.center.columns, ...layout.end.columns].find(
                  (column) => column.kind !== 'hierarchy',
              )?.colId ?? null);
    }

    private canFocus(position: NonNullable<FocusPosition>): boolean {
        if (position.kind === 'pivotResult')
            return (
                this.calibration.isMeasurable &&
                this.container.clientWidth > 0 &&
                this.dom.bodyViewport.clientHeight > 0 &&
                this.commandPipeline.getPivotView()?.getDisplayIndex(position.cell.row) !==
                    undefined &&
                getReachableLeafIds(this.columnModel.getLayoutSnapshot()).includes(
                    position.cell.column.colId,
                )
            );
        if (position.kind === 'region')
            return (
                this.calibration.isMeasurable &&
                this.container.clientWidth > 0 &&
                this.container.clientHeight > 0 &&
                this.commandPipeline.getPinnedRegionRank(position.row) !== undefined &&
                getReachableLeafIds(this.columnModel.getLayoutSnapshot()).includes(position.colId)
            );
        if (position.kind === 'fullWidth')
            return (
                this.calibration.isMeasurable &&
                this.container.clientWidth > 0 &&
                this.container.clientHeight > 0 &&
                this.dom.bodyViewport.clientHeight > 0 &&
                getReachableLeafIds(this.columnModel.getLayoutSnapshot()).length > 0 &&
                this.commandPipeline.getFullWidthDisplayIndex(position.row) !== undefined
            );
        return (
            this.calibration.isMeasurable &&
            this.container.clientWidth > 0 &&
            this.container.clientHeight > 0 &&
            (position.kind === 'cell'
                ? this.dom.bodyViewport.clientHeight > 0
                : (this.headerRowCount - 1) * (this.committedMetrics?.headerRowHeight ?? 0) <
                  this.container.clientHeight) &&
            (getReachableLeafIds(this.columnModel.getLayoutSnapshot()).includes(position.colId) ||
                (position.kind === 'cell' &&
                    this.spanIntersectsReachableSurface(position.displayIndex, position.colId)))
        );
    }

    private spanIntersectsReachableSurface(displayIndex: number, colId: string): boolean {
        const span = this.commandPipeline.getSpanProjection().getSpanForCell(displayIndex, colId);
        if (!span) return false;
        const partition = this.columnModel.getLayoutSnapshot()[span.partition];
        return (
            partition.clipWidth > 0 &&
            (span.partition === 'center' ||
                (span.logicalStart < partition.clipOffset + partition.clipWidth &&
                    span.logicalEnd > partition.clipOffset))
        );
    }

    private enterNavigationFocus(): void {
        const existing = this.commandPipeline.getFocusPosition();
        if (existing && this.canFocus(existing)) {
            if (existing.kind === 'region') {
                this.commandPipeline.setFocusedRegionCell(
                    existing.row,
                    existing.colId,
                    { focusDom: false },
                    'ui',
                );
                return;
            }
            if (existing.kind === 'fullWidth') {
                this.focusController.afterBind();
                return;
            }
            if (existing.kind === 'pivotResult') {
                this.commandPipeline.setFocusedPivotCell(existing.cell, { focusDom: false }, 'ui');
                return;
            }
            const accepted =
                existing.kind === 'header'
                    ? this.commandPipeline.setFocusedHeader(
                          existing.colId,
                          { focusDom: false },
                          'ui',
                      )
                    : this.commandPipeline.setFocusedCell(
                          { row: { displayIndex: existing.displayIndex }, colId: existing.colId },
                          { focusDom: false },
                          'ui',
                      );
            if (accepted) return;
        }
        const colId = getReachableLeafIds(this.columnModel.getLayoutSnapshot())[0];
        if (!colId) return;
        const count = this.commandPipeline.getDisplayedRowCount();
        const pivot = this.commandPipeline.getPivotView();
        if (pivot && count > 0) {
            this.commandPipeline.navigatePivot({ kind: 'cell', displayIndex: 0, colId }, false);
            return;
        }
        if (count === 0 || this.dom.bodyViewport.clientHeight === 0) {
            const regions = this.commandPipeline.getPinnedNavigationRegions();
            const row = regions?.top[0] ?? regions?.bottom[0];
            if (row)
                this.commandPipeline.setFocusedRegionCell(row, colId, { focusDom: false }, 'ui');
            else this.commandPipeline.setFocusedHeader(colId, { focusDom: false }, 'ui');
        } else if (this.getFullWidthFocusAddress(0))
            this.commandPipeline.setFocusedFullWidthRow(
                { displayIndex: 0 },
                { focusDom: false },
                'ui',
                colId,
            );
        else
            this.commandPipeline.setFocusedCell(
                { row: { displayIndex: 0 }, colId },
                { focusDom: false },
                'ui',
            );
    }

    private getBoundFocusTarget(position: NonNullable<FocusPosition>): HTMLElement | null {
        const pivot = this.commandPipeline.getPivotView();
        const pivotIndex =
            position.kind === 'pivotResult' ? pivot?.getDisplayIndex(position.cell.row) : undefined;
        const boundIndex =
            position.kind === 'pivotResult'
                ? pivotIndex
                : position.kind === 'cell'
                  ? position.displayIndex
                  : undefined;
        const boundColId =
            position.kind === 'pivotResult'
                ? position.cell.column.colId
                : position.kind !== 'fullWidth'
                  ? position.colId
                  : undefined;
        if (position.kind === 'pivotResult' && pivotIndex === undefined) return null;
        if (!this.calibration.isMeasurable || !this.commandPipeline.isFocusProjectionCurrent())
            return null;
        if (position.kind === 'fullWidth') {
            const index = this.commandPipeline.getFullWidthDisplayIndex(position.row);
            if (index === undefined) return null;
            const descriptor = this.rowContentController?.getRows().get(index);
            const host = this.rowRenderer.getActiveRows().get(index)?.contentHost;
            const address = descriptor?.address;
            const expected = position.row;
            const addressMatches =
                address?.kind === 'node'
                    ? expected.kind === 'node' && hierarchyNodeKeysEqual(address.key, expected.key)
                    : address?.kind === 'source'
                      ? expected.kind === 'source' &&
                        address.sourceIndex === expected.sourceIndex &&
                        address.dataEpoch === expected.dataEpoch
                      : address !== undefined &&
                        expected.kind === undefined &&
                        address.rowId === expected.rowId;
            if (
                !descriptor ||
                descriptor.bindingContext !== this.commandPipeline.getRowProjectionStamp() ||
                !addressMatches ||
                !host ||
                host.hidden
            )
                return null;
            const snapshot = this.captureViewport();
            this.viewportModel.update(snapshot);
            const vertical = this.viewportModel.getVerticalScrollState(this.displayedRowCount);
            const logical = this.rowRenderer.getRenderedScrollTop(vertical);
            const geometry = this.viewportModel.getRowGeometry(this.displayedRowCount);
            const slot = geometry.slotOfDataRank(index);
            return slot !== undefined &&
                geometry.offsetOf(slot) < logical + snapshot.height &&
                geometry.offsetOf(slot) + geometry.heightOf(slot) > logical
                ? host
                : null;
        }
        const target =
            position.kind === 'header'
                ? this.headerRenderer.getBoundHeaderInfo(position.colId)
                : position.kind === 'region'
                  ? this.getBoundRegionCellInfo(position)
                  : this.rowRenderer.getBoundCellInfo(boundIndex!, boundColId!);
        const layout = this.columnModel.getLayoutSnapshot();
        if (!target || target.layoutVersion !== layout.layoutVersion) return null;
        const snapshot = this.captureViewport();
        const partition = layout[target.surface];
        const center = target.surface === 'center';
        const canvasWidth = center
            ? this.surfaceCoordinator.getGeometry().centerCanvasWidth
            : partition.totalWidth;
        const left =
            this.direction === 'rtl' ? canvasWidth - target.left - target.width : target.left;
        const offset = center ? snapshot.scrollLeft : partition.clipOffset;
        const clip = center ? snapshot.width : partition.clipWidth;
        if (clip <= 0 || left >= offset + clip || left + target.width <= offset) return null;
        if (position.kind === 'header')
            return (this.headerRowCount - 1) * (this.committedMetrics?.headerRowHeight ?? 0) <
                this.calibration.hostHeight
                ? target.element
                : null;
        if (position.kind === 'region') return target.element;
        this.viewportModel.update(snapshot);
        const verticalScroll = this.viewportModel.getVerticalScrollState(this.displayedRowCount);
        const geometry = this.viewportModel.getRowGeometry(this.displayedRowCount);
        if (
            !pivot &&
            !this.rowRenderer.isBindingCurrent(
                this.commandPipeline.getRowModel(),
                boundIndex!,
                boundColId!,
                verticalScroll,
                geometry,
                this.commandPipeline.getHierarchyView(),
            )
        )
            return null;
        const logical = this.rowRenderer.getRenderedScrollTop(verticalScroll);
        const slot = geometry.slotOfDataRank(boundIndex!)!;
        const top = geometry.offsetOf(slot);
        const span = this.commandPipeline
            .getSpanProjection()
            .getSpanForCell(boundIndex!, boundColId!);
        const bounds = span
            ? spanRowBounds(span, geometry)
            : { start: top, size: geometry.heightOf(slot) };
        if (bounds.start >= logical + snapshot.height || bounds.start + bounds.size <= logical)
            return null;
        return target.element;
    }

    private getBoundRegionCellInfo(
        position: Readonly<RegionFocusPosition>,
    ): Readonly<import('../rendering/RowPool').CellSlot> | null {
        const rank = this.commandPipeline.getPinnedRegionRank(position.row);
        const snapshot = this.commandPipeline.getPinnedRowsSnapshot()?.[position.row.region];
        return rank === undefined || !snapshot
            ? null
            : (this.pinnedRowsRenderer?.boundCellInfo(
                  position.row.region,
                  rank,
                  position.colId,
                  snapshot.dataVersion,
                  snapshot.geometry,
              ) ?? null);
    }

    setFocusedFullWidthRow(
        row: Readonly<import('../types/layout').DisplayNodeOrRowAddress>,
        options: Readonly<FocusOptions> = {},
    ): boolean {
        return this.commandPipeline.setFocusedFullWidthRow(row, options);
    }

    private assertFullWidthSourceCell(
        index: number,
        classify: NonNullable<GridOptions<T>['getFullWidth']>,
        prepared?: Readonly<import('../types/layout').RealRowParams<T>>,
    ): void {
        if (prepared) {
            const value = classify(prepared);
            if (typeof value !== 'boolean') throw new Error('getFullWidth must return a boolean');
            if (value) throw new CellEligibilityError();
            return;
        }
        const rows = this.commandPipeline.getRowModel();
        const data = rows.getSourceRow(index);
        if (data === undefined) throw new Error('Cell operand row is unavailable');
        const identity = this.commandPipeline.getIdentityModel();
        const rowId = identity.isStable() ? identity.getRowId(index, data) : undefined;
        const key = this.commandPipeline.getHierarchyView()?.getSourceNodeKey(index);
        const value = classify(
            Object.freeze({
                kind: 'data',
                data,
                sourceIndex: index,
                dataVersion: rows.getDataVersion(),
                address: key
                    ? Object.freeze({ kind: 'node', key })
                    : rowId === undefined
                      ? Object.freeze({
                            kind: 'source',
                            sourceIndex: index,
                            dataEpoch: identity.getDataEpoch(),
                        })
                      : Object.freeze({ rowId }),
            }),
        );
        if (typeof value !== 'boolean') throw new Error('getFullWidth must return a boolean');
        if (value) throw new CellEligibilityError();
    }

    private getFullWidthFocusAddress(
        index: number,
    ): Readonly<import('../types/layout').RealRowAddress> | undefined {
        if (this.commandPipeline.getPivotView()) return undefined;
        if (!this.rowContentController) return undefined;
        const params = this.rowHeightController?.getCommandFullWidthRow(
            index,
            this.commandPipeline.getHierarchyView(),
        );
        if (!params) return undefined;
        if ('kind' in params.address && params.address.kind === 'node') {
            const key = params.address.key;
            if (key.kind === 'data') return Object.freeze({ kind: 'node', key });
            if (key.kind === 'branch' && key.mode === 'tree')
                return Object.freeze({
                    kind: 'node',
                    key: Object.freeze({ ...key, kind: 'branch' as const }),
                });
            return undefined;
        }
        if ('rowId' in params.address && params.address.rowId !== undefined)
            return Object.freeze({ rowId: params.address.rowId });
        return Object.freeze({
            kind: 'source',
            sourceIndex: params.sourceIndex,
            dataEpoch: this.commandPipeline.getIdentityModel().getDataEpoch(),
        });
    }

    ensureRowVisible(row: Readonly<RowAddress>, alignment: ScrollAlignment = 'nearest'): boolean {
        return this.commandPipeline.ensureRowVisible(row, alignment);
    }

    ensureColumnVisible(colId: string, alignment: ScrollAlignment = 'nearest'): boolean {
        return this.commandPipeline.ensureColumnVisible(colId, alignment);
    }

    ensureCellVisible(
        cell: Readonly<CellAddress>,
        alignment: ScrollAlignment = 'nearest',
    ): boolean {
        return this.commandPipeline.ensureCellVisible(cell, alignment);
    }

    private ensureVisibility(request: Readonly<VisibilityRequest>): boolean {
        const viewport = this.dom.bodyViewport;
        const width = viewport.clientWidth;
        const height = viewport.clientHeight;
        if (
            !this.calibration.isMeasurable ||
            this.container.clientWidth === 0 ||
            this.container.clientHeight === 0 ||
            (height === 0 && !request.header)
        )
            return false;
        if (
            !this.committedMetrics ||
            width !== this.committedMetrics.nativeWidth ||
            height !== this.committedMetrics.nativeHeight
        ) {
            // A real resize frame owns geometry calibration; do not reflow during ensure-only.
            this.scheduleRender();
            return false;
        }
        this.surfaceCoordinator.captureOffsets();
        const snapshot = this.captureViewport();
        const layout = this.columnModel.getLayoutSnapshot();
        const left =
            request.colId === undefined
                ? snapshot.scrollLeft
                : resolveColumnVisibility(
                      layout,
                      request.colId,
                      snapshot.scrollLeft,
                      request.alignment,
                      request.displayIndex === undefined
                          ? undefined
                          : this.commandPipeline
                                .getSpanProjection()
                                .getSpanForCell(request.displayIndex, request.colId),
                      !request.preserveVisibleSpan,
                  );
        if (left === null) return false;
        let top = snapshot.scrollTop;
        if (request.displayIndex !== undefined) {
            const rowCount = this.commandPipeline.getDisplayedRowCount();
            this.viewportModel.update(snapshot);
            const currentLogical =
                this.viewportModel.getVerticalScrollState(rowCount).logicalScrollTop;
            const logical = resolveRowVisibility(
                request.displayIndex,
                rowCount,
                this.viewportModel.getRowGeometry(rowCount),
                currentLogical,
                height,
                request.alignment,
                request.colId === undefined
                    ? undefined
                    : this.commandPipeline
                          .getSpanProjection()
                          .getSpanForCell(request.displayIndex, request.colId),
                request.preserveVisibleSpan,
            );
            if (logical === null) return false;
            if (logical !== currentLogical)
                top = this.viewportModel.getPhysicalScrollTop(logical, rowCount);
        }
        this.pinnedInput.cancel();
        if (left === snapshot.scrollLeft && top === snapshot.scrollTop) {
            this.retainHeightVisibility(request);
            return true;
        }
        this.columnResizeController.cancel();
        this.columnMenuController?.cancel();
        this.surfaceCoordinator.writeOffsets(left, top);
        this.retainHeightVisibility(request);
        this.scheduleRender();
        return true;
    }

    private retainHeightVisibility(request: Readonly<VisibilityRequest>): void {
        if (!this.rowHeightController || request.displayIndex === undefined) return;
        const model = this.commandPipeline.getRowModel();
        if (model instanceof ClientSideRowModel) return;
        const status = model.getRowStatus?.(request.displayIndex);
        const hierarchy = this.commandPipeline.getHierarchyView();
        if (
            (status !== undefined && status !== 'loaded') ||
            (hierarchy instanceof RemoteHierarchyView
                ? this.rowHeightController.needsRemoteHierarchyDemand(hierarchy)
                : this.rowHeightController.needsSourceDemand(
                      this.getSourceHeightView(model),
                      this.commandPipeline.getDisplayedRowCount(),
                  ))
        )
            this.pendingHeightVisibility = { request, model };
    }

    setRowSource(rowSource: RowSource<T>): void {
        this.commandPipeline.setRowSource(rowSource);
    }

    getDatasourceState(): Readonly<DatasourceState> | null {
        this.assertActive();
        return this.commandPipeline.getDatasourceState();
    }
    setRemoteDatasource(datasource: RemoteDatasource<T>): void {
        this.commandPipeline.setRemoteDatasource(datasource);
    }
    setViewportDatasource(datasource: ViewportDatasource<T>): void {
        this.commandPipeline.setViewportDatasource(datasource);
    }
    setDatasourceContext(context: unknown): void {
        this.commandPipeline.setDatasourceContext(context);
    }
    retryFailedRows(): void {
        this.commandPipeline.retryFailedRows();
    }

    refreshRows(): void {
        this.commandPipeline.refreshRows();
    }

    getState(): Readonly<GridState> {
        this.assertActive();
        return this.commandPipeline.getState();
    }

    applyState(state: Readonly<GridStatePatch>): void {
        this.commandPipeline.applyStatePatch(state, 'stateRestore');
    }

    getColumnState(): Readonly<ColumnState> {
        this.assertActive();
        return this.columnModel.getColumnState();
    }

    applyColumnState(state: Readonly<ColumnState>): void {
        this.commandPipeline.applyColumnState(state, 'stateRestore');
    }

    applyColumnStatePatch(patch: Readonly<ColumnStatePatch>): void {
        this.commandPipeline.applyColumnStatePatch(patch, 'api');
    }

    resetColumnState(): void {
        this.commandPipeline.resetColumnState('api');
    }

    setColumnWidth(colId: string, width: number): void {
        this.commandPipeline.setColumnWidth(colId, width, 'api');
    }
    setColumnVisibility(colId: string, isVisible: boolean): void {
        this.commandPipeline.setColumnVisibility(colId, isVisible, 'api');
    }
    moveColumn(colId: string, targetIndex: number): void {
        this.commandPipeline.moveColumn(colId, targetIndex, 'api');
    }
    setColumnPinned(colId: string, pinned: ColumnPin): void {
        this.commandPipeline.setColumnPinned(colId, pinned, 'api');
    }
    setColumnFlex(colId: string, flex: number | null): void {
        this.commandPipeline.setColumnFlex(colId, flex, 'api');
    }
    sizeColumnsToFit(colIds?: readonly string[]): void {
        this.commandPipeline.sizeColumnsToFit(colIds, 'api');
    }
    autoSizeColumns(colIds: readonly string[]): void {
        this.commandPipeline.autoSizeColumns(colIds, 'api');
    }

    getSortModel(): SortModel {
        return this.getState().sort;
    }

    setSortModel(model: SortModel): void {
        this.applyApiState({ version: 1, sort: model });
    }

    getFilterModel(): FilterModel {
        return this.getState().filters;
    }

    setFilterModel(model: FilterModel): void {
        this.applyApiState({ version: 1, filters: model });
    }

    setQuickFilter(value: string): void {
        this.applyApiState({ version: 1, quickFilter: value });
    }

    getPaginationState(): Readonly<PaginationState> {
        return this.getState().pagination;
    }

    setPaginationState(state: Readonly<PaginationState>): void {
        this.applyApiState({ version: 1, pagination: state });
    }

    addEventListener<K extends GridEventType>(type: K, listener: GridEventListener<K>): void {
        this.assertActive();
        this.eventService.addEventListener(type, listener);
    }

    removeEventListener<K extends GridEventType>(type: K, listener: GridEventListener<K>): void {
        this.assertActive();
        this.eventService.removeEventListener(type, listener);
    }

    destroy(): void {
        this.commandPipeline.assertCanDestroy();
        if (this.destroyed) return;
        this.destroyed = true;
        this.presentationFailure = null;
        this.pendingCommandPresentation = null;
        this.renderContext.rowModel = null;
        this.renderContext.viewport = null;
        this.hierarchyScrollAnchor = null;
        this.transactionQueue?.destroy();
        this.transactionQueue = null;
        this.clipboardController?.destroy();
        this.clipboardController = null;
        let editCleanupError: unknown;
        try {
            this.editController?.destroy();
        } catch (error) {
            editCleanupError = error;
        }
        this.editController = null;
        this.keyboardController.destroy();
        this.selectionController?.destroy();
        this.focusController.destroy();
        this.rowHover.destroy();
        this.dom.bodyViewport.removeEventListener('scroll', this.onScroll);
        this.setHierarchyInputEnabled(false);
        this.dom.gridRoot.removeEventListener('click', this.onDetailClick);
        this.dom.gridRoot.removeEventListener('keydown', this.onDetailEscape);
        this.headerInteractionController.destroy();
        this.footerInteractionController.destroy();
        this.columnResizeController.destroy();
        this.columnReorderController.destroy();
        this.columnMenuController?.destroy();
        this.resizeObserver.disconnect();
        if (this.rafId !== null)
            this.container.ownerDocument.defaultView?.cancelAnimationFrame(this.rafId);
        this.rafId = null;
        const rendererErrors = this.commandPipeline.runValueProcessing(() => [
            ...this.rowRenderer.destroy(),
            ...(this.pinnedRowsRenderer?.destroy() ?? []),
        ]);
        this.pinnedRowsRenderer = undefined;
        this.rendererOwnership = undefined;
        let rendererCleanupError: unknown;
        try {
            this.commandPipeline.emitValueErrors(rendererErrors);
        } catch (error) {
            rendererCleanupError = error;
        }
        this.eventService.destroy();
        this.commandPipeline.destroy();
        this.headerRenderer.destroy();
        this.groupHeaderRenderer?.destroy();
        this.sourceHeaderGroups.clearLayoutCache();
        this.footerRenderer.destroy();
        this.overlayRenderer.destroy();
        this.rowPool.destroy();
        this.pinnedInput.destroy();
        this.surfaceCoordinator.destroy();
        this.columnModel.destroy();
        this.presentation.destroy();
        this.rowHeightController?.destroy();
        this.rowHeightController = null;
        this.rowContentController?.destroy();
        this.rowContentController = null;
        this.pendingHeightPresentation = false;
        this.measurementFailureKey = null;
        this.fullWidthBinding = null;
        this.pendingHeightVisibility = null;
        this.layoutLimit = null;
        this.detailController?.destroy();
        this.detailController = null;
        this.detailRows?.destroy();
        this.detailRows = null;
        this.detailContentController?.destroy();
        this.detailContentController = null;
        this.detailContentProjection = null;
        this.detailOwners = null;
        this.detailRowKey = null;
        this.renderPipeline.destroy();
        this.diagnostics = undefined;
        this.columnMenuOptions = false;
        this.dom.gridContainer.remove();
        if (editCleanupError && rendererCleanupError)
            throw new AggregateError(
                [editCleanupError, rendererCleanupError],
                'Grid resource cleanup failed',
            );
        if (editCleanupError || rendererCleanupError)
            throw editCleanupError ?? rendererCleanupError;
    }

    private hasActiveContentColumn(id: string): boolean {
        return this.commandPipeline.getPivotView()
            ? this.columnModel.hasVisualColumn(id)
            : this.columnModel.hasColumn(id);
    }

    private isMenuAnchorVisible(id: string): boolean {
        if (this.destroyed || !this.calibration.isMeasurable) return false;
        const column = this.columnModel.getVisualColumnById(id);
        if (!column?.isVisible) return false;
        const layout = this.columnModel.getLayoutSnapshot();
        const partition =
            column.pinned === 'start'
                ? layout.start
                : column.pinned === 'end'
                  ? layout.end
                  : layout.center;
        const index = partition.columns.findIndex((item) => item.colId === id);
        if (index < 0) return false;
        const offset = column.pinned
            ? partition.clipOffset
            : this.surfaceCoordinator.getViewportSnapshot().scrollLeft;
        const width = column.pinned
            ? partition.clipWidth
            : this.surfaceCoordinator.getGeometry().centerWidth;
        const left = partition.offsets[index];
        return (
            width > 0 &&
            left < offset + width &&
            left + partition.columns[index].width > offset &&
            (this.headerRowCount - 1) * (this.committedMetrics?.headerRowHeight ?? 0) <
                this.calibration.hostHeight
        );
    }

    private getMenuEntries(id: string): readonly ColumnMenuEntry[] {
        const column = this.columnModel.getVisualColumnById(id);
        if (!column) throw new Error(`Unknown menu column "${id}"`);
        const columns = this.columnModel.getColumnState().columns;
        const authored = columns.find((item) => item.colId === id)!;
        const params = Object.freeze({ colId: id, name: column.name, column: authored, api: this });
        const entries: ColumnMenuEntry[] = createBuiltinMenuItems({
            colId: id,
            isClientSide: this.supportsProcessing(),
            isSortable: column.isSortable,
            isResizable: column.isResizable,
            isMovable: column.isMovable,
            columns,
            resizableCenterIds: this.columnModel
                .getLayoutSnapshot()
                .center.columns.filter((item) => item.isResizable)
                .map((item) => item.colId),
            sort: this.stateModel.getCommittedState().sort,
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
            this.columnMenuOptions === false ? undefined : this.columnMenuOptions.getItems;
        if (provider) {
            const custom = this.commandPipeline.runMenuProvider(() => {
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
                const sort = [...this.stateModel.getCommittedState().sort];
                const index = sort.findIndex((item) => item.colId === command.colId);
                if (command.direction === null) {
                    if (index >= 0) sort.splice(index, 1);
                } else {
                    const item = { colId: command.colId, direction: command.direction };
                    if (index >= 0) sort[index] = item;
                    else sort.push(item);
                }
                this.commandPipeline.applyStatePatch({ version: 1, sort }, 'ui');
                break;
            }
            case 'hide':
                this.commandPipeline.setColumnVisibility(command.colId, false, 'ui');
                break;
            case 'showAll':
                this.commandPipeline.applyColumnStatePatch(
                    {
                        version: 1,
                        columns: this.columnModel
                            .getColumnState()
                            .columns.map((column) => ({ colId: column.colId, isVisible: true })),
                    },
                    'ui',
                );
                break;
            case 'pin':
                this.commandPipeline.setColumnPinned(command.colId, command.pinned, 'ui');
                break;
            case 'autosize':
                this.commandPipeline.autoSizeColumns([command.colId], 'ui');
                break;
            case 'fit':
                this.commandPipeline.sizeColumnsToFit(command.colIds, 'ui');
                break;
            case 'reset':
                this.commandPipeline.resetColumnState('ui');
                break;
        }
    }

    private assertActive(): void {
        if (this.destroyed) {
            throw new Error('Cannot use a destroyed grid');
        }
    }

    private applyApiState(state: Readonly<GridStatePatch>): void {
        this.commandPipeline.applyStatePatch(state, 'api');
    }

    private assertStateCompatible(
        state: Readonly<LegacyGridState>,
        rowModel: OwnedRowModel<T>,
    ): void {
        assertFilterModelCompatible(this.columnModel, state.filters);
        for (const item of state.sort) {
            const column = this.columnModel.getVisualColumnById(item.colId);
            if (column && !column.isSortable) {
                throw new Error(`Column "${item.colId}" is not sortable`);
            }
        }
        if (rowModel instanceof ClientSideRowModel || isAsyncRowModel(rowModel)) return;
        const hasClientState =
            state.sort.length > 0 ||
            Object.keys(state.filters).length > 0 ||
            state.quickFilter.length > 0 ||
            state.pagination.enabled;
        if (hasClientState) {
            throw new Error('Sort, filter, quick filter, and pagination require rowData');
        }
    }

    private registerOptionListeners(options: GridOptions<T>): void {
        if (options.onCellSpansChanged)
            this.eventService.addEventListener('cellSpansChanged', options.onCellSpansChanged);
        if (options.onPivotChanged)
            this.eventService.addEventListener('pivotChanged', options.onPivotChanged);
        if (options.onPinnedRowsChanged)
            this.eventService.addEventListener('pinnedRowsChanged', options.onPinnedRowsChanged);
        if (options.onHierarchyChanged)
            this.eventService.addEventListener('hierarchyChanged', options.onHierarchyChanged);
        if (options.onDatasourceChanged)
            this.eventService.addEventListener('datasourceChanged', options.onDatasourceChanged);
        if (options.onSelectionChanged)
            this.eventService.addEventListener('selectionChanged', options.onSelectionChanged);
        if (options.onFocusChanged)
            this.eventService.addEventListener('focusChanged', options.onFocusChanged);
        if (options.onColumnStateChanged) {
            this.eventService.addEventListener('columnStateChanged', options.onColumnStateChanged);
        }
        if (options.onSortChanged) {
            this.eventService.addEventListener('sortChanged', options.onSortChanged);
        }
        if (options.onFilterChanged) {
            this.eventService.addEventListener('filterChanged', options.onFilterChanged);
        }
        if (options.onPaginationChanged) {
            this.eventService.addEventListener('paginationChanged', options.onPaginationChanged);
        }
        if (options.onStateChanged) {
            this.eventService.addEventListener('stateChanged', options.onStateChanged);
        }
        if (options.onModelUpdated) {
            this.eventService.addEventListener('modelUpdated', options.onModelUpdated);
        }
        if (options.onProcessingChanged) {
            this.eventService.addEventListener('processingChanged', options.onProcessingChanged);
        }
        if (options.onError) {
            this.eventService.addEventListener('error', options.onError);
        }
    }

    private supportsProcessing(): boolean {
        const rows = this.commandPipeline.getRowModel();
        return rows instanceof ClientSideRowModel || isAsyncRowModel(rows);
    }
}
