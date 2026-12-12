import type { IndexRange, VerticalScrollState, ViewportSnapshot } from '../types';
import type { ColumnModel } from '../model/ColumnModel';
import { UniformRowGeometry, type RowGeometry } from './RowGeometry.ts';
import { rowPoolCapacity } from './LayoutCapacity.ts';

const EMPTY_RANGE: IndexRange = { first: 0, last: -1 };
const DEFAULT_MAX_PHYSICAL_HEIGHT = 16_000_000;

export class ViewportModel {
    private snapshot: ViewportSnapshot = {
        scrollTop: 0,
        scrollLeft: 0,
        width: 0,
        height: 0,
    };
    private rowHeight: number;
    /** Bumped with each new row height, so caches keyed on the geometry revision drop. */
    private uniformRevision = 0;
    private readonly rowOverscan: number;
    private readonly columnOverscan: number;
    private readonly maxPhysicalHeight: number;
    private geometry: RowGeometry | null = null;
    private indexedGeometry: RowGeometry | null = null;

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

    getRowRange(rowCount: number, geometry = this.getRowGeometry(rowCount)): IndexRange {
        if (rowCount === 0 || this.snapshot.height === 0) return EMPTY_RANGE;

        const logicalScrollTop = this.getVerticalScrollState(rowCount, geometry).logicalScrollTop;
        const firstVisible = geometry.slotAt(logicalScrollTop) ?? geometry.slotCount - 1;
        const end = logicalScrollTop + this.snapshot.height;
        const endSlot = geometry.slotAt(end);
        const lastVisible =
            endSlot === null
                ? geometry.slotCount - 1
                : geometry.offsetOf(endSlot) === end
                  ? endSlot - 1
                  : endSlot;

        return {
            first: geometry.dataRankOf(Math.max(0, firstVisible - this.rowOverscan)),
            last: geometry.dataRankOf(
                Math.min(geometry.slotCount - 1, lastVisible + this.rowOverscan),
            ),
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
        return this.getRequiredRowCapacityFor(this.snapshot.height, this.indexedGeometry);
    }

    getRequiredRowCapacityFor(height: number, geometry: RowGeometry | null): number {
        return rowPoolCapacity(height, geometry?.minHeight ?? this.rowHeight, this.rowOverscan);
    }

    getColumnOverscan(): number {
        return this.columnOverscan;
    }

    getRowOverscan(): number {
        return this.rowOverscan;
    }

    getPhysicalCanvasHeight(rowCount: number, geometry?: RowGeometry): number {
        const candidate =
            geometry ??
            (this.indexedGeometry && this.indexedGeometry.dataCount !== rowCount
                ? new UniformRowGeometry(rowCount, this.rowHeight)
                : this.getRowGeometry(rowCount));
        if (candidate.dataCount !== rowCount) throw new Error('Canvas geometry count mismatch');
        return Math.min(candidate.totalHeight, this.maxPhysicalHeight);
    }

    getVerticalScrollState(
        rowCount: number,
        geometry = this.getRowGeometry(rowCount),
    ): VerticalScrollState {
        const logicalHeight = geometry.totalHeight;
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
        const logicalHeight = this.getRowGeometry(rowCount).totalHeight;
        if (!Number.isFinite(logicalScrollTop)) throw new Error('Logical scrollTop must be finite');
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

    /**
     * Takes a new uniform row height. The uniform geometry is rebuilt on its next read, so
     * logical and physical scroll positions use the new height from then on.
     */
    setRowHeight(height: number): void {
        if (!Number.isFinite(height) || height <= 0) {
            throw new Error('rowHeight must be a positive number');
        }
        if (height === this.rowHeight) return;
        this.rowHeight = height;
        this.uniformRevision++;
        this.geometry = null;
    }

    getRowGeometry(rowCount: number): RowGeometry {
        if (this.indexedGeometry) {
            if (this.indexedGeometry.dataCount !== rowCount)
                throw new Error('Viewport geometry count mismatch');
            return this.indexedGeometry;
        }
        if (!this.geometry || this.geometry.slotCount !== rowCount) {
            this.geometry = new UniformRowGeometry(rowCount, this.rowHeight, this.uniformRevision);
        }
        return this.geometry;
    }

    /** Internal publication seam; callers prepare immutable geometry before acceptance. */
    setRowGeometry(geometry: RowGeometry | null): void {
        if (
            geometry &&
            (!Number.isSafeInteger(geometry.slotCount) ||
                geometry.slotCount < 0 ||
                !Number.isSafeInteger(geometry.dataCount) ||
                geometry.dataCount < 0 ||
                geometry.dataCount > geometry.slotCount ||
                !Number.isFinite(geometry.totalHeight) ||
                geometry.totalHeight < 0 ||
                geometry.totalHeight > Number.MAX_SAFE_INTEGER ||
                !Number.isFinite(geometry.minHeight) ||
                geometry.minHeight < 8)
        )
            throw new Error('Invalid indexed viewport geometry');
        this.indexedGeometry = geometry;
    }

    private assertMetric(value: number, name: string): void {
        if (!Number.isFinite(value) || value < 0) {
            throw new Error(`${name} must be a finite non-negative number`);
        }
    }

    private assertOverscan(value: number, axis: string): void {
        if (!Number.isSafeInteger(value) || value < 0) {
            throw new Error(`${axis} overscan must be a non-negative integer`);
        }
    }
}
