export type RowSurface = 'start' | 'center' | 'end';

export interface RowFragmentContainers {
    readonly start: HTMLElement;
    readonly end: HTMLElement;
}

export interface CellSlot {
    element: HTMLElement;
    content: HTMLElement | null;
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
    surface: RowSurface;
    ariaId: string | null;
    ariaColumnIndex: number;
    ariaDisplayIndex: number;
    focusVersion: number;
    selectionVersion: number;
    selectionActive: boolean | null;
    focusActive: boolean;
}

export interface RowSelectionSlot {
    checkbox: HTMLInputElement | null;
    rowId: string | null;
    sourceIndex: number;
    dataVersion: number;
    rowModelVersion: number;
    hasData: boolean;
    selected: boolean | null;
}

export interface RowSlot {
    element: HTMLElement;
    inUse: boolean;
    displayIndex: number;
    sourceIndex: number;
    top: number;
    height: number;
    activeCells: Map<number, CellSlot>;
    freeCells: CellSlot[];
    fragments: RowFragmentContainers | null;
    ariaOwns: string | null;
    ariaDisplayIndex: number;
    selection: RowSelectionSlot | null;
}

export class RowPool {
    private slots: RowSlot[] = [];
    private freeRows: RowSlot[] = [];
    private cellCapacity = 0;

    constructor(
        private readonly rowSelectionEnabled = false,
        private readonly showCheckbox = false,
        private readonly rendererContent = false,
    ) {}

