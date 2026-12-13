import { DEFAULT_GRID_TEXT, type GridText } from '../locale/GridText.ts';
import type { IndexRange, VerticalScrollState, FocusPosition } from '../types';
import type { ColumnLayoutSnapshot } from '../model/ColumnLayout';
import type { ColumnModel, NormalizedColumn } from '../model/ColumnModel';
import type { CellSlot, RowPool, RowSlot } from './RowPool';
import { ClientSideRowModel, DirectRowModel, type RenderableRowModel } from '../model/RowModel';
import { GridValueError, type ValueService } from '../model/ValueService';
import type { RowIdentityError } from '../model/RowIdentityModel.ts';
import type { HierarchyView, HierarchyRow } from '../data/hierarchy/HierarchyView';
import { bindHierarchyCellContent, clearHierarchyIndent } from './HierarchyCellContent';
import { CellRendererLifecycle, type CellRendererContext } from './CellRendererLifecycle.ts';
import {
    paintRowSelection,
    paintRangeEdges,
    paintPivotRowSelection,
    type RowSelectionRenderContext,
} from './SelectionPainter.ts';
import { resolveRowRenderOffset } from './ViewportNavigation.ts';
import { UniformRowGeometry, type RowGeometry } from './RowGeometry.ts';
import type { RealRowParams } from '../types/layout';
import type { RowContentLifecycle } from './RowContentLifecycle';
import type { DetailContentLifecycle } from './DetailContentLifecycle';
import type { FullWidthRowDescriptor } from '../grid/GridRowContentController';
import { realRowAddressKey, snapshotRealRowAddress } from '../model/RealRowAddress';
import type { PinnedRowsRenderContext } from './PinnedRowsRenderContext';
import { pinnedRegionAddressKey } from '../model/PinnedRegionAddress.ts';
import type { PivotResultView } from '../data/pivot/PivotResultView';
import type { SelectionModel } from '../model/SelectionModel';
import type { SpanProjection } from '../model/SpanIndex';
import type { RowBinding, SpanCellBinding } from './SpanCellBinding';
import { writeCellText } from './CellText';
import {
    writeCellClassCallback,
    writeColumnAlignment,
    writeColumnClasses,
} from './ColumnSlotPresentation';

export interface RowRenderStats {
    rowLayoutWrites: number;
    cellLayoutWrites: number;
    cellContentWrites: number;
}

export interface RowRenderResult extends RowRenderStats {
    readonly errors: readonly (GridValueError | RowIdentityError)[];
}

export interface RowSurfaceContext<T extends object = object> {
    readonly spans?: Readonly<SpanProjection>;
    readonly pivotView?: PivotResultView;
    readonly pivotSelection?: SelectionModel | null;
    readonly centerCanvasWidth: number;
    readonly rowGeometry?: RowGeometry;
    readonly fullWidthRows?: ReadonlyMap<number, Readonly<FullWidthRowDescriptor<T>>>;
    readonly detailRows?: ReadonlyMap<number, Readonly<FullWidthRowDescriptor<T>>>;
    readonly masterRows?: ReadonlyMap<number, Readonly<RealRowParams<T>>>;
    readonly pinnedRows?: Readonly<PinnedRowsRenderContext<T>>;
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
    private activeHierarchy: HierarchyView<T> | null = null;
    private activePivot: PivotResultView | null = null;
    private hasAsyncStatus = false;
    private rowModelVersion = 0;
    declare private rowContentGeneration?: number;
    private readonly idPrefix = `next-grid-rows-${++rendererSequence}`;
    private ownershipRange: Readonly<IndexRange> | null = null;
    private hasBodyFocus = false;
    // Created by the first cell renderer: plain grids keep a text-only pool.
    private rendererLifecycle: CellRendererLifecycle<T> | null = null;
    private rendererContext: CellRendererContext<T> | undefined;
    private selectionColumns: ReadonlySet<string>[] | null = null;
    private rowGeometry: RowGeometry | null = null;
    private uniformHeight: number | null;
    private readonly loadingText: string;
    private readonly loadErrorText: string;
    private ariaRowOffset: number;
    declare private pinnedRows?: Readonly<PinnedRowsRenderContext<T>>;
    declare private spanBinding?: SpanCellBinding<T>;

    constructor(
        private readonly pool: RowPool,
        private readonly columnModel: ColumnModel<T>,
        private readonly valueService: ValueService<T>,
        private readonly bodyContent: HTMLElement,
        private rowHeight: number,
        headerRowCount = 1,
        private readonly rowOwner?: HTMLElement,
        rendererContext?: CellRendererContext<T>,
        private readonly rowContent?: RowContentLifecycle<T>,
        private readonly detailContent?: DetailContentLifecycle<T>,
        private readonly promoteCenterRows = true,
        private readonly text: GridText = DEFAULT_GRID_TEXT,
        /** The spans module's binding; a projection has spans only when it is installed. */
        private readonly SpanBinding?: typeof SpanCellBinding,
    ) {
        this.loadingText = text.get('cellLoading');
        this.loadErrorText = text.get('cellLoadError');
        this.uniformHeight = rowHeight;
        this.ariaRowOffset = headerRowCount;
        this.rendererContext = rendererContext;
    }

