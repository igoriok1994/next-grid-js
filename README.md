# next-grid-js

NextGrid is a framework-agnostic TypeScript data-grid project focused on bounded DOM usage, deterministic behavior, and a zero-runtime-dependency core. It is also a personal experiment in planning, implementing, and reviewing a non-trivial codebase with AI coding agents.

The project is under active development. The client-side foundation includes synchronous sorting, filtering, quick filtering, pagination, state restore, and error containment. Column transactions, resizing, reordering, visibility, flex, fit, sampled autosize, separate pinned surfaces, logical RTL, static grouped headers and shared header menus passed the Phase 3 desktop-first gate on 2026-10-10. Phase 4 implements logical focus, keyboard navigation, row/cell selection and state v3, with automated stress/performance evidence and an executed independent review whose findings were fixed and verified by the author. The user admitted desktop-first Phase 4 closure on2026-10-15 and moved actual Windows/NVDA/Edge verification to [Deferred Work](./planning/deferred-work.md); screen-reader support remains unverified. Phase 5 completed its desktop-first gate on2026-10-18: immutable client-row transactions, editor lifecycle, async batching, opt-in text clipboard commands, fill/history and custom renderer lifecycles, including refreshed stories and an independent review with author-verified fixes. Exact verification provenance and benchmark limitations are in the [Phase 5 record](./planning/phase-5-implementation.md#phase-gate). Android and unobserved compositor/overlay environments remain limitations.

Phase 6 completed its admitted desktop-first scope on2026-10-19: infinite,
server-side and live viewport models with bounded loading, cancellation, retry,
query delegation and frame-coalesced pushes. The [Phase 6 record](./planning/phase-6-implementation.md#phase-gate)
retains the independent review and author-verified fixes, all verification counts,
and the user-accepted composed Storybook gate. Both full Storybook runs had a
different startup-loading timeout; successful coverage of all140 scenarios does
not imply a clean single run or resolution of DF-005. Existing actual-device/AT
limitations remain explicitly unverified in [Deferred Work](./planning/deferred-work.md).

## Current Capabilities

Phase 7 completed its admitted desktop-first gate on2026-10-25: indexed client
grouping, aggregates/totals, path/nested trees and bounded server-side hierarchy.
The [Phase 7 record](./planning/phase-7-implementation.md) retains its evidence.
[Pre-Phase-8 stabilization](./planning/archive/pre-phase-8/pre-phase-8-stabilization-implementation.md)
completed its admitted scope on2026-10-30. Its pre-review whole-project gate
passed936 unit tests and1670 browser scenarios, with two expected non-Chromium
clipboard-permission skips. One independent review found a scroll-reset recovery
gap; the author fixed it and passed937 units,733 relevant browser cases, three
processing matrices and packaging/strict consumer checks. This was not an
independent re-review or a complete post-fix interaction rerun. The whole-hierarchy performance gate was admitted on
2026-10-30 with one explicit 10k replacement exception (p95 2.2 -> 2.5 ms);
the other workloads retain the 10% guard. On
2026-10-29 the user explicitly admitted recorded Firefox header/body and
center/pinned motion drift as a current limitation while retaining the scroll
architecture (DF-007). It is not fixed. Earlier settled geometry or compositor
recordings do not establish universal scroll synchronization.

- Recycled row, cell, and header pools bounded by the visible viewport and overscan.
- Vertical and horizontal virtualization with lazy access to million-row sources.
- Client array, synchronous direct/lazy, asynchronous infinite/server-side and live viewport strategies.
- Bounded remote block caching, prefetch, cancellable retries and generation-safe query/count updates.
- Versioned live viewport pushes coalesced through the existing grid frame.
- Typed column definitions with stable IDs, value getters, formatters, comparators, and data types.
- Keyless computed columns, shared defaults, transactional column state and retained header interactions.
- Separate pinned header/body surfaces with one outer-right native scrollbar and logical RTL layout.
- Static nested column groups, viewport/depth-bounded group header pools and leaf-only state restore.
- Immutable grid state, typed events, display-to-source index mappings, and versioned invalidation.
- Stable client-side single- and multi-column sorting through the API or recycled headers.
- Typed column filters, compound filters, custom predicates, and token-based quick filtering.
- Pagination over the complete filtered/sorted mapping, with retained footer controls.
- Isolated getter/formatter failures with recoverable cell error state.
- Logical keyboard focus, ensure-visible commands and a stable composite navigation root.
- Opt-in single/multiple row selection, embedded or separate pinned checkboxes and identity-based cell/range cohorts.
- Atomic interaction reconciliation and v5 grid state with legacy v1-v4 patch migration.
- Immutable client-row add/update/remove commands with atomic processing, identity reconciliation and bounded visible-row invalidation.
- Typed and custom cell editors, atomic value parsing/validation and explicit direct-source edit requests.
- Aggregate asynchronous row transactions with deterministic completion and cancellation.
- Opt-in quoted TSV clipboard, bounded fill and grouped undo/redo over the same immutable mutation pipeline.
- Optional custom cell renderers with exactly-once lifecycle cleanup before pooled ownership changes.
- Themeable global SCSS styles based on `--next-grid-*` CSS custom properties.
- Storybook stress scenarios plus Node and Playwright regression suites.

## Client Pivot (Phase 8 WP7)

See the [Pivot guide](./docs/pivot.md) for configuration, state restore and the server protocol.

Client pivot computes synthetic read-only result rows from the complete owned
source. Source filters determine result membership; aggregates use the default
`filtered` scope or explicit `all`. Its package gate is recorded in
the [WP7 plan](./planning/archive/phase-8/phase-8-wp7-implementation.md). Phase 8 is complete
in the [verified desktop scope](./planning/phase-8-implementation.md#wp12-closure-audit-2026-11-27).

```ts
grid.setPivot({
    rowGroupColumns: ['region'],
    pivotColumns: ['quarter'],
    measures: [{ measureId: 'revenue', colId: 'revenue', aggFunc: 'sum' }],
    rowTotals: true,
    columnTotals: true,
    groupTotals: false,
});
const snapshot = grid.getState();
grid.setPivot(false);
grid.applyState(snapshot);
```

Configure `pivot` at construction for initial activation. Runtime
`pivotAggregateFunctions`, `pivotKeyGetter`, `pivotValueFormatter` and layout-only
`pivotGroupColumn` are independent of ordinary hierarchy callbacks and never
serialized. Result values do not invoke source cell getters/formatters/editors.
Source quick filters still use source formatting under their normal contract.

`getPivotState()`, `getPivotCounts()` and `getDisplayedPivotNode(index)` expose
result metadata. `setPivotGroupExpanded`, `expandAllGroups` and `collapseAllGroups`
control indexed expansion. Generated columns support normal layout commands;
`setSortModel` targets result columns while active, whereas source filter colIds
retain their meaning. Defaults are collapsed groups and at most256 generated
measure columns, including row totals; `setPivotColumnLimit` accepts1..4096.
Inactive result-column state has a global512-entry LRU limit.

`setFocusedPivotCell`, `ensurePivotCellVisible` and `setPivotCellRange` accept typed
result addresses. Selection getters/events can return version3 result ranges;
check the version before reading source-only `rowIds`. Results support raw/formatted
copy, not row selection, editing, paste/cut/delete or fill. Explicit source-domain
transactions and undo/redo still update real rows and rebuild results atomically.

On entry, source columns/sort/interaction are retained once. On exit, valid source
state is restored and removed IDs/epoch-local addresses stay retired. Supplied
pinned rows and source full-width/detail presentation are suspended during pivot;
complete pivot totals can be copied/moved into the existing pinned regions.
Source payloads and callbacks never appear in saved v5 state. Pivot supports
owned client rows and non-tree `serverSide` rows. Inspect
`Grid / Pivot / Client Pivot` in Storybook.

### Server pivot

With `rowModelType: 'serverSide'`, the datasource computes the authoritative
schema, aggregates, parent-local result order and totals. A request in this mode
includes normalized `request.pivot`. It uses the pivot grouping columns in
`rowGroupCols`, leaves `valueCols` empty, and routes children by canonical
`groupKeys`. Filter IDs still identify source columns. Result sort IDs identify
generated measures. Aggregate names are protocol strings and may identify
functions implemented only on the server.

```ts
import { encodeHierarchyKey } from 'next-grid-js';
import type { RemotePivotResult, RemoteRowsRequest } from 'next-grid-js';

function exampleFirstBlock(request: Readonly<RemoteRowsRequest>): RemotePivotResult {
    const config = request.pivot!; // Example for a single root group and one measure.
    const schemaKey = JSON.stringify([
        'pivot:1',
        config.rowGroupColumns,
        config.pivotColumns,
        config.measures.map(({ measureId, colId, aggFunc }) => [measureId, colId, aggFunc]),
    ]);
    const measureId = config.measures[0].measureId;
    const pivotPath = [encodeHierarchyKey('Q1')];
    const totalKind = 'none';
    const colId = JSON.stringify(['pivotColumn', schemaKey, pivotPath, measureId, totalKind]);
    return {
        kind: 'pivot',
        schemaKey,
        schemaRevision: 'schema-1',
        aggregateRevision: 'facts-1',
        startRow: request.startRow,
        groupPath: request.groupKeys,
        rowCount: { kind: 'final', count: 1 },
        schema: [{ colId, key: { schemaKey, pivotPath, measureId, totalKind }, name: 'Q1' }],
        nodes: [
            {
                groupPath: [encodeHierarchyKey('West')],
                childCount: { kind: 'final', count: 0 },
                status: 'complete',
                values: { [colId]: 1250 },
            },
        ],
    };
}
```

Return the full ordered schema with the first root block, even when there are no
matching rows. Discover columns for the complete source context before filtering
or pagination. Later blocks may omit descriptors when they match the pinned
`pivotSchemaRevision` and aggregate revision. Use `encodeHierarchyKey` for each
axis segment. Return complete group or grand totals separately from sibling rows
and counts. Partial or missing values display as unavailable. Copy involving an
unloaded, failed or unavailable cell leaves the clipboard intact and issues no
requests.

`setPivot`, `refreshRows` and `applyState` return `void`. The old view remains
accepted until the new generation can publish its schema, rows and state together.
`getPivotRequestState()` reports pending or failed work. Accepted changes arrive
through the existing Grid events. New requests supersede earlier ones, and an
authored state change cancels a pending whole-state restore. If the shared cache
cannot retain the accepted viewport and a staging block, the request fails with a
budget diagnostic. Use `retryFailedRows()` for transient failures or after raising
the column limit. A revision conflict requires `refreshRows()`.

`getPivotCounts()` remains client-only. `getServerPivotCounts()` reports nullable
source and matching counts with estimated/known/final qualifiers, a qualified
root count and numeric current projection extents for visible results, body rows
and the current page. These extents can include unresolved rows. This repository
includes mock server examples in `Grid / Pivot / Server Pivot` and
`Grid / Pivot / Server Pivot Recovery`.

## Full-Width Rows (Phase 8 WP3)

See the [Advanced layout guide](./docs/advanced-layout.md) for heights, full-width rows, detail ownership, pinned rows and spans.

`getFullWidth` selects real data rows for `fullWidthRenderer`; synthetic hierarchy
rows and unloaded source holes never reach these callbacks. Direct, infinite,
server-side and viewport sources require stable data IDs. Callback addresses are
canonical hierarchy nodes, stable row IDs, or client epoch-qualified source addresses
when no valid display address exists.

The height estimate defaults to `rowHeight`. Intrinsic measurement now defaults to
`true`; set `fullWidthHeight: { measureHeight: false }` for fixed estimated extent.
Bounds apply to the outer shell; clamped content remains internally scrollable.
Measurement uses the grid's existing frame, bounded metadata and at most three
accepted corrections per causal epoch. Offscreen application content is disposed.

Full-width targets participate in row selection and v5 focus state, but contain no
addressable grid cells: intersecting cell ranges/edit/clipboard/fill commands reject.
Source-row data mutations remain separate. Full-width content is not a pinned-row
or span operand; client pivot suspends source content until exit. WP3 passed its
desktop-first functional gate on2026-11-06; exact verification and limitations are
in the [execution record](./planning/archive/phase-8/phase-8-progress.md#wp3-final-closure-2026-11-06).
This does not declare Phase8 complete or actual touch/screen-reader support.

## Master/Detail

`detail: { isMaster, renderer }` adds a parent-owned region beside a loaded real
master. `setDetailExpanded(row, expanded)` accepts a row ID/display index or a real
hierarchy node address. Groups, totals, fillers and unloaded holes cannot expand.
The admitted desktop source matrix covers client flat/group/path/nested views and
loaded direct, infinite, server-side, viewport and server-grouped sources. WP4's
three-engine runtime gate and focused Storybook gate passed on2026-11-08; this
does not establish physical-device or screen-reader support.

Detail's default estimate is200px and `measureHeight` defaults totrue. Set it tofalse
for a fixed estimate. Bounds,0.5px tolerance and the three-correction causal limit
use the same measurement machinery as full-width content, but separate tickets
and extents. `resetRowHeights()` (or a list of real master addresses) invalidates
the corresponding body and detail measurements without changing data versions.

The renderer receives the real address/data, document, parent API, display index,
mountGeneration, AbortSignal and `registerChild(child)`. It may return a promise.
Return an owned same-document HTMLElement with `destroy()`; optional synchronous
`update(params)` must preserve that root. Register nested Grids for parent-owned
cleanup; unregister before destroying them yourself. Collapse, recycling, source/
query retirement and destroy abort the task and release children/content. A late
ignored-abort result is disposed, never adopted. Offscreen DOM is not cached.

Detail pixels never add page items, semantic data rows, TSV rows or cell-range
operands. Normal master editing/selection stays enabled. Native controls and child
viewports keep their own input; an unconsumed Escape returns to the master toggle
or surviving parent root without scrolling a removed master back into view.

v5 state stores only normalized `details` addresses, never content/data/children.
Client rows without stable IDs use source coordinates qualified by their data
epoch; refresh/replacement retires that state. Nonclient masters require stable IDs
before application callbacks. ID lookup for unloaded/offscreen direct rows needs
the source's lookup or an already accepted coordinate witness, not a dataset scan.
Mixed column/processing/detail restore prepares all members before publication.
Storybook: Advanced Layout / Async Master Detail and Nested Detail Grid.

## Usage

```ts
import { Grid } from 'next-grid-js';
import type { GridApi } from 'next-grid-js';

interface Member {
    id: number;
    name: string;
    score: number;
}

const container = document.getElementById('members');
if (!container) throw new Error('Missing grid container');

const grid: GridApi<Member> = new Grid<Member>({
    container,
    columnDefs: [
        { key: 'id', name: 'ID', cellDataType: 'number', isSortable: true },
        { key: 'name', name: 'Name', cellDataType: 'text', isFilterable: true },
        {
            key: 'score',
            name: 'Score',
            cellDataType: 'number',
            isSortable: true,
            isFilterable: true,
        },
    ],
    rowData: [{ id: 1, name: 'Ada', score: 95 }],
    getRowId: (row) => String(row.id),
    initialState: {
        version: 1,
        pagination: { enabled: true, page: 0, pageSize: 25 },
    },
});

grid.applyState({
    version: 1,
    sort: [{ colId: 'score', direction: 'desc' }],
    filters: { score: { type: 'number', operator: 'greaterThanOrEqual', value: 50 } },
    quickFilter: 'ada',
});

const savedState = JSON.stringify(grid.getState());
grid.setQuickFilter('');
grid.applyState(JSON.parse(savedState));
// Call grid.destroy() when the application removes the grid.
```

Give the container an explicit width and height. The root entry loads the grid stylesheet; `next-grid-js/styles.css` is also exported for explicit stylesheet consumption.

## Public Contracts

### Cell Spans (Phase 8 WP9/WP10)

Use `cellSpans` at construction, or replace the entire declaration set with
`setCellSpans`. Each declaration has a unique `spanId`, ordered consecutive real body rows,
ordered consecutive source `colIds` in a single partition, and an `anchor`
that names the first member. `setCellSpans([])` clears the declarations.
`getCellSpanState()` returns immutable active IDs and suppression reasons.
`cellSpansChanged` reports current and previous metadata. Declarations stay
outside saved Grid state and history.

```typescript
const row = grid.getRowAddress(0);
if (row) {
    grid.setCellSpans([
        {
            spanId: 'shipment-note',
            anchor: { row, colId: 'note' },
            rows: [row],
            colIds: ['note', 'status'],
        },
    ]);
}
```

`getRowAddress` resolves a loaded real row on the current page using the existing
identity resolver. Use it to obtain an epoch-qualified address when the source
has no stable row ID. Client, direct, infinite, viewport and nonpivot server-side
sources admit loaded real data. Group summaries, pivot results, pinned rows
and full-width content are ineligible. A normal master row can have a horizontal
span with its detail open below. Multi-row rectangles support client/direct data
and real client grouping/path-tree/nested-tree siblings in one page and partition.
Remote multi-row declarations reject before source requests. Interior detail,
synthetic or full-width boundaries are ineligible; a detail after the last member
is allowed. Limits are 1,000 declarations, 100 rows and 100 columns per rectangle,
10,000 cells per rectangle and 100,000 total declared cells.

New invalid or overlapping declarations reject the whole replacement. An accepted
span can be suppressed when its members leave the current view, become unavailable,
or cease to be consecutive. Suppression reasons are ordered `sourceEpoch`,
`rowMissing`, `synthetic`, `unloaded`, `fullWidth`, `detail`, `page`, `sibling`,
`rowOrder`, `columnMissing`, `columnOrder`, `partition`, `checkbox`. Restoring
eligible membership can reactivate a span in the same epoch. Source and query
replacement retire the old declarations.

Focus and editing resolve covered coordinates to the anchor. Copy writes the
anchor value and empty covered TSV fields. Paste, fill and delete require full
span coverage and change the anchor once. A covered input must be empty or match
its anchor input. `applyCellChanges` and row transactions continue addressing
the named source fields directly. Autosize ignores active span samples, while
retaining headers and ordinary samples. An embedded row checkbox can occupy the
anchor of a horizontal span. Multi-row rectangles cannot contain the current
checkbox-bearing column, including the anchor. Automatic checkbox placement
re-evaluates eligibility. Generated selection columns cannot be members.

An intersecting rectangle retains its original pooled anchor row and one semantic
cell/renderer, even when the anchor is offscreen. Its height sums existing member
heights. Pointer row selection follows the real row under the pointer; cell focus
and editing follow the anchor. Selection includes the complete merged membership
without selecting unrelated neighbors. Explicit focus/reveal shows the whole
rectangle when it fits and aligns oversized axes to their logical start. Clicking
or editing an already visible clipped intersection keeps the scroll position.
The three-engine DOM/ARIA prototype includes Chromium native AX inspection;
actual screen-reader/device/compositor acceptance remains separate.

Storybook includes **Column Spans**, **Column Span Interactions**,
**Row And Column Spans** and **Shipment Operations** under **Advanced Layout**.

### Pinned Rows And Totals (WP5)

WP5 passed its admitted desktop gate on2026-11-13; exact results, interrupted
attempts and reuse boundaries are in the [closure record](./planning/archive/phase-8/phase-8-progress.md#wp5-final-closure-2026-11-13).
`pinnedRows: { top, bottom }` takes explicit `{ id, data }` records. IDs must be
unique within each region; the same ID in the body or the other region is distinct.
The grid snapshots/freezes record wrappers, not application data. Update supplied
data through replacement objects in `setPinnedRows`; payloads are not deep-diffed.
Body `getRowId`
is not required merely to supply pins. Each region has a combined limit of100
supplied rows and projected totals, checked atomically before publication.

- `setPinnedRows(region, rows)` replaces one supplied region; `getPinnedRows(region)`
  returns its readonly supplied snapshot, not projected totals.
- `clearPinnedRows()` clears both regions and disables totals projection until
  `setPinnedTotals(options)` explicitly reactivates it. Emptying one supplied region
  does not disable projection.
- `pinnedTotals: { group?: 'top' | 'bottom', grand?: 'top' | 'bottom', placement:
'copy' | 'move' }` projects complete exposed hierarchy totals before pagination.
  Copy preserves body totals; move excludes them before body counts/page geometry.
  Unloaded remote groups are not summed or fetched to fabricate totals.
- `variableRowHeights.getHeight` receives `kind:'pinned'` with real data, qualified
  address and dataVersion for supplied rows; synthetic totals retain their synthetic
  context. Height-only changes do not advance pinned data revisions.
- `minBodyHeight` defaults to80px. Explicit commands validate future header/footer/
  scrollbar geometry. External shrink clips region prefixes proportionally and
  offers **Clear pinned rows**, separately from column **Unpin all columns**.
  There is no independent region scrollbar; partially clipped rows cannot claim
  to be fully ensured visible.
- `setFocusedRegionCell(address, colId, options?)` and `ensureRegionCellVisible`
  use qualified `pinned`/`pinnedTotal` addresses. Pins support one-cell text copy,
  not row/range selection, edit, cut, paste, delete, fill, detail or full-width.
  Retained body ranges never override a focused pinned cell. Renderer controls
  enter with F2/Enter and return with unconsumed Escape; they are not editors.
- `pinnedCellRenderer` is optional and has its own qualified params, without
  fictitious sourceIndex/displayIndex/dataEpoch. It shares the body renderer
  mount/update/destroy ownership rules. Without it, supplied cells use formatted
  text; synthetic totals never enter data getters/custom data renderers.
- `pinnedRowsChanged` carries metadata/addresses, not borrowed row payloads.
  State v5 persists projection settings and qualified focus, not supplied data,
  resolved heights, DOM or caches. Restoring missing region targets clears focus.
  Source/page counts exclude pins; root ARIA row counts include them.

The only native scroll owner remains the body viewport. Optional top/bottom pools
share horizontal coordination, rendering, errors, input ownership and the parent
4096 row/content-shell /262144 cell-slot allocation limits. Android, actual screen
reader announcements and previously deferred compositor environments remain
unverified. Stories: `Pinned Rows And Recovery`, `Pinned Totals`.

### Variable Heights

`variableRowHeights: { getHeight }` opts into indexed body geometry.
`getHeight(params)` returns an explicit CSS-pixel height or `undefined` for
`rowHeight`. Narrow `params.kind` before reading data: client groups/totals receive
synthetic node descriptors, not fabricated data rows. Configured row identity takes
precedence over a direct datasource's provider; without either, flat callbacks use
the current display address. Bounds default to8/100,000 CSS px via `rowHeightBounds`.

Current paths include owned client flat/group/path/nested trees, direct sources,
flat infinite/serverSide/viewport sources and server-side grouping.
Direct/async unknown positions remain
estimated; preparation is bounded by the admitted pool and never scans a lazy
million-row source. Scroll listeners do not evaluate heights. A failing source
height token is held and reported once until meaningful invalidation or a successful
`resetRowHeights()`; geometry correction does not acknowledge datasource revisions.
Existing remote address navigation remains loaded-only.

`resetRowHeights(addresses?)` includes known collapsed/off-page hierarchy nodes and
flat client input / loaded async entries, not unloaded remote holes. It leaves
page/filter state and data/history events unchanged. Off-page flat callbacks without
stable identity use `{kind:'source',sourceIndex,dataEpoch}`; stale epochs reject.
This address is height-specific and does not widen editing/transaction addresses.
Intrinsic measurement is installed for full-width rows through ResizeObserver and
the shared grid frame. WP4 also verifies intrinsic detail measurement, with
separate tickets and default measureHeight=true.
The WP2 numerical gate alone did not establish observer support. See the
[WP2 plan](./planning/phase-8-implementation.md#wp2-variable-heights-sparse-pixels-and-anchors).
The16m native canvas can quantize distant endpoint alignment; this is not permission
for header/body or pinned-fragment drift. The variable-height gate does not close
the separate WP3/WP4 content lifecycle and measurement gates.

### Grouping, Aggregation and Trees (Phase 7)

The current implementation adds indexed client grouping, path/nested trees,
built-in/custom aggregation, virtualized totals and lazy server-side groups through
the same renderer and scheduler. Phase 7 completed its desktop-first gate
on2026-10-25, with one independent review and author-verified fixes; this is not
a claim of completed device or screen-reader support.
See [Hierarchy API and protocol](./docs/hierarchy.md) for examples, source/display
counting, structural addresses, mutation rules, remote budgets and limitations.

### Asynchronous Row Models (Phase 6)

The asynchronous strategies use the same native viewport, pooled cells and Grid
frame as client/direct sources; synchronous
`rowSource` remains a different strategy. Do not combine their data options.

```ts
const remote = new Grid<Member>({
    container,
    columnDefs: [{ key: 'name', isSortable: true, isFilterable: true }],
    getRowId: (row) => String(row.id),
    rowModelType: 'infinite',
    datasource: {
        async getRows(request) {
            const response = await fetch('/members/query', {
                method: 'POST',
                signal: request.signal,
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    startRow: request.startRow,
                    endRow: request.endRow,
                    sort: request.sort,
                    filters: request.filters,
                    quickFilter: request.quickFilter,
                    context: request.context,
                    groupKeys: request.groupKeys,
                    rowGroupCols: request.rowGroupCols,
                    valueCols: request.valueCols,
                }),
            });
            if (!response.ok) throw new Error(`Request failed: ${response.status}`);
            // Validate the application's JSON schema before returning these values.
            const result = await response.json();
            return {
                startRow: request.startRow,
                rows: result.rows,
                rowCount: { kind: 'final', count: result.count },
            };
        },
    },
    remoteOptions: {
        blockSize: 100,
        maxBlocks: 10,
        maxConcurrentRequests: 2,
        prefetchBlocks: 1,
        retryCount: 2,
        retryDelayMs: 100,
        initialRowCount: { kind: 'estimated', count: 1000 },
    },
});
```

`rowModelType: 'serverSide'` accepts the same datasource and options, and delegates
all sort/filter/page processing to it. For example, use the options above with
`initialState: { version: 1, pagination: { enabled: true, page: 0, pageSize: 25 } }`.
Without an enabled hierarchy, results remain flat rows. With server-side grouping,
the [hierarchy protocol](./docs/hierarchy.md#server-side-group-protocol) uses
parent-local ranges and typed nodes instead. The grid does not implement HTTP,
authentication or a network serialization policy. Use serializable public filter
models; function predicates cannot cross this asynchronous query boundary.

Ranges are absolute source indices, with exclusive `endRow`. Requests have a
monotonic generation, request ID and cancellation signal. Results must echo
`startRow` and fill the requested range, or report an exact terminal count that
explains a short result. Sparse rows, duplicate loaded IDs, wrong ranges and
unexplained partial responses reject the complete incoming block. There is no
silent partial success. `known`/`final` counts are exact; `estimated` is a growing
scroll horizon, not a total. Estimated ARIA row count is unknown (`-1`); pagination
labels say "about" and disable last-page navigation until the count is exact.

The block cache retains at most `max(maxBlocks, visible demand blocks)`; prefetch
uses spare capacity. Active/queued work is bounded by demand and concurrency.
Default retries use bounded exponential backoff. Errors are stable while cached;
`retryFailedRows()` explicitly retries them. Eviction forgets an error along with
its block, so revisiting can load it again. Aborted/evicted/destroyed tickets detach
grid/request references even if application promises ignore abort.
The concurrency budget limits current grid-owned requests. Transport must honor
`AbortSignal` to stop real I/O; the grid cannot terminate an opaque Promise or
bound buffering owned by the application.

For live telemetry, use the separate push-window strategy:

```ts
const live = new Grid<Member>({
    container,
    columnDefs: [{ key: 'name' }],
    getRowId: (row) => String(row.id),
    rowModelType: 'viewport',
    viewportOptions: { initialRowCount: { kind: 'known', count: 1_000_000 } },
    viewportDatasource: {
        connect(consumer) {
            // Messages echo the original range generation and per-row versions.
            const subscription = transport.subscribe((message) => consumer.push(message));
            return {
                setViewport(request) {
                    subscription.setRange(request);
                },
                destroy() {
                    subscription.close();
                },
            };
        },
    },
});
```

`firstRow`/`lastRow` are inclusive and include the render overscan. A new range or
query has a new delivery generation; stale/out-of-range pushes are ignored.
Versions are nonnegative safe integers, monotonic per row (count metadata has its
own version). Repeated pushes coalesce in bounded pending storage and publish in
the existing Grid frame. `consumer.error(generation, message)` reports a failed
subscription; refresh/retry reconnects it. A datasource/subscription instance has
one owning model; replacement/destroy releases it exactly once. Do not share one
owned instance across grids.

| API                             | Async behavior                                                    |
| ------------------------------- | ----------------------------------------------------------------- |
| `getDatasourceState()`          | Frozen bounded diagnostics, or `null` for client/direct.          |
| `setRemoteDatasource(source)`   | Replace infinite/server-side source, cancel and reset generation. |
| `setViewportDatasource(source)` | Replace live subscription; wrong strategy rejects.                |
| `setDatasourceContext(context)` | New query generation with caller-owned opaque context.            |
| `refreshRows()`                 | Cancel/reset asynchronous cache or reconnect live source.         |
| `retryFailedRows()`             | Retry cached terminal blocks; reconnect viewport subscription.    |
| `datasourceChanged`             | Accepted data/loading/count state, emitted after frame binding.   |

Availability rules are deliberately local to the loaded cache:

- An explicit identity strategy is required only with row/cell selection.
  Prefer `getRowId` or `rowKey`; `generateRowId: 'index'` is epoch-scoped and cannot
  preserve selection across query/source resets. UUID mode is rejected here.
- ID lookup and row/cell selection never enumerate the remote dataset. Select-all
  means **loaded rows**, even with scope `all`; scope `page` additionally intersects
  the current page. The header checkbox is labelled "Select all loaded rows".
- Cell-range cohorts include available rows only, not unloaded holes. Cache
  eviction removes unavailable selections. Query/source/context reset clears
  selection; retaining hidden selection cannot make it durable server selection.
- A mixed `applyState()` that changes the remote query and supplies nonempty
  selection rejects before commit. Restore the query without that selection,
  wait for the addressed rows to load, then restore their selection separately.
- Pagination-only changes reuse compatible blocks. Exact count shrink clamps the
  page. Missing rows retain native scroll geometry and show loading/error state.
- Editing loaded rows emits `cellEditRequest`; the grid never writes into the
  remote cache. The application accepts externally, then refreshes or pushes data.
- Local row transactions, history and fill are unsupported. Clipboard commands
  remain bounded to available addressed values and do not fetch unloaded rows.
  There is no server-wide export API in this phase.
- Existing Android/NVDA and unobserved compositor limitations remain deferred;
  synthetic remote tests do not establish those environments.

`Grid/Remote` includes Infinite, Estimated, ServerSide, Failures, LiveViewport,
Wide, RtlServerSide and RowSelection. Run `npm run test:browser:remote -- --engines=all` for the focused
three-engine gate.

`Grid<T>` implements `GridApi<T>` for object rows. Public commands and frozen, detached snapshots do not expose model or DOM ownership. The [exported types](./src/types.ts) define the complete API.

| API                                                                                    | Behavior                                                                                                                     |
| -------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `setRowData(rows)`                                                                     | Select client mode and reapply compatible current state to a new source.                                                     |
| `applyRowTransaction(transaction)`                                                     | Atomically add, replace or remove owned client rows by ID; return frozen ID/index metadata.                                  |
| `setRowSource(source)`                                                                 | Select direct mode and atomically clear client-only state.                                                                   |
| `refreshRows()`                                                                        | Reevaluate existing data and external callback dependencies, then invalidate rendered content.                               |
| `getState()` / `applyState(patch)`                                                     | Read schema v5; accept v1-v5 patches. Omitted groups stay unchanged; supplied columns use full restore.                      |
| `getFocusPosition()` / `setFocusedCell()` / `setFocusedHeader()`                       | Logical focus, independent of pooled DOM; optional native focus and ensure-visible behavior.                                 |
| `setFocusedFullWidthRow(row, options)`                                                 | Focus a loaded, real full-width row by row/node address; reject ordinary, synthetic or unavailable targets without fetching. |
| `ensureRowVisible()` / `ensureColumnVisible()` / `ensureCellVisible()`                 | Scroll through the existing sole owner without changing page, processing, focus or selection.                                |
| `getSelectionState()` / `applySelectionState()`                                        | Read/restore a frozen live selection snapshot independently of processing/columns and DOM focus.                             |
| `setRowSelected()` / `isRowSelected()` / `selectAllRows()`                             | Explicit identity-based row membership; bulk client scopes default to current filtered rows across pages.                    |
| `setCellRange()` / `clearCellSelection()` / `clearRowSelection()` / `clearSelection()` | Independent identity cohorts; clearing both uses one transaction.                                                            |
| `getColumnState()` / `applyColumnState(state)`                                         | Read/restore a complete ordered ColumnState v1 snapshot; exact current ID membership is required.                            |
| `applyColumnStatePatch(patch)` / `resetColumnState()`                                  | Patch supplied fields; order changes only with `applyOrder: true`. Reset to definition defaults.                             |
| `setColumnWidth()` / `setColumnVisibility()` / `moveColumn()`                          | Change authored width, visibility or canonical index (including hidden columns). Width clears target flex.                   |
| `setColumnPinned(colId, pinned)`                                                       | Pin to logical start/end or unpin with null; validate final geometry atomically.                                             |
| `setColumnFlex()` / `sizeColumnsToFit()` / `autoSizeColumns()`                         | Resolve center flex, fit eligible targets, or measure bounded sampled content explicitly.                                    |
| `getSortModel()` / `setSortModel(model)`                                               | Priority-ordered sort; an empty model restores source order after filtering.                                                 |
| `getFilterModel()` / `setFilterModel(model)`                                           | Filters keyed by `colId`; an empty model clears column filters.                                                              |
| `setQuickFilter(text)`                                                                 | Token-AND search across participating filterable columns using column-OR matching.                                           |
| `getPaginationState()` / `setPaginationState(state)`                                   | Zero-based pages and positive safe-integer page sizes, with page clamping after processing.                                  |
| `addEventListener()` / `removeEventListener()`                                         | Typed subscriptions; remove using the original listener reference.                                                           |
| `destroy()`                                                                            | Idempotently release owned DOM, listeners, observers, and pending frames. Further commands and reads are rejected.           |

The synchronous client pipeline is `source -> column filters -> quick filter -> stable sort -> page window`. Different column filters combine with AND; a compound filter declares AND or OR. Pagination keeps the full accepted mapping and changes its window rather than slicing row objects. Page and page-size changes do not rerun processing callbacks; visible cells still evaluate getters/formatters when rebound. Call `refreshRows()` after changing existing rows or external callback dependencies, or replace data with `setRowData()`.

Column identity is `colId ?? String(key)`. Duplicate resolved IDs are rejected; use explicit `colId` values for multiple columns backed by the same key. State refers to column IDs, never visible positions. `name` controls the label. Selection-disabled display/focus/navigation retains source-index fallback; enabled row or cell selection requires an explicit identity strategy described below. Source index, current-page display index, row ID, and recycled DOM slot are separate concepts.

Keyless computed definitions require an explicit `colId` and `valueGetter`. `defaultColDef` accepts only shared properties, never identity or a value getter; explicit values override defaults and `undefined` does not erase a default. Default width is 150, minimum width is 40, maximum is unlimited, visible/movable are true, resize/sort/filter are opt-in. **Compatibility change:** narrower widths now need an explicit positive `minWidth` below 40. Editing is opt-in as described below.

Phase5 contracts normalize `isEditable` (default false), `valueParser`, `valueValidator`, `valueSetter` and `valueEquals`, and export their parameter/origin types. Cell mutation callbacks run only through explicit cell-change commands, not ordinary rendering, sorting, column changes or authoritative full-row transactions. Editor UI, async row batching, clipboard, fill, history and custom renderers are implemented. See the [Phase 5 record](./planning/phase-5-implementation.md) for frozen semantics, final verification and evidence limitations.

### Row Transactions

`applyRowTransaction()` supports owned client rows only. Updates replace complete rows by their accepted row IDs, not display/page indices. Unknown/repeated/conflicting update/remove IDs and duplicate final IDs reject the whole command. Adds retain input order; `addIndex` is a source-order position **after removals**, defaulting to append.

```ts
const result = grid.applyRowTransaction({
    update: [{ rowId: '1', data: { id: 1, name: 'Ada', score: 98 } }],
    add: [{ id: 2, name: 'Grace', score: 97 }],
    addIndex: 0,
});
```

This data API bypasses cell editability/parsing/validation, like `setRowData()`. It preserves unrelated row references and reprocesses the final candidate before committing identity, view, pagination, selection, focus and geometry. A failed candidate leaves accepted owners/versions untouched; an empty or same-reference update is unchanged and emits nothing. Distinct row objects count as replacements without deep comparison. Caller-owned row graphs are not frozen or mutated; illegal external callback mutation cannot be rolled back.

The frozen `RowTransactionResult` contains applied/unchanged status, old/new data epochs and source-index/ID metadata, not row graphs. Added/removed entries use final/previous indices respectively; updates expose both old and new IDs/indices, including row-key changes. Stable IDs preserve surviving selection/focus. Value-only generated-ID replacements preserve the epoch and assigned IDs; structural generated transactions start a new epoch and clear transient selection/focus. Transient gesture anchors reset on accepted data commands. Direct/lazy structural transactions reject without scanning the source.

Unchanged visible rows retain their content bindings; changed rows and source-index shifts reformat through the normal frame. Cross-row/external formatter dependencies still require explicit `refreshRows()`. After existing column/pagination/selection/focus/state events, one `rowDataChanged` event carries `transaction: RowTransactionResult`, followed by `modelUpdated`, with the same committed versions. Event observers may read state but cannot mutate/destroy the grid; an observer failure does not undo a committed transaction. Enabled history joins this batch as documented below.

### Client Mutation Processing

The internal row-key update path can reuse client group ranks and built-in ancestor
aggregates for a complete non-structural batch with unchanged IDs, raw group keys,
schema and empty sort/filter/quick-filter state. Unknown processing/mutation
callbacks, custom aggregators, tree adapters, query or structural changes keep
the full preparation path. Min/max may rescan an affected subtree. Source arrays,
identity reverse maps and leaf inventories can still require O(n) copies; this
is not an O(1) command guarantee. External dependencies/in-place mutations still
require `refreshRows()`. The optimization changes no public transaction or history
contract; measured workloads and limitations are in the stabilization plan.

### Async Row Transactions

`applyRowTransactionAsync(transaction)` batches same-turn owned-row commands in one data microtask. `flushAsyncTransactions()` flushes immediately and returns the pending batch promise, or resolves null when empty. The queue is lazy; unused grids have no queue or scheduling work. Direct/lazy sources reject without allocation or reads. These authoritative full-row commands do not run cell parsers/setters/validators.

```ts
const pending = grid.applyRowTransactionAsync({
    update: [{ rowId: '1', data: { id: 1, name: 'Ada', score: 99 } }],
});
const batch = await grid.flushAsyncTransactions(); // Optional; otherwise the microtask flushes.
await pending; // Same aggregate result as batch, not individual-command metadata.
```

The frozen `AsyncRowTransactionResult` has applied/unchanged status, a per-grid batchId and aggregate RowTransactionResult. All members share one result. One candidate source/identity, processing pass, model revision, event batch and render invalidation cover the flush. An unchanged batch emits nothing. Input arrays/update descriptors are copied/frozen at enqueue; rows remain consumer-owned references. Limits are1,000 pending commands and100,000 total add/update/remove records, checked before copying oversized collections.

Update/remove IDs bind to accepted rows at flush, not intermediate added or renamed IDs. Repeated cross-command updates coalesce last-write-wins, repeated removals coalesce, and any update/remove conflict rejects the whole batch. Within one command the synchronous duplicate/conflict rules remain. Additions keep enqueue order; each addIndex addresses survivors after that command's removals, including earlier queued additions. Added rows cannot be update/remove targets until the batch commits. Final IDs are validated once, and a generated-ID structural batch changes epoch once.

Accepted replacement/refresh/epoch change or destroy resolves pending members with `{ status: 'cancelled', batchId, reason }`, where reason is dataEpochChanged or destroy; no queued operation is replayed into the new source. Rejected changes retain the queue. Same-epoch synchronous writes do not implicitly flush: queued IDs resolve against the latest accepted source, and missing/conflicting targets reject atomically. Inputs/completions are released on settlement; stale scheduled callbacks cannot consume a later batch.

Preparation failure rejects member promises without publishing a partial mutation. **Observer failure after commit also rejects delivery, but accepted data is not rolled back**, matching the synchronous API; do not retry blindly. Enqueue/flush/destroy from value callbacks or synchronous event observers violates the existing mutation guard. Promise continuations run after that guard releases. One aggregate accepted flush creates one history entry when history is enabled; clipboard and fill use the cell-mutation commands documented below.

### Cell Changes And Direct Requests

```ts
const result = grid.applyCellChanges([
    { cell: { row: { rowId: '1' }, colId: 'score' }, newValue: '98' },
]);
```

Columns must enable `isEditable`. A packet of at most10,000 distinct cells is atomic: resolve targets, parse, validate and prepare immutable setters before the normal row command prepares final identity/processing/presentation. Multiple columns of one row compose in input order; later setters may not overwrite earlier requested values. `oldValue` in change records refers to accepted data, not an intermediate candidate. Changing an identity field revalidates final uniqueness. Duplicate targets (including row-ID/display-index aliases), malformed input and callback failures throw. Ordinary validation, read-only and unavailable failures return `invalid`/`readonly`/`unavailable` with the failing input index, without committing other changes. Equality/empty input returns `unchanged`, without versions/events/frames. Callback errors retain contextual error events and reentrancy guards.

Options accept `origin` (default `api`) and optimistic `dataEpoch`/`modelVersion` guards. A mismatch returns `stale` before source/value callbacks. Display-index addressing works without a configured identity; row-ID addressing requires one. Explicit ID commands can address filtered/paged-out rows and hidden data columns. Generated IDs are temporary and scoped to their epoch. An applied result contains frozen change records (previous/final rowId, sourceIndex, colId, oldValue/newValue); raw values remain consumer-owned, not deep-cloned. One `cellValuesChanged` batch event follows `rowDataChanged` and precedes `modelUpdated`, with shared committed versions and explicit origin. Other origins use event source `ui`.

For a direct/lazy source, the same command returns `requested` and emits one `cellEditRequest` containing requestId, dataEpoch, origin and parsed/validated changes. It never invokes setters or mutates/scans the source, creates no pending request store and changes no model versions or frames. The consumer may accept/reject externally; acknowledge accepted source updates with `refreshRows()` or `setRowSource()` **outside event dispatch**, for example in a queued microtask. Epoch guards prevent replay after refresh/replacement. A request is not a successful local mutation or automatic acknowledgement.

### Cell Editors

Editing commands are `startEditing(cell): boolean`, `getEditSession()`, `commitEditing(newValue)` and `cancelEditing()`. Sessions are transient logical addresses/tokens, not serialized GridState or DOM owners. `startEditing` prepares the factory, visibility and logical focus before replacing an existing editor; a rejection preserves that editor. The existing frame mounts it in its bound cell. A delivered direct request closes the committing session before observers run, even when a listener throws; the session transition changes only its transaction revision/frame, not the source model.

Enable `isEditable` on data columns. Without a factory, text/numeric/date values use a text input and booleans use a nullable select. Untouched built-ins preserve the initial raw value, including `undefined` and Date identity. `cellEditor` takes precedence over the legacy `editor(value, row)` callback; the legacy adapter supports native input/textarea/select only. Keyless computed columns require an immutable valueSetter for owned writes.

```ts
cellEditor: ({ value, document }) => {
    const input = document.createElement('input');
    input.value = String(value ?? '');
    return {
        element: input,
        getValue: () => input.value,
        destroy: () => { /* Release consumer listeners/resources here. */ },
    };
},
```

`CellEditorParams<T>` includes the raw value, document, api and shared cell-edit context. A `CellEditorInstance` owns a detached, same-document HTMLElement, required getValue/destroy, and optional mount/start/focus/validate(value)/commit/cancel hooks. Validate returns null or a nonblank error message. All hooks are synchronous and guarded against reentrant mutations; errors include operation/column/source context. The grid destroys an instance exactly once and detaches its DOM; consumer cleanup must release its own listeners/resources. Factory failure cannot replace the accepted session. A disabled grid creates no editor controller or controls.

Enter/F2/double-click starts editing. F2 keeps its existing native checkbox/header-control priority. Enter commits; plain Enter in a textarea inserts a newline and Ctrl/Meta+Enter commits. Escape cancels. Tab/Shift+Tab commits and moves logical data cells with row wrapping, releasing native traversal at the endpoints. Invalid Enter retains a linked error state; invalid Tab or external departure cancels without trapping focus. Native IME/text selection/clipboard stays with the input. Forward native Tab retires its editor on focusout, or before the next existing frame rebinds cells, so removing the key target cannot abort traversal.

Valid external blur attempts commit without stealing the new focus. Accepted data/view/layout changes, unavailable bindings and scrolling the edited cell out of its pooled range cancel it; rejected/no-op commands retain it. Programmatic commitEditing(value) uses the shared value pipeline directly. Editor drafts and resources never belong to recycled nodes or saved grid state. Automated DOM/keyboard/ARIA evidence is not an actual screen-reader or physical-device pass.

### Clipboard

Set `clipboard: {}` to enable; the default `false` creates no clipboard controller or listeners. Options are `copyMode: 'formatted' | 'raw'` (formatted), `maxCells` (10,000, also the hard cap) and `maxTextLength` (1,048,576 UTF-16 units; hard cap 4,194,304). Limits must be positive safe integers.

```ts
const text = grid.getClipboardText(); // Synchronous formatted text, no browser IO.
await grid.copyToClipboard({ raw: true });
const pasted = grid.pasteFromText('Product\t12\r\nOther\t8');
await grid.pasteFromClipboard();
await grid.cutToClipboard(); // Clears only after a successful write and stale-state check.
grid.deleteSelectedCells();
```

Targets are current cell ranges, otherwise the focused data cell, not row-selection membership. Only visible data leaves and current displayed-page rows participate; utility columns never do. Overlaps are deduplicated. Multiple ranges use selected-row/column union axes with empty fields for unselected intersections. The entire matrix, including holes, counts toward the limit. Hidden-only or absent targets return null without IO. A single-cell paste expands down/right within current-page bounds; a larger selection accepts a scalar broadcast or an exactly matching union matrix, never truncation or implicit new rows.

Native copy/cut/paste uses `text/plain`; Delete/Backspace uses the existing keyboard arbiter. Inputs/editors, IME, native text selection and already-handled events keep their behavior. TSV quotes tabs/newlines/quotes, accepts CR/LF/CRLF separators and emits CRLF. Invalid quoting, ragged input, shape mismatch and exceeded limits throw before mutation. HTML/formula-looking text remains literal; there is no HTML import or formula evaluation. The bounded codec adapts [d3-dsv 3.0.1](https://github.com/d3/d3-dsv/blob/344677983ac44e7bbf0e2527ad7f0223d66a2f38/src/dsv.js); its ISC notice and adaptation details are retained in `src/data/clipboard/TsvCodec.ts`. No runtime dependency is added.

Paste, cut and delete use one atomic cell command with normal parsers, validators and immutable setters. Read-only/computed/unavailable/invalid members reject the whole change. Clear supplies null; a validator can refuse it. Direct sources emit requests, never owned writes; an unavailable row cannot be copied as a fabricated blank. Results reuse `CellMutationResult`; copy returns text, or null without a target. Raw copy uses ISO for Date and String for other nonblank values, not typed object serialization.

Programmatic methods require the document's Clipboard API and its browser permissions/secure context; there is no hidden-input fallback. Denied/unavailable IO rejects and reports `clipboardRead`/`clipboardWrite`; native data failures report `clipboardData`. Copy never mutates rows. Pending cut/paste becomes stale after accepted data/view/layout/focus/selection/edit changes or destroy, before parsing or applying values. Cut can copy text successfully and still refuse to clear after validation/processing failure; accepted changes are not rolled back if an event observer throws. Real OS permission round-trip evidence currently covers Chromium only; native-event and deterministic IO tests cover all three engines, not every OS/device.

### Undo/Redo

Opt in with `history: {}`. `getHistoryState()`, `canUndo()`, `canRedo()`, `undo()`, `redo()` and `clearHistory()` expose transient history; it is not saved in GridState. Defaults:100 entries,10000 retained row references and10000 changed-cell records. Configurable `maxEntries`, `maxRows` and `maxCells` have hard caps1000/100000/100000. Counts include undo and redo, and both before/after references for an updated row; they do not estimate the heap of nested consumer data.

One accepted cell/bulk/edit command, row transaction or aggregate async flush is one entry. Failure, equality and direct requests add nothing and preserve redo. A new accepted change discards redo. Oldest complete entries are evicted to fit the limits; an individual oversized change clears the chain so undo cannot cross an unrecorded operation. Keep consumer row/value graphs immutable: history retains only changed before/after references, not deep clones or whole-grid/source snapshots.

Replay restores exact accepted rows through the existing identity/processing/presentation/selection/focus transaction. Parsers and setters are not reinvoked on already accepted raw values; derived setter fields and structural source positions are restored too. Failed preparation leaves data and cursor intact. An observer error after commit does not roll back replay. `HistoryResult` is applied with direction and RowTransactionResult, empty, or disabled; `historyChanged` shares committed versions and describes record/undo/redo/clear/dataChange/limit. Root navigation Ctrl/Meta+Z, Shift+Z and Y use the same owner; editors/native text controls retain their own undo.

Stable-ID structural edits can be reversed. Generated/implicit IDs support same-epoch value changes; generated structural changes clear history rather than replaying across epochs. Accepted source replacement/refresh clears it; rejected replacement and ordinary view/column/focus/selection changes retain it. Pending async transactions are not implicitly flushed by undo. Destroy releases both history directions.

### Fill

Opt in with `fill: {}`; `maxCells` defaults to10000 (also the hard cap), and `showHandle` defaults to true. `fillCells(source, target)` accepts ranges shaped as `{ start: CellAddress, end: CellAddress }`. Reversed endpoints normalize in logical visible-column order, including pinned columns and RTL. The current-page target must contain the full source; its area is bounded before raw value sampling. Required identity-address lookups still use the normal row model. Hidden/utility/out-of-page endpoints are not implicit writable targets.

Fill snapshots the entire raw source first, repeats its pattern above/below/left/right with positive modulo, excludes source cells from writes, and applies one atomic parser/validator/setter command with fill origin and one optional history entry. It does not infer numeric series, format/convert TSV, add rows, partially write or mutate previews. Direct sources only emit validated requests; unavailable source data returns unavailable. Disabled fill returns null without inspecting ranges.

With range selection enabled, one contiguous rectangular selection exposes a fill handle at its bound logical end cell. Dragging previews the expanded rectangle through the existing autoscroll/frame owner; only release submits a mutation, and the original source selection remains selected. Escape, lost capture, another pointer, external focus, resize, newer committed revisions or destroy cancel without writes. Recycling hides the handle but an active drag keeps its logical source. Multiple/sparse ranges, active editors and unbound endpoints hide it. `showHandle: false` disables the handle without disabling the API or keyboard.

Root navigation Ctrl/Meta+D fills a selected rectangle from its first logical row; Ctrl/Meta+R uses its first logical column. Native inputs, IME and browser text selection retain native behavior. These shortcuts are consumed when fill is enabled even if no supported range exists, preventing accidental browser reload/bookmark actions. Automated desktop pointer/keyboard coverage does not establish physical touch or screen-reader support.

### Custom Cell Renderers

Data and computed columns can opt in with `cellRenderer`; `defaultColDef` may supply it too. The factory receives `CellRendererParams<T>`: raw `value`, `formattedValue`, `data`, `colId`, current `rowId`/`dataEpoch`, source/display indices, the owning `document` and `api`. Rendering does not require selection or eagerly materialize direct rows. Generated row IDs remain epoch-local. The getter and formatter each run once per changed custom binding; copy/edit/processing still use their own normal value contracts, not consumer DOM.

```ts
cellRenderer: (params) => {
    const element = params.document.createElement('span');
    element.textContent = params.formattedValue;
    return {
        element,
        update(next) {
            element.textContent = next.formattedValue;
            return true;
        },
        destroy() {
            // Release consumer-owned listeners, subscriptions and references here.
        },
    };
};
```

`CellRendererInstance<T>` owns one detached same-document HTMLElement and requires `destroy()`. Optional `mount()` runs after insertion. Optional `update(params)` must return a boolean: true keeps the captured root for the same logical owner, false recreates after disposal; an absent update also recreates on a changed binding. Root and hooks are captured once under the callback guard. Instances and roots cannot be shared or reused after disposal. Layout/focus/selection-only frames do not invoke lifecycle callbacks. Owner/epoch changes, unavailable data, column release, row recycling and Grid destruction dispose before pool reuse, exactly once even when cleanup throws.

Callbacks are synchronous; Promise/thenable results are unsupported. Factory/mount/update failures clear only the affected cell and report deduplicated contextual errors; later data/refresh bindings can recover. Cleanup errors use `rendererDestroy`, and remaining resources are still released if an error listener throws. Use constructor `onError` to observe initial-render failures. Consumers must not mutate accepted rows or issue reentrant grid commands, replace the owned root, steal focus during callbacks or retain transient params unnecessarily. The core does not retain copies of params/row/value context; consumer closures and external resources remain the consumer's cleanup responsibility. Native controls keep their event behavior, and checkbox/editor siblings remain separately owned. Without a renderer, the ordinary text-only fast path is retained.

### Value And Processing Semantics

Sorting requires `isSortable`; filtering and quick-filter participation require `isFilterable`. A normal header click cycles ascending, descending, then unsorted; Shift-click changes an additive sort. Ties preserve source-index order. `null` and `undefined` sort last in either direction. Explicit data types reject incompatible values instead of coercing them; date comparison uses UTC dates and date-time comparison uses timestamps. See the [filter contract](./planning/phase-2-wp5-filtering-design.md) for operator, blank, and operand semantics.

`valueGetter`, `formatter`, `comparator`, `quickFilterTextGetter`, and `filterPredicate` receive the exported parameter objects. Callbacks run synchronously and must not issue grid mutations or call `destroy()` during evaluation. Callback results are not a general retained value cache. Render-time getter/formatter failures clear only the affected cell, set its error class/ARIA state, and emit deduplicated contextual errors; a later refresh can recover the cell. Processing failures throw and retain the previously committed state/view. Strings render through `textContent`.

For a changed mixed command, events occur in order: `columnStateChanged`, `sortChanged`, `filterChanged`, `paginationChanged`, `selectionChanged`, `focusChanged` (only changed groups), `stateChanged`, then `modelUpdated`. Pure focus emits no persisted-state/model update; selection changes emit selection/state events without recomputing processing or layout. Column-only changes preserve processing and row-model versions/mapping and never rerun sort/filter callbacks, but can reconcile selection/focus. Events describe final committed state and share transaction/model/layout/focus/selection versions. `applyState` uses source `stateRestore`, setters use `api`, and delegated interactions use `ui`. Normalized identical commands emit nothing and schedule no render. `modelUpdated.rowCount` is page-local; `totalRowCount` is the complete matched result. Grid mutations and destroy are rejected during event delivery and diagnostics `onFrame`; readonly observations remain allowed. Listener failures do not roll back committed state and do not prevent the remaining listeners from running. `processingChanged` is reserved and not emitted by the synchronous pipeline.

### Hierarchy (Phase 7)

Owned client grouping and both path/nested tree inputs share the production renderer, pools and scheduler. Server-side grouping uses the existing `serverSide` datasource with parent-local ranges, sparse display ranks, bounded metadata and a shared request/cache budget. Direct/infinite/viewport sources remain flat. The [Phase 7 record](./planning/phase-7-implementation.md) retains the complete frozen gate, comparative benchmarks, independent review findings and author-verified fixes, plus the unchanged device/AT limitations.

Groups, filler parents and totals are display nodes, never fabricated source rows. `getHierarchyCounts()` separates `sourceRows`/`eligibleRows` from `visibleNodes` and page-local `pageNodes`. Remote source/eligible counts may be `null`; visible ranks may remain provisional while descendants are unknown. Do not infer exact global totals from cached leaves. Only complete authoritative server aggregate snapshots are formatted as totals.

Remote selection remains loaded-only. Payload eviction can remove unavailable selection while retaining structural metadata and the focus address; actual node deletion reconciles focus to a surviving ancestor. Clipboard reads reject an unavailable row without fetching it, and a mixed leaf/synthetic write cannot partially issue an edit request. Remote leaf editing emits `cellEditRequest`, never mutates the accepted backend cache, and retains the existing edit-cancellation policy on datasource publication. Commands arriving before the next frame reconcile the current source identity as part of their own accepted transaction.

Flat selection continues emitting selection `version: 1`; legacy grid state v3 accepts only that original selection shape. Active hierarchy emits selection v2 with structural range endpoints. A data-only v2 selection input can be normalized into flat v1 output. Real-device/assistive-technology deferrals remain unchanged, not passed by DOM tests.

### Column State And Sizing

`getState()` emits `version: 5`, a complete `columns: { version: 1, columns: [...] }` snapshot, a selection snapshot and the authored `hierarchy` state (`flat`, `group` or `tree`). Each ordered column item contains `colId`, authored `width`, `isVisible`, `pinned`, and `flex`. Legacy v1-v4 patches leave omitted state groups unchanged; legacy constructor state uses definition defaults and empty selection. Full column restore always restores order; partial patches preserve omitted order/fields/flex unless explicitly requested. Ordinary body/header focus is transient; v5 persists installed full-width/region focus, detail expansion and pinnedTotals settings, never supplied pinned payloads.

```ts
const columns = grid.getColumnState();
grid.setColumnWidth('name', 240);
grid.setColumnVisibility('score', false);
grid.moveColumn('score', 0);
grid.applyColumnState(columns); // Complete properties AND saved order.
grid.applyColumnStatePatch({ version: 1, columns: [{ colId: 'score', isVisible: false }] });
```

Hidden columns retain processing participation and authored state; definition order is independent of visual order. Hiding all columns retains logical rows without a false empty overlay. Layout-only commands preserve vertical scroll; horizontal offsets clamp to the committed canvas.

Resizable separators use a guide and commit once on release. Escape, cancel, capture loss, reflow or recycled anchors cancel the gesture. Arrow keys change width by 10 CSS px (Shift: 1); Home uses minimum and End uses finite maximum. Programmatic widths outside constraints reject; UI widths clamp. Movable grips provide pointer dragging, edge scrolling and arrow-key moves; explicit state restore may reorder even nonmovable leaves because that flag controls the move capability, not snapshot restoration.

Flex affects visible unpinned columns only. Authored widths/weights remain in state; viewport-dependent resolved widths do not. Explicit width, fit and autosize clear flex for their targets only. Fit without IDs targets all visible center columns; `[]` is a no-op. Duplicate/unknown/hidden/pinned fit targets and infeasible exact fits reject atomically; non-target resolved widths are preserved.

Autosize requires known unique IDs and samples the header (including controls/sort adornments) plus at most 200 **displayed** rows per target. Hidden/offscreen columns can be measured without showing them; empty/unavailable rows produce header-only sizing. It invokes sampled display getters/formatters, not sorting/filtering, and never fetches missing lazy rows. Measurements inherit current CSS/fonts; wait for application fonts before invoking it. Results clamp to min/max and clear target flex in one transaction. A later callback failure rolls back every width and cleans temporary nodes. This is sample-based sizing, not an exhaustive maximum over the source.

### Direct And Lazy Sources

`rowData` and `rowSource` are mutually exclusive. A synchronous `RowSource<T>` supplies `getRowCount()`, `getRow(index)`, and optionally `getRowId()` and `getRowIndexById(id)`. It can access a million logical rows without materializing them; an unavailable row keeps its loading placeholder geometry. ID-addressed focus/ensure/restore requires the authoritative reverse lookup; no full-source scan is a fallback. A missing ID returns false; invalid indices, throws or ID mismatches reject. Index navigation can reach an unavailable placeholder, but selecting it cannot invent an identity.

Local sort, column filters, quick filter, and enabled pagination require `rowData`. In direct mode, unsupported state is rejected before mutation, including constructor `initialState`. Switching with `setRowSource()` clears that state; `setRowData()` enables client operations again. Asynchronous sources use the separate infinite/server-side/viewport strategies described above; they delegate query processing rather than sorting or filtering a partial local cache.

Column layout/sizing/pinning commands and static groups work in direct mode; unavailable rows are not prefetched. Direct editing emits validated requests rather than local writes; owners acknowledge externally through refresh/replacement. Production pinning follows the separate-surface [ADR](./planning/adr-001-pinned-surfaces-dom-contract.md) and the admitted desktop-first gate. Physical Android, actual AT and unobserved overlay/compositor environments remain unverified. Worker processing remains an optional Phase 10 candidate.

### Pinning And Narrow Hosts

`pinned` is logical `'start' | 'end' | null`; `direction` defaults to `'ltr'`.
`minCenterWidth` defaults to 80 CSS px. The vertical scrollbar stays at the
physical right edge, after pinned content, in either direction. Visible pins
must leave the minimum center width: pin/resize/show/restore commands validate
the complete future geometry and reject invalid batches without partial changes.
The minimum does not reject an unpinned host narrower than 80 px.

Detached or zero-width/zero-height hosts accept provisional column state without
binding visible cells. First reveal and external shrink can degrade/clamp pinned
clips without silently unpinning columns or changing authored state. An
`Unpin all` footer action remains available outside the clipped center, even
without pagination. In degraded geometry, recovery or equal-deficit commands are
accepted; commands worsening the pin deficit reject. Host applications can also
clear pins through one column-state patch. Layout-only reflow emits no authored
state event and preserves row processing/mapping.

Wheel input over pins forwards to the sole native owner, preserving delta units
and browser zoom modifiers. A diagonal event is consumed as one event if either
axis actually moves; at a fully blocked boundary it remains available to the
page. Touch continuation is controlled by the Grid scheduler, not native inertia;
mid-gesture page handoff and physical Android behavior remain unverified.

### Static Column Groups

Pass `columnGroups` alongside flat `columnDefs`; children reference resolved leaf
`colId`s or nested `ColumnGroupDef` records. For the Member example above:

```ts
columnGroups: [
    { groupId: 'identity', name: 'Identity', children: ['id', 'name'] },
    { groupId: 'metrics', name: 'Metrics', children: ['score'] },
];
```

Group IDs must be unique and distinct from leaf IDs. Unknown/duplicate leaf
references, duplicate groups, empty children and cycles are rejected before Grid
DOM/value callbacks. Leaves omitted from the forest remain ungrouped. The forest
is copied/frozen once; leaf hide/reorder/pin changes split its visible fragments
without changing membership or canonical processing order. State snapshots store
leaf properties/order, not groups. Collapse/reparent/whole-group drag are not
implemented. With groups, set `--next-grid-header-row-height` on the visual `.grid-container` for
one shared row metric (default 30 px); total header height includes every group
level plus the bottom leaf row. Short branches leave blank levels. Existing leaf
sort/resize/reorder controls stay on that bottom row.

### Header Menus

Leaf headers share one grid-owned popup outside recycled rows. Built-ins provide
explicit sort/clear, hide/show all, pin/unpin, sampled autosize, center fit and
reset. Sort preserves other criteria and their priority; UI sizing respects
`isResizable`, pin choices respect `isMovable`, and direct-source sorting is
disabled. Opening a menu does not mutate state. Use `columnMenu: false` to remove
buttons, controller/listeners and header sizing allowance.

```ts
columnMenu: {
    getItems: ({ colId }) => [
        { name: 'Hide', action: ({ api }) => api.setColumnVisibility(colId, false) },
    ],
},
```

The synchronous provider adds at most 32 copied/frozen `ColumnMenuItem<T>` records
after 11 built-ins. Labels use text, never HTML. Provider/action parameters contain
frozen `{ colId, name, column, api }`; `column` is authored public state, not a
pooled header or internal model. Providers may query the API but cannot mutate or
destroy the grid. Actions run after closing, may use public commands or destroy,
and follow their API event sources. Multiple commands are not implicitly atomic;
use `applyState` for one batch. Async callbacks are unsupported; returned thenable
rejections are observed, but this cannot cancel work started by an async callback.
Errors use contextual UI `error` events (`columnMenuProvider`, `columnMenuAction`,
`columnMenuCommand`); already delivered value errors are not emitted twice. A
failing error listener keeps the existing aggregate-error contract.

Enter/Space opens the trigger; Alt+Down or Shift+F10 opens from another leaf
control. Arrow keys/Home/End skip disabled entries. Escape/Tab closes with valid
focus recovery. Scroll, resize, committed transactions and recycled anchors close
the popup; post-command focus uses the existing frame. Overflow scrolling belongs
only to the popup UI, not grid rows. Show all is a single visibility patch, not
a thousand-node column picker. Filter-builder/picker UI remains later work.
`Grid/Columns/HeaderMenus` demonstrates custom/error/capability behavior;
`WithoutMenus` demonstrates opt-out. Theme tokens include
`--next-grid-menu-width` (240px) and `--next-grid-menu-trigger-width` (16px).

### Focus, Selection And Identity

Both selection modes default to `false`; keyboard navigation remains enabled.
Enabling either mode requires exactly one grid-level identity strategy:
`getRowId`, `rowKey` or `generateRowId`. Direct sources may instead provide
`RowSource.getRowId`; a grid-level strategy overrides that provider. This is a
TypeScript/runtime migration requirement for applications enabling selection,
not a new identity requirement for selection-disabled grids.

```ts
const selectable = new Grid<Member>({
    container,
    ariaLabel: 'Members',
    columnDefs: [
        { key: 'id', name: 'ID', pinned: 'start' },
        { key: 'name', name: 'Name' },
        { key: 'score', name: 'Score', isSortable: true },
    ],
    rowData: [{ id: 1, name: 'Ada', score: 95 }],
    rowKey: 'id',
    rowSelection: {
        mode: 'multiple',
        showCheckbox: true,
        checkboxPlacement: 'selectionColumn',
        checkboxPinned: 'start',
    },
    cellSelection: { mode: 'range', maxRanges: 64 },
});

selectable.setRowSelected({ displayIndex: 0 }, true);
selectable.setCellRange(
    { row: { displayIndex: 0 }, colId: 'name' },
    { row: { displayIndex: 0 }, colId: 'score' },
);
const selection = selectable.getSelectionState();
selectable.clearSelection();
selectable.applySelectionState(selection); // Live restore, without taking DOM focus.
```

Use a separate host or destroy the previous example grid before mounting this
one. `getRowId(row, sourceIndex)` must return a nonempty string.
`rowKey: 'id'` or `rowKey: ['tenant', 'id']` encodes ordered, typed field values,
not a delimiter-joined string. Fields must be present own top-level properties
containing strings, finite numbers or booleans; nested paths/null/objects are not
keys. Composite numeric/string values remain distinct. Key-derived IDs are
opaque: use display addresses or IDs from snapshots, not hand-built encodings.

Client identity validates the complete candidate source; duplicates warn with
strategy/epoch/ID/source indices and reject atomically, never last-write-wins.
Invalid constructor identity rejects construction. Direct identity checks only
observed/cache-retained entries, not source-global uniqueness; a conflicting
observed ID is rejected. Identity and diagnostics caches clear on teardown.

`generateRowId: 'index'` creates epoch-qualified temporary IDs; `'uuid'` is
client-only and requires owner-window cryptographic UUID support. Generated
selection resets on data replacement/refresh. `getSelectionState()` is the live
snapshot; its same-epoch `applySelectionState()` restore is distinct from durable
state. `getState()` exports generated selection with empty `rowIds`/`ranges`;
nonempty generated `applyState()` restore rejects. Stable client getter/key IDs
preserve matching membership across replacement and cross-grid full restore;
removed IDs are pruned. All saved snapshots are copied/frozen.

`showCheckbox` defaults to false. Embedded placement (`'column'`, the default)
uses `checkboxColId` or the first visible data leaf, preserving its text. Separate
placement (`'selectionColumn'`) creates one collision-safe fixed 40 px utility
leaf, pinned to logical start by default or end. It shares normal pin budget,
pooling and keyboard controls, but has no data key, sort/filter/menu/resize/reorder
capability and is excluded from persisted data-column order/groups/cell ranges.
The header checkbox reflects the current filtered client cohort; unsupported
single/direct bulk is disabled, not implemented as a source scan.

Normal body clicks also select rows by default when row selection is enabled;
`selectOnRowClick: false` opts out of row membership, not cell focus. Ordinary
data-cell clicks still enter navigation mode when selection is disabled; native
controls retain their own pointer/focus behavior. Ctrl/Cmd toggles row membership; Shift extends
the current view interval. With cell selection enabled, the same ordinary click
commits row/cell/focus once. Checkbox/header controls do not duplicate row clicks.
`selectAllRows()` defaults to `'filtered'` across pages; `'page'` and `'all'`
mean current page and entire client source. Bulk selection is a one-time snapshot,
not automatic inclusion of later rows. Direct bulk is unsupported.
`retainHiddenSelection` defaults to false: filters/pages prune hidden row
membership; true preserves it. Explicit selection in a mixed restore takes
precedence for that transaction only.

Cell ranges store row cohorts and column IDs, not one entry per Cartesian cell.
Shift navigation from a separate checkbox column keeps the current body row.
Entering an adjacent data leaf starts the data range there; vertical navigation
within the utility column does not alter an existing range.
Sort/filter/reorder can make a stable cohort visually discontinuous without
changing membership. Ctrl/Cmd adds ranges, Shift extends the active range;
overflow of `maxRanges` (default 64) rejects atomically. Direct large ranges use
compact epoch-scoped source intervals, not fetched stable-ID lists. Interval
restore requires the same data epoch and resets on direct source replacement;
it does not promise cross-source lazy-range identity persistence.

`displayIndex` is zero-based within the **current displayed page**. `colId` is
the column identity, not necessarily its data key. Focus/ensure return false for
valid missing/off-page/unmeasurable or fully clipped targets; malformed addresses,
unknown/hidden columns and unsupported ID lookup throw before mutation.
`setFocusedCell`/`setFocusedHeader` default to `focusDom: true` and
`ensureVisible: true`. Pass `focusDom: false` for logical focus without taking
native focus. `ensure*` supports `nearest` (default), `start`, `center`, `end`,
uses the sole native viewport and never changes pages or selection.
Accepted visibility/focus may finish binding on the existing Grid frame.

The visual/theme frame remains `.grid-container`; `.grid-interaction-root`
contains header/body and owns the named `role=grid`, one Tab stop and
`aria-activedescendant`. Footer, popup and status remain separate semantic UI.
`ariaLabel` defaults to `Data grid`; `ariaLabelledBy` references external labels;
supplying both or blank naming options rejects. Actual screen-reader announcements
are not yet accepted. Automated scanner/DOM/native AX evidence and its scoped
limitations are recorded in the [active Phase 4 plan](./planning/phase-4-implementation.md).

| Navigation/control mode | Keys                                                                                                                                                                                                                                                       |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Enter/leave composite   | Tab/Shift+Tab enter or leave; arrows stay inside, never loop through every cell with Tab                                                                                                                                                                   |
| Move                    | Arrows (physical left/right in RTL), Home/End, Ctrl/Cmd+Home/End, PageUp/PageDown; remain on current page                                                                                                                                                  |
| Select                  | Shift+arrows extend ranges; Shift+Space toggles a row; Ctrl/Cmd+A selects the cohort in range mode, or supported client rows when cell selection is disabled (unhandled in single-cell mode); Ctrl/Cmd+Space selects the focused data column in range mode |
| Clear                   | Escape clears cell ranges first, then row membership; active drag/menu/control mode handles its own cancellation first                                                                                                                                     |
| Header/control          | Enter/Space sorts the logical header; Shift is additive. F2 enters/cycles available native controls; Escape/F2 returns. Native checkbox Space toggles; Tab leaves body control mode                                                                        |
| Menu                    | Alt+Down or Shift+F10 opens the logical leaf menu; Escape/Tab closes with valid recovery                                                                                                                                                                   |

Mouse/pen ranges preview and edge-scroll through the existing scheduler, committing
once on release without changing independent row membership. Escape, capture loss,
external focus and newer revisions cancel stale previews. Synthetic/browser pen
checks are not a physical pen or Android support claim. Editors, clipboard/paste/delete,
fill/history and custom renderer lifecycles are implemented in Phase 5;
whole-phase verification remains open.

## Interaction Themes

Use `next-grid-theme-light` / `next-grid-theme-dark` on the `.grid-container`
or a surrounding theme scope. An explicit frame theme wins over surrounding
scopes; otherwise the nearest scope wins, then `prefers-color-scheme`.
Native controls inherit the same resolved `color-scheme`. Nearest-scope styling
uses CSS `@scope` in the current supported browser matrix; older browsers are
not newly certified by this behavior.

Selection colors are independent: `--next-grid-row-selected-bg/text` for rows,
`--next-grid-cell-selected-bg/text` for ranges,
`--next-grid-cell-selected-border` for the range contour,
`--next-grid-focus-color` for the active cell,
`--next-grid-checkbox-accent` for native checkboxes, and the retained
`--next-grid-fill-handle-color` for the fill handle. These suffixes denote
separate custom properties, for example `--next-grid-row-selected-text`.
Existing token names remain valid; when overriding a background, check its
corresponding text color as well. Inline frame tokens and application stylesheet
overrides remain available.

`--next-grid-row-selected-inactive-bg`,
`--next-grid-cell-selected-inactive-bg/text` and
`--next-grid-cell-selected-inactive-border` control retained selection when focus
leaves the entire visual grid. Editors, menus and footer controls inside the
frame keep the active palette; this does not alter logical selection or focus.
Ranges outline the selected union, not every cell or an artificial viewport
rectangle. Logical row hover spans pinned fragments; zebra remains off.

`--next-grid-loading-text`, `--next-grid-data-error-bg/text` and
`--next-grid-editor-invalid-border` cover asynchronous and validation states.
Error cells keep their own text/background under selection. Native select
editors use opaque theme pairs and retain native keyboard behavior; popup
appearance still depends on browser/OS.

Storybook `Grid/Themes/Interaction States` and `Rtl Interaction States` expose
selection, native editors, validation, badges and live loading/error states,
including an independent grid theme on the opposite page theme. The same
story glob and source-hidden deployment configuration include these examples.

## Development

```bash
npm ci
npm run dev
npm run typecheck
npm run lint
npm test
```

Install Chromium once with `npm run test:browser:install`. `npm test` runs the unit tests and every functional browser suite in Chromium, a few spec files at a time; `npm run test:cross-engine` adds Firefox and WebKit (install them with `npm run test:browser:install:all`). `npm run test:browser:regression` reruns the inherited virtualization/lifecycle gates and combined 100k-row / 1,000-column processing stress case. `npm run test:browser:stories` starts live Storybook on port 6008 and verifies sorting, filtering, state restore, footer controls, overlays, errors, and light/dark themes. `npm run bench:processing` records 10k/100k synchronous processing distributions; timing values are diagnostic, not portable CI thresholds. Raw browser gate data is attached to the Playwright report.

The Storybook test server uses `agent_sandbox/storybook-tests-cache/` through its `CACHE_DIR` environment, keeping its generated modules and dependency cache separate from a running developer Storybook instance.

`Grid/Stabilization/ScrollAndLiveUpdates` and `RtlScrollAndLiveUpdates` combine
100k lazy viewport rows and1,000 columns, live payload updates during selection,
pins, datasource failure/recovery and refresh/destroy cleanup. Frame load is
story-only, bounded0-40ms and disabled by default; it is not production work or
a portable FPS benchmark. The datasource subscription owns its update timer.
Diagnostic counters use `aria-live="off"`; automated selection/geometry checks
do not establish actual screen-reader, touch or compositor support. Both stories
use the shared theme/lifecycle and the same source-hidden deployment configuration.

`Grid/Interaction` contains keyboard, row/range selection, checkbox, identity,
state restore, error/recovery, pinned/grouped RTL and client/direct stress stories.
Its controls call the public Grid API. `npm run test:browser:interaction` runs the
interaction suite in Chromium; add `-- --engines=all` for Firefox and WebKit.
The 100k-client / million-direct x1000-column stress matrix is in
`npm run test:browser:stress`. Scanner and DOM results do not establish actual
screen-reader support.

`Grid/Editing` demonstrates Phase 5 through the public API:

- `ValidatedInventory`: typed editors, validation, conditional read-only cells and
  an immutable computed-value setter. Currency parsing preserves raw precision;
  formatting rounds only the displayed text.
- `CustomEditors`: lifecycle-aware select and legacy native textarea adapters,
  including cancellation and disposal when their column disappears.
- `ClipboardFillHistory`: quoted TSV, multiple ranges, cut/paste/delete, bounded
  fill, keyboard/handle interaction and grouped undo/redo. Clipboard API access
  still depends on browser permission; the TSV field also works without it.
- `Transactions`: immutable add/update/remove and aggregate asynchronous updates
  with explicit flush and one history entry per accepted batch. The queued sample
  targets IDs1/2 and is disabled when either is removed; undo/reset restores it.
  Same-turn commands auto-flush in a microtask, so a later Flush can have no work.
- `DirectRequests`: lazy source owners explicitly accept or decline requests;
  the grid never writes directly into that source.
- `RendererLifecycle`: native renderer controls, same-owner updates and exactly-once
  cleanup on hide/rebind/destroy, with visible resource counts.
- `RtlWorkflow`: the same editing/bulk workflow with logical RTL and pinned columns.

All seven support the shared light/dark theme. `Grid/Basic` also enables editing
and history; large-data baseline stories keep those features disabled. These
stories are interactive examples, not proof of physical IME/Android/screen-reader
behavior; those environments remain in the deferred-work register.

`Grid/Showcase/ProjectPortfolio` contains240 deterministic projects with unique IDs,
varied regional cohorts, owners, budgets, dates and completion values. It combines
colored department/status badges, owner
initials, accessible progress bars, formatted dates/currency and native/custom
editors. Department/status selects, a completion slider and the raw-value budget
editor use the existing atomic mutation/history pipeline. Display rounding never
replaces the stored budget. Search, department filtering, undo/redo and responsive
light/dark layouts use the public API; no new runtime dependency is introduced.

Five additional `Grid/Showcase` stories each contain80 deterministic records and
share search, domain filtering, Undo/Redo, reset and responsive light/dark styling:

| Story            | Formatter and editor examples                                                                                                                           |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Orders`         | Payment/delivery badges, quantity/price/discount editors and computed totals.                                                                           |
| `SupportQueue`   | Priority/SLA badges, assignee selects and working per-ticket Close actions. SLA is measured against the displayed fixed UTC snapshot, not a live timer. |
| `TeamCapacity`   | Employee initials, department badges, workload/overload meters and validated weekly hours.                                                              |
| `BudgetPlanner`  | Currency/variance colors, budget utilization, raw numeric editors and explicit zero-plan handling.                                                      |
| `ReleaseControl` | Version/environment/status badges, native feature-flag checkboxes, rollout sliders and UTC date editing.                                                |

These are local UI examples using the existing public mutation/history and
renderer/editor lifecycle contracts, not backend-connected management tools.

See [the roadmap](./planning/roadmap.md) for completed work, active work packages, and planned capabilities.

`npm run test:browser:columns` runs the production center/pinned/group/menu suites;
`npm run test:browser:stress` runs the mixed-layout stress. Add `-- --engines=all` for
Chromium/Firefox/WebKit after `npm run test:browser:install:all`. `npm run test:browser:surfaces` is the isolated
selected-surface prototype, not a substitute for production or real-device
verification. `Grid/Columns/Interactive` covers resize/reorder/visibility,
fit/autosize, flex and full restore; `StateTransactions` adds legacy constructor
and partial/legacy/full restoration with computed columns and shared defaults.

The maintained scroll profile is reproducible with
`npm run test:browser:columns -- --engines=all --grep "stabilization scroll profile"`: 100k rows x
1000 columns, both axes/directions, pinned surfaces, three engines, and bounded
inclusive JS-stage instrumentation. It is not an FPS or compositor-drift test.
`npm run bench:hierarchy` uses 25 measured samples and one warm-up for
all 30 workloads. See the stabilization plan for paired baseline provenance,
raw-result limitations and the explicitly admitted budget exception.

## Third-Party Notices

The TSV codec adapts text-row parsing/quoting from d3-dsv 3.0.1, commit
344677983ac44e7bbf0e2527ad7f0223d66a2f38, under the ISC license:

```text
Copyright 2013-2021 Mike Bostock

Permission to use, copy, modify, and/or distribute this software for any purpose
with or without fee is hereby granted, provided that the above copyright notice
and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH
REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND
FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT,
INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS
OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER
TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF
THIS SOFTWARE.
```
