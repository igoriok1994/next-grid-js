import { Grid } from '../../../src/grid/FullGrid';
import type {
    CellEditorInstance,
    CellRendererInstance,
    CellSpan,
    ColumnDef,
    RemoteRowsResult,
    ViewportSubscription,
} from '../../../src/types';
import '../../../src/styles/grid.scss';

interface Row {
    id: string;
    values?: Readonly<Record<string, unknown>>;
}

export const members = Object.freeze(Array.from({ length: 8 }, (_, index) => `c${index}`));
export const reads: string[] = [];
export const mounted: string[] = [];
export const disposed: string[] = [];
export const writes: string[] = [];
export const editors: string[] = [];
export let requests = 0;
export const declaration: Readonly<CellSpan> = {
    spanId: 'wide',
    anchor: { row: { rowId: 'merged' }, colId: members[0] },
    rows: [{ rowId: 'merged' }],
    colIds: members,
};

const parameters = new URLSearchParams(location.search);
const columns: ColumnDef<Row>[] = Array.from({ length: 14 }, (_, index) => ({
    colId: `c${index}`,
    name: `Column ${index}`,
    width: 90,
    valueGetter: ({ data, colId }): unknown => {
        reads.push(`${data.id}:${index}`);
        if (index === 0 && data.id === 'merged' && parameters.has('error'))
            throw new Error('Controlled anchor failure');
        if (data.values && colId in data.values) return data.values[colId];
        return data.id === 'merged' ? `${'Wide sample '.repeat(7)}${index}` : 'ordinary';
    },
    isEditable: true,
    valueSetter: ({ data, colId, newValue }): Row => {
        writes.push(colId);
        return { ...data, values: { ...data.values, [colId]: newValue } };
    },
    cellEditor: ({ document, colId, value }): CellEditorInstance => {
        const element = document.createElement('input');
        element.value = String(value ?? '');
        return {
            element,
            getValue: (): string => element.value,
            mount(): void {
                editors.push(`mount:${colId}`);
            },
            destroy(): void {
                editors.push(`destroy:${colId}`);
            },
        };
    },
    cellRenderer: ({ document, formattedValue, rowId, colId }): CellRendererInstance<Row> => {
        const id = `${rowId}:${colId}`;
        const element = document.createElement('span');
        element.textContent = formattedValue;
        element.dataset.renderer = id;
        return {
            element,
            mount(): void {
                mounted.push(id);
            },
            destroy(): void {
                disposed.push(id);
            },
        };
    },
}));

export function createGrid(): Grid<Row> {
    const base = {
        container: document.querySelector<HTMLElement>('#grid')!,
        columnDefs: columns,
        direction: parameters.has('rtl') ? 'rtl' : 'ltr',
        columnOverscan: 0,
        cellSelection: { mode: 'range' },
        clipboard: {},
    } as const;
    const source = parameters.get('source');
    const rows = Array.from({ length: 200 }, (_, index) => ({
        id: index === 0 ? 'merged' : index === 1 ? 'ordinary' : String(index),
    }));
    if (source === 'direct') {
        const scaled = parameters.has('scaled');
        return new Grid<Row>({
            ...base,
            rowHeight: scaled ? 41 : undefined,
            generateRowId: 'index',
            rowSource: {
                getRowCount: (): number => (scaled ? 1_000_000 : rows.length),
                getRow: (index): Row => (scaled ? { id: String(index) } : rows[index]),
            },
        });
    }
    if (source === 'infinite' || source === 'serverSide')
        return new Grid<Row>({
            ...base,
            generateRowId: 'index',
            rowModelType: source,
            remoteOptions: {
                blockSize: 8,
                prefetchBlocks: 0,
                initialRowCount: { kind: 'known', count: rows.length },
            },
            datasource: {
                async getRows(request): Promise<RemoteRowsResult<Row>> {
                    requests++;
                    return {
                        startRow: request.startRow,
                        rows: rows.slice(request.startRow, request.endRow),
                        rowCount: { kind: 'final', count: rows.length },
                    };
                },
            },
        });
    if (source === 'viewport')
        return new Grid<Row>({
            ...base,
            generateRowId: 'index',
            rowModelType: 'viewport',
            viewportOptions: { initialRowCount: { kind: 'known', count: rows.length } },
            viewportDatasource: {
                connect: (consumer): ViewportSubscription => ({
                    setViewport(request): void {
                        requests++;
                        consumer.push({
                            generation: request.generation,
                            version: requests,
                            startRow: request.firstRow,
                            rows: rows.slice(request.firstRow, request.lastRow + 1),
                        });
                    },
                    destroy(): void {},
                }),
            },
        });
    return new Grid<Row>({
        ...base,
        rowHeight: parameters.has('fractional') ? 27.5 : undefined,
        rowData: rows.slice(0, 2),
        getRowId: (row): string => row.id,
        history: {},
        fill: {},
        cellSpans: [declaration],
    });
}

export const grid = createGrid();
