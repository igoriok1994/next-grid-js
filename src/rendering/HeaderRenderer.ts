import { DEFAULT_GRID_TEXT, type GridText } from '../locale/GridText.ts';
import type { IndexRange, SortDirection, SortModel, FocusPosition } from '../types';
import type { ColumnModel, NormalizedColumn } from '../model/ColumnModel';
import type { RowSurface } from './RowPool';
import type { RowSelectionSummary } from '../grid/GridCommandPipeline';
import { writeColumnAlignment, writeColumnClasses } from './ColumnSlotPresentation';
import { cloneHeaderIcon, COMPACT_HEADER_WIDTH } from './HeaderControls';

export interface HeaderSurfaceContext {
    readonly start: HTMLElement;
    readonly end: HTMLElement;
    readonly centerCanvasWidth: number;
    readonly groupLabels?: ReadonlyMap<string, readonly string[]>;
}

interface HeaderBinding<T extends object> {
    readonly column: Readonly<NormalizedColumn<T>>;
    readonly columnIndex: number;
    readonly logicalIndex: number;
    readonly processingIndex: number;
    readonly left: number;
    readonly surface: RowSurface;
}

interface HeaderSlot {
    columnClasses?: readonly string[];
    checkbox: HTMLInputElement | null;
    element: HTMLElement;
    label: HTMLElement;
    sortIndicator: HTMLElement;
    resizeHandle: HTMLElement;
    reorderHandle: HTMLButtonElement;
    menuTrigger: HTMLButtonElement | null;
    columnIndex: number;
    colId: string | null;
    /** The definition revision the labels were written for; replaced definitions rebind. */
    definitionRevision: number;
    layoutVersion: number;
    sortDirection: SortDirection | null;
    sortPriority: number;
    showSortPriority: boolean;
    surface: RowSurface;
    left: number;
    width: number;
    ariaIndex: number;
    labelledBy: string | null;
    focusVersion: number;
    selectionVersion: number;
    focusActive: boolean;
}

export interface HeaderRenderStats {
    bindingWrites: number;
}

let rendererSequence = 0;

export class HeaderRenderer<T extends object> {
    private readonly activeCells = new Map<string, HeaderSlot>();
    private readonly freeCells: HeaderSlot[] = [];
    private readonly slots: HeaderSlot[] = [];
    private readonly stats: HeaderRenderStats = { bindingWrites: 0 };
    private readonly idPrefix = `next-grid-headers-${++rendererSequence}`;
    private surfaces: Readonly<HeaderSurfaceContext> | null = null;
    private ariaOwns: string | null = null;

    constructor(
        private readonly columnModel: ColumnModel<T>,
        private readonly headerRow: HTMLElement,
        private headerRowCount = 1,
        private readonly menuId?: string,
        private readonly showCheckbox = false,
        private readonly text: GridText = DEFAULT_GRID_TEXT,
    ) {}

