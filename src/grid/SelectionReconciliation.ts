import type {
    CellKey,
    CellRangeState,
    CellSelectionOptions,
    FocusPosition,
    RowIndexInterval,
    RowSelectionOptions,
    SelectionState,
} from '../types.ts';
import type { ColumnLayoutSnapshot } from '../model/ColumnLayout.ts';
import { getReachableLeafIds } from '../model/GridNavigation.ts';
import {
    ClientSideRowModel,
    DirectRowModel,
    type ClientDisplayView,
    type OwnedRowModel,
} from '../model/RowModel.ts';
import { isAsyncRowModel } from '../model/AsyncRowModel.ts';
import type { RowIdentityModel } from '../model/RowIdentityModel.ts';
import type { FocusChange, FocusModel } from '../model/FocusModel.ts';
import {
    SelectionModel,
    assertSelectionStateVersion,
    normalizeSelectionIdentity,
    type SelectedRowEntry,
    type SelectionChange,
    type SelectionHierarchyContext,
} from '../model/SelectionModel.ts';
import type { ColumnModel } from '../model/ColumnModel.ts';
import type { HierarchyAddressView } from '../data/hierarchy/HierarchyView';

export interface SelectionRestoreInput<T extends object> {
    readonly state: Readonly<SelectionState>;
    readonly rows: OwnedRowModel<T>;
    readonly identity: RowIdentityModel<T>;
    readonly saved: boolean;
    readonly model: SelectionModel | null;
    readonly hierarchyView: HierarchyAddressView<T> | null;
    readonly rowSelection: false | Readonly<RowSelectionOptions>;
    readonly cellSelection: false | Readonly<CellSelectionOptions>;
    readonly columns: Pick<ColumnModel<T>, 'hasColumn'>;
    readonly getHierarchyContext: (
        view: HierarchyAddressView<T>,
    ) => Readonly<SelectionHierarchyContext>;
}

export function prepareSelectionRestore<T extends object>(
    input: Readonly<SelectionRestoreInput<T>>,
): Readonly<SelectionChange> | null {
    const { state, rows, identity, saved, model, hierarchyView } = input;

    if (
        !state ||
        typeof state !== 'object' ||
        Array.isArray(state) ||
        (state.version !== 1 && state.version !== 2) ||
        Object.keys(state).some(
            (key) => !['version', 'rowIdentity', 'rowIds', 'ranges'].includes(key),
        ) ||
        !Array.isArray(state.rowIds) ||
        !Array.isArray(state.ranges)
    )
        throw new Error('Invalid selection snapshot');
    assertSelectionStateVersion(state);
    const nonempty = state.rowIds.length > 0 || state.ranges.length > 0;
    const inputIdentity = normalizeSelectionIdentity(state.rowIdentity);
    const descriptor = identity.getSelectionIdentity();
    if (input.rowSelection === false && state.rowIds.length)
        throw new Error('Row selection is disabled');
    if (input.cellSelection === false && state.ranges.length)
        throw new Error('Cell selection is disabled');
    if (
        input.rowSelection !== false &&
        input.rowSelection.mode === 'single' &&
        state.rowIds.length > 1
    )
        throw new Error('Single row selection accepts at most one row');
    if (
        input.cellSelection !== false &&
        state.ranges.length >
            (input.cellSelection.mode === 'single' ? 1 : (input.cellSelection.maxRanges ?? 64))
    )
        throw new Error('Cell selection range limit exceeded');
    if (nonempty) {
        if (saved && descriptor.kind === 'generated')
            throw new Error('Generated selection cannot be restored from saved GridState');
        if (descriptor.kind !== inputIdentity.kind)
            throw new Error('Selection identity strategy does not match the grid');
        if (
            descriptor.kind === 'generated' &&
            (inputIdentity.kind !== 'generated' ||
                inputIdentity.dataEpoch !== descriptor.dataEpoch ||
                inputIdentity.strategy !== descriptor.strategy)
        )
            throw new Error('Selection epoch or generated strategy does not match the grid');
    }
    const resolve = (id: string): SelectedRowEntry => {
        if (
            descriptor.kind === 'stable' &&
            rows instanceof DirectRowModel &&
            !rows.hasRowIdLookup()
        )
            throw new Error('Direct ID selection restore requires authoritative row lookup');
        const sourceIndex = identity.getSourceIndexById(id);
        if (sourceIndex === undefined) throw new Error(`Unknown selected row "${id}"`);
        return { rowId: id, sourceIndex };
    };
    let entries = state.rowIds.map(resolve);
    const hierarchy = hierarchyView ? input.getHierarchyContext(hierarchyView) : null;
    if (hierarchyView && input.rowSelection !== false && !input.rowSelection.retainHiddenSelection)
        entries = entries.filter(
            (entry) => hierarchyView.getSourceDisplayIndex(entry.sourceIndex) !== undefined,
        );
    const count = rows.getSourceRowCount();
    const ranges = state.ranges.map((range) => {
        if (!range || typeof range !== 'object' || !Array.isArray(range.colIds) || !range.rows)
            throw new Error('Invalid restored cell range');
        for (const id of range.colIds)
            if (
                !input.columns.hasColumn(id) &&
                !(hierarchyView && id === hierarchyView.getAutoColumnId())
            )
                throw new Error(`Unknown range data column "${id}"`);
        if (range.rows.kind === 'ids') {
            if (!Array.isArray(range.rows.rowIds)) throw new Error('Invalid range row identities');
            const cohort: SelectedRowEntry[] = range.rows.rowIds.map(resolve);
            cohort.sort((a, b) => a.sourceIndex - b.sourceIndex);
            return {
                ...range,
                rows: { kind: 'ids' as const, rowIds: cohort.map((row) => row.rowId) },
            };
        }
        if (range.rows.kind === 'hierarchy') {
            if (!hierarchy || range.rows.schemaKey !== hierarchy.schemaKey)
                throw new Error('Restored hierarchy range schema does not match');
            return range;
        }
        if (range.rows.kind !== 'sourceIntervals' || !(rows instanceof DirectRowModel))
            throw new Error('Source interval restore requires a direct source');
        if (range.rows.dataEpoch !== identity.getDataEpoch())
            throw new Error('Cell interval epoch does not match the grid');
        if (
            !Array.isArray(range.rows.intervals) ||
            range.rows.intervals.some(
                (interval: Readonly<RowIndexInterval>) => !interval || interval.last >= count,
            )
        )
            throw new Error('Cell interval exceeds the source bounds');
        return range;
    });
    const target = model ?? new SelectionModel(false, descriptor, false, hierarchy);
    const change = target.prepareHierarchy(
        hierarchy,
        entries,
        nonempty ? inputIdentity : descriptor,
        ranges,
    );
    return model ? change : null;
}

