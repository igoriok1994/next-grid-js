import type {
    FilterModel,
    GridApi,
    GridDiagnosticsOptions,
    GridEventListener,
    GridEventType,
    GridOptions,
    GridRenderDiagnostics,
    GridState,
    GridStatePatch,
    LegacyGridState,
    ColumnState,
    ColumnStatePatch,
    PaginationState,
    RowSource,
    SortModel,
    ViewportSnapshot,
} from '../types';
import { ColumnModel, type NormalizedColumn } from '../model/ColumnModel';
import { assertFilterModelCompatible } from '../data/client/ClientSideFilter.ts';
import { DomBuilder } from '../rendering/DomBuilder';
import { FooterRenderer } from '../rendering/FooterRenderer.ts';
import { GridEventService } from './GridEventService';
import { GridCommandPipeline } from './GridCommandPipeline.ts';
import { HeaderInteractionController } from './HeaderInteractionController.ts';
import { FooterInteractionController } from './FooterInteractionController.ts';
import { ColumnResizeController } from './ColumnResizeController.ts';
import { ColumnReorderController } from './ColumnReorderController.ts';
import { ColumnMeasurement } from '../rendering/ColumnMeasurement.ts';
import { normalizeGridOptions } from './GridOptionsModel';
import { GridStateModel, splitGridStateInput } from './GridStateModel';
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

export class Grid<T extends object> implements GridApi<T> {
    private readonly container: HTMLElement;
    private readonly dom: ReturnType<typeof DomBuilder.build>;
    private readonly columnModel: ColumnModel<T>;
    private readonly commandPipeline: GridCommandPipeline<T>;
    private readonly viewportModel: ViewportModel;
    private readonly valueService: ValueService<T>;
    private readonly rowPool: RowPool;
    private readonly rowRenderer: RowRenderer<T>;
    private readonly headerRenderer: HeaderRenderer<T>;
    private readonly footerRenderer: FooterRenderer;
    private readonly overlayRenderer: OverlayRenderer;
    private readonly headerInteractionController: HeaderInteractionController;
    private readonly footerInteractionController: FooterInteractionController;
    private readonly columnResizeController: ColumnResizeController;
    private readonly columnReorderController: ColumnReorderController;
    private readonly resizeObserver: ResizeObserver;
    private readonly diagnostics?: GridDiagnosticsOptions;
    private readonly eventService = new GridEventService();
    private readonly stateModel: GridStateModel;
    private rafId: number | null = null;
    private frame = 0;
    private headerOffset = -1;
    private canvasWidth = -1;
    private destroyed = false;

