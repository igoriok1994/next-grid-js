import type { ColumnModel, NormalizedColumn } from '../model/ColumnModel';
import type { RenderableRowModel } from '../model/RowModel';
import type { ValueService } from '../model/ValueService';
import type { SortModel } from '../types';
import type { HierarchyView } from '../data/hierarchy/HierarchyView';
import { resolveHierarchyCellText } from './HierarchyCellContent';
import type { PivotResultView } from '../data/pivot/PivotResultView';
import type { SpanProjection } from '../model/SpanIndex';
import { cloneHeaderIcon, COMPACT_HEADER_WIDTH } from './HeaderControls';
import { writeColumnAlignment } from './ColumnSlotPresentation';

export const AUTOSIZE_SAMPLE_ROWS = 200;

export class ColumnMeasurement<T extends object> {
    private readonly root: HTMLElement;
    private readonly columns: ColumnModel<T>;
    private readonly values: ValueService<T>;

    constructor(
        root: HTMLElement,
        columns: ColumnModel<T>,
        values: ValueService<T>,
        private readonly menusEnabled = false,
        private readonly getCheckboxColId?: () => string | null,
    ) {
        this.root = root;
        this.columns = columns;
        this.values = values;
    }

    measure(
        ids: readonly string[],
        rows: RenderableRowModel<T>,
        sort: SortModel = [],
        hierarchy: HierarchyView<T> | null = null,
        pivot: PivotResultView | null = null,
        spans?: Readonly<SpanProjection>,
    ): readonly number[] {
        const container = this.root.ownerDocument.createElement('div');
        container.className = 'grid-column-measurement';
        container.setAttribute('aria-hidden', 'true');
        this.root.appendChild(container);
        try {
            const count = Math.min(
                AUTOSIZE_SAMPLE_ROWS,
                pivot?.getCounts().pageRows ??
                    hierarchy?.getCounts().pageNodes ??
                    rows.getDisplayedRowCount(),
            );
            const checkboxColId = this.getCheckboxColId?.();
            return ids.map((id) => {
                const column = this.columns.getVisualColumnById(id);
                if (!column) throw new Error(`Unknown column "${id}"`);
                container.replaceChildren();
                const texts: {
                    text: string;
                    level: number;
                    expandable: boolean;
                    hasData: boolean;
                }[] = [];
                for (let index = 0; index < count; index++) {
                    if (pivot) {
                        const node = pivot.getDisplayedRowNode(index);
                        if (!node) continue;
                        const value = pivot.getCellValue(index, id, false);
                        texts.push({
                            text: value == null ? '' : String(value),
                            level: node.level + 1,
                            expandable:
                                node.childCount.count > 0 && node.address.key.totalKind === 'none',
                            hasData: false,
                        });
                        continue;
                    }
                    if (spans?.getSpanForCell(index, id)) continue;
                    const meta = hierarchy?.getDisplayRow(index);
                    if (hierarchy && meta?.availability !== 'loaded') continue;
                    const sourceIndex = hierarchy
                        ? hierarchy.getSourceIndex(index)
                        : (rows.getSourceIndex(index) ?? index);
                    if (meta && (column.kind === 'hierarchy' || sourceIndex === undefined)) {
                        texts.push({
                            text: resolveHierarchyCellText(hierarchy!, index, id),
                            level: meta.level,
                            expandable: meta.expandable,
                            hasData: sourceIndex !== undefined,
                        });
                        continue;
                    }
                    const row = hierarchy
                        ? sourceIndex === undefined
                            ? undefined
                            : hierarchy.getSourceRow(sourceIndex)
                        : rows.getRow(index);
                    if (row !== undefined)
                        texts.push({
                            text: this.values.formatValue(column, row, sourceIndex!),
                            level: 1,
                            expandable: false,
                            hasData: true,
                        });
                }
                const hasCheckbox = id === checkboxColId;
                const header = this.header(column, sort, hasCheckbox);
                container.appendChild(header);
                const compactHeader = header.classList.contains('grid-header-has-menu')
                    ? (header.cloneNode(true) as HTMLElement)
                    : null;
                if (compactHeader) {
                    compactHeader.classList.add('grid-header-compact');
                    container.appendChild(compactHeader);
                }
                for (const { text, level, expandable, hasData } of texts) {
                    const cell = this.root.ownerDocument.createElement('div');
                    cell.className = 'grid-cell';
                    // Same alignment and digit classes as rendered cells, so widths match.
                    writeColumnAlignment(cell, column);
                    if (column.kind === 'hierarchy' || column.kind === 'pivotGroup') {
                        cell.classList.add('grid-hierarchy-cell');
                        cell.style.setProperty(
                            '--next-grid-hierarchy-level',
                            String(Math.max(0, level - 1)),
                        );
                        if (expandable) {
                            const toggle = this.root.ownerDocument.createElement('button');
                            toggle.className = 'grid-group-toggle';
                            cell.appendChild(toggle);
                        }
                        const label = this.root.ownerDocument.createElement('span');
                        label.className = 'grid-group-label';
                        label.textContent = text;
                        cell.appendChild(label);
                    } else if (hasCheckbox && hasData) {
                        const checkbox = this.checkbox('grid-row-checkbox');
                        const content = this.root.ownerDocument.createElement('span');
                        content.className = 'grid-cell-content';
                        content.textContent = text;
                        cell.append(checkbox, content);
                    } else cell.textContent = text;
                    container.appendChild(cell);
                }
                // All values/nodes are prepared before this explicit measurement read phase.
                let bodyWidth = 0;
                for (const node of container.children)
                    if (node !== header && node !== compactHeader)
                        bodyWidth = Math.max(bodyWidth, node.getBoundingClientRect().width);
                let width = Math.max(bodyWidth, header.getBoundingClientRect().width);
                // Use compact controls when the normal measurement would produce a compact header.
                const boundedWidth = Math.min(
                    Math.max(Math.ceil(width), column.minWidth),
                    column.maxWidth ?? Infinity,
                );
                if (compactHeader && boundedWidth < COMPACT_HEADER_WIDTH)
                    width = Math.max(bodyWidth, compactHeader.getBoundingClientRect().width);
                return Math.ceil(width);
            });
        } finally {
            container.remove();
        }
    }

