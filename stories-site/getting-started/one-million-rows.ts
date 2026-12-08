import { Grid } from 'next-grid-js';
import type { RowSource } from 'next-grid-js';
import type { ExampleHost } from '../story';

interface Reading {
    index: number;
}

const sensors = ['North', 'South', 'East', 'West'];
const time = new Intl.DateTimeFormat('en-GB', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'UTC',
});

// A row source creates rows on demand: only the rows in view are ever requested, so a million
// rows cost no memory up front. Use it for computed or lazily loaded data held on the client.
const readings: RowSource<Reading> = {
    getRowCount: () => 1_000_000,
    getRow: (index) => ({ index }),
    getRowId: (row) => String(row.index),
};

export function oneMillionRows({ container }: ExampleHost): Grid<Reading> {
    return new Grid<Reading>({
        container,
        ariaLabel: 'One million sensor readings',
        rowSource: readings,
        columnDefs: [
            { key: 'index', name: '#', width: 100, cellDataType: 'number' },
            {
                colId: 'sensor',
                name: 'Sensor',
                width: 120,
                valueGetter: ({ data }) => sensors[data.index % sensors.length],
            },
            {
                colId: 'time',
                name: 'Time',
                width: 200,
                cellDataType: 'dateTime',
                valueGetter: ({ data }) => new Date(Date.UTC(2026, 0, 1) + data.index * 60_000),
                formatter: ({ value }) => time.format(value as Date),
            },
            {
                colId: 'temperature',
                name: 'Temperature, °C',
                width: 150,
                cellDataType: 'number',
                valueGetter: ({ data }) => Math.round(Math.sin(data.index / 90) * 120 + 180) / 10,
            },
        ],
    });
}
