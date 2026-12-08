import { Grid } from 'next-grid-js';
import { createOrders, type Order } from '../data';
import type { ExampleHost } from '../story';
import { button, status } from '../ui';

export function clipboardFillUndo({ container, toolbar }: ExampleHost): Grid<Order> {
    const counts = status();
    const undo = button('Undo', () => grid.undo());
    const redo = button('Redo', () => grid.redo());
    const grid = new Grid<Order>({
        container,
        ariaLabel: 'Orders',
        rowData: createOrders(100),
        getRowId: (order) => order.id,
        defaultColDef: { isEditable: true },
        columnDefs: [
            { key: 'id', name: 'Order', width: 110, isEditable: false },
            { key: 'customer', name: 'Customer', width: 170 },
            { key: 'product', name: 'Product', width: 120 },
            { key: 'quantity', name: 'Qty', width: 80, cellDataType: 'number' },
            { key: 'price', name: 'Price', width: 100, cellDataType: 'number' },
            { key: 'status', name: 'Status', width: 110 },
        ],
        // Ctrl+C copies the ranges as TSV, Ctrl+V pastes from Excel or Sheets, Delete clears.
        // Drag the handle at a range's corner to fill; Ctrl+Z and Ctrl+Y undo and redo.
        // Right-click a cell for the same commands in a menu.
        cellSelection: { mode: 'range' },
        clipboard: { copyMode: 'formatted' },
        fill: { showHandle: true },
        history: { maxEntries: 50 },
    });
    // `historyChanged` has no constructor option; listen with addEventListener.
    grid.addEventListener('historyChanged', ({ history }) => {
        undo.disabled = history.undoCount === 0;
        redo.disabled = history.redoCount === 0;
        counts.textContent = `${history.undoCount} to undo, ${history.redoCount} to redo`;
    });
    undo.disabled = redo.disabled = true;
    toolbar.append(undo, redo, counts);
    return grid;
}
