import { Grid } from 'next-grid-js';
import { groupBy, orders, type Order } from '../data';
import type { ExampleHost } from '../story';

interface Customer {
    name: string;
    country: string;
    orders: Order[];
    revenue: number;
}

const customers: Customer[] = [...groupBy(orders, (order) => order.customer)].map(
    ([name, own]) => ({
        name,
        country: own[0].country,
        orders: own,
        revenue: own.reduce((sum, order) => sum + order.total, 0),
    }),
);

export function masterDetail({ container }: ExampleHost): Grid<Customer> {
    const grid = new Grid<Customer>({
        container,
        ariaLabel: 'Customers',
        rowData: customers,
        getRowId: (customer) => customer.name,
        columnDefs: [
            { key: 'name', name: 'Customer', width: 220 },
            { key: 'country', name: 'Country', width: 130 },
            {
                colId: 'count',
                name: 'Orders',
                width: 100,
                valueGetter: ({ data }) => data.orders.length,
            },
            { key: 'revenue', name: 'Revenue', width: 130, cellDataType: 'number' },
        ],
        // Masters get a toggle; the detail is any element, here a grid of the customer's orders.
        detail: {
            isMaster: ({ data }) => data.orders.length > 0,
            estimatedHeight: 220,
            renderer: ({ data, document, registerChild }) => {
                const element = document.createElement('div');
                element.style.cssText =
                    'height: 200px; padding: 10px 10px 10px 40px; box-sizing: border-box;';
                const child = new Grid<Order>({
                    container: element,
                    ariaLabel: `Orders of ${data.name}`,
                    rowData: data.orders,
                    getRowId: (order) => order.id,
                    columnDefs: [
                        { key: 'id', name: 'Order', width: 110 },
                        { key: 'product', name: 'Product', width: 130 },
                        { key: 'quantity', name: 'Qty', width: 80, cellDataType: 'number' },
                        { key: 'total', name: 'Total', width: 110, cellDataType: 'number' },
                        { key: 'status', name: 'Status', width: 110 },
                    ],
                });
                // The parent destroys registered children when the detail closes or scrolls away.
                registerChild(child);
                return { element, destroy: () => element.remove() };
            },
        },
    });
    grid.setDetailExpanded({ rowId: customers[0].name }, true);
    return grid;
}
