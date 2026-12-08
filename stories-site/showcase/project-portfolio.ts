import { Grid } from 'next-grid-js';
import type { ColumnDef } from 'next-grid-js';
import type { ExampleHost } from '../story';
import {
    badge,
    bar,
    between,
    choices,
    dateEditor,
    dateText,
    day,
    departments,
    label,
    money,
    numberEditor,
    oneOf,
    people,
    person,
    rowId,
    showcaseToolbar,
} from './kit';

export interface Project {
    id: string;
    project: string;
    department: string;
    owner: string;
    status: string;
    progress: number;
    budget: number;
    due: Date;
}

const statuses = ['In progress', 'In review', 'Complete', 'Planned', 'Blocked'];
const names = [
    'Customer portal',
    'Autumn campaign',
    'Partner onboarding',
    'People handbook',
    'Annual forecast',
    'Platform migration',
    'Brand refresh',
    'Expense automation',
];
const regions = ['EMEA', 'APAC', 'LATAM', 'North America'];

export function projects(): Project[] {
    return Array.from({ length: 240 }, (_, i) => {
        const status = statuses[(i * 3 + Math.floor(i / 8)) % 5];
        return {
            id: rowId('PRJ', i),
            project: `${names[i % 8]} · ${regions[Math.floor(i / 8) % 4]}`,
            department: departments[i % 5],
            owner: people[(i + Math.floor(i / 5)) % 5],
            status,
            progress:
                status === 'Complete' ? 100 : status === 'Planned' ? i % 15 : (17 + i * 13) % 95,
            budget: 18_000 + ((i * 7_919) % 190_000),
            due: day((i * 3) % 60),
        };
    });
}

export const projectColumns: ColumnDef<Project>[] = [
    { key: 'project', name: 'Project', width: 230, pinned: 'start', cellRenderer: label() },
    {
        key: 'department',
        name: 'Department',
        width: 130,
        cellRenderer: badge(),
        cellEditor: choices(departments),
        valueValidator: oneOf(departments),
    },
    {
        key: 'owner',
        name: 'Owner',
        width: 160,
        flex: 1,
        cellRenderer: person(),
        cellEditor: choices(people),
        valueValidator: oneOf(people),
    },
    {
        key: 'status',
        name: 'Status',
        width: 125,
        cellRenderer: badge(),
        cellEditor: choices(statuses),
        valueValidator: oneOf(statuses),
    },
    {
        key: 'progress',
        name: 'Completion',
        width: 170,
        cellDataType: 'number',
        formatter: ({ value }) => `${Math.round(Number(value))}%`,
        cellRenderer: bar((p) =>
            Number(p.value) === 100 ? 'green' : p.data?.status === 'Blocked' ? 'rose' : 'blue',
        ),
        valueValidator: between('Completion', 0, 100, true),
    },
    {
        key: 'due',
        name: 'Due date',
        width: 130,
        cellDataType: 'date',
        formatter: ({ value }) => dateText(value),
        cellEditor: dateEditor(),
    },
    {
        key: 'budget',
        name: 'Budget',
        width: 120,
        cellDataType: 'number',
        formatter: ({ value }) => money(value, true),
        cellEditor: numberEditor('Budget', '$'),
        valueValidator: between('Budget', 0, 10_000_000),
    },
];

// Every cell is editable (double-click, Enter or type), ranges copy and paste through the
// system clipboard, and undo covers edits and pastes alike.
export function projectPortfolio({ toolbar, container }: ExampleHost): Grid<Project> {
    const grid = new Grid<Project>({
        container,
        ariaLabel: 'Project portfolio',
        rowData: projects(),
        getRowId: (project) => project.id,
        columnDefs: projectColumns,
        rowHeight: 44,
        defaultColDef: {
            isEditable: true,
            isSortable: true,
            isResizable: true,
            isFilterable: true,
        },
        cellSelection: { mode: 'range' },
        clipboard: {},
        history: {},
    });
    showcaseToolbar(toolbar, grid, {
        title: 'Project portfolio',
        noun: 'projects',
        rows: projects,
        filter: { key: 'department', label: 'Department', values: departments },
    });
    return grid;
}
