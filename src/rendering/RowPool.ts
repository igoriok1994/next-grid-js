import { assertAdvancedPoolLimits, assertSafeCapacity } from './LayoutCapacity.ts';
import { writeCellText } from './CellText.ts';
import { writeColumnClasses } from './ColumnSlotPresentation.ts';
import type { ProjectedSpan } from '../model/SpanIndex';

export type RowSurface = 'start' | 'center' | 'end';

export interface RowFragmentContainers {
    readonly start: HTMLElement;
    readonly end: HTMLElement;
}

export interface CellSlot {
    columnClasses?: readonly string[];
    span?: Readonly<ProjectedSpan>;
    rangeTop?: string;
    rangeBottom?: string;
    rangeStart?: string;
    rangeEnd?: string;
    element: HTMLElement;
    content: HTMLElement | null;
    columnIndex: number;
    displayIndex: number;
    rowModelVersion: number;
    dataVersion: number;
    mappingVersion: number;
    valueVersion: number;
    hasData: boolean;
    asyncStatus?: 'idle' | 'loading' | 'loaded' | 'error';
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
    selectionInlineEdges: number;
    selectionEdges: number;
    logicalColumnIndex: number;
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
    spanAnchor?: boolean;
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
    ariaCellCount: number;
    ariaDisplayIndex: number;
    selection: RowSelectionSlot | null;
    hierarchy: { readonly toggle: HTMLButtonElement; readonly label: HTMLSpanElement } | null;
    contentHost?: HTMLElement;
    contentInner?: HTMLElement;
    detailContent?: RowContentSlot;
    detailToggle?: HTMLButtonElement;
    pinnedAddress?: object;
    pinnedKey?: string;
}

export interface RowContentSlot {
    element: HTMLElement;
    displayIndex: number;
    contentHost?: HTMLElement;
    contentInner?: HTMLElement;
}

type DetailPoolMode = false | 'active' | 'suspended';

export class RowPool {
    private slots: RowSlot[] = [];
    private freeRows: RowSlot[] = [];
    private cellCapacity = 0;
    private hierarchyEnabled = false;
    private contentEnabled = false;
    private detailEnabled = false;
    private detailControlsEnabled = false;
    private readonly rowSelectionEnabled: boolean;
    private readonly showCheckbox: boolean;
    private readonly rendererContent: boolean;
    private readonly advancedLayout: boolean;

    constructor(
        rowSelectionEnabled = false,
        showCheckbox = false,
        rendererContent = false,
        advancedLayout = false,
    ) {
        this.rowSelectionEnabled = rowSelectionEnabled;
        this.showCheckbox = showCheckbox;
        this.rendererContent = rendererContent;
        this.advancedLayout = advancedLayout;
    }

    assertCanEnsureCapacity(rows: number, cells: number, content = false, detail = false): void {
        assertSafeCapacity(rows);
        assertSafeCapacity(cells);
        const retainedRows = Math.max(rows, this.slots.length);
        const retainedCells = Math.max(cells, this.cellCapacity);
        assertSafeCapacity(retainedRows * retainedCells);
        if (this.advancedLayout || content || this.contentEnabled)
            assertAdvancedPoolLimits(
                retainedRows,
                retainedCells,
                content || this.contentEnabled,
                detail || this.detailEnabled,
            );
    }

