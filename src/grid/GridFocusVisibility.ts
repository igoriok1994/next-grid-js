import type { Grid } from './Grid';
import type { GridOptions, FocusPosition } from '../types';
import { type VisibilityRequest } from './GridCommandPipeline.ts';
import { CellEligibilityError } from '../model/SelectionModel.ts';
import type { RegionFocusPosition } from '../types/layout';
import { hierarchyNodeKeysEqual } from '../data/hierarchy/HierarchyKey';
import { ClientSideRowModel } from '../model/RowModel';
import { RemoteHierarchyView } from '../data/hierarchy/RemoteHierarchyView.ts';
import { spanRowBounds } from '../rendering/RowGeometry';
import { resolveRowVisibility, resolveColumnVisibility } from '../rendering/ViewportNavigation';
import { getReachableLeafIds } from '../model/GridNavigation';

type GridOwner<T extends object> = Grid<T>;

/** Narrow pipeline state and operations used by GridFocusVisibility; the pipeline remains their owner. */
export interface GridFocusVisibilityHost<T extends object> {
    readonly calibration: GridOwner<T>['calibration'];
    readonly columnMenuController: GridOwner<T>['columnMenuController'];
    readonly bodyMenuController: GridOwner<T>['bodyMenuController'];
    readonly columnModel: GridOwner<T>['columnModel'];
    readonly columnResizeController: GridOwner<T>['columnResizeController'];
    readonly commandPipeline: GridOwner<T>['commandPipeline'];
    readonly committedMetrics: GridOwner<T>['committedMetrics'];
    readonly container: GridOwner<T>['container'];
    readonly direction: GridOwner<T>['direction'];
    readonly displayedRowCount: GridOwner<T>['displayedRowCount'];
    readonly dom: GridOwner<T>['dom'];
    readonly focusController: GridOwner<T>['focusController'];
    readonly frameCoordinator: GridOwner<T>['frameCoordinator'];
    readonly headerRenderer: GridOwner<T>['headerRenderer'];
    readonly headerRowCount: GridOwner<T>['headerRowCount'];
    pendingHeightVisibility: GridOwner<T>['pendingHeightVisibility'];
    readonly pinnedInput: GridOwner<T>['pinnedInput'];
    readonly pinnedRowsRenderer: GridOwner<T>['pinnedRowsRenderer'];
    readonly rowContentController: GridOwner<T>['rowContentController'];
    readonly rowHeightController: GridOwner<T>['rowHeightController'];
    readonly rowRenderer: GridOwner<T>['rowRenderer'];
    readonly rowSelectionOptions: GridOwner<T>['rowSelectionOptions'];
    readonly scheduleRender: GridOwner<T>['scheduleRender'];
    readonly surfaceCoordinator: GridOwner<T>['surfaceCoordinator'];
    readonly viewportModel: GridOwner<T>['viewportModel'];
}

/** Bridges logical focus to bound DOM targets and the shared visibility path: focusability, navigation entry, bound targets and ensure-visible requests. */
export class GridFocusVisibility<T extends object> {
    private readonly host: GridFocusVisibilityHost<T>;

    constructor(host: GridFocusVisibilityHost<T>) {
        this.host = host;
    }

    getCheckboxColumnId(): string | null {
        if (this.host.commandPipeline.getPivotView()) return null;
        const options = this.host.rowSelectionOptions;
        if (options === false || !options.showCheckbox) return null;
        if (options.checkboxPlacement === 'selectionColumn')
            return this.host.columnModel.getSelectionColumn()?.colId ?? null;
        const layout = this.host.columnModel.getLayoutSnapshot();
        return options.checkboxColId !== undefined
            ? this.host.columnModel.getColumnById(options.checkboxColId)?.isVisible
                ? options.checkboxColId
                : null
            : ([...layout.start.columns, ...layout.center.columns, ...layout.end.columns].find(
                  (column) => column.kind !== 'hierarchy',
              )?.colId ?? null);
    }

