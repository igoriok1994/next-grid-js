import { Grid } from 'next-grid-js';
import { createEmployees, type Employee } from '../data';
import type { ExampleHost } from '../story';

const money = new Intl.NumberFormat('en', {
    style: 'currency',
    currency: 'EUR',
    maximumFractionDigits: 0,
});

export function treeData({ container }: ExampleHost): Grid<Employee> {
    return new Grid<Employee>({
        container,
        ariaLabel: 'Organization',
        rowData: createEmployees(),
        getRowId: (employee) => employee.id,
        columnDefs: [
            { key: 'title', name: 'Title', width: 190 },
            { key: 'department', name: 'Department', width: 130 },
            {
                key: 'salary',
                name: 'Salary',
                width: 130,
                cellDataType: 'number',
                formatter: ({ value }) => money.format(Number(value)),
            },
            { key: 'startDate', name: 'Started', width: 120, cellDataType: 'date' },
        ],
        // Each row's path places it in the tree. Rows with children are both data and branch.
        // Nested data works too: `{ getChildren: (row) => row.reports }`.
        treeData: {
            getDataPath: (employee) => employee.path,
            autoColumn: { name: 'Employee', width: 260, pinned: 'start' },
        },
        // Branches show the payroll of everyone below them.
        valueColumns: [{ colId: 'salary', aggFunc: 'sum' }],
        defaultExpandedDepth: 'all',
        aggregateFormatter: ({ value }) =>
            typeof value === 'number' ? `Σ ${money.format(value)}` : '',
    });
}