    ensureCapacity(
        container: HTMLElement,
        requiredRows: number,
        requiredCellsPerRow: number,
        fragments?: RowFragmentContainers,
        hierarchy = false,
        contentContainer?: HTMLElement,
        detailMode: DetailPoolMode = false,
    ): void {
        const detail = detailMode !== false;
        const detailControls = detailMode === 'active' && contentContainer !== undefined;
        this.assertCanEnsureCapacity(
            requiredRows,
            requiredCellsPerRow,
            contentContainer !== undefined,
            detail,
        );
        this.contentEnabled ||= contentContainer !== undefined;
        this.detailEnabled ||= detail;
        this.reconcileControls(hierarchy, detailControls);
        if (fragments) {
            for (const slot of this.slots) this.ensureFragments(slot, fragments);
        }
        if (contentContainer)
            for (const slot of this.slots) this.ensureContent(slot, contentContainer, detail);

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
            if (contentContainer) this.ensureContent(slot, contentContainer, detail);
            if (detailControls) this.createDetailToggle(slot);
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
        slot.ariaCellCount = 0;
        slot.ariaDisplayIndex = -1;
        if (slot.spanAnchor) {
            for (const element of [slot.element, slot.fragments?.start, slot.fragments?.end])
                element?.classList.remove('grid-span-anchor-row');
            slot.spanAnchor = false;
        }
        if (slot.pinnedAddress) {
            slot.pinnedAddress = undefined;
            slot.pinnedKey = undefined;
        }
        this.resetHierarchy(slot);
        if (slot.detailToggle) {
            slot.detailToggle.remove();
            slot.detailToggle.hidden = true;
            for (const name of ['aria-controls', 'aria-expanded', 'aria-label', 'data-row-index'])
                slot.detailToggle.removeAttribute(name);
        }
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
        if (slot.detailContent?.contentHost) slot.detailContent.contentHost.hidden = true;
        if (slot.contentHost) {
            slot.contentHost.hidden = true;
            for (const attribute of ['id', 'role', 'aria-colspan', 'aria-colindex'])
                slot.contentHost.removeAttribute(attribute);
        }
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
            slot.contentHost?.remove();
            slot.detailContent?.contentHost?.remove();
            slot.detailContent = undefined;
            slot.fragments?.start.remove();
            slot.fragments?.end.remove();
            slot.fragments = null;
            slot.freeCells = [];
        }
        this.slots = [];
        this.freeRows = [];
        this.cellCapacity = 0;
        this.hierarchyEnabled = false;
        this.contentEnabled = false;
        this.detailEnabled = false;
        this.detailControlsEnabled = false;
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
            ariaCellCount: 0,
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
            hierarchy: null,
        };
        if (this.hierarchyEnabled) this.ensureHierarchy(slot);
        this.addCellSlots(slot, this.cellCapacity);
        return slot;
    }

    private ensureContent(slot: RowSlot, container: HTMLElement, detail = false): void {
        this.createContentHost(slot, container);
        if (detail && !slot.detailContent) {
            slot.detailContent = { element: slot.element, displayIndex: -1 };
            this.createContentHost(slot.detailContent, container);
        }
    }

    private reconcileControls(hierarchy: boolean, detail: boolean): void {
        if (hierarchy === this.hierarchyEnabled && detail === this.detailControlsEnabled) return;
        // Retire inactive controls before admitting the next mode; shells remain pooled.
        if (this.hierarchyEnabled && !hierarchy) {
            for (const slot of this.slots) {
                this.resetHierarchy(slot);
                slot.hierarchy = null;
            }
        }
        if (this.detailControlsEnabled && !detail) {
            for (const slot of this.slots) {
                slot.detailToggle?.remove();
                slot.detailToggle = undefined;
            }
        }
        if (hierarchy && !this.hierarchyEnabled)
            for (const slot of this.slots) this.ensureHierarchy(slot);
        if (detail && !this.detailControlsEnabled)
            for (const slot of this.slots) this.createDetailToggle(slot);
        this.hierarchyEnabled = hierarchy;
        this.detailControlsEnabled = detail;
    }

    private createDetailToggle(slot: RowSlot): void {
        const toggle = slot.element.ownerDocument.createElement('button');
        toggle.type = 'button';
        toggle.className = 'grid-detail-toggle';
        toggle.tabIndex = -1;
        toggle.hidden = true;
        slot.detailToggle = toggle;
    }

    private createContentHost(slot: RowContentSlot, container: HTMLElement): void {
        if (slot.contentHost) return;
        const host = container.ownerDocument.createElement('div');
        const inner = container.ownerDocument.createElement('div');
        host.className = 'grid-row-content-shell';
        inner.className = 'grid-row-content-inner';
        host.hidden = true;
        host.appendChild(inner);
        container.appendChild(host);
        slot.contentHost = host;
        slot.contentInner = inner;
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
                selectionInlineEdges: 0,
                selectionEdges: 0,
                logicalColumnIndex: -1,
                focusActive: false,
            };
            slot.freeCells.push(cell);
            fragment.appendChild(element);
        }
        slot.element.appendChild(fragment);
    }

    private resetCell(cell: CellSlot): void {
        if (cell.rangeTop !== undefined) cell.rangeTop = undefined;
        if (cell.rangeBottom !== undefined) cell.rangeBottom = undefined;
        if (cell.rangeStart !== undefined) cell.rangeStart = undefined;
        if (cell.rangeEnd !== undefined) cell.rangeEnd = undefined;
        if (cell.span) {
            cell.element.removeAttribute('aria-colspan');
            cell.element.removeAttribute('aria-rowspan');
            cell.span = undefined;
        }
        cell.columnIndex = -1;
        cell.displayIndex = -1;
        cell.rowModelVersion = -1;
        cell.dataVersion = -1;
        cell.mappingVersion = -1;
        cell.valueVersion = -1;
        cell.hasData = false;
        if (cell.asyncStatus !== undefined) {
            cell.element.removeAttribute('aria-busy');
            cell.asyncStatus = undefined;
        }
        if (cell.errorIdentity !== null) {
            cell.element.removeAttribute('aria-invalid');
            cell.errorIdentity = null;
        }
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
        cell.selectionInlineEdges = 0;
        cell.selectionEdges = 0;
        cell.logicalColumnIndex = -1;
        cell.focusActive = false;
        writeColumnClasses(cell);
        // Keep the physical parent marker: reset identity, not the reusable fragment structure.
        cell.element.className = 'grid-cell';
        writeCellText(cell.content ?? cell.element, '');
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
            'aria-level',
            'aria-expanded',
            'data-node-kind',
            'data-pinned-row-index',
            'data-pinned-region',
            'aria-readonly',
        ])
            element.removeAttribute(attribute);
    }

    private ensureHierarchy(slot: RowSlot): void {
        if (slot.hierarchy) return;
        const doc = slot.element.ownerDocument;
        const toggle = doc.createElement('button');
        toggle.type = 'button';
        toggle.tabIndex = -1;
        toggle.className = 'grid-group-toggle';
        toggle.hidden = true;
        const label = doc.createElement('span');
        label.className = 'grid-group-label';
        slot.hierarchy = { toggle, label };
    }

    private resetHierarchy(slot: RowSlot): void {
        if (!slot.hierarchy) return;
        const { toggle, label } = slot.hierarchy;
        toggle.remove();
        toggle.hidden = true;
        toggle.removeAttribute('aria-expanded');
        toggle.removeAttribute('aria-label');
        label.remove();
        label.textContent = '';
    }
}
