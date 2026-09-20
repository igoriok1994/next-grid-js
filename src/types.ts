export interface ColumnDef<T = Record<string, unknown>> {
    key: keyof T & string;
    name?: string;
    width?: number;
    isSortable?: boolean;
    isResizable?: boolean;
    isFilterable?: boolean;
    valueGetter?: (row: T) => unknown;
    formatter?: (value: unknown, row: T) => string;
    editor?: (value: unknown, row: T) => HTMLElement;
}

export interface RowNode<T = Record<string, unknown>> {
    id: string;
    data: T;
    index: number;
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

export interface RowSource<T = Record<string, unknown>> {
    getRowCount(): number;
    getRow(index: number): T | undefined;
    getRowId?(row: T, index: number): string;
}

interface GridOptionsBase<T> {
    container: HTMLElement;
    columnDefs: readonly ColumnDef<T>[];
    rowHeight?: number;
    rowOverscan?: number;
    columnOverscan?: number;
    getRowId?: (row: T, index: number) => string;
    diagnostics?: GridDiagnosticsOptions;
}

type ArrayGridData<T> = {
    rowData?: readonly T[];
    rowSource?: never;
};

type SourceGridData<T> = {
    rowData?: never;
    rowSource: RowSource<T>;
};

export type GridOptions<T = Record<string, unknown>> = GridOptionsBase<T> &
    (ArrayGridData<T> | SourceGridData<T>);