    setRowHeight(height: number): void {
        if (!Number.isFinite(height) || height <= 0 || height > Number.MAX_SAFE_INTEGER)
            throw new Error(
                'Row height must be positive, finite and within safe numeric precision',
            );
        this.rowHeight = height;
        this.rowGeometry = null;
        this.uniformHeight = height;
    }

    setAriaRowOffset(offset: number): void {
        if (!Number.isSafeInteger(offset) || offset < 0) throw new Error('Invalid ARIA row offset');
        if (offset === this.ariaRowOffset) return;
        this.ariaRowOffset = offset;
        for (const row of this.activeRows.values()) row.ariaDisplayIndex = -1;
    }

    private lifecycle(): CellRendererLifecycle<T> {
        if (this.rendererLifecycle) return this.rendererLifecycle;
        if (!this.rendererContext) throw new Error('Cell renderer lifecycle is unavailable');
        return (this.rendererLifecycle = new CellRendererLifecycle(
            this.rendererContext,
            this.valueService,
        ));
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
        const previousRendererEpoch = this.rendererLifecycle?.getDataEpoch();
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
                        this.rendererLifecycle !== null &&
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
                this.rendererLifecycle!.getDataEpoch() !== previousRendererEpoch;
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

    getBoundDetailToggle(displayIndex: number, colId?: string): HTMLButtonElement | null {
        const button = this.activeRows.get(displayIndex)?.detailToggle;
        return button &&
            !button.hidden &&
            button.isConnected &&
            (!colId || button.parentElement === this.getBoundCell(displayIndex, colId))
            ? button
            : null;
    }

    getRetiringDetailFocus(
        rowModel: RenderableRowModel<T>,
        range: Readonly<IndexRange>,
        rows: ReadonlyMap<number, Readonly<FullWidthRowDescriptor<T>>> | undefined,
        masters?: ReadonlyMap<number, Readonly<RealRowParams<T>>>,
    ): number | null | undefined {
        const owner = this.detailContent?.getRetiringFocusedOwner(
            range,
            rows,
            (this.rowContentGeneration ?? 0) + (this.activeRowModel === rowModel ? 0 : 1),
        );
        if (!owner) return undefined;
        return owner.displayIndex >= range.first &&
            owner.displayIndex <= range.last &&
            (rowModel.getRow(owner.displayIndex) === owner.data ||
                (masters?.get(owner.displayIndex) &&
                    realRowAddressKey(
                        snapshotRealRowAddress(masters.get(owner.displayIndex)!.address),
                    ) === realRowAddressKey(owner.address)))
            ? owner.displayIndex
            : null;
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
        geometry: RowGeometry,
        hierarchy: HierarchyView<T> | null = null,
    ): boolean {
        const cell = this.getBoundCellInfo(displayIndex, colId);
        const row = this.activeRows.get(displayIndex);
        // Height-only commits can retire pixels without replacing the hierarchy view.
        return (
            this.activeRowModel === rowModel &&
            this.activeHierarchy === hierarchy &&
            this.rowGeometry === geometry &&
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
                row.top === this.getRowTop(displayIndex) + this.getRowRenderOffset(verticalScroll),
            )
        );
    }

    getRenderedScrollTop(verticalScroll: Readonly<VerticalScrollState>): number {
        return verticalScroll.physicalScrollTop - this.getRowRenderOffset(verticalScroll);
    }

    private getRowRenderOffset(verticalScroll: Readonly<VerticalScrollState>): number {
        if (verticalScroll.physicalScrollTop === verticalScroll.logicalScrollTop) return 0;
        return resolveRowRenderOffset(
            verticalScroll,
            this.bodyContent.ownerDocument.defaultView?.devicePixelRatio ?? 1,
        );
    }

