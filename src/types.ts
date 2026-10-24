import type {
    RemoteDatasource,
    RemoteDataOptions,
    ViewportDatasource,
    ViewportDataOptions,
    DatasourceState,
} from './data/remote/RemoteTypes';
import type {
    DisplayCellAddress,
    DisplayNodeAddress,
    HierarchyApi,
    HierarchyOptions,
    HierarchyState,
} from './data/hierarchy/HierarchyTypes';
export type {
    RemoteRowCount,
    RemoteValueColumn,
    RemoteQuery,
    RemoteRowsRequest,
    RemoteRowsResult,
    RemoteFlatRowsResult,
    RemoteDatasource,
    RemoteCacheOptions,
    RemoteBlockStatus,
    RemoteBlockState,
    RemoteDataState,
    RemoteDataOptions,
    ViewportRowsRequest,
    ViewportRowsUpdate,
    ViewportConsumer,
    ViewportSubscription,
    ViewportDatasource,
    ViewportDataOptions,
    ViewportDataState,
    DatasourceState,
} from './data/remote/RemoteTypes';
export type {
    RemoteAggregateSnapshot,
    RemoteHierarchyNode,
    RemoteHierarchyResult,
    RemoteHierarchyQuery,
} from './data/remote/RemoteHierarchyTypes';

export type CellDataType = 'auto' | 'text' | 'number' | 'boolean' | 'date' | 'dateTime';

export type {
    AggregateAccumulator,
    AggregateAccumulatorState,
    AggregateContext,
    AggregateDefinition,
    AggregateFormatterParams,
    AggregateParams,
    AggregateValue,
    AggregationScope,
    AutoGroupColumnOptions,
    DisplayCellAddress,
    DisplayNode,
    DisplayNodeAddress,
    ExpansionDepth,
    ExpansionOverride,
    HierarchyApi,
    HierarchyBranchKey,
    HierarchyCounts,
    HierarchyDataIdentity,
    HierarchyExpansionState,
    HierarchyKeyParams,
    HierarchyKeyValue,
    HierarchyNodeKey,
    HierarchyOptions,
    HierarchyState,
    RowGroupingOptions,
    TreeDataOptions,
    ValueAggregation,
} from './data/hierarchy/HierarchyTypes';

export interface ValueGetterParams<T extends object> {
    readonly data: T;
    readonly colId: string;
}

export type ValueChangeOrigin =
    | 'edit'
    | 'paste'
    | 'cut'
    | 'delete'
    | 'fill'
    | 'api'
    | 'undo'
    | 'redo';

export interface CellEditParams<T extends object> extends ValueGetterParams<T> {
    readonly rowId: string;
    readonly sourceIndex: number;
    readonly dataEpoch: string;
    readonly origin: ValueChangeOrigin;
}

export interface ValueChangeParams<T extends object> extends CellEditParams<T> {
    readonly oldValue: unknown;
    readonly newValue: unknown;
}

export interface CellEditorParams<T extends object> extends CellEditParams<T> {
    readonly value: unknown;
    readonly document: Document;
    readonly api: GridApi<T>;
}

export interface CellEditorInstance {
    readonly element: HTMLElement;
    getValue(): unknown;
    destroy(): void;
    mount?(): void;
    start?(): void;
    focus?(): void;
    validate?(value: unknown): string | null;
    commit?(): void;
    cancel?(): void;
}

export interface CellRendererParams<T extends object> extends ValueGetterParams<T> {
    readonly value: unknown;
    readonly formattedValue: string;
    readonly sourceIndex: number;
    readonly displayIndex: number;
    readonly rowId: string;
    readonly dataEpoch: string;
    readonly document: Document;
    readonly api: GridApi<T>;
}

export interface CellRendererInstance<T extends object> {
    readonly element: HTMLElement;
    destroy(): void;
    mount?(): void;
    update?(params: Readonly<CellRendererParams<T>>): boolean;
}

