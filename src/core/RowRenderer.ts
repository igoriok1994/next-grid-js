import type { IndexRange, VerticalScrollState } from '../types';
import type { ColumnModel } from './ColumnModel';
import type { CellSlot, RowPool, RowSlot } from './RowPool';
import type { RowModel } from './RowModel';
import type { ValueService } from './ValueService';

export interface RowRenderStats {
    rowLayoutWrites: number;
    cellLayoutWrites: number;
    cellContentWrites: number;
}

export class RowRenderer<T extends Record<string, unknown>> {
    private readonly activeRows = new Map<number, RowSlot>();
    private readonly stats: RowRenderStats = {
        rowLayoutWrites: 0,
        cellLayoutWrites: 0,
        cellContentWrites: 0,
    };
    private canvasHeight = -1;

    constructor(
        private readonly pool: RowPool,
        private readonly columnModel: ColumnModel<T>,
        private readonly valueService: ValueService<T>,
        private readonly bodyContent: HTMLElement,
        private readonly rowHeight: number,
    ) {}

    setCanvasHeight(height: number): boolean {
        if (this.canvasHeight === height) return false;
        this.canvasHeight = height;
        this.bodyContent.style.height = `${height}px`;
        return true;
    }

    render(
        rowModel: RowModel<T>,
        rowRange: IndexRange,
        columnRange: IndexRange,
        verticalScroll: VerticalScrollState,
    ): Readonly<RowRenderStats> {
        this.stats.rowLayoutWrites = 0;
        this.stats.cellLayoutWrites = 0;
        this.stats.cellContentWrites = 0;
        this.releaseRowsOutside(rowRange);
        if (rowRange.last < rowRange.first) return this.stats;

        const dataVersion = rowModel.getDataVersion();
        for (let rowIndex = rowRange.first; rowIndex <= rowRange.last; rowIndex++) {
            let slot = this.activeRows.get(rowIndex);
            if (!slot) {
                slot = this.pool.acquireRow();
                this.activeRows.set(rowIndex, slot);
            }

            if (this.bindRow(slot, rowIndex, verticalScroll)) {
                this.stats.rowLayoutWrites++;
            }
            const rowData = rowModel.getRow(rowIndex);
            this.syncCells(slot, rowIndex, rowData, columnRange, dataVersion);
        }
        return this.stats;
    }

    destroy(): void {
        for (const slot of this.activeRows.values()) {
            this.pool.releaseRow(slot);
        }
        this.activeRows.clear();
    }

    private releaseRowsOutside(range: IndexRange): void {
        for (const [rowIndex, slot] of this.activeRows) {
            if (rowIndex < range.first || rowIndex > range.last) {
                this.activeRows.delete(rowIndex);
                this.pool.releaseRow(slot);
            }
        }
    }

    private bindRow(slot: RowSlot, rowIndex: number, verticalScroll: VerticalScrollState): boolean {
        const top =
            rowIndex * this.rowHeight -
            verticalScroll.logicalScrollTop +
            verticalScroll.physicalScrollTop;
        if (slot.rowIndex === rowIndex && slot.top === top) return false;

        slot.rowIndex = rowIndex;
        slot.top = top;
        slot.element.style.display = 'block';
        slot.element.style.transform = `translateY(${top}px) translateZ(0)`;
        slot.element.dataset.rowIndex = String(rowIndex);
        return true;
    }

    private syncCells(
        slot: RowSlot,
        rowIndex: number,
        rowData: T | undefined,
        range: IndexRange,
        dataVersion: number,
    ): void {
        for (const columnIndex of slot.activeCells.keys()) {
            if (columnIndex < range.first || columnIndex > range.last) {
                this.pool.releaseCell(slot, columnIndex);
            }
        }

        if (range.last < range.first) return;

        for (let columnIndex = range.first; columnIndex <= range.last; columnIndex++) {
            let cell = slot.activeCells.get(columnIndex);
            if (!cell) {
                cell = this.pool.acquireCell(slot, columnIndex);
                this.bindCellLayout(cell, columnIndex);
                this.stats.cellLayoutWrites++;
            }
            if (this.bindCellContent(cell, rowIndex, rowData, dataVersion)) {
                this.stats.cellContentWrites++;
            }
        }
    }

    private bindCellLayout(cell: CellSlot, columnIndex: number): void {
        const column = this.columnModel.getColumns()[columnIndex];
        const offset = this.columnModel.getOffsets()[columnIndex];
        cell.element.style.display = 'flex';
        cell.element.style.width = `${column.width}px`;
        cell.element.style.left = `${offset}px`;
        cell.element.dataset.columnIndex = String(columnIndex);
    }

    private bindCellContent(
        cell: CellSlot,
        rowIndex: number,
        rowData: T | undefined,
        dataVersion: number,
    ): boolean {
        const hasData = rowData !== undefined;
        const column = this.columnModel.getColumns()[cell.columnIndex];
        if (
            cell.rowIndex === rowIndex &&
            cell.dataVersion === dataVersion &&
            cell.valueVersion === column.valueVersion &&
            cell.hasData === hasData
        ) {
            return false;
        }

        const content = rowData === undefined
            ? ''
            : this.valueService.formatValue(column, rowData, rowIndex);
        cell.element.textContent = content;
        cell.rowIndex = rowIndex;
        cell.dataVersion = dataVersion;
        cell.valueVersion = column.valueVersion;
        cell.hasData = hasData;
        return true;
    }
}
