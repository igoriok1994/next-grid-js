import type {
    DisplayCellAddress,
    HierarchyApi,
    HierarchyKeyValue,
    HierarchyOptions,
} from '../data/hierarchy/HierarchyTypes';
import type {
    DatasourceState,
    RemoteDataOptions,
    RemoteDatasource,
    ViewportDataOptions,
    ViewportDatasource,
} from '../data/remote/RemoteTypes';
import type {
    BaseColumnDef,
    ColumnDef,
    ColumnDefinitionsUpdate,
    ColumnGroupDef,
    ColumnMenuOptions,
    ColumnPin,
    ColumnState,
    ColumnStatePatch,
} from './columns';
import type { GridDiagnosticsOptions } from './diagnostics';
import type { BodyMenuOptions } from './menus';
import type {
    CellSpan,
    CellSpanState,
    DetailOptions,
    DetailState,
    DisplayNodeOrRowAddress,
    RealRowAddress,
} from './layout';
import type {
    PinnedRow,
    PinnedRowRegion,
    PinnedTotalsOptions,
    RegionRowAddress,
    RegionTotalAddress,
} from './layout';
import type { RowHeightBounds, RowHeightOptions, RealRowParams, FullWidthRenderer } from './layout';
import type {
    CellMutationOptions,
    CellMutationResult,
    CellValueChange,
    ClipboardCopyOptions,
    ClipboardOptions,
    EditSession,
    FillOptions,
    FillRange,
    HistoryOptions,
    HistoryResult,
    HistoryState,
} from './editing';
import type { GridEventListener, GridEventType } from './events';
import type {
    CellAddress,
    CellSelectionOptions,
    FocusOptions,
    FocusPosition,
    RowSelectionOptions,
    ScrollAlignment,
    SelectionState,
    SelectionStateV3,
} from './interaction';
import type {
    AsyncRowTransactionResult,
    RowAddress,
    RowDataTransaction,
    RowIdentityStrategy,
    RowSource,
    RowTransactionResult,
} from './rows';
import type { FilterModel, GridState, GridStatePatch, PaginationState, SortModel } from './state';
import type {
    PivotKeyParams,
    PivotOptions,
    PivotGroupColumnOptions,
    PivotValueFormatterParams,
    PivotState,
    PivotCounts,
    PivotRequestState,
    ServerPivotCounts,
    PivotResultNode,
    PivotResultRowAddress,
    PivotResultCellAddress,
} from './pivot';
import type { AggregateDefinition } from '../data/hierarchy/HierarchyTypes';

type NoRowIdentity = { getRowId?: never; rowKey?: never; generateRowId?: never };

/** The color theme. `auto` follows theme classes on ancestors, then the OS preference. */
export type GridTheme = 'auto' | 'light' | 'dark';

/** Row, header and control sizes. `compact` is smaller; an explicit `rowHeight` still wins. */
export type GridDensity = 'default' | 'compact';

/** Visibility of the column reorder handle on fine pointers that support hover. */
export type GridReorderHandleMode = 'always' | 'hover';

