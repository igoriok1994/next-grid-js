import type { FocusPosition, IndexRange, VerticalScrollState, ViewportSnapshot } from '../types';
import type { OwnedRowModel } from '../model/RowModel';
import type { ColumnModel } from '../model/ColumnModel';
import { getReachableLeafIds } from '../model/GridNavigation';
import { isAsyncRowModel } from '../model/AsyncRowModel';
import { RemoteRowModel } from '../model/RemoteRowModel.ts';
import type { GridDom } from '../rendering/DomBuilder';
import type { ViewportModel } from '../rendering/ViewportModel';
import type { SurfaceCoordinator } from '../rendering/SurfaceCoordinator';
import type { RowPool } from '../rendering/RowPool';
import type { RowRenderer, RowRenderResult } from '../rendering/RowRenderer';
import type { HeaderRenderer } from '../rendering/HeaderRenderer';
import type { GroupHeaderRenderer } from '../rendering/GroupHeaderRenderer';
import type { GridCommandPipeline } from './GridCommandPipeline';
import type { GridStateModel } from './GridStateModel';
import type { GridFocusController } from './GridFocusController';
import type { GridEditController } from './GridEditController';
import type { GridSelectionController } from './GridSelectionController';
import type { ColumnMenuController } from './ColumnMenuController';
import type { RealRowParams } from '../types/layout';
import type { FullWidthRowDescriptor } from './GridRowContentController';

/** Reused only during a synchronous frame; Grid clears borrowed source references afterward. */
export interface GridFrameContext<T extends object> {
    rowModel: OwnedRowModel<T> | null;
    viewport: Readonly<ViewportSnapshot> | null;
    rowCount: number;
    headerRowHeight: number;
}

interface RenderServices<T extends object> {
    readonly dom: GridDom;
    readonly columns: ColumnModel<T>;
    readonly viewport: ViewportModel;
    readonly surfaces: SurfaceCoordinator;
    readonly pool: RowPool;
    readonly rows: RowRenderer<T>;
    readonly renderPinnedRows?: (
        columns: Readonly<IndexRange>,
    ) => readonly Readonly<RowRenderResult>[] | undefined;
    readonly paintPinnedFocus?: (position: Readonly<FocusPosition>, version: number) => void;
    readonly headers: HeaderRenderer<T>;
    readonly groups: GroupHeaderRenderer | null;
    readonly headerRowCount: number;
    readonly commands: GridCommandPipeline<T>;
    readonly state: GridStateModel;
    readonly focus: GridFocusController;
    readonly edit: GridEditController<T> | null;
    readonly selection: GridSelectionController | null;
    readonly menu: ColumnMenuController | null;
    readonly bodyMenu: import('./BodyMenuController').BodyMenuController | null;
    /** Installed modules; each one's `afterRender` runs after the menus'. */
    readonly modules: readonly Pick<
        import('./modules/GridModules').GridModuleInstance<object>,
        'afterRender'
    >[];
    readonly rowSelectionEnabled: boolean;
    readonly getFullWidthRows?: (
        range: Readonly<IndexRange>,
    ) => ReadonlyMap<number, Readonly<FullWidthRowDescriptor<T>>> | undefined;
    readonly getDetailRows?: () =>
        | ReadonlyMap<number, Readonly<FullWidthRowDescriptor<T>>>
        | undefined;
    readonly detailEnabled?: boolean;
    readonly getMasterRows?: () => ReadonlyMap<number, Readonly<RealRowParams<T>>> | undefined;
    readonly onDetailFocusRetiring?: (displayIndex: number | null) => void;
    readonly cellSelectionEnabled: boolean;
    readonly getCheckboxColumnId: () => string | null;
    readonly getBoundFocusTarget: (position: NonNullable<FocusPosition>) => HTMLElement | null;
}

const EMPTY_RANGE: Readonly<IndexRange> = { first: 0, last: -1 };

/** Shared range/pool/bind using captured viewport metrics; owns no scheduler. */
export class GridRenderPipeline<T extends object> {
    private rowRange: Readonly<IndexRange> = EMPTY_RANGE;
    private columnRange: Readonly<IndexRange> = EMPTY_RANGE;
    private verticalScroll: Readonly<VerticalScrollState> | null = null;
    private reportedHeaderOffsetWrites = 0;
    private readonly writes = { canvasHeight: 0, headerOffset: 0, headerBindings: 0 };

    constructor(private services: Readonly<RenderServices<T>> | null) {}

    setEditController(edit: GridEditController<T>): void {
        const services = this.assertActive();
        this.services = { ...services, edit };
    }

    setHeaderRowCount(count: number): void {
        const services = this.assertActive();
        this.services = { ...services, headerRowCount: count };
    }