export interface RowDataUpdate<T extends object> {
    readonly rowId: string;
    readonly data: T;
}

export interface RowDataTransaction<T extends object> {
    readonly add?: readonly T[];
    readonly update?: readonly RowDataUpdate<T>[];
    readonly remove?: readonly string[];
    /** Source-order insertion position after removals; omitted means append. */
    readonly addIndex?: number;
}

export interface RowDataChange {
    readonly rowId: string;
    readonly sourceIndex: number;
}

export interface RowDataUpdateResult extends RowDataChange {
    readonly previousRowId: string;
    readonly previousSourceIndex: number;
}

export interface RowTransactionResult {
    readonly status: 'applied' | 'unchanged';
    readonly previousDataEpoch: string;
    readonly dataEpoch: string;
    readonly added: readonly Readonly<RowDataChange>[];
    readonly updated: readonly Readonly<RowDataUpdateResult>[];
    readonly removed: readonly Readonly<RowDataChange>[];
}

export type AsyncRowTransactionCancelReason = 'dataEpochChanged' | 'destroy';

export type AsyncRowTransactionResult =
    | {
          readonly status: 'applied' | 'unchanged';
          readonly batchId: number;
          readonly transaction: Readonly<RowTransactionResult>;
      }
    | {
          readonly status: 'cancelled';
          readonly batchId: number;
          readonly reason: AsyncRowTransactionCancelReason;
      };

export interface CellValueChange {
    readonly cell: Readonly<CellAddress>;
    readonly newValue: unknown;
}

export interface CellMutationOptions {
    readonly origin?: ValueChangeOrigin;
    readonly dataEpoch?: string;
    readonly modelVersion?: number;
}

export interface CellValueChangeRecord {
    readonly previousRowId: string;
    readonly rowId: string;
    readonly sourceIndex: number;
    readonly colId: string;
    readonly oldValue: unknown;
    readonly newValue: unknown;
}

export type CellMutationResult =
    | {
          readonly status: 'applied' | 'requested' | 'unchanged';
          readonly changes: readonly Readonly<CellValueChangeRecord>[];
      }
    | {
          readonly status: 'invalid' | 'readonly' | 'unavailable';
          readonly index: number;
          readonly message: string;
      }
    | { readonly status: 'stale' };

export interface EditSession {
    readonly token: number;
    readonly rowId: string;
    readonly colId: string;
    readonly sourceIndex: number;
    readonly displayIndex: number;
    readonly dataEpoch: string;
    readonly modelVersion: number;
    readonly initialValue: unknown;
    readonly validationMessage: string | null;
}

export type EditSessionChangeReason =
    | 'start'
    | 'cancel'
    | 'commit'
    | 'validation'
    | 'stale'
    | 'dataChange'
    | 'columnChange'
    | 'focusChange'
    | 'recycle'
    | 'error';

export interface ValueFormatterParams<T extends object> extends ValueGetterParams<T> {
    readonly value: unknown;
}

export interface QuickFilterTextGetterParams<T extends object> extends ValueFormatterParams<T> {
    readonly formattedValue: string;
}

export interface FilterPredicateParams<T extends object> {
    readonly value: unknown;
    readonly data: T;
    readonly colId: string;
    readonly sourceIndex: number;
    readonly model: Readonly<ColumnFilterModel>;
}

export interface ComparatorParams<T extends object> {
    readonly valueA: unknown;
    readonly valueB: unknown;
    readonly dataA: T;
    readonly dataB: T;
    readonly colId: string;
}

export type ColumnPin = 'start' | 'end' | null;

export interface ColumnGroupDef {
    readonly groupId: string;
    readonly name?: string;
    readonly children: readonly (string | ColumnGroupDef)[];
}

export interface ColumnMenuParams<T extends object> {
    readonly colId: string;
    readonly name: string;
    readonly column: Readonly<ColumnStateItem>;
    readonly api: GridApi<T>;
}

