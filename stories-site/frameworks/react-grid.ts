// JSX works the same; this file uses `createElement` so it needs no build step for JSX.
import { createElement as h, useMemo, useState, type ReactElement } from 'react';
import { createRoot } from 'react-dom/client';
import type { ColumnDef, GridDensity } from 'next-grid-js';
import { NextGrid, reactCellRenderer, type CellRendererProps } from 'next-grid-react';
import 'next-grid-js/styles.css';
import { orders, type Order } from '../data';
import type { ExampleHost } from '../story';

// A React component as a cell renderer: it gets the cell's parameters as props.
function Status({ data }: CellRendererProps<Order>): ReactElement {
    const color =
        data.status === 'Cancelled'
            ? '#c25555'
            : data.status === 'Delivered'
              ? '#3fa66b'
              : '#4f8fd8';
    return h('span', { style: { color, fontWeight: 600 } }, data.status);
}

function Orders(): ReactElement {
    const [shippedOnly, setShippedOnly] = useState(false);
    const [density, setDensity] = useState<GridDensity>('default');
    // Changed props update the live grid: new rowData replaces the rows, the grid stays.
    const rowData = useMemo(
        () => (shippedOnly ? orders.filter((order) => order.status === 'Shipped') : [...orders]),
        [shippedOnly],
    );
    // Keep definitions stable with useMemo; a new array would call setColumnDefs.
    const columnDefs = useMemo<ColumnDef<Order>[]>(
        () => [
            { key: 'id', name: 'Order', width: 110, isSortable: true },
            { key: 'customer', name: 'Customer', width: 180, isSortable: true },
            { key: 'total', name: 'Total', width: 110, cellDataType: 'number', isSortable: true },
            { key: 'status', name: 'Status', width: 120, cellRenderer: reactCellRenderer(Status) },
        ],
        [],
    );
    return h(
        'div',
        null,
        h(
            'label',
            { style: { display: 'block', marginBottom: 8 } },
            h('input', {
                type: 'checkbox',
                checked: shippedOnly,
                onChange: () => setShippedOnly(!shippedOnly),
            }),
            ' Shipped only',
        ),
        h(
            'label',
            { style: { display: 'block', marginBottom: 8 } },
            h('input', {
                type: 'checkbox',
                checked: density === 'compact',
                onChange: () => setDensity(density === 'compact' ? 'default' : 'compact'),
            }),
            ' Compact rows',
        ),
        h(NextGrid<Order>, {
            style: { height: 360 },
            ariaLabel: 'Orders',
            rowData,
            columnDefs,
            getRowId: (order: Order) => order.id,
            // rowHeight, headerRowHeight and density change on the live grid too.
            density,
        }),
    );
}

export function reactGrid({ container }: ExampleHost): { destroy(): void } {
    // The grid is destroyed when NextGrid unmounts.
    const root = createRoot(container);
    root.render(h(Orders));
    return { destroy: () => root.unmount() };
}