    canFocus(position: NonNullable<FocusPosition>): boolean {
        if (position.kind === 'pivotResult')
            return (
                this.host.calibration.isMeasurable &&
                this.host.container.clientWidth > 0 &&
                this.host.dom.bodyViewport.clientHeight > 0 &&
                this.host.commandPipeline.getPivotView()?.getDisplayIndex(position.cell.row) !==
                    undefined &&
                getReachableLeafIds(this.host.columnModel.getLayoutSnapshot()).includes(
                    position.cell.column.colId,
                )
            );
        if (position.kind === 'region')
            return (
                this.host.calibration.isMeasurable &&
                this.host.container.clientWidth > 0 &&
                this.host.container.clientHeight > 0 &&
                this.host.commandPipeline.getPinnedRegionRank(position.row) !== undefined &&
                getReachableLeafIds(this.host.columnModel.getLayoutSnapshot()).includes(
                    position.colId,
                )
            );
        if (position.kind === 'fullWidth')
            return (
                this.host.calibration.isMeasurable &&
                this.host.container.clientWidth > 0 &&
                this.host.container.clientHeight > 0 &&
                this.host.dom.bodyViewport.clientHeight > 0 &&
                getReachableLeafIds(this.host.columnModel.getLayoutSnapshot()).length > 0 &&
                this.host.commandPipeline.getFullWidthDisplayIndex(position.row) !== undefined
            );
        return (
            this.host.calibration.isMeasurable &&
            this.host.container.clientWidth > 0 &&
            this.host.container.clientHeight > 0 &&
            (position.kind === 'cell'
                ? this.host.dom.bodyViewport.clientHeight > 0
                : (this.host.headerRowCount - 1) *
                      (this.host.committedMetrics?.headerRowHeight ?? 0) <
                  this.host.container.clientHeight) &&
            (getReachableLeafIds(this.host.columnModel.getLayoutSnapshot()).includes(
                position.colId,
            ) ||
                (position.kind === 'cell' &&
                    this.spanIntersectsReachableSurface(position.displayIndex, position.colId)))
        );
    }

    private spanIntersectsReachableSurface(displayIndex: number, colId: string): boolean {
        const span = this.host.commandPipeline
            .getSpanProjection()
            .getSpanForCell(displayIndex, colId);
        if (!span) return false;
        const partition = this.host.columnModel.getLayoutSnapshot()[span.partition];
        return (
            partition.clipWidth > 0 &&
            (span.partition === 'center' ||
                (span.logicalStart < partition.clipOffset + partition.clipWidth &&
                    span.logicalEnd > partition.clipOffset))
        );
    }

    /**
     * Restores logical navigation focus when the root gains implicit DOM focus. Keyboard entry
     * reveals the restored target; pointer entry keeps the viewport, because the pointer target
     * (or a scrollbar interaction before it) defines what the user is looking at.
     */
    enterNavigationFocus(reveal: boolean): void {
        const options = { focusDom: false, ensureVisible: reveal };
        const existing = this.host.commandPipeline.getFocusPosition();
        if (existing && this.canFocus(existing)) {
            if (existing.kind === 'region') {
                this.host.commandPipeline.setFocusedRegionCell(
                    existing.row,
                    existing.colId,
                    options,
                    'ui',
                );
                return;
            }
            if (existing.kind === 'fullWidth') {
                this.host.focusController.afterBind();
                return;
            }
            if (existing.kind === 'pivotResult') {
                this.host.commandPipeline.setFocusedPivotCell(existing.cell, options, 'ui');
                return;
            }
            const accepted =
                existing.kind === 'header'
                    ? this.host.commandPipeline.setFocusedHeader(existing.colId, options, 'ui')
                    : this.host.commandPipeline.setFocusedCell(
                          { row: { displayIndex: existing.displayIndex }, colId: existing.colId },
                          options,
                          'ui',
                      );
            if (accepted) return;
        }
        const colId = getReachableLeafIds(this.host.columnModel.getLayoutSnapshot())[0];
        if (!colId) return;
        const count = this.host.commandPipeline.getDisplayedRowCount();
        const pivot = this.host.commandPipeline.getPivotView();
        if (pivot && count > 0) {
            this.host.commandPipeline.navigatePivot(
                { kind: 'cell', displayIndex: 0, colId },
                false,
                reveal,
            );
            return;
        }
        if (count === 0 || this.host.dom.bodyViewport.clientHeight === 0) {
            const regions = this.host.commandPipeline.getPinnedNavigationRegions();
            const row = regions?.top[0] ?? regions?.bottom[0];
            if (row) this.host.commandPipeline.setFocusedRegionCell(row, colId, options, 'ui');
            else this.host.commandPipeline.setFocusedHeader(colId, options, 'ui');
        } else if (this.getFullWidthFocusAddress(0))
            this.host.commandPipeline.setFocusedFullWidthRow(
                { displayIndex: 0 },
                options,
                'ui',
                colId,
            );
        else
            this.host.commandPipeline.setFocusedCell(
                { row: { displayIndex: 0 }, colId },
                options,
                'ui',
            );
    }