export interface ColumnMenuItem<T extends object> {
    readonly name: string;
    readonly isDisabled?: boolean;
    readonly action: (params: Readonly<ColumnMenuParams<T>>) => void;
}

export interface ColumnMenuOptions<T extends object> {
    readonly getItems?: (params: Readonly<ColumnMenuParams<T>>) => readonly ColumnMenuItem<T>[];
}

export interface ColumnStateItem {
    readonly colId: string;
    readonly width: number;
    readonly isVisible: boolean;
    readonly pinned: ColumnPin;
    readonly flex: number | null;
}

export interface ColumnState {
    readonly version: 1;
    readonly columns: readonly Readonly<ColumnStateItem>[];
}

export type ColumnStateItemPatch = Readonly<
    Pick<ColumnStateItem, 'colId'> & Partial<Omit<ColumnStateItem, 'colId'>>
>;

export interface ColumnStatePatch {
    readonly version: 1;
    readonly columns?: readonly ColumnStateItemPatch[];
    readonly applyOrder?: boolean;
}

export interface BaseColumnDef<T extends object = Record<string, unknown>> {
    name?: string;
    width?: number;
    minWidth?: number;
    maxWidth?: number;
    flex?: number | null;
    pinned?: ColumnPin;
    isVisible?: boolean;
    isMovable?: boolean;
    cellDataType?: CellDataType;
    isSortable?: boolean;
    isResizable?: boolean;
    isFilterable?: boolean;
    isEditable?: boolean | ((params: CellEditParams<T>) => boolean);
    valueParser?: (params: ValueChangeParams<T>) => unknown;
    valueValidator?: (params: ValueChangeParams<T>) => string | null;
    valueSetter?: (params: ValueChangeParams<T>) => T;
    valueEquals?: (params: ValueChangeParams<T>) => boolean;
    formatter?: (params: ValueFormatterParams<T>) => string;
    comparator?: (params: ComparatorParams<T>) => number;
    quickFilterTextGetter?: (params: QuickFilterTextGetterParams<T>) => string;
    filterPredicate?: (params: FilterPredicateParams<T>) => boolean;
    editor?: (value: unknown, row: T) => HTMLElement;
    cellEditor?: (params: Readonly<CellEditorParams<T>>) => CellEditorInstance;
    cellRenderer?: (params: Readonly<CellRendererParams<T>>) => CellRendererInstance<T>;
}

export interface DataColumnDef<T extends object> extends BaseColumnDef<T> {
    key: keyof T & string;
    colId?: string;
    valueGetter?: (params: ValueGetterParams<T>) => unknown;
}

export interface ComputedColumnDef<T extends object> extends BaseColumnDef<T> {
    key?: never;
    colId: string;
    valueGetter: (params: ValueGetterParams<T>) => unknown;
}

export type ColumnDef<T extends object = Record<string, unknown>> =
    | DataColumnDef<T>
    | ComputedColumnDef<T>;

export type SortDirection = 'asc' | 'desc';

export interface SortModelItem {
    readonly colId: string;
    readonly direction: SortDirection;
}

export type SortModel = readonly Readonly<SortModelItem>[];

export type TextFilterOperator =
    | 'contains'
    | 'notContains'
    | 'equals'
    | 'notEqual'
    | 'startsWith'
    | 'endsWith'
    | 'blank'
    | 'notBlank';

export type ComparableFilterOperator =
    | 'equals'
    | 'notEqual'
    | 'lessThan'
    | 'lessThanOrEqual'
    | 'greaterThan'
    | 'greaterThanOrEqual'
    | 'inRange'
    | 'blank'
    | 'notBlank';

export interface TextColumnFilterModel {
    readonly type: 'text';
    readonly operator: TextFilterOperator;
    readonly value?: string;
}

