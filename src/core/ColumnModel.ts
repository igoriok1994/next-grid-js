import type { ColumnDef } from '../types';
import type { IndexRange } from '../types';

const DEFAULT_WIDTH = 150;
const EMPTY_RANGE: IndexRange = { first: 0, last: -1 };

interface NormalizedColumn<T> {
    readonly colId: string;
    key: keyof T & string;
    name: string;
    width: number;
    isSortable: boolean;
    isResizable: boolean;
    isFilterable: boolean;
    valueGetter?: (row: T) => unknown;
    formatter?: (value: unknown, row: T) => string;
    editor?: (value: unknown, row: T) => HTMLElement;
}

export class ColumnModel<T> {
    private readonly columns: readonly Readonly<NormalizedColumn<T>>[];
    private readonly columnsById: ReadonlyMap<string, Readonly<NormalizedColumn<T>>>;
    private readonly offsets: readonly number[];

    constructor(columnDefs: readonly ColumnDef<T>[], defaultColDef?: Partial<ColumnDef<T>>) {
        const columnsById = new Map<string, Readonly<NormalizedColumn<T>>>();
        this.columns = Object.freeze(columnDefs.map((def) => {
            const colId = def.colId ?? String(def.key);
            if (typeof colId !== 'string' || colId.trim().length === 0) {
                throw new Error('Column colId must be a non-empty string');
            }
            if (columnsById.has(colId)) {
                throw new Error(`Duplicate column colId "${colId}"`);
            }

            const width = def.width ?? defaultColDef?.width ?? DEFAULT_WIDTH;
            if (!Number.isFinite(width) || width <= 0) {
                throw new Error(`Column "${String(def.key)}" width must be a positive number`);
            }

            const column = Object.freeze({
                colId,
                key: def.key,
                name: def.name ?? String(def.key),
                width,
                isSortable: def.isSortable ?? defaultColDef?.isSortable ?? false,
                isResizable: def.isResizable ?? defaultColDef?.isResizable ?? false,
                isFilterable: def.isFilterable ?? defaultColDef?.isFilterable ?? false,
                valueGetter: def.valueGetter,
                formatter: def.formatter,
                editor: def.editor,
            });
            columnsById.set(colId, column);
            return column;
        }));
        this.columnsById = columnsById;

        const offsets: number[] = [];
        let acc = 0;
        for (const col of this.columns) {
            offsets.push(acc);
            acc += col.width;
        }
        this.offsets = Object.freeze(offsets);
    }

    getColumns(): readonly Readonly<NormalizedColumn<T>>[] {
        return this.columns;
    }

    getColumnById(colId: string): Readonly<NormalizedColumn<T>> | undefined {
        return this.columnsById.get(colId);
    }

    hasColumn(colId: string): boolean {
        return this.columnsById.has(colId);
    }

    getOffsets(): readonly number[] {
        return this.offsets;
    }

    getTotalWidth(): number {
        return this.columns.reduce((sum, col) => sum + col.width, 0);
    }

    getColumnCount(): number {
        return this.columns.length;
    }

    getVisibleRange(scrollLeft: number, viewportWidth: number, overscan = 2): IndexRange {
        const n = this.columns.length;
        if (!Number.isFinite(scrollLeft) || scrollLeft < 0) {
            throw new Error('scrollLeft must be a finite non-negative number');
        }
        if (!Number.isFinite(viewportWidth) || viewportWidth < 0) {
            throw new Error('viewportWidth must be a finite non-negative number');
        }
        if (!Number.isInteger(overscan) || overscan < 0) {
            throw new Error('column overscan must be a non-negative integer');
        }
        if (n === 0 || viewportWidth === 0) return EMPTY_RANGE;

        const right = scrollLeft + viewportWidth;
        let firstCol = 0;
        while (firstCol < n - 1 && this.offsets[firstCol] + this.columns[firstCol].width <= scrollLeft) {
            firstCol++;
        }

        let lastCol = firstCol;
        while (lastCol < n - 1 && this.offsets[lastCol + 1] < right) {
            lastCol++;
        }

        return {
            first: Math.max(0, firstCol - overscan),
            last: Math.min(n - 1, lastCol + overscan),
        };
    }

    getMaxVisibleColumnCount(viewportWidth: number, overscan = 2): number {
        const n = this.columns.length;
        if (!Number.isFinite(viewportWidth) || viewportWidth < 0) {
            throw new Error('viewportWidth must be a finite non-negative number');
        }
        if (!Number.isInteger(overscan) || overscan < 0) {
            throw new Error('column overscan must be a non-negative integer');
        }
        if (n === 0 || viewportWidth === 0) return 0;

        let rightIndex = 0;
        let maxVisible = 0;

        for (let leftIndex = 0; leftIndex < n; leftIndex++) {
            rightIndex = Math.max(rightIndex, leftIndex);
            const viewportRight = this.offsets[leftIndex] + viewportWidth;
            while (rightIndex < n && this.offsets[rightIndex] < viewportRight) {
                rightIndex++;
            }
            maxVisible = Math.max(maxVisible, rightIndex - leftIndex);
        }

        // One safety slot covers a viewport beginning inside the preceding column.
        return Math.min(n, maxVisible + overscan * 2 + 1);
    }
}
