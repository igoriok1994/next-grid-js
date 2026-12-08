import { Grid } from 'next-grid-js';
import { orders, type Order } from '../data';
import type { ExampleHost } from '../story';

// Colors, fonts and sizes are `--next-grid-*` custom properties. Override them for
// `.grid-container` in a stylesheet loaded after `next-grid-js/styles.css`, here scoped to one
// grid with a class on its container.
const brandCss = `
.brand-grid .grid-container {
    --next-grid-font-family: Georgia, 'Times New Roman', serif;
    --next-grid-font-size: 13px;
    --next-grid-border-radius: 2px;
    --next-grid-bg-color: #fffaf2;
    --next-grid-row-bg: #fffaf2;
    --next-grid-row-alt-bg: #fbf1e1;
    --next-grid-row-hover-bg: #f5e3c4;
    --next-grid-header-bg: #5b3a1e;
    --next-grid-header-text: #fff4e3;
    --next-grid-header-hover-bg: #74502f;
    --next-grid-header-hover-text: #ffffff;
    --next-grid-header-sorted-text: #ffd28a;
    --next-grid-text-primary: #3b2a1a;
    --next-grid-border-color: #c9a77c;
    --next-grid-cell-border-color: #ead7bb;
    --next-grid-focus-color: #c0571f;
    --next-grid-cell-selected-bg: #f6d3a8;
    --next-grid-cell-selected-border: #c0571f;
}`;

export function brandTheme({ container }: ExampleHost): { destroy(): void } {
    const style = document.createElement('style');
    style.textContent = brandCss;
    document.head.append(style);
    container.classList.add('brand-grid');

    const grid = new Grid<Order>({
        container,
        ariaLabel: 'Orders',
        // Light is the base the brand colors replace.
        theme: 'light',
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
        cellSelection: { mode: 'range' },
    });
    return {
        destroy: () => {
            grid.destroy();
            style.remove();
        },
    };
}
