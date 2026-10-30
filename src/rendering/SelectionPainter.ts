import type { ColumnModel } from '../model/ColumnModel';
import type { RowIdentityModel } from '../model/RowIdentityModel';
import { RowIdentityError } from '../model/RowIdentityModel.ts';
import type { SelectionModel } from '../model/SelectionModel';
import type { GridValueError } from '../model/ValueService';
import type { CellSelectionPreview } from '../grid/GridSelectionController';
import type { RowSlot } from './RowPool';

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
            for (const cell of slot.activeCells.values()) {
                if (columns.getColumnById(cell.colId!)?.kind === 'selection') continue;
                const preview = context.preview;
                let committed = false;
                for (const selected of selectionColumns)
                    if (selected.has(cell.colId!)) {
                        committed = true;
                        break;
                    }
                const active = preview
                    ? (slot.displayIndex >= preview.first &&
                          slot.displayIndex <= preview.last &&
                          preview.colIds.has(cell.colId!)) ||
                      (preview.add && committed)
                    : committed;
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
