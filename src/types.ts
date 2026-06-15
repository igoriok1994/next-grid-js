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

export interface GridOptions<T = Record<string, unknown>> {
    container: HTMLElement;
    columnDefs: ColumnDef<T>[];
    rowData?: T[];
    rowHeight?: number;
    getRowId?: (row: T) => string;
}
