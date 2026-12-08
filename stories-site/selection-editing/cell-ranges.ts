import { Grid } from 'next-grid-js';
import { orders, type Order } from '../data';
import type { ExampleHost } from '../story';
import { button, status } from '../ui';

const byId = new Map(orders.map((order) => [order.id, order]));

export function cellRanges({ container, toolbar }: ExampleHost): Grid<Order> {
    const summary = status('Drag across cells; hold Ctrl to add a range');
    const grid = new Grid<Order>({
        container,
        ariaLabel: 'Orders',
        rowData: [...orders],
        getRowId: (order) => order.id,
        columnDefs: [
            { key: 'id', name: 'Order', width: 110 },
            { key: 'customer', name: 'Customer', width: 170 },
            { key: 'quantity', name: 'Qty', width: 80, cellDataType: 'number' },
            { key: 'price', name: 'Price', width: 100, cellDataType: 'number' },
            { key: 'total', name: 'Total', width: 110, cellDataType: 'number' },
            { key: 'status', name: 'Status', width: 110 },
        ],
        // Drag, Shift+click or Shift+arrows extend a range; Ctrl+click starts another one.
        cellSelection: { mode: 'range', maxRanges: 4 },
        // A status bar: count the selected cells and sum the numeric ones.
        onSelectionChanged: ({ selection }) => {
            if (selection.version === 3) return;
            let cells = 0;
            let sum = 0;
            for (const range of selection.ranges) {
                // With `getRowId` the ranges list their rows by id.
                if (range.rows.kind !== 'ids') continue;
                for (const rowId of range.rows.rowIds)
                    for (const colId of range.colIds) {
                        cells++;
                        const value = byId.get(rowId)?.[colId as keyof Order];
                        if (typeof value === 'number') sum += value;
                    }
            }
            summary.textContent = cells ? `${cells} cells, sum ${sum.toLocaleString('en')}` : '';
        },
    });

    toolbar.append(
        button('Select Qty to Total of the first 5 rows', () =>
            grid.setCellRange(
                { row: { displayIndex: 0 }, colId: 'quantity' },
                { row: { displayIndex: 4 }, colId: 'total' },
            ),
        ),
        button('Clear', () => grid.clearCellSelection()),
        summary,
    );
    return grid;
}