    ensureCapacity(requiredSize: number): void {
        if (!Number.isInteger(requiredSize) || requiredSize < 0) {
            throw new Error('Header pool capacity must be a non-negative integer');
        }
        if (requiredSize <= this.slots.length) return;

        const doc = this.headerRow.ownerDocument;
        const fragment = doc.createDocumentFragment();
        for (let i = this.slots.length; i < requiredSize; i++) {
            const element = doc.createElement('div');
            element.className = 'grid-header-cell';
            element.style.display = 'none';
            const label = doc.createElement('span');
            label.className = 'grid-header-label';
            const sortIndicator = doc.createElement('span');
            sortIndicator.className = 'grid-header-sort-indicator';
            sortIndicator.hidden = true;
            sortIndicator.setAttribute('aria-hidden', 'true');
            const resizeHandle = doc.createElement('div');
            resizeHandle.className = 'grid-column-resize-handle';
            resizeHandle.dataset.headerControl = 'resize';
            resizeHandle.setAttribute('role', 'separator');
            resizeHandle.setAttribute('aria-orientation', 'vertical');
            resizeHandle.tabIndex = -1;
            resizeHandle.hidden = true;
            const reorderHandle = doc.createElement('button');
            reorderHandle.type = 'button';
            reorderHandle.tabIndex = -1;
            reorderHandle.className = 'grid-column-reorder-handle';
            reorderHandle.dataset.headerControl = 'reorder';
            reorderHandle.appendChild(cloneHeaderIcon(doc, 'reorder'));
            reorderHandle.hidden = true;
            element.append(reorderHandle, label, sortIndicator, resizeHandle);
            const checkbox = this.showCheckbox ? doc.createElement('input') : null;
            if (checkbox) {
                checkbox.type = 'checkbox';
                checkbox.tabIndex = -1;
                checkbox.className = 'grid-header-checkbox';
                checkbox.dataset.headerControl = 'selection';
                checkbox.hidden = true;
                checkbox.disabled = true;
                element.prepend(checkbox);
            }
            const menuTrigger = this.menuId ? doc.createElement('button') : null;
            if (menuTrigger) {
                menuTrigger.type = 'button';
                menuTrigger.tabIndex = -1;
                menuTrigger.className = 'grid-column-menu-trigger';
                menuTrigger.dataset.headerControl = 'menu';
                menuTrigger.appendChild(cloneHeaderIcon(doc, 'menu'));
                element.appendChild(menuTrigger);
            }
            const slot: HeaderSlot = {
                checkbox,
                element,
                label,
                sortIndicator,
                resizeHandle,
                reorderHandle,
                menuTrigger,
                columnIndex: -1,
                colId: null,
                definitionRevision: -1,
                layoutVersion: -1,
                sortDirection: null,
                sortPriority: 0,
                showSortPriority: false,
                surface: 'center',
                left: -1,
                width: -1,
                ariaIndex: -1,
                labelledBy: null,
                focusVersion: -1,
                selectionVersion: -1,
                focusActive: false,
            };
            this.slots.push(slot);
            this.freeCells.push(slot);
            fragment.appendChild(element);
        }
        this.headerRow.appendChild(fragment);
    }

