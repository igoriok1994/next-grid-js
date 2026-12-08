import { Grid } from 'next-grid-js';
import { orders, type Order } from '../data';
import type { ExampleHost } from '../story';

export function columnMenu({ container }: ExampleHost): Grid<Order> {
    return new Grid<Order>({
        container,
        ariaLabel: 'Orders',
        rowData: [...orders],
        getRowId: (order) => order.id,
        defaultColDef: { width: 140, isSortable: true, isResizable: true },
        columnDefs: [
            { key: 'id', name: 'Order', width: 110 },
            { key: 'customer', name: 'Customer', width: 180 },
            { key: 'product', name: 'Product' },
            { key: 'quantity', name: 'Qty', cellDataType: 'number' },
            { key: 'total', name: 'Total', cellDataType: 'number' },
            { key: 'status', name: 'Status' },
        ],
        // Open a menu with the ⋮ button in a header or with Alt+Down on a focused header.
        // `getItems` adds items after the built-in ones (sort, hide, pin, autosize, reset).
        columnMenu: {
            getItems: ({ colId, api }) => [
                {
                    name: 'Show only this column',
                    action: () => {
                        for (const column of api.getColumnState().columns)
                            api.setColumnVisibility(column.colId, column.colId === colId);
                    },
                },
                {
                    name: 'Pin and sort descending',
                    action: () => {
                        api.setColumnPinned(colId, 'start');
                        api.setSortModel([{ colId, direction: 'desc' }]);
                    },
                },
            ],
        },
    });
}
