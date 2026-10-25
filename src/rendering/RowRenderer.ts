import type {
    IndexRange,
    VerticalScrollState,
    FocusPosition,
    GridApi,
    CellRendererParams,
    CellRendererInstance,
    GridErrorOperation,
} from '../types';
import type { ColumnModel, NormalizedColumn } from '../model/ColumnModel';
import type { CellSlot, RowPool, RowSlot, RowSurface } from './RowPool';
import type { ClientSideRowModel, RenderableRowModel } from '../model/RowModel';
import { GridValueError, type ValueService } from '../model/ValueService';
import { RowIdentityError, type RowIdentityModel } from '../model/RowIdentityModel.ts';
import type { SelectionModel } from '../model/SelectionModel.ts';
import type { CellSelectionPreview } from '../grid/GridSelectionController.ts';
import type { HierarchyView, HierarchyRow } from '../data/hierarchy/HierarchyView';
import { bindHierarchyCellContent } from './HierarchyCellContent';

export interface RowRenderStats {
    rowLayoutWrites: number;
    cellLayoutWrites: number;
    cellContentWrites: number;
}

export interface RowRenderResult extends RowRenderStats {
    readonly errors: readonly (GridValueError | RowIdentityError)[];
}

export interface RowSelectionRenderContext<T extends object> {
    readonly model: SelectionModel;
    readonly identity: RowIdentityModel<T>;
    readonly checkboxColId?: string | null;
    readonly rowEnabled?: boolean;
    readonly cellEnabled?: boolean;
    readonly preview?: Readonly<CellSelectionPreview> | null;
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

interface RendererContext<T extends object> {
    readonly api: GridApi<T>;
    readonly getIdentity: () => RowIdentityModel<T>;
}
interface RendererEntry<T extends object> {
    readonly instance: CellRendererInstance<T>;
    readonly destroy: CellRendererInstance<T>['destroy'];
    readonly mount?: CellRendererInstance<T>['mount'];
    readonly update?: CellRendererInstance<T>['update'];
    readonly element: HTMLElement;
    readonly rowId: string;
    readonly dataEpoch: string;
    readonly colId: string;
    sourceIndex: number;
}
type RendererOperation = Extract<GridErrorOperation, `renderer${string}`>;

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
    private activeHierarchy: HierarchyView<T> | null = null;
    private hasAsyncStatus = false;
    private rowModelVersion = 0;
    private readonly idPrefix = `next-grid-rows-${++rendererSequence}`;
    private ownershipRange: Readonly<IndexRange> | null = null;
    private hasBodyFocus = false;
    private readonly renderers: Map<CellSlot, RendererEntry<T>> | null;
    private readonly rendererInstances: WeakSet<object> | null;
    private readonly rendererRoots: WeakSet<HTMLElement> | null;

    constructor(
        private readonly pool: RowPool,
        private readonly columnModel: ColumnModel<T>,
        private readonly valueService: ValueService<T>,
        private readonly bodyContent: HTMLElement,
        private rowHeight: number,
        private readonly headerRowCount = 1,
        private readonly rowOwner?: HTMLElement,
        private rendererContext?: RendererContext<T>,
    ) {
        this.renderers = rendererContext ? new Map() : null;
        this.rendererInstances = rendererContext ? new WeakSet() : null;
        this.rendererRoots = rendererContext ? new WeakSet() : null;
    }

    setRowHeight(height: number): void {
        if (!Number.isSafeInteger(height) || height <= 0)
            throw new Error('Row height must be a positive integer');
        this.rowHeight = height;
    }

    getActiveRows(): ReadonlyMap<number, RowSlot> {
        return this.activeRows;
    }

