import type { GridFocusVisibility } from './GridFocusVisibility';
import type { DetailCommands } from './commands/DetailCommands';
import type { Grid } from './Grid';
import type {
    GridEventSource,
    GridRenderDiagnostics,
    LegacyGridState,
    ViewportSnapshot,
    VerticalScrollState,
    IndexRange,
} from '../types';
import { ColumnModel } from '../model/ColumnModel';
import { ColumnGroupModel } from '../model/ColumnGroupModel';
import { type GridPresentationCandidate } from './GridCommandPipeline.ts';
import type { GridPresentationMetrics } from '../rendering/GridLayoutMeasurement.ts';
import { GridPinnedRowsRenderer } from '../rendering/GridPinnedRowsRenderer';
import type { PinnedRowsSnapshot } from './GridPinnedRowsController';
import type { ColumnLayoutContext } from '../model/ColumnLayout';
import { resolveOverlayState } from '../rendering/OverlayModel.ts';
import { ClientSideRowModel, type OwnedRowModel } from '../model/RowModel';
import { isAsyncRowModel } from '../model/AsyncRowModel';
import { RemoteRowModel } from '../model/RemoteRowModel';
import { RowIdentityModel } from '../model/RowIdentityModel';
import { type RowRenderResult } from '../rendering/RowRenderer';
import { type PreparedRowHeights } from './GridRowHeightController';
import {
    type FullWidthRowDescriptor,
    type ContentMetricSnapshot,
} from './GridRowContentController.ts';
import { RemoteHierarchyView } from '../data/hierarchy/RemoteHierarchyView.ts';
import { ClientHierarchy } from '../data/hierarchy/ClientHierarchy.ts';
import { LayoutCapacityError } from '../rendering/LayoutCapacity.ts';
import { RowHeightPreparationError } from './GridSourceHeightController.ts';
import { DETAIL_DEMAND_CAPACITY } from './GridDetailRowsController';
import { createDetailProjection } from './GridDetailProjection';
import { type SelectionFrame } from './GridSelectionController';
import { GridValueError } from '../model/ValueService';
import { createPivotColumnGroups } from '../model/PivotColumnState';

type GridOwner<T extends object> = Grid<T>;

/** Narrow pipeline state and operations used by GridFrameCoordinator; the pipeline remains their owner. */
export interface GridFrameCoordinatorHost<T extends object> {
    readonly api: GridOwner<T>;
    readonly calibration: GridOwner<T>['calibration'];
    readonly columnMenuController: GridOwner<T>['columnMenuController'];
    readonly bodyMenuController: GridOwner<T>['bodyMenuController'];
    readonly columnModel: GridOwner<T>['columnModel'];
    readonly columnReorderController: GridOwner<T>['columnReorderController'];
    readonly columnResizeController: GridOwner<T>['columnResizeController'];
    readonly commandPipeline: GridOwner<T>['commandPipeline'];
    readonly committedMetrics: GridOwner<T>['committedMetrics'];
    readonly container: GridOwner<T>['container'];
    readonly createDetailProjection: DetailCommands<T>['createDetailProjection'];
    readonly destroyed: GridOwner<T>['destroyed'];
    readonly detailContentController: GridOwner<T>['detailContentController'];
    detailContentProjection: GridOwner<T>['detailContentProjection'];
    readonly detailController: GridOwner<T>['detailController'];
    readonly detailRowKey: GridOwner<T>['detailRowKey'];
    readonly detailRows: GridOwner<T>['detailRows'];
    readonly diagnostics: GridOwner<T>['diagnostics'];
    displayedRowCount: GridOwner<T>['displayedRowCount'];
    readonly dom: GridOwner<T>['dom'];
    readonly ensureVisibility: GridFocusVisibility<T>['ensureVisibility'];
    readonly focusController: GridOwner<T>['focusController'];
    readonly footerRenderer: GridOwner<T>['footerRenderer'];
    frame: GridOwner<T>['frame'];
    framePresentationActive: GridOwner<T>['framePresentationActive'];
    fullWidthBinding: GridOwner<T>['fullWidthBinding'];
    readonly getDetailFingerprint: DetailCommands<T>['getDetailFingerprint'];
    readonly getDetailOwner: DetailCommands<T>['getDetailOwner'];
    readonly getPresentationInvalidationKey: GridOwner<T>['getPresentationInvalidationKey'];
    readonly groupHeaderRenderer: GridOwner<T>['groupHeaderRenderer'];
    readonly headerRenderer: GridOwner<T>['headerRenderer'];
    headerRowCount: GridOwner<T>['headerRowCount'];
    headerSchema: GridOwner<T>['headerSchema'];
    hierarchyScrollAnchor: GridOwner<T>['hierarchyScrollAnchor'];
    readonly initialized: GridOwner<T>['initialized'];
    layoutLimit: GridOwner<T>['layoutLimit'];
    measurementFailureKey: GridOwner<T>['measurementFailureKey'];
    readonly overlayRenderer: GridOwner<T>['overlayRenderer'];
    readonly text: GridOwner<T>['text'];
    pendingCommandPresentation: GridOwner<T>['pendingCommandPresentation'];
    pendingHeightPresentation: GridOwner<T>['pendingHeightPresentation'];
    pendingHeightVisibility: GridOwner<T>['pendingHeightVisibility'];
    pinnedHostObserved: GridOwner<T>['pinnedHostObserved'];
    readonly pinnedInput: GridOwner<T>['pinnedInput'];
    pinnedRowsRenderer: GridOwner<T>['pinnedRowsRenderer'];
    preferDetailMeasurement: GridOwner<T>['preferDetailMeasurement'];
    readonly presentation: GridOwner<T>['presentation'];
    presentationFailure: GridOwner<T>['presentationFailure'];
    readonly renderContext: GridOwner<T>['renderContext'];
    readonly rendererOwnership: GridOwner<T>['rendererOwnership'];
    readonly renderPipeline: GridOwner<T>['renderPipeline'];
    readonly resizeObserver: GridOwner<T>['resizeObserver'];
    readonly rowContentController: GridOwner<T>['rowContentController'];
    readonly rowHeightController: GridOwner<T>['rowHeightController'];
    readonly rowPool: GridOwner<T>['rowPool'];
    readonly rowRenderer: GridOwner<T>['rowRenderer'];
    readonly scheduleRender: GridOwner<T>['scheduleRender'];
    readonly selectionController: GridOwner<T>['selectionController'];
    readonly setHierarchyInputEnabled: GridOwner<T>['setHierarchyInputEnabled'];
    readonly sourceHeaderGroups: GridOwner<T>['sourceHeaderGroups'];
    readonly sourceHeaderSchema: GridOwner<T>['sourceHeaderSchema'];
    readonly stateModel: GridOwner<T>['stateModel'];
    readonly surfaceCoordinator: GridOwner<T>['surfaceCoordinator'];
    readonly valueService: GridOwner<T>['valueService'];
    readonly viewportModel: GridOwner<T>['viewportModel'];
}

/** Frame orchestration: measurement, datasource presentation, row geometry, binding and frame finalization. Grid keeps the single frame scheduler; GridRenderPipeline, GridPresentationCoordinator and SurfaceCoordinator keep their own responsibilities. */
export class GridFrameCoordinator<T extends object> {
    private readonly host: GridFrameCoordinatorHost<T>;

    constructor(host: GridFrameCoordinatorHost<T>) {
        this.host = host;
    }