export interface NumberColumnFilterModel {
    readonly type: 'number';
    readonly operator: ComparableFilterOperator;
    readonly value?: number;
    readonly valueTo?: number;
}

export interface DateColumnFilterModel {
    readonly type: 'date' | 'dateTime';
    readonly operator: ComparableFilterOperator;
    readonly value?: string;
    readonly valueTo?: string;
}

export interface BooleanColumnFilterModel {
    readonly type: 'boolean';
    readonly operator: 'equals' | 'blank' | 'notBlank';
    readonly value?: boolean;
}

export type SimpleColumnFilterModel =
    | TextColumnFilterModel
    | NumberColumnFilterModel
    | DateColumnFilterModel
    | BooleanColumnFilterModel;

export interface CompoundColumnFilterModel {
    readonly type: 'compound';
    readonly operator: 'and' | 'or';
    readonly conditions: readonly Readonly<SimpleColumnFilterModel>[];
}

export type ColumnFilterModel = SimpleColumnFilterModel | CompoundColumnFilterModel;
export type FilterModel = Readonly<Record<string, Readonly<ColumnFilterModel>>>;

export interface PaginationState {
    readonly enabled: boolean;
    readonly page: number;
    readonly pageSize: number;
}

export interface LegacyGridState {
    readonly version: 1;
    readonly sort: SortModel;
    readonly filters: FilterModel;
    readonly quickFilter: string;
    readonly pagination: Readonly<PaginationState>;
}

export interface LegacyGridStatePatch {
    readonly version: 1;
    readonly sort?: SortModel;
    readonly filters?: FilterModel;
    readonly quickFilter?: string;
    readonly pagination?: Readonly<PaginationState>;
}

export interface GridStateV2 extends Omit<LegacyGridState, 'version'> {
    readonly version: 2;
    readonly columns: Readonly<ColumnState>;
}

export interface GridStateV2Patch extends Omit<LegacyGridStatePatch, 'version'> {
    readonly version: 2;
    readonly columns?: Readonly<ColumnState>;
}

export interface GridStateV3 extends Omit<GridStateV2, 'version'> {
    readonly version: 3;
    readonly selection: Readonly<SelectionStateV1>;
}

export interface GridStateV3Patch extends Omit<GridStateV2Patch, 'version'> {
    readonly version: 3;
    readonly selection?: Readonly<SelectionStateV1>;
}

export interface GridState extends Omit<GridStateV2, 'version'> {
    readonly version: 4;
    readonly hierarchy: Readonly<HierarchyState>;
    readonly selection: Readonly<SelectionState>;
}

export interface CurrentGridStatePatch extends Omit<GridStateV2Patch, 'version'> {
    readonly version: 4;
    readonly hierarchy?: Readonly<HierarchyState>;
    readonly selection?: Readonly<SelectionState>;
}

export type GridStatePatch =
    | CurrentGridStatePatch
    | GridStateV3Patch
    | GridStateV2Patch
    | LegacyGridStatePatch;

export type GridEventSource = 'api' | 'ui' | 'stateRestore' | 'datasource';

export interface GridEventBase {
    readonly source: GridEventSource;
    readonly state: Readonly<GridState>;
    readonly transactionVersion: number;
    readonly modelVersion: number;
    readonly layoutVersion: number;
    readonly focusVersion: number;
    readonly selectionVersion: number;
}

export interface ColumnStateChangedEvent extends GridEventBase {
    readonly type: 'columnStateChanged';
    readonly columns: Readonly<ColumnState>;
    readonly previousColumns: Readonly<ColumnState>;
}

export interface HierarchyChangedEvent extends GridEventBase {
    readonly type: 'hierarchyChanged';
    readonly hierarchy: Readonly<HierarchyState>;
    readonly previousHierarchy: Readonly<HierarchyState>;
}

export interface SortChangedEvent extends GridEventBase {
    readonly type: 'sortChanged';
    readonly sort: SortModel;
}

