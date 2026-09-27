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
import { ColumnModel } from './ColumnModel';
import { DomBuilder } from './DomBuilder';
import { GridEventService } from './GridEventService';
import { normalizeGridOptions } from './GridOptionsModel';
import { GridStateModel, type GridStateChange } from './GridStateModel';
import { HeaderRenderer } from './HeaderRenderer';
import { ArrayRowSource, RowModel } from './RowModel';
import { RowPool } from './RowPool';
import { RowRenderer } from './RowRenderer';
import { ViewportModel } from './ViewportModel';
import { GridValueError, ValueService } from './ValueService';

export class Grid<T extends Record<string, unknown>> implements GridApi<T> {
    private readonly container: HTMLElement;
    private readonly dom: ReturnType<typeof DomBuilder.build>;
    private readonly columnModel: ColumnModel<T>;
    private readonly rowModel: RowModel<T>;
    private readonly viewportModel: ViewportModel;
    private readonly valueService: ValueService<T>;
    private readonly rowPool: RowPool;
    private readonly rowRenderer: RowRenderer<T>;
    private readonly headerRenderer: HeaderRenderer<T>;
    private readonly resizeObserver: ResizeObserver;
    private readonly diagnostics?: GridDiagnosticsOptions;
    private readonly eventService = new GridEventService();
    private readonly stateModel: GridStateModel;
    private rowMode: 'client' | 'direct';
    private transactionVersion = 0;
    private modelVersion = 0;
    private rafId: number | null = null;
    private frame = 0;
    private headerOffset = -1;
    private destroyed = false;

    constructor(options: GridOptions<T>) {
        const normalized = normalizeGridOptions(options);
        this.diagnostics = normalized.diagnostics;
        this.container = normalized.container;
        this.columnModel = new ColumnModel(normalized.columnDefs);
        this.rowMode = normalized.rowMode;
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

        this.rowModel = new RowModel(normalized.rowSource, normalized.getRowId);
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

        this.updateOverlay();

        this.onScroll = this.onScroll.bind(this);
        this.dom.bodyViewport.addEventListener('scroll', this.onScroll, { passive: true });

        this.resizeObserver = new ResizeObserver(() => this.scheduleRender());
        this.resizeObserver.observe(this.dom.bodyViewport);

        try {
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

    private scheduleRender(): void {
        if (this.destroyed || this.rafId !== null) return;
        this.rafId = requestAnimationFrame(() => {
            this.rafId = null;
            this.renderFrame();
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
        const rowCount = this.rowModel.getRowCount();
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
        const rowStats = this.rowRenderer.render(
            this.rowModel,
            rowRange,
            columnRange,
            verticalScroll,
        );
        const headerStats = this.headerRenderer.render(columnRange);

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

    private updateOverlay(): void {
        if (this.rowModel.getRowCount() === 0) {
            this.dom.overlayNoRows.textContent = 'No rows to display';
            this.dom.overlayNoRows.parentElement?.classList.add('visible');
        } else {
            this.dom.overlayNoRows.parentElement?.classList.remove('visible');
        }
    }

    setRowData(rowData: readonly T[]): void {
        this.assertActive();
        this.rowMode = 'client';
        this.rowModel.replaceSource(new ArrayRowSource(rowData));
        this.updateOverlay();
        this.scheduleRender();
        this.emitMutation('api');
    }

    setRowSource(rowSource: RowSource<T>): void {
        this.assertActive();
        this.rowModel.replaceSource(rowSource);
        this.rowMode = 'direct';
        const stateChange = this.stateModel.applyPatch({
            version: 1,
            sort: [],
            filters: {},
            quickFilter: '',
            pagination: { enabled: false, page: 0, pageSize: 100 },
        });
        this.updateOverlay();
        this.scheduleRender();
        this.emitMutation('api', stateChange);
    }

    refreshRows(): void {
        this.assertActive();
        this.rowModel.invalidate();
        this.updateOverlay();
        this.scheduleRender();
        this.emitMutation('api');
    }

    getState(): Readonly<GridState> {
        this.assertActive();
        return this.stateModel.getSnapshot();
    }

    applyState(state: Readonly<GridStatePatch>): void {
        this.assertActive();
        const change = this.stateModel.applyPatch(state);
        if (!change) return;
        this.scheduleRender();
        this.emitMutation('stateRestore', change);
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
        if (this.destroyed) return;
        this.destroyed = true;
        this.dom.bodyViewport.removeEventListener('scroll', this.onScroll);
        this.resizeObserver.disconnect();
        if (this.rafId !== null) cancelAnimationFrame(this.rafId);
        this.eventService.destroy();
        this.rowRenderer.destroy();
        this.headerRenderer.destroy();
        this.rowPool.destroy();
        this.container.innerHTML = '';
    }

    private assertActive(): void {
        if (this.destroyed) {
            throw new Error('Cannot use a destroyed grid');
        }
    }

    private applyApiState(state: Readonly<GridStatePatch>): void {
        this.assertActive();
        const change = this.stateModel.applyPatch(state);
        if (!change) return;
        this.scheduleRender();
        this.emitMutation('api', change);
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
            rowCount: this.rowModel.getRowCount(),
        }));
        this.eventService.emitBatch(events);
    }

    private emitValueError(error: GridValueError): void {
        const event: GridErrorEvent = Object.freeze({
            type: 'error',
            source: 'api',
            state: this.stateModel.getSnapshot(),
            transactionVersion: this.transactionVersion,
            modelVersion: this.modelVersion,
            message: error.message,
            operation: error.operation,
            colId: error.colId,
            sourceIndices: error.sourceIndices,
        });
        try {
            this.eventService.emitBatch([event]);
        } catch (listenerError) {
            throw new AggregateError(
                [error, listenerError],
                'Grid value processing and error listener delivery failed',
            );
        }
    }

    private assertStateCompatible(state: Readonly<GridState>): void {
        if (this.rowMode === 'client') return;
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
