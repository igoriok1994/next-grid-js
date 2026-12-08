import { Grid } from 'next-grid-js';
import type { ViewportDatasource, ViewportRowsRequest } from 'next-grid-js';
import { seededRandom } from '../data';
import type { ExampleHost } from '../story';

interface Quote {
    symbol: string;
    price: number;
    change: number;
    volume: number;
}

const COUNT = 1_000;
const random = seededRandom(5);
const prices = Array.from({ length: COUNT }, () => 20 + random() * 480);
const opens = [...prices];
const volumes = new Array<number>(COUNT).fill(0);

// A live feed: the grid reports which rows are in view, and the feed pushes those rows whenever
// they change. Rows outside the viewport are never sent; a real feed would subscribe a socket.
const feed: ViewportDatasource<Quote> = {
    connect: (consumer) => {
        let request: Readonly<ViewportRowsRequest> | null = null;
        let version = 0;
        const push = (): void => {
            if (!request) return;
            const last = Math.min(request.lastRow, COUNT - 1);
            const rows: Quote[] = [];
            for (let index = request.firstRow; index <= last; index++)
                rows.push({
                    symbol: `TCK${String(index).padStart(4, '0')}`,
                    price: prices[index],
                    change: ((prices[index] - opens[index]) / opens[index]) * 100,
                    volume: volumes[index],
                });
            const rowCount = { kind: 'final' as const, count: COUNT };
            consumer.push({
                generation: request.generation,
                version: ++version,
                startRow: request.firstRow,
                rows,
                rowCount,
            });
        };
        const timer = setInterval(() => {
            for (let tick = 0; tick < 200; tick++) {
                const index = Math.floor(Math.random() * COUNT);
                prices[index] *= 1 + (Math.random() - 0.5) / 50;
                volumes[index] += Math.floor(Math.random() * 500);
            }
            push();
        }, 500);
        return {
            setViewport: (next) => {
                request = next;
                push();
            },
            destroy: () => clearInterval(timer),
        };
    },
};

export function liveViewport({ container }: ExampleHost): Grid<Quote> {
    return new Grid<Quote>({
        container,
        ariaLabel: 'Live quotes',
        rowModelType: 'viewport',
        viewportDatasource: feed,
        viewportOptions: { initialRowCount: { kind: 'final', count: COUNT } },
        getRowId: (quote) => quote.symbol,
        columnDefs: [
            { key: 'symbol', name: 'Symbol', width: 120 },
            {
                key: 'price',
                name: 'Price',
                width: 120,
                cellDataType: 'number',
                formatter: ({ value }) => Number(value).toFixed(2),
            },
            {
                key: 'change',
                name: 'Change',
                width: 120,
                cellDataType: 'number',
                formatter: ({ value }) =>
                    `${Number(value) >= 0 ? '▲' : '▼'} ${Math.abs(Number(value)).toFixed(2)}%`,
            },
            {
                key: 'volume',
                name: 'Volume',
                width: 130,
                cellDataType: 'number',
                formatter: ({ value }) => Number(value).toLocaleString('en'),
            },
        ],
    });
}