    getBoundFocusTarget(position: NonNullable<FocusPosition>): HTMLElement | null {
        const pivot = this.host.commandPipeline.getPivotView();
        const pivotIndex =
            position.kind === 'pivotResult' ? pivot?.getDisplayIndex(position.cell.row) : undefined;
        const boundIndex =
            position.kind === 'pivotResult'
                ? pivotIndex
                : position.kind === 'cell'
                  ? position.displayIndex
                  : undefined;
        const boundColId =
            position.kind === 'pivotResult'
                ? position.cell.column.colId
                : position.kind !== 'fullWidth'
                  ? position.colId
                  : undefined;
        if (position.kind === 'pivotResult' && pivotIndex === undefined) return null;
        if (
            !this.host.calibration.isMeasurable ||
            !this.host.commandPipeline.isFocusProjectionCurrent()
        )
            return null;
        if (position.kind === 'fullWidth') {
            const index = this.host.commandPipeline.getFullWidthDisplayIndex(position.row);
            if (index === undefined) return null;
            const descriptor = this.host.rowContentController?.getRows().get(index);
            const host = this.host.rowRenderer.getActiveRows().get(index)?.contentHost;
            const address = descriptor?.address;
            const expected = position.row;
            const addressMatches =
                address?.kind === 'node'
                    ? expected.kind === 'node' && hierarchyNodeKeysEqual(address.key, expected.key)
                    : address?.kind === 'source'
                      ? expected.kind === 'source' &&
                        address.sourceIndex === expected.sourceIndex &&
                        address.dataEpoch === expected.dataEpoch
                      : address !== undefined &&
                        expected.kind === undefined &&
                        address.rowId === expected.rowId;
            if (
                !descriptor ||
                descriptor.bindingContext !== this.host.commandPipeline.getRowProjectionStamp() ||
                !addressMatches ||
                !host ||
                host.hidden
            )
                return null;
            const snapshot = this.host.frameCoordinator.captureViewport();
            this.host.viewportModel.update(snapshot);
            const vertical = this.host.viewportModel.getVerticalScrollState(
                this.host.displayedRowCount,
            );
            const logical = this.host.rowRenderer.getRenderedScrollTop(vertical);
            const geometry = this.host.viewportModel.getRowGeometry(this.host.displayedRowCount);
            const slot = geometry.slotOfDataRank(index);
            return slot !== undefined &&
                geometry.offsetOf(slot) < logical + snapshot.height &&
                geometry.offsetOf(slot) + geometry.heightOf(slot) > logical
                ? host
                : null;
        }
        const target =
            position.kind === 'header'
                ? this.host.headerRenderer.getBoundHeaderInfo(position.colId)
                : position.kind === 'region'
                  ? this.getBoundRegionCellInfo(position)
                  : this.host.rowRenderer.getBoundCellInfo(boundIndex!, boundColId!);
        const layout = this.host.columnModel.getLayoutSnapshot();
        if (!target || target.layoutVersion !== layout.layoutVersion) return null;
        const snapshot = this.host.frameCoordinator.captureViewport();
        const partition = layout[target.surface];
        const center = target.surface === 'center';
        const canvasWidth = center
            ? this.host.surfaceCoordinator.getGeometry().centerCanvasWidth
            : partition.totalWidth;
        const left =
            this.host.direction === 'rtl' ? canvasWidth - target.left - target.width : target.left;
        const offset = center ? snapshot.scrollLeft : partition.clipOffset;
        const clip = center ? snapshot.width : partition.clipWidth;
        if (clip <= 0 || left >= offset + clip || left + target.width <= offset) return null;
        if (position.kind === 'header')
            return (this.host.headerRowCount - 1) *
                (this.host.committedMetrics?.headerRowHeight ?? 0) <
                this.host.calibration.hostHeight
                ? target.element
                : null;
        if (position.kind === 'region') return target.element;
        this.host.viewportModel.update(snapshot);
        const verticalScroll = this.host.viewportModel.getVerticalScrollState(
            this.host.displayedRowCount,
        );
        const geometry = this.host.viewportModel.getRowGeometry(this.host.displayedRowCount);
        if (
            !pivot &&
            !this.host.rowRenderer.isBindingCurrent(
                this.host.commandPipeline.getRowModel(),
                boundIndex!,
                boundColId!,
                verticalScroll,
                geometry,
                this.host.commandPipeline.getHierarchyView(),
            )
        )
            return null;
        const logical = this.host.rowRenderer.getRenderedScrollTop(verticalScroll);
        const slot = geometry.slotOfDataRank(boundIndex!)!;
        const top = geometry.offsetOf(slot);
        const span = this.host.commandPipeline
            .getSpanProjection()
            .getSpanForCell(boundIndex!, boundColId!);
        const bounds = span
            ? spanRowBounds(span, geometry)
            : { start: top, size: geometry.heightOf(slot) };
        if (bounds.start >= logical + snapshot.height || bounds.start + bounds.size <= logical)
            return null;
        return target.element;
    }

