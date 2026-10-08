import type { Meta, StoryObj } from '@storybook/html-vite';
import type { ColumnDef, GridState } from '../src/types';
import { createStoryGrid } from './lifecycle';

interface Product {
    id: number;
    name: string;
    quantity: number;
    price: number;
}

const meta: Meta = { title: 'Grid/Columns' };
export default meta;
type Story = StoryObj;

const definitions: readonly ColumnDef<Product>[] = [
    { key: 'id', name: 'ID', width: 80, minWidth: 50, maxWidth: 120, isMovable: false },
    { key: 'name', name: 'Product', width: 240, flex: 1, maxWidth: 480 },
    { key: 'quantity', name: 'Quantity', width: 100, cellDataType: 'number', isResizable: false },
    {
        key: 'price',
        name: 'Unit price',
        width: 120,
        cellDataType: 'number',
        formatter: ({ value }): string => `$${Number(value).toFixed(2)}`,
    },
    {
        colId: 'total',
        name: 'Total',
        width: 160,
        cellDataType: 'number',
        valueGetter: ({ data }): number => data.quantity * data.price,
        formatter: ({ value }): string => `$${Number(value).toFixed(2)}`,
    },
];

function renderColumns(): HTMLElement {
    const wrapper = document.createElement('div');
    wrapper.className = 'next-grid-story';
    const toolbar = document.createElement('div');
    toolbar.className = 'next-grid-story-toolbar';
    const host = document.createElement('div');
    host.className = 'next-grid-story-host';
    const status = document.createElement('span');
    status.className = 'next-grid-story-status';
    status.setAttribute('role', 'status');
    wrapper.append(toolbar, host);
    let sync = (): void => undefined;
    const grid = createStoryGrid<Product>({
        container: host,
        columnDefs: definitions,
        defaultColDef: { minWidth: 60, isSortable: true, isFilterable: true, isResizable: true },
        rowData: Array.from({ length: 1000 }, (_, index) => ({
            id: index + 1,
            name: `Product ${index + 1}`,
            quantity: 1 + (index % 50),
            price: 2.5 + (index % 300) / 10,
        })),
        onColumnStateChanged: (): void => sync(),
    });
    let saved: Readonly<GridState> = grid.getState();
    function command(label: string, action: () => void): HTMLButtonElement {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = label;
        button.addEventListener('click', (): void => {
            try {
                action();
                status.textContent = '';
            } catch (error) {
                status.textContent =
                    error instanceof Error ? error.message : 'Column command failed';
            }
        });
        toolbar.appendChild(button);
        return button;
    }
    command('Fit', (): void => grid.sizeColumnsToFit());
    command('Autosize', (): void =>
        grid.autoSizeColumns(grid.getColumnState().columns.map((column) => column.colId)),
    );
    command('Save state', (): void => {
        saved = grid.getState();
    });
    command('Restore', (): void => grid.applyState(saved));
    command('Reset columns', (): void => grid.resetColumnState());
    const toggles = new Map<string, HTMLInputElement>();
    for (const id of ['quantity', 'total']) {
        const label = document.createElement('label');
        label.className = 'next-grid-story-toggle';
        const toggle = document.createElement('input');
        toggle.type = 'checkbox';
        toggle.checked = true;
        toggle.addEventListener('change', (): void => grid.setColumnVisibility(id, toggle.checked));
        label.append(toggle, document.createTextNode(id === 'total' ? 'Total' : 'Quantity'));
        toolbar.appendChild(label);
        toggles.set(id, toggle);
    }
    const sizing = document.createElement('label');
    sizing.className = 'next-grid-story-control';
    const sizingLabel = document.createElement('span');
    sizingLabel.textContent = 'Product width';
    const mode = document.createElement('select');
    mode.setAttribute('aria-label', 'Product width');
    for (const [value, text] of [
        ['flex', 'Flex'],
        ['fixed', 'Fixed'],
    ]) {
        const option = document.createElement('option');
        option.value = value;
        option.textContent = text;
        mode.appendChild(option);
    }
    mode.addEventListener('change', (): void =>
        grid.setColumnFlex('name', mode.value === 'flex' ? 1 : null),
    );
    sizing.append(sizingLabel, mode);
    toolbar.append(sizing, status);
    sync = (): void => {
        for (const column of grid.getColumnState().columns) {
            const toggle = toggles.get(column.colId);
            if (toggle) toggle.checked = column.isVisible;
            if (column.colId === 'name') mode.value = column.flex === null ? 'fixed' : 'flex';
        }
    };
    sync();
    return wrapper;
}

export const Interactive: Story = { render: renderColumns };
