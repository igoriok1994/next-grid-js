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

type WideRow = Record<string, unknown>;

const WIDE_WIDTHS = [80, 100, 120, 150, 200];
const wideCols = Array.from({ length: 50 }, (_, i) => ({
    field: `col_${i}` as keyof WideRow & string,
    headerName: `Col ${i}`,
    width: WIDE_WIDTHS[i % WIDE_WIDTHS.length],
}));

const wideData: WideRow[] = Array.from({ length: 100_000 }, (_, r) => {
    const row: WideRow = {};
    for (let c = 0; c < 50; c++) {
        row[`col_${c}`] = c % 3 === 0 ? r * c : `r${r}c${c}`;
    }
    return row;
});

export const Wide: Story = {
    name: 'Wide Grid (50 cols × 100k rows)',
    render: () => {
        const wrapper = document.createElement('div');
        wrapper.style.cssText = 'width: 900px; height: 500px;';
        new Grid<WideRow>({ container: wrapper, columnDefs: wideCols, rowData: wideData });
        return wrapper;
    },
};
