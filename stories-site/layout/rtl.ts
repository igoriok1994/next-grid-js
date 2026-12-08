import { Grid } from 'next-grid-js';
import { orders, type Order } from '../data';
import type { ExampleHost } from '../story';

export interface RtlArgs {
    direction: 'ltr' | 'rtl';
}

export function rtl({ container }: ExampleHost, args: RtlArgs): Grid<Order> {
    // Right to left mirrors the layout: columns, pinned sides, scrolling, keyboard and menus.
    container.dir = args.direction;
    return new Grid<Order>({
        container,
        ariaLabel: 'Orders',
        direction: args.direction,
        rowData: [...orders],
        getRowId: (order) => order.id,
        defaultColDef: { isSortable: true, isResizable: true },
        columnDefs: [
            // `start` is the right edge in RTL.
            { key: 'id', name: 'Order', width: 110, pinned: 'start' },
            { key: 'customer', name: 'Customer', width: 180 },
            { key: 'country', name: 'Country', width: 120 },
            { key: 'product', name: 'Product', width: 130 },
            { key: 'quantity', name: 'Qty', width: 90, cellDataType: 'number' },
            { key: 'price', name: 'Price', width: 100, cellDataType: 'number' },
            { key: 'status', name: 'Status', width: 110 },
            { key: 'total', name: 'Total', width: 110, cellDataType: 'number', pinned: 'end' },
        ],
    });
}
