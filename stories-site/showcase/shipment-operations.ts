import { Grid } from 'next-grid-js';
import type { CellSpan, RowContentParams } from 'next-grid-js';
import type { ExampleHost } from '../story';
import { button, status } from '../ui';

interface Shipment {
    id: string;
    dispatch: string;
    packing: string;
    carrier: string;
    route: string;
    arrival: string;
}

const carriers = ['Freight', 'Courier', 'Rail'];
const packing = ['Packed', 'Picking', 'Waiting'];
const routes = ['North', 'East', 'Coastal'];
const days = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'];

function shipments(): Shipment[] {
    return Array.from({ length: 60 }, (_, i) => ({
        id: String(i + 1),
        dispatch: i < 3 ? 'Morning window · 06:00–09:00' : `Window ${(i % 6) + 1}`,
        packing: packing[i % 3],
        carrier: carriers[i % 3],
        route: routes[i % 3],
        arrival: days[i % 5],
    }));
}

function notice(text: string) {
    return ({ document }: Readonly<RowContentParams<Shipment>>) => {
        const element = document.createElement('div');
        element.style.cssText = 'padding: 10px 12px; font-style: italic;';
        element.textContent = text;
        return { element, destroy: () => element.remove() };
    };
}

// Several layout features in one grid: pinned columns at both edges, pinned rows above and
// below, a taller row, a full-width notice row, a detail panel under shipment 1, and one
// dispatch window that spans three rows and two columns.
export function shipmentOperations({ toolbar, container }: ExampleHost): Grid<Shipment> {
    const rows = shipments();
    const morning: CellSpan = {
        spanId: 'morning-window',
        anchor: { row: { rowId: '1' }, colId: 'dispatch' },
        rows: [{ rowId: '1' }, { rowId: '2' }, { rowId: '3' }],
        colIds: ['dispatch', 'packing'],
    };
    const grid = new Grid<Shipment>({
        container,
        ariaLabel: 'Shipment operations',
        rowData: rows,
        getRowId: (shipment) => shipment.id,
        columnDefs: [
            { key: 'id', name: 'Shipment', width: 100, pinned: 'start' },
            { key: 'dispatch', name: 'Dispatch window', width: 230 },
            { key: 'packing', name: 'Packing', width: 120 },
            { key: 'carrier', name: 'Carrier', width: 120 },
            { key: 'route', name: 'Route', width: 120, flex: 1 },
            { key: 'arrival', name: 'Arrival', width: 120, pinned: 'end' },
        ],
        pinnedRows: {
            top: [
                {
                    id: 'brief',
                    data: { ...rows[0], id: 'Shift brief', dispatch: 'North dock opens at 06:00' },
                },
            ],
            bottom: [
                {
                    id: 'handoff',
                    data: { ...rows[0], id: 'Handoff', dispatch: 'File manifests before 17:00' },
                },
            ],
        },
        variableRowHeights: {
            getHeight: (params) => (params.kind === 'data' && params.data.id === '5' ? 52 : 36),
        },
        getFullWidth: ({ data }) => data.id === '8',
        fullWidthHeight: { estimatedHeight: 44 },
        fullWidthRenderer: notice('Dock notice · Bay 2 is reserved for the afternoon handoff.'),
        detail: {
            isMaster: ({ data }) => data.id === '1',
            estimatedHeight: 60,
            renderer: notice(
                'Shipment 1 checklist · Inspect the seal and bring the signed manifest.',
            ),
        },
        cellSpans: [morning],
    });
    // A span cannot cross an open detail panel: the grid suspends it and reports why.
    const state = status();
    const update = (): void => {
        state.textContent = grid.getCellSpanState().active.length
            ? 'Shipments 1–3 share the morning window'
            : 'The shared window is suspended while the shipment 1 detail is open';
    };
    toolbar.append(
        button('Toggle shipment 1 detail', () =>
            grid.setDetailExpanded({ rowId: '1' }, grid.getDetailState().expanded.length === 0),
        ),
        state,
    );
    grid.addEventListener('cellSpansChanged', update);
    grid.addEventListener('detailChanged', update);
    update();
    return grid;
}