export interface GridApi<T extends object = Record<string, unknown>> extends HierarchyApi<T> {
    setCellSpans(spans: readonly Readonly<CellSpan>[]): void;
    getCellSpanState(): Readonly<CellSpanState>;
    getRowAddress(displayIndex: number): Readonly<RealRowAddress> | null;
    setPivot(options: false | Readonly<PivotOptions>): void;
    getPivotState(): Readonly<PivotState>;
    setPivotColumnLimit(limit: number): boolean;
    getDisplayedPivotNode(index: number): Readonly<PivotResultNode> | undefined;
    getPivotCounts(): Readonly<PivotCounts> | null;
    getServerPivotCounts(): Readonly<ServerPivotCounts> | null;
    getPivotRequestState(): Readonly<PivotRequestState>;
    setPivotGroupExpanded(row: Readonly<PivotResultRowAddress>, expanded: boolean): boolean;
    setFocusedPivotCell(
        cell: Readonly<PivotResultCellAddress> | null,
        options?: Readonly<FocusOptions>,
    ): boolean;
    ensurePivotCellVisible(cell: Readonly<PivotResultCellAddress>): boolean;
    setPivotCellRange(
        anchor: Readonly<PivotResultCellAddress>,
        focus: Readonly<PivotResultCellAddress>,
        add?: boolean,
    ): boolean;
    setPinnedRows(region: PinnedRowRegion, rows: readonly Readonly<PinnedRow<T>>[]): void;
    getPinnedRows(region: PinnedRowRegion): readonly Readonly<PinnedRow<T>>[];
    clearPinnedRows(): void;
    setPinnedTotals(options: false | Readonly<PinnedTotalsOptions>): void;
    setFocusedRegionCell(
        address: Readonly<RegionRowAddress | RegionTotalAddress>,
        colId: string,
        options?: Readonly<FocusOptions>,
    ): boolean;
    ensureRegionCellVisible(
        address: Readonly<RegionRowAddress | RegionTotalAddress>,
        colId: string,
    ): boolean;
    resetRowHeights(addresses?: readonly import('./layout').RowHeightAddress[]): void;
    setDetailExpanded(row: Readonly<DisplayNodeOrRowAddress>, expanded: boolean): boolean;
    getDetailState(): Readonly<DetailState>;
    getDatasourceState(): Readonly<DatasourceState> | null;
    setRemoteDatasource(datasource: RemoteDatasource<T>): void;
    setViewportDatasource(datasource: ViewportDatasource<T>): void;
    setDatasourceContext(context: unknown): void;
    retryFailedRows(): void;
    startEditing(cell: Readonly<CellAddress>): boolean;
    getEditSession(): Readonly<EditSession> | null;
    commitEditing(newValue: unknown): Readonly<CellMutationResult> | null;
    cancelEditing(): boolean;
    getSelectionState(): Readonly<SelectionState | SelectionStateV3>;
    applySelectionState(state: Readonly<SelectionState | SelectionStateV3>): void;
    setRowSelected(row: Readonly<RowAddress>, selected: boolean): boolean;
    isRowSelected(row: Readonly<RowAddress>): boolean;
    selectAllRows(scope?: 'filtered' | 'page' | 'all'): void;
    clearRowSelection(): void;
    setCellRange(
        anchor: Readonly<DisplayCellAddress>,
        focus: Readonly<DisplayCellAddress>,
        add?: boolean,
    ): boolean;
    clearCellSelection(): void;
    clearSelection(): void;
    getFocusPosition(): Readonly<FocusPosition>;
    setFocusedCell(cell: Readonly<CellAddress> | null, options?: Readonly<FocusOptions>): boolean;
    setFocusedFullWidthRow(
        row: Readonly<import('./layout').DisplayNodeOrRowAddress>,
        options?: Readonly<FocusOptions>,
    ): boolean;
    setFocusedHeader(colId: string, options?: Readonly<FocusOptions>): boolean;
    ensureRowVisible(row: Readonly<RowAddress>, alignment?: ScrollAlignment): boolean;
    ensureColumnVisible(colId: string, alignment?: ScrollAlignment): boolean;
    ensureCellVisible(cell: Readonly<CellAddress>, alignment?: ScrollAlignment): boolean;
    setRowData(rowData: readonly T[]): void;
    applyRowTransaction(
        transaction: Readonly<RowDataTransaction<T>>,
    ): Readonly<RowTransactionResult>;
    applyRowTransactionAsync(
        transaction: Readonly<RowDataTransaction<T>>,
    ): Promise<Readonly<AsyncRowTransactionResult>>;
    flushAsyncTransactions(): Promise<Readonly<AsyncRowTransactionResult> | null>;
    getClipboardText(options?: Readonly<ClipboardCopyOptions>): string | null;
    copyToClipboard(options?: Readonly<ClipboardCopyOptions>): Promise<string | null>;
    /** Builds CSV, JSON or Markdown from the grid's rows without downloading it. */
    exportData<F extends import('./export').DataExportFormat>(
        request: Readonly<import('./export').DataExportRequest & { readonly format: F }>,
    ): Promise<Readonly<import('./export').DataExportResultFor<F>>>;
    /** Builds an export and saves it as a file through the browser's download. */
    downloadExport<F extends import('./export').DataExportFormat>(
        request: Readonly<import('./export').DataExportRequest & { readonly format: F }>,
    ): Promise<Readonly<import('./export').DataExportResultFor<F>>>;
    cutToClipboard(
        options?: Readonly<ClipboardCopyOptions>,
    ): Promise<Readonly<CellMutationResult> | null>;
    pasteFromText(text: string): Readonly<CellMutationResult> | null;
    pasteFromClipboard(): Promise<Readonly<CellMutationResult> | null>;
    deleteSelectedCells(): Readonly<CellMutationResult> | null;
    getHistoryState(): Readonly<HistoryState>;
    canUndo(): boolean;
    canRedo(): boolean;
    undo(): Readonly<HistoryResult>;
    redo(): Readonly<HistoryResult>;
    clearHistory(): boolean;
    /** The theme option; `auto` when the grid follows its surroundings. */
    getTheme(): GridTheme;
    /**
     * Switches the color theme without recreating the grid. The row height token is read again,
     * since a theme can give a scheme its own row height.
     */
    setTheme(theme: GridTheme): void;
    /**
     * Sets the body row height on the live grid; the row at the top of the viewport stays there.
     * `null` returns to the `--next-grid-row-height` token, then to the density's height.
     */
    setRowHeight(height: number | null): void;
    /** The body row height in use, in pixels. */
    getRowHeight(): number;
    /**
     * Sets the height of one header row on the live grid. `null` returns to the
     * `--next-grid-header-row-height` token, then to the density's height. The body row height
     * stays as it is.
     */
    setHeaderRowHeight(height: number | null): void;
    /** The explicit header row height; `null` while the stylesheets decide. */
    getHeaderRowHeight(): number | null;
    /** Switches the density on the live grid; explicit row and header heights still win. */
    setDensity(density: GridDensity): void;
    getDensity(): GridDensity;
    /** Changes reorder handle visibility on the live grid. */
    setReorderHandle(mode: GridReorderHandleMode): void;
    getReorderHandle(): GridReorderHandleMode;
    /**
     * Reads the size tokens again after the application changed its CSS, such as a
     * `next-grid-look-*` class, a theme stylesheet or its own token overrides.
     */
    refreshStyles(): void;
    /**
     * Whether a size change is stored but not laid out yet: it was made while the grid was busy
     * or its container was detached. If that layout fails, the grid returns to its previous sizes.
     */
    isSizingPending(): boolean;
    fillCells(
        source: Readonly<FillRange>,
        target: Readonly<FillRange>,
    ): Readonly<CellMutationResult> | null;
    applyCellChanges(
        changes: readonly Readonly<CellValueChange>[],
        options?: Readonly<CellMutationOptions>,
    ): Readonly<CellMutationResult>;
    setRowSource(rowSource: RowSource<T>): void;
    refreshRows(): void;
    getState(): Readonly<GridState>;
    applyState(state: Readonly<GridStatePatch>): void;
    getColumnState(): Readonly<ColumnState>;
    /**
     * Replaces the column definitions in one transaction. Columns are matched by `colId`: a kept
     * column keeps its width, order, pin and visibility; an added one takes its definition's;
     * sort, filter and ranges drop removed columns. Configuration that names a removed column
     * (row grouping, a cell span, `checkboxColId`) refuses the call; while pivot is enabled the
     * columns and their order must stay the same.
     */
    setColumnDefs(
        columnDefs: readonly ColumnDef<T>[],
        options?: Readonly<ColumnDefinitionsUpdate<T>>,
    ): void;
    applyColumnState(state: Readonly<ColumnState>): void;
    applyColumnStatePatch(patch: Readonly<ColumnStatePatch>): void;
    resetColumnState(): void;
    setColumnWidth(colId: string, width: number): void;
    setColumnVisibility(colId: string, isVisible: boolean): void;
    moveColumn(colId: string, targetIndex: number): void;
    setColumnPinned(colId: string, pinned: ColumnPin): void;
    setColumnFlex(colId: string, flex: number | null): void;
    sizeColumnsToFit(colIds?: readonly string[]): void;
    autoSizeColumns(colIds: readonly string[]): void;
    getSortModel(): SortModel;
    setSortModel(model: SortModel): void;
    getFilterModel(): FilterModel;
    setFilterModel(model: FilterModel): void;
    setQuickFilter(value: string): void;
    getPaginationState(): Readonly<PaginationState>;
    setPaginationState(state: Readonly<PaginationState>): void;
    addEventListener<K extends GridEventType>(type: K, listener: GridEventListener<K>): void;
    removeEventListener<K extends GridEventType>(type: K, listener: GridEventListener<K>): void;
    destroy(): void;
}

