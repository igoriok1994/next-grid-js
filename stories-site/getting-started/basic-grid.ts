import { Grid } from 'next-grid-js';
import 'next-grid-js/styles.css';
import { orders, type Order } from '../data';
import type { ExampleHost } from '../story';

export function basicGrid({ container }: ExampleHost): Grid<Order> {
    return new Grid<Order>({
        container,
        ariaLabel: 'Orders',
        rowData: [...orders],
        getRowId: (order) => order.id,
        // Click a header to sort, drag its edge to resize.
        defaultColDef: { isSortable: true, isResizable: true },
        columnDefs: [
            { key: 'id', name: 'Order', width: 110 },
            { key: 'customer', name: 'Customer', width: 180 },
            { key: 'product', name: 'Product', width: 140 },
            { key: 'quantity', name: 'Qty', width: 80, cellDataType: 'number' },
            {
                key: 'total',
                name: 'Total',
                width: 120,
                cellDataType: 'number',
                formatter: ({ value }) => `€${Number(value).toLocaleString('en')}`,
            },
            { key: 'status', name: 'Status', width: 120 },
            { key: 'orderDate', name: 'Date', width: 120, cellDataType: 'date' },
        ],
    });
}
