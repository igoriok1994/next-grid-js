import { Grid } from 'next-grid-js';
import type { ExampleHost } from '../story';
import { button } from '../ui';
import { departments, money, showcaseToolbar } from './kit';
import { projectColumns, projects, type Project } from './project-portfolio';

// The project portfolio grouped by department and status, with budget sums and average
// completion on every group, subtotals and a grand total. Edits recompute the aggregates.
export function hierarchicalPortfolio({ toolbar, container }: ExampleHost): Grid<Project> {
    const grid = new Grid<Project>({
        container,
        ariaLabel: 'Project portfolio by department',
        rowData: projects(),
        getRowId: (project) => project.id,
        // The group column shows department and status, so their own columns are hidden.
        columnDefs: projectColumns.map((column) =>
            'key' in column && (column.key === 'department' || column.key === 'status')
                ? { ...column, isVisible: false }
                : { ...column, pinned: null },
        ),
        rowHeight: 44,
        defaultColDef: {
            isEditable: true,
            isSortable: true,
            isResizable: true,
            isFilterable: true,
        },
        cellSelection: { mode: 'range' },
        history: {},
        rowGrouping: {
            columns: ['department', 'status'],
            autoColumn: { name: 'Department / Status', width: 210, pinned: 'start' },
        },
        valueColumns: [
            { colId: 'budget', aggFunc: 'sum' },
            { colId: 'progress', aggFunc: 'avg' },
        ],
        groupTotals: true,
        grandTotal: true,
        defaultExpandedDepth: 1,
        aggregateFormatter: ({ colId, value }) =>
            value === null || value === undefined
                ? ''
                : colId === 'budget'
                  ? money(value, true)
                  : `${Math.round(Number(value))}%`,
    });
    showcaseToolbar(toolbar, grid, {
        title: 'Portfolio by department',
        noun: 'rows',
        rows: projects,
        filter: { key: 'department', label: 'Department', values: departments },
    });
    toolbar.append(
        button('Expand all', () => grid.expandAllGroups()),
        button('Collapse all', () => grid.collapseAllGroups()),
    );
    return grid;
}
