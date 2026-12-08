import { Grid } from 'next-grid-js';
import type { ExampleHost } from '../story';
import {
    badge,
    bar,
    between,
    choices,
    departments,
    label,
    money,
    numberEditor,
    oneOf,
    people,
    percentage,
    rowId,
    showcaseToolbar,
} from './kit';

interface Member {
    id: string;
    name: string;
    department: string;
    role: string;
    capacity: number;
    allocated: number;
    rate: number;
}

const roles = ['Principal engineer', 'Brand designer', 'Account manager', 'People partner'];

function members(): Member[] {
    return Array.from({ length: 80 }, (_, i) => ({
        id: rowId('EMP', i),
        name: people[i % 5],
        department: departments[i % 5],
        role: roles[i % 4],
        capacity: [40, 32, 24, 40][i % 4],
        allocated: 12 + ((i * 7) % 36),
        rate: 65 + (i % 12) * 5,
    }));
}

// Workload is computed from two editable columns: edit capacity or allocated hours and the bar
// follows. Over 100% turns red, 90% and more amber.
export function teamCapacity({ toolbar, container }: ExampleHost): Grid<Member> {
    const grid = new Grid<Member>({
        container,
        ariaLabel: 'Team capacity',
        rowData: members(),
        getRowId: (member) => member.id,
        rowHeight: 44,
        defaultColDef: { isSortable: true, isResizable: true, isFilterable: true },
        cellSelection: { mode: 'range' },
        history: {},
        columnDefs: [
            {
                key: 'name',
                name: 'Team member',
                width: 190,
                pinned: 'start',
                cellRenderer: label(),
            },
            {
                key: 'department',
                name: 'Department',
                width: 130,
                isEditable: true,
                cellRenderer: badge(),
                cellEditor: choices(departments),
                valueValidator: oneOf(departments),
            },
            { key: 'role', name: 'Role', width: 170, flex: 1 },
            {
                key: 'capacity',
                name: 'Capacity h',
                width: 110,
                cellDataType: 'number',
                isEditable: true,
                cellEditor: numberEditor('Capacity'),
                valueValidator: between('Capacity', 8, 80),
            },
            {
                key: 'allocated',
                name: 'Allocated h',
                width: 125,
                cellDataType: 'number',
                isEditable: true,
                cellEditor: numberEditor('Allocated hours'),
                valueValidator: between('Allocated hours', 0, 80),
            },
            {
                colId: 'workload',
                name: 'Workload',
                width: 170,
                cellDataType: 'number',
                valueGetter: ({ data }) => (data.allocated / data.capacity) * 100,
                formatter: ({ value }) => percentage(value),
                cellRenderer: bar((p) =>
                    Number(p.value) > 100 ? 'rose' : Number(p.value) >= 90 ? 'amber' : 'green',
                ),
            },
            {
                key: 'rate',
                name: 'Hourly rate',
                width: 120,
                cellDataType: 'number',
                isEditable: true,
                formatter: ({ value }) => money(value),
                cellEditor: numberEditor('Hourly rate', '$'),
                valueValidator: between('Hourly rate', 0, 1000),
            },
        ],
    });
    showcaseToolbar(toolbar, grid, {
        title: 'Team capacity',
        noun: 'people',
        rows: members,
        filter: { key: 'department', label: 'Department', values: departments },
    });
    return grid;
}
