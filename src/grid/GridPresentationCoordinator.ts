import type { LegacyGridState } from '../types';
import type { GridDom } from '../rendering/DomBuilder';
import type { FooterRenderer } from '../rendering/FooterRenderer';
import type { OverlayRenderer } from '../rendering/OverlayRenderer';
import type { ViewportModel } from '../rendering/ViewportModel';
import type { SurfaceCoordinator } from '../rendering/SurfaceCoordinator';
import { resolvePinnedSurfaceGeometry } from '../model/PinnedSurfaceGeometry';
import {
    captureConstructionViewportMetrics,
    type ConstructionViewportMetrics,
} from '../rendering/ConstructionViewportMetrics';
import {
    measureGridPresentation,
    type GridPresentationMetrics,
} from '../rendering/GridLayoutMeasurement';
import { resolveOverlayState, type OverlayInput } from '../rendering/OverlayModel';
import type { PinnedInputController } from './PinnedInputController';
import type { GridPresentationCandidate, PreparedPresentationCommit } from './GridCommandContext';
import type { PreparedRowHeights } from './GridRowHeightController';
import type { RowGeometry } from '../rendering/RowGeometry';
import type { PinnedRowsSnapshot } from './GridPinnedRowsController';
import type { PivotResultView, PivotScrollAnchor } from '../data/pivot/PivotResultView';

interface PivotAnchorDebt {
    readonly anchor: Readonly<PivotScrollAnchor>;
    readonly fromTop: number;
    readonly clampTop: number;
    toTop: number;
}

interface PresentationServices<T extends object> {
    readonly container: HTMLElement;
    readonly footerParts?: readonly import('./modules/GridModules.ts').GridFooterPartFactory[];
    /** The grid's texts, so the measured footer has the live text and height. */
    readonly text?: import('../locale/GridText.ts').GridText;
    readonly dom: GridDom;
    readonly direction: 'ltr' | 'rtl';
    readonly minCenterWidth: number;
    readonly minBodyHeight?: number;
    readonly commitPinnedRowsLayout?: (
        snapshot: Readonly<PinnedRowsSnapshot<T>>,
        metrics: Readonly<GridPresentationMetrics>,
    ) => void;
    readonly prepareRowGeometry?: (
        candidate: Readonly<GridPresentationCandidate<T>>,
    ) => PreparedRowHeights | null;
    readonly acceptRowGeometry?: (
        heights: PreparedRowHeights | null,
        invalidation: GridPresentationCandidate<T>['heightInvalidation'],
    ) => void;
    readonly validatePoolCapacity?: (
        candidate: Readonly<GridPresentationCandidate<T>>,
        metrics: Readonly<GridPresentationMetrics>,
        geometry: RowGeometry | null,
    ) => void;
    readonly viewport: ViewportModel;
    readonly surfaces: SurfaceCoordinator;
    readonly footer: FooterRenderer;
    readonly overlay: OverlayRenderer;
    readonly pinnedInput: PinnedInputController;
    readonly cancelInteraction: () => void;
    readonly getProjectionStamp: () => string;
    readonly getPivotView?: () => PivotResultView | null;
    readonly isEstimated: () => boolean;
    readonly setRowCount: (count: number) => void;
    readonly updatePresentation: (state: Readonly<LegacyGridState>) => void;
    readonly getOverlayFlags: (
        state: Readonly<GridPresentationCandidate<T>['state']>,
    ) => Pick<OverlayInput, 'filtered' | 'loading' | 'error'>;
}

/** Owns shell measurement and the accepted geometry fingerprint, not frames or row models. */
export class GridPresentationCoordinator<T extends object> {
    private metrics: Readonly<GridPresentationMetrics> | null = null;
    private accepted: {
        readonly candidate: Readonly<GridPresentationCandidate<T>>;
        readonly scrollbarWidth: string;
        readonly overlayGuard: string;
        readonly estimated: boolean;
        readonly calibration: Readonly<ConstructionViewportMetrics>;
    } | null = null;
    private projectionStamp: string | null = null;
    private nativeCommitPending = false;
    private pivotAnchorDebt: PivotAnchorDebt | null = null;
    private pivotAnchorIntent = 0;

    constructor(
        private services: Readonly<PresentationServices<T>> | null,
        private calibration: Readonly<ConstructionViewportMetrics>,
    ) {}

    getCalibration(): Readonly<ConstructionViewportMetrics> {
        return this.calibration;
    }