    constructor(options: GridOptions<T>) {
        const normalized = normalizeGridOptions(options);
        this.diagnostics = normalized.diagnostics;
        this.container = normalized.container;
        this.columnModel = new ColumnModel(normalized.columnDefs, normalized.defaultColDef);
        const initialState = options.initialState ? splitGridStateInput(options.initialState) : undefined;
        if (initialState?.columns) this.columnModel.prepareColumnRestore(initialState.columns);
        if ((initialState?.columns ?? this.columnModel.getColumnState()).columns.some((column) => column.pinned !== null)) {
            throw new Error('Production pinning is unavailable until the WP4/WP8 gate passes');
        }
        let currentRowModel = normalized.rowMode === 'client'
            ? new ClientSideRowModel(normalized.rowData, normalized.getRowId)
            : new DirectRowModel(normalized.rowSource, normalized.getRowId);
        this.stateModel = new GridStateModel(
            initialState?.processing,
            (colId) => this.columnModel.hasColumn(colId),
            (state) => this.assertStateCompatible(state, currentRowModel),
        );
        this.registerOptionListeners(options);

        this.dom = DomBuilder.build(this.container);
        this.dom.gridContainer.style.setProperty(
            '--next-grid-row-height',
            `${normalized.rowHeight}px`,
        );

        this.valueService = new ValueService();
        const columnMeasurement = new ColumnMeasurement(this.dom.gridContainer, this.columnModel, this.valueService);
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
        this.commandPipeline = new GridCommandPipeline({
            rowModel: currentRowModel,
            rowIdGetter: normalized.getRowId,
            stateModel: this.stateModel,
            columnModel: this.columnModel,
            valueService: this.valueService,
            eventService: this.eventService,
            hooks: {
                measureColumnWidths: (ids): readonly number[] => columnMeasurement.measure(ids, this.commandPipeline.getRowModel(), this.stateModel.getCommittedState().sort),
                captureColumnContext: (): { availableWidth: number; minCenterWidth: number; isMeasurable: boolean; direction: 'ltr' } => {
                    const width = this.dom.bodyViewport.clientWidth;
                    return { availableWidth: width, minCenterWidth: 80, isMeasurable: width > 0, direction: 'ltr' };
                },
                assertActive: (): void => this.assertActive(),
                onRowModelChanged: (rowModel): void => {
                    currentRowModel = rowModel;
                },
                resetScrollTop: (): void => {
                    this.dom.bodyViewport.scrollTop = 0;
                },
                updatePresentation: (state): void => this.updatePresentation(state),
                scheduleRender: (): void => this.scheduleRender(),
            },
            initialColumns: initialState?.columns,
        });
        this.headerInteractionController = new HeaderInteractionController({
            root: this.dom.headerRow,
            isClientSide: (): boolean =>
                this.commandPipeline.getRowModel() instanceof ClientSideRowModel,
            getColumn: (colId): Readonly<NormalizedColumn<T>> | undefined =>
                this.columnModel.getColumnById(colId),
            getSortModel: (): SortModel => this.stateModel.getSnapshot().sort,
            onCommand: (command): void => this.applyUiState({
                version: 1,
                sort: command.sort,
            }),
        });
        this.footerInteractionController = new FooterInteractionController({
            root: this.dom.footer,
            getPaginationState: (): Readonly<PaginationState> =>
                this.stateModel.getSnapshot().pagination,
            getTotalRowCount: (): number =>
                this.commandPipeline.getRowModel().getTotalRowCount(),
            onCommand: (command): void => this.applyUiState({
                version: 1,
                pagination: command.pagination,
            }),
        });
        this.columnResizeController = new ColumnResizeController({
            root: this.dom.gridContainer, header: this.dom.headerRow,
            getColumn: (id): Readonly<NormalizedColumn<T>> | undefined => this.columnModel.getLayoutSnapshot().center.columns.find((column) => column.colId === id)
                ?? this.columnModel.getColumnById(id),
            getLayoutVersion: (): number => this.columnModel.getLayoutSnapshot().layoutVersion,
            getDirection: (): 'ltr' => 'ltr',
            onWidth: (id, width): void => this.commandPipeline.setColumnWidth(id, width, 'ui'),
            onAutoSize: (id): void => {
                try { this.commandPipeline.autoSizeColumns([id], 'ui'); }
                catch (error) { if (!(error instanceof GridValueError)) throw error; }
            },
        });
        this.columnReorderController = new ColumnReorderController({
            root: this.dom.gridContainer, header: this.dom.headerRow, viewport: this.dom.bodyViewport,
            getColumn: (id): Readonly<NormalizedColumn<T>> | undefined => this.columnModel.getColumnById(id),
            getState: (): Readonly<ColumnState> => this.columnModel.getColumnState(),
            getLayout: (): ReturnType<ColumnModel<T>['getLayoutSnapshot']>['center'] => this.columnModel.getLayoutSnapshot().center,
            getLayoutVersion: (): number => this.columnModel.getLayoutSnapshot().layoutVersion,
            onMove: (id, index): void => this.commandPipeline.moveColumn(id, index, 'ui'),
            requestFrame: (): void => this.scheduleRender(),
        });

        this.onScroll = this.onScroll.bind(this);
        this.dom.bodyViewport.addEventListener('scroll', this.onScroll, { passive: true });

        this.resizeObserver = new ResizeObserver(() => this.scheduleRender());
        this.resizeObserver.observe(this.dom.bodyViewport);

        try {
            const initialState = this.commandPipeline.initialize();
            this.updatePresentation(initialState);
            this.renderFrame();
        } catch (error) {
            this.destroy();
            throw error;
        }
        this.scheduleRender();
    }

    private onScroll(): void {
        this.columnResizeController.cancel();
        this.scheduleRender();
    }

    private applyUiState(state: Readonly<GridStatePatch>): void {
        try {
            this.commandPipeline.applyStatePatch(state, 'ui');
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
            if (error instanceof GridValueError) this.commandPipeline.emitValueError(error);
            throw error;
        }
    }

