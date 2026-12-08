# Pivot

Pivot turns source records into read-only result groups and generated measure columns. Owned client data is aggregated locally. A `serverSide` datasource supplies authoritative remote results using the protocol below. Tree data, synchronous direct sources, infinite sources and live viewport sources reject pivot. Client pivot can enter from an ordinary grouped view.

With `next-grid-js/core`, add `PivotModule` from `next-grid-js/pivot`, and `RemoteModule` for server pivot ([Entries and modules](./modules.md)).

## Configure and inspect a client pivot

```ts
import type { GridApi, PivotOptions } from 'next-grid-js';

interface Sale {
    region: string;
    quarter: string;
    revenue: number;
}

const salesPivot = {
    rowGroupColumns: ['region'],
    pivotColumns: ['quarter'],
    measures: [{ measureId: 'revenue', colId: 'revenue', aggFunc: 'sum' }],
    rowTotals: true,
} satisfies PivotOptions;

function showSalesPivot(grid: GridApi<Sale>): void {
    // The source definitions use region, quarter and revenue as column IDs.
    grid.setPivot(salesPivot);
}
```

Pivot is disabled by default. Set `pivot` at construction or call `setPivot(options)` at runtime. Call `setPivot(false)` to return to the source view. Supply at least one pivot column and one measure. Axis columns refer to source column IDs, and measure IDs must be unique. An empty `rowGroupColumns` array produces one logical root result. `aggregationScope` defaults to `'filtered'`. With `'all'`, matching rows still determine group membership, and totals draw from the complete source within their groups. `rowTotals`, `columnTotals` and `groupTotals` default to `false`. They add measure columns across pivot keys, a grand total row across row groups, and subtotal rows for expanded groups, respectively. Aggregates use source contributions directly.

Client pivot uses its own `pivotAggregateFunctions`, `pivotKeyGetter` and `pivotValueFormatter`. `pivotGroupColumn` configures presentation of the generated grouping column. Date, number, boolean, string and blank keys use the [hierarchy codec](./hierarchy.md). Null and undefined share the blank key, and negative zero is normalized to zero. Resolve object or other unsupported axis values to a supported key with `pivotKeyGetter`. Text keys sort by ordinal UTF-16 order. Identity follows encoded keys and measure IDs independently of display labels. New pivot keys can add columns without replacing surviving row identities.

- `getPivotState()` reports the accepted configuration, schema identity and expansion. Groups start collapsed. Use `setPivotGroupExpanded`, `expandAllGroups` and `collapseAllGroups` to change the result projection.
- `getPivotCounts()` reports client source, matching, visible result, body, page and result-column counts. Use `getServerPivotCounts()` on a remote pivot and `getDisplayedPivotNode(index)` for result addresses and values. Remote counts can be estimated and unresolved rows can contribute to the visible extent.
- Define filters and quick filters against source columns. Active sorting targets result columns and sorts siblings. Generated columns allow layout commands. A nonempty result schema must retain a visible result column. Columns are discovered before filtering and paging, so a no-match filter can retain the schema. An empty client source with totals disabled can have no generated measure columns.
- `setFocusedPivotCell`, `ensurePivotCellVisible` and `setPivotCellRange` use typed `PivotResultCellAddress` values. `getSelectionState()` can return version 3 result ranges. Result cells support copy. Editing, row selection, paste, cut, delete, fill, spans and detail/full-width content are unavailable on results. Explicit client source transactions and history can still change real rows and recompute results.
- `pivotColumnLimit` defaults to 256 generated measure columns, including row totals. `setPivotColumnLimit(limit)` accepts integers from 1 to 4,096. Inactive generated column state is retained in a bounded 512-entry LRU keyed by semantic schema.

## Save and restore

