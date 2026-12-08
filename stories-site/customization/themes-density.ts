import { Grid } from 'next-grid-js';
import type { GridDensity, GridTheme } from 'next-grid-js';
import { orders, type Order } from '../data';
import type { ExampleHost } from '../story';

export interface ThemesArgs {
    theme: GridTheme;
    density: GridDensity;
}

export function themesDensity({ container }: ExampleHost, args: ThemesArgs): Grid<Order> {
    return new Grid<Order>({
        container,
        ariaLabel: 'Orders',
        rowData: [...orders],
        getRowId: (order) => order.id,
        // `auto` follows a `next-grid-theme-light` or `next-grid-theme-dark` class on an
        // ancestor (here, the Storybook theme button), otherwise the OS setting.
        // `grid.setTheme()` switches later without recreating the grid.
        theme: args.theme,
        // Compact rows are 22 px instead of 26 px; density is fixed at construction.
        density: args.density,
        defaultColDef: { isSortable: true, isResizable: true },
        columnDefs: [
            { key: 'id', name: 'Order', width: 110 },
            { key: 'customer', name: 'Customer', width: 180 },
            { key: 'product', name: 'Product', width: 130 },
            { key: 'quantity', name: 'Qty', width: 80, cellDataType: 'number' },
            { key: 'total', name: 'Total', width: 110, cellDataType: 'number' },
            { key: 'status', name: 'Status', width: 110 },
        ],
        rowSelection: {
            mode: 'multiple',
            showCheckbox: true,
            checkboxPlacement: 'selectionColumn',
        },
        initialState: { version: 5, pagination: { enabled: true, page: 0, pageSize: 50 } },
    });
}
