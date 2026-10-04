import type {
    FilterModel,
    GridApi,
    GridDiagnosticsOptions,
    GridErrorEvent,
    GridEventListener,
    GridEventMap,
    GridEventSource,
    GridEventType,
    GridOptions,
    GridRenderDiagnostics,
    GridState,
    GridStatePatch,
    PaginationState,
    RowSource,
    SortModel,
    ViewportSnapshot,
} from '../types';
import { ColumnModel } from '../model/ColumnModel';
import {
    createClientDataView,
    type ClientDataResult,
} from '../data/client/ClientDataPipeline.ts';
import { assertFilterModelCompatible } from '../data/client/ClientSideFilter.ts';
import { DEFAULT_PAGE_SIZE } from '../data/client/ClientSidePagination.ts';
import { getNextSortModelForColumn } from '../data/client/ClientSideSort';
import { DomBuilder } from '../rendering/DomBuilder';
import { FooterRenderer } from '../rendering/FooterRenderer.ts';
import { GridEventService } from './GridEventService';
import { normalizeGridOptions } from './GridOptionsModel';
import { GridStateModel, type GridStateChange } from './GridStateModel';
import { HeaderRenderer } from '../rendering/HeaderRenderer';
import { resolveOverlayState } from '../rendering/OverlayModel.ts';
import { OverlayRenderer } from '../rendering/OverlayRenderer.ts';
import {
    ClientSideRowModel,
    DirectRowModel,
} from '../model/RowModel';
import { RowPool } from '../rendering/RowPool';
import { RowRenderer } from '../rendering/RowRenderer';
import { ViewportModel } from '../rendering/ViewportModel';
import { GridValueError, ValueService } from '../model/ValueService';

export class Grid<T extends Record<string, unknown>> implements GridApi<T> {
    private readonly container: HTMLElement;
    private readonly dom: ReturnType<typeof DomBuilder.build>;
    private readonly columnModel: ColumnModel<T>;
    private rowModel: ClientSideRowModel<T> | DirectRowModel<T>;
    private readonly rowIdGetter?: (row: T, sourceIndex: number) => string;
    private readonly viewportModel: ViewportModel;
    private readonly valueService: ValueService<T>;
    private readonly rowPool: RowPool;
    private readonly rowRenderer: RowRenderer<T>;
    private readonly headerRenderer: HeaderRenderer<T>;
    private readonly footerRenderer: FooterRenderer;
    private readonly overlayRenderer: OverlayRenderer;
    private readonly resizeObserver: ResizeObserver;
    private readonly diagnostics?: GridDiagnosticsOptions;
    private readonly eventService = new GridEventService();
    private readonly stateModel: GridStateModel;
    private transactionVersion = 0;
    private modelVersion = 0;
    private processingVersion = 0;
    private rafId: number | null = null;
    private frame = 0;
    private headerOffset = -1;
    private valueProcessing = false;
    private eventDispatchDepth = 0;
    private destroyed = false;

