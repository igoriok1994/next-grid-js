import { Grid } from 'next-grid-js';
import type { CellRendererInstance, CellRendererParams } from 'next-grid-js';
import type { ExampleHost } from '../story';
import { badge, choices, label, oneOf, people, person, rowId, showcaseToolbar } from './kit';
import type { Tone } from './kit';

interface Ticket {
    id: string;
    subject: string;
    priority: string;
    assignee: string;
    status: string;
    due: Date;
}

const priorities = ['Critical', 'High', 'Normal', 'Low'];
const statuses = ['Open', 'In review', 'Closed'];
const subjects = ['Export job stuck', 'Invoice mismatch', 'Login assistance', 'Workspace access'];
// A fixed "now", so the SLA column reads the same on every visit.
const now = Date.UTC(2026, 9, 18, 12);

function tickets(): Ticket[] {
    return Array.from({ length: 80 }, (_, i) => ({
        id: rowId('TKT', i),
        subject: `${subjects[i % 4]} #${100 + i}`,
        priority: priorities[i % 4],
        assignee: people[i % 5],
        status: statuses[i % 3],
        due: new Date(now + (i % 5 === 0 ? -45 : 30 + i * 12) * 60_000),
    }));
}

function sla(due: unknown): string {
    if (!(due instanceof Date)) return 'Closed';
    const minutes = Math.round((due.getTime() - now) / 60_000);
    const hours = Math.floor(Math.abs(minutes) / 60);
    const text = hours ? `${hours}h ${Math.abs(minutes) % 60}m` : `${Math.abs(minutes)}m`;
    return minutes < 0 ? `${text} overdue` : text;
}

function slaTone(due: unknown): Tone {
    if (!(due instanceof Date)) return 'neutral';
    const left = due.getTime() - now;
    return left < 0 ? 'rose' : left < 2 * 3_600_000 ? 'amber' : 'green';
}

// A row action: the button writes through `applyCellChanges`, so the change is validated,
// recorded in the undo history and reported like an edit.
function closeButton(params: Readonly<CellRendererParams<Ticket>>): CellRendererInstance<Ticket> {
    const button = params.document.createElement('button');
    button.type = 'button';
    let current = params;
    const paint = (next: Readonly<CellRendererParams<Ticket>>): boolean => {
        current = next;
        button.disabled = next.data.status === 'Closed';
        button.textContent = button.disabled ? 'Closed' : 'Close';
        button.setAttribute('aria-label', `Close ${next.rowId}`);
        return true;
    };
    button.addEventListener('click', () =>
        current.api.applyCellChanges(
            [{ cell: { row: { rowId: current.rowId }, colId: 'status' }, newValue: 'Closed' }],
            { dataEpoch: current.dataEpoch },
        ),
    );
    paint(params);
    return { element: button, update: paint, destroy: () => button.remove() };
}

export function supportQueue({ toolbar, container }: ExampleHost): Grid<Ticket> {
    const grid = new Grid<Ticket>({
        container,
        ariaLabel: 'Support queue',
        rowData: tickets(),
        getRowId: (ticket) => ticket.id,
        rowHeight: 44,
        defaultColDef: { isSortable: true, isResizable: true, isFilterable: true },
        cellSelection: { mode: 'range' },
        history: {},
        columnDefs: [
            { key: 'subject', name: 'Ticket', width: 220, pinned: 'start', cellRenderer: label() },
            {
                key: 'priority',
                name: 'Priority',
                width: 110,
                isEditable: true,
                cellRenderer: badge(),
                cellEditor: choices(priorities),
                valueValidator: oneOf(priorities),
            },
            {
                key: 'assignee',
                name: 'Assignee',
                width: 170,
                flex: 1,
                isEditable: true,
                cellRenderer: person(),
                cellEditor: choices(people),
                valueValidator: oneOf(people),
            },
            {
                key: 'status',
                name: 'Status',
                width: 120,
                isEditable: true,
                cellRenderer: badge(),
                cellEditor: choices(statuses),
                valueValidator: oneOf(statuses),
            },
            {
                colId: 'sla',
                name: 'SLA',
                width: 140,
                cellDataType: 'dateTime',
                // Closed tickets have no deadline; sorting puts them last.
                valueGetter: ({ data }) => (data.status === 'Closed' ? null : data.due),
                formatter: ({ value }) => sla(value),
                cellRenderer: badge((p) => slaTone(p.value)),
            },
            {
                colId: 'action',
                name: 'Action',
                width: 100,
                isSortable: false,
                isFilterable: false,
                valueGetter: ({ data }) => data.status,
                cellRenderer: closeButton,
            },
        ],
    });
    showcaseToolbar(toolbar, grid, {
        title: 'Support queue',
        noun: 'tickets',
        rows: tickets,
        filter: { key: 'priority', label: 'Priority', values: priorities },
    });
    return grid;
}
