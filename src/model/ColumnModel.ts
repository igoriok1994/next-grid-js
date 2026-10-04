import type {
    CellDataType,
    ColumnDef,
    ComparatorParams,
    FilterPredicateParams,
    QuickFilterTextGetterParams,
    ValueFormatterParams,
    ValueGetterParams,
    IndexRange,
} from '../types';

const DEFAULT_WIDTH = 150;
const EMPTY_RANGE: IndexRange = { first: 0, last: -1 };
const CELL_DATA_TYPES = new Set<CellDataType>([
    'auto',
    'text',
    'number',
    'boolean',
    'date',
    'dateTime',
]);

export interface NormalizedColumn<T extends object> {
    readonly colId: string;
    readonly key: keyof T & string;
    readonly name: string;
    readonly width: number;
    readonly cellDataType: CellDataType;
    readonly isSortable: boolean;
    readonly isResizable: boolean;
    readonly isFilterable: boolean;
    readonly valueVersion: number;
    readonly valueGetter?: (params: ValueGetterParams<T>) => unknown;
    readonly formatter?: (params: ValueFormatterParams<T>) => string;
    readonly comparator?: (params: ComparatorParams<T>) => number;
    readonly quickFilterTextGetter?: (params: QuickFilterTextGetterParams<T>) => string;
    readonly filterPredicate?: (params: FilterPredicateParams<T>) => boolean;
    readonly editor?: (value: unknown, row: T) => HTMLElement;
}

export class ColumnModel<T extends object> {
    private readonly columns: readonly Readonly<NormalizedColumn<T>>[];
    private readonly columnsById: ReadonlyMap<string, Readonly<NormalizedColumn<T>>>;
    private readonly offsets: readonly number[];
    private readonly totalWidth: number;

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

            const cellDataType = def.cellDataType ?? defaultColDef?.cellDataType ?? 'auto';
            if (!CELL_DATA_TYPES.has(cellDataType)) {
                throw new Error(`Column "${colId}" has an unsupported cellDataType`);
            }

            const isSortable = def.isSortable ?? defaultColDef?.isSortable ?? false;
            const isResizable = def.isResizable ?? defaultColDef?.isResizable ?? false;
            const isFilterable = def.isFilterable ?? defaultColDef?.isFilterable ?? false;
            assertBoolean(isSortable, colId, 'isSortable');
            assertBoolean(isResizable, colId, 'isResizable');
            assertBoolean(isFilterable, colId, 'isFilterable');

            const valueGetter = def.valueGetter;
            const formatter = def.formatter;
            const comparator = def.comparator;
            const quickFilterTextGetter = def.quickFilterTextGetter;
            const filterPredicate = def.filterPredicate;
            const editor = def.editor;
            assertOptionalFunction(valueGetter, colId, 'valueGetter');
            assertOptionalFunction(formatter, colId, 'formatter');
            assertOptionalFunction(comparator, colId, 'comparator');
            assertOptionalFunction(quickFilterTextGetter, colId, 'quickFilterTextGetter');
            assertOptionalFunction(filterPredicate, colId, 'filterPredicate');
            assertOptionalFunction(editor, colId, 'editor');

            const column = Object.freeze({
                colId,
                key: def.key,
                name: def.name ?? String(def.key),
                width,
                cellDataType,
                isSortable,
                isResizable,
                isFilterable,
                valueVersion: 0,
                valueGetter,
                formatter,
                comparator,
                quickFilterTextGetter,
                filterPredicate,
                editor,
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
        this.totalWidth = acc;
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
        return this.totalWidth;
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

function assertBoolean(value: unknown, colId: string, name: string): asserts value is boolean {
    if (typeof value !== 'boolean') {
        throw new Error(`Column "${colId}" ${name} must be a boolean`);
    }
}

function assertOptionalFunction(value: unknown, colId: string, name: string): void {
    if (value !== undefined && typeof value !== 'function') {
        throw new Error(`Column "${colId}" ${name} must be a function`);
    }
}