    getMetrics(): Readonly<GridPresentationMetrics> | null {
        return this.metrics;
    }

    captureContext(
        hostSize?: Readonly<{ width: number; height: number }>,
    ): Readonly<ConstructionViewportMetrics> {
        const services = this.assertActive();
        this.calibration = Object.freeze({
            ...captureConstructionViewportMetrics(
                services.container,
                services.direction,
                getComputedStyle(services.dom.bodyViewport).scrollbarWidth,
                hostSize,
            ),
            minCenterWidth: services.minCenterWidth,
        });
        return this.calibration;
    }

    prepare(
        candidate: Readonly<GridPresentationCandidate<T>>,
        heightOverride?: PreparedRowHeights,
    ): PreparedPresentationCommit<T> {
        const services = this.assertActive();
        const calibration = this.calibration;
        const preparedHeights = heightOverride ?? services.prepareRowGeometry?.(candidate) ?? null;
        const rowGeometry =
            preparedHeights?.geometry ?? candidate.pivotView?.getRowGeometry() ?? null;
        const canvasHeight = services.viewport.getPhysicalCanvasHeight(
            candidate.rowCount,
            rowGeometry ?? undefined,
        );
        const pivot = candidate.pivotView;
        const previousPivot = pivot ? services.getPivotView?.() : null;
        const capturedPivot = previousPivot ? services.surfaces.getViewportSnapshot() : null;
        const pivotIntent = this.pivotAnchorIntent;
        let pivotAnchor: Readonly<PivotScrollAnchor> | undefined;
        if (pivot && previousPivot && capturedPivot) {
            const debt = this.pivotAnchorDebt;
            if (
                debt &&
                // Native scroll extents round fractional clamps by up to one CSS pixel.
                (capturedPivot.scrollTop === debt.fromTop ||
                    Math.abs(capturedPivot.scrollTop - debt.toTop) <= 1 ||
                    Math.abs(capturedPivot.scrollTop - debt.clampTop) <= 1)
            ) {
                pivotAnchor = debt.anchor;
            } else {
                const old = previousPivot.getRowGeometry();
                const physicalMax = Math.max(
                    0,
                    services.viewport.getPhysicalCanvasHeight(old.dataCount, old) -
                        capturedPivot.height,
                );
                const logicalMax = Math.max(0, old.totalHeight - capturedPivot.height);
                const top = Math.min(capturedPivot.scrollTop, physicalMax);
                const logical =
                    physicalMax === 0
                        ? 0
                        : physicalMax === logicalMax
                          ? top
                          : (top / physicalMax) * logicalMax;
                pivotAnchor = previousPivot.captureScrollAnchor(logical);
            }
        }
        const pivotTarget = pivotAnchor
            ? pivot?.resolveScrollAnchor(pivotAnchor, rowGeometry ?? undefined)
            : undefined;
        const geometry = resolvePinnedSurfaceGeometry({
            ...this.calibration,
            startClipWidth: candidate.layout.start.clipWidth,
            endClipWidth: candidate.layout.end.clipWidth,
            centerContentWidth: candidate.layout.center.totalWidth,
        });
        const scrollbarWidth = getComputedStyle(services.dom.bodyViewport).scrollbarWidth;
        const overlayGuard = getComputedStyle(services.dom.gridContainer).getPropertyValue(
            '--next-grid-overlay-scrollbar-guard',
        );
        const metrics = measureGridPresentation(
            services.container,
            this.calibration,
            {
                canvasWidth: geometry.nativeCanvasWidth,
                headerRowCount: candidate.headerRowCount,
                canvasHeight,
                totalRowCount: candidate.totalRowCount,
                pagination: candidate.state.pagination,
                pinBudgetExceeded: candidate.layout.pinBudgetExceeded,
                ...(services.footerParts ? { footerParts: services.footerParts } : {}),
                ...(services.text ? { text: services.text } : {}),
                ...(candidate.pinnedRows
                    ? {
                          pinnedRows: {
                              topHeight: candidate.pinnedRows.snapshot.top.geometry.totalHeight,
                              bottomHeight:
                                  candidate.pinnedRows.snapshot.bottom.geometry.totalHeight,
                              minBodyHeight: services.minBodyHeight ?? 80,
                              intent: candidate.pinnedRowsIntent ?? 'command',
                              previousTotal:
                                  candidate.pinnedRows.previous.top.geometry.totalHeight +
                                  candidate.pinnedRows.previous.bottom.geometry.totalHeight,
                          },
                      }
                    : {}),
            },
            services.dom.gridContainer,
            scrollbarWidth,
        );
        services.validatePoolCapacity?.(candidate, metrics, rowGeometry);
        const estimated = services.isEstimated();
        preparedHeights?.assertCanCommit?.();
        candidate.heightInvalidation?.assertCanCommit();
        candidate.pinnedRows?.assertCanCommit();
        const commit: PreparedPresentationCommit<T> = (): void => {
            this.assertActive();
            if (services.acceptRowGeometry)
                services.acceptRowGeometry(preparedHeights, candidate.heightInvalidation);
            else {
                preparedHeights?.assertCanCommit?.();
                candidate.heightInvalidation?.assertCanCommit();
                preparedHeights?.accept?.();
            }
            candidate.heightInvalidation?.accept();
            candidate.pinnedRows?.accept();
            this.nativeCommitPending = true;
            const pivotDebt =
                pivotAnchor &&
                capturedPivot &&
                pivotTarget !== undefined &&
                pivotIntent === this.pivotAnchorIntent &&
                services.surfaces.getNativeOffsets().scrollTop === capturedPivot.scrollTop
                    ? {
                          anchor: pivotAnchor,
                          fromTop: capturedPivot.scrollTop,
                          clampTop: Math.min(
                              capturedPivot.scrollTop,
                              Math.max(0, canvasHeight - metrics.nativeHeight),
                          ),
                          toTop: capturedPivot.scrollTop,
                      }
                    : null;
            this.pivotAnchorDebt = pivotDebt;
            services.cancelInteraction();
            services.viewport.setRowGeometry(
                preparedHeights?.getCommittedGeometry?.() ?? rowGeometry,
            );
            this.metrics = metrics;
            // Prepared callbacks/maps are transient; retain only reuse-validation metadata.
            const retained =
                services.prepareRowGeometry || candidate.pinnedRows
                    ? {
                          state: candidate.state,
                          layout: candidate.layout,
                          rowCount: candidate.rowCount,
                          totalRowCount: candidate.totalRowCount,
                          sourceRowCount: candidate.sourceRowCount,
                          eligibleRowCount: candidate.eligibleRowCount,
                      }
                    : candidate;
            this.accepted = {
                candidate: retained,
                scrollbarWidth,
                overlayGuard,
                estimated,
                calibration,
            };
            this.projectionStamp = services.getProjectionStamp();
            services.setRowCount(candidate.rowCount);
            services.footer.render(
                candidate.state.pagination,
                candidate.totalRowCount,
                candidate.layout.pinBudgetExceeded,
                services.isEstimated(),
                metrics.pinnedRows?.recoveryVisible ?? false,
            );
            if (candidate.pinnedRows)
                services.commitPinnedRowsLayout?.(candidate.pinnedRows.snapshot, metrics);
            services.surfaces.commitLayout(candidate.layout, metrics, canvasHeight);
            preparedHeights?.commit(metrics.nativeHeight);
            if (pivotDebt && pivotTarget !== undefined) {
                const current = services.surfaces.getViewportSnapshot();
                if (
                    pivotIntent === this.pivotAnchorIntent &&
                    (current.scrollTop === pivotDebt.fromTop ||
                        Math.abs(current.scrollTop - pivotDebt.clampTop) <= 1)
                ) {
                    services.viewport.update({ ...current, height: metrics.nativeHeight });
                    pivotDebt.toTop = services.viewport.getPhysicalScrollTop(
                        pivotTarget,
                        candidate.rowCount,
                    );
                    services.surfaces.writeOffsets(current.scrollLeft, pivotDebt.toTop);
                }
                this.pivotAnchorDebt = null;
            }
            services.pinnedInput.setEnabled(
                candidate.layout.start.clipWidth + candidate.layout.end.clipWidth > 0 ||
                    (metrics.pinnedRows?.topClip ?? 0) + (metrics.pinnedRows?.bottomClip ?? 0) > 0,
            );
            services.overlay.render(
                resolveOverlayState({
                    messages: services.overlay.messages,
                    sourceRowCount: candidate.sourceRowCount,
                    totalRowCount:
                        candidate.eligibleRowCount === undefined
                            ? candidate.totalRowCount
                            : candidate.eligibleRowCount,
                    rowCount:
                        candidate.eligibleRowCount === undefined
                            ? candidate.rowCount
                            : candidate.eligibleRowCount === null
                              ? null
                              : Math.min(candidate.rowCount, candidate.eligibleRowCount),
                    ...services.getOverlayFlags(candidate.state),
                }),
            );
            this.nativeCommitPending = false;
        };
        Object.assign(commit, {
            validateSpanCapacity: (retainedRows: number): void => {
                services.validatePoolCapacity?.(
                    { ...candidate, spanRowReserve: retainedRows },
                    metrics,
                    rowGeometry,
                );
            },
        });
        if (preparedHeights?.geometry)
            Object.assign(commit, { rowGeometry: preparedHeights.geometry });
        if (preparedHeights?.fullWidth)
            Object.assign(commit, { fullWidth: preparedHeights.fullWidth });
        if (preparedHeights?.detailChange)
            Object.assign(commit, { detailChange: preparedHeights.detailChange });
        if (candidate.pinnedRows) Object.assign(commit, { pinnedRows: candidate.pinnedRows });
        if (metrics.pinnedRows) Object.assign(commit, { pinnedBudget: metrics.pinnedRows });
        return commit;
    }

