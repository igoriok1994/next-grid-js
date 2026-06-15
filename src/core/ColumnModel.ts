import type { ColumnDef } from '../types';

const DEFAULT_WIDTH = 150;

interface NormalizedColumn<T> {
    field: keyof T & string;
    headerName: string;
    width: number;
    valueGetter?: (row: T) => unknown;
    formatter?: (value: unknown, row: T) => string;
}

export class ColumnModel<T> {
    private columns: NormalizedColumn<T>[];
    private offsets: number[];

    constructor(columnDefs: ColumnDef<T>[], defaultColDef?: Partial<ColumnDef<T>>) {
        this.columns = columnDefs.map((def) => ({
            field: def.field,
            headerName: def.headerName ?? String(def.field),
            width: def.width ?? defaultColDef?.width ?? DEFAULT_WIDTH,
            valueGetter: def.valueGetter,
            formatter: def.formatter,
        }));

        this.offsets = [];
        let acc = 0;
        for (const col of this.columns) {
            this.offsets.push(acc);
            acc += col.width;
        }
    }

    getColumns(): NormalizedColumn<T>[] {
        return this.columns;
    }

    getOffsets(): number[] {
        return this.offsets;
    }

    getTotalWidth(): number {
        return this.columns.reduce((sum, col) => sum + col.width, 0);
    }

    getColumnCount(): number {
        return this.columns.length;
    }

    getVisibleRange(
        scrollLeft: number,
        viewportWidth: number,
    ): { firstCol: number; lastCol: number } {
        const n = this.columns.length;
        if (viewportWidth <= 0) return { firstCol: 0, lastCol: n - 1 };

        const right = scrollLeft + viewportWidth;
        // first visible: advance while col is entirely left of viewport
        let firstCol = 0;
        while (firstCol < n - 1 && this.offsets[firstCol] + this.columns[firstCol].width <= scrollLeft) {
            firstCol++;
        }
        // last visible: advance while next col starts before right edge
        let lastCol = firstCol;
        while (lastCol < n - 1 && this.offsets[lastCol + 1] < right) {
            lastCol++;
        }
        return {
            firstCol: Math.max(0, firstCol - 2),
            lastCol: Math.min(n - 1, lastCol + 2),
        };
    }
}
