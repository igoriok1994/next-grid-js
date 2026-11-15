import type { ColumnModel } from '../model/ColumnModel';
import type { RowIdentityModel } from '../model/RowIdentityModel';
import { RowIdentityError } from '../model/RowIdentityModel.ts';
import type { SelectionModel } from '../model/SelectionModel';
import type { GridValueError } from '../model/ValueService';
import type { CellSelectionPreview } from '../grid/GridSelectionController';
import type { RowSlot } from './RowPool';
import type { ColumnLayoutSnapshot } from '../model/ColumnLayout';
import type { PivotResultRowAddress } from '../types';

export function paintPivotRowSelection<T extends object>(
    slot: RowSlot,
    address: Readonly<PivotResultRowAddress> | undefined,
    model: SelectionModel | null,
    columns: ColumnModel<T>,
): void {
    for (const element of [slot.element, slot.fragments?.start, slot.fragments?.end])
        element?.classList.remove('grid-row-selected');
    slot.element.removeAttribute('aria-selected');
    if (slot.selection) {
        slot.selection.rowId = null;
        slot.selection.selected = null;
        const checkbox = slot.selection.checkbox;
        if (checkbox) {
            checkbox.remove();
            checkbox.hidden = true;
            checkbox.disabled = true;
            checkbox.checked = false;
        }
    }
    const layout = columns.getLayoutSnapshot();
    const selected = (colId: string | undefined): boolean =>
        address !== undefined &&
        colId !== undefined &&
        model?.isResultCellSelected(address, colId) === true;
    for (const cell of slot.activeCells.values()) {
        const active = selected(cell.colId ?? undefined);
        cell.element.classList.remove('grid-cell-has-checkbox');
        cell.selectionInlineEdges = active
            ? (selected(columnAt(layout, cell.logicalColumnIndex - 1)) ? 0 : 4) |
              (selected(columnAt(layout, cell.logicalColumnIndex + 1)) ? 0 : 8)
            : 0;
        if (cell.selectionActive !== active) {
            cell.element.classList.toggle('grid-cell-selected', active);
            cell.element.setAttribute('aria-selected', String(active));
            cell.selectionActive = active;
        }
        cell.selectionVersion = model?.getVersion() ?? 0;
    }
}

const RANGE_EDGES = [
    [1, 'grid-range-top'],
    [2, 'grid-range-bottom'],
    [4, 'grid-range-start'],
    [8, 'grid-range-end'],
] as const;

function columnAt<T extends object>(
    layout: Readonly<ColumnLayoutSnapshot<T>>,
    index: number,
): string | undefined {
    if (index < 0) return undefined;
    if (index < layout.start.columns.length) return layout.start.columns[index].colId;
    index -= layout.start.columns.length;
    if (index < layout.center.columns.length) return layout.center.columns[index].colId;
    return layout.end.columns[index - layout.center.columns.length]?.colId;
}

/** Second bounded pass: neighbors have finished painting; no source/identity reads. */
export function paintRangeEdges(rows: ReadonlyMap<number, RowSlot>, lastRow: number): void {
    for (const [index, row] of rows) {
        const before = rows.get(index - 1);
        const after = rows.get(index + 1);
        for (const cell of row.activeCells.values()) {
            let edges = 0;
            if (cell.selectionActive) {
                edges = cell.selectionInlineEdges;
                if (
                    index === 0 ||
                    (before && !before.activeCells.get(cell.columnIndex)?.selectionActive)
                )
                    edges |= 1;
                if (
                    index === lastRow ||
                    (after && !after.activeCells.get(cell.columnIndex)?.selectionActive)
                )
                    edges |= 2;
            }
            const changed = cell.selectionEdges ^ edges;
            if (changed) {
                for (const [bit, name] of RANGE_EDGES)
                    if (changed & bit) cell.element.classList.toggle(name, Boolean(edges & bit));
                cell.selectionEdges = edges;
            }
        }
    }
}

export interface RowSelectionRenderContext<T extends object> {
    readonly model: SelectionModel;
    readonly identity: RowIdentityModel<T>;
    readonly checkboxColId?: string | null;
    readonly rowEnabled?: boolean;
    readonly cellEnabled?: boolean;
    readonly preview?: Readonly<CellSelectionPreview> | null;
}

