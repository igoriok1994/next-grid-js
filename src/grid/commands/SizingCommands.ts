import type { Grid } from '../Grid';
import type { GridDensity } from '../../types';
import type { RowHeightBounds } from '../../types/layout';
import { assertPositiveNumber, resolveRowHeight } from '../RowHeightResolution.ts';
import { readRowHeightToken } from '../../rendering/RowHeightToken.ts';

type GridOwner<T extends object> = Grid<T>;

/** One size change: the values a setter passes, and whether the size tokens are read again. */
export interface SizingChange {
    readonly rowHeight?: number | null;
    readonly headerRowHeight?: number | null;
    readonly density?: GridDensity;
    /** Reads the row height token again although no stored value changed. */
    readonly reread: boolean;
}

/** The sizes a grid starts with, after its options were validated. */
export interface InitialSizing {
    readonly explicitRowHeight: number | null;
    readonly headerRowHeight: number | null;
    readonly density: GridDensity;
    readonly rowHeight: number;
    readonly bounds: Readonly<Required<RowHeightBounds>>;
}

/** Narrow grid state and operations used by SizingCommands; the grid remains their owner. */
export interface SizingCommandsHost<T extends object> {
    readonly api: GridOwner<T>;
    readonly assertActive: GridOwner<T>['assertActive'];
    readonly columnModel: GridOwner<T>['columnModel'];
    readonly commandPipeline: GridOwner<T>['commandPipeline'];
    readonly container: GridOwner<T>['container'];
    readonly dom: GridOwner<T>['dom'];
    readonly frameCoordinator: GridOwner<T>['frameCoordinator'];
    readonly presentation: GridOwner<T>['presentation'];
    readonly rowHeightController: GridOwner<T>['rowHeightController'];
    readonly rowRenderer: GridOwner<T>['rowRenderer'];
    readonly scheduleRender: GridOwner<T>['scheduleRender'];
    readonly stateModel: GridOwner<T>['stateModel'];
    readonly surfaceCoordinator: GridOwner<T>['surfaceCoordinator'];
    readonly viewportModel: GridOwner<T>['viewportModel'];
}

/** The row at the top of the viewport and how far into it the top edge is, as a fraction. */
interface TopRowAnchor {
    readonly index: number;
    readonly fraction: number;
}

/**
 * Body row height, header row height and density of a live grid. Every change runs through
 * `apply`: the CSS side first, then the body row height resolved as at construction, then the
 * holders of that height, keeping the top row in place.
 */
export class SizingCommands<T extends object> {
    private readonly host: SizingCommandsHost<T>;
    private readonly bounds: Readonly<Required<RowHeightBounds>>;
    private explicitRowHeight: number | null;
    private headerRowHeight: number | null;
    private density: GridDensity;
    private rowHeight: number;

    constructor(host: SizingCommandsHost<T>, initial: Readonly<InitialSizing>) {
        this.host = host;
        this.bounds = initial.bounds;
        this.explicitRowHeight = initial.explicitRowHeight;
        this.headerRowHeight = initial.headerRowHeight;
        this.density = initial.density;
        this.rowHeight = initial.rowHeight;
    }

    /** The resolved body row height in use. */
    getRowHeight(): number {
        return this.rowHeight;
    }

    /** The explicit header row height; null while the stylesheets decide. */
    getHeaderRowHeight(): number | null {
        return this.headerRowHeight;
    }

    getDensity(): GridDensity {
        return this.density;
    }