export function reconciliationColumns<T extends object>(
    layout: Readonly<ColumnLayoutSnapshot<T>>,
): readonly string[] {
    // A provisional clip does not invalidate an accepted logical column.
    return layout.context.isMeasurable
        ? getReachableLeafIds(layout)
        : [...layout.start.columns, ...layout.center.columns, ...layout.end.columns].map(
              (column) => column.colId,
          );
}

export interface FocusReconciliationInput<T extends object> {
    readonly model: FocusModel;
    readonly current: NonNullable<FocusPosition>;
    readonly rows: OwnedRowModel<T>;
    readonly previousRows: OwnedRowModel<T>;
    readonly identity: RowIdentityModel<T>;
    readonly replacement: boolean;
    readonly retainIdentity: boolean;
    readonly projectionCurrent: boolean;
    readonly layout: Readonly<ColumnLayoutSnapshot<T>>;
    readonly previousLayout: Readonly<ColumnLayoutSnapshot<T>>;
    readonly count: number;
    readonly view?: Readonly<ClientDisplayView>;
    readonly page?: Readonly<{ windowStart: number; windowLength: number }>;
    readonly runIdentity: <R>(work: () => R) => R;
}

/** Prepares against borrowed models; the transaction owner alone commits versions/events. */
export function prepareFocusReconciliation<T extends object>(
    input: Readonly<FocusReconciliationInput<T>>,
): Readonly<FocusChange> | null {
    const {
        model,
        current,
        rows,
        previousRows,
        identity,
        layout,
        previousLayout,
        count,
        view,
        page,
    } = input;
    if (current.kind === 'fullWidth')
        return rows === previousRows && !input.replacement && !view && !page
            ? model.prepareReconcile({
                  rowCount: count,
                  colIds: reconciliationColumns(layout),
                  previousColIds: reconciliationColumns(previousLayout),
                  row: null,
                  fullWidthRow: current.row,
              })
            : model.prepareFocus(null);
    if (current.kind === 'cell' && current.node)
        return model.prepareReconcile({
            rowCount: count,
            colIds: reconciliationColumns(layout),
            row: null,
        });
    if (
        input.replacement &&
        (!input.retainIdentity || (rows instanceof DirectRowModel && !rows.hasRowIdLookup()))
    )
        return model.prepareFocus(null);
    const projection =
        current.kind === 'cell' && input.projectionCurrent
            ? { displayIndex: current.displayIndex, rowId: current.rowId }
            : current.kind === 'cell' && count > 0
              ? input.runIdentity(() => {
                    const index =
                        typeof current.rowId === 'string' && identity.hasExplicitIdentity()
                            ? identity.getSourceIndexById(current.rowId)
                            : previousRows.getSourceIndex(current.displayIndex);
                    let displayIndex: number | undefined;
                    if (index !== undefined) {
                        if (view) {
                            const rank = view.mapping?.indexOf(index) ?? index;
                            if (
                                rank >= view.windowStart &&
                                rank < view.windowStart + view.windowLength
                            )
                                displayIndex = rank - view.windowStart;
                        } else if (page && rows instanceof ClientSideRowModel)
                            displayIndex = rows.getDisplayIndexInWindow(
                                index,
                                page.windowStart,
                                page.windowLength,
                            );
                        else displayIndex = rows.getDisplayIndex(index);
                    }
                    displayIndex ??= Math.min(current.displayIndex, count - 1);
                    const rank = (view?.windowStart ?? page?.windowStart ?? 0) + displayIndex;
                    const sourceIndex = view
                        ? (view.mapping?.[rank] ?? rank)
                        : page && rows instanceof ClientSideRowModel
                          ? rows.getProcessedSourceIndex(rank)!
                          : rows.getSourceIndex(displayIndex)!;
                    const data = rows.getSourceRow(sourceIndex);
                    const rowId =
                        data === undefined
                            ? null
                            : identity.hasExplicitIdentity()
                              ? (identity.getRowId(sourceIndex, data) ?? null)
                              : String(sourceIndex);
                    return { displayIndex, rowId };
                })
              : null;
    return model.prepareReconcile({
        rowCount: count,
        colIds: reconciliationColumns(layout),
        previousColIds: reconciliationColumns(previousLayout),
        row: projection,
    });
}

