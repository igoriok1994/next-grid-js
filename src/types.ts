export interface ColumnDef<T = Record<string, unknown>> {
    field: keyof T & string;
    headerName?: string;
    width?: number;
    valueGetter?: (row: T) => unknown;
    formatter?: (value: unknown, row: T) => string;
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
