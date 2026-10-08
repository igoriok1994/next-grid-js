export interface CellSlot {
    element: HTMLElement;
    columnIndex: number;
    displayIndex: number;
    rowModelVersion: number;
    dataVersion: number;
    mappingVersion: number;
    valueVersion: number;
    hasData: boolean;
    errorIdentity: string | null;
    colId: string | null;
    layoutVersion: number;
    left: number;
    width: number;
}

export interface RowSlot {
    element: HTMLElement;
    inUse: boolean;
    displayIndex: number;
    sourceIndex: number;
    top: number;
    activeCells: Map<number, CellSlot>;
    freeCells: CellSlot[];
}

export class RowPool {
    private slots: RowSlot[] = [];
    private freeRows: RowSlot[] = [];
    private cellCapacity = 0;

    ensureCapacity(
        container: HTMLElement,
        requiredRows: number,
        requiredCellsPerRow: number,
    ): void {
        this.assertCapacity(requiredRows, 'Row');
        this.assertCapacity(requiredCellsPerRow, 'Cell');

        if (requiredCellsPerRow > this.cellCapacity) {
            for (const slot of this.slots) {
                this.addCellSlots(slot, requiredCellsPerRow - this.cellCapacity);
            }
            this.cellCapacity = requiredCellsPerRow;
        }

        if (requiredRows <= this.slots.length) return;

        const fragment = document.createDocumentFragment();
        for (let i = this.slots.length; i < requiredRows; i++) {
            const slot = this.createRowSlot();
            this.slots.push(slot);
            this.freeRows.push(slot);
            fragment.appendChild(slot.element);
        }
        container.appendChild(fragment);
    }

    acquireRow(): RowSlot {
        const slot = this.freeRows.pop();
        if (!slot) {
            throw new Error('Row pool capacity exhausted');
        }
        slot.inUse = true;
        return slot;
    }

    releaseRow(slot: RowSlot): void {
        if (!slot.inUse) return;

        for (const cell of slot.activeCells.values()) {
            this.resetCell(cell);
            slot.freeCells.push(cell);
        }
        slot.activeCells.clear();
        slot.inUse = false;
        slot.displayIndex = -1;
        slot.sourceIndex = -1;
        slot.top = -1;
        slot.element.style.display = 'none';
        slot.element.removeAttribute('data-row-index');
        slot.element.removeAttribute('data-source-index');
        slot.element.removeAttribute('id');
        slot.element.removeAttribute('role');
        slot.element.removeAttribute('aria-owns');
        slot.element.removeAttribute('aria-rowindex');
        this.freeRows.push(slot);
    }

    acquireCell(slot: RowSlot, columnIndex: number): CellSlot {
        if (!slot.inUse) {
            throw new Error('Cannot acquire a cell for an inactive row slot');
        }
        if (slot.activeCells.has(columnIndex)) {
            throw new Error(`Row slot already owns column ${columnIndex}`);
        }
        const cell = slot.freeCells.pop();
        if (!cell) {
            throw new Error('Cell pool capacity exhausted');
        }
        cell.columnIndex = columnIndex;
        slot.activeCells.set(columnIndex, cell);
        return cell;
    }

    releaseCell(slot: RowSlot, columnIndex: number): void {
        const cell = slot.activeCells.get(columnIndex);
        if (!cell) return;

        slot.activeCells.delete(columnIndex);
        this.resetCell(cell);
        slot.freeCells.push(cell);
    }

    getRowCapacity(): number {
        return this.slots.length;
    }

    getCellCapacityPerRow(): number {
        return this.cellCapacity;
    }

    getAllocatedCellCount(): number {
        return this.slots.length * this.cellCapacity;
    }

    getActiveRowCount(): number {
        return this.slots.length - this.freeRows.length;
    }

    getActiveCellCount(): number {
        let count = 0;
        for (const slot of this.slots) count += slot.activeCells.size;
        return count;
    }

    destroy(): void {
        for (const slot of this.slots) slot.element.remove();
        this.slots = [];
        this.freeRows = [];
        this.cellCapacity = 0;
    }

    private createRowSlot(): RowSlot {
        const element = document.createElement('div');
        element.className = 'grid-row';
        element.style.display = 'none';

        const slot: RowSlot = {
            element,
            inUse: false,
            displayIndex: -1,
            sourceIndex: -1,
            top: -1,
            activeCells: new Map(),
            freeCells: [],
        };
        this.addCellSlots(slot, this.cellCapacity);
        return slot;
    }

    private addCellSlots(slot: RowSlot, count: number): void {
        if (count === 0) return;

        const fragment = document.createDocumentFragment();
        for (let i = 0; i < count; i++) {
            const element = document.createElement('div');
            element.className = 'grid-cell';
            element.style.display = 'none';
            const cell: CellSlot = {
                element,
                columnIndex: -1,
                displayIndex: -1,
                rowModelVersion: -1,
                dataVersion: -1,
                mappingVersion: -1,
                valueVersion: -1,
                hasData: false,
                errorIdentity: null,
                colId: null,
                layoutVersion: -1,
                left: -1,
                width: -1,
            };
            slot.freeCells.push(cell);
            fragment.appendChild(element);
        }
        slot.element.appendChild(fragment);
    }

    private resetCell(cell: CellSlot): void {
        cell.columnIndex = -1;
        cell.displayIndex = -1;
        cell.rowModelVersion = -1;
        cell.dataVersion = -1;
        cell.mappingVersion = -1;
        cell.valueVersion = -1;
        cell.hasData = false;
        cell.errorIdentity = null;
        cell.colId = null;
        cell.layoutVersion = -1;
        cell.left = -1;
        cell.width = -1;
        cell.element.className = 'grid-cell';
        cell.element.textContent = '';
        cell.element.removeAttribute('aria-invalid');
        cell.element.removeAttribute('style');
        cell.element.style.display = 'none';
        cell.element.removeAttribute('data-column-index');
        cell.element.removeAttribute('data-column-id');
        cell.element.removeAttribute('id');
        cell.element.removeAttribute('role');
        cell.element.removeAttribute('aria-colindex');
    }

    private assertCapacity(value: number, name: string): void {
        if (!Number.isInteger(value) || value < 0) {
            throw new Error(`${name} pool capacity must be a non-negative integer`);
        }
    }
}