    renderFrame(
        time = this.host.container.ownerDocument.defaultView?.performance.now() ?? 0,
    ): void {
        if (this.host.destroyed) return;
        this.host.framePresentationActive = true;
        try {
            this.renderFrameUnsafe(time);
        } catch (error) {
            if (this.host.initialized && error instanceof RowHeightPreparationError) {
                this.cancelPresentationInteraction();
                this.host.overlayRenderer.render({
                    kind: 'error',
                    message: this.host.overlayRenderer.rowHeightsError,
                });
                if (!error.reported) {
                    error.reported = true;
                    this.host.commandPipeline.emitPresentationError(
                        error,
                        isAsyncRowModel(this.host.commandPipeline.getRowModel())
                            ? 'datasource'
                            : 'api',
                    );
                }
                return;
            }
            const blocked = this.host.commandPipeline.isDatasourceFrameBlocked();
            const acceptedDatasource = this.host.commandPipeline.hasPendingDatasourcePresentation();
            const acceptedCommand = blocked ? null : this.host.pendingCommandPresentation;
            if (
                this.host.initialized &&
                this.host.framePresentationActive &&
                (this.host.presentationFailure ||
                    acceptedDatasource ||
                    acceptedCommand ||
                    blocked ||
                    this.host.pendingHeightPresentation)
            ) {
                if (
                    this.host.presentationFailure ||
                    acceptedDatasource ||
                    acceptedCommand ||
                    this.host.pendingHeightPresentation
                ) {
                    this.handlePresentationFailure(
                        error,
                        this.host.presentationFailure?.source ??
                            (acceptedDatasource
                                ? 'datasource'
                                : (acceptedCommand?.source ?? 'api')),
                    );
                } else {
                    this.cancelPresentationInteraction();
                    this.host.overlayRenderer.render(
                        resolveOverlayState({
                            sourceRowCount: null,
                            totalRowCount: null,
                            rowCount: null,
                            error: true,
                            messages: this.host.overlayRenderer.messages,
                        }),
                    );
                    this.host.commandPipeline.emitPresentationError(error, 'datasource');
                }
                return;
            }
            if (error instanceof GridValueError)
                this.host.commandPipeline.emitPresentationError(error, 'api');
            throw error;
        } finally {
            this.host.framePresentationActive = false;
        }
    }

    handlePresentationFailure(cause: unknown, source: GridEventSource): void {
        const attempts = (this.host.presentationFailure?.attempts ?? 0) + 1;
        this.cancelPresentationInteraction();
        this.host.presentationFailure = {
            attempts,
            source,
            invalidationKey: this.host.getPresentationInvalidationKey(),
        };
        if (attempts === 1) this.host.scheduleRender();
        else
            this.host.overlayRenderer.render({
                kind: 'error',
                message: this.host.overlayRenderer.messages.error,
            });
        const failures: unknown[] = [];
        try {
            this.host.commandPipeline.emitAcceptedDatasourceEvents();
        } catch (error) {
            failures.push(error);
        }
        try {
            this.host.commandPipeline.emitPresentationError(cause, source);
        } catch (error) {
            failures.push(error);
        }
        if (failures.length === 1) throw failures[0];
        if (failures.length > 1)
            throw new AggregateError(failures, 'Presentation failure listener delivery failed');
    }

    resetCommandScrollTop(): void {
        this.host.presentation.cancelPivotAnchor();
        this.host.rowHeightController?.cancelAnchor();
        this.host.pendingHeightVisibility = null;
        const command = this.host.pendingCommandPresentation;
        this.host.hierarchyScrollAnchor = null;
        this.host.dom.bodyViewport.scrollTop = 0;
        this.host.surfaceCoordinator.captureOffsets();
        if (command) command.resetScrollTop = false;
    }

