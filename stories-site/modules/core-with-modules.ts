// `next-grid-js/core` is the grid without optional modules. Add the ones you use; the others
// stay out of your bundle. Types can still come from `next-grid-js`.
import { Grid } from 'next-grid-js/core';
import { ExportModule } from 'next-grid-js/export';
import { GroupingModule } from 'next-grid-js/grouping';
import 'next-grid-js/styles.css';
import { createSales, type Sale } from '../data';
import type { ExampleHost } from '../story';
import { button, status } from '../ui';

export function coreWithModules({ container, toolbar }: ExampleHost): Grid<Sale> {
    const message = status();
    const grid = new Grid<Sale>({
        container,
        ariaLabel: 'Sales',
        modules: [GroupingModule, ExportModule],
        rowData: createSales(),
        getRowId: (sale) => sale.id,
        columnDefs: [
            { key: 'region', name: 'Region', isVisible: false },
            { key: 'product', name: 'Product', width: 130 },
            { key: 'quarter', name: 'Quarter', width: 100 },
            { key: 'units', name: 'Units', width: 100, cellDataType: 'number' },
            { key: 'revenue', name: 'Revenue', width: 130, cellDataType: 'number' },
        ],
        // GroupingModule: row grouping, trees and their aggregates.
        rowGrouping: { columns: ['region'], autoColumn: { name: 'Region', width: 200 } },
        valueColumns: [{ colId: 'revenue', aggFunc: 'sum' }],
        aggregateFormatter: ({ value }) =>
            typeof value === 'number' ? value.toLocaleString('en') : '',
        // ExportModule: CSV, Excel, JSON and Markdown.
        dataExport: { formats: 'csv' },
    });

    toolbar.append(
        button('Download CSV', () => void grid.downloadExport({ format: 'csv' })),
        // A feature without its module fails with an error that names the module.
        button('Try a pivot without PivotModule', () => {
            try {
                grid.setPivot({
                    rowGroupColumns: ['region'],
                    pivotColumns: ['quarter'],
                    measures: [],
                });
            } catch (error) {
                message.textContent = (error as Error).message;
            }
        }),
        message,
    );
    return grid;
}
