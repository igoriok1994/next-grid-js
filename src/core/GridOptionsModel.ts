import type { ColumnDef, GridDiagnosticsOptions, GridOptions, RowSource } from '../types';
import { ArrayRowSource } from './RowModel';

const DEFAULT_ROW_HEIGHT = 26;
const DEFAULT_ROW_OVERSCAN = 8;
const DEFAULT_COLUMN_OVERSCAN = 2;

type RowIdGetter<T> = (row: T, index: number) => string;

export interface NormalizedGridOptions<T> {
    container: HTMLElement;
    columnDefs: readonly ColumnDef<T>[];
    rowSource: RowSource<T>;
    rowMode: 'client' | 'direct';
    rowHeight: number;
    rowOverscan: number;
    columnOverscan: number;
    getRowId?: RowIdGetter<T>;
    diagnostics?: GridDiagnosticsOptions;
}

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

    return {
        container: options.container,
        columnDefs: options.columnDefs,
        rowSource: options.rowSource ?? new ArrayRowSource(options.rowData ?? [], options.getRowId),
        rowMode: hasRowSource ? 'direct' : 'client',
        rowHeight,
        rowOverscan,
        columnOverscan,
        getRowId: options.getRowId,
        diagnostics: options.diagnostics,
    };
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
