import type {
    GridDiagnosticsOptions,
    GridOptions,
    GridRenderDiagnostics,
    RowSource,
    ViewportSnapshot,
} from '../types';
import { ColumnModel } from './ColumnModel';
import { DomBuilder } from './DomBuilder';
import { normalizeGridOptions } from './GridOptionsModel';
import { HeaderRenderer } from './HeaderRenderer';
import { ArrayRowSource, RowModel } from './RowModel';
import { RowPool } from './RowPool';
import { RowRenderer } from './RowRenderer';
import { ViewportModel } from './ViewportModel';

export class Grid<T extends Record<string, unknown>> {
    private readonly container: HTMLElement;
    private readonly dom: ReturnType<typeof DomBuilder.build>;
    private readonly columnModel: ColumnModel<T>;
    private readonly rowModel: RowModel<T>;
    private readonly viewportModel: ViewportModel;
    private readonly rowPool: RowPool;
    private readonly rowRenderer: RowRenderer<T>;
    private readonly headerRenderer: HeaderRenderer<T>;
    private readonly resizeObserver: ResizeObserver;
    private readonly diagnostics?: GridDiagnosticsOptions;
    private rafId: number | null = null;
    private frame = 0;
    private headerOffset = -1;
    private destroyed = false;

    constructor(options: GridOptions<T>) {
        const normalized = normalizeGridOptions(options);
        this.diagnostics = normalized.diagnostics;
        this.container = normalized.container;
        this.dom = DomBuilder.build(this.container);
        this.dom.gridContainer.style.setProperty(
            '--next-grid-row-height',
            `${normalized.rowHeight}px`,
        );

        this.columnModel = new ColumnModel(normalized.columnDefs);
        this.rowModel = new RowModel(normalized.rowSource, normalized.getRowId);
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
            this.dom.bodyContent,
            normalized.rowHeight,
        );
        this.headerRenderer = new HeaderRenderer(this.columnModel, this.dom.headerRow);

        this.updateOverlay();

        this.onScroll = this.onScroll.bind(this);
        this.dom.bodyViewport.addEventListener('scroll', this.onScroll, { passive: true });

        this.resizeObserver = new ResizeObserver(() => this.scheduleRender());
        this.resizeObserver.observe(this.dom.bodyViewport);

        this.renderFrame();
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
        this.rowModel.replaceSource(new ArrayRowSource(rowData));
        this.updateOverlay();
        this.scheduleRender();
    }

    setRowSource(rowSource: RowSource<T>): void {
        this.assertActive();
        this.rowModel.replaceSource(rowSource);
        this.updateOverlay();
        this.scheduleRender();
    }

    refreshRows(): void {
        this.assertActive();
        this.rowModel.invalidate();
        this.updateOverlay();
        this.scheduleRender();
    }

    destroy(): void {
        if (this.destroyed) return;
        this.destroyed = true;
        this.dom.bodyViewport.removeEventListener('scroll', this.onScroll);
        this.resizeObserver.disconnect();
        if (this.rafId !== null) cancelAnimationFrame(this.rafId);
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
}
