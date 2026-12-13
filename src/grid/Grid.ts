import {
    prepareInitialRestore,
    createRowIdentity,
    createCommandPipelineOptions,
    createColumnMenuOptions,
    createBodyMenuOptions,
    createFooterInteractionOptions,
    createColumnResizeOptions,
    createColumnReorderOptions,
    createPinnedInputOptions,
    createRowHeightOptions,
    createPresentationOptions,
    createFocusControllerOptions,
    createEditControllerOptions,
    createKeyboardControllerOptions,
    createSelectionControllerOptions,
    createRenderPipelineOptions,
    type GridBootstrapHost,
} from './GridBootstrap.ts';
import { GridFocusVisibility, type GridFocusVisibilityHost } from './GridFocusVisibility.ts';
import {
    RowHeightResetCommands,
    type RowHeightResetCommandsHost,
} from './commands/RowHeightResetCommands.ts';
import type { DetailCommands, DetailCommandsHost } from './commands/DetailCommands.ts';
import { SizingCommands, type SizingCommandsHost } from './commands/SizingCommands.ts';
import { ColumnMenuCommands, type ColumnMenuCommandsHost } from './commands/ColumnMenuCommands.ts';
import { GridFrameCoordinator, type GridFrameCoordinatorHost } from './GridFrameCoordinator.ts';
import type {
    FilterModel,
    GridApi,
    GridDensity,
    GridDiagnosticsOptions,
    GridEventListener,
    GridEventType,
    GridEventSource,
    GridOptions,
    GridReorderHandleMode,
    GridTheme,
    GridState,
    GridStatePatch,
    LegacyGridState,
    ColumnDef,
    ColumnDefinitionsUpdate,
    ColumnGroupDef,
    ColumnState,
    ColumnStatePatch,
    ColumnPin,
    ColumnMenuOptions,
    BodyMenuOptions,
    PaginationState,
    RowSource,
    SortModel,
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
    type VisibilityRequest,
} from './GridCommandPipeline.ts';
import { HeaderInteractionController } from './HeaderInteractionController.ts';
import { FooterInteractionController } from './FooterInteractionController.ts';
import { ColumnResizeController } from './ColumnResizeController.ts';
import { ColumnReorderController } from './ColumnReorderController.ts';
import { ColumnMenuController } from './ColumnMenuController';
import { BodyMenuController } from './BodyMenuController';
import { BodyMenuCommands, type BodyMenuCommandsHost } from './commands/BodyMenuCommands.ts';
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
import type {
    CellSpan,
    CellSpanState,
    PinnedRow,
    PinnedRowRegion,
    PinnedTotalsOptions,
    RealRowAddress,
} from '../types/layout';
import type { PinnedRegionAddress } from '../model/PinnedRegionAddress';
import { PinnedInputController } from './PinnedInputController';
import {
    normalizeGridOptions,
    normalizeReorderHandleMode,
    normalizeTheme,
} from './GridOptionsModel';
import { readRowHeightToken } from '../rendering/RowHeightToken';
import { GridStateModel } from './GridStateModel';
import { EMPTY_DETAIL_STATE } from './GridStateV5.ts';
import { missingGroupingModule } from './GroupingAbsence.ts';
import { HeaderRenderer } from '../rendering/HeaderRenderer';
import { OverlayRenderer } from '../rendering/OverlayRenderer.ts';
import { ClientSideRowModel, type OwnedRowModel } from '../model/RowModel';
import { isAsyncRowModel } from '../model/AsyncRowModel';
import type { RemoteRowModel } from '../model/RemoteRowModel';
import type { RemoteHierarchyAnchor } from '../data/remote/RemoteHierarchyStore';
import { createGridRowModel } from './GridRowModels';
import { RowIdentityModel, getRowKeyId } from '../model/RowIdentityModel';
import { RowPool } from '../rendering/RowPool';
import { RowRenderer } from '../rendering/RowRenderer';
import { ViewportModel } from '../rendering/ViewportModel';
import { RowHeightMeasurements } from '../rendering/RowHeightMeasurements';
import { GridRowHeightController } from './GridRowHeightController';
import {
    GridRowContentController,
    type FullWidthRowDescriptor,
} from './GridRowContentController.ts';
import type { GridDetailController } from './GridDetailController';
import type { GridDetailRowsController, DetailProjection } from './GridDetailRowsController';
import type { DataRowHeightParams } from '../types/layout';
import type { GridFeatures } from './modules/GridFeatures.ts';
import { GridFocusController } from './GridFocusController';
import { RowHoverController } from './RowHoverController';
import { GridEditController } from './GridEditController.ts';
import { GridTransactionQueue } from './GridTransactionQueue.ts';
import type { DataExportFormat, DataExportRequest, DataExportResultFor } from '../types/export.ts';
import {
    installGridModules,
    type GridBodyMenuContribution,
    type GridClipboardApi,
    type GridModuleApi,
    type GridModuleDefaults,
    type GridModuleInstance,
} from './modules/GridModules.ts';
import { GridText } from '../locale/GridText.ts';
import { createValueLabels } from '../locale/valueLabels.ts';
import { missingApiError, type ModuleApiMethod } from './modules/ModuleRequirements.ts';
import { missingPivotModule } from './PivotAbsence.ts';
import { GridKeyboardController } from './GridKeyboardController';
import { GridSelectionController } from './GridSelectionController';
import { GridValueError, ValueService } from '../model/ValueService';