    render(
        range: IndexRange,
        sortModel: SortModel = [],
        surfaces?: Readonly<HeaderSurfaceContext>,
        selection?: Readonly<{ colId: string | null; summary: Readonly<RowSelectionSummary> }>,
    ): Readonly<HeaderRenderStats> {
        if (
            surfaces &&
            (!Number.isFinite(surfaces.centerCanvasWidth) || surfaces.centerCanvasWidth < 0)
        )
            throw new Error('Header surface center canvas width must be nonnegative and finite');
        this.stats.bindingWrites = 0;
        const layout = this.columnModel.getLayoutSnapshot();
        const bindings = this.prepareBindings(range, surfaces);
        const definitionRevision = this.columnModel.getDefinitionRevision();
        const desired = new Set(bindings.map((binding) => binding.column.colId));
        for (const [colId, slot] of this.activeCells) {
            if (!desired.has(colId)) {
                this.releaseCell(colId, slot);
                this.stats.bindingWrites++;
            }
        }

        for (const binding of bindings) {
            const { column, columnIndex } = binding;
            let slot = this.activeCells.get(column.colId);
            let bindingChanged = false;
            if (!slot) {
                slot = this.freeCells.pop();
                if (!slot) throw new Error('Header pool capacity exhausted');
                slot.colId = column.colId;
                slot.element.className = 'grid-header-cell';
                slot.element.style.removeProperty('display');
                slot.element.dataset.columnId = column.colId;
                this.activeCells.set(column.colId, slot);
                bindingChanged = true;
            }
            if (slot.definitionRevision !== definitionRevision) {
                slot.definitionRevision = definitionRevision;
                writeColumnAlignment(slot.element, column);
                writeColumnClasses(slot, column.headerClass);
                slot.element.dataset.sortable = String(column.isSortable);
                slot.element.dataset.resizable = String(column.isResizable);
                if (slot.menuTrigger) {
                    slot.menuTrigger.hidden = column.kind === 'selection';
                }
                if (slot.menuTrigger && column.kind !== 'selection') {
                    slot.element.classList.add('grid-header-has-menu');
                    const menuLabel = this.text.get('ariaColumnMenu', { column: column.name });
                    slot.menuTrigger.setAttribute('aria-label', menuLabel);
                    slot.menuTrigger.title = menuLabel;
                    slot.menuTrigger.setAttribute('aria-haspopup', 'menu');
                    slot.menuTrigger.setAttribute('aria-controls', this.menuId!);
                    slot.menuTrigger.setAttribute('aria-expanded', 'false');
                }
                slot.label.textContent = column.kind === 'selection' ? '' : column.name;
                slot.element.classList.toggle('grid-selection-column', column.kind === 'selection');
                if (column.kind === 'selection')
                    slot.element.setAttribute('aria-label', column.name);
                else slot.element.removeAttribute('aria-label');
                slot.resizeHandle.hidden = !column.isResizable;
                const resizeLabel = this.text.get('ariaResizeColumn', { column: column.name });
                slot.resizeHandle.setAttribute('aria-label', resizeLabel);
                slot.resizeHandle.title = resizeLabel;
                slot.reorderHandle.hidden = !column.isMovable;
                slot.element.classList.toggle('grid-header-has-reorder', column.isMovable);
                const moveLabel = this.text.get('ariaMoveColumn', { column: column.name });
                slot.reorderHandle.setAttribute('aria-label', moveLabel);
                slot.reorderHandle.title = moveLabel;
                slot.resizeHandle.setAttribute('aria-valuemin', String(column.minWidth));
                if (column.maxWidth !== undefined)
                    slot.resizeHandle.setAttribute('aria-valuemax', String(column.maxWidth));
                else slot.resizeHandle.removeAttribute('aria-valuemax');
                bindingChanged = true;
            }
            if (slot.surface !== binding.surface) {
                const parent =
                    binding.surface === 'center' ? this.headerRow : surfaces?.[binding.surface];
                if (!parent) throw new Error(`Missing ${binding.surface} header surface`);
                parent.appendChild(slot.element);
                slot.surface = binding.surface;
                bindingChanged = true;
            }
            if (
                slot.layoutVersion !== layout.layoutVersion ||
                slot.left !== binding.left ||
                slot.width !== column.width ||
                slot.columnIndex !== columnIndex
            ) {
                slot.element.style.width = `${column.width}px`;
                if (slot.menuTrigger)
                    slot.element.classList.toggle(
                        'grid-header-compact',
                        column.width < COMPACT_HEADER_WIDTH,
                    );
                slot.element.style.left = `${binding.left}px`;
                slot.element.dataset.columnIndex = String(columnIndex);
                slot.columnIndex = columnIndex;
                slot.resizeHandle.setAttribute('aria-valuenow', String(column.width));
                slot.layoutVersion = layout.layoutVersion;
                slot.left = binding.left;
                slot.width = column.width;
                bindingChanged = true;
            }
            if (surfaces && slot.ariaIndex !== binding.logicalIndex) {
                slot.element.id = `${this.idPrefix}-cell-${binding.processingIndex}`;
                slot.element.setAttribute('role', 'columnheader');
                slot.element.setAttribute('aria-colindex', String(binding.logicalIndex));
                slot.ariaIndex = binding.logicalIndex;
                bindingChanged = true;
            }
            if (this.bindSortState(slot, sortModel)) bindingChanged = true;
            if (slot.checkbox) {
                const checkbox = slot.checkbox;
                const visible = selection?.colId === column.colId;
                if (checkbox.hidden !== !visible) {
                    checkbox.hidden = !visible;
                    slot.element.classList.toggle('grid-header-has-checkbox', visible);
                    bindingChanged = true;
                }
                const checked = visible && selection!.summary.checked;
                const mixed = visible && selection!.summary.mixed;
                const disabled = !visible || selection!.summary.disabled;
                if (checkbox.checked !== checked) checkbox.checked = checked;
                if (checkbox.indeterminate !== mixed) checkbox.indeterminate = mixed;
                if (checkbox.disabled !== disabled) checkbox.disabled = disabled;
                if (visible) {
                    const label = this.text.get(
                        selection.summary.loadedOnly
                            ? 'ariaSelectAllLoaded'
                            : 'ariaSelectAllFiltered',
                    );
                    if (checkbox.getAttribute('aria-label') !== label)
                        checkbox.setAttribute('aria-label', label);
                    const aria = mixed ? 'mixed' : String(checked);
                    if (checkbox.getAttribute('aria-checked') !== aria)
                        checkbox.setAttribute('aria-checked', aria);
                }
            }
            const labelId = `${this.idPrefix}-label-${binding.processingIndex}`;
            const labelledBy = surfaces?.groupLabels
                ? [...(surfaces.groupLabels.get(column.colId) ?? []), labelId].join(' ')
                : null;
            if (slot.labelledBy !== labelledBy) {
                slot.labelledBy = labelledBy;
                if (labelledBy) {
                    slot.label.id = labelId;
                    slot.element.setAttribute('aria-labelledby', labelledBy);
                } else {
                    slot.label.removeAttribute('id');
                    slot.element.removeAttribute('aria-labelledby');
                }
                bindingChanged = true;
            }
            if (bindingChanged) this.stats.bindingWrites++;
        }
        if (surfaces) this.bindAriaOwnership(bindings, surfaces);
        return this.stats;
    }

