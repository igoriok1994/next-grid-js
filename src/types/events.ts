import type { HierarchyState } from '../data/hierarchy/HierarchyTypes';
import type { DatasourceState } from '../data/remote/RemoteTypes';
import type { ColumnState } from './columns';
import type {
    CellValueChangeRecord,
    EditSession,
    EditSessionChangeReason,
    HistoryState,
    ValueChangeOrigin,
} from './editing';
import type { FocusPosition, SelectionState, SelectionStateV3 } from './interaction';
import type { PivotState } from './pivot';
import type { RowTransactionResult } from './rows';
import type { CellSpanState, PinnedRowsMetadata } from './layout';
import type { FilterModel, GridState, PaginationState, SortModel } from './state';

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

export interface PivotChangedEvent extends GridEventBase {
    readonly type: 'pivotChanged';
    readonly pivot: Readonly<PivotState>;
    readonly previousPivot: Readonly<PivotState>;
}

export interface SortChangedEvent extends GridEventBase {
    readonly type: 'sortChanged';
    readonly sort: SortModel;
}

export interface DetailChangedEvent extends GridEventBase {
    readonly type: 'detailChanged';
    readonly detail: Readonly<import('./layout').DetailState>;
    readonly previousDetail: Readonly<import('./layout').DetailState>;
}

export interface PinnedRowsChangedEvent extends GridEventBase {
    readonly type: 'pinnedRowsChanged';
    readonly pinnedRows: Readonly<PinnedRowsMetadata>;
    readonly previousPinnedRows: Readonly<PinnedRowsMetadata>;
}

export interface CellSpansChangedEvent extends GridEventBase {
    readonly type: 'cellSpansChanged';
    readonly cellSpans: Readonly<CellSpanState>;
    readonly previousCellSpans: Readonly<CellSpanState>;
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
    readonly selection: Readonly<SelectionState | SelectionStateV3>;
    readonly previousSelection: Readonly<SelectionState | SelectionStateV3>;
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
    | 'columnMenuCommand'
    | 'bodyMenuProvider'
    | 'bodyMenuAction'
    | 'export';

export interface GridErrorEvent extends GridEventBase {
    readonly type: 'error';
    readonly message: string;
    readonly operation?: GridErrorOperation;
    readonly colId?: string;
    readonly sourceIndices?: readonly number[];
}

export interface GridEventMap {
    pivotChanged: PivotChangedEvent;
    pinnedRowsChanged: PinnedRowsChangedEvent;
    cellSpansChanged: CellSpansChangedEvent;
    detailChanged: DetailChangedEvent;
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
