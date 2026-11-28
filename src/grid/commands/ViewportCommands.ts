import type { PinnedRowCommands } from './PinnedRowCommands';
import type { HierarchyCommands } from './HierarchyCommands';
import type { PivotCommands } from './PivotCommands';
import type { GridCommandPipeline, VisibilityRequest } from '../GridCommandPipeline';
import { assertAlignment } from '../../rendering/ViewportNavigation.ts';
import { getReachableLeafIds } from '../../model/GridNavigation.ts';
import type { RowAddress, CellAddress, ScrollAlignment } from '../../types.ts';
import type { PivotResultCellAddress } from '../../types';
import {
    snapshotPinnedRegionAddress,
    type PinnedRegionAddress,
} from '../../model/PinnedRegionAddress.ts';
import type { DisplayNodeAddress } from '../../types';

type Pipeline<T extends object> = GridCommandPipeline<T>;

/** Narrow pipeline state and operations used by ViewportCommands; the pipeline remains their owner. */
export interface ViewportCommandsHost<T extends object> {
    readonly assertCanMutate: Pipeline<T>['assertCanMutate'];
    readonly columnModel: Pipeline<T>['columnModel'];
    readonly getHierarchyView: HierarchyCommands<T>['getHierarchyView'];
    readonly getPinnedRegionRank: PinnedRowCommands<T>['getPinnedRegionRank'];
    readonly getPivotView: PivotCommands<T>['getPivotView'];
    readonly hooks: Pipeline<T>['hooks'];
    readonly resolveRowAddress: Pipeline<T>['resolveRowAddress'];
    readonly runValueProcessing: Pipeline<T>['runValueProcessing'];
}

/** Scroll-to and ensure-visible commands. Resolves logical targets and routes visibility requests to the grid's shared viewport path. */
export class ViewportCommands<T extends object> {
    private readonly host: ViewportCommandsHost<T>;

    constructor(host: ViewportCommandsHost<T>) {
        this.host = host;
    }

    ensureRowVisible(
        address: Readonly<RowAddress>,
        alignment: ScrollAlignment = 'nearest',
    ): boolean {
        this.host.assertCanMutate();
        assertAlignment(alignment);
        const displayIndex = this.host.resolveRowAddress(address);
        return displayIndex !== undefined && this.requestVisibility({ displayIndex, alignment });
    }

    ensureColumnVisible(colId: string, alignment: ScrollAlignment = 'nearest'): boolean {
        this.host.assertCanMutate();
        assertAlignment(alignment);
        this.assertVisibleColumn(colId);
        return this.requestVisibility({ colId, alignment });
    }

    ensureCellVisible(
        cell: Readonly<CellAddress>,
        alignment: ScrollAlignment = 'nearest',
    ): boolean {
        this.host.assertCanMutate();
        assertAlignment(alignment);
        if (
            typeof cell !== 'object' ||
            cell === null ||
            Array.isArray(cell) ||
            Object.keys(cell).some((key) => key !== 'row' && key !== 'colId')
        )
            throw new Error('Cell address must contain only row and colId');
        this.assertVisibleColumn(cell.colId);
        const displayIndex = this.host.resolveRowAddress(cell.row);
        return (
            displayIndex !== undefined &&
            this.requestVisibility({ displayIndex, colId: cell.colId, alignment })
        );
    }

    requestVisibility(request: Readonly<VisibilityRequest>): boolean {
        if (!this.host.hooks.ensureVisible)
            throw new Error('Grid visibility bridge is not configured');
        return this.host.hooks.ensureVisible(Object.freeze(request));
    }

    assertVisibleColumn(colId: string): void {
        if (typeof colId !== 'string' || colId.length === 0)
            throw new Error('Visibility requires a nonempty column ID');
        const column = this.host.columnModel.getVisualColumnById(colId);
        if (!column || !column.isVisible) throw new Error(`Unknown or hidden column "${colId}"`);
    }

    ensureRegionCellVisible(address: PinnedRegionAddress, colId: string): boolean {
        this.host.assertCanMutate();
        const row = snapshotPinnedRegionAddress(address);
        if (
            this.host.getPinnedRegionRank(row) === undefined ||
            !getReachableLeafIds(this.host.columnModel.getLayoutSnapshot()).includes(colId)
        )
            return false;
        return this.requestVisibility({ colId, header: true, alignment: 'nearest' });
    }

    ensurePivotCellVisible(cell: Readonly<PivotResultCellAddress>): boolean {
        const view = this.host.getPivotView();
        const index = view?.getDisplayIndex(cell.row);
        return (
            view !== null &&
            cell.column.schemaKey === view.kernel.schema.schemaKey &&
            index !== undefined &&
            this.host.columnModel.getVisualColumnById(cell.column.colId)?.isVisible === true &&
            this.requestVisibility({
                displayIndex: index,
                colId: cell.column.colId,
                alignment: 'nearest',
            })
        );
    }

    ensureDisplayNodeVisible(
        address: Readonly<DisplayNodeAddress>,
        alignment: ScrollAlignment = 'nearest',
    ): boolean {
        this.host.assertCanMutate();
        assertAlignment(alignment);
        const hierarchy = this.host.getHierarchyView();
        if (!hierarchy) return false;
        if (
            !address ||
            address.kind !== 'node' ||
            Object.keys(address).some((key) => key !== 'kind' && key !== 'key')
        )
            throw new Error('Visibility requires a structural node address');
        const index = this.host.runValueProcessing(() =>
            hierarchy.getNodeDisplayIndex(address.key),
        );
        return index !== undefined && this.requestVisibility({ displayIndex: index, alignment });
    }
}
