import type { IndexRange, VerticalScrollState } from '../types';
import type { ColumnModel } from './ColumnModel';
import type { CellSlot, RowPool, RowSlot } from './RowPool';
import type { RowModel } from './RowModel';

export class RowRenderer<T extends Record<string, unknown>> {
    private readonly activeRows = new Map<number, RowSlot>();

    constructor(
        private readonly pool: RowPool,
        private readonly columnModel: ColumnModel<T>,
        private readonly bodyContent: HTMLElement,
        private readonly rowHeight: number,
    ) {}

    setCanvasHeight(height: number): void {
        this.bodyContent.style.height = `${height}px`;
    }

    render(
        rowModel: RowModel<T>,
        rowRange: IndexRange,
        columnRange: IndexRange,
        verticalScroll: VerticalScrollState,
    ): void {
        this.releaseRowsOutside(rowRange);
        if (rowRange.last < rowRange.first) return;

        const dataVersion = rowModel.getDataVersion();
        for (let rowIndex = rowRange.first; rowIndex <= rowRange.last; rowIndex++) {
            let slot = this.activeRows.get(rowIndex);
            if (!slot) {
                slot = this.pool.acquireRow();
                this.activeRows.set(rowIndex, slot);
            }

            this.bindRow(slot, rowIndex, verticalScroll);
            const rowData = rowModel.getRow(rowIndex);
            this.syncCells(slot, rowIndex, rowData, columnRange, dataVersion);
        }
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

    private bindRow(
        slot: RowSlot,
        rowIndex: number,
        verticalScroll: VerticalScrollState,
    ): void {
        const top =
            rowIndex * this.rowHeight -
            verticalScroll.logicalScrollTop +
            verticalScroll.physicalScrollTop;
        if (slot.rowIndex === rowIndex && slot.top === top) return;

        slot.rowIndex = rowIndex;
        slot.top = top;
        slot.element.style.display = 'block';
        slot.element.style.transform = `translateY(${top}px) translateZ(0)`;
        slot.element.dataset.rowIndex = String(rowIndex);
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
            }
            this.bindCellContent(cell, rowIndex, rowData, dataVersion);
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
    ): void {
        const hasData = rowData !== undefined;
        if (
            cell.rowIndex === rowIndex &&
            cell.dataVersion === dataVersion &&
            cell.hasData === hasData
        ) {
            return;
        }

        const column = this.columnModel.getColumns()[cell.columnIndex];
        if (rowData === undefined) {
            cell.element.textContent = '';
        } else {
            const value = column.valueGetter ? column.valueGetter(rowData) : rowData[column.field];
            cell.element.textContent = column.formatter
                ? column.formatter(value, rowData)
                : String(value ?? '');
        }
        cell.rowIndex = rowIndex;
        cell.dataVersion = dataVersion;
        cell.hasData = hasData;
    }
}
