import type { ColumnModel, NormalizedColumn } from '../model/ColumnModel';
import type { RenderableRowModel } from '../model/RowModel';
import type { ValueService } from '../model/ValueService';
import type { SortModel } from '../types';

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
    ): readonly number[] {
        const container = this.root.ownerDocument.createElement('div');
        container.className = 'grid-column-measurement';
        container.setAttribute('aria-hidden', 'true');
        this.root.appendChild(container);
        try {
            const count = Math.min(AUTOSIZE_SAMPLE_ROWS, rows.getDisplayedRowCount());
            const checkboxColId = this.getCheckboxColId?.();
            return ids.map((id) => {
                const column = this.columns.getColumnById(id);
                if (!column) throw new Error(`Unknown column "${id}"`);
                container.replaceChildren();
                const texts: string[] = [];
                for (let index = 0; index < count; index++) {
                    const row = rows.getRow(index);
                    if (row !== undefined)
                        texts.push(
                            this.values.formatValue(
                                column,
                                row,
                                rows.getSourceIndex(index) ?? index,
                            ),
                        );
                }
                const hasCheckbox = id === checkboxColId;
                const header = this.header(column, sort, hasCheckbox);
                container.appendChild(header);
                for (const text of texts) {
                    const cell = this.root.ownerDocument.createElement('div');
                    cell.className = 'grid-cell';
                    if (hasCheckbox) {
                        const checkbox = this.checkbox('grid-row-checkbox');
                        const content = this.root.ownerDocument.createElement('span');
                        content.className = 'grid-cell-content';
                        content.textContent = text;
                        cell.append(checkbox, content);
                    } else cell.textContent = text;
                    container.appendChild(cell);
                }
                // All values/nodes are prepared before this explicit measurement read phase.
                let width = 0;
                for (const node of container.children)
                    width = Math.max(width, node.getBoundingClientRect().width);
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
        if (hasCheckbox) node.appendChild(this.checkbox('grid-header-checkbox'));
        if (this.menusEnabled) {
            node.classList.add('grid-header-has-menu');
            node.dataset.resizable = String(column.isResizable);
        }
        if (column.isMovable) {
            const grip = doc.createElement('button');
            grip.className = 'grid-column-reorder-handle';
            grip.type = 'button';
            grip.textContent = '\u2194';
            node.appendChild(grip);
        }
        const label = doc.createElement('span');
        label.className = 'grid-header-label';
        label.textContent = column.name;
        node.appendChild(label);
        const sortIndex = sort.findIndex((item) => item.colId === column.colId);
        if (sortIndex >= 0) {
            node.classList.add('sorted', `sorted-${sort[sortIndex].direction}`);
            const indicator = doc.createElement('span');
            indicator.className = 'grid-header-sort-indicator';
            indicator.textContent = sort.length > 1 ? String(sortIndex + 1) : '';
            node.appendChild(indicator);
        }
        if (column.isResizable && !this.menusEnabled) {
            const space = doc.createElement('span');
            space.className = 'grid-measurement-resize-space';
            node.appendChild(space);
        }
        return node;
    }
}