    private getBoundRegionCellInfo(
        position: Readonly<RegionFocusPosition>,
    ): Readonly<import('../rendering/RowPool').CellSlot> | null {
        const rank = this.host.commandPipeline.getPinnedRegionRank(position.row);
        const snapshot = this.host.commandPipeline.getPinnedRowsSnapshot()?.[position.row.region];
        return rank === undefined || !snapshot
            ? null
            : (this.host.pinnedRowsRenderer?.boundCellInfo(
                  position.row.region,
                  rank,
                  position.colId,
                  snapshot.dataVersion,
                  snapshot.geometry,
              ) ?? null);
    }

    assertFullWidthSourceCell(
        index: number,
        classify: NonNullable<GridOptions<T>['getFullWidth']>,
        prepared?: Readonly<import('../types/layout').RealRowParams<T>>,
    ): void {
        if (prepared) {
            const value = classify(prepared);
            if (typeof value !== 'boolean') throw new Error('getFullWidth must return a boolean');
            if (value) throw new CellEligibilityError();
            return;
        }
        const rows = this.host.commandPipeline.getRowModel();
        const data = rows.getSourceRow(index);
        if (data === undefined) throw new Error('Cell operand row is unavailable');
        const identity = this.host.commandPipeline.getIdentityModel();
        const rowId = identity.isStable() ? identity.getRowId(index, data) : undefined;
        const key = this.host.commandPipeline.getHierarchyView()?.getSourceNodeKey(index);
        const value = classify(
            Object.freeze({
                kind: 'data',
                data,
                sourceIndex: index,
                dataVersion: rows.getDataVersion(),
                address: key
                    ? Object.freeze({ kind: 'node', key })
                    : rowId === undefined
                      ? Object.freeze({
                            kind: 'source',
                            sourceIndex: index,
                            dataEpoch: identity.getDataEpoch(),
                        })
                      : Object.freeze({ rowId }),
            }),
        );
        if (typeof value !== 'boolean') throw new Error('getFullWidth must return a boolean');
        if (value) throw new CellEligibilityError();
    }

    getFullWidthFocusAddress(
        index: number,
    ): Readonly<import('../types/layout').RealRowAddress> | undefined {
        if (this.host.commandPipeline.getPivotView()) return undefined;
        if (!this.host.rowContentController) return undefined;
        const params = this.host.rowHeightController?.getCommandFullWidthRow(
            index,
            this.host.commandPipeline.getHierarchyView(),
        );
        if (!params) return undefined;
        if ('kind' in params.address && params.address.kind === 'node') {
            const key = params.address.key;
            if (key.kind === 'data') return Object.freeze({ kind: 'node', key });
            if (key.kind === 'branch' && key.mode === 'tree')
                return Object.freeze({
                    kind: 'node',
                    key: Object.freeze({ ...key, kind: 'branch' as const }),
                });
            return undefined;
        }
        if ('rowId' in params.address && params.address.rowId !== undefined)
            return Object.freeze({ rowId: params.address.rowId });
        return Object.freeze({
            kind: 'source',
            sourceIndex: params.sourceIndex,
            dataEpoch: this.host.commandPipeline.getIdentityModel().getDataEpoch(),
        });
    }