    private renderFrameUnsafe(time: number): void {
        const startedAt = this.host.diagnostics ? performance.now() : 0;
        const scrollTopAtStart = this.host.surfaceCoordinator.getNativeOffsets().scrollTop;
        if (this.host.presentationFailure && this.host.presentationFailure.attempts > 1) {
            if (
                this.host.presentationFailure.invalidationKey ===
                this.host.getPresentationInvalidationKey()
            )
                return;
            this.host.presentationFailure.attempts = 0;
        }
        const repairPresentation = this.host.presentationFailure !== null;
        const presentationFailureAtStart = this.host.presentationFailure;
        const datasourceFrame = this.host.commandPipeline.prepareDatasourceFrame(
            this.host.getPresentationInvalidationKey,
        );
        if (this.host.commandPipeline.isDatasourceFrameBlocked()) return;
        // Retry only unfinished presentation work, never its accepted logical command.
        if (repairPresentation && this.host.pendingCommandPresentation?.resetScrollTop)
            this.resetCommandScrollTop();
        const viewport = this.host.dom.bodyViewport;
        const rawHostSize = {
            width: this.host.container.clientWidth,
            height: this.host.container.clientHeight,
        };
        const admittedCalibration = this.host.calibration;
        let hostSize = rawHostSize;
        if (this.host.layoutLimit) {
            if (
                this.host.layoutLimit.hostWidth !== rawHostSize.width ||
                this.host.layoutLimit.hostHeight !== rawHostSize.height
            )
                this.clearLayoutLimit();
            else
                hostSize = {
                    width: this.host.layoutLimit.width,
                    height: this.host.layoutLimit.height,
                };
        }
        const width = viewport.clientWidth;
        const height = viewport.clientHeight;
        const gutter = Math.max(0, viewport.offsetWidth - width);
        const pivotView = this.host.commandPipeline.getPivotView();
        const contentMetrics = pivotView
            ? undefined
            : this.host.rowContentController?.readMetrics(rawHostSize, width);
        const detailMetrics = pivotView
            ? undefined
            : this.host.detailContentController?.readMetrics(rawHostSize, width);
        const selectionRect = this.host.selectionController?.isActive()
            ? viewport.getBoundingClientRect()
            : null;
        const bottomLane = selectionRect ? Math.max(0, viewport.offsetHeight - height) : 0;
        let rowModel = this.host.commandPipeline.getRowModel();
        let rowCount = this.host.commandPipeline.getDisplayedRowCount();
        this.host.displayedRowCount = rowCount;
        const geometryChanged =
            !this.host.committedMetrics ||
            this.host.calibration.hostWidth !== hostSize.width ||
            this.host.calibration.hostHeight !== hostSize.height ||
            this.host.committedMetrics.nativeWidth !== width ||
            this.host.committedMetrics.nativeHeight !== height ||
            this.host.committedMetrics.nativeGutter !== gutter;
        if (
            this.host.rowHeightController &&
            (!(rowModel instanceof ClientSideRowModel) || this.host.detailRows)
        )
            this.host.viewportModel.update({ ...this.captureViewport(), height });
        const detailDemand =
            !pivotView && this.host.detailRows && !datasourceFrame
                ? this.host.detailRows.needsDemand(
                      this.host.getDetailFingerprint(),
                      this.host.viewportModel.getRowRange(rowCount),
                  )
                : false;
        const hierarchyView =
            !pivotView && this.host.rowHeightController
                ? this.host.commandPipeline.getHierarchyView()
                : undefined;
        const remoteHeightView =
            hierarchyView instanceof RemoteHierarchyView ? hierarchyView : undefined;
        const heightSource =
            !pivotView &&
            this.host.rowHeightController &&
            !remoteHeightView &&
            !(rowModel instanceof ClientSideRowModel)
                ? this.getSourceHeightView(rowModel)
                : undefined;
        const sourceHeightDemand = remoteHeightView
            ? this.host.rowHeightController!.needsRemoteHierarchyDemand(remoteHeightView)
            : heightSource &&
              this.host.rowHeightController!.needsSourceDemand(heightSource, rowCount);
        const deferContentMetricReset =
            sourceHeightDemand &&
            contentMetrics &&
            this.host.rowContentController!.needsMetricReset(contentMetrics);
        let contentChange =
            contentMetrics &&
            !deferContentMetricReset &&
            !datasourceFrame &&
            !repairPresentation &&
            !this.host.preferDetailMeasurement
                ? this.host.commandPipeline.runValueProcessing(() =>
                      this.prepareContentMeasurements(contentMetrics),
                  )
                : null;
        if (
            !contentChange &&
            detailMetrics &&
            !datasourceFrame &&
            !repairPresentation &&
            !sourceHeightDemand
        )
            contentChange = this.host.commandPipeline.runValueProcessing(() =>
                this.prepareDetailMeasurements(detailMetrics),
            );
        if (
            !contentChange &&
            this.host.preferDetailMeasurement &&
            contentMetrics &&
            !deferContentMetricReset &&
            !datasourceFrame &&
            !repairPresentation
        )
            contentChange = this.host.commandPipeline.runValueProcessing(() =>
                this.prepareContentMeasurements(contentMetrics),
            );
        if (
            datasourceFrame ||
            geometryChanged ||
            repairPresentation ||
            sourceHeightDemand ||
            detailDemand ||
            contentChange
        ) {
            try {
                const hierarchyCounts =
                    datasourceFrame?.hierarchy?.getCounts() ??
                    this.host.commandPipeline.getHierarchyCounts();
                const pivotCounts = pivotView?.getCounts();
                const candidate = {
                    pivotView,
                    state: datasourceFrame?.state ?? this.host.stateModel.getCommittedState(),
                    layout: this.host.columnModel.getLayoutSnapshot(),
                    rowCount,
                    totalRowCount:
                        pivotCounts?.bodyRows ??
                        hierarchyCounts?.visibleNodes ??
                        rowModel.getTotalRowCount(),
                    sourceRowCount: pivotCounts
                        ? pivotCounts.sourceRows
                        : hierarchyCounts
                          ? hierarchyCounts.sourceRows
                          : rowModel.getSourceRowCount(),
                    eligibleRowCount: pivotView
                        ? pivotView.getEligibleRowCountForOverlay()
                        : hierarchyCounts?.eligibleRows,
                    heightHierarchy: this.host.rowHeightController
                        ? (remoteHeightView ??
                          this.host.commandPipeline.getClientHierarchy() ??
                          undefined)
                        : undefined,
                    heightSourceModel: heightSource?.model,
                    heightDemand: true,
                    heightDetailDemand:
                        detailDemand &&
                        !geometryChanged &&
                        !repairPresentation &&
                        !datasourceFrame &&
                        !sourceHeightDemand &&
                        !contentChange,
                    heightRepair:
                        repairPresentation &&
                        admittedCalibration.hostWidth === hostSize.width &&
                        admittedCalibration.hostHeight === hostSize.height,
                };
                let commit: import('./GridCommandContext').PreparedPresentationCommit<T>;
                let reflow: ReturnType<ColumnModel<T>['prepareReflow']> = null;
                if (
                    !geometryChanged &&
                    !repairPresentation &&
                    this.host.presentation.canReuse(candidate)
                ) {
                    commit = (): void => {
                        this.host.presentation.commitDataOnly(candidate);
                    };
                } else {
                    this.captureColumnContext(hostSize);
                    reflow = this.host.columnModel.prepareReflow(this.host.calibration);
                    candidate.layout = reflow?.layout ?? candidate.layout;
                    // A layout-only pivot frame has no new source detail state to validate.
                    const heights =
                        pivotView && !datasourceFrame
                            ? { geometry: pivotView.getRowGeometry(), commit: (): void => {} }
                            : contentChange?.heights;
                    commit = this.host.commandPipeline.runValueProcessing(() =>
                        this.preparePresentation(candidate, heights),
                    );
                }
                const dataCommit = datasourceFrame?.prepare(
                    candidate.layout,
                    commit.fullWidth || commit.detailChange || commit.pinnedRows
                        ? {
                              ...candidate,
                              fullWidth: commit.fullWidth,
                              preparedDetail: commit.detailChange,
                              pinnedRows: commit.pinnedRows,
                              pinnedBudget: commit.pinnedBudget,
                              getHeightRow: (
                                  index,
                              ):
                                  | Readonly<import('../types/layout').DataRowHeightParams<T>>
                                  | undefined => {
                                  const view = candidate.heightHierarchy;
                                  if (!view) return heightSource?.read(index);
                                  const node = view.getDisplayedRowNode(index);
                                  if (
                                      node?.kind !== 'leaf' &&
                                      !(node?.kind === 'tree' && node.hasData)
                                  )
                                      return undefined;
                                  return {
                                      kind: 'data',
                                      data: node.data,
                                      sourceIndex: node.sourceIndex,
                                      dataVersion: view.getSourceModel().getDataVersion(),
                                  };
                              },
                          }
                        : undefined,
                );
                const spans =
                    !datasourceFrame && (reflow || commit.rowGeometry)
                        ? this.host.commandPipeline.prepareFrameSpanChange({
                              ...candidate,
                              rowGeometry: commit.rowGeometry,
                          })
                        : undefined;
                spans?.assertCanCommit();
                if (spans) commit.validateSpanCapacity?.(spans.projection.retainedRowCapacity);
                dataCommit?.commit();
                if (reflow) this.host.columnModel.commitPrepared(reflow);
                if (!datasourceFrame && (commit.detailChange || spans)) {
                    this.host.commandPipeline.applyDetailLayout(() => ({
                        change: commit.detailChange ?? undefined,
                        presentation: {
                            ...candidate,
                            commit,
                            preparedDetail: commit.detailChange,
                            spans,
                        },
                    }));
                } else commit();
                this.host.commandPipeline.reconcilePinnedRegionFocus();
                if (contentChange) {
                    this.host.preferDetailMeasurement = !this.host.preferDetailMeasurement;
                    if (this.host.detailContentController && this.host.rowContentController)
                        this.host.scheduleRender();
                }
                // A new source must own its numeric demand before old content epochs reset.
                if (deferContentMetricReset) this.host.scheduleRender();
            } catch (error) {
                datasourceFrame?.rejectPreparation();
                if (contentChange && !this.host.pendingHeightPresentation) {
                    this.host.measurementFailureKey = contentChange.key;
                    throw new RowHeightPreparationError(error);
                }
                if (
                    error instanceof LayoutCapacityError &&
                    this.host.committedMetrics &&
                    !datasourceFrame &&
                    !repairPresentation &&
                    !this.host.pendingCommandPresentation
                ) {
                    this.host.layoutLimit = {
                        hostWidth: rawHostSize.width,
                        hostHeight: rawHostSize.height,
                        width: Math.min(rawHostSize.width, admittedCalibration.hostWidth),
                        height: Math.min(rawHostSize.height, admittedCalibration.hostHeight),
                    };
                    this.host.dom.gridContainer.style.setProperty(
                        '--next-grid-layout-width',
                        `${this.host.layoutLimit.width}px`,
                    );
                    this.host.dom.gridContainer.style.setProperty(
                        '--next-grid-layout-height',
                        `${this.host.layoutLimit.height}px`,
                    );
                    this.host.dom.gridContainer.classList.add('grid-layout-limited');
                    this.captureColumnContext({
                        width: this.host.layoutLimit.width,
                        height: this.host.layoutLimit.height,
                    });
                    this.host.scheduleRender();
                    this.host.commandPipeline.emitPresentationError(error, 'api');
                    return;
                }
                throw error;
            }
        }
        this.host.columnResizeController.validateActive();
        this.host.columnReorderController.onFrame();
        const pendingHeight = this.host.pendingHeightVisibility;
        if (pendingHeight) {
            if (pendingHeight.model === rowModel) this.host.ensureVisibility(pendingHeight.request);
            else this.host.pendingHeightVisibility = null;
        }
        let snapshot = this.captureViewport();
        this.host.viewportModel.update(
            this.host.calibration.isMeasurable ? snapshot : { ...snapshot, height: 0 },
        );
        if (this.host.calibration.isMeasurable && this.host.hierarchyScrollAnchor)
            snapshot = this.restoreHierarchyScrollAnchor(
                rowModel,
                rowCount,
                snapshot,
                scrollTopAtStart,
            );
        let releasedSelectionFrame: Readonly<SelectionFrame<T>> | null = null;
        if (selectionRect) {
            const selectionFrame: Readonly<SelectionFrame<T>> = {
                spans: this.host.commandPipeline.getSpanProjection(),
                layout: this.host.columnModel.getLayoutSnapshot(),
                geometry: this.host.surfaceCoordinator.getGeometry(),
                rowCount,
                rowHeight: this.host.viewportModel.getRowHeight(),
                rowGeometry: this.host.viewportModel.getRowGeometry(rowCount),
                logicalTop: this.host.rowRenderer.getRenderedScrollTop(
                    this.host.viewportModel.getVerticalScrollState(rowCount),
                ),
                logicalLeft: snapshot.scrollLeft,
                bodyHeight: snapshot.height,
                bottomLane,
                left: selectionRect.left,
                top: selectionRect.top,
                physicalTop: snapshot.scrollTop,
                maxPhysicalTop: Math.max(
                    0,
                    this.host.viewportModel.getPhysicalCanvasHeight(rowCount) - snapshot.height,
                ),
                writeOffsets: (left, top) => {
                    this.host.surfaceCoordinator.writeOffsets(left, top);
                    const actual = this.captureViewport();
                    this.host.viewportModel.update(actual);
                    return {
                        logicalLeft: actual.scrollLeft,
                        logicalTop: this.host.rowRenderer.getRenderedScrollTop(
                            this.host.viewportModel.getVerticalScrollState(rowCount),
                        ),
                        physicalTop: actual.scrollTop,
                    };
                },
            };
            // Do not interleave a new logical command before accepted metadata is delivered.
            // Held gestures still advance normally; a release finishes later in this same frame.
            if (datasourceFrame && this.host.selectionController?.hasReleasedGesture())
                releasedSelectionFrame = selectionFrame;
            else this.host.selectionController?.advance(selectionFrame, time);
            // A released fill gesture can accept a new row/view candidate in this frame.
            if (rowModel !== this.host.commandPipeline.getRowModel()) {
                rowModel = this.host.commandPipeline.getRowModel();
                rowCount = this.host.commandPipeline.getDisplayedRowCount();
                this.host.displayedRowCount = rowCount;
            }
            snapshot = this.captureViewport();
            this.host.viewportModel.update(snapshot);
        }
        const acceptedCommand = this.host.pendingCommandPresentation;
        const frameContext = this.host.renderContext;
        frameContext.rowModel = rowModel;
        frameContext.viewport = snapshot;
        frameContext.rowCount = rowCount;
        frameContext.headerRowHeight = this.host.committedMetrics?.headerRowHeight ?? 0;
        let rowStats: Readonly<RowRenderResult>;
        try {
            rowStats = this.host.renderPipeline.render(frameContext);
            this.host.commandPipeline.completePivotPresentation();
        } finally {
            frameContext.rowModel = null;
            frameContext.viewport = null;
        }
        const verticalScroll = this.host.renderPipeline.getVerticalScroll();
        const currentHeightHierarchy = remoteHeightView
            ? this.host.commandPipeline.getHierarchyView()
            : undefined;
        const heightDemandPending =
            currentHeightHierarchy instanceof RemoteHierarchyView
                ? this.host.rowHeightController!.needsRemoteHierarchyDemand(currentHeightHierarchy)
                : heightSource &&
                  this.host.rowHeightController!.needsSourceDemand(heightSource, rowCount);
        if (heightDemandPending) this.host.scheduleRender();
        const settling = this.host.pendingHeightVisibility;
        if (settling && settling.model === rowModel) {
            const geometry = this.host.viewportModel.getRowGeometry(rowCount);
            const status = settling.model.getRowStatus?.(settling.request.displayIndex!);
            const loaded = status === undefined || status === 'loaded';
            const demanded = heightDemandPending;
            if (loaded && !demanded && settling.geometry === geometry)
                this.host.pendingHeightVisibility = null;
            else {
                settling.geometry = geometry;
                if (loaded && !demanded) this.host.scheduleRender();
            }
        }
        const rowRange = this.host.renderPipeline.getRowRange();
        const columnRange = this.host.renderPipeline.getColumnRange();
        if (this.host.hierarchyScrollAnchor || this.host.commandPipeline.getHierarchyView())
            this.captureHierarchyScrollAnchor(rowModel, rowCount, verticalScroll);

        // DOM work is complete. Diagnostics/listener failures must not trigger DOM repair.
        if (this.host.presentationFailure === presentationFailureAtStart)
            this.host.presentationFailure = null;
        if (this.host.pendingCommandPresentation === acceptedCommand)
            this.host.pendingCommandPresentation = null;
        this.host.pendingHeightPresentation = false;
        this.host.framePresentationActive = false;
        let finalizationFailures: unknown[] | undefined;
        try {
            if (this.host.diagnostics) {
                const frameWrites = this.host.renderPipeline.getWrites();
                const diagnostics: GridRenderDiagnostics = {
                    frame: ++this.host.frame,
                    viewport: { ...snapshot },
                    rowRange: { ...rowRange },
                    columnRange: { ...columnRange },
                    dom: {
                        allocatedRows: this.host.rowPool.getRowCapacity(),
                        allocatedCells: this.host.rowPool.getAllocatedCellCount(),
                        allocatedHeaders: this.host.headerRenderer.getCapacity(),
                        activeRows: this.host.rowPool.getActiveRowCount(),
                        activeCells: this.host.rowPool.getActiveCellCount(),
                        activeHeaders: this.host.headerRenderer.getActiveCellCount(),
                        allocatedHeaderGroups: this.host.groupHeaderRenderer?.getCapacity() ?? 0,
                        activeHeaderGroups: this.host.groupHeaderRenderer?.getActiveCount() ?? 0,
                    },
                    writes: {
                        canvasHeight: frameWrites.canvasHeight,
                        headerOffset: frameWrites.headerOffset,
                        rowLayout: rowStats.rowLayoutWrites,
                        cellLayout: rowStats.cellLayoutWrites,
                        cellContent: rowStats.cellContentWrites,
                        headerBindings: frameWrites.headerBindings,
                    },
                    renderDurationMs: performance.now() - startedAt,
                    ...(this.host.rowContentController
                        ? {
                              rowContent: {
                                  ...this.host.rowContentController.getMetadataCounts(),
                                  sourceOrdinary:
                                      this.host.rowHeightController?.getSourceHeightCounts()
                                          .ordinary ?? 0,
                                  sourceReserved:
                                      this.host.rowHeightController?.getSourceHeightCounts()
                                          .reserved ?? 0,
                                  ownedReserved:
                                      this.host.rowHeightController?.getOwnedHeightReserveCount() ??
                                      0,
                              },
                          }
                        : undefined),
                };
                this.host.commandPipeline.runDomFocus(() =>
                    this.host.diagnostics?.onFrame(diagnostics),
                );
            }
        } catch (cause) {
            finalizationFailures = [cause];
        }
        try {
            this.host.commandPipeline.completeDatasourcePresentation();
        } catch (cause) {
            (finalizationFailures ??= []).push(cause);
        }
        if (releasedSelectionFrame) {
            try {
                this.host.selectionController?.advance(releasedSelectionFrame, time);
            } catch (cause) {
                (finalizationFailures ??= []).push(cause);
            }
        }
        if (finalizationFailures?.length === 1) throw finalizationFailures[0];
        if (finalizationFailures)
            throw new AggregateError(finalizationFailures, 'Frame finalization failed');
        this.host.commandPipeline.emitValueErrors(rowStats.errors);
        for (const diagnostic of this.host.rowContentController?.takeDiagnostics() ?? [])
            this.host.commandPipeline.emitPresentationError(new Error(diagnostic), 'api');
        for (const diagnostic of this.host.detailContentController?.takeDiagnostics('detail') ?? [])
            this.host.commandPipeline.emitPresentationError(new Error(diagnostic), 'api');
    }