    constructor(options: GridOptions<T>) {
        const normalized = normalizeGridOptions(options);
        this.diagnostics = normalized.diagnostics;
        this.container = normalized.container;
        this.columnModel = new ColumnModel(normalized.columnDefs);
        this.rowIdGetter = normalized.getRowId;
        this.rowModel = normalized.rowMode === 'client'
            ? new ClientSideRowModel(normalized.rowData, normalized.getRowId)
            : new DirectRowModel(normalized.rowSource, normalized.getRowId);
        this.stateModel = new GridStateModel(
            options.initialState,
            (colId) => this.columnModel.hasColumn(colId),
            (state) => this.assertStateCompatible(state),
        );
        this.registerOptionListeners(options);

        this.dom = DomBuilder.build(this.container);
        this.dom.gridContainer.style.setProperty(
            '--next-grid-row-height',
            `${normalized.rowHeight}px`,
        );

        this.valueService = new ValueService();
        this.viewportModel = new ViewportModel(
            normalized.rowHeight,
            normalized.rowOverscan,
            normalized.columnOverscan,
        );

        const totalWidth = this.columnModel.getTotalWidth();
        this.dom.bodyContent.style.width = `${totalWidth}px`;
        this.dom.headerContent.style.width = `${totalWidth}px`;

        this.rowPool = new RowPool();
        this.rowRenderer = new RowRenderer(
            this.rowPool,
            this.columnModel,
            this.valueService,
            this.dom.bodyContent,
            normalized.rowHeight,
        );
        this.headerRenderer = new HeaderRenderer(this.columnModel, this.dom.headerRow);
        this.footerRenderer = new FooterRenderer(
            this.dom.footerWrapper,
            this.dom.footer,
        );
        this.overlayRenderer = new OverlayRenderer(
            this.dom.overlayWrapper,
            this.dom.overlayNoRows,
            this.dom.overlayLoading,
        );

        this.onScroll = this.onScroll.bind(this);
        this.onHeaderClick = this.onHeaderClick.bind(this);
        this.onFooterClick = this.onFooterClick.bind(this);
        this.onFooterChange = this.onFooterChange.bind(this);
        this.dom.bodyViewport.addEventListener('scroll', this.onScroll, { passive: true });
        this.dom.headerRow.addEventListener('click', this.onHeaderClick);
        this.dom.footer.addEventListener('click', this.onFooterClick);
        this.dom.footer.addEventListener('change', this.onFooterChange);

        this.resizeObserver = new ResizeObserver(() => this.scheduleRender());
        this.resizeObserver.observe(this.dom.bodyViewport);

        try {
            let initialState = this.stateModel.getSnapshot();
            if (this.rowModel instanceof ClientSideRowModel) {
                const result = this.createClientView(
                    this.rowModel,
                    initialState,
                    'stateRestore',
                );
                if (!paginationStatesEqual(initialState.pagination, result.pagination)) {
                    const clampChange = this.stateModel.preparePatch({
                        version: 1,
                        pagination: result.pagination,
                    });
                    if (clampChange) {
                        this.stateModel.commitPrepared(clampChange);
                        initialState = clampChange.state;
                    }
                }
                this.rowModel.commitDisplayView(
                    result.view,
                    ++this.processingVersion,
                    'owned',
                );
            }
            this.updatePresentation(initialState);
            this.renderFrame();
        } catch (error) {
            this.destroy();
            throw error;
        }
        this.scheduleRender();
    }

    private onScroll(): void {
        this.scheduleRender();
    }

    private onHeaderClick(event: MouseEvent): void {
        if (!(this.rowModel instanceof ClientSideRowModel)) return;
        const target = event.target;
        if (!(target instanceof Element)) return;
        const headerCell = target.closest<HTMLElement>('.grid-header-cell');
        if (!headerCell || !this.dom.headerRow.contains(headerCell)) return;

        const columnIndex = Number(headerCell.dataset.columnIndex);
        const column = this.columnModel.getColumns()[columnIndex];
        if (!column?.isSortable) return;

        const nextSort = getNextSortModelForColumn(
            this.stateModel.getSnapshot().sort,
            column.colId,
            event.shiftKey,
        );
        try {
            this.applyStatePatch({ version: 1, sort: nextSort }, 'ui');
        } catch (error) {
            // Callback errors have already been delivered through the public error event.
            if (!(error instanceof GridValueError)) throw error;
        }
    }

    private onFooterClick(event: MouseEvent): void {
        const target = event.target;
        if (!(target instanceof Element)) return;
        const button = target.closest<HTMLButtonElement>('[data-pagination-action]');
        if (!button || !this.dom.footer.contains(button) || button.disabled) return;

        const state = this.stateModel.getSnapshot().pagination;
        const pageCount = Math.max(1, Math.ceil(
            this.rowModel.getTotalRowCount() / state.pageSize,
        ));
        let page = state.page;
        switch (button.dataset.paginationAction) {
            case 'first':
                page = 0;
                break;
            case 'previous':
                page = Math.max(0, state.page - 1);
                break;
            case 'next':
                page = Math.min(pageCount - 1, state.page + 1);
                break;
            case 'last':
                page = pageCount - 1;
                break;
            default:
                return;
        }
        this.applyUiPagination({ ...state, page });
    }