interface GridOptionsBase<T extends object> {
    container: HTMLElement;
    /**
     * Optional features for the core grid (`next-grid-js/core`). The root `Grid` of
     * `next-grid-js` already includes every module; listing one again is harmless.
     */
    modules?: readonly import('./modules').GridModule[];
    /**
     * UI and ARIA texts: a complete or partial dictionary (for example `ru` from
     * `next-grid-js/locale/ru`) or a resolver. Missing texts are English. Set at construction.
     */
    localeText?: import('../locale/GridLocaleText').GridLocaleTextOption;
    columnDefs: readonly ColumnDef<T>[];
    defaultColDef?: Readonly<BaseColumnDef<T>>;
    columnGroups?: readonly ColumnGroupDef[];
    columnMenu?: false | Readonly<ColumnMenuOptions<T>>;
    /** The menu of cells and rows. `false` keeps the native browser menu everywhere in the body. */
    bodyMenu?: false | Readonly<BodyMenuOptions<T>>;
    clipboard?: false | Readonly<ClipboardOptions>;
    /** The footer Export control; off by default. `exportData` works without it. */
    dataExport?: false | Readonly<import('./export').DataExportOptions>;
    history?: false | Readonly<HistoryOptions>;
    fill?: false | Readonly<FillOptions>;
    direction?: 'ltr' | 'rtl';
    /** The color theme; `auto` by default. Change it later with `setTheme`. */
    theme?: GridTheme;
    /**
     * Row, header and control sizes; change it later with `setDensity`. `compact` uses 22px body
     * rows and 26px header rows; `rowHeight`, `headerRowHeight` and their stylesheet tokens win
     * over it.
     */
    density?: GridDensity;
    /** `always` by default. `hover` shows the handle on hover or focus with a fine pointer. */
    reorderHandle?: GridReorderHandleMode;
    /**
     * Height of one header row in pixels. Without it the `--next-grid-header-row-height` token
     * decides, then the density. Grouped headers stack one such row per level. Change it later
     * with `setHeaderRowHeight`.
     */
    headerRowHeight?: number;
    minCenterWidth?: number;
    minBodyHeight?: number;
    pinnedRows?: Readonly<{
        top?: readonly Readonly<PinnedRow<T>>[];
        bottom?: readonly Readonly<PinnedRow<T>>[];
    }>;
    pinnedTotals?: false | Readonly<PinnedTotalsOptions>;
    readonly cellSpans?: readonly Readonly<CellSpan>[];
    pivot?: false | Readonly<PivotOptions>;
    pivotColumnLimit?: number;
    pivotAggregateFunctions?: Readonly<Record<string, Readonly<AggregateDefinition>>>;
    pivotValueFormatter?: (params: Readonly<PivotValueFormatterParams>) => string;
    pivotGroupColumn?: Readonly<PivotGroupColumnOptions>;
    /** Independent of hierarchy key resolution. */
    pivotKeyGetter?: (params: Readonly<PivotKeyParams<T>>) => HierarchyKeyValue;
    /**
     * Height of one body row in pixels. Without it the `--next-grid-row-height` token that the
     * stylesheets set for `.grid-container` decides (a pixel value only), then the density. The
     * token is read at construction and again by `refreshStyles`, `setTheme` and `setDensity`.
     * Change the height later with `setRowHeight`. Per-row heights still win for their rows.
     */
    rowHeight?: number;
    detail?: Readonly<DetailOptions<T>>;
    variableRowHeights?: false | Readonly<RowHeightOptions<T>>;
    rowHeightBounds?: Readonly<RowHeightBounds>;
    getFullWidth?: (params: Readonly<RealRowParams<T>>) => boolean;
    fullWidthRenderer?: FullWidthRenderer<T>;
    /** Estimate defaults to rowHeight; intrinsic measurement defaults to true. */
    fullWidthHeight?: Readonly<{ estimatedHeight?: number; measureHeight?: boolean }>;
    rowOverscan?: number;
    columnOverscan?: number;
    ariaLabel?: string;
    ariaLabelledBy?: string;
    diagnostics?: GridDiagnosticsOptions;
    initialState?: Readonly<GridStatePatch>;
    onSortChanged?: GridEventListener<'sortChanged'>;
    onColumnStateChanged?: GridEventListener<'columnStateChanged'>;
    onFilterChanged?: GridEventListener<'filterChanged'>;
    onPaginationChanged?: GridEventListener<'paginationChanged'>;
    onStateChanged?: GridEventListener<'stateChanged'>;
    onModelUpdated?: GridEventListener<'modelUpdated'>;
    onProcessingChanged?: GridEventListener<'processingChanged'>;
    onFocusChanged?: GridEventListener<'focusChanged'>;
    onSelectionChanged?: GridEventListener<'selectionChanged'>;
    onError?: GridEventListener<'error'>;
    onDatasourceChanged?: GridEventListener<'datasourceChanged'>;
    onHierarchyChanged?: GridEventListener<'hierarchyChanged'>;
    onPivotChanged?: GridEventListener<'pivotChanged'>;
    onPinnedRowsChanged?: GridEventListener<'pinnedRowsChanged'>;
    onCellSpansChanged?: GridEventListener<'cellSpansChanged'>;
}

