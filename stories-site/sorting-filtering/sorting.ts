import { Grid } from 'next-grid-js';
import { orders, type Order } from '../data';
import type { ExampleHost } from '../story';
import { button } from '../ui';

// The order of the workflow, not the alphabet.
const statusOrder: readonly Order['status'][] = [
    'New',
    'Paid',
    'Shipped',
    'Delivered',
    'Cancelled',
];

export function sorting({ container, toolbar }: ExampleHost): Grid<Order> {
    const grid = new Grid<Order>({
        container,
        ariaLabel: 'Orders',
        rowData: [...orders],
        getRowId: (order) => order.id,
        // Click a header to sort; Shift+click adds the column to a multi-column sort.
        defaultColDef: { isSortable: true, isResizable: true },
        columnDefs: [
            { key: 'id', name: 'Order', width: 110 },
            { key: 'customer', name: 'Customer', width: 180 },
            {
                key: 'status',
                name: 'Status (workflow order)',
                width: 190,
                comparator: ({ valueA, valueB }) =>
                    statusOrder.indexOf(valueA as Order['status']) -
                    statusOrder.indexOf(valueB as Order['status']),
            },
            { key: 'total', name: 'Total', width: 110, cellDataType: 'number' },
            { key: 'orderDate', name: 'Ordered', width: 120, cellDataType: 'date' },
            { key: 'product', name: 'Product (not sortable)', width: 180, isSortable: false },
        ],
        // The sort the grid starts with.
        initialState: {
            version: 5,
            sort: [
                { colId: 'status', direction: 'asc' },
                { colId: 'total', direction: 'desc' },
            ],
        },
    });

    toolbar.append(
        button('Newest first', () =>
            grid.setSortModel([{ colId: 'orderDate', direction: 'desc' }]),
        ),
        button('Clear sort', () => grid.setSortModel([])),
    );
    return grid;
}
