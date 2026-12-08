import { Grid } from 'next-grid-js';
import { groupBy, orders, type Order } from '../data';
import type { ExampleHost } from '../story';

// One row type for both: an order, or a month heading that spans the whole row.
type Row = Order | { id: string; month: string; count: number; revenue: number };

const isHeading = (row: Row): row is Extract<Row, { month: string }> => 'month' in row;
const monthOf = (order: Order): string =>
    order.orderDate.toLocaleString('en', { month: 'long', year: 'numeric', timeZone: 'UTC' });

function withMonthHeadings(list: readonly Order[]): Row[] {
    const sorted = [...list].sort((a, b) => a.orderDate.getTime() - b.orderDate.getTime());
    const rows: Row[] = [];
    for (const [month, own] of groupBy(sorted, monthOf)) {
        const revenue = own.reduce((sum, order) => sum + order.total, 0);
        rows.push({ id: month, month, count: own.length, revenue }, ...own);
    }
    return rows;
}

export function fullWidthRows({ container }: ExampleHost): Grid<Row> {
    return new Grid<Row>({
        container,
        ariaLabel: 'Orders by month',
        rowData: withMonthHeadings(orders),
        getRowId: (row) => row.id,
        columnDefs: [
            { colId: 'id', name: 'Order', width: 110, valueGetter: ({ data }) => data.id },
            {
                colId: 'customer',
                name: 'Customer',
                width: 180,
                valueGetter: ({ data }) => (isHeading(data) ? '' : data.customer),
            },
            {
                colId: 'product',
                name: 'Product',
                width: 130,
                valueGetter: ({ data }) => (isHeading(data) ? '' : data.product),
            },
            {
                colId: 'total',
                name: 'Total',
                width: 110,
                valueGetter: ({ data }) => (isHeading(data) ? '' : data.total),
            },
        ],
        // Full-width rows are real rows that render one element across all columns.
        getFullWidth: ({ data }) => isHeading(data),
        fullWidthRenderer: ({ data, document }) => {
            const heading = document.createElement('div');
            heading.style.cssText = 'padding: 6px 12px; font-weight: 600;';
            const paint = (row: Row): void => {
                if (isHeading(row))
                    heading.textContent = `${row.month} · ${row.count} orders · €${row.revenue.toLocaleString('en')}`;
            };
            paint(data);
            return {
                element: heading,
                update: (next) => paint(next.data),
                destroy: () => heading.remove(),
            };
        },
        fullWidthHeight: { estimatedHeight: 34, measureHeight: false },
    });
}