    /** Prepare bounded slot metadata; rejected commands must not change live bindings. */
    prepareRowTransaction(
        previous: ClientSideRowModel<T>,
        next: ClientSideRowModel<T>,
    ): () => void {
        if (this.activeRowModel !== previous) return (): void => {};
        const oldDataVersion = previous.getDataVersion();
        const oldMappingVersion = previous.getMappingVersion();
        const dataVersion = next.getDataVersion();
        const mappingVersion = next.getMappingVersion();
        const previousRendererEpoch = this.rendererContext?.getIdentity().getDataEpoch();
        const patches = [...this.activeRows].map(([displayIndex, slot]) => {
            const before = previous.getSourceIndex(displayIndex);
            const after = next.getSourceIndex(displayIndex);
            const sameRow =
                before !== undefined &&
                before === after &&
                slot.sourceIndex === before &&
                previous.getSourceRow(before) === next.getSourceRow(after);
            return {
                slot,
                cells: [...slot.activeCells.values()].map((cell) => ({
                    cell,
                    custom:
                        this.renderers !== null &&
                        Boolean(this.columnModel.getRenderColumn(cell.columnIndex)?.cellRenderer),
                    current:
                        sameRow &&
                        cell.displayIndex === displayIndex &&
                        cell.rowModelVersion === this.rowModelVersion &&
                        cell.dataVersion === oldDataVersion &&
                        cell.mappingVersion === oldMappingVersion,
                })),
            };
        });
        return (): void => {
            if (this.activeRowModel !== previous) return;
            this.activeRowModel = next;
            const rendererEpochChanged =
                previousRendererEpoch !== undefined &&
                this.rendererContext!.getIdentity().getDataEpoch() !== previousRendererEpoch;
            for (const patch of patches) {
                if (patch.slot.selection) patch.slot.selection.rowModelVersion = -1;
                for (const { cell, current: unchanged, custom } of patch.cells) {
                    const current = unchanged && !(custom && rendererEpochChanged);
                    cell.dataVersion = current ? dataVersion : -1;
                    if (current) cell.mappingVersion = mappingVersion;
                }
            }
        };
    }

    getBoundCell(displayIndex: number, colId: string): HTMLElement | null {
        return this.getBoundCellInfo(displayIndex, colId)?.element ?? null;
    }

    getBoundCheckbox(displayIndex: number, colId: string): HTMLInputElement | null {
        const row = this.activeRows.get(displayIndex);
        const checkbox = row?.selection?.checkbox;
        const cell = this.getBoundCell(displayIndex, colId);
        return checkbox && !checkbox.hidden && !checkbox.disabled && checkbox.parentElement === cell
            ? checkbox
            : null;
    }

    getBoundGroupToggle(displayIndex: number): HTMLButtonElement | null {
        const button = this.activeRows.get(displayIndex)?.hierarchy?.toggle;
        return button && !button.hidden && button.isConnected ? button : null;
    }

    getBoundCellInfo(displayIndex: number, colId: string): Readonly<CellSlot> | null {
        const row = this.activeRows.get(displayIndex);
        if (!row) return null;
        const column = this.columnModel.getRenderIndex(colId);
        const cell = column === undefined ? undefined : row.activeCells.get(column);
        return cell?.colId === colId && cell.displayIndex === displayIndex ? cell : null;
    }

    isBindingCurrent(
        rowModel: RenderableRowModel<T>,
        displayIndex: number,
        colId: string,
        verticalScroll: Readonly<VerticalScrollState>,
        hierarchy: HierarchyView<T> | null = null,
    ): boolean {
        const cell = this.getBoundCellInfo(displayIndex, colId);
        const row = this.activeRows.get(displayIndex);
        return (
            this.activeRowModel === rowModel &&
            this.activeHierarchy === hierarchy &&
            Boolean(
                cell &&
                row &&
                cell.dataVersion === rowModel.getDataVersion() &&
                cell.mappingVersion === rowModel.getMappingVersion() &&
                (!this.hasAsyncStatus ||
                    cell.asyncStatus ===
                        (hierarchy?.getDisplayRow(displayIndex)?.availability ??
                            rowModel.getRowStatus?.(displayIndex))) &&
                cell.layoutVersion === this.columnModel.getLayoutSnapshot().layoutVersion &&
                row.top ===
                    displayIndex * this.rowHeight -
                        verticalScroll.logicalScrollTop +
                        verticalScroll.physicalScrollTop,
            )
        );
    }

