import { Grid } from 'next-grid-js';
import { orders, type Order } from '../data';
import type { ExampleHost } from '../story';
import { button } from '../ui';

export function exportData({ container, toolbar }: ExampleHost): { destroy(): void } {
    const grid = new Grid<Order>({
        container,
        ariaLabel: 'Orders',
        rowData: [...orders],
        getRowId: (order) => order.id,
        defaultColDef: { isSortable: true, isFilterable: true },
        columnDefs: [
            { key: 'id', name: 'Order', width: 110 },
            { key: 'customer', name: 'Customer', width: 180 },
            { key: 'product', name: 'Product', width: 130 },
            { key: 'total', name: 'Total', width: 110, cellDataType: 'number' },
            { key: 'orderDate', name: 'Ordered', width: 120, cellDataType: 'date' },
        ],
        rowSelection: {
            mode: 'multiple',
            showCheckbox: true,
            checkboxPlacement: 'selectionColumn',
        },
        // Adds an export button to the footer and export items to the right-click menu; these
        // settings apply there. API calls below pass their own request.
        dataExport: { formats: ['csv', 'xlsx', 'json', 'markdown'], fileName: 'orders' },
    });

    // Exports read the grid's rows in sort order, not the DOM: every row, not only those in view.
    const preview = document.createElement('pre');
    preview.style.cssText =
        'flex-basis: 100%; max-height: 110px; overflow: auto; margin: 0; font-size: 11px;';
    const show = async (format: 'json' | 'markdown'): Promise<void> => {
        const result = await grid.exportData({ format, rows: 'selected' });
        preview.textContent = result.rowCount ? result.text : 'Select some rows first.';
    };

    toolbar.append(
        button(
            'Download CSV',
            () => void grid.downloadExport({ format: 'csv', fileName: 'orders' }),
        ),
        // Excel files keep numbers and dates as typed cells.
        button(
            'Download Excel',
            () => void grid.downloadExport({ format: 'xlsx', fileName: 'orders' }),
        ),
        button('Selected rows as JSON', () => void show('json')),
        button('Selected rows as Markdown', () => void show('markdown')),
        preview,
    );
    return grid;
}
