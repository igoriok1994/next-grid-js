# Advanced layout

NextGrid keeps one native body viewport per grid. Variable heights, full-width rows and detail panels change its pixel geometry. Supplied pins and projected totals use separate top or bottom regions that move horizontally with the body. A detail panel adds pixels beneath its master while preserving the parent's row indices, page counts and cell ranges.

## Heights and full-width rows

`rowHeight` defaults to the `--next-grid-row-height` token in the application's stylesheet (in pixels), otherwise 26 CSS pixels (22 with `density: 'compact'`). Change it on a live grid with `setRowHeight(height | null)`, `setHeaderRowHeight` and `setDensity`; see [Themes and density](./theming.md). Opt into indexed heights with `variableRowHeights: { getHeight }`. The callback returns a height or `undefined` to use `rowHeight`. Narrow `params.kind` to `data`, `pinned` or `synthetic` before reading the payload. `rowHeightBounds` defaults to 8–100,000 CSS pixels. Use `resetRowHeights()` or `resetRowHeights(addresses)` after external height inputs change. This also invalidates corresponding content measurements and leaves data and history intact. The reset accepts known collapsed or off-page client rows and loaded remote addresses. Unknown extents and distant seeks on lazy sources start from estimates and refine as rows arrive.

In client pivot, `resetRowHeights()` recalculates result heights on the current page, refreshes pinned total heights and preserves the scroll anchor. While client pivot is active, an addressed reset can target a known source row by ID, source epoch and index, or hierarchy node key. It invalidates the suspended source layout and leaves the pivot result heights intact. Display indices address source rows in the source view. Server pivot result rows use the configured `rowHeight`.

With `next-grid-js/core`, full-width rows need `FullWidthModule` from `next-grid-js/full-width` ([Entries and modules](./modules.md)). Pair `getFullWidth` with `fullWidthRenderer` to render an entire real row. The synchronous renderer returns an owned element and `destroy()`, with optional `update(params)` for the same element. `fullWidthHeight.estimatedHeight` defaults to `rowHeight`. `fullWidthHeight.measureHeight` defaults to `true`. Set it to `false` to use a fixed estimate. The shell obeys the height bounds and internally scrolls overflow. Full-width rows can be selected as rows. Their content supplies its own controls and has no grid cells to edit, span or include in cell ranges.

For both full-width and detail content, measurement uses separate extents with a 0.5 px tolerance and at most three accepted corrections per causal epoch. Offscreen mounts are released. A height callback failure is held until meaningful invalidation or successful `resetRowHeights()`.

## Master/detail and child ownership

With `next-grid-js/core`, detail rows need `DetailModule` from `next-grid-js/detail`. Supply `detail: { isMaster, renderer }` and call `setDetailExpanded(row, true)` to expand a loaded real master. The address can be a row ID, display index or eligible hierarchy node. `getDetailState()` reports the normalized expanded addresses. `estimatedHeight` defaults to 200 px and `measureHeight` defaults to `true`. `isMaster` must be cheap and free of side effects: for rows held in memory it may be called for rows a few hundred positions beyond the viewport, not only for visible ones. The renderer receives the actual row and address, the parent API, an `AbortSignal` and `registerChild`. It may return a promise.

```ts
import { Grid } from 'next-grid-js';
import type { GridOptions } from 'next-grid-js';

interface Shipment {
    id: string;
    packages: number;
}

const detail: GridOptions<Shipment>['detail'] = {
    isMaster: ({ data }) => data.packages > 0,
    renderer: ({ data, document, registerChild }) => {
        const element = document.createElement('div');
        element.style.height = '140px';
        const child = new Grid({
            container: element,
            ariaLabel: `Packages for ${data.id}`,
            rowData: [{ packages: data.packages }],
            columnDefs: [{ key: 'packages', name: 'Packages' }],
        });
        registerChild(child);
        return { element, destroy: () => element.replaceChildren() };
    },
};
```

Pass `detail` to the parent with `getRowId: (row) => row.id` and expand with `grid.setDetailExpanded({ rowId: 'shipment-1' }, true)`. Register each child with its mount. The parent owns content disposal and the destruction of registered children when a mount retires. If the application takes back ownership, call the unregister function before destroying the child yourself. Honor the signal in async work. Collapse, recycling, source/query retirement and grid destruction abort the mount and dispose late results. Native controls and child grids handle their own input. An unconsumed Escape can return to the master toggle or surviving parent root.

## Pinned rows and totals

