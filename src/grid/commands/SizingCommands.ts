import type { Grid } from '../Grid';
import type { GridDensity, GridTheme } from '../../types';
import type { RowHeightBounds } from '../../types/layout';
import {
    assertPositiveNumber,
    assertRowHeightInBounds,
    defaultFullWidthHeight,
    resolveRowHeight,
} from '../RowHeightResolution.ts';
import { readRowHeightToken } from '../../rendering/RowHeightToken.ts';
import { UniformRowGeometry, type RowGeometry } from '../../rendering/RowGeometry.ts';
import type { PivotResultView } from '../../data/pivot/PivotResultView';
import { isRemoteRowModel } from '../../model/AsyncRowModel.ts';

type GridOwner<T extends object> = Grid<T>;

/** The strictest holder limit: the row renderer keeps offsets within safe integer precision. */
function assertHolderLimits(height: number): void {
    if (height > Number.MAX_SAFE_INTEGER)
        throw new Error('Row height must be positive, finite and within safe numeric precision');
}

/** One size change: the values a setter passes, and whether the size tokens are read again. */
export interface SizingChange {
    readonly rowHeight?: number | null;
    readonly headerRowHeight?: number | null;
    readonly density?: GridDensity;
    readonly theme?: GridTheme;
    /** Reads the row height token again although no stored value changed. */
    readonly reread: boolean;
}

/** The row features whose heights the constructor checks against `rowHeightBounds`. */
export interface HeightFeatures {
    readonly variable: boolean;
    readonly fullWidth: boolean;
    /** The application's full-width estimate; without one it follows the body row height. */
    readonly fullWidthEstimate: number | undefined;
    readonly detailHeight: number | null;
}

/** The sizes a grid starts with, after its options were validated. */
export interface InitialSizing {
    readonly explicitRowHeight: number | null;
    readonly headerRowHeight: number | null;
    readonly density: GridDensity;
    readonly theme: GridTheme;
    readonly rowHeight: number;
    readonly bounds: Readonly<Required<RowHeightBounds>>;
    /** Null on a grid without variable heights, full-width rows or detail. */
    readonly features: Readonly<HeightFeatures> | null;
}

/** Narrow grid state and operations used by SizingCommands; the grid remains their owner. */
export interface SizingCommandsHost<T extends object> {
    readonly assertActive: GridOwner<T>['assertActive'];
    readonly columnModel: GridOwner<T>['columnModel'];
    readonly commandPipeline: GridOwner<T>['commandPipeline'];
    readonly container: GridOwner<T>['container'];
    readonly dom: GridOwner<T>['dom'];
    readonly frameCoordinator: GridOwner<T>['frameCoordinator'];
    readonly pinnedRowsRenderer: GridOwner<T>['pinnedRowsRenderer'];
    readonly presentation: GridOwner<T>['presentation'];
    readonly resetRowHeights: GridOwner<T>['resetRowHeights'];
    readonly rowHeightController: GridOwner<T>['rowHeightController'];
    readonly rowRenderer: GridOwner<T>['rowRenderer'];
    rowHeightResetVersion: GridOwner<T>['rowHeightResetVersion'];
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
    private readonly features: Readonly<HeightFeatures> | null;
    private explicitRowHeight: number | null;
    private headerRowHeight: number | null;
    private density: GridDensity;
    private theme: GridTheme;
    private rowHeight: number;
    /**
     * The stored values changed while the grid was busy, or an explicit height while the
     * container was detached; the next frame in which the grid is free and connected lays out.
     */
    private layoutPending = false;
    /** The token could not be read from a detached container; read on the first connected frame. */
    private tokenPending = false;
    private schemeQuery: MediaQueryList | null = null;
    /** The pivot view of a change in progress and the height it had; a failed change returns to it. */
    private pivotBefore: Readonly<{
        view: PivotResultView;
        height: number;
        geometry: RowGeometry;
    }> | null = null;
    /**
     * The reset version and top row before a height reset in progress. A change that fails
     * after the reset was accepted reads the heights again with the height the grid returns to.
     */
    private resetBefore: Readonly<{ version: number; anchor: TopRowAnchor | null }> | null = null;
    /** The stored values of the last completed layout; a failed layout returns to them. */
    private settled: Readonly<{
        explicit: number | null;
        header: number | null;
        density: GridDensity;
        theme: GridTheme;
    }>;