    private onFooterChange(event: Event): void {
        const target = event.target;
        if (!(target instanceof HTMLSelectElement) ||
            !target.classList.contains('grid-pagination-page-size') ||
            !this.dom.footer.contains(target)) {
            return;
        }
        const pageSize = Number(target.value);
        this.applyUiPagination({ enabled: true, page: 0, pageSize });
    }

    private applyUiPagination(pagination: Readonly<PaginationState>): void {
        try {
            this.applyStatePatch({ version: 1, pagination }, 'ui');
        } catch (error) {
            if (!(error instanceof GridValueError)) throw error;
        }
    }

    private scheduleRender(): void {
        if (this.destroyed || this.rafId !== null) return;
        this.rafId = requestAnimationFrame(() => {
            this.rafId = null;
            try {
                this.renderFrame();
            } catch (error) {
                // Value errors have already been delivered through the public error event.
                if (!(error instanceof GridValueError)) throw error;
            }
        });
    }

    private renderFrame(): void {
        if (this.destroyed) return;

        try {
            this.renderFrameUnsafe();
        } catch (error) {
            if (error instanceof GridValueError) this.emitValueError(error);
            throw error;
        }
    }

    private renderFrameUnsafe(): void {
        const startedAt = this.diagnostics ? performance.now() : 0;
        const snapshot = this.captureViewport();
        this.viewportModel.update(snapshot);
        const rowCount = this.rowModel.getDisplayedRowCount();
        const verticalScroll = this.viewportModel.getVerticalScrollState(rowCount);
        const canvasHeightWrite = this.rowRenderer.setCanvasHeight(
            this.viewportModel.getPhysicalCanvasHeight(rowCount),
        );
        const columnRange = this.viewportModel.getColumnRange(this.columnModel);
        const cellCapacity = this.columnModel.getMaxVisibleColumnCount(
            snapshot.width,
            this.viewportModel.getColumnOverscan(),
        );
        this.rowPool.ensureCapacity(
            this.dom.bodyContent,
            this.viewportModel.getRequiredRowCapacity(),
            cellCapacity,
        );
        this.headerRenderer.ensureCapacity(cellCapacity);

        let headerOffsetWrite = false;
        if (this.headerOffset !== snapshot.scrollLeft) {
            this.headerOffset = snapshot.scrollLeft;
            this.dom.headerContent.style.transform = `translateX(${-snapshot.scrollLeft}px)`;
            headerOffsetWrite = true;
        }
        const rowRange = this.viewportModel.getRowRange(rowCount);
        const rowStats = this.runValueProcessing(() =>
            this.rowRenderer.render(
                this.rowModel,
                rowRange,
                columnRange,
                verticalScroll,
            ),
        );
        const headerStats = this.headerRenderer.render(
            columnRange,
            this.stateModel.getSnapshot().sort,
        );

        if (this.diagnostics) {
            const diagnostics: GridRenderDiagnostics = {
                frame: ++this.frame,
                viewport: { ...snapshot },
                rowRange: { ...rowRange },
                columnRange: { ...columnRange },
                dom: {
                    allocatedRows: this.rowPool.getRowCapacity(),
                    allocatedCells: this.rowPool.getAllocatedCellCount(),
                    allocatedHeaders: this.headerRenderer.getCapacity(),
                    activeRows: this.rowPool.getActiveRowCount(),
                    activeCells: this.rowPool.getActiveCellCount(),
                    activeHeaders: this.headerRenderer.getActiveCellCount(),
                },
                writes: {
                    canvasHeight: canvasHeightWrite ? 1 : 0,
                    headerOffset: headerOffsetWrite ? 1 : 0,
                    rowLayout: rowStats.rowLayoutWrites,
                    cellLayout: rowStats.cellLayoutWrites,
                    cellContent: rowStats.cellContentWrites,
                    headerBindings: headerStats.bindingWrites,
                },
                renderDurationMs: performance.now() - startedAt,
            };
            this.diagnostics.onFrame(diagnostics);
        }
    }

