import { DEFAULT_GRID_TEXT, type GridText } from '../locale/GridText.ts';
import type { GridDom, PinnedRowsDom } from './DomBuilder';
import { DomBuilder } from './DomBuilder';
import { RowPool } from './RowPool';
import type { CellSlot } from './RowPool';
import { RowRenderer, type RowRenderResult } from './RowRenderer';
import type { CellRendererContext } from './CellRendererLifecycle';
import type { ColumnModel } from '../model/ColumnModel';
import type { ValueService } from '../model/ValueService';
import type { RenderableRowModel } from '../model/RowModel';
import type { IndexRange } from '../types/diagnostics';
import type { PinnedRowRegion } from '../types/layout';
import type { RowGeometry } from './RowGeometry';
import type { PinnedDisplayRow, PinnedRowsRenderContext } from './PinnedRowsRenderContext';
import { pinnedRowsWindow, isPinnedRowReachable } from './PinnedRowsWindow';
import { cellPoolCapacity } from './LayoutCapacity';
import type { SurfaceCoordinator } from './SurfaceCoordinator';

export interface PinnedRegionFrame<T extends object> extends PinnedRowsRenderContext<T> {
    readonly geometry: RowGeometry;
    readonly dataVersion: number;
    readonly clipHeight: number;
}

export interface PinnedRowsFrameContext<T extends object> {
    readonly top: Readonly<PinnedRegionFrame<T>>;
    readonly bottom: Readonly<PinnedRegionFrame<T>>;
    readonly columns: Readonly<IndexRange>;
    readonly overscan: number;
}

/** Private bounded row adapter, not a source model or public source namespace. */
class RegionRowsModel<T extends object> implements RenderableRowModel<T> {
    rows: readonly PinnedDisplayRow<T>[] = [];
    version = 0;
    getSourceRowCount(): number {
        return 0;
    }
    getDisplayedRowCount(): number {
        return this.rows.length;
    }
    getTotalRowCount(): number {
        return this.rows.length;
    }
    getSourceIndex(): undefined {
        return undefined;
    }
    getRow(rank: number): T | undefined {
        const row = this.rows[rank];
        return row?.kind === 'supplied' ? row.data : undefined;
    }
    getDataVersion(): number {
        return this.version;
    }
    getMappingVersion(): number {
        return this.version;
    }
}

interface RegionRenderer<T extends object> {
    readonly dom: PinnedRowsDom;
    readonly pool: RowPool;
    readonly renderer: RowRenderer<T>;
    readonly model: RegionRowsModel<T>;
    frame?: Readonly<PinnedRegionFrame<T>>;
}

/** Only owns optional pools; every cell uses the existing row renderer and coordinator. */
export class GridPinnedRowsRenderer<T extends object> {
    private readonly regions: Partial<Record<PinnedRowRegion, RegionRenderer<T>>> = {};
    private dom: GridDom | null;
    private readonly columns: ColumnModel<T>;
    private readonly values: ValueService<T>;
    private readonly coordinator: SurfaceCoordinator;
    private readonly context: CellRendererContext<T>;
    private rowHeight: number;

    private readonly text: GridText;

    constructor(
        dom: GridDom,
        columns: ColumnModel<T>,
        values: ValueService<T>,
        coordinator: SurfaceCoordinator,
        context: CellRendererContext<T>,
        rowHeight: number,
        text: GridText = DEFAULT_GRID_TEXT,
    ) {
        this.text = text;
        this.dom = dom;
        this.columns = columns;
        this.values = values;
        this.coordinator = coordinator;
        this.context = context;
        this.rowHeight = rowHeight;
    }

    /** Rows are placed by the snapshot geometry; this is the uniform height of new regions. */
    setRowHeight(height: number): void {
        for (const region of Object.values(this.regions)) region?.renderer.setRowHeight(height);
        this.rowHeight = height;
    }

    assertCapacity(frame: Readonly<PinnedRowsFrameContext<T>>): void {
        const cells = cellPoolCapacity(
            this.columns.getLayoutSnapshot(),
            this.coordinator.getGeometry().centerWidth,
            frame.overscan,
        );
        for (const region of ['top', 'bottom'] as const) {
            if (!frame[region].rows.length && !this.regions[region]) continue;
            if (frame[region].rows.length > 100)
                throw new Error('Pinned region exceeds 100 entries');
            const range = pinnedRowsWindow(frame[region].geometry, frame[region].clipHeight);
            (
                this.regions[region]?.pool ?? new RowPool(false, false, true, true)
            ).assertCanEnsureCapacity(range.last + 1, cells);
        }
    }

    commitClips(
        regions: Readonly<
            Record<PinnedRowRegion, Readonly<{ rowCount: number; clipHeight: number }>>
        >,
    ): void {
        if (!this.dom) throw new Error('Pinned rows renderer is destroyed');
        for (const region of ['top', 'bottom'] as const) {
            const { rowCount, clipHeight } = regions[region];
            if (
                !Number.isSafeInteger(rowCount) ||
                rowCount < 0 ||
                rowCount > 100 ||
                !Number.isFinite(clipHeight) ||
                clipHeight < 0
            )
                throw new Error('Invalid pinned region layout');
            const owned = rowCount ? this.ensureRegion(region) : this.regions[region];
            if (!owned) continue;
            const height = `${clipHeight}px`;
            if (owned.dom.wrapper.style.height !== height) owned.dom.wrapper.style.height = height;
            owned.dom.wrapper.hidden = clipHeight <= 0;
        }
    }