    private checkbox(className: string): HTMLInputElement {
        const checkbox = this.root.ownerDocument.createElement('input');
        checkbox.type = 'checkbox';
        checkbox.className = className;
        checkbox.tabIndex = -1;
        return checkbox;
    }

    private header(
        column: Readonly<NormalizedColumn<T>>,
        sort: SortModel,
        hasCheckbox: boolean,
    ): HTMLElement {
        const doc = this.root.ownerDocument;
        const node = doc.createElement('div');
        node.className = 'grid-header-cell';
        writeColumnAlignment(node, column);
        const hasMenu = this.menusEnabled && column.kind !== 'selection';
        node.dataset.resizable = String(column.isResizable);
        if (hasCheckbox) {
            node.classList.add('grid-header-has-checkbox');
            node.appendChild(this.checkbox('grid-header-checkbox'));
        }
        if (hasMenu) node.classList.add('grid-header-has-menu');
        if (column.isMovable) {
            node.classList.add('grid-header-has-reorder');
            const grip = doc.createElement('button');
            grip.className = 'grid-column-reorder-handle';
            grip.type = 'button';
            grip.appendChild(cloneHeaderIcon(doc, 'reorder'));
            node.appendChild(grip);
        }
        const label = doc.createElement('span');
        label.className = 'grid-header-label';
        label.textContent = column.kind === 'selection' ? '' : column.name;
        node.appendChild(label);
        const sortIndex = sort.findIndex((item) => item.colId === column.colId);
        if (sortIndex >= 0) {
            node.classList.add('sorted', `sorted-${sort[sortIndex].direction}`);
            const indicator = doc.createElement('span');
            indicator.className = 'grid-header-sort-indicator';
            indicator.textContent = sort.length > 1 ? String(sortIndex + 1) : '';
            node.appendChild(indicator);
        }
        if (column.isResizable && !hasMenu) {
            const space = doc.createElement('span');
            space.className = 'grid-measurement-resize-space';
            node.appendChild(space);
        }
        return node;
    }
}
