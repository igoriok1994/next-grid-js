import type { IndexRange } from '../types';
import type { ColumnModel } from './ColumnModel';

interface HeaderSlot {
    element: HTMLElement;
    columnIndex: number;
}

export class HeaderRenderer<T> {
    private readonly activeCells = new Map<number, HeaderSlot>();
    private readonly freeCells: HeaderSlot[] = [];
    private readonly slots: HeaderSlot[] = [];

    constructor(
        private readonly columnModel: ColumnModel<T>,
        private readonly headerRow: HTMLElement,
    ) {}

    ensureCapacity(requiredSize: number): void {
        if (!Number.isInteger(requiredSize) || requiredSize < 0) {
            throw new Error('Header pool capacity must be a non-negative integer');
        }
        if (requiredSize <= this.slots.length) return;

        const fragment = document.createDocumentFragment();
        for (let i = this.slots.length; i < requiredSize; i++) {
            const element = document.createElement('div');
            element.className = 'grid-header-cell';
            element.style.display = 'none';
            const slot = { element, columnIndex: -1 };
            this.slots.push(slot);
            this.freeCells.push(slot);
            fragment.appendChild(element);
        }
        this.headerRow.appendChild(fragment);
    }

    render(range: IndexRange): void {
        for (const [columnIndex, slot] of this.activeCells) {
            if (columnIndex < range.first || columnIndex > range.last) {
                this.releaseCell(columnIndex, slot);
            }
        }

        if (range.last < range.first) return;

        const columns = this.columnModel.getColumns();
        const offsets = this.columnModel.getOffsets();
        for (let columnIndex = range.first; columnIndex <= range.last; columnIndex++) {
            if (this.activeCells.has(columnIndex)) continue;

            const slot = this.freeCells.pop();
            if (!slot) throw new Error('Header pool capacity exhausted');
            const column = columns[columnIndex];
            slot.columnIndex = columnIndex;
            slot.element.style.display = 'flex';
            slot.element.style.width = `${column.width}px`;
            slot.element.style.left = `${offsets[columnIndex]}px`;
            slot.element.textContent = column.headerName;
            slot.element.dataset.columnIndex = String(columnIndex);
            this.activeCells.set(columnIndex, slot);
        }
    }

    destroy(): void {
        this.activeCells.clear();
        this.freeCells.length = 0;
        this.slots.length = 0;
    }

    private releaseCell(columnIndex: number, slot: HeaderSlot): void {
        this.activeCells.delete(columnIndex);
        slot.columnIndex = -1;
        slot.element.textContent = '';
        slot.element.removeAttribute('style');
        slot.element.style.display = 'none';
        slot.element.removeAttribute('data-column-index');
        this.freeCells.push(slot);
    }
}
