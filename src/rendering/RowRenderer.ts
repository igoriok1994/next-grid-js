import type { IndexRange, VerticalScrollState, FocusPosition } from '../types';
import type { ColumnModel, NormalizedColumn } from '../model/ColumnModel';
import type { CellSlot, RowPool, RowSlot, RowSurface } from './RowPool';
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

export interface RowSurfaceContext {
    readonly centerCanvasWidth: number;
}

interface RowBinding<T extends object> {
    readonly column: Readonly<NormalizedColumn<T>>;
    readonly columnIndex: number;
    readonly visualIndex: number;
    readonly logicalIndex: number;
    readonly surface: RowSurface;
    readonly left: number;
}

let rendererSequence = 0;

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
    private readonly idPrefix = `next-grid-rows-${++rendererSequence}`;

    constructor(
        private readonly pool: RowPool,
        private readonly columnModel: ColumnModel<T>,
        private readonly valueService: ValueService<T>,
        private readonly bodyContent: HTMLElement,
        private rowHeight: number,
        private readonly headerRowCount = 1,
    ) {}

    setRowHeight(height: number): void {
        if (!Number.isSafeInteger(height) || height <= 0)
            throw new Error('Row height must be a positive integer');
        this.rowHeight = height;
    }

    getActiveRows(): ReadonlyMap<number, RowSlot> {
        return this.activeRows;
    }

    getBoundCell(displayIndex: number, colId: string): HTMLElement | null {
        return this.getBoundCellInfo(displayIndex, colId)?.element ?? null;
    }

    getBoundCellInfo(displayIndex: number, colId: string): Readonly<CellSlot> | null {
        const row = this.activeRows.get(displayIndex);
        if (!row) return null;
        const column = this.columnModel.getProcessingIndex(colId);
        const cell = column === undefined ? undefined : row.activeCells.get(column);
        return cell?.colId === colId && cell.displayIndex === displayIndex ? cell : null;
    }

    paintFocus(position: Readonly<FocusPosition>, version: number): number {
        let writes = 0;
        for (const row of this.activeRows.values())
            for (const cell of row.activeCells.values()) {
                const active =
                    position?.kind === 'cell' &&
                    position.displayIndex === row.displayIndex &&
                    position.colId === cell.colId;
                if (cell.focusActive !== active) {
                    cell.element.classList.toggle('grid-focus-active', active);
                    cell.focusActive = active;
                    writes++;
                }
                cell.focusVersion = version;
            }
        return writes;
    }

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
        surfaces?: Readonly<RowSurfaceContext>,
    ): Readonly<RowRenderResult> {
        if (
            surfaces &&
            (!Number.isFinite(surfaces.centerCanvasWidth) || surfaces.centerCanvasWidth < 0)
        )
            throw new Error('Row surface center canvas width must be nonnegative and finite');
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
        const bindings = this.prepareBindings(columnRange, surfaces);
        const desired = new Set(bindings.map((binding) => binding.columnIndex));
        for (let displayIndex = rowRange.first; displayIndex <= rowRange.last; displayIndex++) {
            let slot = this.activeRows.get(displayIndex);
            if (!slot) {
                slot = this.pool.acquireRow();
                this.activeRows.set(displayIndex, slot);
            }

            const sourceIndex = rowModel.getSourceIndex(displayIndex) ?? displayIndex;
            if (this.bindRow(slot, displayIndex, sourceIndex, verticalScroll)) {
                this.stats.rowLayoutWrites += slot.fragments ? 3 : 1;
            }
            this.syncCells(
                slot,
                displayIndex,
                sourceIndex,
                rowModel.getRow(displayIndex),
                bindings,
                dataVersion,
                mappingVersion,
                errors,
                desired,
            );
            if (surfaces) this.bindAriaOwnership(slot, bindings);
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
            slot.top === top &&
            slot.height === this.rowHeight
        ) {
            return false;
        }

        slot.displayIndex = displayIndex;
        slot.sourceIndex = sourceIndex;
        slot.top = top;
        slot.height = this.rowHeight;
        const bind = (element: HTMLElement): void => {
            element.style.display = 'block';
            element.style.height = `${this.rowHeight}px`;
            element.style.transform = `translateY(${top}px) translateZ(0)`;
            element.dataset.rowIndex = String(displayIndex);
            element.dataset.sourceIndex = String(sourceIndex);
        };
        bind(slot.element);
        if (slot.fragments) {
            bind(slot.fragments.start);
            bind(slot.fragments.end);
        }
        return true;
    }

    private syncCells(
        slot: RowSlot,
        displayIndex: number,
        sourceIndex: number,
        rowData: T | undefined,
        bindings: readonly RowBinding<T>[],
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

        for (const binding of bindings) {
            const columnIndex = binding.columnIndex;
            let cell = slot.activeCells.get(columnIndex);
            if (!cell) {
                cell = this.pool.acquireCell(slot, columnIndex);
            }
            const moved = this.pool.placeCell(slot, cell, binding.surface);
            if (this.bindCellLayout(cell, binding) || moved) this.stats.cellLayoutWrites++;
            try {
                if (
                    this.bindCellContent(
                        cell,
                        displayIndex,
                        sourceIndex,
                        rowData,
                        dataVersion,
                        mappingVersion,
                    )
                ) {
                    this.stats.cellContentWrites++;
                }
            } catch (error) {
                if (!(error instanceof GridValueError)) throw error;
                if (
                    this.bindCellError(
                        cell,
                        error,
                        displayIndex,
                        sourceIndex,
                        rowData !== undefined,
                        dataVersion,
                        mappingVersion,
                    )
                ) {
                    errors.push(error);
                }
                this.stats.cellContentWrites++;
            }
        }
    }

    private bindCellLayout(cell: CellSlot, binding: RowBinding<T>): boolean {
        const layout = this.columnModel.getLayoutSnapshot();
        const column = binding.column;
        const offset = binding.left;
        if (
            cell.layoutVersion === layout.layoutVersion &&
            cell.left === offset &&
            cell.width === column.width &&
            cell.colId === column.colId
        )
            return false;
        const changed =
            cell.left !== offset || cell.width !== column.width || cell.colId !== column.colId;
        cell.element.style.display = 'flex';
        if (cell.width !== column.width) cell.element.style.width = `${column.width}px`;
        if (cell.left !== offset) cell.element.style.left = `${offset}px`;
        cell.element.dataset.columnIndex = String(binding.visualIndex);
        cell.element.dataset.columnId = column.colId;
        cell.colId = column.colId;
        cell.width = column.width;
        cell.left = offset;
        cell.layoutVersion = layout.layoutVersion;
        return changed;
    }

    private prepareBindings(
        range: IndexRange,
        surfaces?: Readonly<RowSurfaceContext>,
    ): readonly RowBinding<T>[] {
        const layout = this.columnModel.getLayoutSnapshot();
        const bindings: RowBinding<T>[] = [];
        const partitions = surfaces
            ? [
                  {
                      surface: 'start' as const,
                      partition: layout.start,
                      range: layout.start.renderRange,
                      base: 0,
                  },
                  {
                      surface: 'center' as const,
                      partition: layout.center,
                      range,
                      base: layout.start.columns.length,
                  },
                  {
                      surface: 'end' as const,
                      partition: layout.end,
                      range: layout.end.renderRange,
                      base: layout.start.columns.length + layout.center.columns.length,
                  },
              ]
            : [{ surface: 'center' as const, partition: layout.center, range, base: 0 }];
        for (const { surface, partition, range, base } of partitions) {
            for (let index = range.first; index <= range.last; index++) {
                const column = partition.columns[index];
                const columnIndex = this.columnModel.getProcessingIndex(column.colId);
                if (columnIndex === undefined) throw new Error(`Missing column "${column.colId}"`);
                const canvasWidth =
                    surface === 'center'
                        ? (surfaces?.centerCanvasWidth ?? partition.totalWidth)
                        : partition.totalWidth;
                const left =
                    surfaces && layout.context.direction === 'rtl'
                        ? canvasWidth - partition.offsets[index] - column.width
                        : partition.offsets[index];
                bindings.push({
                    surface,
                    column,
                    columnIndex,
                    visualIndex: index,
                    logicalIndex: base + index + 1,
                    left,
                });
            }
        }
        return bindings;
    }

    private bindAriaOwnership(slot: RowSlot, bindings: readonly RowBinding<T>[]): void {
        if (slot.ariaDisplayIndex !== slot.displayIndex) {
            slot.element.id = `${this.idPrefix}-row-${slot.displayIndex}`;
            slot.element.setAttribute('role', 'row');
            slot.element.setAttribute(
                'aria-rowindex',
                String(slot.displayIndex + this.headerRowCount + 1),
            );
            slot.fragments?.start.setAttribute('role', 'presentation');
            slot.fragments?.end.setAttribute('role', 'presentation');
            slot.ariaDisplayIndex = slot.displayIndex;
        }
        const ids: string[] = [];
        for (const binding of bindings) {
            const cell = slot.activeCells.get(binding.columnIndex)!;
            if (cell.ariaDisplayIndex !== slot.displayIndex) {
                cell.ariaId = `${this.idPrefix}-cell-${slot.displayIndex}-${binding.columnIndex}`;
                cell.element.id = cell.ariaId;
                cell.element.setAttribute('role', 'gridcell');
                cell.ariaDisplayIndex = slot.displayIndex;
            }
            if (cell.ariaColumnIndex !== binding.logicalIndex) {
                cell.element.setAttribute('aria-colindex', String(binding.logicalIndex));
                cell.ariaColumnIndex = binding.logicalIndex;
            }
            ids.push(cell.ariaId!);
        }
        const owns = ids.join(' ');
        if (slot.ariaOwns !== owns) {
            slot.element.setAttribute('aria-owns', owns);
            slot.ariaOwns = owns;
        }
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

        const content =
            rowData === undefined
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
