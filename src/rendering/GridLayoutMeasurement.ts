import type { PaginationState } from '../types';
import type { ConstructionViewportMetrics } from './ConstructionViewportMetrics';
import type { SurfaceViewportMetrics } from './SurfaceCoordinator';
import { DomBuilder } from './DomBuilder';
import { FooterRenderer } from './FooterRenderer';

export interface GridPresentationInput {
    readonly canvasWidth: number;
    readonly canvasHeight: number;
    readonly totalRowCount: number;
    readonly pagination: Readonly<PaginationState>;
    readonly pinBudgetExceeded: boolean;
}

export interface GridPresentationMetrics extends SurfaceViewportMetrics {
    readonly canvasWidth: number;
    readonly canvasHeight: number;
    readonly headerHeight: number;
    readonly headerRowHeight: number;
    readonly footerHeight: number;
    readonly bodyHeight: number;
}

/** Measures the future shell, not the current footer/scrollbar state; never binds data. */
export function measureGridPresentation(
    container: HTMLElement,
    calibration: Readonly<ConstructionViewportMetrics>,
    input: Readonly<GridPresentationInput>,
    styleSource?: HTMLElement,
): Readonly<GridPresentationMetrics> {
    for (const value of [input.canvasWidth, input.canvasHeight])
        if (!Number.isFinite(value) || value < 0)
            throw new Error('Grid canvas dimensions must be finite and nonnegative');
    if (!Number.isSafeInteger(input.totalRowCount) || input.totalRowCount < 0)
        throw new Error('Grid presentation row count must be a nonnegative safe integer');
    if (!calibration.isMeasurable)
        return Object.freeze({
            nativeWidth: 0,
            nativeHeight: 0,
            nativeGutter: 0,
            nativeScrollInset: 0,
            overlayGuard: 0,
            canvasWidth: input.canvasWidth,
            canvasHeight: input.canvasHeight,
            headerHeight: 0,
            headerRowHeight: 0,
            footerHeight: 0,
            bodyHeight: 0,
        });

    const dom = DomBuilder.build(container);
    let footer: FooterRenderer | null = null;
    try {
        const root = dom.gridContainer;
        if (styleSource) {
            root.className = styleSource.className;
            root.style.cssText = styleSource.style.cssText;
            root.dir = styleSource.dir;
            const theme = styleSource.getAttribute('data-theme');
            if (theme !== null) root.setAttribute('data-theme', theme);
        }
        root.classList.add('grid-separated-surfaces');
        root.classList.remove('grid-layout-limited');
        root.classList.remove('grid-layout-limited');
        root.dataset.gridPresentationProbe = 'root';
        root.setAttribute('aria-hidden', 'true');
        Object.assign(root.style, {
            position: 'absolute',
            top: '0',
            left: '0',
            contain: 'strict',
            visibility: 'hidden',
            pointerEvents: 'none',
            width: `${calibration.hostWidth}px`,
            height: `${calibration.hostHeight}px`,
        });
        dom.bodyViewport.style.direction = 'ltr';
        dom.bodyViewport.style.scrollbarWidth = styleSource
            ? container.ownerDocument.defaultView!.getComputedStyle(
                  styleSource.querySelector<HTMLElement>('.grid-body-viewport')!,
              ).scrollbarWidth
            : '';
        dom.bodyContent.style.width = `${input.canvasWidth}px`;
        dom.bodyContent.style.height = `${input.canvasHeight}px`;
        footer = new FooterRenderer(dom.footerWrapper, dom.footer);
        footer.render(input.pagination, input.totalRowCount, input.pinBudgetExceeded);
        const nativeWidth = dom.bodyViewport.clientWidth;
        const nativeHeight = dom.bodyViewport.clientHeight;
        const nativeGutter = Math.max(0, dom.bodyViewport.offsetWidth - nativeWidth);
        if (nativeWidth !== calibration.nativeWidth || nativeGutter !== calibration.nativeGutter)
            throw new Error('Future grid geometry changed its calibrated native inline budget');
        const metrics: GridPresentationMetrics = {
            nativeWidth,
            nativeHeight,
            nativeGutter,
            nativeScrollInset: calibration.nativeScrollInset,
            overlayGuard: calibration.overlayGuard,
            canvasWidth: input.canvasWidth,
            canvasHeight: input.canvasHeight,
            headerHeight: root.querySelector<HTMLElement>('.grid-header-wrapper')!.offsetHeight,
            headerRowHeight: dom.headerRow.getBoundingClientRect().height,
            footerHeight: dom.footerWrapper.hidden ? 0 : dom.footerWrapper.offsetHeight,
            bodyHeight: dom.bodyViewport.offsetHeight,
        };
        for (const [name, value] of Object.entries(metrics)) {
            if (!Number.isFinite(value) || value < 0)
                throw new Error(`Future grid ${name} must be finite and nonnegative`);
        }
        return Object.freeze(metrics);
    } finally {
        footer?.destroy();
        dom.gridContainer.remove();
    }
}
