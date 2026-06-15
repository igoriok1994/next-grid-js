import type { ColumnModel } from './ColumnModel';

export class HeaderRenderer<T> {
    constructor(
        private columnModel: ColumnModel<T>,
        private headerRow: HTMLElement,
    ) {}

    render(): void {
        this.headerRow.innerHTML = '';
        const offsets = this.columnModel.getOffsets();
        const columns = this.columnModel.getColumns();
        for (let i = 0; i < columns.length; i++) {
            const col = columns[i];
            const cell = document.createElement('div');
            cell.className = 'grid-header-cell';
            cell.style.width = `${col.width}px`;
            cell.style.left = `${offsets[i]}px`;
            cell.textContent = col.headerName;
            this.headerRow.appendChild(cell);
        }
    }

    updateVisibility(firstCol: number, lastCol: number): void {
        const cells = this.headerRow.children;
        for (let i = 0; i < cells.length; i++) {
            (cells[i] as HTMLElement).style.display = i < firstCol || i > lastCol ? 'none' : 'flex';
        }
    }
}
