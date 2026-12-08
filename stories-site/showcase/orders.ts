import { Grid } from 'next-grid-js';
import type { ExampleHost } from '../story';
import {
    badge,
    between,
    choices,
    label,
    money,
    numberEditor,
    oneOf,
    percentage,
    rowId,
    showcaseToolbar,
} from './kit';

interface Order {
    id: string;
    customer: string;
    item: string;
    quantity: number;
    price: number;
    discount: number;
    payment: string;
    delivery: string;
}

const payments = ['Pending', 'Paid', 'Refunded'];
const deliveries = ['Processing', 'Shipped', 'Delivered'];
const customers = ['Northstar Studio', 'Acme Commerce', 'Evergreen Works', 'Meridian Labs'];
const items = ['Ergonomic chair', 'Standing desk', 'Monitor arm', 'Desk lamp'];

function orders(): Order[] {
    return Array.from({ length: 80 }, (_, i) => ({
        id: rowId('ORD', i),
        customer: customers[i % 4],
        item: items[(i + Math.floor(i / 4)) % 4],
        quantity: 1 + (i % 8),
        price: 39.5 + (i % 10) * 25,
        discount: (i % 4) * 5,
        payment: payments[i % 3],
        delivery: deliveries[(i + 1) % 3],
    }));
}

// Editable order lines: quantity, price and discount are validated numbers, payment and
// delivery are choices, and the total is computed from the row.
export function ordersShowcase({ toolbar, container }: ExampleHost): Grid<Order> {
    const grid = new Grid<Order>({
        container,
        ariaLabel: 'Orders',
        rowData: orders(),
        getRowId: (order) => order.id,
        rowHeight: 44,
        defaultColDef: { isSortable: true, isResizable: true, isFilterable: true },
        cellSelection: { mode: 'range' },
        history: {},
        columnDefs: [
            {
                key: 'customer',
                name: 'Customer',
                width: 190,
                pinned: 'start',
                cellRenderer: label(),
            },
            { key: 'item', name: 'Item', width: 170, flex: 1 },
            {
                key: 'quantity',
                name: 'Qty',
                width: 80,
                cellDataType: 'number',
                isEditable: true,
                cellEditor: numberEditor('Quantity'),
                valueValidator: between('Quantity', 1, 1000, true),
            },
            {
                key: 'price',
                name: 'Unit price',
                width: 110,
                cellDataType: 'number',
                isEditable: true,
                formatter: ({ value }) => money(value),
                cellEditor: numberEditor('Unit price', '$'),
                valueValidator: between('Unit price', 0, 1_000_000),
            },
            {
                key: 'discount',
                name: 'Discount',
                width: 100,
                cellDataType: 'number',
                isEditable: true,
                formatter: ({ value }) => percentage(value),
                cellEditor: numberEditor('Discount'),
                valueValidator: between('Discount', 0, 100),
            },
            {
                key: 'payment',
                name: 'Payment',
                width: 120,
                isEditable: true,
                cellRenderer: badge(),
                cellEditor: choices(payments),
                valueValidator: oneOf(payments),
            },
            {
                key: 'delivery',
                name: 'Delivery',
                width: 120,
                isEditable: true,
                cellRenderer: badge(),
                cellEditor: choices(deliveries),
                valueValidator: oneOf(deliveries),
            },
            {
                colId: 'total',
                name: 'Total',
                width: 120,
                cellDataType: 'number',
                valueGetter: ({ data }) => data.quantity * data.price * (1 - data.discount / 100),
                formatter: ({ value }) => money(value),
            },
        ],
    });
    showcaseToolbar(toolbar, grid, {
        title: 'Orders',
        noun: 'orders',
        rows: orders,
        filter: { key: 'payment', label: 'Payment', values: payments },
    });
    return grid;
}