    canReuse(candidate: Readonly<GridPresentationCandidate<T>>): boolean {
        const services = this.assertActive();
        const accepted = this.accepted;
        if ((candidate.pivotView ?? null) !== (accepted?.candidate.pivotView ?? null)) return false;
        if (services.prepareRowGeometry || candidate.pinnedRows || this.nativeCommitPending)
            return false;
        const metrics = this.metrics;
        if (!accepted || !metrics || !this.calibration.isMeasurable) return false;
        if (
            accepted.calibration.hostWidth !== this.calibration.hostWidth ||
            accepted.calibration.hostHeight !== this.calibration.hostHeight ||
            accepted.calibration.nativeWidth !== this.calibration.nativeWidth ||
            accepted.calibration.nativeGutter !== this.calibration.nativeGutter ||
            accepted.calibration.nativeScrollInset !== this.calibration.nativeScrollInset ||
            accepted.calibration.horizontalGutter !== this.calibration.horizontalGutter ||
            accepted.calibration.overlayGuard !== this.calibration.overlayGuard
        )
            return false;
        const previous = accepted.candidate;
        if (
            previous.layout !== candidate.layout ||
            previous.rowCount !== candidate.rowCount ||
            previous.totalRowCount !== candidate.totalRowCount ||
            previous.sourceRowCount !== candidate.sourceRowCount ||
            previous.eligibleRowCount !== candidate.eligibleRowCount ||
            previous.state.pagination.enabled !== candidate.state.pagination.enabled ||
            previous.state.pagination.page !== candidate.state.pagination.page ||
            previous.state.pagination.pageSize !== candidate.state.pagination.pageSize ||
            accepted.estimated !== services.isEstimated()
        )
            return false;
        const dom = services.dom;
        return (
            dom.header.parentElement!.offsetHeight === metrics.headerHeight &&
            dom.headerRow.getBoundingClientRect().height === metrics.headerRowHeight &&
            (dom.footerWrapper.hidden ? 0 : dom.footerWrapper.offsetHeight) ===
                metrics.footerHeight &&
            getComputedStyle(dom.bodyViewport).scrollbarWidth === accepted.scrollbarWidth &&
            getComputedStyle(dom.gridContainer).getPropertyValue(
                '--next-grid-overlay-scrollbar-guard',
            ) === accepted.overlayGuard
        );
    }

    /**
     * Makes the next presentation measure the shell again. For a change the reuse check cannot
     * see, such as a new uniform row height, which changes only the canvas height.
     */
    invalidate(): void {
        this.accepted = null;
    }

    commitDataOnly(candidate: Readonly<GridPresentationCandidate<T>>): void {
        const services = this.assertActive();
        this.nativeCommitPending = true;
        if (this.projectionStamp !== services.getProjectionStamp()) services.cancelInteraction();
        services.setRowCount(candidate.rowCount);
        services.updatePresentation(candidate.state);
        this.projectionStamp = services.getProjectionStamp();
        this.nativeCommitPending = false;
    }

    cancelPivotAnchor(): void {
        this.pivotAnchorDebt = null;
        this.pivotAnchorIntent++;
    }

    destroy(): void {
        this.cancelPivotAnchor();
        this.accepted = null;
        this.metrics = null;
        this.projectionStamp = null;
        this.nativeCommitPending = false;
        this.services = null;
    }

    private assertActive(): Readonly<PresentationServices<T>> {
        if (!this.services) throw new Error('Cannot use a destroyed grid presentation coordinator');
        return this.services;
    }
}
