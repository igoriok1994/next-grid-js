import type { Meta, StoryObj } from '@storybook/html-vite';
import { Grid } from '../core/Grid';
import '../styles/grid.scss';
import type { StressRow } from './utils';
import { generateRows } from './utils';

const meta: Meta = {
    title: 'Grid',
};
export default meta;

type Story = StoryObj;

function createGrid(rowCount: number, height = 500): HTMLElement {
    const wrapper = document.createElement('div');
    wrapper.style.cssText = `width: 900px; height: ${height}px;`;

    const cols = [
        { field: 'id' as const, headerName: 'ID', width: 80 },
        { field: 'name' as const, headerName: 'Name', width: 200 },
        { field: 'email' as const, headerName: 'Email', width: 250 },
        { field: 'value' as const, headerName: 'Value', width: 120 },
        { field: 'status' as const, headerName: 'Status', width: 120 },
    ];

    new Grid<StressRow>({ container: wrapper, columnDefs: cols, rowData: generateRows(rowCount) });
    return wrapper;
}

export const Basic: Story = {
    name: 'Basic (100 rows)',
    render: () => createGrid(100),
};

export const StressTest: Story = {
    name: 'Stress Test (100k rows)',
    render: () => createGrid(100_000),
};

interface LazyRow extends Record<string, unknown> {
    index: number;
}

const WIDE_WIDTHS = [80, 100, 120, 150, 200];
const wideCols = Array.from({ length: 1_000 }, (_, i) => ({
    field: 'index' as const,
    headerName: `Col ${i}`,
    width: WIDE_WIDTHS[i % WIDE_WIDTHS.length],
    valueGetter: (row: LazyRow): number | string =>
        i % 3 === 0 ? row.index * i : `r${row.index}c${i}`,
}));

const lazyMillionRows = {
    getRowCount: (): number => 1_000_000,
    getRow: (index: number): LazyRow => ({ index }),
    getRowId: (row: LazyRow): string => String(row.index),
};

export const LazyMillion: Story = {
    name: 'Lazy Data (1M rows)',
    render: () => {
        const wrapper = document.createElement('div');
        wrapper.style.cssText = 'width: 900px; height: 500px;';
        new Grid<LazyRow>({
            container: wrapper,
            columnDefs: wideCols.slice(0, 20),
            rowSource: lazyMillionRows,
        });
        return wrapper;
    },
};

export const Wide: Story = {
    name: 'Wide Grid (1000 cols x 1M lazy rows)',
    render: () => {
        const wrapper = document.createElement('div');
        wrapper.style.cssText = 'width: 900px; height: 500px;';
        new Grid<LazyRow>({
            container: wrapper,
            columnDefs: wideCols,
            rowSource: lazyMillionRows,
        });
        return wrapper;
    },
};
