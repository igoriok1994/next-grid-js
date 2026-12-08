import { Grid } from 'next-grid-js';
import type { ColumnDef } from 'next-grid-js';
import { orders, type Order } from '../data';
import type { ExampleHost } from '../story';

const euro = new Intl.NumberFormat('en', { style: 'currency', currency: 'EUR' });

const columnDefs: ColumnDef<Order>[] = [
    // `key` reads a field; `name` is the header text.
    { key: 'id', name: 'Order', width: 110, pinned: 'start' },
    { key: 'customer', name: 'Customer', width: 170 },
    // `cellDataType` drives sorting, filtering, editing and the default format.
    { key: 'quantity', name: 'Qty', width: 80, cellDataType: 'number' },
    {
        key: 'price',
        name: 'Price',
        width: 110,
        cellDataType: 'number',
        formatter: ({ value }) => euro.format(Number(value)),
    },
    // A computed column has a `colId` and a `valueGetter` instead of a `key`.
    {
        colId: 'net',
        name: 'Net of VAT',
        width: 140,
        cellDataType: 'number',
        valueGetter: ({ data }) => Math.round((data.total / 1.2) * 100) / 100,
        formatter: ({ value }) => euro.format(Number(value)),
    },
    { key: 'orderDate', name: 'Ordered', width: 120, cellDataType: 'date' },
    { key: 'express', name: 'Express', width: 100, cellDataType: 'boolean' },
    // Hidden columns stay in the column state and can be shown later.
    { key: 'country', name: 'Country', isVisible: false },
];

export function columnDefinitions({ container }: ExampleHost): Grid<Order> {
    return new Grid<Order>({
        container,
        ariaLabel: 'Orders',
        rowData: [...orders],
        getRowId: (order) => order.id,
        columnDefs,
        // Shared settings for every column; a column's own value wins.
        defaultColDef: { isSortable: true, isResizable: true, minWidth: 60 },
    });
}