    private prepareContentMeasurements(
        metrics: Readonly<ContentMetricSnapshot>,
    ): { heights: PreparedRowHeights; key: string } | null {
        const controller = this.host.rowContentController;
        const measurements = controller?.getMeasurements();
        const heights = this.host.rowHeightController;
        if (!controller || !measurements || !heights || metrics.inlineWidth === 0) return null;
        let key: string | null = null;
        try {
            let pixels: PreparedRowHeights | null;
            let invalidation: { assertCanCommit(): void; accept(): void } | undefined;
            if (controller.needsMetricReset(metrics)) {
                key = `metrics:${metrics.externalRevision}`;
                if (key === this.host.measurementFailureKey) return null;
                invalidation = controller.prepareMetricReset(metrics);
                pixels = heights.prepareFullWidthMeasurementReset(controller.getMeasuredOwners());
            } else {
                const inputs = controller.captureMeasurements(metrics);
                if (!inputs.length) return null;
                key = JSON.stringify(
                    inputs.map((input) => [
                        input.key,
                        input.mount.generation,
                        input.geometryRevision,
                        input.measured,
                    ]),
                );
                if (key === this.host.measurementFailureKey) return null;
                pixels = heights.prepareMeasuredHeights(measurements, inputs);
            }
            if (!pixels) return null;
            let accepted = false;
            const assertCanCommit = (): void => {
                pixels.assertCanCommit?.();
                invalidation?.assertCanCommit();
            };
            const accept = (): void => {
                if (accepted) return;
                assertCanCommit();
                pixels.accept?.();
                invalidation?.accept();
                this.host.pendingHeightPresentation = true;
                this.host.measurementFailureKey = null;
                accepted = true;
            };
            return {
                key: key!,
                heights: {
                    ...pixels,
                    assertCanCommit,
                    accept,
                    commit: (height, preserveAnchor): void => {
                        accept();
                        pixels.commit(height, preserveAnchor);
                    },
                },
            };
        } catch (cause) {
            this.host.measurementFailureKey = key;
            throw new RowHeightPreparationError(cause);
        }
    }