    getCapacity(): number {
        return this.slots.length;
    }

    getActiveCellCount(): number {
        return this.activeCells.size;
    }

    getBoundHeader(colId: string): HTMLElement | null {
        return this.activeCells.get(colId)?.element ?? null;
    }

    getBoundHeaderInfo(
        colId: string,
    ): Readonly<
        Pick<HeaderSlot, 'element' | 'left' | 'width' | 'surface' | 'layoutVersion'>
    > | null {
        return this.activeCells.get(colId) ?? null;
    }

    paintFocus(position: Readonly<FocusPosition>, version: number): number {
        let writes = 0;
        for (const [colId, slot] of this.activeCells) {
            const active = position?.kind === 'header' && position.colId === colId;
            if (slot.focusActive !== active) {
                slot.element.classList.toggle('grid-focus-active', active);
                slot.focusActive = active;
                writes++;
            }
            slot.focusVersion = version;
        }
        return writes;
    }

    setHeaderRowCount(count: number): void {
        this.headerRowCount = count;
    }

    destroy(): void {
        for (const [id, slot] of this.activeCells) this.releaseCell(id, slot);
        for (const slot of this.slots) slot.element.remove();
        this.activeCells.clear();
        this.freeCells.length = 0;
        this.slots.length = 0;
        for (const row of this.surfaces
            ? [this.headerRow, this.surfaces.start, this.surfaces.end]
            : [])
            for (const attribute of ['role', 'aria-rowindex', 'aria-owns'])
                row.removeAttribute(attribute);
        this.surfaces = null;
        this.ariaOwns = null;
    }