    render(frame: Readonly<GridFrameContext<T>>): Readonly<RowRenderResult> {
        const services = this.assertActive();
        const { rowModel, viewport: snapshot, rowCount } = frame;
        if (!rowModel || !snapshot) throw new Error('Missing current grid frame context');
        const verticalScroll = services.viewport.getVerticalScrollState(rowCount);
        const canvasHeightWrite = services.rows.setCanvasHeight(
            services.viewport.getPhysicalCanvasHeight(rowCount),
        );
        const columnRange = services.viewport.getColumnRange(services.columns);
        const layout = services.columns.getLayoutSnapshot();
        const pivot = services.commands.getPivotView();
        const spans = services.commands.getSpanProjection();
        const pins = services.commands.getPinnedRowsSnapshot();
        services.rows.setAriaRowOffset(services.headerRowCount + (pins?.top.rows.length ?? 0));
        const centerCapacity =
            snapshot.width > 0
                ? services.columns.getMaxVisibleColumnCount(
                      snapshot.width,
                      services.viewport.getColumnOverscan(),
                  )
                : 0;
        const pinnedCapacity = [layout.start.renderRange, layout.end.renderRange].reduce(
            (sum, range) => sum + Math.max(0, range.last - range.first + 1),
            0,
        );
        const cellCapacity = centerCapacity + pinnedCapacity;
        const headerOffsetWrites = services.surfaces.getHeaderOffsetWriteCount();
        const headerOffsetWrite = headerOffsetWrites - this.reportedHeaderOffsetWrites;
        this.reportedHeaderOffsetWrites = headerOffsetWrites;
        const rowRange = services.viewport.getRowRange(rowCount);
        if (isAsyncRowModel(rowModel))
            services.commands.runValueProcessing(() => {
                const store = rowModel instanceof RemoteRowModel ? rowModel.getPivotStore() : null;
                if (store && pivot)
                    store.setRanges(pivot.getDemandRanges(rowRange.first, rowRange.last));
                else rowModel.setRange(rowRange);
            });
        services.edit?.beforeBind((session) => {
            const span = spans.getSpanForCell(session.displayIndex, session.colId);
            if (span) {
                if (
                    span.anchor.colId !== session.colId ||
                    span.displayIndex !== session.displayIndex ||
                    span.lastDisplayIndex < rowRange.first ||
                    span.displayIndex > rowRange.last
                )
                    return false;
                const range =
                    span.partition === 'center' ? columnRange : layout[span.partition].renderRange;
                return span.firstColumn <= range.last && span.lastColumn >= range.first;
            }
            if (session.displayIndex < rowRange.first || session.displayIndex > rowRange.last)
                return false;
            const column = services.columns.getColumnById(session.colId);
            if (!column?.isVisible || !getReachableLeafIds(layout).includes(session.colId))
                return false;
            if (column.pinned) return true;
            const index = layout.center.columns.findIndex((item) => item.colId === session.colId);
            return index >= columnRange.first && index <= columnRange.last;
        });
        const versions = services.commands.getVersions();
        if (services.detailEnabled) {
            const retiring = services.rows.getRetiringDetailFocus(
                rowModel,
                pivot ? EMPTY_RANGE : rowRange,
                pivot ? undefined : services.getDetailRows?.(),
                pivot ? undefined : services.getMasterRows?.(),
            );
            if (retiring !== undefined) {
                // Entering pivot retires the master toggle along with its detail content.
                if (pivot) services.focus.requestDomFocus();
                else services.onDetailFocusRetiring?.(retiring);
            }
        }
        services.focus.beforeBind(
            `${versions.modelVersion}:${rowModel.getDataVersion()}:${rowModel.getMappingVersion()}:${layout.layoutVersion}:${spans.revision}`,
        );
        const regions =
            pins && services.renderPinnedRows
                ? services.commands.runValueProcessing(() =>
                      services.renderPinnedRows!(columnRange),
                  )
                : undefined;
        services.pool.ensureCapacity(
            services.dom.bodyCenterContent,
            services.viewport.getRequiredRowCapacity() + spans.retainedRowCapacity,
            cellCapacity,
            layout.start.columns.length + layout.end.columns.length > 0
                ? {
                      start: services.dom.bodyPinnedStartContent,
                      end: services.dom.bodyPinnedEndContent,
                  }
                : undefined,
            services.commands.getHierarchyView() !== null || pivot !== null,
            services.dom.bodyRowContent,
            services.detailEnabled ? (pivot ? 'suspended' : 'active') : false,
        );
        services.headers.ensureCapacity(cellCapacity);
        services.groups?.ensureCapacity(cellCapacity * (services.headerRowCount - 1));
        const groupLabels = services.groups?.render(
            layout,
            columnRange,
            services.surfaces.getGeometry().centerCanvasWidth,
            frame.headerRowHeight,
        );
        const rowStats = services.commands.runValueProcessing(() => {
            const body = services.rows.render(
                rowModel,
                rowRange,
                columnRange,
                verticalScroll,
                {
                    spans: spans.revision ? spans : undefined,
                    centerCanvasWidth: services.surfaces.getGeometry().centerCanvasWidth,
                    rowGeometry: services.viewport.getRowGeometry(rowCount),
                    pivotView: pivot ?? undefined,
                    pivotSelection: pivot ? services.commands.getSelectionModel() : undefined,
                    fullWidthRows: pivot ? undefined : services.getFullWidthRows?.(rowRange),
                    detailRows: pivot ? undefined : services.getDetailRows?.(),
                    masterRows: pivot ? undefined : services.getMasterRows?.(),
                },
                services.commands.getSelectionModel() && !pivot
                    ? {
                          model: services.commands.getSelectionModel()!,
                          spans: spans.revision ? spans : undefined,
                          identity: services.commands.getIdentityModel(),
                          checkboxColId: services.getCheckboxColumnId(),
                          rowEnabled: services.rowSelectionEnabled,
                          cellEnabled: services.cellSelectionEnabled,
                          preview: services.selection?.getPreview() ?? null,
                      }
                    : undefined,
                services.commands.getHierarchyView(),
            );
            if (!regions) return body;
            return {
                rowLayoutWrites:
                    body.rowLayoutWrites +
                    regions.reduce((sum, region) => sum + region.rowLayoutWrites, 0),
                cellLayoutWrites:
                    body.cellLayoutWrites +
                    regions.reduce((sum, region) => sum + region.cellLayoutWrites, 0),
                cellContentWrites:
                    body.cellContentWrites +
                    regions.reduce((sum, region) => sum + region.cellContentWrites, 0),
                errors: [...body.errors, ...regions.flatMap((region) => region.errors)],
            };
        });
        const headerStats = services.headers.render(
            columnRange,
            services.state.getCommittedState().sort,
            {
                start: services.dom.headerStartRow,
                end: services.dom.headerEndRow,
                centerCanvasWidth: services.surfaces.getGeometry().centerCanvasWidth,
                groupLabels,
            },
            services.getCheckboxColumnId() !== null
                ? {
                      colId: services.getCheckboxColumnId(),
                      summary: services.commands.getRowSelectionSummary(),
                  }
                : undefined,
        );
        services.menu?.afterRender();
        services.bodyMenu?.afterRender();
        for (const module of services.modules) module.afterRender?.();
        services.dom.gridRoot.setAttribute(
            'role',
            services.commands.getHierarchyView() ||
                (pivot && pivot.kernel.config.rowGroupColumns.length)
                ? 'treegrid'
                : 'grid',
        );
        services.dom.gridRoot.setAttribute(
            'aria-rowcount',
            String(
                isAsyncRowModel(rowModel) && rowModel.getRowCountState().kind === 'estimated'
                    ? -1
                    : rowCount +
                          services.headerRowCount +
                          (pins?.top.rows.length ?? 0) +
                          (pins?.bottom.rows.length ?? 0),
            ),
        );
        services.dom.gridRoot.setAttribute(
            'aria-colcount',
            String(
                layout.start.columns.length +
                    layout.center.columns.length +
                    layout.end.columns.length,
            ),
        );

        const position = services.focus.ownsNavigationFocus()
            ? services.commands.getFocusPosition()
            : null;
        const focusTarget = position ? services.getBoundFocusTarget(position) : null;
        const visiblePosition = focusTarget ? position : null;
        services.rows.paintFocus(visiblePosition, versions.focusVersion, focusTarget);
        if (pins) services.paintPinnedFocus?.(visiblePosition, versions.focusVersion);
        services.headers.paintFocus(visiblePosition, versions.focusVersion);
        services.focus.afterBind();
        services.edit?.afterBind();
        services.selection?.paintFillHandle();
        this.rowRange = rowRange;
        this.columnRange = columnRange;
        this.verticalScroll = verticalScroll;
        this.writes.canvasHeight = canvasHeightWrite ? 1 : 0;
        this.writes.headerOffset = headerOffsetWrite;
        this.writes.headerBindings = headerStats.bindingWrites;
        return rowStats;
    }

    getRowRange(): Readonly<IndexRange> {
        return this.rowRange;
    }
    getColumnRange(): Readonly<IndexRange> {
        return this.columnRange;
    }
    getVerticalScroll(): Readonly<VerticalScrollState> {
        if (!this.verticalScroll) throw new Error('Grid frame has not been bound');
        return this.verticalScroll;
    }
    getWrites(): Readonly<{ canvasHeight: number; headerOffset: number; headerBindings: number }> {
        return this.writes;
    }

    destroy(): void {
        this.services = null;
        this.verticalScroll = null;
        this.rowRange = { first: 0, last: -1 };
        this.columnRange = { first: 0, last: -1 };
        this.reportedHeaderOffsetWrites = 0;
        this.writes.canvasHeight = 0;
        this.writes.headerOffset = 0;
        this.writes.headerBindings = 0;
    }

    private assertActive(): Readonly<RenderServices<T>> {
        if (!this.services) throw new Error('Cannot use a destroyed grid render pipeline');
        return this.services;
    }
}
