export type CellDataType = 'auto' | 'text' | 'number' | 'boolean' | 'date' | 'dateTime';

export interface ValueGetterParams<T extends object> {
    readonly data: T;
    readonly colId: string;
}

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

export interface ColumnDef<T extends object = Record<string, unknown>> {
    key: keyof T & string;
    colId?: string;
    name?: string;
    width?: number;
    cellDataType?: CellDataType;
    isSortable?: boolean;
    isResizable?: boolean;
    isFilterable?: boolean;
    valueGetter?: (params: ValueGetterParams<T>) => unknown;
    formatter?: (params: ValueFormatterParams<T>) => string;
    comparator?: (params: ComparatorParams<T>) => number;
    quickFilterTextGetter?: (params: QuickFilterTextGetterParams<T>) => string;
    filterPredicate?: (params: FilterPredicateParams<T>) => boolean;
    editor?: (value: unknown, row: T) => HTMLElement;
}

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

export interface GridState {
    readonly version: 1;
    readonly sort: SortModel;
    readonly filters: FilterModel;
    readonly quickFilter: string;
    readonly pagination: Readonly<PaginationState>;
}

export interface GridStatePatch {
    readonly version: 1;
    readonly sort?: SortModel;
    readonly filters?: FilterModel;
    readonly quickFilter?: string;
    readonly pagination?: Readonly<PaginationState>;
}

export type GridEventSource = 'api' | 'ui' | 'stateRestore';

export interface GridEventBase {
    readonly source: GridEventSource;
    readonly state: Readonly<GridState>;
    readonly transactionVersion: number;
    readonly modelVersion: number;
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

/**
 * Reserved for future asynchronous processing, including the deferred Phase 10
 * Worker candidate. The synchronous pipeline does not emit this event.
 */
export interface ProcessingChangedEvent extends GridEventBase {
    readonly type: 'processingChanged';
    readonly isProcessing: boolean;
}

export type GridErrorOperation =
    | 'valueGetter'
    | 'formatter'
    | 'comparator'
    | 'quickFilterTextGetter'
    | 'sort'
    | 'filter';

export interface GridErrorEvent extends GridEventBase {
    readonly type: 'error';
    readonly message: string;
    readonly operation?: GridErrorOperation;
    readonly colId?: string;
    readonly sourceIndices?: readonly number[];
}

export interface GridEventMap {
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
}

export interface GridApi<T extends object = Record<string, unknown>> {
    setRowData(rowData: readonly T[]): void;
    setRowSource(rowSource: RowSource<T>): void;
    refreshRows(): void;
    getState(): Readonly<GridState>;
    applyState(state: Readonly<GridStatePatch>): void;
    getSortModel(): SortModel;
    setSortModel(model: SortModel): void;
    getFilterModel(): FilterModel;
    setFilterModel(model: FilterModel): void;
    setQuickFilter(value: string): void;
    getPaginationState(): Readonly<PaginationState>;
    setPaginationState(state: Readonly<PaginationState>): void;
    addEventListener<K extends GridEventType>(
        type: K,
        listener: GridEventListener<K>,
    ): void;
    removeEventListener<K extends GridEventType>(
        type: K,
        listener: GridEventListener<K>,
    ): void;
    destroy(): void;
}

interface GridOptionsBase<T extends object> {
    container: HTMLElement;
    columnDefs: readonly ColumnDef<T>[];
    rowHeight?: number;
    rowOverscan?: number;
    columnOverscan?: number;
    getRowId?: (row: T, sourceIndex: number) => string;
    diagnostics?: GridDiagnosticsOptions;
    initialState?: Readonly<GridStatePatch>;
    onSortChanged?: GridEventListener<'sortChanged'>;
    onFilterChanged?: GridEventListener<'filterChanged'>;
    onPaginationChanged?: GridEventListener<'paginationChanged'>;
    onStateChanged?: GridEventListener<'stateChanged'>;
    onModelUpdated?: GridEventListener<'modelUpdated'>;
    onProcessingChanged?: GridEventListener<'processingChanged'>;
    onError?: GridEventListener<'error'>;
}

type ArrayGridData<T extends object> = {
    rowData?: readonly T[];
    rowSource?: never;
};

type SourceGridData<T extends object> = {
    rowData?: never;
    rowSource: RowSource<T>;
};

export type GridOptions<T extends object = Record<string, unknown>> = GridOptionsBase<T> &
    (ArrayGridData<T> | SourceGridData<T>);
