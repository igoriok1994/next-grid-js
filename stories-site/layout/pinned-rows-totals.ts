import { Grid } from 'next-grid-js';
import { orders, type Order } from '../data';
import type { ExampleHost } from '../story';
import { button } from '../ui';

const format = ({ value }: { value: unknown }): string =>
    typeof value === 'number' ? value.toLocaleString('en') : '';

export function pinnedRowsTotals({ container, toolbar }: ExampleHost): Grid<Order> {
    const target: Order = {
        ...orders[0],
        id: 'target',
        customer: 'Quarter target',
        product: '',
        quantity: 2_000,
        total: 2_000_000,
    };
    const grid = new Grid<Order>({
        container,
        ariaLabel: 'Orders by status',
        rowData: [...orders],
        getRowId: (order) => order.id,
        columnDefs: [
            { key: 'status', name: 'Status', isVisible: false },
            { key: 'customer', name: 'Customer', width: 180 },
            { key: 'product', name: 'Product', width: 130 },
            { key: 'quantity', name: 'Qty', width: 90, cellDataType: 'number', formatter: format },
            { key: 'total', name: 'Total', width: 120, cellDataType: 'number', formatter: format },
        ],
        rowGrouping: { columns: ['status'], autoColumn: { name: 'Status', width: 180 } },
        valueColumns: [
            { colId: 'quantity', aggFunc: 'sum' },
            { colId: 'total', aggFunc: 'sum' },
        ],
        grandTotal: true,
        aggregateFormatter: format,
        // Rows you supply stay above or below the body while it scrolls.
        pinnedRows: { top: [{ id: 'target', data: target }] },
        // Totals the grid computes can be pinned too: `move` takes them out of the body.
        pinnedTotals: { grand: 'bottom', placement: 'move' },
    });

    toolbar.append(
        button('Totals in the body', () => grid.setPinnedTotals(false)),
        button('Pin the grand total', () =>
            grid.setPinnedTotals({ grand: 'bottom', placement: 'move' }),
        ),
        button('Remove the target row', () => grid.setPinnedRows('top', [])),
    );
    return grid;
}