export interface FilterChangedEvent extends GridEventBase {
    readonly type: 'filterChanged';
    readonly filters: FilterModel;
    readonly quickFilter: string;
}

export interface PaginationChangedEvent extends GridEventBase {
    readonly type: 'paginationChanged';
    readonly pagination: Readonly<PaginationState>;
}

export interface StateChangedEvent extends GridEventBase {
    readonly type: 'stateChanged';
    readonly previousState: Readonly<GridState>;
}

export interface ModelUpdatedEvent extends GridEventBase {
    readonly type: 'modelUpdated';
    readonly rowCount: number;
    readonly totalRowCount: number;
}

export interface DatasourceChangedEvent extends GridEventBase {
    readonly type: 'datasourceChanged';
    readonly data: Readonly<DatasourceState>;
}

/**
 * Reserved for future asynchronous processing, including the deferred Phase 10
 * Worker candidate. The synchronous pipeline does not emit this event.
 */
export interface ProcessingChangedEvent extends GridEventBase {
    readonly type: 'processingChanged';
    readonly isProcessing: boolean;
}

export interface FocusChangedEvent extends GridEventBase {
    readonly type: 'focusChanged';
    readonly focus: Readonly<FocusPosition>;
    readonly previousFocus: Readonly<FocusPosition>;
}

export interface SelectionChangedEvent extends GridEventBase {
    readonly type: 'selectionChanged';
    readonly selection: Readonly<SelectionState>;
    readonly previousSelection: Readonly<SelectionState>;
}

export interface RowDataChangedEvent extends GridEventBase {
    readonly type: 'rowDataChanged';
    readonly transaction: Readonly<RowTransactionResult>;
}

export interface CellValuesChangedEvent extends GridEventBase {
    readonly type: 'cellValuesChanged';
    readonly origin: ValueChangeOrigin;
    readonly changes: readonly Readonly<CellValueChangeRecord>[];
}

export interface CellEditRequestEvent extends GridEventBase {
    readonly type: 'cellEditRequest';
    readonly requestId: number;
    readonly dataEpoch: string;
    readonly origin: ValueChangeOrigin;
    readonly changes: readonly Readonly<CellValueChangeRecord>[];
}

export interface EditSessionChangedEvent extends GridEventBase {
    readonly type: 'editSessionChanged';
    readonly session: Readonly<EditSession> | null;
    readonly previousSession: Readonly<EditSession> | null;
    readonly reason: EditSessionChangeReason;
}

export interface HistoryChangedEvent extends GridEventBase {
    readonly type: 'historyChanged';
    readonly history: Readonly<HistoryState>;
    readonly reason: 'record' | 'undo' | 'redo' | 'clear' | 'dataChange' | 'limit';
}

export type GridErrorOperation =
    | 'aggregateFormatter'
    | 'datasource'
    | 'rendererFactory'
    | 'rendererMount'
    | 'rendererUpdate'
    | 'rendererDestroy'
    | 'fill'
    | 'clipboardRead'
    | 'clipboardWrite'
    | 'clipboardData'
    | 'editorFactory'
    | 'editorMount'
    | 'editorStart'
    | 'editorFocus'
    | 'editorGetValue'
    | 'editorValidate'
    | 'editorCommit'
    | 'editorCancel'
    | 'editorDestroy'
    | 'valueMutation'
    | 'isEditable'
    | 'valueParser'
    | 'valueValidator'
    | 'valueSetter'
    | 'valueEquals'
    | 'rowIdentity'
    | 'valueGetter'
    | 'formatter'
    | 'comparator'
    | 'quickFilterTextGetter'
    | 'sort'
    | 'filter'
    | 'columnMenuProvider'
    | 'columnMenuAction'
    | 'columnMenuCommand';

export interface GridErrorEvent extends GridEventBase {
    readonly type: 'error';
    readonly message: string;
    readonly operation?: GridErrorOperation;
    readonly colId?: string;
    readonly sourceIndices?: readonly number[];
}