    private captureViewport(): ViewportSnapshot {
        const viewport = this.dom.bodyViewport;
        return {
            scrollTop: viewport.scrollTop,
            scrollLeft: viewport.scrollLeft,
            width: viewport.clientWidth,
            height: viewport.clientHeight,
        };
    }

    private updatePresentation(state: Readonly<GridState> = this.stateModel.getSnapshot()): void {
        this.footerRenderer.render(state.pagination, this.rowModel.getTotalRowCount());
        this.overlayRenderer.render(resolveOverlayState({
            sourceRowCount: this.rowModel.getSourceRowCount(),
            totalRowCount: this.rowModel.getTotalRowCount(),
            rowCount: this.rowModel.getDisplayedRowCount(),
        }));
    }

    setRowData(rowData: readonly T[]): void {
        this.assertCanMutate();
        const nextRowModel = new ClientSideRowModel(rowData, this.rowIdGetter);
        const state = this.stateModel.getSnapshot();
        const result = this.createClientView(nextRowModel, state, 'api');
        const stateChange = paginationStatesEqual(state.pagination, result.pagination)
            ? null
            : this.stateModel.preparePatch({
                version: 1,
                pagination: result.pagination,
            });
        nextRowModel.commitDisplayView(result.view, ++this.processingVersion, 'owned');
        if (stateChange) {
            this.stateModel.commitPrepared(stateChange);
        }
        this.rowModel = nextRowModel;
        if (stateChange?.paginationChanged) this.dom.bodyViewport.scrollTop = 0;
        this.updatePresentation(stateChange?.state ?? state);
        this.scheduleRender();
        this.emitMutation('api', stateChange);
    }

    setRowSource(rowSource: RowSource<T>): void {
        this.assertCanMutate();
        const nextRowModel = new DirectRowModel(rowSource, this.rowIdGetter);
        const stateChange = this.stateModel.preparePatch({
            version: 1,
            sort: [],
            filters: {},
            quickFilter: '',
            pagination: { enabled: false, page: 0, pageSize: DEFAULT_PAGE_SIZE },
        });
        this.rowModel = nextRowModel;
        if (stateChange) this.stateModel.commitPrepared(stateChange);
        if (stateChange) this.dom.bodyViewport.scrollTop = 0;
        this.updatePresentation(stateChange?.state);
        this.scheduleRender();
        this.emitMutation('api', stateChange);
    }

    refreshRows(): void {
        this.assertCanMutate();
        let stateChange: GridStateChange | null = null;
        if (this.rowModel instanceof ClientSideRowModel) {
            const state = this.stateModel.getSnapshot();
            const result = this.createClientView(this.rowModel, state, 'api');
            if (!paginationStatesEqual(state.pagination, result.pagination)) {
                stateChange = this.stateModel.preparePatch({
                    version: 1,
                    pagination: result.pagination,
                });
            }
            this.rowModel.commitDisplayView(result.view, ++this.processingVersion, 'owned');
            if (stateChange) this.stateModel.commitPrepared(stateChange);
        }
        this.rowModel.invalidate();
        if (stateChange?.paginationChanged) this.dom.bodyViewport.scrollTop = 0;
        this.updatePresentation(stateChange?.state);
        this.scheduleRender();
        this.emitMutation('api', stateChange);
    }

    getState(): Readonly<GridState> {
        this.assertActive();
        return this.stateModel.getSnapshot();
    }

    applyState(state: Readonly<GridStatePatch>): void {
        this.applyStatePatch(state, 'stateRestore');
    }

    getSortModel(): SortModel {
        return this.getState().sort;
    }

    setSortModel(model: SortModel): void {
        this.applyApiState({ version: 1, sort: model });
    }

    getFilterModel(): FilterModel {
        return this.getState().filters;
    }

    setFilterModel(model: FilterModel): void {
        this.applyApiState({ version: 1, filters: model });
    }

    setQuickFilter(value: string): void {
        this.applyApiState({ version: 1, quickFilter: value });
    }

