import { Grid } from 'next-grid-js';
import { createOrders, type Order } from '../data';
import type { ExampleHost } from '../story';
import { button } from '../ui';

export function dataFromArray({ container, toolbar }: ExampleHost): Grid<Order> {
    // The application owns the array; the grid gets each change as a transaction.
    let orders = createOrders(20);
    let nextId = 5001;
    const grid = new Grid<Order>({
        container,
        ariaLabel: 'Orders',
        rowData: orders,
        // Stable ids let transactions find rows and keep selection and focus across updates.
        getRowId: (order) => order.id,
        columnDefs: [
            { key: 'id', name: 'Order', width: 110 },
            { key: 'customer', name: 'Customer', width: 180 },
            { key: 'product', name: 'Product', width: 130 },
            { key: 'quantity', name: 'Qty', width: 80, cellDataType: 'number' },
            { key: 'total', name: 'Total', width: 110, cellDataType: 'number' },
            { key: 'status', name: 'Status', width: 110 },
        ],
    });

    toolbar.append(
        button('Add order', () => {
            const order = { ...createOrders(1, nextId)[0], id: `ORD-${nextId++}` };
            orders = [order, ...orders];
            grid.applyRowTransaction({ add: [order], addIndex: 0 });
        }),
        button('Ship the first order', () => {
            if (!orders.length) return;
            // Updates pass a new object; the grid does not watch mutations.
            const shipped: Order = { ...orders[0], status: 'Shipped' };
            orders = [shipped, ...orders.slice(1)];
            grid.applyRowTransaction({ update: [{ rowId: shipped.id, data: shipped }] });
        }),
        button('Remove the first order', () => {
            if (!orders.length) return;
            const [removed, ...rest] = orders;
            orders = rest;
            grid.applyRowTransaction({ remove: [removed.id] });
        }),
        // Replaces every row; use it when the whole array changes.
        button('Reload', () => {
            orders = createOrders(20);
            grid.setRowData(orders);
        }),
    );
    return grid;
}