    private releaseCell(colId: string, slot: HeaderSlot): void {
        this.activeCells.delete(colId);
        slot.columnIndex = -1;
        slot.colId = null;
        slot.definitionRevision = -1;
        slot.layoutVersion = -1;
        slot.sortDirection = null;
        slot.sortPriority = 0;
        slot.showSortPriority = false;
        slot.left = -1;
        slot.width = -1;
        slot.ariaIndex = -1;
        slot.labelledBy = null;
        slot.focusVersion = -1;
        slot.selectionVersion = -1;
        slot.focusActive = false;
        if (slot.checkbox) {
            slot.checkbox.hidden = true;
            slot.checkbox.checked = false;
            slot.checkbox.indeterminate = false;
            slot.checkbox.disabled = true;
            slot.checkbox.removeAttribute('aria-label');
            slot.checkbox.removeAttribute('aria-checked');
        }
        slot.label.removeAttribute('id');
        slot.element.removeAttribute('aria-label');
        slot.element.removeAttribute('aria-labelledby');
        slot.label.textContent = '';
        slot.sortIndicator.textContent = '';
        slot.sortIndicator.hidden = true;
        slot.resizeHandle.hidden = true;
        slot.resizeHandle.removeAttribute('title');
        slot.reorderHandle.hidden = true;
        slot.reorderHandle.removeAttribute('aria-label');
        slot.reorderHandle.removeAttribute('title');
        if (slot.menuTrigger)
            for (const attribute of [
                'aria-label',
                'aria-haspopup',
                'aria-controls',
                'aria-expanded',
                'title',
            ])
                slot.menuTrigger.removeAttribute(attribute);
        for (const attr of ['aria-label', 'aria-valuemin', 'aria-valuemax', 'aria-valuenow'])
            slot.resizeHandle.removeAttribute(attr);
        writeColumnClasses(slot);
        slot.element.className = 'grid-header-cell';
        slot.element.removeAttribute('style');
        slot.element.style.display = 'none';
        slot.element.removeAttribute('data-column-index');
        slot.element.removeAttribute('data-column-id');
        slot.element.removeAttribute('data-sortable');
        slot.element.removeAttribute('data-resizable');
        slot.element.removeAttribute('data-sort-direction');
        slot.element.removeAttribute('data-sort-priority');
        slot.element.removeAttribute('aria-sort');
        slot.element.removeAttribute('id');
        slot.element.removeAttribute('role');
        slot.element.removeAttribute('aria-colindex');
        this.freeCells.push(slot);
    }

    private prepareBindings(
        range: IndexRange,
        surfaces?: Readonly<HeaderSurfaceContext>,
    ): readonly HeaderBinding<T>[] {
        const layout = this.columnModel.getLayoutSnapshot();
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
        const bindings: HeaderBinding<T>[] = [];
        for (const { surface, partition, range, base } of partitions) {
            const canvasWidth =
                surface === 'center'
                    ? (surfaces?.centerCanvasWidth ?? partition.totalWidth)
                    : partition.totalWidth;
            for (let index = range.first; index <= range.last; index++) {
                const column = partition.columns[index];
                const processingIndex = this.columnModel.getRenderIndex(column.colId);
                if (processingIndex === undefined)
                    throw new Error(`Missing column "${column.colId}"`);
                bindings.push({
                    column,
                    columnIndex: index,
                    logicalIndex: base + index + 1,
                    processingIndex,
                    surface,
                    left:
                        surfaces && layout.context.direction === 'rtl'
                            ? canvasWidth - partition.offsets[index] - column.width
                            : partition.offsets[index],
                });
            }
        }
        return bindings;
    }

    private bindAriaOwnership(
        bindings: readonly HeaderBinding<T>[],
        surfaces: Readonly<HeaderSurfaceContext>,
    ): void {
        if (!this.surfaces) {
            surfaces.start.setAttribute('role', 'presentation');
            surfaces.end.setAttribute('role', 'presentation');
        }
        this.surfaces = surfaces;
        if (!bindings.length) {
            if (this.ariaOwns !== null) {
                for (const attribute of ['role', 'aria-rowindex', 'aria-owns'])
                    this.headerRow.removeAttribute(attribute);
                this.ariaOwns = null;
            }
            return;
        }
        if (this.ariaOwns === null) {
            this.headerRow.setAttribute('role', 'row');
            this.headerRow.setAttribute('aria-rowindex', String(this.headerRowCount));
        }
        const owns = bindings
            .map((binding) => `${this.idPrefix}-cell-${binding.processingIndex}`)
            .join(' ');
        if (this.ariaOwns !== owns) {
            this.headerRow.setAttribute('aria-owns', owns);
            this.ariaOwns = owns;
        }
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
            slot.element.removeAttribute('aria-label');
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