    private prepareDetailMeasurements(
        metrics: Readonly<ContentMetricSnapshot>,
    ): { heights: PreparedRowHeights; key: string } | null {
        const controller = this.host.detailContentController,
            rows = this.host.detailRows;
        const measurements = controller?.getMeasurements();
        if (!controller || !measurements || !rows || metrics.inlineWidth === 0) return null;
        let key: string | null = null;
        try {
            let pixels: PreparedRowHeights | null;
            let invalidation: { assertCanCommit(): void; accept(): void } | undefined;
            if (controller.needsMetricReset(metrics)) {
                key = `detail:metrics:${metrics.externalRevision}`;
                if (key === this.host.measurementFailureKey) return null;
                invalidation = controller.prepareMetricReset(metrics);
                pixels = rows.prepareMeasurementReset(true);
            } else {
                const inputs = controller.captureMeasurements(metrics);
                if (!inputs.length) return null;
                key = `detail:${JSON.stringify(inputs.map((input) => [input.key, input.mount.generation, input.geometryRevision, input.measured]))}`;
                if (key === this.host.measurementFailureKey) return null;
                pixels = rows.prepareMeasuredHeights(
                    measurements,
                    inputs,
                    controller.getMeasurementCapacity(),
                );
            }
            if (!pixels) return null;
            let accepted = false;
            const assertCanCommit = (): void => {
                pixels.assertCanCommit?.();
                invalidation?.assertCanCommit();
            };
            const accept = (): void => {
                if (accepted) return;
                assertCanCommit();
                pixels.accept?.();
                invalidation?.accept();
                this.host.pendingHeightPresentation = true;
                this.host.measurementFailureKey = null;
                accepted = true;
            };
            return {
                key: key!,
                heights: {
                    ...pixels,
                    assertCanCommit,
                    accept,
                    commit: (height, preserveAnchor): void => {
                        accept();
                        pixels.commit(height, preserveAnchor);
                    },
                },
            };
        } catch (cause) {
            this.host.measurementFailureKey = key;
            throw new RowHeightPreparationError(cause);
        }
    }

    prepareDetailContentRows():
        | ReadonlyMap<number, Readonly<FullWidthRowDescriptor<T>>>
        | undefined {
        const rows = this.host.detailRows?.getDetailRows(),
            controller = this.host.detailContentController;
        if (!rows || !controller) return undefined;
        if (this.host.detailContentProjection !== rows) {
            controller
                .prepareRows(
                    [...rows.values()],
                    this.host.commandPipeline.getRowProjectionStamp(),
                    DETAIL_DEMAND_CAPACITY,
                )
                .accept();
            this.host.detailContentProjection = rows;
        }
        return rows;
    }

    captureViewport(): ViewportSnapshot {
        return this.host.surfaceCoordinator.getViewportSnapshot();
    }

    private restoreHierarchyScrollAnchor(
        model: OwnedRowModel<T>,
        rowCount: number,
        snapshot: ViewportSnapshot,
        topAtStart: number,
    ): ViewportSnapshot {
        const anchor = this.host.hierarchyScrollAnchor;
        if (
            !anchor ||
            model !== anchor.model ||
            !(model instanceof RemoteRowModel) ||
            !model.getHierarchyStore() ||
            (model.getMappingVersion() === anchor.mappingVersion &&
                this.host.viewportModel.getRowGeometry(rowCount).revision ===
                    anchor.geometryRevision) ||
            topAtStart !== anchor.physicalTop
        )
            return snapshot;
        const page = model.getPaginationState();
        if (
            page.enabled !== anchor.pagination.enabled ||
            page.page !== anchor.pagination.page ||
            page.pageSize !== anchor.pagination.pageSize
        )
            return snapshot;
        const index =
            model.resolveHierarchyAnchor(anchor.token) ??
            Math.min(anchor.displayIndex, Math.max(0, rowCount - 1));
        const geometry = this.host.viewportModel.getRowGeometry(rowCount);
        const slot = rowCount ? geometry.slotOfDataRank(index)! : 0;
        const start = rowCount ? geometry.offsetOf(slot) : 0;
        const end = rowCount ? start + geometry.heightOf(slot) : 0;
        const logical = rowCount
            ? Math.min(start + anchor.intraRow, Math.max(start, end - end * (Number.EPSILON / 2)))
            : 0;
        const physical = this.host.viewportModel.getPhysicalScrollTop(logical, rowCount);
        if (physical === snapshot.scrollTop) return snapshot;
        this.host.surfaceCoordinator.writeOffsets(snapshot.scrollLeft, physical);
        const next = this.captureViewport();
        this.host.viewportModel.update(next);
        return next;
    }

