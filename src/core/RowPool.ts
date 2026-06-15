export class RowPool {
    private nodes: HTMLElement[] = [];
    readonly poolSize: number;

    constructor(
        viewportHeight: number,
        rowHeight: number,
        private columnCount: number,
    ) {
        this.poolSize = Math.ceil(viewportHeight / rowHeight) + 10;
    }

    allocate(container: HTMLElement): void {
        const fragment = document.createDocumentFragment();
        for (let i = 0; i < this.poolSize; i++) {
            const row = document.createElement('div');
            row.className = 'grid-row';
            for (let j = 0; j < this.columnCount; j++) {
                const cell = document.createElement('div');
                cell.className = 'grid-cell';
                row.appendChild(cell);
            }
            this.nodes.push(row);
            fragment.appendChild(row);
        }
        container.appendChild(fragment);
    }

    getNodes(): HTMLElement[] {
        return this.nodes;
    }
}