    paintFocus(position: Readonly<FocusPosition>, version: number): number {
        const hasBodyFocus = position?.kind === 'cell';
        // Released cells reset focus paint; an empty target only needs to clear prior paint once.
        if (!hasBodyFocus && !this.hasBodyFocus) return 0;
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
        this.hasBodyFocus = hasBodyFocus;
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
        selection?: Readonly<RowSelectionRenderContext<T>>,
        hierarchy: HierarchyView<T> | null = null,
    ): Readonly<RowRenderResult> {
        if (
            surfaces &&
            (!Number.isFinite(surfaces.centerCanvasWidth) || surfaces.centerCanvasWidth < 0)
        )
            throw new Error('Row surface center canvas width must be nonnegative and finite');
        const errors: (GridValueError | RowIdentityError)[] = [];
        this.stats.rowLayoutWrites = 0;
        this.stats.cellLayoutWrites = 0;
        this.stats.cellContentWrites = 0;
        const clearHierarchy = this.activeHierarchy !== null && hierarchy === null;
        if (this.activeRowModel !== rowModel || this.activeHierarchy !== hierarchy) {
            if (this.hasAsyncStatus && !rowModel.getRowStatus) {
                for (const row of this.activeRows.values())
                    for (const cell of row.activeCells.values()) {
                        cell.element.classList.remove('grid-cell-loading', 'grid-cell-data-error');
                        cell.element.removeAttribute('aria-busy');
                    }
            }
            this.hasAsyncStatus = rowModel.getRowStatus !== undefined;
            this.activeRowModel = rowModel;
            this.activeHierarchy = hierarchy;
            this.rowModelVersion++;
        }
        this.releaseRowsOutside(rowRange, errors);
        if (rowRange.last < rowRange.first) {
            this.bindRowOwnership(rowRange);
            return this.createResult(errors);
        }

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

            const hierarchyRow = hierarchy?.getDisplayRow(displayIndex);
            const sourceIndex = hierarchy
                ? (hierarchy.getSourceIndex(displayIndex) ?? -1)
                : (rowModel.getSourceIndex(displayIndex) ?? displayIndex);
            if (this.bindRow(slot, displayIndex, sourceIndex, verticalScroll)) {
                this.stats.rowLayoutWrites += slot.fragments ? 3 : 1;
            }
            const data = bindings.length
                ? hierarchy
                    ? sourceIndex >= 0
                        ? hierarchy.getSourceRow(sourceIndex)
                        : undefined
                    : rowModel.getRow(displayIndex)
                : undefined;
            this.syncCells(
                slot,
                displayIndex,
                sourceIndex,
                data,
                bindings,
                dataVersion,
                mappingVersion,
                errors,
                desired,
                hierarchyRow?.availability ??
                    (data !== undefined
                        ? 'loaded'
                        : (rowModel.getRowStatus?.(displayIndex) ?? 'idle')),
                hierarchyRow,
            );
            if (surfaces) this.bindAriaOwnership(slot, bindings);
            if (hierarchy || clearHierarchy) this.bindHierarchyRow(slot, hierarchyRow);
            if (selection) this.paintRowSelection(slot, data, dataVersion, selection, errors);
        }
        this.bindRowOwnership(bindings.length ? rowRange : { first: 0, last: -1 });
        return this.createResult(errors);
    }

    private bindRowOwnership(range: Readonly<IndexRange>): void {
        if (
            !this.rowOwner ||
            (this.ownershipRange?.first === range.first && this.ownershipRange.last === range.last)
        )
            return;
        const ids: string[] = [];
        for (let index = range.first; index <= range.last; index++)
            ids.push(this.activeRows.get(index)!.element.id);
        if (ids.length) this.rowOwner.setAttribute('aria-owns', ids.join(' '));
        else this.rowOwner.removeAttribute('aria-owns');
        this.ownershipRange = { ...range };
    }

    private paintRowSelection(
        slot: RowSlot,
        data: T | undefined,
        dataVersion: number,
        context: Readonly<RowSelectionRenderContext<T>>,
        errors: (GridValueError | RowIdentityError)[],
    ): void {
        const state = slot.selection;
        if (!state) throw new Error('Missing enabled row-selection pool metadata');
        const hasData = data !== undefined;
        if (
            state.sourceIndex !== slot.sourceIndex ||
            state.dataVersion !== dataVersion ||
            state.rowModelVersion !== this.rowModelVersion ||
            state.hasData !== hasData
        ) {
            state.rowId = null;
            try {
                if (hasData)
                    state.rowId = context.identity.getRowId(slot.sourceIndex, data) ?? null;
            } catch (error) {
                if (!(error instanceof RowIdentityError)) throw error;
                errors.push(error);
            }
            state.sourceIndex = slot.sourceIndex;
            state.dataVersion = dataVersion;
            state.rowModelVersion = this.rowModelVersion;
            state.hasData = hasData;
        }
        const selected =
            context.rowEnabled !== false &&
            state.rowId !== null &&
            context.model.isRowSelected(state.rowId);
        for (const element of [slot.element, slot.fragments?.start, slot.fragments?.end]) {
            if (element && element.classList.contains('grid-row-selected') !== selected)
                element.classList.toggle('grid-row-selected', selected);
        }
        const aria = context.rowEnabled === false || state.rowId === null ? null : selected;
        if (state.selected !== aria) {
            if (aria === null) slot.element.removeAttribute('aria-selected');
            else slot.element.setAttribute('aria-selected', String(aria));
            state.selected = aria;
        }
        if (context.cellEnabled) {
            const epoch = context.identity.getDataEpoch();
            const version = context.model.getVersion();
            for (const cell of slot.activeCells.values()) {
                if (this.columnModel.getColumnById(cell.colId!)?.kind === 'selection') continue;
                const preview = context.preview;
                const committed =
                    (this.activeHierarchy !== null &&
                        context.model.isDisplayCellSelected(
                            slot.displayIndex,
                            cell.colId!,
                            preview?.excludedRangeId,
                        )) ||
                    (hasData &&
                        context.model.isCellSelected(
                            state.rowId,
                            slot.sourceIndex,
                            epoch,
                            cell.colId!,
                            preview?.excludedRangeId,
                        ));
                const active = preview
                    ? (slot.displayIndex >= preview.first &&
                          slot.displayIndex <= preview.last &&
                          preview.colIds.has(cell.colId!)) ||
                      (preview.add && committed)
                    : committed;
                if (cell.selectionActive !== active) {
                    cell.element.classList.toggle('grid-cell-selected', active);
                    cell.element.setAttribute('aria-selected', String(active));
                    cell.selectionActive = active;
                }
                cell.selectionVersion = version;
            }
        }
        const checkbox = state.checkbox;
        if (checkbox) {
            const index = context.checkboxColId
                ? this.columnModel.getRenderIndex(context.checkboxColId)
                : undefined;
            // Flat unavailable rows retain a disabled control; hierarchy rows need real data.
            const target =
                index === undefined || (this.activeHierarchy !== null && !hasData)
                    ? undefined
                    : slot.activeCells.get(index);
            for (const cell of slot.activeCells.values()) {
                const placed = cell === target;
                if (cell.element.classList.contains('grid-cell-has-checkbox') !== placed)
                    cell.element.classList.toggle('grid-cell-has-checkbox', placed);
            }
            if (target) {
                if (checkbox.parentElement !== target.element)
                    target.element.insertBefore(checkbox, target.element.firstChild);
                if (checkbox.hidden) checkbox.hidden = false;
            } else if (checkbox.parentElement) {
                checkbox.remove();
                checkbox.hidden = true;
            }
            if (checkbox.checked !== selected) checkbox.checked = selected;
            if (checkbox.disabled !== (state.rowId === null))
                checkbox.disabled = state.rowId === null;
            const label = state.rowId === null ? 'Unavailable row' : `Select row ${state.rowId}`;
            if (checkbox.getAttribute('aria-label') !== label)
                checkbox.setAttribute('aria-label', label);
        }
    }

    destroy(): readonly GridValueError[] {
        const errors: GridValueError[] = [];
        if (this.renderers)
            for (const cell of this.renderers.keys()) this.disposeRenderer(cell, errors);
        for (const slot of this.activeRows.values()) {
            this.pool.releaseRow(slot);
        }
        this.activeRows.clear();
        this.activeRowModel = null;
        this.activeHierarchy = null;
        this.rowOwner?.removeAttribute('aria-owns');
        this.ownershipRange = null;
        this.hasBodyFocus = false;
        this.rendererContext = undefined;
        return errors;
    }

    private releaseRowsOutside(
        range: IndexRange,
        errors: (GridValueError | RowIdentityError)[],
    ): void {
        for (const [displayIndex, slot] of this.activeRows) {
            if (displayIndex < range.first || displayIndex > range.last) {
                this.activeRows.delete(displayIndex);
                if (this.renderers)
                    for (const cell of slot.activeCells.values())
                        this.disposeRenderer(cell, errors);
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
        errors: (GridValueError | RowIdentityError)[],
        desired: ReadonlySet<number>,
        status: 'idle' | 'loading' | 'loaded' | 'error',
        hierarchyRow?: Readonly<HierarchyRow<T>>,
    ): void {
        for (const columnIndex of slot.activeCells.keys()) {
            if (!desired.has(columnIndex)) {
                if (this.renderers)
                    this.disposeRenderer(slot.activeCells.get(columnIndex)!, errors);
                this.pool.releaseCell(slot, columnIndex);
            }
        }

        const placeholderColumn =
            status === 'loading' || status === 'error'
                ? bindings.find((item) => item.column.kind !== 'selection')
                : undefined;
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
                        errors,
                        status,
                        binding === placeholderColumn,
                        slot,
                        hierarchyRow,
                    )
                ) {
                    this.stats.cellContentWrites++;
                }
            } catch (error) {
                if (!(error instanceof GridValueError)) throw error;
                if (this.hasAsyncStatus) cell.asyncStatus = status;
                if (this.renderers) this.disposeRenderer(cell, errors);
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
        // Pool release clears classes before a slot changes column ownership.
        if (column.kind === 'selection') cell.element.classList.add('grid-selection-column');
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
                const columnIndex = this.columnModel.getRenderIndex(column.colId);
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
        if (!bindings.length) {
            if (slot.ariaDisplayIndex !== -1) {
                for (const attribute of ['role', 'aria-rowindex', 'aria-owns', 'id'])
                    slot.element.removeAttribute(attribute);
                slot.ariaDisplayIndex = -1;
                slot.ariaOwns = null;
            }
            return;
        }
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
        errors: (GridValueError | RowIdentityError)[],
        status: 'idle' | 'loading' | 'loaded' | 'error',
        showPlaceholder: boolean,
        slot: RowSlot,
        hierarchyRow?: Readonly<HierarchyRow<T>>,
    ): boolean {
        const hasData = rowData !== undefined;
        const column = this.columnModel.getRenderColumn(cell.columnIndex)!;
        if (
            cell.displayIndex === displayIndex &&
            cell.rowModelVersion === this.rowModelVersion &&
            cell.dataVersion === dataVersion &&
            cell.mappingVersion === mappingVersion &&
            cell.valueVersion === column.valueVersion &&
            cell.hasData === hasData &&
            (!this.hasAsyncStatus || cell.asyncStatus === status)
        ) {
            return false;
        }

        if (
            hierarchyRow &&
            hierarchyRow.availability === 'loaded' &&
            column.kind !== 'selection' &&
            (column.kind === 'hierarchy' || rowData === undefined)
        ) {
            if (this.renderers) this.disposeRenderer(cell, errors);
            bindHierarchyCellContent(this.activeHierarchy!, hierarchyRow, slot, cell, column.colId);
        } else if (rowData !== undefined && column.kind === undefined && column.cellRenderer) {
            this.bindRenderer(cell, column, rowData, sourceIndex, displayIndex, errors);
        } else {
            if (this.renderers) this.disposeRenderer(cell, errors);
            if (column.kind === 'hierarchy') {
                cell.element.classList.remove('grid-hierarchy-cell');
                cell.element.style.removeProperty('--next-grid-hierarchy-level');
            }
            const content =
                rowData === undefined || column.kind === 'selection'
                    ? rowData === undefined &&
                      showPlaceholder &&
                      status !== 'loaded' &&
                      status !== 'idle'
                        ? status === 'error'
                            ? 'Unable to load'
                            : 'Loading...'
                        : ''
                    : this.valueService.formatValue(column, rowData, sourceIndex);
            (cell.content ?? cell.element).textContent = content;
        }
        this.clearCellError(cell);
        if (this.hasAsyncStatus) {
            const missing = rowData === undefined && status !== 'idle';
            cell.element.classList.toggle('grid-cell-loading', missing && status === 'loading');
            cell.element.classList.toggle('grid-cell-data-error', missing && status === 'error');
            if (missing && status === 'loading') cell.element.setAttribute('aria-busy', 'true');
            else cell.element.removeAttribute('aria-busy');
        }
        cell.displayIndex = displayIndex;
        cell.rowModelVersion = this.rowModelVersion;
        cell.dataVersion = dataVersion;
        cell.mappingVersion = mappingVersion;
        cell.valueVersion = column.valueVersion;
        cell.hasData = hasData;
        if (this.hasAsyncStatus) cell.asyncStatus = status;
        return true;
    }

    private bindHierarchyRow(slot: RowSlot, row?: Readonly<HierarchyRow<T>>): void {
        for (const element of [slot.element, slot.fragments?.start, slot.fragments?.end]) {
            if (!element) continue;
            if (row) {
                element.dataset.nodeKind = row.node.kind;
                if (row.node.kind === 'group' || row.node.kind === 'aggregate')
                    element.classList.add('grid-row-synthetic');
                else element.classList.remove('grid-row-synthetic');
                if (
                    row.availability !== 'loaded' ||
                    (row.node.kind !== 'leaf' && row.node.kind !== 'tree') ||
                    (row.node.kind === 'tree' && !row.node.hasData)
                )
                    delete element.dataset.sourceIndex;
            } else {
                delete element.dataset.nodeKind;
                element.classList.remove('grid-row-synthetic');
            }
        }
        if (row && slot.ariaDisplayIndex !== -1) {
            slot.element.setAttribute('aria-level', String(row.level));
            if (row.expandable) slot.element.setAttribute('aria-expanded', String(row.expanded));
            else slot.element.removeAttribute('aria-expanded');
        } else {
            slot.element.removeAttribute('aria-level');
            slot.element.removeAttribute('aria-expanded');
        }
    }

    private bindRenderer(
        cell: CellSlot,
        column: Readonly<NormalizedColumn<T>>,
        data: T,
        sourceIndex: number,
        displayIndex: number,
        errors: (GridValueError | RowIdentityError)[],
    ): void {
        const context = this.rendererContext!;
        const identity = context.getIdentity();
        const rowId = invokeRenderer('rendererFactory', column.colId, sourceIndex, () => {
            const id = identity.getRowId(sourceIndex, data);
            if (id === undefined) throw new Error('Renderer row identity is unavailable');
            return id;
        });
        const dataEpoch = identity.getDataEpoch();
        const previous = this.renderers!.get(cell);
        if (
            previous &&
            (previous.rowId !== rowId ||
                previous.dataEpoch !== dataEpoch ||
                previous.colId !== column.colId)
        )
            this.disposeRenderer(cell, errors);
        const value = this.valueService.getValue(column, data, sourceIndex);
        const params: Readonly<CellRendererParams<T>> = Object.freeze({
            data,
            colId: column.colId,
            value,
            formattedValue: this.valueService.formatResolvedValue(column, data, sourceIndex, value),
            sourceIndex,
            displayIndex,
            rowId,
            dataEpoch,
            document: cell.element.ownerDocument,
            api: context.api,
        });
        const current = this.renderers!.get(cell);
        if (current) {
            current.sourceIndex = sourceIndex;
            if (current.update) {
                const retained = invokeRenderer('rendererUpdate', column.colId, sourceIndex, () =>
                    current.update!.call(current.instance, params),
                );
                if (current.element.parentElement !== cell.content)
                    throw new GridValueError(
                        'rendererUpdate',
                        column.colId,
                        [sourceIndex],
                        'Renderer update must retain its owned root',
                    );
                if (retained) return;
            }
            this.disposeRenderer(cell, errors);
        }
        let candidate: CellRendererInstance<T> | undefined;
        let ownsCandidate = false;
        let root: HTMLElement | undefined;
        let destroy: CellRendererInstance<T>['destroy'] | undefined;
        let mount: CellRendererInstance<T>['mount'];
        let update: CellRendererInstance<T>['update'];
        try {
            candidate = invokeRenderer('rendererFactory', column.colId, sourceIndex, () =>
                column.cellRenderer!(params),
            );
            const instance = candidate;
            root = invokeRenderer('rendererFactory', column.colId, sourceIndex, () => {
                if (!instance || typeof instance !== 'object')
                    throw new TypeError('Renderer factory must return an instance');
                if (this.rendererInstances!.has(instance))
                    throw new Error('Renderer instance cannot be shared or reused');
                this.rendererInstances!.add(instance);
                ownsCandidate = true;
                destroy = instance.destroy;
                mount = instance.mount;
                update = instance.update;
                for (const name of ['destroy', 'mount', 'update'] as const) {
                    const method = { destroy, mount, update }[name];
                    if (
                        (name === 'destroy' || method !== undefined) &&
                        typeof method !== 'function'
                    )
                        throw new TypeError(`Renderer ${name} must be a function`);
                }
                const element = instance.element;
                const ElementClass = params.document.defaultView?.HTMLElement;
                if (
                    !ElementClass ||
                    !(element instanceof ElementClass) ||
                    element.ownerDocument !== params.document ||
                    element.parentNode ||
                    element.isConnected
                )
                    throw new TypeError(
                        'Renderer element must be a detached same-document HTMLElement',
                    );
                if (this.rendererRoots!.has(element))
                    throw new Error('Renderer root cannot be shared or reused');
                this.rendererRoots!.add(element);
                return element;
            });
            const entry: RendererEntry<T> = {
                instance,
                destroy: destroy!,
                mount,
                update,
                element: root,
                rowId,
                dataEpoch,
                colId: column.colId,
                sourceIndex,
            };
            this.renderers!.set(cell, entry);
            ownsCandidate = false;
            cell.content!.replaceChildren(root);
            invokeRenderer('rendererMount', column.colId, sourceIndex, () => mount?.call(instance));
            if (root.parentElement !== cell.content)
                throw new GridValueError(
                    'rendererMount',
                    column.colId,
                    [sourceIndex],
                    'Renderer mount must retain its owned root',
                );
        } catch (error) {
            if (ownsCandidate && candidate && typeof destroy === 'function') {
                try {
                    invokeRenderer('rendererDestroy', column.colId, sourceIndex, () =>
                        destroy!.call(candidate!),
                    );
                } catch (cleanup) {
                    if (cleanup instanceof GridValueError) errors.push(cleanup);
                    else throw cleanup;
                } finally {
                    root?.remove();
                }
            }
            throw error;
        }
    }

    private disposeRenderer(cell: CellSlot, errors: (GridValueError | RowIdentityError)[]): void {
        const entry = this.renderers!.get(cell);
        if (!entry) return;
        this.renderers!.delete(cell);
        try {
            invokeRenderer('rendererDestroy', entry.colId, entry.sourceIndex, () =>
                entry.destroy.call(entry.instance),
            );
        } catch (error) {
            if (error instanceof GridValueError) errors.push(error);
            else throw error;
        } finally {
            entry.element.remove();
        }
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
        const column = this.columnModel.getRenderColumn(cell.columnIndex)!;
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

        (cell.content ?? cell.element).textContent = '';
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

    private createResult(
        errors: readonly (GridValueError | RowIdentityError)[],
    ): Readonly<RowRenderResult> {
        return Object.freeze({
            rowLayoutWrites: this.stats.rowLayoutWrites,
            cellLayoutWrites: this.stats.cellLayoutWrites,
            cellContentWrites: this.stats.cellContentWrites,
            errors: Object.freeze([...errors]),
        });
    }
}

function invokeRenderer<R>(
    operation: RendererOperation,
    colId: string,
    sourceIndex: number,
    callback: () => R,
): R {
    try {
        const result = callback();
        if (
            result !== null &&
            (typeof result === 'object' || typeof result === 'function') &&
            typeof Reflect.get(result, 'then') === 'function'
        ) {
            try {
                Promise.prototype.then.call(result, undefined, (): undefined => undefined);
            } catch {
                /* not a native Promise */
            }
            throw new TypeError('Renderer callbacks must be synchronous');
        }
        if (operation === 'rendererUpdate' && typeof result !== 'boolean')
            throw new TypeError('Renderer update must return a boolean');
        if (
            (operation === 'rendererMount' || operation === 'rendererDestroy') &&
            result !== undefined
        )
            throw new TypeError('Renderer mount/destroy must return void');
        return result;
    } catch (cause) {
        throw new GridValueError(
            operation,
            colId,
            [sourceIndex],
            cause instanceof Error ? cause.message : String(cause),
            cause,
        );
    }
}
