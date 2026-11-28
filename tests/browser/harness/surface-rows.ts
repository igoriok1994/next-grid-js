import { ColumnModel } from '../../../src/model/ColumnModel';
import { DirectRowModel } from '../../../src/model/RowModel';
import { ValueService } from '../../../src/model/ValueService';
import { DomBuilder } from '../../../src/rendering/DomBuilder';
import { RowPool } from '../../../src/rendering/RowPool';
import { RowRenderer, type RowRenderResult } from '../../../src/rendering/RowRenderer';
import { HeaderRenderer } from '../../../src/rendering/HeaderRenderer';
import { FooterRenderer } from '../../../src/rendering/FooterRenderer';
import { FooterInteractionController } from '../../../src/grid/FooterInteractionController';
import { captureConstructionViewportMetrics } from '../../../src/rendering/ConstructionViewportMetrics';
import { measureGridPresentation } from '../../../src/rendering/GridLayoutMeasurement';
import type {
    ColumnStatePatch,
    IndexRange,
    SortModel,
    VerticalScrollState,
} from '../../../src/types';
import '../../../src/styles/grid.scss';

interface TestRow {
    index: number;
}
const host = document.querySelector<HTMLElement>('#grid');
if (!host) throw new Error('Missing shared-row host');
const dom = DomBuilder.build(host);
const pool = new RowPool();
let calls = 0;
let rowReads = 0;
let failing = false;
const columns = new ColumnModel<TestRow>(
    Array.from({ length: 10 }, (_, index) => ({
        key: 'index',
        colId: `c${index}`,
        width: 100,
        pinned: index === 0 ? 'start' : index === 9 ? 'end' : null,
        formatter: ({ data }): string => {
            calls++;
            if (failing && index === 0) throw new Error('Pinned formatter failed');
            return `${data.index}:c${index}`;
        },
    })),
);
const rows = new DirectRowModel<TestRow>({
    getRowCount: (): number => 1000,
    getRow: (index): TestRow => {
        rowReads++;
        return { index };
    },
});
const renderer = new RowRenderer(pool, columns, new ValueService(), dom.bodyContent, 32);
const headers = new HeaderRenderer(columns, dom.headerRow);
const footer = new FooterRenderer(dom.footerWrapper, dom.footer);
let recoveries = 0;
const pagination = { enabled: false, page: 0, pageSize: 50 };
const footerController = new FooterInteractionController({
    root: dom.footer,
    getPaginationState: (): typeof pagination => pagination,
    getTotalRowCount: (): number => 1000,
    onCommand: (): void => {
        throw new Error('Recovery must not submit pagination');
    },
    onUnpinAll: (): void => {
        recoveries++;
        const candidate = columns.prepareColumnState({
            version: 1,
            columns: columns
                .getColumnState()
                .columns.map((column) => ({ colId: column.colId, pinned: null })),
        });
        if (candidate) columns.commitPrepared(candidate);
        footer.render(pagination, 1000, false);
    },
});
const reflow = columns.prepareReflow({
    availableWidth: 580,
    minCenterWidth: 80,
    isMeasurable: true,
    direction: 'ltr',
});
if (reflow) columns.commitPrepared(reflow);
function render(
    range: IndexRange = { first: 0, last: 2 },
    centerRange: IndexRange = { first: 0, last: 1 },
    scroll: VerticalScrollState = { logicalScrollTop: 0, physicalScrollTop: 0 },
    centerCanvasWidth = 800,
): Readonly<RowRenderResult> {
    pool.ensureCapacity(dom.bodyCenterContent, 3, 4, {
        start: dom.bodyPinnedStartContent,
        end: dom.bodyPinnedEndContent,
    });
    return renderer.render(rows, range, centerRange, scroll, { centerCanvasWidth });
}
window.nextGridSurfaceRows = {
    render,
    clear(): void {
        calls = 0;
        rowReads = 0;
    },
    get calls(): number {
        return calls;
    },
    get rowReads(): number {
        return rowReads;
    },
    get pool(): RowPool {
        return pool;
    },
    get columns(): ColumnModel<TestRow> {
        return columns;
    },
    fail(value): void {
        failing = value;
    },
    invalidate(): void {
        rows.invalidate();
    },
    apply(patch): void {
        const candidate = columns.prepareColumnState(patch);
        if (candidate) columns.commitPrepared(candidate);
    },
    setRowHeight(height): void {
        renderer.setRowHeight(height);
    },
    renderHeaders(range = { first: 0, last: 1 }, canvasWidth = 800, sort: SortModel = []): void {
        headers.ensureCapacity(4);
        headers.render(range, sort, {
            start: dom.headerStartRow,
            end: dom.headerEndRow,
            centerCanvasWidth: canvasWidth,
        });
    },
    renderRecovery(enabled): void {
        footer.render(pagination, 1000, enabled);
    },
    get recoveries(): number {
        return recoveries;
    },
    futureGeometry(
        enabled,
        recovery,
    ): {
        predictedHeight: number;
        actualHeight: number;
        predictedWidth: number;
        actualWidth: number;
        leaked: number;
    } {
        const calibration = captureConstructionViewportMetrics(host!);
        const metrics = measureGridPresentation(
            host!,
            calibration,
            {
                pagination: { ...pagination, enabled },
                totalRowCount: 1000,
                pinBudgetExceeded: recovery,
                canvasWidth: 1000,
                canvasHeight: 32000,
            },
            dom.gridContainer,
        );
        dom.gridContainer.classList.add('grid-separated-surfaces');
        footer.render({ ...pagination, enabled }, 1000, recovery);
        dom.bodyContent.style.width = '1000px';
        dom.bodyContent.style.height = '32000px';
        return {
            predictedHeight: metrics.nativeHeight,
            actualHeight: dom.bodyViewport.clientHeight,
            predictedWidth: metrics.nativeWidth,
            actualWidth: dom.bodyViewport.clientWidth,
            leaked: document.querySelectorAll(
                '[data-grid-geometry-probe],[data-grid-presentation-probe]',
            ).length,
        };
    },
    destroy(): void {
        renderer.destroy();
        pool.destroy();
        headers.destroy();
        footerController.destroy();
        footer.destroy();
    },
};
render();

declare global {
    interface Window {
        nextGridSurfaceRows: {
            render(
                range?: IndexRange,
                centerRange?: IndexRange,
                scroll?: VerticalScrollState,
                centerCanvasWidth?: number,
            ): Readonly<RowRenderResult>;
            readonly calls: number;
            readonly rowReads: number;
            readonly pool: RowPool;
            readonly columns: ColumnModel<TestRow>;
            clear(): void;
            fail(value: boolean): void;
            invalidate(): void;
            apply(patch: ColumnStatePatch): void;
            setRowHeight(height: number): void;
            renderHeaders(range?: IndexRange, canvasWidth?: number, sort?: SortModel): void;
            renderRecovery(enabled: boolean): void;
            readonly recoveries: number;
            futureGeometry(
                enabled: boolean,
                recovery: boolean,
            ): {
                predictedHeight: number;
                actualHeight: number;
                predictedWidth: number;
                actualWidth: number;
                leaked: number;
            };
            destroy(): void;
        };
    }
}
