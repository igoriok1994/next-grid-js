import { DEFAULT_GRID_TEXT, type GridText } from '../locale/GridText.ts';
import type { ColumnModel } from '../model/ColumnModel';
import type { RowIdentityModel } from '../model/RowIdentityModel';
import { RowIdentityError } from '../model/RowIdentityModel.ts';
import type { SelectionModel } from '../model/SelectionModel';
import type { GridValueError } from '../model/ValueService';
import type { CellSelectionPreview } from '../grid/GridSelectionController';
import type { CellSlot, RowSlot } from './RowPool';
import type { ColumnLayoutSnapshot } from '../model/ColumnLayout';
import type { PivotResultRowAddress } from '../types';
import type { SpanProjection } from '../model/SpanIndex';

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
export function paintRangeEdges<T extends object>(
    rows: ReadonlyMap<number, RowSlot>,
    lastRow: number,
    columns?: ColumnModel<T>,
    spans?: Readonly<SpanProjection>,
): void {
    const layout = spans ? columns?.getLayoutSnapshot() : undefined;
    const neighborSelected = (neighbor: RowSlot, colId: string): boolean => {
        const span = spans!.getSpanForCell(neighbor.displayIndex, colId);
        const anchor = span?.anchor.colId ?? colId;
        if (span) neighbor = rows.get(span.displayIndex) ?? neighbor;
        const index = columns!.getRenderIndex(anchor);
        return index !== undefined && neighbor.activeCells.get(index)?.selectionActive === true;
    };
    for (const [index, row] of rows) {
        const before = rows.get(index - 1);
        for (const cell of row.activeCells.values()) {
            const last = cell.span?.lastDisplayIndex ?? index;
            const after = rows.get(last + 1);
            let edges = 0;
            let top = '';
            let bottom = '';
            let start = '';
            let end = '';
            if (cell.selectionActive) {
                edges = cell.selectionInlineEdges;
                if (layout && cell.span && cell.span.rows.length > 1) {
                    edges &= ~12;
                    const firstColumn = cell.logicalColumnIndex;
                    const lastColumn = firstColumn + cell.span.colIds.length - 1;
                    start = spanSideEdge(
                        cell,
                        row,
                        rows,
                        columnAt(layout, firstColumn - 1),
                        neighborSelected,
                    );
                    end = spanSideEdge(
                        cell,
                        row,
                        rows,
                        columnAt(layout, lastColumn + 1),
                        neighborSelected,
                    );
                    if (start === 'full') {
                        edges |= 4;
                        start = '';
                    }
                    if (end === 'full') {
                        edges |= 8;
                        end = '';
                    }
                }
                if (index === 0) edges |= 1;
                else if (before) {
                    if (layout && cell.span) {
                        top = spanEdge(cell, before, layout, neighborSelected);
                        if (top === 'full') {
                            edges |= 1;
                            top = '';
                        }
                    } else if (
                        !(layout && cell.colId
                            ? neighborSelected(before, cell.colId)
                            : before.activeCells.get(cell.columnIndex)?.selectionActive)
                    )
                        edges |= 1;
                }
                if (last === lastRow) edges |= 2;
                else if (after) {
                    if (layout && cell.span) {
                        bottom = spanEdge(cell, after, layout, neighborSelected);
                        if (bottom === 'full') {
                            edges |= 2;
                            bottom = '';
                        }
                    } else if (
                        !(layout && cell.colId
                            ? neighborSelected(after, cell.colId)
                            : after.activeCells.get(cell.columnIndex)?.selectionActive)
                    )
                        edges |= 2;
                }
            }
            if ((top || cell.rangeTop) && cell.rangeTop !== top) {
                if (top) cell.element.style.setProperty('--next-grid-range-top-segments', top);
                else if (cell.rangeTop)
                    cell.element.style.removeProperty('--next-grid-range-top-segments');
                cell.rangeTop = top;
            }
            if ((bottom || cell.rangeBottom) && cell.rangeBottom !== bottom) {
                if (bottom)
                    cell.element.style.setProperty('--next-grid-range-bottom-segments', bottom);
                else if (cell.rangeBottom)
                    cell.element.style.removeProperty('--next-grid-range-bottom-segments');
                cell.rangeBottom = bottom;
            }
            if (
                (cell.span?.rows.length && cell.span.rows.length > 1) ||
                cell.rangeStart ||
                cell.rangeEnd
            )
                for (const [field, value, property] of [
                    ['rangeStart', start, '--next-grid-range-start-segments'],
                    ['rangeEnd', end, '--next-grid-range-end-segments'],
                ] as const) {
                    if (cell[field] === value) continue;
                    if (value) cell.element.style.setProperty(property, value);
                    else if (cell[field]) cell.element.style.removeProperty(property);
                    cell[field] = value;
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

function spanSideEdge(
    cell: CellSlot,
    anchor: RowSlot,
    rows: ReadonlyMap<number, RowSlot>,
    colId: string | undefined,
    selected: (row: RowSlot, colId: string) => boolean,
): string {
    if (!colId) return 'full';
    const span = cell.span!;
    let segments = '';
    // Only bound neighbors can expose a visible edge. Missing offscreen rows
    // do not manufacture viewport borders or demand source data.
    for (let rank = span.displayIndex; rank <= span.lastDisplayIndex; rank++) {
        const row = rows.get(rank);
        if (!row || selected(row, colId)) continue;
        const top = row.top - anchor.top;
        segments += `, transparent ${top}px, var(--next-grid-range-segment-color) ${top}px ${top + row.height}px, transparent ${top + row.height}px`;
    }
    return segments ? `linear-gradient(to bottom${segments})` : '';
}

/** Paint any exposed subinterval using the existing selected-cell pseudo-element. */
function spanEdge<T extends object>(
    cell: CellSlot,
    row: RowSlot,
    layout: Readonly<ColumnLayoutSnapshot<T>>,
    selected: (row: RowSlot, colId: string) => boolean,
): string {
    const span = cell.span!;
    const offsets = layout[span.partition].offsets;
    const color = 'var(--next-grid-range-segment-color)';
    let exposed = 0;
    let gradient = '';
    let left = 0;
    let segmentSelected = selected(row, span.colIds[0]);
    for (let index = 0; index < span.colIds.length; index++) {
        if (!segmentSelected) exposed++;
        const final = index === span.colIds.length - 1;
        const next = !final && selected(row, span.colIds[index + 1]);
        if (!final && next === segmentSelected) continue;
        const right =
            (final ? span.logicalEnd : offsets[span.firstColumn + index + 1]) - span.logicalStart;
        gradient += `, ${segmentSelected ? 'transparent' : color} ${left}px ${right}px`;
        left = right;
        segmentSelected = next;
    }
    if (exposed === 0) return '';
    if (exposed === span.colIds.length) return 'full';
    return `linear-gradient(to ${layout.context.direction === 'rtl' ? 'left' : 'right'}${gradient})`;
}

export interface RowSelectionRenderContext<T extends object> {
    readonly spans?: Readonly<SpanProjection>;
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
    text: GridText = DEFAULT_GRID_TEXT,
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
            const isProjectedSelected = (colId: string | undefined): boolean => {
                if (!colId) return false;
                const span = context.spans?.getSpanForCell(slot.displayIndex, colId);
                return span ? span.colIds.some(isSelected) : isSelected(colId);
            };
            for (const cell of slot.activeCells.values()) {
                if (columns.getColumnById(cell.colId!)?.kind === 'selection') continue;
                const active = cell.span
                    ? cell.span.colIds.some(isSelected)
                    : isSelected(cell.colId!);
                cell.selectionInlineEdges = active
                    ? (isProjectedSelected(columnAt(layout, cell.logicalColumnIndex - 1)) ? 0 : 4) |
                      (isProjectedSelected(
                          columnAt(
                              layout,
                              cell.logicalColumnIndex + (cell.span?.colIds.length ?? 1),
                          ),
                      )
                          ? 0
                          : 8)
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
        const label =
            state.rowId === null
                ? text.get('ariaUnavailableRow')
                : text.get('ariaSelectRow', { rowId: state.rowId });
        if (checkbox.getAttribute('aria-label') !== label)
            checkbox.setAttribute('aria-label', label);
    }
}
