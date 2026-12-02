import { Grid } from '../../../src/grid/FullGrid';
import '../../../src/styles/grid.scss';

interface Row {
    id: string;
    value: number;
}

const errors: string[] = [];
const rows: Row[] = Array.from({ length: 3000 }, (_, index) => ({
    id: `r${index}`,
    value: index,
}));
const grid = new Grid<Row>({
    container: document.querySelector<HTMLElement>('#grid')!,
    rowData: rows,
    getRowId: (row): string => row.id,
    rowHeight: 26,
    rowHeightBounds: { minHeight: 8, maxHeight: 5000 },
    columnDefs: [
        { key: 'id', width: 120 },
        { key: 'value', width: 120 },
    ],
    detail: {
        isMaster: (): boolean => true,
        estimatedHeight: 60,
        measureHeight: false,
        renderer: (): { element: HTMLElement; destroy(): void } => {
            const element = document.createElement('div');
            element.dataset.detail = '';
            element.style.height = '60px';
            return { element, destroy: (): void => {} };
        },
    },
    onError: (error): void => void errors.push(`${error.operation ?? 'grid'}: ${error.message}`),
});

window.detailDemand = {
    grid,
    errors,
    expand(count: number): void {
        for (let index = 0; index < count; index++)
            grid.setDetailExpanded({ rowId: `r${index}` }, true);
    },
};
document.title = 'ready';

declare global {
    interface Window {
        detailDemand: {
            grid: Grid<Row>;
            errors: string[];
            expand(count: number): void;
        };
    }
}
