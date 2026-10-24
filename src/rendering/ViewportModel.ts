import type { IndexRange, VerticalScrollState, ViewportSnapshot } from '../types';
import type { ColumnModel } from '../model/ColumnModel';

const EMPTY_RANGE: IndexRange = { first: 0, last: -1 };
const DEFAULT_MAX_PHYSICAL_HEIGHT = 16_000_000;

export class ViewportModel {
    private snapshot: ViewportSnapshot = {
        scrollTop: 0,
        scrollLeft: 0,
        width: 0,
        height: 0,
    };
    private readonly rowHeight: number;
    private readonly rowOverscan: number;
    private readonly columnOverscan: number;
    private readonly maxPhysicalHeight: number;

    constructor(
        rowHeight: number,
        rowOverscan = 8,
        columnOverscan = 2,
        maxPhysicalHeight = DEFAULT_MAX_PHYSICAL_HEIGHT,
    ) {
        if (!Number.isFinite(rowHeight) || rowHeight <= 0) {
            throw new Error('rowHeight must be a positive number');
        }
        this.assertOverscan(rowOverscan, 'row');
        this.assertOverscan(columnOverscan, 'column');
        if (!Number.isFinite(maxPhysicalHeight) || maxPhysicalHeight <= 0) {
            throw new Error('maxPhysicalHeight must be a positive number');
        }
        this.rowHeight = rowHeight;
        this.rowOverscan = rowOverscan;
        this.columnOverscan = columnOverscan;
        this.maxPhysicalHeight = maxPhysicalHeight;
    }

    update(snapshot: ViewportSnapshot): void {
        this.assertMetric(snapshot.scrollTop, 'scrollTop');
        this.assertMetric(snapshot.scrollLeft, 'scrollLeft');
        this.assertMetric(snapshot.width, 'viewport width');
        this.assertMetric(snapshot.height, 'viewport height');
        this.snapshot = { ...snapshot };
    }

    getSnapshot(): Readonly<ViewportSnapshot> {
        return this.snapshot;
    }

    getRowRange(rowCount: number): IndexRange {
        if (!Number.isSafeInteger(rowCount) || rowCount < 0) {
            throw new Error('rowCount must be a non-negative safe integer');
        }
        if (rowCount === 0 || this.snapshot.height === 0) return EMPTY_RANGE;

        const logicalScrollTop = this.getVerticalScrollState(rowCount).logicalScrollTop;
        const firstVisible = Math.floor(logicalScrollTop / this.rowHeight);
        const lastVisible =
            Math.ceil((logicalScrollTop + this.snapshot.height) / this.rowHeight) - 1;

        return {
            first: Math.max(0, firstVisible - this.rowOverscan),
            last: Math.min(rowCount - 1, lastVisible + this.rowOverscan),
        };
    }

    getColumnRange<T extends object>(columnModel: ColumnModel<T>): IndexRange {
        return columnModel.getVisibleRange(
            this.snapshot.scrollLeft,
            this.snapshot.width,
            this.columnOverscan,
        );
    }

    getRequiredRowCapacity(): number {
        if (this.snapshot.height === 0) return 0;
        return Math.ceil(this.snapshot.height / this.rowHeight) + this.rowOverscan * 2 + 1;
    }

    getColumnOverscan(): number {
        return this.columnOverscan;
    }

    getPhysicalCanvasHeight(rowCount: number): number {
        this.assertRowCount(rowCount);
        return Math.min(rowCount * this.rowHeight, this.maxPhysicalHeight);
    }

    getVerticalScrollState(rowCount: number): VerticalScrollState {
        this.assertRowCount(rowCount);
        const logicalHeight = rowCount * this.rowHeight;
        const physicalHeight = Math.min(logicalHeight, this.maxPhysicalHeight);
        const logicalMaxScroll = Math.max(0, logicalHeight - this.snapshot.height);
        const physicalMaxScroll = Math.max(0, physicalHeight - this.snapshot.height);
        const physicalScrollTop = Math.min(this.snapshot.scrollTop, physicalMaxScroll);

        if (logicalMaxScroll === 0 || physicalMaxScroll === 0) {
            return { logicalScrollTop: 0, physicalScrollTop };
        }

        return {
            logicalScrollTop:
                physicalHeight === logicalHeight
                    ? physicalScrollTop
                    : (physicalScrollTop / physicalMaxScroll) * logicalMaxScroll,
            physicalScrollTop,
        };
    }

    getPhysicalScrollTop(logicalScrollTop: number, rowCount: number): number {
        this.assertRowCount(rowCount);
        if (!Number.isFinite(logicalScrollTop)) throw new Error('Logical scrollTop must be finite');
        const logicalHeight = rowCount * this.rowHeight;
        const logicalMax = Math.max(0, logicalHeight - this.snapshot.height);
        const physicalMax = Math.max(
            0,
            Math.min(logicalHeight, this.maxPhysicalHeight) - this.snapshot.height,
        );
        if (logicalMax === 0 || physicalMax === 0) return 0;
        if (logicalMax === physicalMax) return Math.max(0, Math.min(logicalMax, logicalScrollTop));
        return (Math.max(0, Math.min(logicalMax, logicalScrollTop)) / logicalMax) * physicalMax;
    }

    getRowHeight(): number {
        return this.rowHeight;
    }

    private assertMetric(value: number, name: string): void {
        if (!Number.isFinite(value) || value < 0) {
            throw new Error(`${name} must be a finite non-negative number`);
        }
    }

    private assertOverscan(value: number, axis: string): void {
        if (!Number.isInteger(value) || value < 0) {
            throw new Error(`${axis} overscan must be a non-negative integer`);
        }
    }

    private assertRowCount(rowCount: number): void {
        if (!Number.isSafeInteger(rowCount) || rowCount < 0) {
            throw new Error('rowCount must be a non-negative safe integer');
        }
        if (
            !Number.isFinite(rowCount * this.rowHeight) ||
            rowCount * this.rowHeight > Number.MAX_SAFE_INTEGER
        ) {
            throw new Error('Logical grid height exceeds safe numeric precision');
        }
    }
}
