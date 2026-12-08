import { Grid } from 'next-grid-js';
import type { CellEditorInstance, CellEditorParams } from 'next-grid-js';
import { createOrders, type Order } from '../data';
import type { ExampleHost } from '../story';

const statuses: readonly Order['status'][] = ['New', 'Paid', 'Shipped', 'Delivered', 'Cancelled'];

// An editor returns its element and `getValue`; the grid places it over the cell, commits on
// Enter or Tab and cancels on Escape.
function statusEditor(params: Readonly<CellEditorParams<Order>>): CellEditorInstance {
    const select = params.document.createElement('select');
    select.append(...statuses.map((status) => new Option(status, status)));
    select.value = String(params.value);
    return { element: select, getValue: () => select.value, destroy: () => select.remove() };
}

// The value an editor returns is parsed by the column's type, so a number editor can return
// the input's text.
function quantityEditor(params: Readonly<CellEditorParams<Order>>): CellEditorInstance {
    const input = params.document.createElement('input');
    input.type = 'number';
    input.min = '1';
    input.max = '100';
    input.value = String(params.value);
    return {
        element: input,
        getValue: () => input.value,
        destroy: () => input.remove(),
        // Runs before commit; a message keeps the editor open.
        validate: (value) => (Number(value) >= 1 && Number(value) <= 100 ? null : 'From 1 to 100'),
    };
}

function dateEditor(params: Readonly<CellEditorParams<Order>>): CellEditorInstance {
    const input = params.document.createElement('input');
    input.type = 'date';
    input.value = params.value instanceof Date ? params.value.toISOString().slice(0, 10) : '';
    return { element: input, getValue: () => input.value, destroy: () => input.remove() };
}

export function customEditors({ container }: ExampleHost): Grid<Order> {
    return new Grid<Order>({
        container,
        ariaLabel: 'Orders',
        rowData: createOrders(100),
        getRowId: (order) => order.id,
        defaultColDef: { isEditable: true },
        columnDefs: [
            { key: 'id', name: 'Order', width: 110, isEditable: false },
            { key: 'customer', name: 'Customer', width: 180 },
            { key: 'status', name: 'Status', width: 140, cellEditor: statusEditor },
            {
                key: 'quantity',
                name: 'Qty',
                width: 100,
                cellDataType: 'number',
                cellEditor: quantityEditor,
            },
            {
                key: 'orderDate',
                name: 'Ordered',
                width: 150,
                cellDataType: 'date',
                cellEditor: dateEditor,
            },
        ],
    });
}