    constructor(host: SizingCommandsHost<T>, initial: Readonly<InitialSizing>) {
        this.host = host;
        this.bounds = initial.bounds;
        this.features = initial.features;
        this.explicitRowHeight = initial.explicitRowHeight;
        this.headerRowHeight = initial.headerRowHeight;
        this.density = initial.density;
        this.theme = initial.theme;
        this.rowHeight = initial.rowHeight;
        this.settled = this.captureSettings();
        this.applyThemeClass(this.theme);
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

    getTheme(): GridTheme {
        return this.theme;
    }

    /** Whether stored values wait for a frame in which the grid is free and connected. */
    isPending(): boolean {
        return this.layoutPending || this.tokenPending;
    }

    apply(change: Readonly<SizingChange>): void {
        this.host.assertActive();
        const setsRow = 'rowHeight' in change;
        const setsHeader = 'headerRowHeight' in change;
        const setsDensity = 'density' in change;
        if (setsRow && change.rowHeight !== null) {
            assertPositiveNumber(change.rowHeight as number, 'rowHeight');
            // Checked before anything changes, so a rejected value leaves the grid as it was.
            assertHolderLimits(change.rowHeight as number);
            this.assertInBounds(change.rowHeight as number);
        }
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
        const theme = change.theme ?? this.theme;
        const densityChanged = density !== this.density;
        const headerChanged = header !== this.headerRowHeight;
        const themeChanged = theme !== this.theme;
        const explicitChanged = explicit !== this.explicitRowHeight;
        const cssChanged = densityChanged || headerChanged || themeChanged;
        if (!cssChanged && !explicitChanged && !change.reread) return;

        this.explicitRowHeight = explicit;
        this.headerRowHeight = header;
        this.density = density;
        if (densityChanged) this.applyDensityClass(density);
        if (headerChanged) this.applyHeaderProperty(header);
        if (themeChanged) this.updateTheme(theme);
        // A header row is measured from the DOM in the next frame. Only density, theme, an
        // explicit height or a refresh read the body row height again, so a header-only change
        // neither reads the body token nor resets the body rows.
        if (!densityChanged && !themeChanged && !explicitChanged && !change.reread) {
            this.settled = { ...this.settled, header };
            this.host.scheduleRender();
            return;
        }
        // A busy grid (an event dispatch, a menu provider, a server pivot restore) cannot lay out
        // now; the stored values above are the pending change, so the newest call wins and the
        // next frame in which the grid is free lays out once.
        if (!this.host.commandPipeline.isMutationAllowed()) {
            this.layoutPending = true;
            this.host.scheduleRender();
            return;
        }
        // Header, density padding and colors are measured from the DOM in the next frame.
        this.layout(cssChanged || change.reread);
    }

    /**
     * Runs at the start of a frame: lays out a change deferred while the grid was busy, or reads
     * the token a detached container could not give once the container is connected again.
     * Returns whether a callback deferred another change during this layout.
     */
    flushPending(): boolean {
        if (!this.layoutPending && !this.tokenPending) return false;
        if (!this.host.container.isConnected || !this.host.commandPipeline.isMutationAllowed())
            return false;
        this.layout(false);
        return this.layoutPending;
    }

    /** Subscribes to the system colour scheme while the theme is `auto`, and only then. */
    followTheme(theme: GridTheme): void {
        if (theme !== 'auto') {
            this.schemeQuery?.removeEventListener('change', this.onSchemeChange);
            this.schemeQuery = null;
            return;
        }
        if (this.schemeQuery) return;
        const view = this.host.container.ownerDocument.defaultView;
        if (!view || typeof view.matchMedia !== 'function') return;
        this.schemeQuery = view.matchMedia('(prefers-color-scheme: dark)');
        this.schemeQuery.addEventListener('change', this.onSchemeChange);
    }

    destroy(): void {
        this.followTheme('light');
        this.layoutPending = false;
        this.tokenPending = false;
    }

    /** A theme from `createGridTheme` can give the light and dark schemes different heights. */
    private readonly onSchemeChange = (): void => {
        this.apply({ reread: true });
    };

    /** Resolves the body row height from the stored values and gives it to every holder. */
    private layout(cssChanged: boolean): void {
        const settings = this.captureSettings();
        const { explicit, density, theme } = settings;
        // A detached container has neither computed styles for the token nor a size to measure
        // the presentation with: the height in use stays until the container is connected again.
        if (!this.host.container.isConnected) {
            if (explicit === null) this.tokenPending = true;
            else this.layoutPending = true;
            // A container connected again before this frame gets no resize notification.
            this.host.scheduleRender();
            return;
        }
        this.layoutPending = false;
        this.tokenPending = false;
        const previous = this.rowHeight;
        try {
            const token =
                explicit === null ? readRowHeightToken(this.host.container, density, theme) : null;
            const height = resolveRowHeight({
                explicit,
                token,
                density,
                bounds: this.bounds,
            });
            assertHolderLimits(height);
            // A density default outside the bounds leaves the current height in use.
            if (height === previous || (explicit === null && !this.isInBounds(height))) {
                if (cssChanged) this.host.scheduleRender();
            } else {
                this.relayout(height);
                this.pivotBefore = null;
                this.resetBefore = null;
            }
        } catch (error) {
            this.rollBack(previous, settings);
            throw error;
        }
        // A height callback may have changed the pending settings while this layout ran.
        this.settled = settings;
    }

    /** Gives the holders the new height and lays the rows out again. */
    private relayout(height: number): void {
        const pivot = this.host.commandPipeline.getPivotView();
        if (pivot) {
            this.pivotBefore = {
                view: pivot,
                height: pivot.getRowHeight(),
                geometry: pivot.getRowGeometry(),
            };
            this.applyBodyRowHeight(height);
            this.presentPivot(pivot, height);
            return;
        }
        const anchor = this.captureTopRow();
        this.applyBodyRowHeight(height);
        if (this.host.rowHeightController) {
            // Re-reads every height: rows without their own height take the new one, measured
            // rows are measured again, and the height controller keeps the top row by its key.
            // That keeps the pixel offset into the row, which a shorter row may not have.
            this.resetBefore = { version: this.host.rowHeightResetVersion, anchor };
            this.host.resetRowHeights();
        } else this.present();
        if (anchor) this.restoreTopRow(anchor);
    }

    /**
     * Rebuilds the geometry of the current pivot result with the new height. The presentation
     * keeps the top row through its pivot anchor, captured on the geometry in use before the
     * prepared one is accepted. The suspended source takes the height when it is restored.
     */
    private presentPivot(view: PivotResultView, height: number): void {
        const pipeline = this.host.commandPipeline;
        const revision = view.getRowGeometry().revision + 1;
        const geometry =
            pipeline.preparePivotRowGeometry(view, revision) ??
            new UniformRowGeometry(view.getCounts().pageRows, height, revision);
        const counts = view.getCounts();
        const commit = pipeline.runValueProcessing(() =>
            this.host.frameCoordinator.preparePresentation(
                {
                    state: this.host.stateModel.getCommittedState(),
                    layout: this.host.columnModel.getLayoutSnapshot(),
                    rowCount: counts.pageRows,
                    totalRowCount: counts.bodyRows,
                    sourceRowCount: counts.sourceRows,
                    eligibleRowCount: view.getEligibleRowCountForOverlay(),
                    pivotView: view,
                },
                {
                    geometry,
                    accept: (): void => {
                        view.setRowHeight(height);
                        view.setPreparedGeometry(geometry);
                    },
                    commit: (): void => {},
                },
            ),
        );
        // A frame blocked by an earlier failure sees a new invalidation key and tries again.
        this.host.rowHeightResetVersion++;
        try {
            commit();
            pipeline.reconcilePinnedRegionFocus();
        } catch (error) {
            this.host.frameCoordinator.handlePresentationFailure(error, 'api');
            throw error;
        } finally {
            this.host.scheduleRender();
        }
    }

    private captureSettings(): typeof this.settled {
        return {
            explicit: this.explicitRowHeight,
            header: this.headerRowHeight,
            density: this.density,
            theme: this.theme,
        };
    }

    /** Restores the last completed layout while retaining changes queued by a callback. */
    private rollBack(height: number, attempted: typeof this.settled): void {
        const settled = this.settled;
        const pivot = this.pivotBefore;
        const reset = this.resetBefore;
        this.pivotBefore = null;
        this.resetBefore = null;
        if (this.rowHeight !== height) this.applyBodyRowHeight(height);
        if (
            reset &&
            this.host.rowHeightController &&
            this.host.rowHeightResetVersion !== reset.version
        ) {
            // The heights of the new size were accepted before the failure: they are read again
            // with the height the holders have now, so the rows, the token and getRowHeight agree.
            try {
                this.host.resetRowHeights();
                if (reset.anchor) this.restoreTopRow(reset.anchor);
            } catch {
                // The failure already scheduled a repair frame; a later change reads them again.
            }
        }
        if (
            pivot &&
            pivot.view.getRowHeight() !== pivot.height &&
            this.host.commandPipeline.getPivotView() === pivot.view
        ) {
            // The new geometry was accepted before the failure: the view is laid out again with
            // the height it had, now that the holders have it, and its anchor keeps the top row.
            try {
                this.presentPivot(pivot.view, pivot.height);
            } catch {
                // The failure already scheduled a repair frame; it presents this geometry.
                pivot.view.setRowHeight(pivot.height);
                pivot.view.setPreparedGeometry(pivot.geometry);
            }
        }
        if (this.density === attempted.density && this.density !== settled.density) {
            this.density = settled.density;
            this.applyDensityClass(this.density);
        }
        if (this.headerRowHeight === attempted.header && this.headerRowHeight !== settled.header) {
            this.headerRowHeight = settled.header;
            this.applyHeaderProperty(this.headerRowHeight);
        }
        if (this.theme === attempted.theme && this.theme !== settled.theme)
            this.updateTheme(settled.theme);
        if (this.explicitRowHeight === attempted.explicit)
            this.explicitRowHeight = settled.explicit;
        this.host.scheduleRender();
    }

    private updateTheme(theme: GridTheme): void {
        this.theme = theme;
        this.applyThemeClass(theme);
        this.followTheme(theme);
    }

    private applyThemeClass(theme: GridTheme): void {
        const classes = this.host.dom.gridContainer.classList;
        classes.toggle('next-grid-theme-light', theme === 'light');
        classes.toggle('next-grid-theme-dark', theme === 'dark');
    }

    private applyDensityClass(density: GridDensity): void {
        this.host.dom.gridContainer.classList.toggle(
            'next-grid-density-compact',
            density === 'compact',
        );
    }

    /** Removing the property, not emptying it, lets the token or the density rule win again. */
    private applyHeaderProperty(header: number | null): void {
        const style = this.host.dom.gridContainer.style;
        if (header === null) style.removeProperty('--next-grid-header-row-height');
        else style.setProperty('--next-grid-header-row-height', `${header}px`);
    }

    /** The single place that gives every holder of the body row height its new value. */
    applyBodyRowHeight(height: number): void {
        // The renderer checks the height most strictly, so it takes it before the other holders.
        this.host.rowRenderer.setRowHeight(height);
        this.host.viewportModel.setRowHeight(height);
        this.host.pinnedRowsRenderer?.setRowHeight(height);
        this.rowHeight = height;
        // Height controllers read the height through a getter; the pipeline keeps its own copy
        // for pinned rows, pivot results and the client hierarchy's height input, and gives it
        // to the pinned rows controller, whose next prepared candidate rebuilds its geometry.
        this.host.commandPipeline.setRowHeightEstimate(
            height,
            defaultFullWidthHeight(height, this.features?.fullWidthEstimate),
        );
        // A server hierarchy keeps its loaded blocks: its unloaded rows and rows without their
        // own height take the new estimate, and so do the hierarchies it builds later.
        const rows = this.host.commandPipeline.getRowModel();
        if (isRemoteRowModel(rows)) rows.setRowHeightEstimate(height);
        // The stylesheets size rows from this property, so it always shows the height in use.
        this.host.dom.gridContainer.style.setProperty('--next-grid-row-height', `${height}px`);
    }

    /** The constructor's bounds check, for grids whose features depend on the row height. */
    private assertInBounds(height: number): void {
        const features = this.features;
        if (!features) return;
        assertRowHeightInBounds(
            height,
            {
                variable: features.variable,
                fullWidth: features.fullWidth,
                fullWidthHeight: defaultFullWidthHeight(height, features.fullWidthEstimate),
                detailHeight: features.detailHeight,
            },
            this.bounds,
        );
    }

    private isInBounds(height: number): boolean {
        try {
            this.assertInBounds(height);
            return true;
        } catch {
            return false;
        }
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
        const index = geometry.dataRankOf(slot);
        // The extra pixels of a detail belong to its master's rank, not to the row's slot.
        if (geometry.slotOfDataRank(index) !== slot) return null;
        const height = geometry.heightOf(slot);
        return {
            index,
            fraction: height > 0 ? (top - geometry.offsetOf(slot)) / height : 0,
        };
    }

    /**
     * Scrolls the anchored row back to the top at the same fraction of its new height. The
     * offset stays at least a pixel short of the row's end, so the browser's rounding of the
     * native scroll position cannot move the next row to the top.
     */
    private restoreTopRow(anchor: TopRowAnchor): void {
        const rowCount = this.host.commandPipeline.getDisplayedRowCount();
        if (rowCount === 0 || anchor.index >= rowCount) return;
        this.host.surfaceCoordinator.captureOffsets();
        const snapshot = this.host.surfaceCoordinator.getViewportSnapshot();
        this.host.viewportModel.update(snapshot);
        const geometry = this.host.viewportModel.getRowGeometry(rowCount);
        const slot = geometry.slotOfDataRank(anchor.index);
        if (slot === undefined) return;
        const start = geometry.offsetOf(slot);
        const height = geometry.heightOf(slot);
        const viewport = this.host.viewportModel;
        const logical = start + Math.min(anchor.fraction * height, Math.max(0, height - 1));
        let physical = viewport.getPhysicalScrollTop(logical, rowCount);
        const first = viewport.getPhysicalScrollTop(start, rowCount);
        if (viewport.getPhysicalScrollTop(start + height, rowCount) - first !== height) {
            // On a canvas scaled to the browser's limit one native pixel spans several logical
            // ones, and the browser rounds the native position. A whole native pixel whose
            // logical position is still a pixel short of the row's end keeps the row on top.
            const low = Math.ceil(first);
            const high = Math.floor(viewport.getPhysicalScrollTop(start + height - 1, rowCount));
            if (low <= high) physical = Math.min(Math.max(Math.floor(physical), low), high);
        }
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
