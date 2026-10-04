import type { IndexRange, SortDirection, SortModel } from '../types';
import type { ColumnModel } from '../model/ColumnModel';

interface HeaderSlot {
    element: HTMLElement;
    label: HTMLElement;
    sortIndicator: HTMLElement;
    columnIndex: number;
    sortDirection: SortDirection | null;
    sortPriority: number;
    showSortPriority: boolean;
}

export interface HeaderRenderStats {
    bindingWrites: number;
}

export class HeaderRenderer<T extends object> {
    private readonly activeCells = new Map<number, HeaderSlot>();
    private readonly freeCells: HeaderSlot[] = [];
    private readonly slots: HeaderSlot[] = [];
    private readonly stats: HeaderRenderStats = { bindingWrites: 0 };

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
            const label = document.createElement('span');
            label.className = 'grid-header-label';
            const sortIndicator = document.createElement('span');
            sortIndicator.className = 'grid-header-sort-indicator';
            sortIndicator.hidden = true;
            sortIndicator.setAttribute('aria-hidden', 'true');
            element.append(label, sortIndicator);
            const slot = {
                element,
                label,
                sortIndicator,
                columnIndex: -1,
                sortDirection: null,
                sortPriority: 0,
                showSortPriority: false,
            };
            this.slots.push(slot);
            this.freeCells.push(slot);
            fragment.appendChild(element);
        }
        this.headerRow.appendChild(fragment);
    }

    render(range: IndexRange, sortModel: SortModel = []): Readonly<HeaderRenderStats> {
        this.stats.bindingWrites = 0;
        for (const [columnIndex, slot] of this.activeCells) {
            if (columnIndex < range.first || columnIndex > range.last) {
                this.releaseCell(columnIndex, slot);
                this.stats.bindingWrites++;
            }
        }

        if (range.last < range.first) return this.stats;

        const columns = this.columnModel.getColumns();
        const offsets = this.columnModel.getOffsets();
        for (let columnIndex = range.first; columnIndex <= range.last; columnIndex++) {
            let slot = this.activeCells.get(columnIndex);
            let bindingChanged = false;
            if (!slot) {
                slot = this.freeCells.pop();
                if (!slot) throw new Error('Header pool capacity exhausted');
                const column = columns[columnIndex];
                slot.columnIndex = columnIndex;
                slot.element.className = 'grid-header-cell';
                slot.element.style.display = 'flex';
                slot.element.style.width = `${column.width}px`;
                slot.element.style.left = `${offsets[columnIndex]}px`;
                slot.element.dataset.columnIndex = String(columnIndex);
                slot.element.dataset.sortable = String(column.isSortable);
                slot.label.textContent = column.name;
                this.activeCells.set(columnIndex, slot);
                bindingChanged = true;
            }
            if (this.bindSortState(slot, sortModel)) bindingChanged = true;
            if (bindingChanged) this.stats.bindingWrites++;
        }
        return this.stats;
    }

    getCapacity(): number {
        return this.slots.length;
    }

    getActiveCellCount(): number {
        return this.activeCells.size;
    }

    destroy(): void {
        for (const slot of this.slots) slot.element.remove();
        this.activeCells.clear();
        this.freeCells.length = 0;
        this.slots.length = 0;
    }

    private releaseCell(columnIndex: number, slot: HeaderSlot): void {
        this.activeCells.delete(columnIndex);
        slot.columnIndex = -1;
        slot.sortDirection = null;
        slot.sortPriority = 0;
        slot.showSortPriority = false;
        slot.label.textContent = '';
        slot.sortIndicator.textContent = '';
        slot.sortIndicator.hidden = true;
        slot.element.className = 'grid-header-cell';
        slot.element.removeAttribute('style');
        slot.element.style.display = 'none';
        slot.element.removeAttribute('data-column-index');
        slot.element.removeAttribute('data-sortable');
        slot.element.removeAttribute('data-sort-direction');
        slot.element.removeAttribute('data-sort-priority');
        slot.element.removeAttribute('aria-sort');
        this.freeCells.push(slot);
    }

    private bindSortState(slot: HeaderSlot, sortModel: SortModel): boolean {
        const column = this.columnModel.getColumns()[slot.columnIndex];
        const sortIndex = sortModel.findIndex((item) => item.colId === column.colId);
        const direction = sortIndex >= 0 ? sortModel[sortIndex].direction : null;
        const priority = sortIndex + 1;
        const showPriority = direction !== null && sortModel.length > 1;
        if (
            slot.sortDirection === direction &&
            slot.sortPriority === priority &&
            slot.showSortPriority === showPriority
        ) {
            return false;
        }

        slot.sortDirection = direction;
        slot.sortPriority = priority;
        slot.showSortPriority = showPriority;
        slot.element.classList.toggle('sorted', direction !== null);
        slot.element.classList.toggle('sorted-asc', direction === 'asc');
        slot.element.classList.toggle('sorted-desc', direction === 'desc');
        slot.sortIndicator.hidden = direction === null;
        slot.sortIndicator.textContent = showPriority ? String(priority) : '';

        if (direction === null) {
            slot.element.removeAttribute('data-sort-direction');
            slot.element.removeAttribute('data-sort-priority');
            slot.element.removeAttribute('aria-sort');
        } else {
            slot.element.dataset.sortDirection = direction;
            slot.element.dataset.sortPriority = String(priority);
            slot.element.setAttribute(
                'aria-sort',
                direction === 'asc' ? 'ascending' : 'descending',
            );
        }
        return true;
    }
}
