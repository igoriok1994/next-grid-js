import { ServerSideRowModel } from '../../../src/model/RemoteRowModel';
import { ColumnModel } from '../../../src/model/ColumnModel';
import { ValueService } from '../../../src/model/ValueService';
import { RowPool } from '../../../src/rendering/RowPool';
import { RowRenderer } from '../../../src/rendering/RowRenderer';
import { ColumnMeasurement } from '../../../src/rendering/ColumnMeasurement';
import { RemoteHierarchyView } from '../../../src/data/hierarchy/RemoteHierarchyView';
import { encodeHierarchyKey } from '../../../src/data/hierarchy/HierarchyKey';
import type { RemoteRowsRequest, RemoteRowsResult } from '../../../src/data/remote/RemoteTypes';
import '../../../src/styles/grid.scss';

// Component-boundary fixture, not an alternative Grid/scheduler or a WP8 Grid gate.
interface Row {
    id: string;
    amount: number;
}
interface Pending {
    readonly request: Readonly<RemoteRowsRequest>;
    readonly resolve: (result: RemoteRowsResult<Row>) => void;
    readonly reject: (reason: Error) => void;
}
const pending: Pending[] = [];
const host = document.querySelector<HTMLElement>('#grid')!;
const rows = document.querySelector<HTMLElement>('#rows')!;
let valueReads = 0;
let formats = 0;
let destroys = 0;
const model = new ServerSideRowModel<Row>(
    {
        datasource: {
            getRows: (request): Promise<RemoteRowsResult<Row>> =>
                new Promise((resolve, reject) => pending.push({ request, resolve, reject })),
            destroy: (): void => {
                destroys++;
            },
        },
        initialRowCount: { kind: 'known', count: 2 },
        blockSize: 2,
        maxBlocks: 1,
        prefetchBlocks: 0,
        retryCount: 0,
        groupTotals: true,
        grandTotal: true,
        valueCols: [{ colId: 'amount', aggFunc: 'sum' }],
        getRowId: (data): string => data.id,
    },
    { rowGroupCols: ['region'] },
);
const columns = new ColumnModel<Row>([
    { key: 'id', width: 160 },
    {
        key: 'amount',
        width: 160,
        valueGetter: ({ data }): number => {
            if (typeof data.id !== 'string')
                throw new Error('Synthetic data entered leaf callback');
            valueReads++;
            return data.amount;
        },
    },
]);
columns.commitPrepared(
    columns.prepareHierarchyColumn(
        {
            colId: '__next_grid_group__',
            name: 'Hierarchy',
            width: 220,
            minWidth: 40,
            flex: null,
            pinned: null,
            isMovable: true,
            isResizable: true,
        },
        { availableWidth: 680, minCenterWidth: 80, isMeasurable: true, direction: 'ltr' },
    )!,
);
const values = new ValueService<Row>();
const pool = new RowPool();
pool.ensureCapacity(rows, 10, 3, undefined, true);
const renderer = new RowRenderer(pool, columns, values, rows, 26, 1, rows);
const measurement = new ColumnMeasurement(host, columns, values);
const view = (): RemoteHierarchyView<Row> =>
    new RemoteHierarchyView({
        model,
        autoColumnId: '__next_grid_group__',
        aggregateFormatter: ({ value }): string => {
            formats++;
            return `$${value}`;
        },
    });
let boundView: RemoteHierarchyView<Row> | undefined;
function paint(): { errors: readonly string[]; writes: number } {
    if (!boundView?.isCurrent()) boundView = view();
    const result = renderer.render(
        model,
        { first: 0, last: model.getDisplayedRowCount() - 1 },
        { first: 0, last: 2 },
        { logicalScrollTop: 0, physicalScrollTop: 0 },
        { centerCanvasWidth: 540 },
        undefined,
        boundView,
    );
    return {
        errors: result.errors.map((error) => error.message),
        writes: result.cellContentWrites,
    };
}
const fixture = {
    paint,
    demand(first: number, last: number): void {
        model.setRange({ first, last });
    },
    expand(rank: number): void {
        const node = model.getHierarchyStore()!.getAt(rank);
        if (node?.kind !== 'group') throw new Error('Expected group');
        model.prepareHierarchyExpansion(node.handle, true)?.commit();
    },
    root(estimatedZero = false): void {
        pending[0].resolve({
            startRow: 0,
            rowCount: { kind: 'final', count: 2 },
            nodes: ['North', 'South'].map((label) => ({
                kind: 'group',
                key: encodeHierarchyKey(label),
                label,
                childCount: {
                    kind: estimatedZero ? 'estimated' : 'final',
                    count: estimatedZero ? 0 : 2,
                },
                childAggregate: { revision: label, status: 'partial', values: { amount: 30 } },
            })),
            parentAggregate: { revision: 'root', status: 'complete', values: { amount: 100 } },
        });
    },
    children(label: string): void {
        pending[pending.length - 1].resolve({
            startRow: 0,
            rowCount: { kind: 'final', count: 2 },
            nodes: [1, 2].map((id) => ({
                kind: 'leaf',
                data: { id: `${label}-${id}`, amount: id * 10 },
            })),
            parentAggregate: { revision: label, status: 'complete', values: { amount: 30 } },
        });
    },
    fail(): void {
        pending[pending.length - 1].reject(new Error('Transport failed'));
    },
    sample(): readonly number[] {
        return measurement.measure(['id', 'amount', '__next_grid_group__'], model, [], view());
    },
    stats(): {
        requests: number;
        valueReads: number;
        formats: number;
        destroys: number;
        allocatedRows: number;
        allocatedCells: number;
    } {
        return {
            requests: pending.length,
            valueReads,
            formats,
            destroys,
            allocatedRows: rows.querySelectorAll('.grid-row').length,
            allocatedCells: rows.querySelectorAll('.grid-cell').length,
        };
    },
    destroy(): void {
        renderer.destroy();
        pool.destroy();
        model.destroy();
        columns.destroy();
    },
};
declare global {
    interface Window {
        nextGridHierarchyRenderer: typeof fixture;
    }
}
window.nextGridHierarchyRenderer = fixture;
paint();
