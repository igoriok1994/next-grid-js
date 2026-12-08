import { Grid } from 'next-grid-js';
import type { CellRendererInstance, CellRendererParams } from 'next-grid-js';
import { createOrders, type Order } from '../data';
import type { ExampleHost } from '../story';

const tones: Record<Order['status'], string> = {
    New: '#4f8fd8',
    Paid: '#8a6ad8',
    Shipped: '#d89a3c',
    Delivered: '#3fa66b',
    Cancelled: '#c25555',
};

// A renderer owns its element. Rows are recycled while scrolling: `update` repaints the same
// element for another row and returns true, so the grid keeps it instead of creating a new one.
function statusBadge(params: Readonly<CellRendererParams<Order>>): CellRendererInstance<Order> {
    const badge = params.document.createElement('span');
    badge.style.cssText = 'padding: 1px 8px; border-radius: 9px; color: #fff; font-size: 11px;';
    const paint = (next: Readonly<CellRendererParams<Order>>): boolean => {
        badge.textContent = next.formattedValue;
        badge.style.background = tones[next.data.status];
        return true;
    };
    paint(params);
    return { element: badge, update: paint, destroy: () => badge.remove() };
}

function quantityBar(params: Readonly<CellRendererParams<Order>>): CellRendererInstance<Order> {
    // A native progress bar: accessible, and styled by the browser.
    const bar = params.document.createElement('progress');
    bar.max = 20;
    bar.style.width = '110px';
    const paint = (next: Readonly<CellRendererParams<Order>>): boolean => {
        bar.value = next.data.quantity;
        bar.title = `${next.data.quantity} units`;
        return true;
    };
    paint(params);
    return { element: bar, update: paint, destroy: () => bar.remove() };
}

// Renderers get the grid API too: this one cancels its order.
function cancelButton(params: Readonly<CellRendererParams<Order>>): CellRendererInstance<Order> {
    const button = params.document.createElement('button');
    button.type = 'button';
    button.textContent = 'Cancel';
    button.style.cssText = 'font-size: 11px; padding: 0 8px;';
    let current = params;
    const paint = (next: Readonly<CellRendererParams<Order>>): boolean => {
        current = next;
        button.disabled = next.data.status === 'Cancelled';
        return true;
    };
    button.addEventListener('click', () =>
        current.api.applyRowTransaction({
            update: [{ rowId: current.rowId, data: { ...current.data, status: 'Cancelled' } }],
        }),
    );
    paint(params);
    return { element: button, update: paint, destroy: () => button.remove() };
}

export function cellRenderers({ container }: ExampleHost): Grid<Order> {
    return new Grid<Order>({
        container,
        ariaLabel: 'Orders',
        rowData: createOrders(100),
        getRowId: (order) => order.id,
        columnDefs: [
            { key: 'id', name: 'Order', width: 110 },
            { key: 'customer', name: 'Customer', width: 180 },
            { key: 'status', name: 'Status', width: 120, cellRenderer: statusBadge },
            { key: 'quantity', name: 'Quantity', width: 140, cellRenderer: quantityBar },
            {
                colId: 'action',
                name: 'Action',
                width: 100,
                valueGetter: () => '',
                cellRenderer: cancelButton,
            },
        ],
    });
}
