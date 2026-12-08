import { Grid } from 'next-grid-js';
import type { CellSpan } from 'next-grid-js';
import type { ExampleHost } from '../story';

interface Slot {
    time: string;
    orion: string;
    vega: string;
    lyra: string;
}

const times = [
    '09:00',
    '09:30',
    '10:00',
    '10:30',
    '11:00',
    '11:30',
    '12:00',
    '12:30',
    '13:00',
    '13:30',
];
const slots: Slot[] = times.map((time) => ({ time, orion: '', vega: '', lyra: '' }));
const book = (room: keyof Omit<Slot, 'time'>, from: string, title: string): void => {
    slots[times.indexOf(from)][room] = title;
};
book('orion', '09:00', 'Planning');
book('vega', '09:30', 'Design review');
book('orion', '11:00', 'Customer call');
book('lyra', '10:00', 'All hands');
book('vega', '13:00', 'Retro');

// A span merges a rectangle of cells into its first cell. Rows are addressed by row id.
const meeting = (spanId: string, colIds: string[], from: string, slotCount: number): CellSpan => {
    const rows = times
        .slice(times.indexOf(from), times.indexOf(from) + slotCount)
        .map((rowId) => ({ rowId }));
    return { spanId, anchor: { row: rows[0], colId: colIds[0] }, rows, colIds };
};

export function cellSpans({ container }: ExampleHost): Grid<Slot> {
    return new Grid<Slot>({
        container,
        ariaLabel: 'Room bookings',
        rowData: slots,
        getRowId: (slot) => slot.time,
        columnDefs: [
            { key: 'time', name: 'Time', width: 90, pinned: 'start' },
            { key: 'orion', name: 'Orion', width: 180 },
            { key: 'vega', name: 'Vega', width: 180 },
            { key: 'lyra', name: 'Lyra', width: 180 },
        ],
        cellSpans: [
            meeting('planning', ['orion'], '09:00', 3),
            meeting('design', ['vega'], '09:30', 2),
            meeting('call', ['orion'], '11:00', 2),
            // Two rooms and two hours at once.
            meeting('all-hands', ['lyra'], '10:00', 4),
            meeting('retro', ['vega', 'lyra'], '13:00', 2),
        ],
    });
}
