import type { IndexRange, SortDirection, SortModel } from '../types';
import type { ColumnModel } from '../model/ColumnModel';

interface HeaderSlot {
    element: HTMLElement;
    label: HTMLElement;
    sortIndicator: HTMLElement;
    resizeHandle: HTMLElement;
    reorderHandle: HTMLButtonElement;
    columnIndex: number;
    colId: string | null;
    layoutVersion: number;
    sortDirection: SortDirection | null;
    sortPriority: number;
    showSortPriority: boolean;
}

export interface HeaderRenderStats {
    bindingWrites: number;
}

export class HeaderRenderer<T extends object> {
    private readonly activeCells = new Map<string, HeaderSlot>();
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
            const resizeHandle = document.createElement('div');
            resizeHandle.className = 'grid-column-resize-handle';
            resizeHandle.dataset.headerControl = 'resize';
            resizeHandle.setAttribute('role', 'separator');
            resizeHandle.setAttribute('aria-orientation', 'vertical');
            resizeHandle.tabIndex = 0; resizeHandle.hidden = true;
            const reorderHandle = document.createElement('button');
            reorderHandle.type = 'button'; reorderHandle.className = 'grid-column-reorder-handle';
            reorderHandle.dataset.headerControl = 'reorder'; reorderHandle.textContent = '\u2194';
            reorderHandle.hidden = true;
            element.append(reorderHandle, label, sortIndicator, resizeHandle);
            const slot = {
                element,
                label,
                sortIndicator,
                resizeHandle,
                reorderHandle,
                columnIndex: -1,
                colId: null,
                layoutVersion: -1,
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
        const layout = this.columnModel.getLayoutSnapshot();
        const columns = layout.center.columns;
        const desired = new Set(columns.slice(range.first, range.last + 1).map((column) => column.colId));
        for (const [colId, slot] of this.activeCells) {
            if (!desired.has(colId)) {
                this.releaseCell(colId, slot);
                this.stats.bindingWrites++;
            }
        }

        if (range.last < range.first) return this.stats;

        const offsets = layout.center.offsets;
        for (let columnIndex = range.first; columnIndex <= range.last; columnIndex++) {
            const column = columns[columnIndex];
            let slot = this.activeCells.get(column.colId);
            let bindingChanged = false;
            if (!slot) {
                slot = this.freeCells.pop();
                if (!slot) throw new Error('Header pool capacity exhausted');
                slot.colId = column.colId;
                slot.element.className = 'grid-header-cell';
                slot.element.style.display = 'flex';
                slot.element.dataset.columnId = column.colId;
                slot.element.dataset.sortable = String(column.isSortable);
                slot.label.textContent = column.name;
                slot.resizeHandle.hidden = !column.isResizable;
                slot.resizeHandle.setAttribute('aria-label', `Resize ${column.name}`);
                slot.resizeHandle.title = `Resize ${column.name}`;
                slot.reorderHandle.hidden = !column.isMovable;
                slot.reorderHandle.setAttribute('aria-label', `Move ${column.name}`);
                slot.reorderHandle.title = `Move ${column.name}`;
                slot.resizeHandle.setAttribute('aria-valuemin', String(column.minWidth));
                if (column.maxWidth !== undefined) slot.resizeHandle.setAttribute('aria-valuemax', String(column.maxWidth));
                this.activeCells.set(column.colId, slot);
                bindingChanged = true;
            }
            if (slot.layoutVersion !== layout.layoutVersion) {
                slot.element.style.width = `${column.width}px`;
                slot.element.style.left = `${offsets[columnIndex]}px`;
                slot.element.dataset.columnIndex = String(columnIndex);
                slot.columnIndex = columnIndex;
                slot.resizeHandle.setAttribute('aria-valuenow', String(column.width));
                slot.layoutVersion = layout.layoutVersion;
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

    private releaseCell(colId: string, slot: HeaderSlot): void {
        this.activeCells.delete(colId);
        slot.columnIndex = -1;
        slot.colId = null;
        slot.layoutVersion = -1;
        slot.sortDirection = null;
        slot.sortPriority = 0;
        slot.showSortPriority = false;
        slot.label.textContent = '';
        slot.sortIndicator.textContent = '';
        slot.sortIndicator.hidden = true;
        slot.resizeHandle.hidden = true;
        slot.resizeHandle.removeAttribute('title');
        slot.reorderHandle.hidden = true;
        slot.reorderHandle.removeAttribute('aria-label'); slot.reorderHandle.removeAttribute('title');
        for (const attr of ['aria-label', 'aria-valuemin', 'aria-valuemax', 'aria-valuenow']) slot.resizeHandle.removeAttribute(attr);
        slot.element.className = 'grid-header-cell';
        slot.element.removeAttribute('style');
        slot.element.style.display = 'none';
        slot.element.removeAttribute('data-column-index');
        slot.element.removeAttribute('data-column-id');
        slot.element.removeAttribute('data-sortable');
        slot.element.removeAttribute('data-sort-direction');
        slot.element.removeAttribute('data-sort-priority');
        slot.element.removeAttribute('aria-sort');
        this.freeCells.push(slot);
    }

    private bindSortState(slot: HeaderSlot, sortModel: SortModel): boolean {
        const sortIndex = sortModel.findIndex((item) => item.colId === slot.colId);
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