export interface SelectionReconciliationInput<T extends object> {
    readonly model: SelectionModel;
    readonly rows: OwnedRowModel<T>;
    readonly identity: RowIdentityModel<T>;
    readonly replacement: boolean;
    readonly retainIdentity: boolean;
    readonly rowSelection: false | Readonly<RowSelectionOptions>;
    readonly view?: Readonly<ClientDisplayView>;
    readonly page?: Readonly<{ windowStart: number; windowLength: number }>;
    readonly disableHierarchy: boolean;
    readonly getReconciledRanges: () => SelectionState['ranges'];
}

export function prepareSelectionReconciliation<T extends object>(
    input: Readonly<SelectionReconciliationInput<T>>,
): Readonly<SelectionChange> | null {
    const { model, rows, identity, replacement, view, page } = input;
    let entries = model.getRowEntries();
    if (replacement) {
        if (!input.retainIdentity || (rows instanceof DirectRowModel && !rows.hasRowIdLookup()))
            entries = [];
        else {
            const reconciled: SelectedRowEntry[] = [];
            for (const entry of entries) {
                const sourceIndex = identity.getSourceIndexById(entry.rowId);
                if (sourceIndex !== undefined) reconciled.push({ rowId: entry.rowId, sourceIndex });
            }
            entries = reconciled;
        }
    }
    if (
        input.rowSelection !== false &&
        !input.rowSelection.retainHiddenSelection &&
        entries.length
    ) {
        if (view) {
            if (isAsyncRowModel(rows))
                entries = entries.filter(
                    (entry) =>
                        entry.sourceIndex >= view.windowStart &&
                        entry.sourceIndex < view.windowStart + view.windowLength &&
                        rows.getSourceRow(entry.sourceIndex) !== undefined,
                );
            else {
                const selected = new Set(entries.map((entry) => entry.sourceIndex));
                const visible = new Set<number>();
                for (
                    let rank = view.windowStart;
                    rank < view.windowStart + view.windowLength;
                    rank++
                ) {
                    const index = view.mapping?.[rank] ?? rank;
                    if (selected.has(index)) visible.add(index);
                    if (visible.size === selected.size) break;
                }
                entries = entries.filter((entry) => visible.has(entry.sourceIndex));
            }
        } else if (rows instanceof ClientSideRowModel && page)
            entries = entries.filter(
                (entry) =>
                    rows.getDisplayIndexInWindow(
                        entry.sourceIndex,
                        page.windowStart,
                        page.windowLength,
                    ) !== undefined,
            );
    }
    if (input.disableHierarchy)
        return model.prepareHierarchy(
            null,
            entries,
            identity.getSelectionIdentity(),
            replacement ? input.getReconciledRanges() : model.getSnapshot().ranges,
        );
    if (replacement) {
        const ranges = input.getReconciledRanges();
        return model.prepareSelection(entries, ranges, identity.getSelectionIdentity());
    }
    return model.prepareRows(entries, identity.getSelectionIdentity());
}

export function reconcileIdentityRanges<T extends object>(
    rows: OwnedRowModel<T>,
    identity: RowIdentityModel<T>,
    ranges: SelectionState['ranges'],
): SelectionState['ranges'] {
    const result: Readonly<CellRangeState>[] = [];
    for (const range of ranges) {
        if (range.rows.kind !== 'ids') continue;
        if (rows instanceof DirectRowModel && !rows.hasRowIdLookup()) continue;
        const surviving = range.rows.rowIds
            .flatMap((rowId) => {
                const sourceIndex = identity.getSourceIndexById(rowId);
                return sourceIndex === undefined ? [] : [{ rowId, sourceIndex }];
            })
            .sort((a, b) => a.sourceIndex - b.sourceIndex);
        if (surviving.length === 0) continue;
        const ids = new Set(surviving.map((row) => row.rowId));
        const recover = (key: Readonly<CellKey>, fallback: string): Readonly<CellKey> =>
            key.kind === 'id' && ids.has(key.rowId)
                ? key
                : { kind: 'id', rowId: fallback, colId: key.colId };
        result.push({
            ...range,
            rows: { kind: 'ids', rowIds: [...ids] },
            anchor: recover(range.anchor, surviving[0].rowId),
            focus: recover(range.focus, surviving.at(-1)!.rowId),
        });
    }
    return result;
}