const REORDER_HANDLE_HOVER_CLASS = 'grid-reorder-handle-hover';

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

/** Union of the narrow collaborator hosts, implemented once by the grid. */
type GridModuleHost<T extends object> = GridBootstrapHost<T> &
    GridFrameCoordinatorHost<T> &
    ColumnMenuCommandsHost<T> &
    BodyMenuCommandsHost<T> &
    DetailCommandsHost<T> &
    RowHeightResetCommandsHost<T> &
    SizingCommandsHost<T> &
    GridFocusVisibilityHost<T>;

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
    private sourceHeaderGroups: ColumnGroupModel;
    private columnGroupDefs: readonly ColumnGroupDef[] | undefined;
    /** Header schema of the source columns; `setColumnDefs` changes it to rebuild the groups. */
    private sourceHeaderSchema = '';
    private sourceHeaderRevision = 0;
    private headerSchema = '';
    private readonly footerRenderer: FooterRenderer;
    private readonly overlayRenderer: OverlayRenderer;
    private readonly headerInteractionController: HeaderInteractionController;
    private readonly footerInteractionController: FooterInteractionController;
    private readonly columnResizeController: ColumnResizeController;
    private readonly columnReorderController: ColumnReorderController;
    private readonly columnMenuController: ColumnMenuController | null;
    private columnMenuOptions: false | Readonly<ColumnMenuOptions<T>>;
    private readonly bodyMenuController: BodyMenuController | null;
    private bodyMenuOptions: false | Readonly<BodyMenuOptions<T>>;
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
    /** The clipboard module's API while the feature is on; null without it or after destroy. */
    private clipboardController: GridClipboardApi | null = null;
    /** Installed modules, defaults of the constructor first; fixed at construction. */
    private readonly modules: readonly GridModuleInstance<T>[];
    /** UI and ARIA texts, resolved from `localeText` at construction. */
    private readonly text: GridText;
    private readonly bodyMenuModules: readonly GridBodyMenuContribution[];
    private readonly moduleApi: Readonly<GridModuleApi>;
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

    private readonly moduleHost: GridModuleHost<T> = Grid.createModuleHost(this);
    private readonly frameCoordinator: GridFrameCoordinator<T> = new GridFrameCoordinator<T>(
        this.moduleHost,
    );
    private readonly columnMenuCommands: ColumnMenuCommands<T> = new ColumnMenuCommands<T>(
        this.moduleHost,
    );
    private readonly bodyMenuCommands: BodyMenuCommands<T> = new BodyMenuCommands<T>(
        this.moduleHost,
    );
    /** Detail commands while the detail feature is on; null without `detail`. */
    private readonly detailCommands: DetailCommands<T> | null;
    private readonly rowHeightResetCommands: RowHeightResetCommands<T> =
        new RowHeightResetCommands<T>(this.moduleHost);
    /** Row height, header row height and density of the live grid. */
    private readonly sizingCommands: SizingCommands<T>;
    private readonly focusVisibility: GridFocusVisibility<T> = new GridFocusVisibility<T>(
        this.moduleHost,
    );
    constructor(options: GridOptions<T>) {
        const normalized = normalizeGridOptions(options, readRowHeightToken);
        this.text = new GridText(options.localeText);
        // Modules validate their options here, before any DOM exists.
        this.modules = installGridModules(this, new.target as GridModuleDefaults, options, {
            text: this.text,
        });
        this.bodyMenuModules = Object.freeze(
            this.modules.flatMap((module) => (module.bodyMenu ? [module.bodyMenu] : [])),
        );
        this.moduleApi = Object.freeze(
            Object.assign({}, ...this.modules.map((module) => module.api ?? {})) as GridModuleApi,
        );
        const footerParts = Object.freeze(
            this.modules.flatMap((module) => (module.footer ? [module.footer] : [])),
        );
        const features: Readonly<GridFeatures> = Object.assign(
            {},
            ...this.modules.map((module) => module.features ?? {}),
        );
        // Module validation has already rejected an active option whose module is missing.
        const detailFeature = normalized.detail !== undefined ? features.detail : undefined;
        const fullWidthFeature =
            normalized.fullWidthRenderer !== undefined ? features.fullWidth : undefined;
        this.detailCommands = detailFeature
            ? new detailFeature.DetailCommands<T>(this.moduleHost)
            : null;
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
        this.bodyMenuOptions = normalized.bodyMenu;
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
            createValueLabels(this.text),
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
        this.columnGroupDefs = normalized.columnGroups;
        this.headerRowCount = groups.getDepth() + 1;
        const { initialState, configuredHierarchy, stagedConstructorRestore, hierarchy } =
            prepareInitialRestore(options, normalized, this.columnModel, detailEnabled);
        const calibration = Object.freeze({
            ...captureConstructionViewportMetrics(this.container, this.direction),
            minCenterWidth: this.minCenterWidth,
        });
        const restoredPivot = initialState?.pivot;
        if (restoredPivot?.enabled && !features.pivot) throw missingPivotModule();
        if (hierarchy.mode !== 'flat' && normalized.rowMode === 'client' && !features.grouping)
            throw missingGroupingModule();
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
            features.remote,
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
                ? features.grouping!.prepareTreeInput(normalized.rowData, {
                      treeData: hierarchy.treeData,
                      identity: normalized.rowIdentity,
                  })
                : undefined;
        if (tree) currentRowModel = tree.rowModel;
        const { identityModel, identityRequired, identityEager, createUUID } = createRowIdentity(
            this.container,
            normalized,
            currentRowModel,
        );
        this.registerOptionListeners(options);

        const promoteCenterRows = normalized.rowMode !== 'serverSide';
        this.dom = DomBuilder.build(
            this.container,
            normalized.getFullWidth !== undefined || normalized.detail !== undefined,
        );
        if (normalized.reorderHandle === 'hover')
            this.dom.gridContainer.classList.add(REORDER_HANDLE_HOVER_CLASS);
        this.sizingCommands = new SizingCommands<T>(this.moduleHost, {
            explicitRowHeight: options.rowHeight ?? null,
            headerRowHeight: normalized.headerRowHeight,
            density: normalized.density,
            theme: normalized.theme,
            rowHeight: normalized.rowHeight,
            bounds: normalized.rowHeightBounds,
            features:
                normalized.variableRowHeights !== false ||
                normalized.getFullWidth !== undefined ||
                normalized.detail !== undefined
                    ? {
                          variable: normalized.variableRowHeights !== false,
                          fullWidth: normalized.getFullWidth !== undefined,
                          fullWidthEstimate: normalized.fullWidthEstimate,
                          detailHeight:
                              normalized.detail === undefined
                                  ? null
                                  : (normalized.detail.estimatedHeight ?? 200),
                      }
                    : null,
        });
        if (normalized.density === 'compact')
            this.dom.gridContainer.classList.add('next-grid-density-compact');
        // An explicit header row height wins over the token and the density.
        if (normalized.headerRowHeight !== null)
            this.dom.gridContainer.style.setProperty(
                '--next-grid-header-row-height',
                `${normalized.headerRowHeight}px`,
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
            showCheckbox
                ? (): string | null => this.focusVisibility.getCheckboxColumnId()
                : undefined,
        );
        this.viewportModel = new ViewportModel(
            normalized.rowHeight,
            normalized.rowOverscan,
            normalized.columnOverscan,
        );

        // Cells get a content element up front when a column has a renderer; one added later
        // through `setColumnDefs` creates it in its cell.
        const hasCellRenderers = this.columnModel
            .getColumns()
            .some((column) => Boolean(column.cellRenderer));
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
            {
                api: this,
                ownership: this.rendererOwnership,
                getIdentity: (): RowIdentityModel<T> => this.commandPipeline.getIdentityModel(),
            },
            normalized.fullWidthRenderer && fullWidthFeature
                ? new fullWidthFeature.RowContentLifecycle(normalized.fullWidthRenderer, {
                      api: this,
                      text: this.text,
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
            normalized.detail && detailFeature
                ? new detailFeature.DetailContentLifecycle(
                      normalized.detail,
                      (): void => this.scheduleRender(),
                      this,
                      {
                          text: this.text,
                          attach: (slot, params, inner): void =>
                              this.detailContentController?.attach(slot, params, inner),
                          detach: (slot): void => this.detailContentController?.detach(slot),
                      },
                  )
                : undefined,
            promoteCenterRows,
            this.text,
            features.spans?.SpanCellBinding,
        );
        this.rowHover = new RowHoverController(this.dom.gridRoot, this.rowRenderer.getActiveRows());
        this.footerRenderer = new FooterRenderer(
            this.dom.footerWrapper,
            this.dom.footer,
            footerParts,
            this.text,
        );
        this.overlayRenderer = new OverlayRenderer(
            this.dom.overlayWrapper,
            this.dom.overlayNoRows,
            this.dom.overlayLoading,
            this.text,
        );
        this.commandPipeline = new GridCommandPipeline({
            ...createCommandPipelineOptions(
                this.moduleHost,
                normalized,
                restoredPivot,
                initialState,
                rowHeight,
                heightBounds,
                advancedRows,
                variableHeights,
                currentRowModel,
                (rowModel): void => {
                    currentRowModel = rowModel;
                },
                hierarchy,
                configuredHierarchy,
                tree,
                identityRequired,
                identityEager,
                identityModel,
                createUUID,
                detailEnabled,
                columnMeasurement,
                fullWidthClassifier,
                sourceInitialColumns,
                stagedConstructorRestore,
                initialSelection,
            ),
            pivot: features.pivot,
            remote: features.remote,
            grouping: features.grouping,
            spans: features.spans,
        });
        this.columnMenuController =
            normalized.columnMenu === false
                ? null
                : new ColumnMenuController(createColumnMenuOptions(this.moduleHost));
        this.headerRenderer = new HeaderRenderer(
            this.columnModel,
            this.dom.headerRow,
            this.headerRowCount,
            this.columnMenuController?.getId(),
            showCheckbox,
            this.text,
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
            ...createFooterInteractionOptions(this.moduleHost),
            onPartClick: (target): boolean => this.footerRenderer.handlePartClick(target),
        });
        this.columnResizeController = new ColumnResizeController(
            createColumnResizeOptions(this.moduleHost),
        );
        this.columnReorderController = new ColumnReorderController(
            createColumnReorderOptions(this.moduleHost),
        );

        this.onScroll = this.onScroll.bind(this);
        this.dom.bodyViewport.addEventListener('scroll', this.onScroll, { passive: true });

        this.pinnedInput = new PinnedInputController(createPinnedInputOptions(this.moduleHost));

        if (normalized.detail && detailFeature) {
            this.detailController = new detailFeature.GridDetailController(
                normalized.detail.isMaster,
            );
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
            this.detailRows = new detailFeature.GridDetailRowsController(
                this.detailController,
                new detailFeature.GridDetailGeometryController({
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
            this.rowHeightController = new GridRowHeightController(
                createRowHeightOptions(
                    this.moduleHost,
                    () => this.sizingCommands.getRowHeight(),
                    heightBounds,
                    variableHeights,
                    normalized,
                    heightIdGetter,
                    heightIdentity,
                ),
                features.remote?.GridRemoteHierarchyHeightController,
            );
        }
        const presentationOptions = createPresentationOptions(
            this.moduleHost,
            normalized,
            advancedRows,
            columnOverscan,
            detailEnabled,
        );
        this.presentation = new GridPresentationCoordinator<T>(
            presentationOptions
                ? {
                      ...presentationOptions,
                      ...(footerParts.length > 0 ? { footerParts } : {}),
                      text: this.text,
                  }
                : presentationOptions,
            calibration,
        );

        this.resizeObserver = new ResizeObserver(() => {
            // Initial/unchanged observer delivery is not a geometry change. The measured
            // presentation commit owns menu cancellation when dimensions actually change.
            this.scheduleRender();
        });
        this.resizeObserver.observe(this.dom.bodyViewport);
        if (advancedRows) this.resizeObserver.observe(this.container);

        this.focusController = new GridFocusController(
            createFocusControllerOptions(this.moduleHost, normalized, cellSelection, rowSelection),
        );
        this.bodyMenuController =
            normalized.bodyMenu === false
                ? null
                : new BodyMenuController(createBodyMenuOptions(this.moduleHost));
        this.ensureEditController();
        // Modules connect where the clipboard controller was created before it became a module,
        // so native listeners keep their registration order relative to the edit controller.
        const moduleServices = Object.freeze({
            commands: this.commandPipeline,
            columns: this.columnModel,
            values: this.valueService,
            document: this.container.ownerDocument,
            loaded: options.rowModelType !== undefined,
            container: this.container,
            root: this.dom.gridRoot,
            requestFrame: (): void => this.scheduleRender(),
        });
        for (const module of this.modules) module.connect?.(moduleServices);
        this.clipboardController =
            this.modules.find((module) => module.clipboard)?.clipboard ?? null;
        const historyEnabled = normalized.history !== false;
        const fillEnabled = normalized.fill !== false;
        this.keyboardController = new GridKeyboardController(
            createKeyboardControllerOptions(
                this.moduleHost,
                (): number => this.viewportModel.getRowHeight(),
                cellSelection,
                historyEnabled,
                fillEnabled,
                rowSelection,
            ),
        );
        this.selectionController =
            normalized.rowSelection === false && normalized.cellSelection === false
                ? null
                : new GridSelectionController(
                      createSelectionControllerOptions(
                          this.moduleHost,
                          normalized,
                          cellSelection,
                          rowSelection,
                      ),
                  );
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

        this.renderPipeline = new GridRenderPipeline(
            createRenderPipelineOptions(this.moduleHost, normalized),
        );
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
            this.frameCoordinator.renderFrame();
            this.initialized = true;
        } catch (error) {
            this.destroy();
            throw error;
        }
        this.sizingCommands.followTheme(this.sizingCommands.getTheme());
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
        this.bodyMenuController?.cancel();
        this.scheduleRender();
    };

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
        this.detailCommands?.changeDetailExpanded(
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
            this.detailCommands?.returnDetailFocus(index);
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
        if (
            !this.focusVisibility.getBoundFocusTarget({
                kind: 'cell',
                displayIndex: index,
                colId,
                rowId: null,
            })
        )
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
            let sizingNeedsFrame = false;
            // Successful deferred layouts reuse this frame. If one fails, queue the repair
            // after clearing the pending frame so calls from the rollback are not lost.
            try {
                try {
                    sizingNeedsFrame = this.sizingCommands.flushPending();
                } finally {
                    this.rafId = null;
                }
            } catch (error) {
                this.scheduleRender();
                if (!(error instanceof GridValueError)) throw error;
            }
            try {
                this.pinnedInput.advance(time);
                this.frameCoordinator.renderFrame(time);
            } catch (error) {
                // Value errors have already been delivered through the public error event.
                if (!(error instanceof GridValueError)) throw error;
            }
            if (
                sizingNeedsFrame ||
                this.pinnedInput.isActive() ||
                this.selectionController?.needsFrame()
            )
                this.scheduleRender();
        });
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

    setRowData(rowData: readonly T[]): void {
        this.commandPipeline.setRowData(rowData);
    }

    setDetailExpanded(
        row: Readonly<import('../types/layout').DisplayNodeOrRowAddress>,
        expanded: boolean,
    ): boolean {
        if (this.detailCommands) return this.detailCommands.setDetailExpanded(row, expanded);
        this.commandPipeline.assertCanMutate();
        return false;
    }

    getDetailState(): Readonly<import('../types/layout').DetailState> {
        if (this.detailCommands) return this.detailCommands.getDetailState();
        this.assertActive();
        return EMPTY_DETAIL_STATE;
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

    resetRowHeights(addresses?: readonly import('../types/layout').RowHeightAddress[]): void {
        return this.rowHeightResetCommands.resetRowHeights(addresses);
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
        return this.clipboardApi('getClipboardText')?.getText(options) ?? null;
    }

    /**
     * The clipboard API after the live-grid check: null while the feature is off, and an error
     * naming the module when the clipboard module is not installed.
     */
    private clipboardApi(method: ModuleApiMethod): GridClipboardApi | null {
        if (!this.modules.some((module) => module.moduleName === 'clipboard'))
            throw missingApiError(method);
        return this.clipboardController;
    }

    /** `clipboardApi` for the asynchronous methods, which reject instead of throwing. */
    private callClipboard<R>(
        method: ModuleApiMethod,
        run: (clipboard: GridClipboardApi) => Promise<R | null>,
    ): Promise<R | null> {
        this.commandPipeline.assertCanMutate();
        let clipboard: GridClipboardApi | null;
        try {
            clipboard = this.clipboardApi(method);
        } catch (error) {
            return Promise.reject(error);
        }
        return clipboard ? run(clipboard) : Promise.resolve(null);
    }

    exportData<F extends DataExportFormat>(
        request: Readonly<DataExportRequest & { readonly format: F }>,
    ): Promise<Readonly<DataExportResultFor<F>>> {
        return this.callModuleApi('exportData', request) as Promise<
            Readonly<DataExportResultFor<F>>
        >;
    }

    downloadExport<F extends DataExportFormat>(
        request: Readonly<DataExportRequest & { readonly format: F }>,
    ): Promise<Readonly<DataExportResultFor<F>>> {
        return this.callModuleApi('downloadExport', request) as Promise<
            Readonly<DataExportResultFor<F>>
        >;
    }

    /** A public method a module implements: a destroyed grid first, then the missing module. */
    private callModuleApi(
        method: 'exportData' | 'downloadExport',
        request: Readonly<DataExportRequest>,
    ): Promise<unknown> {
        if (this.destroyed) return Promise.reject(new Error('Cannot use a destroyed grid'));
        const implementation = this.moduleApi[method];
        if (!implementation) return Promise.reject(missingApiError(method));
        return implementation(request);
    }

    copyToClipboard(options?: Readonly<ClipboardCopyOptions>): Promise<string | null> {
        return this.callClipboard('copyToClipboard', (clipboard) => clipboard.copy(options));
    }

    cutToClipboard(
        options?: Readonly<ClipboardCopyOptions>,
    ): Promise<Readonly<CellMutationResult> | null> {
        return this.callClipboard('cutToClipboard', (clipboard) => clipboard.cut(options));
    }

    pasteFromText(text: string): Readonly<CellMutationResult> | null {
        this.commandPipeline.assertCanMutate();
        return this.clipboardApi('pasteFromText')?.pasteText(text) ?? null;
    }

    pasteFromClipboard(): Promise<Readonly<CellMutationResult> | null> {
        return this.callClipboard('pasteFromClipboard', (clipboard) => clipboard.paste());
    }

    deleteSelectedCells(): Readonly<CellMutationResult> | null {
        this.commandPipeline.assertCanMutate();
        return this.clipboardApi('deleteSelectedCells')?.delete() ?? null;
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

    getTheme(): GridTheme {
        this.assertActive();
        return this.sizingCommands.getTheme();
    }

    setTheme(theme: GridTheme): void {
        this.assertActive();
        this.sizingCommands.apply({ theme: normalizeTheme(theme), reread: false });
    }

    setRowHeight(height: number | null): void {
        this.assertActive();
        this.sizingCommands.apply({ rowHeight: height, reread: false });
    }

    getRowHeight(): number {
        this.assertActive();
        return this.sizingCommands.getRowHeight();
    }

    setHeaderRowHeight(height: number | null): void {
        this.assertActive();
        this.sizingCommands.apply({ headerRowHeight: height, reread: false });
    }

    getHeaderRowHeight(): number | null {
        this.assertActive();
        return this.sizingCommands.getHeaderRowHeight();
    }

    setDensity(density: GridDensity): void {
        this.assertActive();
        this.sizingCommands.apply({ density, reread: false });
    }

    getDensity(): GridDensity {
        this.assertActive();
        return this.sizingCommands.getDensity();
    }

    setReorderHandle(mode: GridReorderHandleMode): void {
        this.assertActive();
        this.dom.gridContainer.classList.toggle(
            REORDER_HANDLE_HOVER_CLASS,
            normalizeReorderHandleMode(mode) === 'hover',
        );
    }

    getReorderHandle(): GridReorderHandleMode {
        this.assertActive();
        return this.dom.gridContainer.classList.contains(REORDER_HANDLE_HOVER_CLASS)
            ? 'hover'
            : 'always';
    }

    refreshStyles(): void {
        this.assertActive();
        this.sizingCommands.apply({ reread: true });
    }

    isSizingPending(): boolean {
        this.assertActive();
        return this.sizingCommands.isPending();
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

    setFocusedFullWidthRow(
        row: Readonly<import('../types/layout').DisplayNodeOrRowAddress>,
        options: Readonly<FocusOptions> = {},
    ): boolean {
        return this.commandPipeline.setFocusedFullWidthRow(row, options);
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

    setColumnDefs(
        columnDefs: readonly ColumnDef<T>[],
        options: Readonly<ColumnDefinitionsUpdate<T>> = {},
    ): void {
        try {
            this.commandPipeline.setColumnDefs(columnDefs, options, 'api');
        } finally {
            // An event listener can throw after the definitions are committed; their editable
            // columns still need the controller.
            if (!this.destroyed) this.ensureEditController();
        }
    }

    /** The edit controller exists once a column is editable; a read-only grid has none. */
    private ensureEditController(): void {
        if (
            this.editController ||
            !this.columnModel
                .getColumns()
                .some((column) => column.kind !== 'selection' && column.isEditable !== false)
        )
            return;
        this.editController = new GridEditController(createEditControllerOptions(this.moduleHost));
        this.renderPipeline?.setEditController(this.editController);
    }

    /** Validates header groups for new source columns and installs them until discarded. */
    private stageColumnGroups(
        groups: readonly ColumnGroupDef[] | undefined,
        columnIds: readonly string[],
    ): { accept(): void; discard(): void } {
        const definitions = groups ?? this.columnGroupDefs;
        const model = new ColumnGroupModel(definitions, columnIds);
        const previous = {
            groups: this.sourceHeaderGroups,
            definitions: this.columnGroupDefs,
            schema: this.sourceHeaderSchema,
        };
        this.sourceHeaderGroups = model;
        this.columnGroupDefs = definitions;
        this.sourceHeaderSchema = `source:${++this.sourceHeaderRevision}`;
        return {
            accept: (): void => {},
            discard: (): void => {
                this.sourceHeaderGroups = previous.groups;
                this.columnGroupDefs = previous.definitions;
                this.sourceHeaderSchema = previous.schema;
            },
        };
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
        this.clipboardController = null;
        for (let index = this.modules.length - 1; index >= 0; index--)
            this.modules[index].destroy?.();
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
        this.bodyMenuController?.destroy();
        this.resizeObserver.disconnect();
        this.sizingCommands.destroy();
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
        this.bodyMenuOptions = false;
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

    /** One lazy view of grid-owned state and operations; each collaborator receives only its narrow host type. */
    private static createModuleHost<T extends object>(grid: Grid<T>): GridModuleHost<T> {
        return {
            get api(): Grid<T> {
                return grid;
            },
            stageColumnGroups(
                groups: readonly ColumnGroupDef[] | undefined,
                columnIds: readonly string[],
            ): { accept(): void; discard(): void } {
                return grid.stageColumnGroups(groups, columnIds);
            },
            assertActive(): void {
                return grid.assertActive();
            },
            get calibration(): Grid<T>['calibration'] {
                return grid.calibration;
            },
            get columnMenuController(): Grid<T>['columnMenuController'] {
                return grid.columnMenuController;
            },
            get columnMenuOptions(): Grid<T>['columnMenuOptions'] {
                return grid.columnMenuOptions;
            },
            get bodyMenuController(): Grid<T>['bodyMenuController'] {
                return grid.bodyMenuController;
            },
            get bodyMenuOptions(): Grid<T>['bodyMenuOptions'] {
                return grid.bodyMenuOptions;
            },
            get bodyMenuModules(): Grid<T>['bodyMenuModules'] {
                return grid.bodyMenuModules;
            },
            get columnModel(): Grid<T>['columnModel'] {
                return grid.columnModel;
            },
            get columnReorderController(): Grid<T>['columnReorderController'] {
                return grid.columnReorderController;
            },
            get columnResizeController(): Grid<T>['columnResizeController'] {
                return grid.columnResizeController;
            },
            get commandPipeline(): Grid<T>['commandPipeline'] {
                return grid.commandPipeline;
            },
            get committedMetrics(): Grid<T>['committedMetrics'] {
                return grid.committedMetrics;
            },
            get container(): Grid<T>['container'] {
                return grid.container;
            },
            createDetailProjection(
                candidate: Readonly<GridPresentationCandidate<T>>,
                rows: OwnedRowModel<T>,
            ): DetailProjection<T> {
                return grid.detailCommands!.createDetailProjection(candidate, rows);
            },
            createSourceDetailProjection(
                candidate: Readonly<GridPresentationCandidate<T>>,
                rows: OwnedRowModel<T>,
            ): DetailProjection<T> {
                return grid.detailCommands!.createSourceDetailProjection(candidate, rows);
            },
            get destroyed(): Grid<T>['destroyed'] {
                return grid.destroyed;
            },
            get detailContentController(): Grid<T>['detailContentController'] {
                return grid.detailContentController;
            },
            get detailContentProjection(): Grid<T>['detailContentProjection'] {
                return grid.detailContentProjection;
            },
            set detailContentProjection(value: Grid<T>['detailContentProjection']) {
                grid.detailContentProjection = value;
            },
            get detailController(): Grid<T>['detailController'] {
                return grid.detailController;
            },
            get detailOwners(): Grid<T>['detailOwners'] {
                return grid.detailOwners;
            },
            get detailOwnerSequence(): Grid<T>['detailOwnerSequence'] {
                return grid.detailOwnerSequence;
            },
            set detailOwnerSequence(value: Grid<T>['detailOwnerSequence']) {
                grid.detailOwnerSequence = value;
            },
            get detailRowKey(): Grid<T>['detailRowKey'] {
                return grid.detailRowKey;
            },
            get detailRows(): Grid<T>['detailRows'] {
                return grid.detailRows;
            },
            get diagnostics(): Grid<T>['diagnostics'] {
                return grid.diagnostics;
            },
            get direction(): Grid<T>['direction'] {
                return grid.direction;
            },
            get displayedRowCount(): Grid<T>['displayedRowCount'] {
                return grid.displayedRowCount;
            },
            set displayedRowCount(value: Grid<T>['displayedRowCount']) {
                grid.displayedRowCount = value;
            },
            get dom(): Grid<T>['dom'] {
                return grid.dom;
            },
            ensureVisibility(request: Readonly<VisibilityRequest>): boolean {
                return grid.focusVisibility.ensureVisibility(request);
            },
            get focusController(): Grid<T>['focusController'] {
                return grid.focusController;
            },
            get footerRenderer(): Grid<T>['footerRenderer'] {
                return grid.footerRenderer;
            },
            get frame(): Grid<T>['frame'] {
                return grid.frame;
            },
            set frame(value: Grid<T>['frame']) {
                grid.frame = value;
            },
            get frameCoordinator(): Grid<T>['frameCoordinator'] {
                return grid.frameCoordinator;
            },
            get framePresentationActive(): Grid<T>['framePresentationActive'] {
                return grid.framePresentationActive;
            },
            set framePresentationActive(value: Grid<T>['framePresentationActive']) {
                grid.framePresentationActive = value;
            },
            get fullWidthBinding(): Grid<T>['fullWidthBinding'] {
                return grid.fullWidthBinding;
            },
            set fullWidthBinding(value: Grid<T>['fullWidthBinding']) {
                grid.fullWidthBinding = value;
            },
            getDetailFingerprint(): string {
                return grid.detailCommands!.getDetailFingerprint();
            },
            get getPresentationInvalidationKey(): Grid<T>['getPresentationInvalidationKey'] {
                return grid.getPresentationInvalidationKey;
            },
            get groupHeaderRenderer(): Grid<T>['groupHeaderRenderer'] {
                return grid.groupHeaderRenderer;
            },
            get headerRenderer(): Grid<T>['headerRenderer'] {
                return grid.headerRenderer;
            },
            get headerRowCount(): Grid<T>['headerRowCount'] {
                return grid.headerRowCount;
            },
            set headerRowCount(value: Grid<T>['headerRowCount']) {
                grid.headerRowCount = value;
            },
            get headerSchema(): Grid<T>['headerSchema'] {
                return grid.headerSchema;
            },
            set headerSchema(value: Grid<T>['headerSchema']) {
                grid.headerSchema = value;
            },
            get hierarchyScrollAnchor(): Grid<T>['hierarchyScrollAnchor'] {
                return grid.hierarchyScrollAnchor;
            },
            set hierarchyScrollAnchor(value: Grid<T>['hierarchyScrollAnchor']) {
                grid.hierarchyScrollAnchor = value;
            },
            get initialized(): Grid<T>['initialized'] {
                return grid.initialized;
            },
            get layoutLimit(): Grid<T>['layoutLimit'] {
                return grid.layoutLimit;
            },
            set layoutLimit(value: Grid<T>['layoutLimit']) {
                grid.layoutLimit = value;
            },
            get measurementFailureKey(): Grid<T>['measurementFailureKey'] {
                return grid.measurementFailureKey;
            },
            set measurementFailureKey(value: Grid<T>['measurementFailureKey']) {
                grid.measurementFailureKey = value;
            },
            get overlayRenderer(): Grid<T>['overlayRenderer'] {
                return grid.overlayRenderer;
            },
            get pendingCommandPresentation(): Grid<T>['pendingCommandPresentation'] {
                return grid.pendingCommandPresentation;
            },
            set pendingCommandPresentation(value: Grid<T>['pendingCommandPresentation']) {
                grid.pendingCommandPresentation = value;
            },
            get pendingHeightPresentation(): Grid<T>['pendingHeightPresentation'] {
                return grid.pendingHeightPresentation;
            },
            set pendingHeightPresentation(value: Grid<T>['pendingHeightPresentation']) {
                grid.pendingHeightPresentation = value;
            },
            get pendingHeightVisibility(): Grid<T>['pendingHeightVisibility'] {
                return grid.pendingHeightVisibility;
            },
            set pendingHeightVisibility(value: Grid<T>['pendingHeightVisibility']) {
                grid.pendingHeightVisibility = value;
            },
            get pinnedHostObserved(): Grid<T>['pinnedHostObserved'] {
                return grid.pinnedHostObserved;
            },
            set pinnedHostObserved(value: Grid<T>['pinnedHostObserved']) {
                grid.pinnedHostObserved = value;
            },
            get pinnedInput(): Grid<T>['pinnedInput'] {
                return grid.pinnedInput;
            },
            get pinnedRowsRenderer(): Grid<T>['pinnedRowsRenderer'] {
                return grid.pinnedRowsRenderer;
            },
            set pinnedRowsRenderer(value: Grid<T>['pinnedRowsRenderer']) {
                grid.pinnedRowsRenderer = value;
            },
            get preferDetailMeasurement(): Grid<T>['preferDetailMeasurement'] {
                return grid.preferDetailMeasurement;
            },
            set preferDetailMeasurement(value: Grid<T>['preferDetailMeasurement']) {
                grid.preferDetailMeasurement = value;
            },
            get presentation(): Grid<T>['presentation'] {
                return grid.presentation;
            },
            get presentationFailure(): Grid<T>['presentationFailure'] {
                return grid.presentationFailure;
            },
            set presentationFailure(value: Grid<T>['presentationFailure']) {
                grid.presentationFailure = value;
            },
            get renderContext(): Grid<T>['renderContext'] {
                return grid.renderContext;
            },
            get rendererOwnership(): Grid<T>['rendererOwnership'] {
                return grid.rendererOwnership;
            },
            get renderPipeline(): Grid<T>['renderPipeline'] {
                return grid.renderPipeline;
            },
            get resizeObserver(): Grid<T>['resizeObserver'] {
                return grid.resizeObserver;
            },
            get rowContentController(): Grid<T>['rowContentController'] {
                return grid.rowContentController;
            },
            get rowHeightController(): Grid<T>['rowHeightController'] {
                return grid.rowHeightController;
            },
            get rowHeightResetVersion(): Grid<T>['rowHeightResetVersion'] {
                return grid.rowHeightResetVersion;
            },
            set rowHeightResetVersion(value: Grid<T>['rowHeightResetVersion']) {
                grid.rowHeightResetVersion = value;
            },
            resetRowHeights(
                addresses?: readonly import('../types/layout').RowHeightAddress[],
            ): void {
                return grid.resetRowHeights(addresses);
            },
            get rowPool(): Grid<T>['rowPool'] {
                return grid.rowPool;
            },
            get rowRenderer(): Grid<T>['rowRenderer'] {
                return grid.rowRenderer;
            },
            get rowSelectionOptions(): Grid<T>['rowSelectionOptions'] {
                return grid.rowSelectionOptions;
            },
            scheduleRender(): void {
                return grid.scheduleRender();
            },
            get selectionController(): Grid<T>['selectionController'] {
                return grid.selectionController;
            },
            setHierarchyInputEnabled(enabled: boolean): void {
                return grid.setHierarchyInputEnabled(enabled);
            },
            get sourceHeaderGroups(): Grid<T>['sourceHeaderGroups'] {
                return grid.sourceHeaderGroups;
            },
            get sourceHeaderSchema(): Grid<T>['sourceHeaderSchema'] {
                return grid.sourceHeaderSchema;
            },
            get stateModel(): Grid<T>['stateModel'] {
                return grid.stateModel;
            },
            supportsProcessing(): boolean {
                return grid.supportsProcessing();
            },
            get surfaceCoordinator(): Grid<T>['surfaceCoordinator'] {
                return grid.surfaceCoordinator;
            },
            get valueService(): Grid<T>['valueService'] {
                return grid.valueService;
            },
            get viewportModel(): Grid<T>['viewportModel'] {
                return grid.viewportModel;
            },
            applyUiState(state: Readonly<GridStatePatch>): void {
                return grid.applyUiState(state);
            },
            get cellSelectionEnabled(): Grid<T>['cellSelectionEnabled'] {
                return grid.cellSelectionEnabled;
            },
            get modules(): Grid<T>['modules'] {
                return grid.modules;
            },
            get text(): Grid<T>['text'] {
                return grid.text;
            },
            get columnMenuCommands(): Grid<T>['columnMenuCommands'] {
                return grid.columnMenuCommands;
            },
            get bodyMenuCommands(): Grid<T>['bodyMenuCommands'] {
                return grid.bodyMenuCommands;
            },
            get detailCommands(): Grid<T>['detailCommands'] {
                return grid.detailCommands;
            },
            get editController(): Grid<T>['editController'] {
                return grid.editController;
            },
            get eventService(): Grid<T>['eventService'] {
                return grid.eventService;
            },
            get focusVisibility(): Grid<T>['focusVisibility'] {
                return grid.focusVisibility;
            },
            getDetailState(): Readonly<import('../types/layout').DetailState> {
                return grid.getDetailState();
            },
            handleFillKey(event: KeyboardEvent): boolean {
                return grid.handleFillKey(event);
            },
            handleHistoryKey(event: KeyboardEvent): boolean {
                return grid.handleHistoryKey(event);
            },
            hasActiveContentColumn(id: string): boolean {
                return grid.hasActiveContentColumn(id);
            },
            get headerInteractionController(): Grid<T>['headerInteractionController'] {
                return grid.headerInteractionController;
            },
            get hierarchyInputEnabled(): Grid<T>['hierarchyInputEnabled'] {
                return grid.hierarchyInputEnabled;
            },
            isMenuAnchorVisible(id: string): boolean {
                return grid.isMenuAnchorVisible(id);
            },
            get minCenterWidth(): Grid<T>['minCenterWidth'] {
                return grid.minCenterWidth;
            },
            get onExternalScroll(): Grid<T>['onExternalScroll'] {
                return grid.onExternalScroll;
            },
            startCellEditing(cell: Readonly<CellAddress>, source: 'api' | 'ui'): boolean {
                return grid.startCellEditing(cell, source);
            },
            get transactionQueue(): Grid<T>['transactionQueue'] {
                return grid.transactionQueue;
            },
        };
    }
}