export function paintRowSelection<T extends object>(
    slot: RowSlot,
    data: T | undefined,
    dataVersion: number,
    context: Readonly<RowSelectionRenderContext<T>>,
    errors: (GridValueError | RowIdentityError)[],
    rowModelVersion: number,
    columns: ColumnModel<T>,
    hasHierarchy: boolean,
    selectionColumns: ReadonlySet<string>[] | null,
): void {
    const state = slot.selection;
    if (!state) throw new Error('Missing enabled row-selection pool metadata');
    const hasData = data !== undefined;
    if (
        state.sourceIndex !== slot.sourceIndex ||
        state.dataVersion !== dataVersion ||
        state.rowModelVersion !== rowModelVersion ||
        state.hasData !== hasData
    ) {
        state.rowId = null;
        try {
            if (hasData) state.rowId = context.identity.getRowId(slot.sourceIndex, data) ?? null;
        } catch (error) {
            if (!(error instanceof RowIdentityError)) throw error;
            errors.push(error);
        }
        state.sourceIndex = slot.sourceIndex;
        state.dataVersion = dataVersion;
        state.rowModelVersion = rowModelVersion;
        state.hasData = hasData;
    }
    const selected =
        context.rowEnabled !== false &&
        state.rowId !== null &&
        context.model.isRowSelected(state.rowId);
    for (const element of [slot.element, slot.fragments?.start, slot.fragments?.end]) {
        if (element && element.classList.contains('grid-row-selected') !== selected)
            element.classList.toggle('grid-row-selected', selected);
    }
    const aria = context.rowEnabled === false || state.rowId === null ? null : selected;
    if (state.selected !== aria) {
        if (aria === null) slot.element.removeAttribute('aria-selected');
        else slot.element.setAttribute('aria-selected', String(aria));
        state.selected = aria;
    }
    if (context.cellEnabled) {
        const epoch = context.identity.getDataEpoch();
        const version = context.model.getVersion();
        if (!selectionColumns) throw new Error('Missing enabled cell-selection scratch space');
        try {
            context.model.collectCellSelectionColumns(
                selectionColumns,
                state.rowId,
                slot.sourceIndex,
                epoch,
                slot.displayIndex,
                hasData,
                hasHierarchy,
                context.preview?.excludedRangeId,
            );
            const layout = columns.getLayoutSnapshot();
            const isSelected = (colId: string | undefined): boolean => {
                if (!colId || columns.getColumnById(colId)?.kind === 'selection') return false;
                const preview = context.preview;
                let committed = false;
                for (const selected of selectionColumns) {
                    if (selected.has(colId)) {
                        committed = true;
                        break;
                    }
                }
                return preview
                    ? (slot.displayIndex >= preview.first &&
                          slot.displayIndex <= preview.last &&
                          preview.colIds.has(colId)) ||
                          (preview.add && committed)
                    : committed;
            };
            for (const cell of slot.activeCells.values()) {
                if (columns.getColumnById(cell.colId!)?.kind === 'selection') continue;
                const active = isSelected(cell.colId!);
                cell.selectionInlineEdges = active
                    ? (isSelected(columnAt(layout, cell.logicalColumnIndex - 1)) ? 0 : 4) |
                      (isSelected(columnAt(layout, cell.logicalColumnIndex + 1)) ? 0 : 8)
                    : 0;
                if (cell.selectionActive !== active) {
                    cell.element.classList.toggle('grid-cell-selected', active);
                    cell.element.setAttribute('aria-selected', String(active));
                    cell.selectionActive = active;
                }
                cell.selectionVersion = version;
            }
        } finally {
            // Do not retain compiled ranges from an old model or a partially failed bind.
            selectionColumns.length = 0;
        }
    }
    const checkbox = state.checkbox;
    if (checkbox) {
        const index = context.checkboxColId
            ? columns.getRenderIndex(context.checkboxColId)
            : undefined;
        // Flat unavailable rows retain a disabled control; hierarchy rows need real data.
        const target =
            index === undefined || (hasHierarchy && !hasData)
                ? undefined
                : slot.activeCells.get(index);
        for (const cell of slot.activeCells.values()) {
            const placed = cell === target;
            if (cell.element.classList.contains('grid-cell-has-checkbox') !== placed)
                cell.element.classList.toggle('grid-cell-has-checkbox', placed);
        }
        if (target) {
            if (checkbox.parentElement !== target.element)
                target.element.insertBefore(checkbox, target.element.firstChild);
            if (checkbox.hidden) checkbox.hidden = false;
        } else if (checkbox.parentElement) {
            checkbox.remove();
            checkbox.hidden = true;
        }
        if (checkbox.checked !== selected) checkbox.checked = selected;
        if (checkbox.disabled !== (state.rowId === null)) checkbox.disabled = state.rowId === null;
        const label = state.rowId === null ? 'Unavailable row' : `Select row ${state.rowId}`;
        if (checkbox.getAttribute('aria-label') !== label)
            checkbox.setAttribute('aria-label', label);
    }
}
