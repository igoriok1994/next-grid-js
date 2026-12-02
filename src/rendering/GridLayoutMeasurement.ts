import type { PaginationState } from '../types';
import type { ConstructionViewportMetrics } from './ConstructionViewportMetrics';
import type { SurfaceViewportMetrics } from './SurfaceCoordinator';
import { DomBuilder } from './DomBuilder';
import { FooterRenderer } from './FooterRenderer';
import type { GridFooterPartFactory } from '../grid/modules/GridModules.ts';
import { resolvePinnedRowBudget, type PinnedRowBudget } from '../model/PinnedRowModel';

export interface GridPresentationInput {
    readonly headerRowCount?: number;
    readonly canvasWidth: number;
    readonly canvasHeight: number;
    readonly totalRowCount: number;
    readonly pagination: Readonly<PaginationState>;
    readonly pinBudgetExceeded: boolean;
    /** The footer Export control, so the measured footer has the live height. */
    readonly footerParts?: readonly GridFooterPartFactory[];
    /** The grid's texts, so the measured footer has the live text. */
    readonly text?: import('../locale/GridText.ts').GridText;
    readonly pinnedRows?: Readonly<{
        topHeight: number;
        bottomHeight: number;
        minBodyHeight: number;
        intent: 'command' | 'external';
        previousTotal?: number;
    }>;
}

export interface GridPresentationMetrics extends SurfaceViewportMetrics {
    readonly canvasWidth: number;
    readonly canvasHeight: number;
    readonly headerHeight: number;
    readonly headerRowHeight: number;
    readonly footerHeight: number;
    readonly bodyHeight: number;
    readonly pinnedRows?: Readonly<PinnedRowBudget>;
}

/** Measures the future shell, not the current footer/scrollbar state; never binds data. */
export function measureGridPresentation(
    container: HTMLElement,
    calibration: Readonly<ConstructionViewportMetrics>,
    input: Readonly<GridPresentationInput>,
    styleSource?: HTMLElement,
    scrollbarWidth?: CSSStyleDeclaration['scrollbarWidth'],
): Readonly<GridPresentationMetrics> {
    for (const value of [input.canvasWidth, input.canvasHeight])
        if (!Number.isFinite(value) || value < 0)
            throw new Error('Grid canvas dimensions must be finite and nonnegative');
    if (!Number.isSafeInteger(input.totalRowCount) || input.totalRowCount < 0)
        throw new Error('Grid presentation row count must be a nonnegative safe integer');
    if (!calibration.isMeasurable) return unmeasurablePresentation(input);

    // Capture live styles before the temporary shell can affect selectors or style calculation.
    const liveScrollbarWidth =
        scrollbarWidth ??
        (styleSource
            ? container.ownerDocument.defaultView!.getComputedStyle(
                  styleSource.querySelector<HTMLElement>('.grid-body-viewport')!,
              ).scrollbarWidth
            : '');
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
        if (input.headerRowCount !== undefined) {
            root.classList.toggle('grid-grouped-headers', input.headerRowCount > 1);
            root.style.setProperty(
                '--next-grid-header-height',
                `calc(var(--next-grid-header-row-height, 30px) * ${input.headerRowCount})`,
            );
        }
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
        // The host can hide before ResizeObserver refreshes cached calibration.
        if (input.pinnedRows && root.getClientRects().length === 0)
            return unmeasurablePresentation(input);
        dom.bodyViewport.style.direction = 'ltr';
        dom.bodyViewport.style.scrollbarWidth = liveScrollbarWidth;
        dom.bodyContent.style.width = `${input.canvasWidth}px`;
        dom.bodyContent.style.height = `${input.canvasHeight}px`;
        footer = new FooterRenderer(dom.footerWrapper, dom.footer, input.footerParts, input.text);
        footer.render(input.pagination, input.totalRowCount, input.pinBudgetExceeded);
        let pinnedRows: Readonly<PinnedRowBudget> | undefined;
        if (input.pinnedRows) {
            const baseFooter = dom.footerWrapper.hidden
                ? 0
                : dom.footerWrapper.getBoundingClientRect().height;
            // The base native lane already excludes header, base footer and horizontal gutter.
            const availableLane = dom.bodyViewport.clientHeight;
            const provisional = resolvePinnedRowBudget({
                ...input.pinnedRows,
                availableLane,
                recoveryHeight: 0,
                measurable: true,
                intent: 'external',
            });
            let recoveryHeight = 0;
            if (provisional.pinBudgetExceeded && availableLane > 0) {
                footer.render(
                    input.pagination,
                    input.totalRowCount,
                    input.pinBudgetExceeded,
                    false,
                    true,
                );
                recoveryHeight = Math.max(
                    0,
                    dom.footerWrapper.getBoundingClientRect().height - baseFooter,
                );
            }
            pinnedRows = resolvePinnedRowBudget({
                ...input.pinnedRows,
                availableLane,
                recoveryHeight,
                measurable: true,
                recoveryAvailable: provisional.pinBudgetExceeded && availableLane > 0,
            });
            footer.render(
                input.pagination,
                input.totalRowCount,
                input.pinBudgetExceeded,
                false,
                pinnedRows.recoveryVisible,
            );
            for (const [region, height] of [
                ['top', pinnedRows.topClip],
                ['bottom', pinnedRows.bottomClip],
            ] as const) {
                if (height === 0) continue;
                DomBuilder.buildPinnedRows(dom, region).wrapper.style.height = `${height}px`;
            }
        }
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
            ...(pinnedRows ? { pinnedRows } : {}),
        };
        for (const [name, value] of Object.entries(metrics)) {
            if (name === 'pinnedRows') continue;
            if (typeof value !== 'number' || !Number.isFinite(value) || value < 0)
                throw new Error(`Future grid ${name} must be finite and nonnegative`);
        }
        return Object.freeze(metrics);
    } finally {
        footer?.destroy();
        dom.gridContainer.remove();
    }
}

function unmeasurablePresentation(
    input: Readonly<GridPresentationInput>,
): Readonly<GridPresentationMetrics> {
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
        ...(input.pinnedRows
            ? {
                  pinnedRows: resolvePinnedRowBudget({
                      ...input.pinnedRows,
                      availableLane: 0,
                      recoveryHeight: 0,
                      measurable: false,
                  }),
              }
            : {}),
    });
}
