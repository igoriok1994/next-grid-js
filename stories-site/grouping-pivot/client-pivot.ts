import { Grid } from 'next-grid-js';
import type { PivotOptions } from 'next-grid-js';
import { createSales, type Sale } from '../data';
import type { ExampleHost } from '../story';
import { button } from '../ui';

// Regions down the side, quarters across the top, revenue and units in the cells.
const byQuarter: PivotOptions = {
    rowGroupColumns: ['region', 'country'],
    pivotColumns: ['quarter'],
    measures: [
        { measureId: 'revenue', colId: 'revenue', aggFunc: 'sum' },
        { measureId: 'units', colId: 'units', aggFunc: 'sum' },
    ],
    rowTotals: true,
    columnTotals: true,
};

export function clientPivot({ container, toolbar }: ExampleHost): Grid<Sale> {
    const grid = new Grid<Sale>({
        container,
        ariaLabel: 'Sales pivot',
        rowData: createSales(),
        getRowId: (sale) => sale.id,
        // The source columns; pivot reads them by colId and generates the result columns.
        columnDefs: [
            { key: 'region', name: 'Region' },
            { key: 'country', name: 'Country' },
            { key: 'product', name: 'Product' },
            { key: 'quarter', name: 'Quarter' },
            { key: 'units', name: 'Units', cellDataType: 'number' },
            { key: 'revenue', name: 'Revenue', cellDataType: 'number' },
        ],
        pivot: byQuarter,
        pivotValueFormatter: ({ value }) =>
            typeof value === 'number' ? value.toLocaleString('en') : '',
    });

    toolbar.append(
        button('By quarter', () => grid.setPivot(byQuarter)),
        button('Products by region', () =>
            grid.setPivot({
                rowGroupColumns: ['product'],
                pivotColumns: ['region'],
                measures: [{ measureId: 'revenue', colId: 'revenue', aggFunc: 'sum' }],
                rowTotals: true,
            }),
        ),
        // Leaving pivot shows the source rows again.
        button('Source rows', () => grid.setPivot(false)),
    );
    return grid;
}
