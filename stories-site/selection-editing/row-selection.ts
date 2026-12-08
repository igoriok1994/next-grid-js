import { Grid } from 'next-grid-js';
import { orders, type Order } from '../data';
import type { ExampleHost } from '../story';
import { button, status } from '../ui';

export interface RowSelectionArgs {
    mode: 'single' | 'multiple';
    showCheckbox: boolean;
    selectOnRowClick: boolean;
}

export function rowSelection(
    { container, toolbar }: ExampleHost,
    args: RowSelectionArgs,
): Grid<Order> {
    const selected = status('No orders selected');
    const grid = new Grid<Order>({
        container,
        ariaLabel: 'Orders',
        rowData: [...orders],
        // Selection is kept by row id, so it survives sorting and filtering.
        getRowId: (order) => order.id,
        defaultColDef: { isSortable: true },
        columnDefs: [
            { key: 'id', name: 'Order', width: 130 },
            { key: 'customer', name: 'Customer', width: 180 },
            { key: 'product', name: 'Product', width: 130 },
            { key: 'total', name: 'Total', width: 110, cellDataType: 'number' },
            { key: 'status', name: 'Status', width: 110 },
        ],
        // Space toggles the focused row; Shift+click selects a span in multiple mode.
        rowSelection: {
            mode: args.mode,
            showCheckbox: args.showCheckbox,
            selectOnRowClick: args.selectOnRowClick,
            checkboxPlacement: 'selectionColumn',
        },
        onSelectionChanged: ({ selection }) => {
            // Version 3 is a pivot result selection; this grid has no pivot.
            const ids = selection.version === 3 ? [] : selection.rowIds;
            const first = ids.slice(0, 3).join(', ') + (ids.length > 3 ? ', …' : '');
            selected.textContent = ids.length
                ? `${ids.length} selected: ${first}`
                : 'No orders selected';
        },
    });

    if (args.mode === 'multiple')
        toolbar.append(button('Select all', () => grid.selectAllRows('filtered')));
    toolbar.append(
        button('Select ORD-1005', () => grid.setRowSelected({ rowId: 'ORD-1005' }, true)),
        button('Clear', () => grid.clearRowSelection()),
        selected,
    );
    return grid;
}
