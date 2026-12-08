import { Grid } from 'next-grid-js';
import { orders, type Order } from '../data';
import type { ExampleHost } from '../story';

export function columnGroups({ container }: ExampleHost): Grid<Order> {
    return new Grid<Order>({
        container,
        ariaLabel: 'Orders',
        rowData: [...orders],
        getRowId: (order) => order.id,
        defaultColDef: { width: 120, isResizable: true },
        columnDefs: [
            { key: 'id', name: 'Order', width: 110 },
            { key: 'customer', name: 'Name', width: 170 },
            { key: 'country', name: 'Country' },
            { key: 'product', name: 'Product' },
            { key: 'category', name: 'Category' },
            { key: 'quantity', name: 'Qty', cellDataType: 'number' },
            { key: 'price', name: 'Price', cellDataType: 'number' },
            { key: 'total', name: 'Total', cellDataType: 'number' },
            { key: 'status', name: 'Status' },
        ],
        // Groups name columns by `colId` (the `key` by default) and can nest.
        columnGroups: [
            { groupId: 'buyer', name: 'Customer', children: ['customer', 'country'] },
            {
                groupId: 'line',
                name: 'Order line',
                children: [
                    { groupId: 'item', name: 'Item', children: ['product', 'category'] },
                    { groupId: 'amount', name: 'Amount', children: ['quantity', 'price', 'total'] },
                ],
            },
        ],
    });
}