    ensureCapacity(
        container: HTMLElement,
        requiredRows: number,
        requiredCellsPerRow: number,
        fragments?: RowFragmentContainers,
    ): void {
        this.assertCapacity(requiredRows, 'Row');
        this.assertCapacity(requiredCellsPerRow, 'Cell');
        if (fragments) {
            for (const slot of this.slots) this.ensureFragments(slot, fragments);
        }

        if (requiredCellsPerRow > this.cellCapacity) {
            for (const slot of this.slots) {
                this.addCellSlots(slot, requiredCellsPerRow - this.cellCapacity);
            }
            this.cellCapacity = requiredCellsPerRow;
        }

        if (requiredRows <= this.slots.length) return;

        const fragment = container.ownerDocument.createDocumentFragment();
        for (let i = this.slots.length; i < requiredRows; i++) {
            const slot = this.createRowSlot(container.ownerDocument);
            if (fragments) this.ensureFragments(slot, fragments);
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
        slot.height = -1;
        slot.ariaOwns = null;
        slot.ariaDisplayIndex = -1;
        if (slot.selection) {
            const checkbox = slot.selection.checkbox;
            if (checkbox) {
                checkbox.remove();
                checkbox.hidden = true;
                checkbox.checked = false;
                checkbox.disabled = true;
                checkbox.removeAttribute('aria-label');
            }
            slot.selection.rowId = null;
            slot.selection.sourceIndex = -1;
            slot.selection.dataVersion = -1;
            slot.selection.rowModelVersion = -1;
            slot.selection.hasData = false;
            slot.selection.selected = null;
        }
        this.resetRowElement(slot.element);
        if (slot.fragments) {
            this.resetRowElement(slot.fragments.start);
            this.resetRowElement(slot.fragments.end);
        }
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

    placeCell(slot: RowSlot, cell: CellSlot, surface: RowSurface): boolean {
        if (!slot.inUse || slot.activeCells.get(cell.columnIndex) !== cell)
            throw new Error('Cannot place a cell outside its logical row ownership');
        const parent = surface === 'center' ? slot.element : slot.fragments?.[surface];
        if (!parent) throw new Error(`Missing ${surface} row fragment capacity`);
        if (cell.surface === surface) return false;
        parent.appendChild(cell.element);
        cell.surface = surface;
        return true;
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
        for (const slot of this.slots) {
            this.releaseRow(slot);
            slot.element.remove();
            slot.fragments?.start.remove();
            slot.fragments?.end.remove();
            slot.fragments = null;
            slot.freeCells = [];
        }
        this.slots = [];
        this.freeRows = [];
        this.cellCapacity = 0;
    }

    private createRowSlot(doc: Document): RowSlot {
        const element = doc.createElement('div');
        element.className = 'grid-row';
        element.style.display = 'none';
        const checkbox = this.showCheckbox ? doc.createElement('input') : null;
        if (checkbox) {
            checkbox.type = 'checkbox';
            checkbox.tabIndex = -1;
            checkbox.className = 'grid-row-checkbox';
            checkbox.hidden = true;
            checkbox.disabled = true;
        }

        const slot: RowSlot = {
            element,
            inUse: false,
            displayIndex: -1,
            sourceIndex: -1,
            top: -1,
            height: -1,
            activeCells: new Map(),
            freeCells: [],
            fragments: null,
            ariaOwns: null,
            ariaDisplayIndex: -1,
            selection: this.rowSelectionEnabled
                ? {
                      checkbox,
                      rowId: null,
                      sourceIndex: -1,
                      dataVersion: -1,
                      rowModelVersion: -1,
                      hasData: false,
                      selected: null,
                  }
                : null,
        };
        this.addCellSlots(slot, this.cellCapacity);
        return slot;
    }

    private addCellSlots(slot: RowSlot, count: number): void {
        if (count === 0) return;

        const doc = slot.element.ownerDocument;
        const fragment = doc.createDocumentFragment();
        for (let i = 0; i < count; i++) {
            const element = doc.createElement('div');
            element.className = 'grid-cell';
            element.style.display = 'none';
            const content =
                this.showCheckbox || this.rendererContent ? doc.createElement('span') : null;
            if (content) {
                content.className = 'grid-cell-content';
                element.appendChild(content);
            }
            const cell: CellSlot = {
                element,
                content,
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
                surface: 'center',
                ariaId: null,
                ariaColumnIndex: -1,
                ariaDisplayIndex: -1,
                focusVersion: -1,
                selectionVersion: -1,
                selectionActive: null,
                focusActive: false,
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
        cell.ariaId = null;
        cell.ariaColumnIndex = -1;
        cell.ariaDisplayIndex = -1;
        cell.focusVersion = -1;
        cell.selectionVersion = -1;
        if (cell.selectionActive !== null) cell.element.removeAttribute('aria-selected');
        cell.selectionActive = null;
        cell.focusActive = false;
        // Keep the physical parent marker: reset identity, not the reusable fragment structure.
        cell.element.className = 'grid-cell';
        (cell.content ?? cell.element).textContent = '';
        cell.element.removeAttribute('aria-invalid');
        cell.element.removeAttribute('aria-busy');
        cell.element.removeAttribute('style');
        cell.element.style.display = 'none';
        cell.element.removeAttribute('data-column-index');
        cell.element.removeAttribute('data-column-id');
        cell.element.removeAttribute('id');
        cell.element.removeAttribute('role');
        cell.element.removeAttribute('aria-colindex');
    }

    private ensureFragments(slot: RowSlot, containers: RowFragmentContainers): void {
        if (slot.fragments) return;
        const create = (parent: HTMLElement): HTMLElement => {
            const fragment = parent.ownerDocument.createElement('div');
            fragment.className = 'grid-row';
            fragment.style.display = 'none';
            if (slot.inUse) {
                fragment.style.cssText = slot.element.style.cssText;
                fragment.dataset.rowIndex = String(slot.displayIndex);
                fragment.dataset.sourceIndex = String(slot.sourceIndex);
                fragment.setAttribute('role', 'presentation');
            }
            parent.appendChild(fragment);
            return fragment;
        };
        slot.fragments = { start: create(containers.start), end: create(containers.end) };
    }

    private resetRowElement(element: HTMLElement): void {
        element.className = 'grid-row';
        element.removeAttribute('style');
        element.style.display = 'none';
        for (const attribute of [
            'data-row-index',
            'data-source-index',
            'id',
            'role',
            'aria-owns',
            'aria-rowindex',
            'aria-selected',
        ])
            element.removeAttribute(attribute);
    }

    private assertCapacity(value: number, name: string): void {
        if (!Number.isInteger(value) || value < 0) {
            throw new Error(`${name} pool capacity must be a non-negative integer`);
        }
    }
}
