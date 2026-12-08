import { Grid } from 'next-grid-js';
import type { CellRendererInstance, CellRendererParams } from 'next-grid-js';
import type { ExampleHost } from '../story';
import {
    badge,
    bar,
    between,
    choices,
    dateEditor,
    dateText,
    day,
    label,
    oneOf,
    people,
    percentage,
    person,
    rangeEditor,
    rowId,
    showcaseToolbar,
} from './kit';

interface Release {
    id: string;
    service: string;
    version: string;
    environment: string;
    owner: string;
    status: string;
    rollout: number;
    enabled: boolean;
    target: Date;
}

const environments = ['Production', 'Staging', 'Development'];
const statuses = ['Rolling out', 'Paused', 'Complete', 'Planned'];
const services = ['Checkout API', 'Identity service', 'Search platform', 'Billing worker'];

function releases(): Release[] {
    return Array.from({ length: 80 }, (_, i) => ({
        id: rowId('REL', i),
        service: services[i % 4],
        version: `${2 + Math.floor(i / 25)}.${8 + (i % 3)}.${1 + (i % 7)}`,
        environment: environments[i % 3],
        owner: people[i % 5],
        status: statuses[i % 4],
        rollout: i % 4 === 2 ? 100 : (i * 11) % 100,
        enabled: i % 3 === 1,
        target: day(i % 28),
    }));
}

// A switch that edits a boolean cell in place: the change goes through `applyCellChanges`, so
// it is validated and undoable like any edit.
function flagSwitch(params: Readonly<CellRendererParams<Release>>): CellRendererInstance<Release> {
    const input = params.document.createElement('input');
    input.type = 'checkbox';
    input.setAttribute('role', 'switch');
    let current = params;
    const paint = (next: Readonly<CellRendererParams<Release>>): boolean => {
        current = next;
        input.checked = next.value === true;
        input.setAttribute('aria-label', `Feature flag ${next.rowId}`);
        return true;
    };
    input.addEventListener('change', () => {
        const result = current.api.applyCellChanges(
            [
                {
                    cell: { row: { rowId: current.rowId }, colId: 'enabled' },
                    newValue: input.checked,
                },
            ],
            { dataEpoch: current.dataEpoch },
        );
        // A rejected change leaves the value as it was.
        if (result.status !== 'applied') input.checked = current.value === true;
    });
    paint(params);
    return { element: input, update: paint, destroy: () => input.remove() };
}

export function releaseControl({ toolbar, container }: ExampleHost): Grid<Release> {
    const grid = new Grid<Release>({
        container,
        ariaLabel: 'Release control',
        rowData: releases(),
        getRowId: (release) => release.id,
        rowHeight: 44,
        defaultColDef: { isSortable: true, isResizable: true, isFilterable: true },
        cellSelection: { mode: 'range' },
        history: {},
        columnDefs: [
            {
                key: 'service',
                name: 'Service',
                width: 180,
                pinned: 'start',
                cellRenderer: label((p) => `v${p.data.version}`),
            },
            {
                key: 'environment',
                name: 'Environment',
                width: 125,
                isEditable: true,
                cellRenderer: badge(),
                cellEditor: choices(environments),
                valueValidator: oneOf(environments),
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
                key: 'status',
                name: 'Status',
                width: 125,
                isEditable: true,
                cellRenderer: badge(),
                cellEditor: choices(statuses),
                valueValidator: oneOf(statuses),
            },
            {
                key: 'rollout',
                name: 'Rollout',
                width: 165,
                cellDataType: 'number',
                isEditable: true,
                formatter: ({ value }) => percentage(value),
                cellRenderer: bar((p) => (Number(p.value) === 100 ? 'green' : 'blue')),
                cellEditor: rangeEditor('Rollout'),
                valueValidator: between('Rollout', 0, 100, true),
            },
            {
                key: 'enabled',
                name: 'Flag',
                width: 90,
                cellDataType: 'boolean',
                // `applyCellChanges` writes only editable columns.
                isEditable: true,
                cellRenderer: flagSwitch,
            },
            {
                key: 'target',
                name: 'Target date',
                width: 130,
                cellDataType: 'date',
                isEditable: true,
                formatter: ({ value }) => dateText(value),
                cellEditor: dateEditor(),
            },
        ],
    });
    showcaseToolbar(toolbar, grid, {
        title: 'Release control',
        noun: 'releases',
        rows: releases,
        filter: { key: 'environment', label: 'Environment', values: environments },
    });
    return grid;
}