    getPaginationState(): Readonly<PaginationState> {
        return this.getState().pagination;
    }

    setPaginationState(state: Readonly<PaginationState>): void {
        this.applyApiState({ version: 1, pagination: state });
    }

    addEventListener<K extends GridEventType>(
        type: K,
        listener: GridEventListener<K>,
    ): void {
        this.assertActive();
        this.eventService.addEventListener(type, listener);
    }

    removeEventListener<K extends GridEventType>(
        type: K,
        listener: GridEventListener<K>,
    ): void {
        this.assertActive();
        this.eventService.removeEventListener(type, listener);
    }

    destroy(): void {
        if (this.eventDispatchDepth > 0) {
            throw new Error('Cannot mutate grid during event dispatch');
        }
        if (this.valueProcessing) {
            throw new Error('Cannot mutate grid during value processing');
        }
        if (this.destroyed) return;
        this.destroyed = true;
        this.dom.bodyViewport.removeEventListener('scroll', this.onScroll);
        this.dom.headerRow.removeEventListener('click', this.onHeaderClick);
        this.dom.footer.removeEventListener('click', this.onFooterClick);
        this.dom.footer.removeEventListener('change', this.onFooterChange);
        this.resizeObserver.disconnect();
        if (this.rafId !== null) cancelAnimationFrame(this.rafId);
        this.eventService.destroy();
        this.rowRenderer.destroy();
        this.headerRenderer.destroy();
        this.footerRenderer.destroy();
        this.overlayRenderer.destroy();
        this.rowPool.destroy();
        this.dom.gridContainer.remove();
    }

    private assertActive(): void {
        if (this.destroyed) {
            throw new Error('Cannot use a destroyed grid');
        }
    }

    private assertCanMutate(): void {
        this.assertActive();
        if (this.valueProcessing) {
            throw new Error('Cannot mutate grid during value processing');
        }
        if (this.eventDispatchDepth > 0) {
            throw new Error('Cannot mutate grid during event dispatch');
        }
    }

    private runValueProcessing<R>(operation: () => R): R {
        if (this.valueProcessing) {
            throw new Error('Nested grid value processing is not supported');
        }
        this.valueProcessing = true;
        try {
            return operation();
        } finally {
            this.valueProcessing = false;
        }
    }

    private applyApiState(state: Readonly<GridStatePatch>): void {
        this.applyStatePatch(state, 'api');
    }

    private applyStatePatch(
        state: Readonly<GridStatePatch>,
        source: GridEventSource,
    ): void {
        this.assertCanMutate();
        const requestedChange = this.stateModel.preparePatch(state);
        if (!requestedChange) return;

        let change = requestedChange;
        let clientResult: Readonly<ClientDataResult> | null = null;
        if (this.rowModel instanceof ClientSideRowModel) {
            clientResult = this.createClientView(
                this.rowModel,
                requestedChange.state,
                source,
            );
            if (!paginationStatesEqual(
                requestedChange.state.pagination,
                clientResult.pagination,
            )) {
                const clampedChange = this.stateModel.preparePatch({
                    ...requestedChange.state,
                    pagination: clientResult.pagination,
                });
                if (!clampedChange) return;
                change = clampedChange;
            }
            this.rowModel.commitDisplayView(
                clientResult.view,
                ++this.processingVersion,
                'owned',
            );
        }

        this.stateModel.commitPrepared(change);
        if (change.sortChanged || change.filterChanged || change.paginationChanged) {
            this.dom.bodyViewport.scrollTop = 0;
        }
        this.updatePresentation(change.state);
        this.scheduleRender();
        this.emitMutation(source, change);
    }

    private createClientView(
        rowModel: ClientSideRowModel<T>,
        state: Readonly<GridState>,
        source: GridEventSource,
    ): Readonly<ClientDataResult> {
        try {
            return this.runValueProcessing(() =>
                createClientDataView(
                    rowModel,
                    this.columnModel,
                    this.valueService,
                    state,
                ),
            );
        } catch (error) {
            if (error instanceof GridValueError) this.emitValueError(error, source);
            throw error;
        }
    }

