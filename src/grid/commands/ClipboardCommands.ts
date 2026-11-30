import type { PinnedRowCommands } from './PinnedRowCommands';
import type { CellSpanCommands } from './CellSpanCommands';
import type { HierarchyCommands } from './HierarchyCommands';
import type { PivotCommands } from './PivotCommands';
import type { SelectionCommands } from './SelectionCommands';
import type { NavigationCommands } from './NavigationCommands';
import type { GridCommandPipeline } from '../GridCommandPipeline';
import { DirectRowModel } from '../../model/RowModel.ts';
import { getReachableLeafIds } from '../../model/GridNavigation.ts';
import { encodeTsv } from '../../data/clipboard/TsvCodec.ts';
import {
    snapshotPinnedRegionAddress,
    type PinnedRegionAddress,
} from '../../model/PinnedRegionAddress.ts';
import type { ClipboardTargetContext } from '../../data/clipboard/ClipboardTargets.ts';
import type { FocusPosition, HierarchyNodeKey } from '../../types';

type Pipeline<T extends object> = GridCommandPipeline<T>;

/** Narrow pipeline state and operations used by ClipboardCommands; the pipeline remains their owner. */
export interface ClipboardCommandsHost<T extends object> {
    readonly columnModel: Pipeline<T>['columnModel'];
    readonly getActiveSelectionState: SelectionCommands<T>['getActiveSelectionState'];
    readonly getFocusPosition: NavigationCommands<T>['getFocusPosition'];
    readonly getHierarchyView: HierarchyCommands<T>['getHierarchyView'];
    readonly getIdentityModel: Pipeline<T>['getIdentityModel'];
    readonly getPinnedRegionRank: PinnedRowCommands<T>['getPinnedRegionRank'];
    readonly getPinnedRowsSnapshot: PinnedRowCommands<T>['getPinnedRowsSnapshot'];
    readonly getPivotView: PivotCommands<T>['getPivotView'];
    readonly getSelectableColumns: SelectionCommands<T>['getSelectableColumns'];
    readonly getSelectionState: SelectionCommands<T>['getSelectionState'];
    readonly getSpanProjection: CellSpanCommands<T>['getSpanProjection'];
    readonly hooks: Pipeline<T>['hooks'];
    readonly rowModel: Pipeline<T>['rowModel'];
    readonly selectionHierarchyContext: SelectionCommands<T>['selectionHierarchyContext'];
    readonly valueService: Pipeline<T>['valueService'];
}

/** Clipboard text and target reads: committed pivot/pinned values and paste target context. Browser I/O stays in GridClipboardController; writes use the edit and transaction paths. */
export class ClipboardCommands<T extends object> {
    private readonly host: ClipboardCommandsHost<T>;

    constructor(host: ClipboardCommandsHost<T>) {
        this.host = host;
    }

    getPinnedCellValue(address: PinnedRegionAddress, colId: string, raw: boolean): unknown {
        const rowAddress = snapshotPinnedRegionAddress(address);
        const rank = this.host.getPinnedRegionRank(rowAddress);
        const row =
            rank === undefined
                ? undefined
                : this.host.getPinnedRowsSnapshot()?.[rowAddress.region].rows[rank];
        const column = this.host.columnModel.getVisualColumnById(colId);
        if (!row || !column) return undefined;
        if (column.kind === 'selection') return '';
        if (row.kind === 'supplied') {
            if (column.kind === 'hierarchy') return '';
            const value = this.host.valueService.resolvePinnedCell(
                column,
                row.data,
                row.address,
                !raw,
            );
            return raw ? value.value : value.formattedValue;
        }
        if (row.kind === 'pivotTotal')
            return this.host.getPivotView()?.getNodeCellValue(row.node, colId, raw);
        const view = this.host.getHierarchyView();
        const current = view
            ?.getPinnedTotals?.()
            ?.[
                rowAddress.region
            ].find((entry) => JSON.stringify(entry.address) === JSON.stringify(row.address));
        if (
            !current ||
            current.node.values !== row.node.values ||
            current.node.revision !== row.node.revision
        )
            return undefined;
        return view?.getPinnedTotalCellValue?.(row, colId, raw);
    }

