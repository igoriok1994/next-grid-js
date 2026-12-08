import { Grid } from 'next-grid-js';
import { orders, type Order } from '../data';
import type { ExampleHost } from '../story';

export interface PaginationArgs {
    pageSize: number;
}

export function pagination({ container }: ExampleHost, args: PaginationArgs): Grid<Order> {
    return new Grid<Order>({
        container,
        ariaLabel: 'Orders',
        rowData: [...orders],
        getRowId: (order) => order.id,
        defaultColDef: { isSortable: true },
        columnDefs: [
            { key: 'id', name: 'Order', width: 110 },
            { key: 'customer', name: 'Customer', width: 180 },
            { key: 'product', name: 'Product', width: 130 },
            { key: 'total', name: 'Total', width: 110, cellDataType: 'number' },
            { key: 'status', name: 'Status', width: 110 },
        ],
        // Pagination shows a footer with page navigation and a page-size picker. Sorting and
        // filtering apply to all rows, then the grid shows one page of the result.
        initialState: {
            version: 5,
            pagination: { enabled: true, page: 0, pageSize: args.pageSize },
        },
    });
}
