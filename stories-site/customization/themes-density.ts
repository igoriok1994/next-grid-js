import { Grid } from 'next-grid-js';
import type { GridDensity } from 'next-grid-js';
import { orders, type Order } from '../data';
import type { ExampleHost } from '../story';
import { select, status } from '../ui';

// `auto`, `24`, `32`, `40` → `null` or a height in pixels.
const height = (value: string): number | null => (value === 'auto' ? null : Number(value));

export function themesDensity({ toolbar, container }: ExampleHost): Grid<Order> {
    const grid = new Grid<Order>({
        container,
        ariaLabel: 'Orders',
        rowData: [...orders],
        getRowId: (order) => order.id,
        // `auto` follows a `next-grid-theme-light` or `next-grid-theme-dark` class on an
        // ancestor (here, the Storybook color scheme button), otherwise the OS setting.
        // `grid.setTheme('dark')` switches later without recreating the grid.
        theme: 'auto',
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
        cellSelection: { mode: 'range' },
    });

    // Sizes change on the live grid: the top row, the selection and the scroll position stay.
    const line = status();
    const show = (): void => {
        line.textContent = `Rows ${grid.getRowHeight()} px · header ${
            grid.getHeaderRowHeight() ?? 'auto'
        } · ${grid.getDensity()}`;
    };
    toolbar.append(
        // Compact uses 22 px body rows and 26 px header rows instead of 26 px and 30 px.
        select('Density', ['default', 'compact'], (value) => {
            grid.setDensity(value as GridDensity);
            show();
        }),
        // `null` returns to the theme's `--next-grid-row-height` token, then to the density.
        select('Row height', ['auto', '24', '32', '40'], (value) => {
            grid.setRowHeight(height(value));
            show();
        }),
        select('Header height', ['auto', '30', '40'], (value) => {
            grid.setHeaderRowHeight(height(value));
            show();
        }),
        line,
    );
    show();
    return grid;
}
