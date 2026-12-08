import { Grid } from 'next-grid-js';
import { orders, type Order } from '../data';
import type { ExampleHost } from '../story';
import { button } from '../ui';

export function sizingAndFlex({ container, toolbar }: ExampleHost): Grid<Order> {
    const grid = new Grid<Order>({
        container,
        ariaLabel: 'Orders',
        rowData: [...orders],
        getRowId: (order) => order.id,
        defaultColDef: { isResizable: true },
        columnDefs: [
            // A fixed width in pixels.
            { key: 'id', name: 'Order', width: 110 },
            // Flex columns share the free space in proportion: 2 to 1.
            { key: 'customer', name: 'Customer (flex 2)', flex: 2, minWidth: 140 },
            { key: 'product', name: 'Product (flex 1)', flex: 1, minWidth: 100 },
            // Bounds (60–120 px) apply to resizing by hand and by API.
            {
                key: 'quantity',
                name: 'Qty',
                width: 90,
                minWidth: 60,
                maxWidth: 120,
                cellDataType: 'number',
            },
            { key: 'total', name: 'Total', width: 100, cellDataType: 'number' },
            // Not resizable: no drag handle on the header edge.
            { key: 'status', name: 'Status', width: 110, isResizable: false },
        ],
    });

    toolbar.append(
        // Fits the content of the rendered rows and the header.
        button('Autosize Customer and Product', () =>
            grid.autoSizeColumns(['customer', 'product']),
        ),
        // Scales the columns to fill the visible width exactly.
        button('Size to fit', () => grid.sizeColumnsToFit()),
        button('Reset', () => grid.resetColumnState()),
    );
    return grid;
}
