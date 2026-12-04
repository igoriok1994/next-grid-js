import { DEFAULT_GRID_TEXT, type GridText } from '../locale/GridText.ts';
import type { HierarchyView, HierarchyRow } from '../data/hierarchy/HierarchyView';
import type { CellSlot, RowSlot } from './RowPool';
import { GridValueError } from '../model/ValueService';

/** Content in the existing pooled cell; no source-shaped synthetic DTO or renderer owner. */
export function bindHierarchyCellContent<T extends object>(
    hierarchy: HierarchyView<T>,
    row: Readonly<HierarchyRow<T>>,
    slot: RowSlot,
    cell: CellSlot,
    colId: string,
    locale: GridText = DEFAULT_GRID_TEXT,
): void {
    const text = resolveHierarchyCellText(hierarchy, slot.displayIndex, colId);
    const target = cell.content ?? cell.element;
    const autoColumn = hierarchy.getAutoColumnId();
    if (colId !== autoColumn) {
        clearHierarchyIndent(cell.element);
        target.textContent = text;
        return;
    }
    const controls = slot.hierarchy;
    if (!controls) throw new Error('Hierarchy control pool capacity is missing');
    const { toggle, label } = controls;
    const expandable = row.expandable;
    target.textContent = '';
    label.textContent = text;
    toggle.hidden = !expandable;
    if (expandable) {
        toggle.setAttribute('aria-expanded', String(row.expanded));
        toggle.setAttribute(
            'aria-label',
            locale.get(row.expanded ? 'ariaCollapseGroup' : 'ariaExpandGroup', { label: text }),
        );
    } else {
        toggle.removeAttribute('aria-expanded');
        toggle.removeAttribute('aria-label');
    }
    target.append(toggle, label);
    cell.element.classList.add('grid-hierarchy-cell');
    cell.element.style.setProperty(
        '--next-grid-hierarchy-level',
        String(Math.max(0, row.level - 1)),
    );
}

/** A pooled cell keeps its element across columns and modes: only a hierarchy cell is indented. */
export function clearHierarchyIndent(element: HTMLElement): void {
    element.classList.remove('grid-hierarchy-cell');
    element.style.removeProperty('--next-grid-hierarchy-level');
}

export function resolveHierarchyCellText<T extends object>(
    hierarchy: HierarchyView<T>,
    displayIndex: number,
    colId: string,
): string {
    let text: string;
    try {
        const value = hierarchy.getHierarchyCellValue(displayIndex, colId, false);
        text = value == null ? '' : String(value);
    } catch (error) {
        if (error instanceof GridValueError) throw error;
        throw new GridValueError(
            'aggregateFormatter',
            colId,
            [],
            error instanceof Error ? error.message : String(error),
            error,
        );
    }
    return text;
}
