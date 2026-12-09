import { Grid } from '../../../src/grid/FullGrid';
import type { ColumnDef } from '../../../src/types';
import '../../../src/styles/grid.scss';

export interface Row {
    id: number;
    name: string;
    value: number;
}

export const host = document.querySelector<HTMLElement>('#grid')!;
export const rows: Row[] = Array.from({ length: 20 }, (_, index) => ({
    id: index,
    name: `Name ${index}`,
    value: index * 3,
}));
export const columns: ColumnDef<Row>[] = [
    { key: 'id', width: 80 },
    { key: 'name', width: 140 },
    { key: 'value', width: 140 },
];

export let grid: Grid<Row> | null = null;

/** Builds the one grid of the page from the options a test passes. */
export function create(options: { columnDefs?: ColumnDef<Row>[] } = {}): Grid<Row> {
    grid?.destroy();
    grid = new Grid<Row>({
        container: host,
        columnDefs: options.columnDefs ?? columns,
        rowData: rows,
    });
    return grid;
}