    apply(change: Readonly<SizingChange>): void {
        this.host.assertActive();
        this.host.commandPipeline.assertCanMutate();
        const setsRow = 'rowHeight' in change;
        const setsHeader = 'headerRowHeight' in change;
        const setsDensity = 'density' in change;
        if (setsRow && change.rowHeight !== null)
            assertPositiveNumber(change.rowHeight as number, 'rowHeight');
        if (
            setsHeader &&
            change.headerRowHeight !== null &&
            (typeof change.headerRowHeight !== 'number' ||
                !Number.isFinite(change.headerRowHeight) ||
                change.headerRowHeight <= 0)
        )
            throw new Error('Grid headerRowHeight must be a positive finite number');
        if (setsDensity && change.density !== 'default' && change.density !== 'compact')
            throw new Error('Grid density must be default or compact');

        const explicit = setsRow ? (change.rowHeight as number | null) : this.explicitRowHeight;
        const header = setsHeader
            ? (change.headerRowHeight as number | null)
            : this.headerRowHeight;
        const density = setsDensity ? change.density! : this.density;
        const densityChanged = density !== this.density;
        const headerChanged = header !== this.headerRowHeight;
        const explicitChanged = explicit !== this.explicitRowHeight;
        if (!densityChanged && !headerChanged && !explicitChanged && !change.reread) return;

        this.explicitRowHeight = explicit;
        this.headerRowHeight = header;
        this.density = density;
        const container = this.host.dom.gridContainer;
        if (densityChanged)
            container.classList.toggle('next-grid-density-compact', density === 'compact');
        // Removing the property, not emptying it, lets the token or the density rule win again.
        if (headerChanged) {
            if (header === null) container.style.removeProperty('--next-grid-header-row-height');
            else container.style.setProperty('--next-grid-header-row-height', `${header}px`);
        }
        const height = resolveRowHeight({
            explicit,
            token:
                explicit === null
                    ? readRowHeightToken(this.host.container, density, this.host.api.getTheme())
                    : null,
            density,
            bounds: this.bounds,
        });
        // Header, density padding and colors are measured from the DOM in the next frame.
        const cssChanged = densityChanged || headerChanged || change.reread;
        // Grids with variable, full-width or detail rows keep the height they were built with.
        if (height === this.rowHeight || this.host.rowHeightController) {
            if (cssChanged) this.host.scheduleRender();
            return;
        }

        const pivot = this.host.commandPipeline.getPivotView() !== null;
        const anchor = pivot ? null : this.captureTopRow();
        this.applyBodyRowHeight(height);
        if (pivot) {
            this.host.scheduleRender();
            return;
        }
        this.present();
        if (anchor) this.restoreTopRow(anchor);
    }

    /** The single place that gives every holder of the body row height its new value. */
    applyBodyRowHeight(height: number): void {
        // The renderer checks the height most strictly, so it takes it before the other holders.
        this.host.rowRenderer.setRowHeight(height);
        this.host.viewportModel.setRowHeight(height);
        this.rowHeight = height;
        // The stylesheets size rows from this property, so it always shows the height in use.
        this.host.dom.gridContainer.style.setProperty('--next-grid-row-height', `${height}px`);
    }

    private captureTopRow(): TopRowAnchor | null {
        const rowCount = this.host.commandPipeline.getDisplayedRowCount();
        if (rowCount === 0) return null;
        this.host.surfaceCoordinator.captureOffsets();
        this.host.viewportModel.update(this.host.surfaceCoordinator.getViewportSnapshot());
        const geometry = this.host.viewportModel.getRowGeometry(rowCount);
        const top = this.host.viewportModel.getVerticalScrollState(
            rowCount,
            geometry,
        ).logicalScrollTop;
        const slot = geometry.slotAt(top) ?? geometry.slotCount - 1;
        const height = geometry.heightOf(slot);
        return {
            index: geometry.dataRankOf(slot),
            fraction: height > 0 ? (top - geometry.offsetOf(slot)) / height : 0,
        };
    }

    private restoreTopRow(anchor: TopRowAnchor): void {
        const rowCount = this.host.commandPipeline.getDisplayedRowCount();
        if (rowCount === 0) return;
        this.host.surfaceCoordinator.captureOffsets();
        const snapshot = this.host.surfaceCoordinator.getViewportSnapshot();
        this.host.viewportModel.update(snapshot);
        const logical = (anchor.index + anchor.fraction) * this.rowHeight;
        const physical = this.host.viewportModel.getPhysicalScrollTop(logical, rowCount);
        if (physical !== snapshot.scrollTop)
            this.host.surfaceCoordinator.writeOffsets(snapshot.scrollLeft, physical);
        this.host.viewportModel.update(this.host.surfaceCoordinator.getViewportSnapshot());
    }

    /** Measures the presentation again: the canvas height follows the new row height. */
    private present(): void {
        const pipeline = this.host.commandPipeline;
        const rows = pipeline.getRowModel();
        const counts = pipeline.getHierarchyCounts();
        this.host.presentation.invalidate();
        const commit = pipeline.runValueProcessing(() =>
            this.host.frameCoordinator.preparePresentation({
                state: this.host.stateModel.getCommittedState(),
                layout: this.host.columnModel.getLayoutSnapshot(),
                rowCount: counts?.pageNodes ?? rows.getDisplayedRowCount(),
                totalRowCount: counts?.visibleNodes ?? rows.getTotalRowCount(),
                sourceRowCount: counts ? counts.sourceRows : rows.getSourceRowCount(),
                eligibleRowCount: counts?.eligibleRows,
            }),
        );
        try {
            commit();
        } catch (error) {
            this.host.frameCoordinator.handlePresentationFailure(error, 'api');
            throw error;
        } finally {
            this.host.scheduleRender();
        }
    }
}
