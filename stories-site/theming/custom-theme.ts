import { Grid } from 'next-grid-js';
import { createGridTheme } from 'next-grid-js/themes';
import { orders, type Order } from '../data';
import type { ExampleHost } from '../story';

function colorInput(
    label: string,
    value: string,
    onInput: (color: string) => void,
): HTMLLabelElement {
    const input = document.createElement('input');
    input.type = 'color';
    input.value = value;
    input.addEventListener('input', () => onInput(input.value));
    const wrapper = document.createElement('label');
    wrapper.append(`${label} `, input);
    return wrapper;
}

export function customTheme({ toolbar, container }: ExampleHost): { destroy(): void } {
    // `createGridTheme` returns CSS. Load it after `next-grid-js/styles.css`; the class that
    // the `custom` name produces on an ancestor keeps it from restyling other grids.
    const style = document.createElement('style');
    document.head.append(style);
    container.classList.add('next-grid-look-custom');

    const colors = { accent: '#d9480f', tint: '#8a6f5e' };
    const apply = (): void => {
        style.textContent = createGridTheme({ name: 'custom', ...colors }).css;
    };
    apply();

    toolbar.append(
        colorInput('Accent', colors.accent, (accent) => {
            colors.accent = accent;
            apply();
        }),
        colorInput('Tint', colors.tint, (tint) => {
            colors.tint = tint;
            apply();
        }),
    );

    const grid = new Grid<Order>({
        container,
        ariaLabel: 'Orders',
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