    private renderFrameUnsafe(): void {
        const startedAt = this.diagnostics ? performance.now() : 0;
        const snapshot = this.captureViewport();
        const reflow = this.columnModel.prepareReflow({ availableWidth: snapshot.width, minCenterWidth: 80,
            isMeasurable: snapshot.width > 0, direction: 'ltr' });
        if (reflow) this.columnModel.commitPrepared(reflow);
        this.columnResizeController.validateActive();
        this.columnReorderController.onFrame(snapshot.scrollLeft, snapshot.width);
        const width = this.columnModel.getTotalWidth();
        if (this.canvasWidth !== width) {
            this.canvasWidth = width;
            this.dom.bodyContent.style.width = `${width}px`;
            this.dom.headerContent.style.width = `${width}px`;
        }
        const maxScrollLeft = Math.max(0, width - snapshot.width);
        if (snapshot.scrollLeft > maxScrollLeft) {
            this.dom.bodyViewport.scrollLeft = maxScrollLeft;
            snapshot.scrollLeft = maxScrollLeft;
        }
        this.viewportModel.update(snapshot.width > 0 ? snapshot : { ...snapshot, height: 0 });
        const rowModel = this.commandPipeline.getRowModel();
        const rowCount = rowModel.getDisplayedRowCount();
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
        const rowStats = this.commandPipeline.runValueProcessing(() =>
            this.rowRenderer.render(
                rowModel,
                rowRange,
                columnRange,
                verticalScroll,
            ),
        );
        const headerStats = this.headerRenderer.render(
            columnRange,
            this.stateModel.getCommittedState().sort,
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
        this.commandPipeline.emitValueErrors(rowStats.errors);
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

    private updatePresentation(state: Readonly<GridState> = this.commandPipeline.getState()): void {
        const width = this.columnModel.getTotalWidth();
        this.canvasWidth = width;
        this.dom.bodyContent.style.width = `${width}px`;
        this.dom.headerContent.style.width = `${width}px`;
        const maxLeft = Math.max(0, width - this.columnModel.getLayoutSnapshot().context.availableWidth);
        if (this.dom.bodyViewport.scrollLeft > maxLeft) this.dom.bodyViewport.scrollLeft = maxLeft;
        const rowModel = this.commandPipeline.getRowModel();
        this.footerRenderer.render(state.pagination, rowModel.getTotalRowCount());
        this.overlayRenderer.render(resolveOverlayState({
            sourceRowCount: rowModel.getSourceRowCount(),
            totalRowCount: rowModel.getTotalRowCount(),
            rowCount: rowModel.getDisplayedRowCount(),
        }));
    }

    setRowData(rowData: readonly T[]): void {
        this.commandPipeline.setRowData(rowData);
    }

    setRowSource(rowSource: RowSource<T>): void {
        this.commandPipeline.setRowSource(rowSource);
    }

    refreshRows(): void {
        this.commandPipeline.refreshRows();
    }

    getState(): Readonly<GridState> {
        this.assertActive();
        return this.commandPipeline.getState();
    }

    applyState(state: Readonly<GridStatePatch>): void {
        this.commandPipeline.applyStatePatch(state, 'stateRestore');
    }

    getColumnState(): Readonly<ColumnState> { this.assertActive(); return this.columnModel.getColumnState(); }

    applyColumnState(state: Readonly<ColumnState>): void { this.commandPipeline.applyColumnState(state, 'stateRestore'); }

    applyColumnStatePatch(patch: Readonly<ColumnStatePatch>): void { this.commandPipeline.applyColumnStatePatch(patch, 'api'); }

    resetColumnState(): void { this.commandPipeline.resetColumnState('api'); }

    setColumnWidth(colId: string, width: number): void { this.commandPipeline.setColumnWidth(colId, width, 'api'); }
    setColumnVisibility(colId: string, isVisible: boolean): void { this.commandPipeline.setColumnVisibility(colId, isVisible, 'api'); }
    moveColumn(colId: string, targetIndex: number): void { this.commandPipeline.moveColumn(colId, targetIndex, 'api'); }
    setColumnFlex(colId: string, flex: number | null): void { this.commandPipeline.setColumnFlex(colId, flex, 'api'); }
    sizeColumnsToFit(colIds?: readonly string[]): void { this.commandPipeline.sizeColumnsToFit(colIds, 'api'); }
    autoSizeColumns(colIds: readonly string[]): void { this.commandPipeline.autoSizeColumns(colIds, 'api'); }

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
        this.commandPipeline.assertCanDestroy();
        if (this.destroyed) return;
        this.destroyed = true;
        this.dom.bodyViewport.removeEventListener('scroll', this.onScroll);
        this.headerInteractionController.destroy();
        this.footerInteractionController.destroy();
        this.columnResizeController.destroy();
        this.columnReorderController.destroy();
        this.resizeObserver.disconnect();
        if (this.rafId !== null) cancelAnimationFrame(this.rafId);
        this.eventService.destroy();
        this.rowRenderer.destroy();
        this.commandPipeline.destroy();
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

    private applyApiState(state: Readonly<GridStatePatch>): void {
        this.commandPipeline.applyStatePatch(state, 'api');
    }

    private assertStateCompatible(
        state: Readonly<LegacyGridState>,
        rowModel: ClientSideRowModel<T> | DirectRowModel<T>,
    ): void {
        assertFilterModelCompatible(this.columnModel, state.filters);
        for (const item of state.sort) {
            const column = this.columnModel.getColumnById(item.colId);
            if (column && !column.isSortable) {
                throw new Error(`Column "${item.colId}" is not sortable`);
            }
        }
        if (rowModel instanceof ClientSideRowModel) return;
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
        if (options.onColumnStateChanged) {
            this.eventService.addEventListener('columnStateChanged', options.onColumnStateChanged);
        }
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
