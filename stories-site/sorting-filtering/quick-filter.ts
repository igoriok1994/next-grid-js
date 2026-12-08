import { Grid } from 'next-grid-js';
import { orders, type Order } from '../data';
import type { ExampleHost } from '../story';
import { status, textInput } from '../ui';

export function quickFilter({ container, toolbar }: ExampleHost): Grid<Order> {
    const count = status(`${orders.length} of ${orders.length} orders`);
    const grid = new Grid<Order>({
        container,
        ariaLabel: 'Orders',
        rowData: [...orders],
        getRowId: (order) => order.id,
        // The quick filter searches the formatted text of every filterable column.
        defaultColDef: { isFilterable: true },
        columnDefs: [
            { key: 'id', name: 'Order', width: 110 },
            { key: 'customer', name: 'Customer', width: 180 },
            { key: 'country', name: 'Country', width: 120 },
            { key: 'product', name: 'Product', width: 130 },
            { key: 'status', name: 'Status', width: 110 },
            // Not searched.
            {
                key: 'total',
                name: 'Total',
                width: 110,
                cellDataType: 'number',
                isFilterable: false,
            },
        ],
        onModelUpdated: ({ rowCount, totalRowCount }) => {
            count.textContent = `${rowCount} of ${totalRowCount} orders`;
        },
    });

    // Every word must match some column: try "laptop germany" or "hooli paid".
    toolbar.append(
        textInput('Search orders', (value) => grid.setQuickFilter(value)),
        count,
    );
    return grid;
}