    /** With `cell`, copies that result cell alone and ignores the focus and selection. */
    getPivotClipboardText(
        raw: boolean,
        maxCells: number,
        maxTextLength: number,
        cell?: Readonly<FocusPosition>,
    ): string | null {
        const view = this.host.getPivotView();
        if (!view) return null;
        const focus = cell ?? this.host.getFocusPosition();
        if (focus?.kind === 'region') {
            const value = this.getPinnedCellValue(focus.row, focus.colId, raw);
            if (value === undefined) throw new Error('Cannot copy unavailable pivot total cells');
            return encodeTsv([[value == null ? '' : String(value)]], maxCells, maxTextLength);
        }
        const state = this.host.getActiveSelectionState();
        const ranges = cell === undefined && state.version === 3 ? state.ranges : [];
        const read = (rank: number, colId: string): unknown => {
            if (view.isRemote() && view.getCellValue(rank, colId, true) === undefined)
                throw new Error('Cannot copy unavailable server pivot cells');
            return view.getCellValue(rank, colId, raw);
        };
        if (!ranges.length) {
            if (focus?.kind !== 'pivotResult') return null;
            const rank = view.getDisplayIndex(focus.cell.row);
            const value = rank === undefined ? undefined : read(rank, focus.cell.column.colId);
            return rank === undefined
                ? null
                : encodeTsv([[value == null ? '' : String(value)]], maxCells, maxTextLength);
        }
        const rangesByRank = new Map<number, ReadonlySet<string>[]>(),
            colIds = new Set<string>();
        for (const range of ranges) {
            const rangeColumns = new Set<string>();
            for (const column of range.columns) {
                rangeColumns.add(column.colId);
                colIds.add(column.colId);
            }
            for (const row of range.rows) {
                const rank = view.getDisplayIndex(row);
                if (rank === undefined) {
                    if (view.isRemote()) throw new Error('Cannot copy unloaded server pivot rows');
                    continue;
                }
                const rowRanges = rangesByRank.get(rank);
                if (rowRanges) rowRanges.push(rangeColumns);
                else rangesByRank.set(rank, [rangeColumns]);
            }
        }
        const columns = getReachableLeafIds(this.host.columnModel.getLayoutSnapshot()).filter(
            (id) => colIds.has(id),
        );
        if (rangesByRank.size * columns.length > maxCells)
            throw new RangeError('Clipboard cell limit exceeded');
        const rows = [...rangesByRank].sort(([a], [b]) => a - b);
        return encodeTsv(
            rows.map(([rank, rowRanges]) =>
                columns.map((colId) => {
                    const value = rowRanges.some((rangeColumns) => rangeColumns.has(colId))
                        ? read(rank, colId)
                        : '';
                    return value == null ? '' : String(value);
                }),
            ),
            maxCells,
            maxTextLength,
        );
    }

    getClipboardContext(): Readonly<ClipboardTargetContext> {
        const model = this.host.rowModel;
        const hierarchy = this.host.getHierarchyView();
        const identity = hierarchy?.getIdentity() ?? this.host.getIdentityModel();
        return {
            spans: this.host.getSpanProjection(),
            columns: this.host.getSelectableColumns(),
            assertCellRows: this.host.hooks.assertCellRows,
            rowCount: hierarchy ? hierarchy.getCounts().pageNodes : model.getDisplayedRowCount(),
            ranges:
                this.host.getFocusPosition()?.kind === 'region'
                    ? []
                    : this.host.getSelectionState().ranges,
            focus: this.host.getFocusPosition(),
            dataEpoch: identity.getDataEpoch(),
            getSourceIndex: (index) =>
                hierarchy
                    ? hierarchy.getSourceIndex(index)
                    : model instanceof DirectRowModel
                      ? index
                      : model.getSourceIndex(index),
            getDisplayIndexById: (id): number | undefined => {
                if (!hierarchy) return identity.getDisplayIndexById(id);
                const sourceIndex = identity.getSourceIndexById(id);
                return sourceIndex === undefined
                    ? undefined
                    : hierarchy.getSourceDisplayIndex(sourceIndex);
            },
            ...(hierarchy
                ? {
                      hierarchy: {
                          schemaKey: this.host.selectionHierarchyContext(hierarchy).schemaKey,
                          getDisplayIndex: (key: Readonly<HierarchyNodeKey>): number | undefined =>
                              hierarchy.getNodeDisplayIndex(key),
                          isSynthetic: (index: number): boolean =>
                              hierarchy.getDisplayNodeKey(index) !== undefined &&
                              hierarchy.getSourceIndex(index) === undefined,
                      },
                  }
                : {}),
        };
    }
}
