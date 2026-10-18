import type { Meta, StoryObj } from '@storybook/html-vite';
import { createStoryGrid } from './lifecycle';
import { createPhase2StressColumns, createPhase2StressRows } from '../tests/fixtures/phase2Stress';
import type { Phase2StressRow } from '../tests/fixtures/phase2Stress';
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

function createGrid(rowCount: number, height = 500, editable = false): HTMLElement {
    const wrapper = document.createElement('div');
    wrapper.style.cssText = `width: 900px; height: ${height}px;`;

    createStoryGrid<StressRow>({
        container: wrapper,
        columnDefs: editable
            ? stressColumns.map((column) => ({ ...column, isEditable: column.key !== 'id' }))
            : stressColumns,
        rowData: generateRows(rowCount),
        ...(editable ? { getRowId: (row: StressRow): string => String(row.id), history: {} } : {}),
    });
    return wrapper;
}

export const Basic: Story = {
    name: 'Basic (100 rows)',
    render: () => createGrid(100, 500, true),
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
        createStoryGrid<StressRow>({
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
        createStoryGrid<StressRow>({
            container: wrapper,
            columnDefs: stressColumns,
            rowData: generateRows(10_000),
        });
        return wrapper;
    },
};

interface LazyRow {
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
        createStoryGrid<LazyRow>({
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
        createStoryGrid<LazyRow>({
            container: wrapper,
            columnDefs: wideCols,
            rowSource: lazyMillionRows,
        });
        return wrapper;
    },
};

export const ClientWide: Story = {
    name: 'Client Stress (100k rows x 1000 columns)',
    render: () => {
        const wrapper = document.createElement('div');
        wrapper.style.cssText = 'width: min(900px, 100%); height: 500px;';
        createStoryGrid<Phase2StressRow>({
            container: wrapper,
            columnDefs: createPhase2StressColumns(),
            rowData: createPhase2StressRows(),
            initialState: {
                version: 1,
                filters: { 'column-1': { type: 'text', operator: 'equals', value: 'keep' } },
                sort: [
                    { colId: 'column-2', direction: 'desc' },
                    { colId: 'column-0', direction: 'asc' },
                ],
                pagination: { enabled: true, page: 0, pageSize: 250 },
            },
        });
        return wrapper;
    },
};

export const MultiSort: Story = {
    name: 'Multi Sort',
    render: () => {
        const wrapper = document.createElement('div');
        wrapper.style.cssText = 'width: min(900px, 100%); height: 500px;';
        createStoryGrid<StressRow>({
            container: wrapper,
            columnDefs: stressColumns,
            rowData: generateRows(100),
            initialState: {
                version: 1,
                sort: [
                    { colId: 'status', direction: 'asc' },
                    { colId: 'id', direction: 'desc' },
                ],
            },
        });
        return wrapper;
    },
};

export const CellError: Story = {
    name: 'Cell Error Recovery',
    render: () => {
        const root = document.createElement('section');
        root.className = 'next-grid-story';
        const toolbar = document.createElement('div');
        toolbar.className = 'next-grid-story-toolbar';
        const host = document.createElement('div');
        host.className = 'next-grid-story-host';
        root.append(toolbar, host);
        let fail = true;
        const grid = createStoryGrid<StressRow>({
            container: host,
            rowData: generateRows(100),
            columnDefs: stressColumns.map((column) =>
                column.key === 'name'
                    ? {
                          ...column,
                          formatter: ({ value, data }): string => {
                              if (fail && data.id === 1)
                                  throw new Error('Example formatter failure');
                              return String(value);
                          },
                      }
                    : column,
            ),
        });
        for (const [label, failing] of [
            ['Recover', false],
            ['Fail', true],
        ] as const) {
            const button = document.createElement('button');
            button.textContent = label;
            button.addEventListener('click', () => {
                fail = failing;
                grid.refreshRows();
            });
            toolbar.append(button);
        }
        return root;
    },
};
