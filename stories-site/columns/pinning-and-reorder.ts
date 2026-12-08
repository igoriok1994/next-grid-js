import { Grid } from 'next-grid-js';
import type { ColumnPin } from 'next-grid-js';
import { orders, type Order } from '../data';
import type { ExampleHost } from '../story';

export interface PinningArgs {
    /** Where the Total column is pinned. */
    totalPinned: 'start' | 'end' | 'none';
}

export function pinningAndReorder({ container }: ExampleHost, args: PinningArgs): Grid<Order> {
    const totalPin: ColumnPin = args.totalPinned === 'none' ? null : args.totalPinned;
    return new Grid<Order>({
        container,
        ariaLabel: 'Orders',
        rowData: [...orders],
        getRowId: (order) => order.id,
        // Drag a header to move a column; pinned columns stay in view while the rest scroll.
        defaultColDef: { width: 150, isResizable: true },
        columnDefs: [
            { key: 'id', name: 'Order', width: 110, pinned: 'start', isMovable: false },
            { key: 'customer', name: 'Customer', width: 180 },
            { key: 'country', name: 'Country' },
            { key: 'product', name: 'Product' },
            { key: 'category', name: 'Category' },
            { key: 'quantity', name: 'Qty', cellDataType: 'number' },
            { key: 'price', name: 'Price', cellDataType: 'number' },
            { key: 'status', name: 'Status' },
            { key: 'orderDate', name: 'Ordered', cellDataType: 'date' },
            { key: 'express', name: 'Express', cellDataType: 'boolean' },
            { key: 'total', name: 'Total', cellDataType: 'number', pinned: totalPin },
        ],
    });
}
