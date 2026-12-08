import { Grid } from 'next-grid-js';
import { createOrders, type Order } from '../data';
import type { ExampleHost } from '../story';

export function editingValidation({ container }: ExampleHost): Grid<Order> {
    return new Grid<Order>({
        container,
        ariaLabel: 'Orders',
        rowData: createOrders(100),
        getRowId: (order) => order.id,
        // Double-click, Enter or start typing to edit; Enter commits, Escape cancels.
        // Invalid values stay in the editor with the message until fixed or cancelled.
        columnDefs: [
            { key: 'id', name: 'Order', width: 110 },
            {
                key: 'customer',
                name: 'Customer',
                width: 180,
                isEditable: true,
                valueValidator: ({ newValue }) =>
                    String(newValue).trim().length >= 2 ? null : 'Enter at least 2 characters',
            },
            {
                key: 'quantity',
                name: 'Qty (1–100)',
                width: 110,
                cellDataType: 'number',
                isEditable: true,
                valueValidator: ({ newValue }) =>
                    Number.isInteger(newValue) && Number(newValue) >= 1 && Number(newValue) <= 100
                        ? null
                        : 'Quantity is a whole number from 1 to 100',
                // Keep the computed total in step with the quantity.
                valueSetter: ({ data, newValue }) => ({
                    ...data,
                    quantity: Number(newValue),
                    total: Number(newValue) * data.price,
                }),
            },
            { key: 'price', name: 'Price', width: 100, cellDataType: 'number' },
            { key: 'total', name: 'Total', width: 110, cellDataType: 'number' },
            // Cancelled orders are read-only.
            {
                key: 'orderDate',
                name: 'Ordered',
                width: 130,
                cellDataType: 'date',
                isEditable: ({ data }) => data.status !== 'Cancelled',
            },
            {
                key: 'express',
                name: 'Express',
                width: 100,
                cellDataType: 'boolean',
                isEditable: true,
            },
            { key: 'status', name: 'Status', width: 110 },
        ],
    });
}