    private captureHierarchyScrollAnchor(
        model: OwnedRowModel<T>,
        rowCount: number,
        scroll: Readonly<VerticalScrollState>,
    ): void {
        if (!(model instanceof RemoteRowModel) || !model.getHierarchyStore() || !rowCount) {
            this.host.hierarchyScrollAnchor = null;
            return;
        }
        if (!this.host.calibration.isMeasurable) return;
        const geometry = this.host.viewportModel.getRowGeometry(rowCount);
        const slot = geometry.slotAt(scroll.logicalScrollTop) ?? geometry.slotCount - 1;
        const index = geometry.dataRankOf(slot);
        const mappingVersion = model.getMappingVersion();
        const physicalTop = this.host.surfaceCoordinator.getNativeOffsets().scrollTop;
        const previous = this.host.hierarchyScrollAnchor;
        const samePosition =
            previous?.model === model &&
            previous.displayIndex === index &&
            previous.mappingVersion === mappingVersion &&
            previous.geometryRevision === geometry.revision;
        if (samePosition && previous.physicalTop === physicalTop) return;
        const token = samePosition ? previous.token : model.captureHierarchyAnchor(index);
        this.host.hierarchyScrollAnchor = token
            ? Object.freeze({
                  model,
                  token,
                  displayIndex: index,
                  intraRow:
                      scroll.logicalScrollTop - geometry.offsetOf(geometry.slotOfDataRank(index)!),
                  physicalTop,
                  mappingVersion,
                  geometryRevision: geometry.revision,
                  pagination: model.getPaginationState(),
              })
            : null;
    }

    captureColumnContext(
        hostSize?: Readonly<{ width: number; height: number }>,
    ): Readonly<ColumnLayoutContext> {
        return this.host.presentation.captureContext(hostSize);
    }

    preparePresentation(
        candidate: Readonly<GridPresentationCandidate<T>>,
        heights?: PreparedRowHeights,
    ): import('./GridCommandContext').PreparedPresentationCommit<T> {
        const pivot = candidate.pivotView;
        const headerSchema = pivot?.kernel.schema.schemaRevision ?? this.host.sourceHeaderSchema;
        const groups =
            headerSchema === this.host.headerSchema
                ? null
                : pivot
                  ? new ColumnGroupModel(
                        createPivotColumnGroups(
                            pivot.kernel.schema,
                            this.host.columnModel.valueLabels,
                        ),
                        pivot.kernel.schema.columns.map((column) => column.colId),
                    )
                  : this.host.sourceHeaderGroups;
        candidate = {
            ...candidate,
            spanRowReserve:
                candidate.spanRowReserve ??
                this.host.commandPipeline.getSpanProjection().retainedRowCapacity,
            // Without a schema change the probe must keep the live header's theme styles.
            headerRowCount: groups ? groups.getDepth() + 1 : undefined,
        };
        if (!candidate.pinnedRows && this.host.commandPipeline.getPinnedRowsSnapshot()) {
            const view = candidate.heightHierarchy ?? this.host.commandPipeline.getHierarchyView();
            const pinnedRows = this.host.commandPipeline.runDatasourceCallback(() =>
                this.host.commandPipeline.preparePinnedRowsPresentation(
                    view instanceof ClientHierarchy || view instanceof RemoteHierarchyView
                        ? view
                        : undefined,
                    candidate.retainPinnedHeights,
                ),
            );
            candidate = {
                ...candidate,
                pinnedRows,
                pinnedRowsIntent:
                    candidate.pinnedRowsIntent ??
                    (pinnedRows?.dataChanged ? 'command' : 'external'),
            };
        }
        if (
            !heights &&
            !candidate.spanRowReserve &&
            !this.host.commandPipeline.hasCellSpanDeclarations() &&
            this.host.presentation.canReuse(candidate)
        )
            return (): void => this.host.presentation.commitDataOnly(candidate);
        if (heights && !pivot && this.host.detailRows && !heights.detailOverlay) {
            const rows =
                candidate.heightHierarchy?.getSourceModel() ??
                candidate.heightRows ??
                candidate.heightSourceModel ??
                this.host.commandPipeline.getRowModel();
            heights = this.host.detailRows.prepare(
                heights,
                this.host.createDetailProjection(candidate, rows),
                { reset: candidate.detailHeightReset, repair: candidate.heightRepair },
                candidate.detailState,
                candidate.detailChange,
            );
        }
        const commit = this.host.presentation.prepare(candidate, heights);
        const clearsLimit =
            this.host.layoutLimit &&
            this.host.calibration.hostWidth === this.host.container.clientWidth &&
            this.host.calibration.hostHeight === this.host.container.clientHeight;
        const apply: import('./GridCommandContext').PreparedPresentationCommit<T> = (): void => {
            this.host.setHierarchyInputEnabled(
                Boolean(pivot || this.host.commandPipeline.getHierarchyView()),
            );
            if (groups) {
                this.host.headerSchema = headerSchema;
                this.host.headerRowCount = groups.getDepth() + 1;
                this.host.groupHeaderRenderer.setGroups(groups);
                this.host.headerRenderer.setHeaderRowCount(this.host.headerRowCount);
                this.host.renderPipeline?.setHeaderRowCount(this.host.headerRowCount);
                this.host.dom.gridContainer.classList.toggle(
                    'grid-grouped-headers',
                    this.host.headerRowCount > 1,
                );
                this.host.dom.gridContainer.style.setProperty(
                    '--next-grid-header-height',
                    `calc(var(--next-grid-header-row-height, 30px) * ${this.host.headerRowCount})`,
                );
            }
            if (clearsLimit) this.clearLayoutLimit();
            commit();
        };
        if (commit.rowGeometry) Object.assign(apply, { rowGeometry: commit.rowGeometry });
        if (commit.validateSpanCapacity)
            Object.assign(apply, { validateSpanCapacity: commit.validateSpanCapacity });
        if (commit.fullWidth) Object.assign(apply, { fullWidth: commit.fullWidth });
        if (commit.detailChange) Object.assign(apply, { detailChange: commit.detailChange });
        if (commit.pinnedRows) Object.assign(apply, { pinnedRows: commit.pinnedRows });
        if (commit.pinnedBudget) Object.assign(apply, { pinnedBudget: commit.pinnedBudget });
        return apply;
    }

    private clearLayoutLimit(): void {
        this.host.layoutLimit = null;
        this.host.dom.gridContainer.classList.remove('grid-layout-limited');
        this.host.dom.gridContainer.style.removeProperty('--next-grid-layout-width');
        this.host.dom.gridContainer.style.removeProperty('--next-grid-layout-height');
    }

