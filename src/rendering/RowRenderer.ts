import type { IndexRange, VerticalScrollState } from '../types';
import type { ColumnModel } from '../model/ColumnModel';
import type { CellSlot, RowPool, RowSlot } from './RowPool';
import type { RenderableRowModel } from '../model/RowModel';
import { GridValueError, type ValueService } from '../model/ValueService';

export interface RowRenderStats {
    rowLayoutWrites: number;
    cellLayoutWrites: number;
    cellContentWrites: number;
}

export interface RowRenderResult extends RowRenderStats {
    readonly errors: readonly GridValueError[];
}

export class RowRenderer<T extends object> {
    private readonly activeRows = new Map<number, RowSlot>();
    private readonly stats: RowRenderStats = {
        rowLayoutWrites: 0,
        cellLayoutWrites: 0,
        cellContentWrites: 0,
    };
    private canvasHeight = -1;
    private activeRowModel: RenderableRowModel<T> | null = null;
    private rowModelVersion = 0;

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
        rowModel: RenderableRowModel<T>,
        rowRange: IndexRange,
        columnRange: IndexRange,
        verticalScroll: VerticalScrollState,
    ): Readonly<RowRenderResult> {
        const errors: GridValueError[] = [];
        this.stats.rowLayoutWrites = 0;
        this.stats.cellLayoutWrites = 0;
        this.stats.cellContentWrites = 0;
        if (this.activeRowModel !== rowModel) {
            this.activeRowModel = rowModel;
            this.rowModelVersion++;
        }
        this.releaseRowsOutside(rowRange);
        if (rowRange.last < rowRange.first) return this.createResult(errors);

        const dataVersion = rowModel.getDataVersion();
        const mappingVersion = rowModel.getMappingVersion();
        const desired = new Set<number>();
        const layout = this.columnModel.getLayoutSnapshot();
        for (let i = columnRange.first; i <= columnRange.last; i++) {
            const index = this.columnModel.getProcessingIndex(layout.center.columns[i].colId);
            if (index !== undefined) desired.add(index);
        }
        for (
            let displayIndex = rowRange.first;
            displayIndex <= rowRange.last;
            displayIndex++
        ) {
            let slot = this.activeRows.get(displayIndex);
            if (!slot) {
                slot = this.pool.acquireRow();
                this.activeRows.set(displayIndex, slot);
            }

            const sourceIndex = rowModel.getSourceIndex(displayIndex) ?? displayIndex;
            if (this.bindRow(slot, displayIndex, sourceIndex, verticalScroll)) {
                this.stats.rowLayoutWrites++;
            }
            this.syncCells(
                slot,
                displayIndex,
                sourceIndex,
                rowModel.getRow(displayIndex),
                columnRange,
                dataVersion,
                mappingVersion,
                errors,
                desired,
            );
        }
        return this.createResult(errors);
    }

    destroy(): void {
        for (const slot of this.activeRows.values()) {
            this.pool.releaseRow(slot);
        }
        this.activeRows.clear();
        this.activeRowModel = null;
    }

    private releaseRowsOutside(range: IndexRange): void {
        for (const [displayIndex, slot] of this.activeRows) {
            if (displayIndex < range.first || displayIndex > range.last) {
                this.activeRows.delete(displayIndex);
                this.pool.releaseRow(slot);
            }
        }
    }

    private bindRow(
        slot: RowSlot,
        displayIndex: number,
        sourceIndex: number,
        verticalScroll: VerticalScrollState,
    ): boolean {
        const top =
            displayIndex * this.rowHeight -
            verticalScroll.logicalScrollTop +
            verticalScroll.physicalScrollTop;
        if (
            slot.displayIndex === displayIndex &&
            slot.sourceIndex === sourceIndex &&
            slot.top === top
        ) {
            return false;
        }

        slot.displayIndex = displayIndex;
        slot.sourceIndex = sourceIndex;
        slot.top = top;
        slot.element.style.display = 'block';
        slot.element.style.transform = `translateY(${top}px) translateZ(0)`;
        slot.element.dataset.rowIndex = String(displayIndex);
        slot.element.dataset.sourceIndex = String(sourceIndex);
        return true;
    }

    private syncCells(
        slot: RowSlot,
        displayIndex: number,
        sourceIndex: number,
        rowData: T | undefined,
        range: IndexRange,
        dataVersion: number,
        mappingVersion: number,
        errors: GridValueError[],
        desired: ReadonlySet<number>,
    ): void {
        for (const columnIndex of slot.activeCells.keys()) {
            if (!desired.has(columnIndex)) {
                this.pool.releaseCell(slot, columnIndex);
            }
        }

        if (range.last < range.first) return;

        const layout = this.columnModel.getLayoutSnapshot();
        for (let visualIndex = range.first; visualIndex <= range.last; visualIndex++) {
            const column = layout.center.columns[visualIndex];
            const columnIndex = this.columnModel.getProcessingIndex(column.colId);
            if (columnIndex === undefined) throw new Error(`Missing column "${column.colId}"`);
            let cell = slot.activeCells.get(columnIndex);
            if (!cell) {
                cell = this.pool.acquireCell(slot, columnIndex);
            }
            if (this.bindCellLayout(cell, visualIndex)) this.stats.cellLayoutWrites++;
            try {
                if (this.bindCellContent(
                    cell,
                    displayIndex,
                    sourceIndex,
                    rowData,
                    dataVersion,
                    mappingVersion,
                )) {
                    this.stats.cellContentWrites++;
                }
            } catch (error) {
                if (!(error instanceof GridValueError)) throw error;
                if (this.bindCellError(
                    cell,
                    error,
                    displayIndex,
                    sourceIndex,
                    rowData !== undefined,
                    dataVersion,
                    mappingVersion,
                )) {
                    errors.push(error);
                }
                this.stats.cellContentWrites++;
            }
        }
    }

    private bindCellLayout(cell: CellSlot, visualIndex: number): boolean {
        const layout = this.columnModel.getLayoutSnapshot();
        if (cell.layoutVersion === layout.layoutVersion) return false;
        const column = layout.center.columns[visualIndex];
        const offset = layout.center.offsets[visualIndex];
        const changed = cell.left !== offset || cell.width !== column.width || cell.colId !== column.colId;
        cell.element.style.display = 'flex';
        if (cell.width !== column.width) cell.element.style.width = `${column.width}px`;
        if (cell.left !== offset) cell.element.style.left = `${offset}px`;
        cell.element.dataset.columnIndex = String(visualIndex);
        cell.element.dataset.columnId = column.colId;
        cell.colId = column.colId; cell.width = column.width; cell.left = offset;
        cell.layoutVersion = layout.layoutVersion;
        return changed;
    }

    private bindCellContent(
        cell: CellSlot,
        displayIndex: number,
        sourceIndex: number,
        rowData: T | undefined,
        dataVersion: number,
        mappingVersion: number,
    ): boolean {
        const hasData = rowData !== undefined;
        const column = this.columnModel.getColumns()[cell.columnIndex];
        if (
            cell.displayIndex === displayIndex &&
            cell.rowModelVersion === this.rowModelVersion &&
            cell.dataVersion === dataVersion &&
            cell.mappingVersion === mappingVersion &&
            cell.valueVersion === column.valueVersion &&
            cell.hasData === hasData
        ) {
            return false;
        }

        const content = rowData === undefined
            ? ''
            : this.valueService.formatValue(column, rowData, sourceIndex);
        cell.element.textContent = content;
        this.clearCellError(cell);
        cell.displayIndex = displayIndex;
        cell.rowModelVersion = this.rowModelVersion;
        cell.dataVersion = dataVersion;
        cell.mappingVersion = mappingVersion;
        cell.valueVersion = column.valueVersion;
        cell.hasData = hasData;
        return true;
    }

    private bindCellError(
        cell: CellSlot,
        error: GridValueError,
        displayIndex: number,
        sourceIndex: number,
        hasData: boolean,
        dataVersion: number,
        mappingVersion: number,
    ): boolean {
        const column = this.columnModel.getColumns()[cell.columnIndex];
        const identity = [
            error.operation,
            error.colId,
            sourceIndex,
            dataVersion,
            mappingVersion,
            column.valueVersion,
            error.message,
        ].join('\u0000');
        const changed = cell.errorIdentity !== identity;

        cell.element.textContent = '';
        cell.element.classList.add('grid-cell-error');
        cell.element.setAttribute('aria-invalid', 'true');
        cell.displayIndex = displayIndex;
        cell.rowModelVersion = this.rowModelVersion;
        cell.dataVersion = dataVersion;
        cell.mappingVersion = mappingVersion;
        cell.valueVersion = column.valueVersion;
        cell.hasData = hasData;
        cell.errorIdentity = identity;
        return changed;
    }

    private clearCellError(cell: CellSlot): void {
        if (cell.errorIdentity === null) return;
        cell.errorIdentity = null;
        cell.element.classList.remove('grid-cell-error');
        cell.element.removeAttribute('aria-invalid');
    }

    private createResult(errors: readonly GridValueError[]): Readonly<RowRenderResult> {
        return Object.freeze({
            rowLayoutWrites: this.stats.rowLayoutWrites,
            cellLayoutWrites: this.stats.cellLayoutWrites,
            cellContentWrites: this.stats.cellContentWrites,
            errors: Object.freeze([...errors]),
        });
    }
}