    paintFocus(
        position: Readonly<FocusPosition>,
        version: number,
        contentTarget?: HTMLElement | null,
    ): number {
        const regionKey =
            position?.kind === 'region' && this.pinnedRows?.region === position.row.region
                ? pinnedRegionAddressKey(position.row)
                : undefined;
        const hasBodyFocus =
            position?.kind === 'cell' ||
            position?.kind === 'fullWidth' ||
            position?.kind === 'pivotResult' ||
            regionKey !== undefined;
        // Released cells reset focus paint; an empty target only needs to clear prior paint once.
        if (!hasBodyFocus && !this.hasBodyFocus) return 0;
        let writes = 0;
        for (const row of this.activeRows.values()) {
            const regionFocused =
                regionKey !== undefined &&
                JSON.stringify(this.pinnedRows?.rows[row.displayIndex]?.address) === regionKey;
            const host = row.contentHost;
            const active =
                position?.kind === 'fullWidth' && host === contentTarget && !host?.hidden;
            if (host && host.classList.contains('grid-focus-active') !== active) {
                host.classList.toggle('grid-focus-active', active);
                writes++;
            }
            for (const cell of row.activeCells.values()) {
                const active =
                    ((position?.kind === 'cell' && position.displayIndex === row.displayIndex) ||
                        (position?.kind === 'pivotResult' &&
                            this.activePivot?.getDisplayIndex(position.cell.row) ===
                                row.displayIndex) ||
                        regionFocused) &&
                    position !== null &&
                    position.kind !== 'fullWidth' &&
                    (position.kind === 'pivotResult'
                        ? position.cell.column.colId
                        : position.colId) === cell.colId;
                if (cell.focusActive !== active) {
                    cell.element.classList.toggle('grid-focus-active', active);
                    cell.focusActive = active;
                    writes++;
                }
                cell.focusVersion = version;
            }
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
        surfaces?: Readonly<RowSurfaceContext<T>>,
        selection?: Readonly<RowSelectionRenderContext<T>>,
        hierarchy: HierarchyView<T> | null = null,
    ): Readonly<RowRenderResult> {
        if (
            surfaces &&
            (!Number.isFinite(surfaces.centerCanvasWidth) || surfaces.centerCanvasWidth < 0)
        )
            throw new Error('Row surface center canvas width must be nonnegative and finite');
        const errors: (GridValueError | RowIdentityError)[] = [];
        if (surfaces?.pinnedRows || this.pinnedRows) this.pinnedRows = surfaces?.pinnedRows;
        if (this.pinnedRows) this.setAriaRowOffset(this.pinnedRows.ariaRowOffset);
        this.rowGeometry = surfaces?.rowGeometry ?? null;
        // Capture the uniform facade once; pooled binding remains arithmetic.
        this.uniformHeight = this.rowGeometry
            ? this.rowGeometry instanceof UniformRowGeometry
                ? this.rowGeometry.minHeight
                : null
            : this.rowHeight;
        this.stats.rowLayoutWrites = 0;
        this.stats.cellLayoutWrites = 0;
        this.stats.cellContentWrites = 0;
        const pivot = surfaces?.pivotView ?? null;
        const clearHierarchy =
            (this.activeHierarchy !== null && hierarchy === null) ||
            (this.activePivot !== null && pivot === null);
        if ((this.rowContent || this.detailContent) && this.activeRowModel !== rowModel)
            this.rowContentGeneration = (this.rowContentGeneration ?? 0) + 1;
        if (
            this.activeRowModel !== rowModel ||
            this.activeHierarchy !== hierarchy ||
            this.activePivot !== pivot
        ) {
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
            this.activePivot = pivot;
            this.rowModelVersion++;
        }
        const spans = surfaces?.spans;
        const layout = this.columnModel.getLayoutSnapshot();
        const retained = spans ? new Set<number>() : undefined;
        if (spans && rowRange.last >= rowRange.first) {
            for (const partition of ['start', 'center', 'end'] as const) {
                const columns =
                    partition === 'center' ? columnRange : layout[partition].renderRange;
                for (const span of spans.getIntersectingRectangles(
                    rowRange.first,
                    rowRange.last,
                    partition,
                    columns.first,
                    columns.last,
                ))
                    retained!.add(span.displayIndex);
            }
        }
        this.releaseRowsOutside(rowRange, errors, retained);
        if (rowRange.last < rowRange.first) {
            this.bindRowOwnership(rowRange);
            return this.createResult(errors);
        }

        const dataVersion = rowModel.getDataVersion();
        const mappingVersion = rowModel.getMappingVersion();
        const bindings = this.prepareBindings(columnRange, layout, surfaces);
        const desired = new Set(bindings.map((binding) => binding.columnIndex));
        const renderOffset = this.getRowRenderOffset(verticalScroll);
        const contentEnabled = this.rowContent !== undefined || this.detailContent !== undefined;
        const clientRows = rowModel instanceof ClientSideRowModel ? rowModel : null;
        const directRows = !contentEnabled && rowModel instanceof DirectRowModel ? rowModel : null;
        const ranks = retained
            ? [...retained].filter((rank) => rank < rowRange.first || rank > rowRange.last)
            : undefined;
        if (ranks) {
            for (let rank = rowRange.first; rank <= rowRange.last; rank++) ranks.push(rank);
            ranks.sort((a, b) => a - b);
        }
        for (let rank = 0; rank < (ranks?.length ?? rowRange.last - rowRange.first + 1); rank++) {
            const displayIndex = ranks?.[rank] ?? rowRange.first + rank;
            let slot = this.activeRows.get(displayIndex);
            if (!slot) {
                slot = this.pool.acquireRow();
                this.activeRows.set(displayIndex, slot);
            }

            const hierarchyRow = hierarchy?.getDisplayRow(displayIndex);
            const mappedSourceIndex =
                pivot || this.pinnedRows
                    ? -1
                    : hierarchy
                      ? (hierarchy.getSourceIndex(displayIndex) ?? -1)
                      : rowModel.getSourceIndex(displayIndex);
            const sourceIndex = mappedSourceIndex ?? displayIndex;
            if (this.bindRow(slot, displayIndex, sourceIndex, renderOffset)) {
                this.stats.rowLayoutWrites += slot.fragments ? 3 : 1;
            }
            let detailSlot: number | undefined;
            if (contentEnabled || slot.contentHost || slot.detailContent) {
                const detail = surfaces?.detailRows?.get(displayIndex);
                detailSlot = this.rowGeometry?.detailSlotOfDataRank?.(displayIndex);
                const detailHost = slot.detailContent?.contentHost;
                if (
                    detail &&
                    detailSlot !== undefined &&
                    slot.detailContent &&
                    detailHost &&
                    this.detailContent
                ) {
                    slot.detailContent.displayIndex = displayIndex;
                    this.detailContent.bind(
                        slot.detailContent,
                        detail.params,
                        errors,
                        this.rowContentGeneration ?? 0,
                        detail.key,
                    );
                    detailHost.hidden = false;
                    const detailId = `${this.idPrefix}-detail-${displayIndex}`;
                    if (detailHost.id !== detailId) {
                        detailHost.id = detailId;
                        detailHost.setAttribute('role', 'region');
                        detailHost.setAttribute(
                            'aria-label',
                            this.text.get('ariaDetailsForRow', { row: displayIndex + 1 }),
                        );
                    }
                    const height = `${this.rowGeometry!.heightOf(detailSlot)}px`;
                    const transform = `translateY(${this.rowGeometry!.offsetOf(detailSlot) + renderOffset}px) translateZ(0)`;
                    if (detailHost.style.height !== height) detailHost.style.height = height;
                    if (detailHost.style.transform !== transform)
                        detailHost.style.transform = transform;
                } else if (slot.detailContent)
                    this.detailContent?.release(slot.detailContent, errors);
                const fullWidth = bindings.length
                    ? surfaces?.fullWidthRows?.get(displayIndex)
                    : undefined;
                if (fullWidth && this.rowContent && slot.contentHost) {
                    for (const columnIndex of slot.activeCells.keys()) {
                        this.rendererLifecycle?.dispose(slot.activeCells.get(columnIndex)!, errors);
                        this.pool.releaseCell(slot, columnIndex);
                    }
                    this.rowContent.bind(slot, fullWidth, errors, this.rowContentGeneration ?? 0);
                    const host = slot.contentHost;
                    host.tabIndex = -1;
                    host.setAttribute(
                        'aria-label',
                        this.text.get('ariaContentForRow', { row: displayIndex + 1 }),
                    );
                    if (host.hidden) host.hidden = false;
                    const height = `${slot.height}px`;
                    const transform = `translateY(${slot.top}px) translateZ(0)`;
                    if (host.style.height !== height) host.style.height = height;
                    if (host.style.transform !== transform) host.style.transform = transform;
                    const id = `${this.idPrefix}-fullcell-${displayIndex}`;
                    if (host.id !== id) {
                        host.id = id;
                        host.setAttribute('role', 'gridcell');
                        host.setAttribute('aria-colindex', '1');
                    }
                    const colspan = String(
                        layout.start.columns.length +
                            layout.center.columns.length +
                            layout.end.columns.length,
                    );
                    if (host.getAttribute('aria-colspan') !== colspan)
                        host.setAttribute('aria-colspan', colspan);
                    if (slot.ariaOwns !== id || slot.ariaDisplayIndex !== displayIndex) {
                        slot.element.id = `${this.idPrefix}-row-${displayIndex}`;
                        slot.element.setAttribute('role', 'row');
                        slot.element.setAttribute(
                            'aria-rowindex',
                            String(displayIndex + this.ariaRowOffset + 1),
                        );
                        slot.element.setAttribute('aria-owns', id);
                        slot.ariaDisplayIndex = displayIndex;
                        slot.ariaOwns = id;
                        slot.ariaCellCount = 0;
                        slot.fragments?.start.setAttribute('role', 'presentation');
                        slot.fragments?.end.setAttribute('role', 'presentation');
                    }
                    if (slot.detailToggle)
                        this.bindDetailToggle(
                            slot,
                            surfaces?.masterRows?.has(displayIndex) ?? false,
                            detailSlot !== undefined,
                            host,
                        );
                    if (selection)
                        this.paintRowSelection(
                            slot,
                            fullWidth.params.data,
                            dataVersion,
                            selection,
                            errors,
                        );
                    const selected = slot.selection?.selected === true;
                    if (host.classList.contains('grid-row-selected') !== selected)
                        host.classList.toggle('grid-row-selected', selected);
                    continue;
                }
                this.rowContent?.release(slot, errors);
                if (slot.contentHost) {
                    if (!slot.contentHost.hidden) slot.contentHost.hidden = true;
                    slot.contentHost.classList.remove('grid-row-selected', 'grid-focus-active');
                    for (const attribute of [
                        'id',
                        'role',
                        'aria-colspan',
                        'aria-colindex',
                        'tabindex',
                        'aria-label',
                    ])
                        slot.contentHost.removeAttribute(attribute);
                }
            }
            let data: T | undefined;
            if (bindings.length && !pivot) {
                if (hierarchy) {
                    if (sourceIndex >= 0) data = hierarchy.getSourceRow(sourceIndex);
                } else if (clientRows || directRows) {
                    if (mappedSourceIndex !== undefined)
                        data = clientRows
                            ? clientRows.getSourceRow(mappedSourceIndex)
                            : directRows!.readResolvedRow(mappedSourceIndex);
                } else data = rowModel.getRow(displayIndex);
            }
            const spanBinding =
                spans && data !== undefined && this.SpanBinding
                    ? (this.spanBinding ??= new this.SpanBinding(this.columnModel))
                    : undefined;
            if (spanBinding)
                spanBinding.prepare(
                    spans!,
                    displayIndex,
                    bindings,
                    layout,
                    surfaces!.centerCanvasWidth,
                    displayIndex < rowRange.first || displayIndex > rowRange.last,
                );
            const rowBindings = spanBinding?.bindings ?? bindings;
            const multiRow =
                spans &&
                rowBindings.some((binding) => binding.span && binding.span.rows.length > 1);
            if (Boolean(multiRow) !== Boolean(slot.spanAnchor)) {
                for (const element of [slot.element, slot.fragments?.start, slot.fragments?.end])
                    element?.classList.toggle('grid-span-anchor-row', Boolean(multiRow));
                slot.spanAnchor = Boolean(multiRow);
            }
            this.syncCells(
                slot,
                displayIndex,
                sourceIndex,
                data,
                rowBindings,
                layout.layoutVersion,
                dataVersion,
                mappingVersion,
                errors,
                spanBinding?.desired ?? desired,
                pivot
                    ? pivot.getStatus(displayIndex)
                    : (hierarchyRow?.availability ??
                          (data !== undefined
                              ? 'loaded'
                              : (rowModel.getRowStatus?.(displayIndex) ?? 'idle'))),
                hierarchyRow,
            );
            if (surfaces) this.bindAriaOwnership(slot, rowBindings);
            if (spans)
                for (const binding of rowBindings) {
                    if (!binding.span || binding.span.rows.length === 1) continue;
                    const cell = slot.activeCells.get(binding.columnIndex)!;
                    const height =
                        this.getRowBottom(binding.span.lastDisplayIndex) -
                        this.getRowTop(binding.span.displayIndex);
                    const cssHeight = `${height}px`;
                    if (cell.element.style.height !== cssHeight)
                        cell.element.style.height = cssHeight;
                }
            if (this.pinnedRows) {
                for (const element of [slot.element, slot.fragments?.start, slot.fragments?.end]) {
                    if (!element) continue;
                    delete element.dataset.sourceIndex;
                    delete element.dataset.rowIndex;
                    element.dataset.pinnedRowIndex = String(displayIndex);
                    element.dataset.pinnedRegion = this.pinnedRows.region;
                    element.classList.add('grid-pinned-row');
                }
                if (bindings.length) slot.element.setAttribute('aria-readonly', 'true');
            }
            if (hierarchy || clearHierarchy) this.bindHierarchyRow(slot, hierarchyRow);
            if (pivot) {
                const node = pivot.getDisplayedRowNode(displayIndex);
                for (const element of [slot.element, slot.fragments?.start, slot.fragments?.end])
                    if (element) {
                        delete element.dataset.sourceIndex;
                        element.dataset.nodeKind = node ? 'pivotResult' : 'sparse';
                        element.classList.add('grid-row-synthetic');
                    }
                paintPivotRowSelection(
                    slot,
                    node?.address,
                    surfaces?.pivotSelection ?? null,
                    this.columnModel,
                );
                if (bindings.length) {
                    slot.element.setAttribute('aria-readonly', 'true');
                    if (node) slot.element.setAttribute('aria-level', String(node.level + 1));
                    else slot.element.removeAttribute('aria-level');
                    if (
                        node &&
                        (node.childCount.count || node.childCount.kind === 'estimated') &&
                        node.address.key.totalKind === 'none'
                    )
                        slot.element.setAttribute('aria-expanded', String(node.expanded));
                    else slot.element.removeAttribute('aria-expanded');
                }
            }
            if (selection) this.paintRowSelection(slot, data, dataVersion, selection, errors);
            if (slot.detailToggle)
                this.bindDetailToggle(
                    slot,
                    surfaces?.masterRows?.has(displayIndex) ?? false,
                    detailSlot !== undefined,
                    rowBindings.length
                        ? slot.activeCells.get(rowBindings[0].columnIndex)?.element
                        : undefined,
                );
            spanBinding?.clear();
        }
        if (selection?.cellEnabled || pivot)
            paintRangeEdges(
                this.activeRows,
                (pivot?.getCounts().pageRows ??
                    hierarchy?.getCounts().pageNodes ??
                    rowModel.getDisplayedRowCount()) - 1,
                this.columnModel,
                spans,
            );
        this.bindRowOwnership(bindings.length ? rowRange : { first: 0, last: -1 });
        return this.createResult(errors);
    }

    private bindDetailToggle(
        slot: RowSlot,
        master: boolean,
        expanded: boolean,
        target: HTMLElement | undefined,
    ): void {
        const button = slot.detailToggle;
        if (!button) return;
        if (!master || !target) {
            button.hidden = true;
            button.remove();
            button.removeAttribute('aria-controls');
            return;
        }
        if (button.parentElement !== target) target.prepend(button);
        button.tabIndex = target === slot.contentHost ? 0 : -1;
        if (button.hidden) button.hidden = false;
        const index = String(slot.displayIndex);
        const changed =
            button.dataset.rowIndex !== index ||
            button.getAttribute('aria-expanded') !== String(expanded);
        if (!changed) return;
        button.dataset.rowIndex = index;
        button.setAttribute('aria-expanded', String(expanded));
        button.setAttribute(
            'aria-label',
            this.text.get(expanded ? 'ariaCollapseDetails' : 'ariaExpandDetails', {
                row: slot.displayIndex + 1,
            }),
        );
        if (expanded)
            button.setAttribute('aria-controls', `${this.idPrefix}-detail-${slot.displayIndex}`);
        else button.removeAttribute('aria-controls');
    }

    private bindRowOwnership(range: Readonly<IndexRange>): void {
        if (
            !this.rowOwner ||
            (this.ownershipRange?.first === range.first && this.ownershipRange.last === range.last)
        )
            return;
        const ids: string[] = [];
        if (range.last >= range.first)
            for (const [index, slot] of [...this.activeRows].sort(([a], [b]) => a - b))
                if (slot.ariaOwns && index <= range.last) ids.push(slot.element.id);
        const owns = ids.join(' ');
        if (ids.length) {
            if (this.rowOwner.getAttribute('aria-owns') !== owns)
                this.rowOwner.setAttribute('aria-owns', owns);
        } else this.rowOwner.removeAttribute('aria-owns');
        this.ownershipRange = { ...range };
    }

    private paintRowSelection(
        slot: RowSlot,
        data: T | undefined,
        dataVersion: number,
        context: Readonly<RowSelectionRenderContext<T>>,
        errors: (GridValueError | RowIdentityError)[],
    ): void {
        paintRowSelection(
            slot,
            data,
            dataVersion,
            context,
            errors,
            this.rowModelVersion,
            this.columnModel,
            this.activeHierarchy !== null,
            context.cellEnabled ? (this.selectionColumns ??= []) : null,
            this.text,
        );
    }

    destroy(): readonly GridValueError[] {
        this.spanBinding = undefined;
        const errors: GridValueError[] = [];
        this.rendererLifecycle?.destroy(errors);
        this.rowContent?.destroy(errors);
        this.detailContent?.destroy(errors);
        for (const slot of this.activeRows.values()) {
            this.pool.releaseRow(slot);
        }
        this.activeRows.clear();
        this.activeRowModel = null;
        this.rowGeometry = null;
        this.activeHierarchy = null;
        this.activePivot = null;
        this.rowOwner?.removeAttribute('aria-owns');
        this.ownershipRange = null;
        this.hasBodyFocus = false;
        this.rendererLifecycle = null;
        this.rendererContext = undefined;
        this.selectionColumns = null;
        this.pinnedRows = undefined;
        return errors;
    }

    private releaseRowsOutside(
        range: IndexRange,
        errors: (GridValueError | RowIdentityError)[],
        retained: ReadonlySet<number> | undefined,
    ): void {
        for (const [displayIndex, slot] of this.activeRows) {
            if (
                (displayIndex < range.first || displayIndex > range.last) &&
                !retained?.has(displayIndex)
            ) {
                this.ownershipRange = null;
                this.rowContent?.release(slot, errors);
                if (slot.detailContent) this.detailContent?.release(slot.detailContent, errors);
                this.activeRows.delete(displayIndex);
                if (this.rendererLifecycle)
                    for (const cell of slot.activeCells.values())
                        this.rendererLifecycle!.dispose(cell, errors);
                this.pool.releaseRow(slot);
            }
        }
    }

    private bindRow(
        slot: RowSlot,
        displayIndex: number,
        sourceIndex: number,
        renderOffset: number,
    ): boolean {
        const geometry = this.uniformHeight === null ? this.rowGeometry : null;
        const geometrySlot = geometry?.slotOfDataRank(displayIndex);
        const top =
            (geometry ? geometry.offsetOf(geometrySlot!) : displayIndex * this.uniformHeight!) +
            renderOffset;
        const height = this.uniformHeight ?? geometry!.heightOf(geometrySlot!);
        const entering = slot.displayIndex === -1;
        const displayChanged = slot.displayIndex !== displayIndex;
        const sourceChanged = entering || slot.sourceIndex !== sourceIndex;
        const topChanged = entering || slot.top !== top;
        const heightChanged = slot.height !== height;
        if (!displayChanged && !sourceChanged && !topChanged && !heightChanged) {
            return false;
        }

        slot.displayIndex = displayIndex;
        slot.sourceIndex = sourceIndex;
        slot.top = top;
        slot.height = height;
        const bind = (element: HTMLElement, promote = true): void => {
            if (entering) element.style.display = 'block';
            if (heightChanged) element.style.height = `${height}px`;
            if (topChanged) {
                element.style.transform = promote
                    ? `translateY(${top}px) translateZ(0)`
                    : `translateY(${top}px)`;
            }
            if (displayChanged) element.dataset.rowIndex = String(displayIndex);
            if (sourceChanged) element.dataset.sourceIndex = String(sourceIndex);
        };
        bind(slot.element, this.promoteCenterRows);
        if (slot.fragments) {
            bind(slot.fragments.start);
            bind(slot.fragments.end);
        }
        return true;
    }

    private getRowTop(displayIndex: number): number {
        return this.uniformHeight === null
            ? this.rowGeometry!.offsetOf(this.rowGeometry!.slotOfDataRank(displayIndex)!)
            : displayIndex * this.uniformHeight;
    }

    private getRowBottom(displayIndex: number): number {
        const height =
            this.uniformHeight ??
            this.rowGeometry!.heightOf(this.rowGeometry!.slotOfDataRank(displayIndex)!);
        return this.getRowTop(displayIndex) + height;
    }

    private syncCells(
        slot: RowSlot,
        displayIndex: number,
        sourceIndex: number,
        rowData: T | undefined,
        bindings: readonly RowBinding<T>[],
        layoutVersion: number,
        dataVersion: number,
        mappingVersion: number,
        errors: (GridValueError | RowIdentityError)[],
        desired: ReadonlySet<number>,
        status: 'idle' | 'loading' | 'loaded' | 'error',
        hierarchyRow?: Readonly<HierarchyRow<T>>,
    ): void {
        for (const columnIndex of slot.activeCells.keys()) {
            if (!desired.has(columnIndex)) {
                if (this.rendererLifecycle)
                    this.rendererLifecycle!.dispose(slot.activeCells.get(columnIndex)!, errors);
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
            if (this.bindCellLayout(cell, binding, layoutVersion) || moved)
                this.stats.cellLayoutWrites++;
            try {
                if (
                    this.bindCellContent(
                        cell,
                        binding.column,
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
                if (typeof binding.column.cellClass === 'function') writeColumnClasses(cell);
                if (this.rendererLifecycle) this.rendererLifecycle!.dispose(cell, errors);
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

    private bindCellLayout(cell: CellSlot, binding: RowBinding<T>, layoutVersion: number): boolean {
        const column = binding.column;
        const offset = binding.left;
        const span = binding.span;
        const width = span ? span.logicalEnd - span.logicalStart : column.width;
        if (
            cell.layoutVersion === layoutVersion &&
            cell.left === offset &&
            cell.width === width &&
            cell.colId === column.colId &&
            cell.span === span
        )
            return false;
        cell.logicalColumnIndex = binding.logicalIndex - 1;
        const changed = cell.left !== offset || cell.width !== width || cell.colId !== column.colId;
        cell.element.style.display = 'flex';
        if (cell.width !== width) cell.element.style.width = `${width}px`;
        if (cell.left !== offset) cell.element.style.left = `${offset}px`;
        cell.element.dataset.columnIndex = String(binding.visualIndex);
        cell.element.dataset.columnId = column.colId;
        writeColumnAlignment(cell.element, column);
        // Pool release clears classes before a slot changes column ownership.
        if (column.kind === 'selection') cell.element.classList.add('grid-selection-column');
        cell.colId = column.colId;
        if (cell.span !== span) {
            if (cell.span && cell.span.rows.length > 1) cell.element.style.height = '';
            if (span) cell.element.setAttribute('aria-colspan', String(span.colIds.length));
            else cell.element.removeAttribute('aria-colspan');
            if (span && span.rows.length > 1)
                cell.element.setAttribute('aria-rowspan', String(span.rows.length));
            else cell.element.removeAttribute('aria-rowspan');
            cell.span = span;
        }
        cell.width = width;
        cell.left = offset;
        cell.layoutVersion = layoutVersion;
        return changed;
    }

    private prepareBindings(
        range: IndexRange,
        layout: Readonly<ColumnLayoutSnapshot<T>>,
        surfaces?: Readonly<RowSurfaceContext>,
    ): readonly RowBinding<T>[] {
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
                this.ownershipRange = null;
                for (const attribute of [
                    'role',
                    'aria-rowindex',
                    'aria-owns',
                    'id',
                    'aria-readonly',
                ])
                    slot.element.removeAttribute(attribute);
                slot.ariaDisplayIndex = -1;
                slot.ariaOwns = null;
                slot.ariaCellCount = 0;
            }
            return;
        }
        const pinned = this.pinnedRows?.rows[slot.displayIndex];
        if (pinned && slot.pinnedAddress !== pinned.address) {
            slot.pinnedAddress = pinned.address;
            const key = encodeURIComponent(JSON.stringify(pinned.address));
            if (key !== slot.pinnedKey) this.ownershipRange = null;
            slot.pinnedKey = key;
            slot.ariaDisplayIndex = -1;
            for (const cell of slot.activeCells.values()) cell.ariaDisplayIndex = -1;
        }
        const rowKey = pinned ? slot.pinnedKey! : slot.displayIndex;
        const rowChanged = slot.ariaDisplayIndex !== slot.displayIndex;
        if (rowChanged) {
            this.ownershipRange = null;
            slot.element.id = `${this.idPrefix}-row-${rowKey}`;
            slot.element.setAttribute('role', 'row');
            slot.element.setAttribute(
                'aria-rowindex',
                String(slot.displayIndex + this.ariaRowOffset + 1),
            );
            slot.fragments?.start.setAttribute('role', 'presentation');
            slot.fragments?.end.setAttribute('role', 'presentation');
            slot.ariaDisplayIndex = slot.displayIndex;
        }
        let ids: string[] | undefined =
            rowChanged || slot.ariaCellCount !== bindings.length || slot.ariaOwns === null
                ? []
                : undefined;
        for (let index = 0; index < bindings.length; index++) {
            const binding = bindings[index];
            const cell = slot.activeCells.get(binding.columnIndex)!;
            const idChanged = cell.ariaDisplayIndex !== slot.displayIndex;
            const orderChanged = cell.ariaColumnIndex !== binding.logicalIndex;
            if (idChanged) {
                cell.ariaId = `${this.idPrefix}-cell-${rowKey}-${binding.columnIndex}`;
                cell.element.id = cell.ariaId;
                cell.element.setAttribute('role', 'gridcell');
                cell.ariaDisplayIndex = slot.displayIndex;
            }
            if (orderChanged) {
                cell.element.setAttribute('aria-colindex', String(binding.logicalIndex));
                cell.ariaColumnIndex = binding.logicalIndex;
            }
            if (!ids && (idChanged || orderChanged)) {
                // Prefix cells already matched the published order.
                ids = [];
                for (let previous = 0; previous < index; previous++)
                    ids.push(slot.activeCells.get(bindings[previous].columnIndex)!.ariaId!);
            }
            ids?.push(cell.ariaId!);
        }
        if (!ids) return;
        const owns = ids.join(' ');
        if (slot.ariaOwns !== owns) {
            // Cell caches already moved on; a failed write must force a full rebuild next frame.
            slot.ariaOwns = null;
            slot.element.setAttribute('aria-owns', owns);
            slot.ariaOwns = owns;
        }
        slot.ariaCellCount = bindings.length;
    }

    private bindCellContent(
        cell: CellSlot,
        column: Readonly<NormalizedColumn<T>>,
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

        const pinned = this.pinnedRows?.rows[displayIndex];
        if (typeof column.cellClass !== 'function') {
            writeColumnClasses(
                cell,
                column.kind === 'hierarchy' ||
                    column.kind === 'pivotGroup' ||
                    column.kind === 'selection'
                    ? undefined
                    : column.cellClass,
            );
        } else if (
            column.kind !== undefined ||
            (pinned ? pinned.kind !== 'supplied' : this.activePivot || !hasData)
        ) {
            writeColumnClasses(cell);
        }
        if (this.activePivot && !pinned) {
            this.rendererLifecycle?.dispose(cell, errors);
            const view = this.activePivot;
            const node = view.getDisplayedRowNode(displayIndex);
            const value = node && view.getNodeCellValue(node, column.colId, false);
            const text = node
                ? value === undefined && view.isRemote()
                    ? '—'
                    : value == null
                      ? ''
                      : String(value)
                : showPlaceholder && status === 'error'
                  ? this.loadErrorText
                  : showPlaceholder && status === 'loading'
                    ? this.loadingText
                    : '';
            const target = cell.content ?? cell.element;
            if (column.kind === 'pivotGroup' && node) {
                const controls = slot.hierarchy;
                if (!controls)
                    throw new Error('Pivot group controls require pooled hierarchy capacity');
                const expandable =
                    (node.childCount.count > 0 || node.childCount.kind === 'estimated') &&
                    node.address.key.totalKind === 'none';
                target.textContent = '';
                controls.label.textContent = text;
                controls.toggle.hidden = !expandable;
                if (expandable) {
                    controls.toggle.setAttribute('aria-expanded', String(node.expanded));
                    controls.toggle.setAttribute(
                        'aria-label',
                        this.text.get(node.expanded ? 'ariaCollapseGroup' : 'ariaExpandGroup', {
                            label: text,
                        }),
                    );
                } else {
                    controls.toggle.removeAttribute('aria-expanded');
                    controls.toggle.removeAttribute('aria-label');
                }
                target.append(controls.toggle, controls.label);
                cell.element.classList.add('grid-hierarchy-cell');
                cell.element.style.setProperty('--next-grid-hierarchy-level', String(node.level));
            } else {
                writeCellText(target, text);
                clearHierarchyIndent(cell.element);
            }
            cell.element.setAttribute('aria-readonly', 'true');
        } else if (pinned) {
            clearHierarchyIndent(cell.element);
            if (column.kind === 'selection') {
                this.rendererLifecycle?.dispose(cell, errors);
                (cell.content ?? cell.element).textContent = '';
            } else if (pinned.kind === 'supplied' && column.kind === undefined) {
                if (column.pinnedCellRenderer) {
                    this.lifecycle().bindPinned(cell, column, pinned.data, pinned.address, errors);
                } else {
                    this.rendererLifecycle?.dispose(cell, errors);
                    const { value, formattedValue } = this.valueService.resolvePinnedCell(
                        column,
                        pinned.data,
                        pinned.address,
                    );
                    writeCellClassCallback(cell, column, pinned.data, value, formattedValue);
                    writeCellText(cell.content ?? cell.element, formattedValue);
                }
            } else {
                this.rendererLifecycle?.dispose(cell, errors);
                try {
                    const value =
                        pinned.kind === 'total' || pinned.kind === 'pivotTotal'
                            ? this.pinnedRows!.totalValue(pinned, column.colId, false)
                            : '';
                    writeCellText(cell.content ?? cell.element, value == null ? '' : String(value));
                } catch (error) {
                    throw new GridValueError(
                        'aggregateFormatter',
                        column.colId,
                        [],
                        error instanceof Error ? error.message : String(error),
                        error,
                    );
                }
            }
        } else if (
            hierarchyRow &&
            hierarchyRow.availability === 'loaded' &&
            column.kind !== 'selection' &&
            (column.kind === 'hierarchy' || rowData === undefined)
        ) {
            if (this.rendererLifecycle) this.rendererLifecycle!.dispose(cell, errors);
            bindHierarchyCellContent(
                this.activeHierarchy!,
                hierarchyRow,
                slot,
                cell,
                column.colId,
                this.text,
            );
        } else if (rowData !== undefined && column.kind === undefined && column.cellRenderer) {
            clearHierarchyIndent(cell.element);
            this.lifecycle().bind(cell, column, rowData, sourceIndex, displayIndex, errors);
        } else {
            if (this.rendererLifecycle) this.rendererLifecycle!.dispose(cell, errors);
            clearHierarchyIndent(cell.element);
            let content = '';
            if (rowData !== undefined && column.kind !== 'selection') {
                const value = this.valueService.getValue(column, rowData, sourceIndex);
                content = this.valueService.formatResolvedValue(
                    column,
                    rowData,
                    sourceIndex,
                    value,
                );
                if (column.kind === undefined)
                    writeCellClassCallback(cell, column, rowData, value, content, sourceIndex);
            } else if (rowData === undefined && showPlaceholder) {
                if (status === 'error') content = this.loadErrorText;
                if (status === 'loading') content = this.loadingText;
            }
            writeCellText(cell.content ?? cell.element, content);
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
