import type { ColumnDef, GridDiagnosticsOptions, GridOptions, RowSource } from '../types';

const DEFAULT_ROW_HEIGHT = 26;
const DEFAULT_ROW_OVERSCAN = 8;
const DEFAULT_COLUMN_OVERSCAN = 2;

type RowIdGetter<T> = (row: T, index: number) => string;

interface NormalizedGridOptionsBase<T> {
    container: HTMLElement;
    columnDefs: readonly ColumnDef<T>[];
    rowHeight: number;
    rowOverscan: number;
    columnOverscan: number;
    getRowId?: RowIdGetter<T>;
    diagnostics?: GridDiagnosticsOptions;
}

type NormalizedClientGridOptions<T> = NormalizedGridOptionsBase<T> & {
    rowMode: 'client';
    rowData: readonly T[];
};

type NormalizedDirectGridOptions<T> = NormalizedGridOptionsBase<T> & {
    rowMode: 'direct';
    rowSource: RowSource<T>;
};

export type NormalizedGridOptions<T> =
    | NormalizedClientGridOptions<T>
    | NormalizedDirectGridOptions<T>;

export function normalizeGridOptions<T>(options: GridOptions<T>): NormalizedGridOptions<T> {
    const hasRowData = options.rowData !== undefined;
    const hasRowSource = options.rowSource !== undefined;

    if (hasRowData && hasRowSource) {
        throw new Error('Grid options cannot contain both rowData and rowSource');
    }

    const rowHeight = options.rowHeight ?? DEFAULT_ROW_HEIGHT;
    assertPositiveNumber(rowHeight, 'rowHeight');

    const rowOverscan = options.rowOverscan ?? DEFAULT_ROW_OVERSCAN;
    const columnOverscan = options.columnOverscan ?? DEFAULT_COLUMN_OVERSCAN;
    assertNonNegativeInteger(rowOverscan, 'rowOverscan');
    assertNonNegativeInteger(columnOverscan, 'columnOverscan');

    const common: NormalizedGridOptionsBase<T> = {
        container: options.container,
        columnDefs: options.columnDefs,
        rowHeight,
        rowOverscan,
        columnOverscan,
        getRowId: options.getRowId,
        diagnostics: options.diagnostics,
    };

    return hasRowSource
        ? { ...common, rowMode: 'direct', rowSource: options.rowSource }
        : { ...common, rowMode: 'client', rowData: options.rowData ?? [] };
}

function assertPositiveNumber(value: number, name: string): void {
    if (!Number.isFinite(value) || value <= 0) {
        throw new Error(`${name} must be a positive number`);
    }
}

function assertNonNegativeInteger(value: number, name: string): void {
    if (!Number.isInteger(value) || value < 0) {
        throw new Error(`${name} must be a non-negative integer`);
    }
}