    getSourceHeightView(
        model: import('../model/RowModel').SourceRowModel<T>,
        heightValues?: ReadonlyMap<number, number>,
        fullWidthValues?: ReadonlyMap<number, boolean>,
    ): import('./GridSourceHeightController').SourceHeightView<T> {
        return {
            model,
            heightValues,
            fullWidthValues,
            knownRanks: isAsyncRowModel(model)
                ? function* (): IterableIterator<number> {
                      for (const sourceIndex of model.getLoadedSourceIndices()) {
                          const rank = model.getDisplayIndex(sourceIndex);
                          if (rank !== undefined) yield rank;
                      }
                  }
                : undefined,
            read: (
                rank,
            ): Readonly<import('../types/layout').DataRowHeightParams<T>> | undefined => {
                const data = model.getRow(rank);
                const sourceIndex = model.getSourceIndex(rank);
                if (data === undefined || sourceIndex === undefined) return undefined;
                return Object.freeze({
                    kind: 'data' as const,
                    data,
                    sourceIndex,
                    dataVersion: model.getDataVersion(),
                });
            },
        };
    }

    prepareFullWidthRows(
        range: Readonly<IndexRange>,
    ): ReadonlyMap<number, Readonly<FullWidthRowDescriptor<T>>> | undefined {
        if (this.host.commandPipeline.getPivotView()) return undefined;
        const controller = this.host.rowContentController;
        const heights = this.host.rowHeightController;
        if (!controller || !heights) return undefined;
        const context = this.host.commandPipeline.getRowProjectionStamp();
        const hierarchy = this.host.commandPipeline.getHierarchyView();
        const projection = heights.getFullWidthVersion(hierarchy);
        const previous = this.host.fullWidthBinding;
        if (
            previous?.context === context &&
            previous.projection === projection &&
            previous.first === range.first &&
            previous.last === range.last
        )
            return controller.getRows();
        const epoch = this.host.commandPipeline.getIdentityModel().getDataEpoch();
        const descriptors: FullWidthRowDescriptor<T>[] = [];
        for (const [displayIndex, params] of heights.getFullWidthRows(range, hierarchy)) {
            const key = heights.getFullWidthKey(displayIndex);
            const nodeKey =
                'kind' in params.address && params.address.kind === 'node'
                    ? params.address.key
                    : undefined;
            if (
                nodeKey &&
                nodeKey.kind !== 'data' &&
                !(nodeKey.mode === 'tree' && nodeKey.kind === 'branch')
            )
                throw new Error('Full-width content requires a real hierarchy node');
            const address =
                nodeKey?.kind === 'data'
                    ? Object.freeze({ kind: 'node' as const, key: nodeKey })
                    : nodeKey?.mode === 'tree' && nodeKey.kind === 'branch'
                      ? Object.freeze({
                            kind: 'node' as const,
                            key: Object.freeze({ ...nodeKey, kind: 'branch' as const }),
                        })
                      : typeof key === 'string'
                        ? Object.freeze({ rowId: key })
                        : Object.freeze({
                              kind: 'source' as const,
                              sourceIndex: params.sourceIndex,
                              dataEpoch: epoch,
                          });
            const node = hierarchy?.getDisplayRow(displayIndex)?.node;
            const rowId = this.host.commandPipeline.getIdentityModel().isStable()
                ? node && (node.kind === 'leaf' || (node.kind === 'tree' && node.hasData))
                    ? node.rowId
                    : typeof key === 'string'
                      ? key
                      : undefined
                : undefined;
            descriptors.push({
                key: `${epoch}:${JSON.stringify(address)}`,
                address,
                params: Object.freeze({
                    ...params,
                    address: params.address,
                }),
                displayIndex,
                contentRevision: String(params.dataVersion),
                bindingContext: context,
                sourceEpoch: epoch,
                rowId,
            });
        }
        const prepared = controller.prepareRows(descriptors, context);
        prepared.assertCanCommit();
        prepared.accept();
        this.host.fullWidthBinding = { first: range.first, last: range.last, context, projection };
        return controller.getRows();
    }

    cancelPresentationInteraction(): void {
        this.host.focusController?.beforePresentation();
        this.host.selectionController?.cancel();
        this.host.pinnedInput.cancel();
        this.host.columnMenuController?.cancel();
        this.host.bodyMenuController?.cancel();
    }

    updatePresentation(
        state: Readonly<
            Pick<LegacyGridState, 'pagination' | 'quickFilter' | 'filters'>
        > = this.host.commandPipeline.getState(),
    ): void {
        const rowModel = this.host.commandPipeline.getRowModel();
        const counts = this.host.commandPipeline.getHierarchyCounts();
        const pivotView = this.host.commandPipeline.getPivotView();
        const pivotCounts = pivotView?.getCounts();
        this.host.footerRenderer.render(
            state.pagination,
            pivotCounts?.bodyRows ?? counts?.visibleNodes ?? rowModel.getTotalRowCount(),
            this.host.columnModel.getLayoutSnapshot().pinBudgetExceeded,
            this.hasEstimatedCount(),
            this.host.committedMetrics?.pinnedRows?.recoveryVisible ?? false,
        );
        this.host.overlayRenderer.render(
            resolveOverlayState({
                messages: this.host.overlayRenderer.messages,
                sourceRowCount: pivotCounts
                    ? pivotCounts.sourceRows
                    : counts
                      ? counts.sourceRows
                      : rowModel.getSourceRowCount(),
                totalRowCount: pivotView
                    ? pivotView.getEligibleRowCountForOverlay()
                    : counts
                      ? counts.eligibleRows
                      : rowModel.getTotalRowCount(),
                rowCount: pivotCounts
                    ? pivotCounts.matchingRows === null
                        ? null
                        : Math.min(pivotCounts.matchingRows, pivotCounts.pageRows)
                    : counts
                      ? counts.eligibleRows === null
                          ? null
                          : Math.min(counts.eligibleRows, this.host.displayedRowCount)
                      : rowModel.getDisplayedRowCount(),
                ...this.getRemoteOverlayFlags(state),
            }),
        );
    }

    hasEstimatedCount(): boolean {
        const rows = this.host.commandPipeline.getRowModel();
        return isAsyncRowModel(rows) && rows.getRowCountState().kind === 'estimated';
    }

    getRemoteOverlayFlags(state: Readonly<Pick<LegacyGridState, 'quickFilter' | 'filters'>>): {
        filtered?: boolean;
        loading?: boolean;
        error?: boolean;
    } {
        const data = this.host.commandPipeline.getDatasourceState();
        if (!data) return {};
        const empty = data.loadedRows === 0;
        const pivot = data.rowModelType === 'serverSide' ? data.pivotRequest : undefined;
        const error =
            data.rowModelType === 'viewport'
                ? Boolean(data.error)
                : data.blocks.some((block) => block.status === 'error') ||
                  pivot?.status === 'error';
        const emptyView = this.host.commandPipeline.getDisplayedRowCount() === 0;
        return {
            filtered: Boolean(state.quickFilter) || Object.keys(state.filters).length > 0,
            loading:
                empty &&
                !error &&
                ((emptyView && pivot?.status === 'pending') ||
                    (data.rowCount.count === 0 && data.rowCount.kind === 'estimated')),
            error: empty && (data.rowCount.count === 0 || emptyView) && error,
        };
    }

