import { Grid } from 'next-grid-js';
import type { RemoteDatasource } from 'next-grid-js';
import { orderServer, type Order } from '../data';
import type { ExampleHost } from '../story';
import { button, status } from '../ui';

export function infiniteRows({ container, toolbar }: ExampleHost): Grid<Order> {
    const loaded = status();
    // The grid asks for blocks of rows as the user scrolls, with the current sort; sorting a
    // column starts again from the first block. Only the blocks near the viewport stay cached.
    const datasource: RemoteDatasource<Order> = {
        getRows: async (request) => {
            const page = await orderServer.fetchOrders(request);
            return {
                startRow: request.startRow,
                rows: page.rows,
                rowCount: { kind: 'final', count: page.total },
            };
        },
    };

    const grid = new Grid<Order>({
        container,
        ariaLabel: 'Orders from the server',
        rowModelType: 'infinite',
        datasource,
        remoteOptions: { blockSize: 100, maxBlocks: 20, retryCount: 0 },
        getRowId: (order) => order.id,
        defaultColDef: { isSortable: true },
        columnDefs: [
            { key: 'id', name: 'Order', width: 110 },
            { key: 'customer', name: 'Customer', width: 180 },
            { key: 'country', name: 'Country', width: 120 },
            { key: 'product', name: 'Product', width: 120 },
            { key: 'total', name: 'Total', width: 110, cellDataType: 'number' },
            { key: 'status', name: 'Status', width: 110 },
        ],
        onDatasourceChanged: ({ data }) => {
            if (data.rowModelType === 'viewport') return;
            const failed = data.blocks.some((block) => block.status === 'error');
            loaded.textContent = failed
                ? 'A block failed to load'
                : `${data.loadedRows} of ${data.rowCount.count} rows loaded`;
        },
    });

    toolbar.append(
        button('Fail the next request', () => (orderServer.failNext = true)),
        // Failed blocks stay failed until retried.
        button('Retry failed rows', () => grid.retryFailedRows()),
        loaded,
    );
    return grid;
}
