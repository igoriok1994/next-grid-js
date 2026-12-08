import { Grid } from 'next-grid-js';
import type { FilterModel } from 'next-grid-js';
import { orders, type Order } from '../data';
import type { ExampleHost } from '../story';
import { checkbox, select, status, textInput } from '../ui';

export function filtersOwnUi({ container, toolbar }: ExampleHost): Grid<Order> {
    const count = status(`${orders.length} of ${orders.length} orders`);
    const grid = new Grid<Order>({
        container,
        ariaLabel: 'Orders',
        rowData: [...orders],
        getRowId: (order) => order.id,
        // Filter models only apply to filterable columns.
        defaultColDef: { isFilterable: true, isSortable: true },
        columnDefs: [
            { key: 'id', name: 'Order', width: 110 },
            { key: 'customer', name: 'Customer', width: 180 },
            { key: 'status', name: 'Status', width: 110 },
            { key: 'total', name: 'Total', width: 110, cellDataType: 'number' },
            { key: 'express', name: 'Express', width: 100, cellDataType: 'boolean' },
        ],
        onModelUpdated: ({ rowCount, totalRowCount }) => {
            count.textContent = `${rowCount} of ${totalRowCount} orders`;
        },
    });

    // The grid has no filter popups: build the UI you need and pass a filter model.
    const filters: Record<string, FilterModel[string]> = {};
    const apply = (colId: string, model: FilterModel[string] | undefined): void => {
        if (model) filters[colId] = model;
        else delete filters[colId];
        grid.setFilterModel({ ...filters });
    };

    toolbar.append(
        textInput('Customer contains', (value) =>
            apply('customer', value ? { type: 'text', operator: 'contains', value } : undefined),
        ),
        select(
            'Status',
            ['Any status', 'New', 'Paid', 'Shipped', 'Delivered', 'Cancelled'],
            (value) =>
                apply(
                    'status',
                    value === 'Any status'
                        ? undefined
                        : { type: 'text', operator: 'equals', value },
                ),
        ),
        select('Total', ['Any total', '> €1,000', '> €10,000'], (value) =>
            apply(
                'total',
                value === 'Any total'
                    ? undefined
                    : {
                          type: 'number',
                          operator: 'greaterThan',
                          value: value === '> €1,000' ? 1_000 : 10_000,
                      },
            ),
        ),
        checkbox('Express only', (checked) =>
            apply(
                'express',
                checked ? { type: 'boolean', operator: 'equals', value: true } : undefined,
            ),
        ),
        count,
    );
    return grid;
}