export interface GridEventMap {
    datasourceChanged: DatasourceChangedEvent;
    historyChanged: HistoryChangedEvent;
    editSessionChanged: EditSessionChangedEvent;
    cellValuesChanged: CellValuesChangedEvent;
    cellEditRequest: CellEditRequestEvent;
    rowDataChanged: RowDataChangedEvent;
    selectionChanged: SelectionChangedEvent;
    focusChanged: FocusChangedEvent;
    columnStateChanged: ColumnStateChangedEvent;
    hierarchyChanged: HierarchyChangedEvent;
    sortChanged: SortChangedEvent;
    filterChanged: FilterChangedEvent;
    paginationChanged: PaginationChangedEvent;
    stateChanged: StateChangedEvent;
    modelUpdated: ModelUpdatedEvent;
    processingChanged: ProcessingChangedEvent;
    error: GridErrorEvent;
}

export type GridEventType = keyof GridEventMap;
export type GridEventListener<K extends GridEventType> = (event: GridEventMap[K]) => void;

export interface RowNode<T extends object = Record<string, unknown>> {
    id: string;
    data: T;
    displayIndex: number;
    sourceIndex: number;
}

export interface IndexRange {
    first: number;
    last: number;
}

export interface ViewportSnapshot {
    scrollTop: number;
    scrollLeft: number;
    width: number;
    height: number;
}

export interface VerticalScrollState {
    logicalScrollTop: number;
    physicalScrollTop: number;
}

export interface GridRenderWrites {
    canvasHeight: number;
    headerOffset: number;
    rowLayout: number;
    cellLayout: number;
    cellContent: number;
    headerBindings: number;
}

export interface GridDomDiagnostics {
    allocatedRows: number;
    allocatedCells: number;
    allocatedHeaders: number;
    allocatedHeaderGroups?: number;
    activeHeaderGroups?: number;
    activeRows: number;
    activeCells: number;
    activeHeaders: number;
}

export interface GridRenderDiagnostics {
    frame: number;
    viewport: ViewportSnapshot;
    rowRange: IndexRange;
    columnRange: IndexRange;
    dom: GridDomDiagnostics;
    writes: GridRenderWrites;
    renderDurationMs: number;
}

export interface GridDiagnosticsOptions {
    onFrame(diagnostics: Readonly<GridRenderDiagnostics>): void;
}

export interface RowSource<T extends object = Record<string, unknown>> {
    getRowCount(): number;
    getRow(index: number): T | undefined;
    getRowId?(row: T, index: number): string;
    getRowIndexById?(rowId: string): number | undefined;
}

export type RowAddress =
    | { readonly displayIndex: number; readonly rowId?: never }
    | { readonly rowId: string; readonly displayIndex?: never };

export interface CellAddress {
    readonly row: RowAddress;
    readonly colId: string;
}

export type FocusPosition =
    | ({
          readonly kind: 'cell';
          readonly displayIndex: number;
          readonly colId: string;
      } & (
          | { readonly rowId: string | null; readonly node?: never }
          | { readonly node: Readonly<DisplayNodeAddress>; readonly rowId?: never }
      ))
    | { readonly kind: 'header'; readonly colId: string }
    | null;

export interface FocusOptions {
    readonly focusDom?: boolean;
    readonly ensureVisible?: boolean;
}

export type ScrollAlignment = 'nearest' | 'start' | 'center' | 'end';

export interface RowSelectionOptions {
    readonly mode: 'single' | 'multiple';
    readonly selectOnRowClick?: boolean;
    readonly showCheckbox?: boolean;
    readonly checkboxPlacement?: 'column' | 'selectionColumn';
    readonly checkboxColId?: string;
    readonly checkboxPinned?: 'start' | 'end';
    readonly retainHiddenSelection?: boolean;
}