Persist the v5 snapshot from `getState()` as JSON. `applyState()` accepts it on a grid with compatible source definitions, data identity and runtime options. v5 carries pivot configuration and expansion, result columns, result selection and focus, dormant columns and the suspended source view. Source columns, sort, selection and focus are captured on entry. Exit reconciles them against current rows and columns. Supplied pinned rows and source detail/full-width presentation are suspended while pivot is active. Complete pivot totals can be copied or moved into pinned regions using [`pinnedTotals`](./advanced-layout.md#pinned-rows-and-totals).

Snapshots contain no application rows, callbacks or remote caches. Provide the same key and aggregation semantics at restore time. Resolve state against current IDs and epochs. Stale result addresses can lose their selection or focus. v1–v4 patches leave the pivot and other omitted groups intact. The constructor uses configured defaults for groups that older input omits. Partial v5 patches likewise preserve omitted groups. Client pivot and compatible client restores validate and publish synchronously. A server restore requiring a new schema stages the entire intent before publication.

## Server pivot protocol

Configure `rowModelType: 'serverSide'` and supply a `RemoteDatasource`. In pivot mode its `getRows(request)` receives normalized `request.pivot`, `rowGroupCols` for the configured grouping axis, empty `valueCols`, canonical parent `groupKeys` and the exclusive parent-local range `[startRow, endRow)`. Apply source filters and quick filter before choosing result membership, then order siblings by the requested generated-column sort. Custom aggregate names are strings agreed with the server. Respect `request.signal` and keep `generation` and `requestId` attached to any transport bookkeeping.

Return `kind: 'pivot'`, echo `startRow` and `groupPath`, and provide `rowCount`, `nodes`, `schemaKey`, `schemaRevision` and `aggregateRevision`. The first root response carries the complete ordered `schema`, even for zero matches. For each discovered pivot path include every measure, and include each row-total measure when enabled. Later responses can omit `schema` when they match the pinned revision and order. Schema and aggregate revisions must stay consistent throughout the generation.

The example encodes a single sample aggregate for a one-axis, one-measure query grouped by region with all totals disabled. A real datasource computes the equivalent descriptors and rows for the requested source context.

```ts
import { encodeHierarchyKey } from 'next-grid-js';
import type { RemotePivotResult, RemoteRowsRequest } from 'next-grid-js';

function samplePivotBlock(request: Readonly<RemoteRowsRequest>): RemotePivotResult {
    const pivot = request.pivot;
    if (!pivot || request.groupKeys.length) throw new Error('Expected a root pivot request');

    const schemaKey = JSON.stringify([
        'pivot:1',
        pivot.rowGroupColumns,
        pivot.pivotColumns,
        pivot.measures.map(({ measureId, colId, aggFunc }) => [measureId, colId, aggFunc]),
    ]);
    const measureId = pivot.measures[0].measureId;
    const pivotPath = [encodeHierarchyKey('Q1')];
    const totalKind = 'none' as const;
    const colId = JSON.stringify(['pivotColumn', schemaKey, pivotPath, measureId, totalKind]);
    return {
        kind: 'pivot',
        startRow: request.startRow,
        groupPath: request.groupKeys,
        schemaKey,
        schemaRevision: 'schema-1',
        aggregateRevision: 'facts-1',
        schema: [{ colId, key: { schemaKey, pivotPath, measureId, totalKind }, name: 'Q1' }],
        rowCount: { kind: 'final', count: 1 },
        nodes: [
            {
                groupPath: [encodeHierarchyKey('West')],
                childCount: { kind: 'final' as const, count: 0 },
                status: 'complete' as const,
                values: { [colId]: 1250 },
            },
        ].slice(request.startRow, request.endRow),
    };
}
```

Fill the requested sibling range or report an exact terminal count. Use `known` or `final` for exact counts and `estimated` for provisional counts. Optional `sourceRowCount` and `matchingRowCount` describe the underlying source. Nodes carry canonical result paths, child counts and values keyed by generated column ID. Values are finite scalar values or null. Missing keys and partial blocks of values are displayed as unavailable. Return an enabled grand or group total separately in `totals` for its parent. The grid uses complete totals as server facts without aggregating cached blocks itself. Copy from unavailable result cells leaves the clipboard intact.

`setPivot`, `refreshRows` and `applyState` return `void`. Read `getPivotRequestState()` for `idle`, `pending` or `error`, including operation and generation for in-flight work and a diagnostic for errors. The accepted view stays visible until schema, rows and state can switch together. A newer request supersedes an older one, and an intervening authored state change cancels a pending whole-state restore. Accepted and staging work share cache/request budgets. An insufficient transition budget reports an error and preserves the accepted view. Use `retryFailedRows()` after a transient failure or after raising the column limit. A revision conflict requires `refreshRows()` to start a fresh generation.

See **Client Pivot** for JSON Save/Restore and **Server Pivot Recovery** for pending, failed and retried requests in `Grid / Pivot` in Storybook.