type ArrayGridData<T extends object> = {
    rowData?: readonly T[];
    rowSource?: never;
    rowModelType?: never;
    datasource?: never;
    viewportDatasource?: never;
    remoteOptions?: never;
    viewportOptions?: never;
};

type SourceGridData<T extends object> = {
    rowData?: never;
    rowSource: RowSource<T>;
    rowModelType?: never;
    datasource?: never;
    viewportDatasource?: never;
    remoteOptions?: never;
    viewportOptions?: never;
};

type RemoteGridData<T extends object> = {
    rowModelType: 'infinite' | 'serverSide';
    datasource: RemoteDatasource<T>;
    remoteOptions?: Readonly<RemoteDataOptions>;
    rowData?: never;
    rowSource?: never;
    viewportDatasource?: never;
    viewportOptions?: never;
};

type ViewportGridData<T extends object> = {
    rowModelType: 'viewport';
    viewportDatasource: ViewportDatasource<T>;
    viewportOptions?: Readonly<ViewportDataOptions>;
    rowData?: never;
    rowSource?: never;
    datasource?: never;
    remoteOptions?: never;
};

type GridData<T extends object> =
    | ArrayGridData<T>
    | SourceGridData<T>
    | RemoteGridData<T>
    | ViewportGridData<T>;

type SelectionOptions = {
    rowSelection?: false | Readonly<RowSelectionOptions>;
    cellSelection?: false | Readonly<CellSelectionOptions>;
};

export type GridOptions<T extends object = Record<string, unknown>> = GridOptionsBase<T> &
    (HierarchyOptions<T> | { readonly [K in keyof HierarchyOptions<T>]?: never }) &
    (
        | (GridData<T> &
              (
                  | RowIdentityStrategy<T>
                  | {
                        getRowId?: (row: T, sourceIndex: number) => string;
                        rowKey?: never;
                        generateRowId?: never;
                    }
              ) & {
                  rowSelection?: false;
                  cellSelection?: false;
              })
        | (GridData<T> & RowIdentityStrategy<T> & SelectionOptions)
        | ({
              rowSource: RowSource<T> & { getRowId(row: T, index: number): string };
          } & SourceGridData<T> &
              NoRowIdentity &
              SelectionOptions)
    );