export interface CellSelectionOptions {
    readonly mode: 'single' | 'range';
    readonly maxRanges?: number;
}

export interface ClipboardOptions {
    readonly copyMode?: 'formatted' | 'raw';
    readonly maxCells?: number;
    readonly maxTextLength?: number;
}

export interface ClipboardCopyOptions {
    readonly raw?: boolean;
}

export interface HistoryOptions {
    readonly maxEntries?: number;
    readonly maxRows?: number;
    readonly maxCells?: number;
}

export interface FillOptions {
    readonly maxCells?: number;
    readonly showHandle?: boolean;
}

export interface FillRange {
    readonly start: Readonly<CellAddress>;
    readonly end: Readonly<CellAddress>;
}

export interface HistoryState {
    readonly enabled: boolean;
    readonly undoCount: number;
    readonly redoCount: number;
    readonly retainedRows: number;
    readonly retainedCells: number;
    readonly version: number;
}

export type HistoryResult =
    | {
          readonly status: 'applied';
          readonly direction: 'undo' | 'redo';
          readonly transaction: Readonly<RowTransactionResult>;
      }
    | { readonly status: 'empty' | 'disabled' };

export type CellKeyV1 =
    | { readonly kind: 'id'; readonly rowId: string; readonly colId: string }
    | {
          readonly kind: 'sourceIndex';
          readonly sourceIndex: number;
          readonly dataEpoch: string;
          readonly colId: string;
      };

export interface RowIndexInterval {
    readonly first: number;
    readonly last: number;
}

export type CellKey =
    | CellKeyV1
    | {
          readonly kind: 'node';
          readonly node: Readonly<DisplayNodeAddress>;
          readonly colId: string;
      };

export type SelectionRowCohortV1 =
    | { readonly kind: 'ids'; readonly rowIds: readonly string[] }
    | {
          readonly kind: 'sourceIntervals';
          readonly dataEpoch: string;
          readonly intervals: readonly Readonly<RowIndexInterval>[];
      };

export type SelectionRowCohort =
    | SelectionRowCohortV1
    | { readonly kind: 'hierarchy'; readonly schemaKey: string };

export interface CellRangeStateV1 {
    readonly rangeId: string;
    readonly rows: Readonly<SelectionRowCohortV1>;
    readonly colIds: readonly string[];
    readonly anchor: Readonly<CellKeyV1>;
    readonly focus: Readonly<CellKeyV1>;
}

export interface CellRangeState extends Omit<CellRangeStateV1, 'rows' | 'anchor' | 'focus'> {
    readonly rows: Readonly<SelectionRowCohort>;
    readonly anchor: Readonly<CellKey>;
    readonly focus: Readonly<CellKey>;
}

export interface SelectionStateV1 {
    readonly version: 1;
    readonly rowIdentity:
        | { readonly kind: 'stable' }
        | {
              readonly kind: 'generated';
              readonly strategy: 'uuid' | 'index';
              readonly dataEpoch: string;
          };
    readonly rowIds: readonly string[];
    readonly ranges: readonly Readonly<CellRangeStateV1>[];
}

export interface SelectionStateV2 extends Omit<SelectionStateV1, 'version' | 'ranges'> {
    readonly version: 2;
    readonly ranges: readonly Readonly<CellRangeState>[];
}

export type SelectionState = SelectionStateV1 | SelectionStateV2;

export type RowIdentityStrategy<T extends object> =
    | { getRowId: (row: T, sourceIndex: number) => string; rowKey?: never; generateRowId?: never }
    | { getRowId?: never; rowKey: string | readonly string[]; generateRowId?: never }
    | { getRowId?: never; rowKey?: never; generateRowId: 'uuid' | 'index' };

type NoRowIdentity = { getRowId?: never; rowKey?: never; generateRowId?: never };

export interface GridApi<T extends object = Record<string, unknown>> extends HierarchyApi<T> {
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
    rowHeight?: number;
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
