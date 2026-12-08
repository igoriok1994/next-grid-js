import { Grid } from 'next-grid-js';
import { createSales, type Sale } from '../data';
import type { ExampleHost } from '../story';
import { button } from '../ui';

export interface RowGroupingArgs {
    groupTotals: boolean;
    grandTotal: boolean;
}

export function rowGrouping(
    { container, toolbar }: ExampleHost,
    args: RowGroupingArgs,
): Grid<Sale> {
    const grid = new Grid<Sale>({
        container,
        ariaLabel: 'Sales by region and country',
        rowData: createSales(),
        getRowId: (sale) => sale.id,
        defaultColDef: { isSortable: true, isResizable: true },
        columnDefs: [
            // The group columns are hidden: the auto column shows their values.
            { key: 'region', name: 'Region', isVisible: false },
            { key: 'country', name: 'Country', isVisible: false },
            { key: 'product', name: 'Product', width: 120 },
            { key: 'quarter', name: 'Quarter', width: 100 },
            { key: 'units', name: 'Units', width: 100, cellDataType: 'number' },
            { key: 'revenue', name: 'Revenue', width: 130, cellDataType: 'number' },
        ],
        // Rows are grouped by these columns; the auto column shows the tree.
        rowGrouping: {
            columns: ['region', 'country'],
            autoColumn: { name: 'Market', width: 220, pinned: 'start' },
        },
        // Group rows show these aggregates: sum, avg, min, max, count or your own function.
        valueColumns: [
            { colId: 'units', aggFunc: 'sum' },
            { colId: 'revenue', aggFunc: 'sum' },
        ],
        groupTotals: args.groupTotals,
        grandTotal: args.grandTotal,
        defaultExpandedDepth: 1,
        aggregateFormatter: ({ value }) =>
            typeof value === 'number' ? value.toLocaleString('en') : '',
    });

    toolbar.append(
        button('Expand all', () => grid.expandAllGroups()),
        button('Collapse all', () => grid.collapseAllGroups()),
        button('Group by product', () =>
            grid.setRowGrouping({
                columns: ['product'],
                autoColumn: { name: 'Product', width: 220 },
            }),
        ),
        button('Ungroup', () => grid.setRowGrouping(false)),
    );
    return grid;
}