    private ensureRegion(region: PinnedRowRegion): RegionRenderer<T> {
        const previous = this.regions[region];
        if (previous) return previous;
        if (!this.dom) throw new Error('Pinned rows renderer is destroyed');
        const dom = DomBuilder.buildPinnedRows(this.dom, region);
        const pool = new RowPool(false, false, true, true);
        const owned = (this.regions[region] = {
            dom,
            pool,
            model: new RegionRowsModel<T>(),
            renderer: new RowRenderer(
                pool,
                this.columns,
                this.values,
                dom.centerContent,
                this.rowHeight,
                1,
                dom.wrapper,
                this.context,
                undefined,
                undefined,
                true,
                this.text,
            ),
        });
        const surfaces: PinnedRowsDom[] = [];
        for (const item of Object.values(this.regions)) if (item) surfaces.push(item.dom);
        this.coordinator.setPinnedRows(surfaces);
        return owned;
    }

    render(frame: Readonly<PinnedRowsFrameContext<T>>): readonly Readonly<RowRenderResult>[] {
        if (!this.dom) throw new Error('Pinned rows renderer is destroyed');
        this.assertCapacity(frame);
        const results: Readonly<RowRenderResult>[] = [];
        const layout = this.columns.getLayoutSnapshot();
        const cells = cellPoolCapacity(
            layout,
            this.coordinator.getGeometry().centerWidth,
            frame.overscan,
        );
        for (const region of ['top', 'bottom'] as const) {
            const snapshot = frame[region];
            let owned = this.regions[region];
            if (!owned && !snapshot.rows.length) continue;
            if (owned && !snapshot.rows.length) {
                results.push({
                    rowLayoutWrites: 0,
                    cellLayoutWrites: 0,
                    cellContentWrites: 0,
                    errors: owned.renderer.destroy(),
                });
                owned.model.rows = [];
                owned.frame = undefined;
                owned.pool.destroy();
                owned.dom.wrapper.remove();
                delete this.regions[region];
                this.coordinator.setPinnedRows(
                    Object.values(this.regions)
                        .filter(Boolean)
                        .map((item) => item!.dom),
                );
                continue;
            }
            if (!owned) owned = this.ensureRegion(region);
            owned.frame = snapshot;
            owned.model.rows = snapshot.rows;
            owned.model.version = snapshot.dataVersion;
            const height = `${snapshot.clipHeight}px`;
            if (owned.dom.wrapper.style.height !== height) owned.dom.wrapper.style.height = height;
            if (owned.dom.wrapper.hidden !== snapshot.clipHeight <= 0)
                owned.dom.wrapper.hidden = snapshot.clipHeight <= 0;
            const range =
                layout.start.columns.length +
                    layout.center.columns.length +
                    layout.end.columns.length >
                0
                    ? pinnedRowsWindow(snapshot.geometry, snapshot.clipHeight)
                    : { first: 0, last: -1 };
            owned.pool.ensureCapacity(owned.dom.centerContent, range.last + 1, cells, {
                start: owned.dom.startContent,
                end: owned.dom.endContent,
            });
            results.push(
                owned.renderer.render(
                    owned.model,
                    range,
                    frame.columns,
                    { logicalScrollTop: 0, physicalScrollTop: 0 },
                    {
                        centerCanvasWidth: this.coordinator.getGeometry().centerCanvasWidth,
                        rowGeometry: snapshot.geometry,
                        pinnedRows: snapshot,
                    },
                ),
            );
        }
        this.coordinator.commitPinnedRows(layout);
        return results;
    }

    boundCell(region: PinnedRowRegion, rank: number, colId: string): HTMLElement | null {
        const owned = this.regions[region];
        return owned?.frame &&
            isPinnedRowReachable(owned.frame.geometry, rank, owned.frame.clipHeight)
            ? owned.renderer.getBoundCell(rank, colId)
            : null;
    }

    boundCellInfo(
        region: PinnedRowRegion,
        rank: number,
        colId: string,
        dataVersion: number,
        geometry: RowGeometry,
    ): Readonly<CellSlot> | null {
        const owned = this.regions[region];
        if (
            !owned?.frame ||
            owned.frame.geometry !== geometry ||
            owned.frame.dataVersion !== dataVersion ||
            !isPinnedRowReachable(geometry, rank, owned.frame.clipHeight)
        )
            return null;
        const cell = owned.renderer.getBoundCellInfo(rank, colId);
        return cell &&
            cell.dataVersion === dataVersion &&
            cell.layoutVersion === this.columns.getLayoutSnapshot().layoutVersion
            ? cell
            : null;
    }

    paintFocus(
        position: Readonly<import('../types/interaction').FocusPosition>,
        version: number,
    ): void {
        for (const region of Object.values(this.regions))
            region?.renderer.paintFocus(position, version);
    }

    getInputSurfaces(): readonly HTMLElement[] {
        return Object.values(this.regions)
            .filter((region) => region && !region.dom.wrapper.hidden)
            .map((region) => region!.dom.wrapper);
    }

    getRetainedCapacity(region: PinnedRowRegion): readonly [number, number] {
        const pool = this.regions[region]?.pool;
        return pool ? [pool.getRowCapacity(), pool.getCellCapacityPerRow()] : [0, 0];
    }

    destroy(): readonly import('../model/ValueService').GridValueError[] {
        const errors: import('../model/ValueService').GridValueError[] = [];
        for (const region of ['top', 'bottom'] as const) {
            const owned = this.regions[region];
            if (!owned) continue;
            errors.push(...owned.renderer.destroy());
            owned.model.rows = [];
            owned.frame = undefined;
            owned.pool.destroy();
            owned.dom.wrapper.remove();
            delete this.regions[region];
        }
        this.coordinator.setPinnedRows(undefined);
        this.dom = null;
        return errors;
    }
}
