export interface CellSlot {
    element: HTMLElement;
    columnIndex: number;
    rowIndex: number;
    dataVersion: number;
    hasData: boolean;
}

export interface RowSlot {
    element: HTMLElement;
    rowIndex: number;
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
        return slot;
    }

    releaseRow(slot: RowSlot): void {
        if (slot.rowIndex === -1) return;

        for (const cell of slot.activeCells.values()) {
            this.resetCell(cell);
            slot.freeCells.push(cell);
        }
        slot.activeCells.clear();
        slot.rowIndex = -1;
        slot.top = -1;
        slot.element.style.display = 'none';
        slot.element.removeAttribute('data-row-index');
        this.freeRows.push(slot);
    }

    acquireCell(slot: RowSlot, columnIndex: number): CellSlot {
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

    destroy(): void {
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
            rowIndex: -1,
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
                rowIndex: -1,
                dataVersion: -1,
                hasData: false,
            };
            slot.freeCells.push(cell);
            fragment.appendChild(element);
        }
        slot.element.appendChild(fragment);
    }

    private resetCell(cell: CellSlot): void {
        cell.columnIndex = -1;
        cell.rowIndex = -1;
        cell.dataVersion = -1;
        cell.hasData = false;
        cell.element.className = 'grid-cell';
        cell.element.textContent = '';
        cell.element.removeAttribute('style');
        cell.element.style.display = 'none';
        cell.element.removeAttribute('data-column-index');
    }

    private assertCapacity(value: number, name: string): void {
        if (!Number.isInteger(value) || value < 0) {
            throw new Error(`${name} pool capacity must be a non-negative integer`);
        }
    }
}