- `pinnedRows: { top, bottom }` supplies `{ id, data }` records. `setPinnedRows(region, rows)` replaces one region and `getPinnedRows(region)` returns supplied rows. IDs are qualified by region. Supply replacement data objects for updates.
- `pinnedTotals: { group?, grand?, placement: 'copy' | 'move' }` projects complete exposed hierarchy or pivot totals to `'top'` or `'bottom'`. Copy keeps the body total. Move removes it before page and body counts. The default is `false`. Use `setPinnedTotals` to change it. Each region allows 100 entries across supplied rows and projected totals. Pinned rows and totals are part of the core; with `next-grid-js/core` the totals need the module of their source: `GroupingModule` for client grouping and trees, `RemoteModule` for server grouping, `PivotModule` for pivot. Without grouping or pivot the option pins nothing.
- `minBodyHeight` defaults to 80 px. Commands that overrun the available space reject. An external resize, or a row height, density, theme or token change on the live grid, can clip pinned rows. **Clear pinned rows** recovers vertical space independently of **Unpin all columns**. `clearPinnedRows()` clears supplied rows and disables totals projection. Restore them with `setPinnedRows` and `setPinnedTotals` as needed.
- `setFocusedRegionCell` and `ensureRegionCellVisible` take a qualified `pinned` or `pinnedTotal` address. Pins support one-cell text copy and optional `pinnedCellRenderer` on supplied cells. The renderer uses qualified region parameters and its own mount lifecycle. Pins are display-only and outside body selection, editing, fill, detail and spans.

## Cell spans

With `next-grid-js/core`, cell spans need `SpansModule` from `next-grid-js/spans`. Use `cellSpans` at construction or `setCellSpans` to replace the declarations. Supply ordered real body rows and consecutive `colIds`, all in one column partition and on one page. Rows must be real siblings in hierarchical views. The anchor is the first row and column. `getRowAddress(displayIndex)` resolves a loaded real row on the current page and can return an epoch-qualified address when stable identity is unavailable.

```ts
import type { GridApi } from 'next-grid-js';

function mergeDispatchWindow(grid: GridApi<{ id: string; dispatch: string; packing: string }>) {
    const first = grid.getRowAddress(0);
    const second = grid.getRowAddress(1);
    if (!first || !second) return;

    // Assumes adjacent dispatch and packing columns in the same partition.
    grid.setCellSpans([
        {
            spanId: 'dispatch-window',
            anchor: { row: first, colId: 'dispatch' },
            rows: [first, second],
            colIds: ['dispatch', 'packing'],
        },
    ]);
}
```

Invalid or overlapping declarations reject atomically. Limits are 1,000 declarations, 100 rows and 100 columns per rectangle, 10,000 cells per rectangle and 100,000 declared cells in total. The parent allocation ceilings include body, pins, content and retained intersecting anchors (4,096 logical rows/content shells and 262,144 cell slots).

`getCellSpanState()` and `cellSpansChanged` expose active IDs and suppression reasons. Sorting, filtering, paging, column visibility/order/pinning, loading changes, a full-width member or detail inserted between member rows can suspend a previously accepted span. Restore eligibility in the same source context to reactivate it. Source/query replacement retires old declarations where their ownership no longer applies. `setCellSpans([])` clears them. A detail after the last member is allowed. Row-spanning rectangles exclude checkbox-bearing columns. A horizontal span can use an embedded checkbox in its anchor.

Grid focus and editing resolve covered cells to the anchor. Copy emits the anchor and empty covered TSV fields. Paste, fill and delete require the full rectangle and write the anchor once. Explicit source transactions continue to address source fields.

## Source compatibility

| Source or view                             | Heights                                      | Full-width and detail                                             | Spans                                              |
| ------------------------------------------ | -------------------------------------------- | ----------------------------------------------------------------- | -------------------------------------------------- |
| Owned client, flat                         | Indexed                                      | Real rows                                                         | Horizontal and rectangular                         |
| Owned client, grouping or path/nested tree | Indexed, including synthetic heights         | Real nodes                                                        | Horizontal and rectangular among real siblings     |
| Synchronous direct source                  | Bounded reads and estimated unloaded extents | Loaded real rows with stable IDs                                  | Horizontal and rectangular over eligible real rows |
| Infinite, viewport or nonpivot server-side | Sparse loaded overrides                      | Loaded real rows with stable IDs, including server-grouped leaves | Horizontal on loaded real rows                     |
| Client or server pivot results             | Result heights                               | Source content suspended                                          | Rejected on results                                |

Supplied pins work across nonpivot sources. Pivot suspends them and can project complete result totals. While pivot is active, `setPinnedRows` replaces the suspended rows without changing the result rows, and the 100-entry limit counts them only when pivot turns off: an exit whose supplied rows and source totals exceed it rejects, and pivot stays active until fewer rows or totals fit. See [Pivot](./pivot.md) for the source and result state contracts.

## Save and restore

Persist `JSON.stringify(grid.getState())` and restore it with `grid.applyState(JSON.parse(saved))` on a compatible grid. v5 keeps detail addresses, pinned-total options and qualified region or full-width focus. The full-width focus address refers to the parent row. Missing focus targets clear during restore. Stable IDs support restore against compatible data. Epoch-qualified positions expire when their source epoch changes. Older v1–v4 patches leave omitted groups intact. Older constructor state uses the configured defaults. A partial v5 patch also preserves omitted groups.

Configure callbacks, adapters, supplied pins and span declarations separately from saved Grid state. Snapshots contain no row payloads, mounted children, DOM or measured height caches. Restore validates the candidate before publishing. To inspect these behaviors, use **Row And Column Spans**, **Shipment Operations**, **Nested Detail Grid** and **Pinned Rows And Recovery** under `Grid / Advanced Layout` in Storybook.
