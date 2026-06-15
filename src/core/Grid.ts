import type { GridOptions } from '../types';
import { ColumnModel } from './ColumnModel';
import { DomBuilder } from './DomBuilder';
import { HeaderRenderer } from './HeaderRenderer';
import { RowPool } from './RowPool';
import { RowRenderer } from './RowRenderer';

export class Grid<T extends Record<string, unknown>> {
    private readonly dom: ReturnType<typeof DomBuilder.build>;
    private readonly columnModel: ColumnModel<T>;
    private readonly rowPool: RowPool;
    private readonly rowRenderer: RowRenderer<T>;
    private readonly headerRenderer: HeaderRenderer<T>;
    private readonly data: T[];
    private readonly rowHeight: number;
    private rafId: number | null = null;

    constructor(private readonly options: GridOptions<T>) {
        this.data = options.rowData ?? [];
        this.rowHeight = options.rowHeight ?? 40;

        this.dom = DomBuilder.build(options.container);
        this.columnModel = new ColumnModel(options.columnDefs);

        // Set content widths so horizontal scroll works
        const totalWidth = this.columnModel.getTotalWidth();
        this.dom.bodyContent.style.width = `${totalWidth}px`;
        this.dom.headerContent.style.width = `${totalWidth}px`;

        // Use window height as fallback when container not yet in DOM
        const viewportHeight = options.container.clientHeight || window.innerHeight || 600;
        this.rowPool = new RowPool(
            viewportHeight,
            this.rowHeight,
            this.columnModel.getColumnCount(),
        );
        this.rowPool.allocate(this.dom.bodyContent);

        this.rowRenderer = new RowRenderer(
            this.rowPool,
            this.columnModel,
            this.dom.bodyContent,
            this.rowHeight,
        );
        this.headerRenderer = new HeaderRenderer(this.columnModel, this.dom.headerRow);

        this.headerRenderer.render();
        this.rowRenderer.setData(this.data);

        const initialViewportWidth =
            this.dom.bodyViewport.clientWidth || this.columnModel.getTotalWidth();
        this.rowRenderer.render(this.data, 0, 0, initialViewportWidth);
        const { firstCol, lastCol } = this.columnModel.getVisibleRange(0, initialViewportWidth);
        this.headerRenderer.updateVisibility(firstCol, lastCol);
        this.updateOverlay();

        this.onScroll = this.onScroll.bind(this);
        this.dom.bodyViewport.addEventListener('scroll', this.onScroll, { passive: true });
    }

    private onScroll(): void {
        if (this.rafId === null) {
            this.rafId = requestAnimationFrame(() => {
                const { scrollTop, scrollLeft, clientWidth } = this.dom.bodyViewport;
                this.dom.headerViewport.scrollLeft = scrollLeft;
                this.rowRenderer.render(this.data, scrollTop, scrollLeft, clientWidth);
                const { firstCol, lastCol } = this.columnModel.getVisibleRange(
                    scrollLeft,
                    clientWidth,
                );
                this.headerRenderer.updateVisibility(firstCol, lastCol);
                this.rafId = null;
            });
        }
    }

    private updateOverlay(): void {
        if (this.data.length === 0) {
            this.dom.overlayNoRows.textContent = 'No rows to display';
            this.dom.overlayNoRows.parentElement!.classList.add('visible');
        } else {
            this.dom.overlayNoRows.parentElement?.classList.remove('visible');
        }
    }

    destroy(): void {
        this.dom.bodyViewport.removeEventListener('scroll', this.onScroll);
        if (this.rafId !== null) cancelAnimationFrame(this.rafId);
        this.options.container.innerHTML = '';
    }
}
