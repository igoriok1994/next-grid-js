import { Grid, decodeHierarchyKey, encodeHierarchyKey } from 'next-grid-js';
import type { RemoteDatasource } from 'next-grid-js';
import { fetchOrderGroups, orderServer, type Order } from '../data';
import type { ExampleHost } from '../story';

// The server groups the rows: the grid asks for one level at a time. `groupKeys` are the
// encoded keys of the expanded ancestors, `rowGroupCols` the grouping columns.
const datasource: RemoteDatasource<Order> = {
    getRows: async (request) => {
        const { startRow, endRow, groupKeys, rowGroupCols, signal } = request;
        const match = Object.fromEntries(
            groupKeys.map((key, depth) => [rowGroupCols[depth], decodeHierarchyKey(key)]),
        );
        if (groupKeys.length < rowGroupCols.length) {
            const field = rowGroupCols[groupKeys.length] as keyof Order;
            const childField = rowGroupCols[groupKeys.length + 1] as keyof Order | undefined;
            const groups = await fetchOrderGroups(match, field, childField, signal);
            const nodes = groups.map((group) => ({
                kind: 'group' as const,
                key: encodeHierarchyKey(group.value),
                label: group.value,
                childCount: { kind: 'final' as const, count: group.children },
                // Aggregates come from the server, never from the rows loaded so far.
                childAggregate: {
                    revision: 'v1',
                    status: 'complete' as const,
                    values: { total: group.total },
                },
            }));
            return {
                startRow,
                nodes: nodes.slice(startRow, endRow),
                rowCount: { kind: 'final', count: nodes.length },
            };
        }
        const rows = await orderServer.fetchMatching(match, request.sort, signal);
        const nodes = rows.slice(startRow, endRow).map((data) => ({ kind: 'leaf' as const, data }));
        return { startRow, nodes, rowCount: { kind: 'final', count: rows.length } };
    },
};

export function serverSideRows({ container }: ExampleHost): Grid<Order> {
    return new Grid<Order>({
        container,
        ariaLabel: 'Orders grouped on the server',
        rowModelType: 'serverSide',
        datasource,
        getRowId: (order) => order.id,
        columnDefs: [
            { key: 'country', name: 'Country', isVisible: false },
            { key: 'status', name: 'Status', isVisible: false },
            { key: 'id', name: 'Order', width: 110, isSortable: true },
            { key: 'customer', name: 'Customer', width: 180, isSortable: true },
            { key: 'product', name: 'Product', width: 120 },
            { key: 'total', name: 'Total', width: 130, cellDataType: 'number', isSortable: true },
        ],
        rowGrouping: {
            columns: ['country', 'status'],
            autoColumn: { name: 'Country / status', width: 220, pinned: 'start' },
        },
        valueColumns: [{ colId: 'total', aggFunc: 'sum' }],
        aggregateFormatter: ({ value }) =>
            typeof value === 'number' ? value.toLocaleString('en') : '',
    });
}