    prepareAdvancedRowGeometry(
        candidate: Readonly<GridPresentationCandidate<T>>,
    ): PreparedRowHeights {
        if (candidate.pivotView) {
            const base = { geometry: candidate.pivotView.getRowGeometry(), commit: (): void => {} };
            if (!this.host.detailController) return base;
            const rows = candidate.heightRows ?? this.host.commandPipeline.getRowModel();
            const source = {
                ...candidate,
                pivotView: null,
                rowCount:
                    candidate.heightHierarchy?.getCounts().pageNodes ?? rows.getDisplayedRowCount(),
            };
            const projection = createDetailProjection({
                candidate: source,
                rows,
                acceptedRows: this.host.commandPipeline.getRowModel(),
                owner: this.host.getDetailOwner(rows, candidate.state),
                viewport: this.host.viewportModel,
                identity: () =>
                    candidate.heightIdentity ?? this.host.commandPipeline.getIdentityModel(),
                key: this.host.detailRowKey!,
                context: () => this.host.commandPipeline.getRowProjectionStamp(),
                fingerprint: () => this.host.getDetailFingerprint(),
            });
            const detail = candidate.detailState
                ? this.host.detailController.prepareRestore(
                      candidate.detailState,
                      (address) => projection.resolve(address)?.params,
                  )
                : this.host.detailController.prepareKnownState(
                      this.host.detailController.getState().expanded.filter((address) => {
                          const params = projection.resolve(address)?.params;
                          return (
                              params !== undefined && this.host.detailController!.isMaster(params)
                          );
                      }),
                  );
            return { ...base, detailChange: detail };
        }
        const base = this.prepareBaseRowGeometry(candidate);
        if (!this.host.detailRows) return base;
        const rows =
            candidate.heightHierarchy?.getSourceModel() ??
            candidate.heightRows ??
            candidate.heightSourceModel ??
            this.host.commandPipeline.getRowModel();
        const projection = this.host.createDetailProjection(candidate, rows);
        return this.host.detailRows.prepare(
            base,
            projection,
            { reset: candidate.detailHeightReset, repair: candidate.heightRepair },
            candidate.detailState,
            candidate.detailChange,
        );
    }

    private prepareBaseRowGeometry(
        candidate: Readonly<GridPresentationCandidate<T>>,
    ): PreparedRowHeights {
        const heights = this.host.rowHeightController!;
        if (candidate.heightDetailDemand) {
            const geometry = heights.getMeasurementGeometry(candidate.rowCount);
            if (geometry) return { geometry, commit: (): void => {} };
        }
        if (candidate.heightHierarchy instanceof RemoteHierarchyView)
            return heights.prepareRemoteHierarchy(
                candidate.heightHierarchy,
                candidate.heightRepair,
                candidate.heightHandles,
            );
        if (candidate.heightSourceModel) {
            const source = this.getSourceHeightView(
                candidate.heightSourceModel,
                candidate.heightValues,
                candidate.fullWidthValues,
            );
            return heights.prepareSource(
                candidate.heightSourceTransition
                    ? {
                          ...source,
                          transition: candidate.heightSourceTransition,
                          read: candidate.getHeightRow ?? ((): undefined => undefined),
                      }
                    : source,
                candidate.rowCount,
                candidate.heightDemand ?? false,
                candidate.heightReset,
            );
        }
        if (candidate.heightHierarchy) return heights.prepareHierarchy(candidate.heightHierarchy);
        const rows = candidate.heightRows ?? this.host.commandPipeline.getRowModel();
        if (candidate.heightRepair || candidate.heightUnchanged) {
            // Same projection stamp and count: keep the accepted geometry instead of re-reading rows.
            const repair = heights.prepareRepair(candidate.rowCount);
            if (repair) return repair;
        }
        return heights.prepare(
            candidate.rowCount,
            (index) => {
                const prepared = candidate.getHeightRow?.(index);
                if (prepared) return prepared;
                const data = rows.getRow(index),
                    sourceIndex = rows.getSourceIndex(index);
                if (data === undefined || sourceIndex === undefined)
                    throw new Error('Missing row for height evaluation');
                return Object.freeze({
                    kind: 'data',
                    data,
                    sourceIndex,
                    dataVersion: rows.getDataVersion(),
                });
            },
            candidate.heightIndices,
            candidate.heightValues,
            candidate.fullWidthValues,
            undefined,
            candidate.heightOwner ?? rows,
            candidate.heightReserveKeys,
        );
    }

    commitPinnedRowsLayout(
        snapshot: Readonly<PinnedRowsSnapshot<T>>,
        metrics: Readonly<GridPresentationMetrics>,
    ): void {
        if (
            !this.host.pinnedRowsRenderer &&
            snapshot.top.rows.length + snapshot.bottom.rows.length > 0
        ) {
            this.host.pinnedRowsRenderer = new GridPinnedRowsRenderer(
                this.host.dom,
                this.host.columnModel,
                this.host.valueService,
                this.host.surfaceCoordinator,
                {
                    api: this.host.api,
                    ownership: this.host.rendererOwnership,
                    getIdentity: (): RowIdentityModel<T> =>
                        this.host.commandPipeline.getIdentityModel(),
                },
                this.host.viewportModel.getRowHeight(),
                this.host.text,
            );
            if (!this.host.pinnedHostObserved) {
                this.host.resizeObserver.observe(this.host.container);
                this.host.pinnedHostObserved = true;
            }
        }
        this.host.pinnedRowsRenderer?.commitClips({
            top: {
                rowCount: snapshot.top.rows.length,
                clipHeight: metrics.pinnedRows?.topClip ?? 0,
            },
            bottom: {
                rowCount: snapshot.bottom.rows.length,
                clipHeight: metrics.pinnedRows?.bottomClip ?? 0,
            },
        });
        this.host.pinnedInput.setSurfaces([
            this.host.dom.bodyPinnedStart,
            this.host.dom.bodyPinnedEnd,
            this.host.dom.headerPinnedStart,
            this.host.dom.headerPinnedEnd,
            ...(this.host.pinnedRowsRenderer?.getInputSurfaces() ?? []),
        ]);
    }

    renderPinnedRows(
        columns: Readonly<IndexRange>,
    ): readonly Readonly<import('../rendering/RowRenderer').RowRenderResult>[] | undefined {
        const renderer = this.host.pinnedRowsRenderer;
        const snapshot = this.host.commandPipeline.getPinnedRowsSnapshot();
        if (!renderer || !snapshot) return undefined;
        const hierarchy = this.host.commandPipeline.getHierarchyView();
        const totalValue: import('../rendering/PinnedRowsRenderContext').PinnedRowsRenderContext<T>['totalValue'] =
            (row, colId, raw) => {
                if (row.kind === 'pivotTotal')
                    return this.host.commandPipeline
                        .getPivotView()
                        ?.getNodeCellValue(row.node, colId, raw);
                if (!hierarchy?.getPinnedTotalCellValue)
                    throw new Error('Pinned total owner is unavailable');
                return hierarchy.getPinnedTotalCellValue(row, colId, raw);
            };
        return renderer.render({
            top: {
                ...snapshot.top,
                region: 'top',
                clipHeight: this.host.committedMetrics?.pinnedRows?.topClip ?? 0,
                ariaRowOffset: this.host.headerRowCount,
                totalValue,
            },
            bottom: {
                ...snapshot.bottom,
                region: 'bottom',
                clipHeight: this.host.committedMetrics?.pinnedRows?.bottomClip ?? 0,
                ariaRowOffset:
                    this.host.headerRowCount +
                    snapshot.top.rows.length +
                    this.host.displayedRowCount,
                totalValue,
            },
            columns,
            overscan: this.host.viewportModel.getColumnOverscan(),
        });
    }
}
