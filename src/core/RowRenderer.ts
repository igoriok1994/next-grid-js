import type { ColumnModel } from './ColumnModel';
import type { RowPool } from './RowPool';

export class RowRenderer<T extends Record<string, unknown>> {
    constructor(
        private pool: RowPool,
        private columnModel: ColumnModel<T>,
        private bodyContent: HTMLElement,
        private rowHeight: number,
    ) {}

    setData(data: T[]): void {
        this.bodyContent.style.height = `${data.length * this.rowHeight}px`;
    }

    render(data: T[], scrollTop: number, scrollLeft: number, viewportWidth: number): void {
        const columns = this.columnModel.getColumns();
        const offsets = this.columnModel.getOffsets();
        const { firstCol, lastCol } = this.columnModel.getVisibleRange(scrollLeft, viewportWidth);
        const nodes = this.pool.getNodes();
        const startIndex = Math.floor(scrollTop / this.rowHeight);

        for (let i = 0; i < nodes.length; i++) {
            const rowIndex = startIndex + i;
            const row = nodes[i];

            if (rowIndex < data.length) {
                const rowData = data[rowIndex];
                row.style.transform = `translateY(${rowIndex * this.rowHeight}px) translateZ(0)`;

                const cells = row.children;
                for (let ci = 0; ci < columns.length; ci++) {
                    const col = columns[ci];
                    const cell = cells[ci] as HTMLElement;
                    if (ci < firstCol || ci > lastCol) {
                        cell.style.display = 'none';
                    } else {
                        cell.style.display = 'flex';
                        cell.style.width = `${col.width}px`;
                        cell.style.left = `${offsets[ci]}px`;
                        cell.style.color = '';
                        cell.style.fontWeight = '';
                        const val = col.valueGetter ? col.valueGetter(rowData) : rowData[col.field];
                        cell.textContent = col.formatter
                            ? col.formatter(val, rowData)
                            : String(val ?? '');
                    }
                }
            } else {
                row.style.transform = 'translateY(-9999px) translateZ(0)';
            }
        }
    }
}