    private emitMutation(source: GridEventSource, change?: GridStateChange | null): void {
        const transactionVersion = ++this.transactionVersion;
        const modelVersion = ++this.modelVersion;
        const state = change?.state ?? this.stateModel.getSnapshot();
        const base = { source, state, transactionVersion, modelVersion } as const;
        const events: GridEventMap[GridEventType][] = [];

        if (change?.sortChanged) {
            events.push(Object.freeze({
                ...base,
                type: 'sortChanged',
                sort: state.sort,
            }));
        }
        if (change?.filterChanged) {
            events.push(Object.freeze({
                ...base,
                type: 'filterChanged',
                filters: state.filters,
                quickFilter: state.quickFilter,
            }));
        }
        if (change?.paginationChanged) {
            events.push(Object.freeze({
                ...base,
                type: 'paginationChanged',
                pagination: state.pagination,
            }));
        }
        if (change) {
            events.push(Object.freeze({
                ...base,
                type: 'stateChanged',
                previousState: change.previousState,
            }));
        }
        events.push(Object.freeze({
            ...base,
            type: 'modelUpdated',
            rowCount: this.rowModel.getDisplayedRowCount(),
            totalRowCount: this.rowModel.getTotalRowCount(),
        }));
        this.emitEvents(events);
    }

    private emitValueError(error: GridValueError, source: GridEventSource = 'api'): void {
        const event: GridErrorEvent = Object.freeze({
            type: 'error',
            source,
            state: this.stateModel.getSnapshot(),
            transactionVersion: this.transactionVersion,
            modelVersion: this.modelVersion,
            message: error.message,
            operation: error.operation,
            colId: error.colId,
            sourceIndices: error.sourceIndices,
        });
        try {
            this.emitEvents([event]);
        } catch (listenerError) {
            throw new AggregateError(
                [error, listenerError],
                'Grid value processing and error listener delivery failed',
            );
        }
    }

    private emitEvents(events: readonly GridEventMap[GridEventType][]): void {
        this.eventDispatchDepth++;
        try {
            this.eventService.emitBatch(events);
        } finally {
            this.eventDispatchDepth--;
        }
    }

    private assertStateCompatible(state: Readonly<GridState>): void {
        assertFilterModelCompatible(this.columnModel, state.filters);
        for (const item of state.sort) {
            const column = this.columnModel.getColumnById(item.colId);
            if (column && !column.isSortable) {
                throw new Error(`Column "${item.colId}" is not sortable`);
            }
        }
        if (this.rowModel instanceof ClientSideRowModel) return;
        const hasClientState =
            state.sort.length > 0 ||
            Object.keys(state.filters).length > 0 ||
            state.quickFilter.length > 0 ||
            state.pagination.enabled;
        if (hasClientState) {
            throw new Error('Sort, filter, quick filter, and pagination require rowData');
        }
    }

    private registerOptionListeners(options: GridOptions<T>): void {
        if (options.onSortChanged) {
            this.eventService.addEventListener('sortChanged', options.onSortChanged);
        }
        if (options.onFilterChanged) {
            this.eventService.addEventListener('filterChanged', options.onFilterChanged);
        }
        if (options.onPaginationChanged) {
            this.eventService.addEventListener('paginationChanged', options.onPaginationChanged);
        }
        if (options.onStateChanged) {
            this.eventService.addEventListener('stateChanged', options.onStateChanged);
        }
        if (options.onModelUpdated) {
            this.eventService.addEventListener('modelUpdated', options.onModelUpdated);
        }
        if (options.onProcessingChanged) {
            this.eventService.addEventListener('processingChanged', options.onProcessingChanged);
        }
        if (options.onError) {
            this.eventService.addEventListener('error', options.onError);
        }
    }
}

function paginationStatesEqual(
    left: Readonly<PaginationState>,
    right: Readonly<PaginationState>,
): boolean {
    return left.enabled === right.enabled &&
        left.page === right.page &&
        left.pageSize === right.pageSize;
}
