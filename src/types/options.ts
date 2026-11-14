import type {
    DisplayCellAddress,
    HierarchyApi,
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
    ColumnGroupDef,
    ColumnMenuOptions,
    ColumnPin,
    ColumnState,
    ColumnStatePatch,
} from './columns';
import type { GridDiagnosticsOptions } from './diagnostics';
import type { DetailOptions, DetailState, DisplayNodeOrRowAddress } from './layout';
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

type NoRowIdentity = { getRowId?: never; rowKey?: never; generateRowId?: never };

export interface GridApi<T extends object = Record<string, unknown>> extends HierarchyApi<T> {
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
    getSelectionState(): Readonly<SelectionState>;
    applySelectionState(state: Readonly<SelectionState>): void;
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
    columnDefs: readonly ColumnDef<T>[];
    defaultColDef?: Readonly<BaseColumnDef<T>>;
    columnGroups?: readonly ColumnGroupDef[];
    columnMenu?: false | Readonly<ColumnMenuOptions<T>>;
    clipboard?: false | Readonly<ClipboardOptions>;
    history?: false | Readonly<HistoryOptions>;
    fill?: false | Readonly<FillOptions>;
    direction?: 'ltr' | 'rtl';
    minCenterWidth?: number;
    minBodyHeight?: number;
    pinnedRows?: Readonly<{
        top?: readonly Readonly<PinnedRow<T>>[];
        bottom?: readonly Readonly<PinnedRow<T>>[];
    }>;
    pinnedTotals?: false | Readonly<PinnedTotalsOptions>;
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
    onPinnedRowsChanged?: GridEventListener<'pinnedRowsChanged'>;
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