    ensureVisibility(request: Readonly<VisibilityRequest>): boolean {
        const viewport = this.host.dom.bodyViewport;
        const width = viewport.clientWidth;
        const height = viewport.clientHeight;
        if (
            !this.host.calibration.isMeasurable ||
            this.host.container.clientWidth === 0 ||
            this.host.container.clientHeight === 0 ||
            (height === 0 && !request.header)
        )
            return false;
        if (
            !this.host.committedMetrics ||
            width !== this.host.committedMetrics.nativeWidth ||
            height !== this.host.committedMetrics.nativeHeight
        ) {
            // A real resize frame owns geometry calibration; do not reflow during ensure-only.
            this.host.scheduleRender();
            return false;
        }
        this.host.surfaceCoordinator.captureOffsets();
        const snapshot = this.host.frameCoordinator.captureViewport();
        const layout = this.host.columnModel.getLayoutSnapshot();
        const left =
            request.colId === undefined
                ? snapshot.scrollLeft
                : resolveColumnVisibility(
                      layout,
                      request.colId,
                      snapshot.scrollLeft,
                      request.alignment,
                      request.displayIndex === undefined
                          ? undefined
                          : this.host.commandPipeline
                                .getSpanProjection()
                                .getSpanForCell(request.displayIndex, request.colId),
                      !request.preserveVisibleSpan,
                  );
        if (left === null) return false;
        let top = snapshot.scrollTop;
        if (request.displayIndex !== undefined) {
            const rowCount = this.host.commandPipeline.getDisplayedRowCount();
            this.host.viewportModel.update(snapshot);
            const currentLogical =
                this.host.viewportModel.getVerticalScrollState(rowCount).logicalScrollTop;
            const logical = resolveRowVisibility(
                request.displayIndex,
                rowCount,
                this.host.viewportModel.getRowGeometry(rowCount),
                currentLogical,
                height,
                request.alignment,
                request.colId === undefined
                    ? undefined
                    : this.host.commandPipeline
                          .getSpanProjection()
                          .getSpanForCell(request.displayIndex, request.colId),
                request.preserveVisibleSpan,
            );
            if (logical === null) return false;
            if (logical !== currentLogical)
                top = this.host.viewportModel.getPhysicalScrollTop(logical, rowCount);
        }
        this.host.pinnedInput.cancel();
        if (left === snapshot.scrollLeft && top === snapshot.scrollTop) {
            this.retainHeightVisibility(request);
            return true;
        }
        this.host.columnResizeController.cancel();
        this.host.columnMenuController?.cancel();
        this.host.bodyMenuController?.cancel();
        this.host.surfaceCoordinator.writeOffsets(left, top);
        this.retainHeightVisibility(request);
        this.host.scheduleRender();
        return true;
    }

    private retainHeightVisibility(request: Readonly<VisibilityRequest>): void {
        if (!this.host.rowHeightController || request.displayIndex === undefined) return;
        const model = this.host.commandPipeline.getRowModel();
        if (model instanceof ClientSideRowModel) return;
        const status = model.getRowStatus?.(request.displayIndex);
        const hierarchy = this.host.commandPipeline.getHierarchyView();
        if (
            (status !== undefined && status !== 'loaded') ||
            (hierarchy instanceof RemoteHierarchyView
                ? this.host.rowHeightController.needsRemoteHierarchyDemand(hierarchy)
                : this.host.rowHeightController.needsSourceDemand(
                      this.host.frameCoordinator.getSourceHeightView(model),
                      this.host.commandPipeline.getDisplayedRowCount(),
                  ))
        )
            this.host.pendingHeightVisibility = { request, model };
    }
}
