import type { Meta, StoryObj } from '@storybook/html-vite';
import { Grid } from '../src';
import type { StressRow } from './utils';
import { generateRows } from './utils';

const meta: Meta = {
    title: 'Grid',
};
export default meta;

type Story = StoryObj;

const stressColumns = [
    {
        key: 'id' as const,
        name: 'ID',
        width: 80,
        cellDataType: 'number' as const,
        isSortable: true,
    },
    {
        key: 'name' as const,
        name: 'Name',
        width: 200,
        cellDataType: 'text' as const,
        isSortable: true,
    },
    {
        key: 'email' as const,
        name: 'Email',
        width: 250,
        cellDataType: 'text' as const,
        isSortable: true,
    },
    {
        key: 'value' as const,
        name: 'Value',
        width: 120,
        cellDataType: 'number' as const,
        isSortable: true,
    },
    {
        key: 'status' as const,
        name: 'Status',
        width: 120,
        cellDataType: 'text' as const,
        isSortable: true,
    },
];

function createGrid(rowCount: number, height = 500): HTMLElement {
    const wrapper = document.createElement('div');
    wrapper.style.cssText = `width: 900px; height: ${height}px;`;

    new Grid<StressRow>({
        container: wrapper,
        columnDefs: stressColumns,
        rowData: generateRows(rowCount),
    });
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

export const CustomRowHeight: Story = {
    name: 'Custom Row Height',
    render: () => {
        const wrapper = document.createElement('div');
        wrapper.style.cssText = 'width: 900px; height: 500px;';
        new Grid<StressRow>({
            container: wrapper,
            columnDefs: stressColumns,
            rowData: generateRows(1_000),
            rowHeight: 38,
        });
        return wrapper;
    },
};

export const LiveResize: Story = {
    name: 'Live Container Resize',
    render: () => {
        const wrapper = document.createElement('div');
        wrapper.style.cssText =
            'width: 640px; height: 360px; min-width: 320px; min-height: 220px; max-width: 100%; resize: both; overflow: hidden;';
        new Grid<StressRow>({
            container: wrapper,
            columnDefs: stressColumns,
            rowData: generateRows(10_000),
        });
        return wrapper;
    },
};

interface LazyRow extends Record<string, unknown> {
    index: number;
}

const WIDE_WIDTHS = [80, 100, 120, 150, 200];
const wideCols = Array.from({ length: 1_000 }, (_, i) => ({
    key: 'index' as const,
    colId: `column-${i}`,
    name: `Col ${i}`,
    width: WIDE_WIDTHS[i % WIDE_WIDTHS.length],
    valueGetter: ({ data }: { data: LazyRow }): number | string =>
        i % 3 === 0 ? data.index * i : `r${data.index}c${i}`,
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
