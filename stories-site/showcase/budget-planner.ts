import { Grid } from 'next-grid-js';
import type { ExampleHost } from '../story';
import {
    badge,
    between,
    choices,
    departments,
    label,
    money,
    numberEditor,
    oneOf,
    people,
    percentage,
    person,
    rowId,
    showcaseToolbar,
} from './kit';

interface Budget {
    id: string;
    category: string;
    owner: string;
    department: string;
    planned: number;
    actual: number;
    period: Date;
}

const categories = [
    'Cloud infrastructure',
    'Campaign spend',
    'Customer research',
    'Office operations',
    'Learning and development',
];
const month = new Intl.DateTimeFormat('en-US', {
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
});

function budgets(): Budget[] {
    return Array.from({ length: 80 }, (_, i) => ({
        id: rowId('BUD', i),
        category: categories[i % 5],
        owner: people[(i + 2) % 5],
        department: departments[i % 5],
        // Every eleventh line has no plan, so "budget used" has nothing to divide by.
        planned: i % 11 === 10 ? 0 : 12_000 + (i % 20) * 2_500,
        actual: 9_000 + (i % 23) * 2_750,
        period: new Date(Date.UTC(2026, 9 + Math.floor(i / 20), 1)),
    }));
}

// Plan against actuals. Variance and budget used are computed; a value getter may return null
// (no plan), and the formatter and renderer show that case on their own.
export function budgetPlanner({ toolbar, container }: ExampleHost): Grid<Budget> {
    const grid = new Grid<Budget>({
        container,
        ariaLabel: 'Budget planner',
        rowData: budgets(),
        getRowId: (budget) => budget.id,
        rowHeight: 44,
        defaultColDef: { isSortable: true, isResizable: true, isFilterable: true },
        cellSelection: { mode: 'range' },
        history: {},
        columnDefs: [
            {
                key: 'category',
                name: 'Cost centre',
                width: 210,
                pinned: 'start',
                cellRenderer: label((p) => `${p.rowId} · ${p.data.department}`),
            },
            {
                key: 'owner',
                name: 'Owner',
                width: 150,
                flex: 1,
                isEditable: true,
                cellRenderer: person(),
                cellEditor: choices(people),
                valueValidator: oneOf(people),
            },
            {
                key: 'planned',
                name: 'Planned',
                width: 120,
                cellDataType: 'number',
                isEditable: true,
                formatter: ({ value }) => money(value, true),
                cellEditor: numberEditor('Planned budget', '$'),
                valueValidator: between('Planned budget', 0, 10_000_000),
            },
            {
                key: 'actual',
                name: 'Actual',
                width: 120,
                cellDataType: 'number',
                isEditable: true,
                formatter: ({ value }) => money(value, true),
                cellEditor: numberEditor('Actual expense', '$'),
                valueValidator: between('Actual expense', 0, 10_000_000),
            },
            {
                colId: 'variance',
                name: 'Variance',
                width: 120,
                cellDataType: 'number',
                valueGetter: ({ data }) => data.actual - data.planned,
                formatter: ({ value }) => `${Number(value) > 0 ? '+' : ''}${money(value, true)}`,
                cellRenderer: badge((p) =>
                    Number(p.value) > 0 ? 'rose' : Number(p.value) < 0 ? 'green' : 'neutral',
                ),
            },
            {
                colId: 'used',
                name: 'Budget used',
                width: 120,
                cellDataType: 'number',
                valueGetter: ({ data }) =>
                    data.planned === 0 ? null : (data.actual / data.planned) * 100,
                formatter: ({ value }) => (value === null ? 'Unplanned' : percentage(value)),
                cellRenderer: badge((p) =>
                    p.value === null ? 'neutral' : Number(p.value) > 100 ? 'rose' : 'green',
                ),
            },
            {
                key: 'period',
                name: 'Period',
                width: 110,
                cellDataType: 'date',
                formatter: ({ value }) => (value instanceof Date ? month.format(value) : ''),
            },
        ],
    });
    showcaseToolbar(toolbar, grid, {
        title: 'Budget planner',
        noun: 'budgets',
        rows: budgets,
        filter: { key: 'department', label: 'Department', values: departments },
    });
    return grid;
}
