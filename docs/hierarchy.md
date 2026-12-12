# Hierarchy API and Protocol

Grouping and trees run on the client and server-side row models with the same recycled
rows, native viewport and frame scheduler as flat rows; there is no separate tree renderer.
Pivot, cell spans, detail rows and pinned totals have their own guides
([Pivot](./pivot.md), [Advanced layout](./advanced-layout.md)). Android touch and screen-reader
speech (for example NVDA) are not verified yet.

With `next-grid-js/core`, client grouping and trees need `GroupingModule` from
`next-grid-js/grouping`, and server grouping needs `RemoteModule` from `next-grid-js/remote`
([Entries and modules](./modules.md)). Replacing the rows of a server-grouped grid with
`setRowData` builds a client hierarchy, so it needs `GroupingModule` as well.

## Client Grouping

```ts
import { Grid, encodeHierarchyKey, decodeHierarchyKey } from 'next-grid-js';

interface Sale {
    id: string;
    region: string;
    team: string;
    revenue: number;
}

const grid = new Grid<Sale>({
    container,
    rowData: sales,
    getRowId: (row) => row.id,
    columnDefs: [
        { key: 'region' },
        { key: 'team' },
        { key: 'revenue', cellDataType: 'number', isEditable: true },
    ],
    rowGrouping: {
        columns: ['region', 'team'],
        autoColumn: { name: 'Sales hierarchy', width: 240, pinned: 'start' },
    },
    valueColumns: [{ colId: 'revenue', aggFunc: 'sum' }],
    aggregationScope: 'filtered',
    groupTotals: true,
    grandTotal: true,
    defaultExpandedDepth: 1,
    aggregateFormatter: ({ value }) => (value === null ? '' : String(value)),
});

const node = grid.getDisplayedRowNode(0);
if (node?.kind === 'group') {
    grid.setGroupExpanded({ kind: 'node', key: node.key }, true);
    grid.ensureDisplayNodeVisible({ kind: 'node', key: node.key }, 'start');
}
const saved = grid.getState(); // version 4; JSON-serializable authored state
grid.collapseAllGroups();
grid.applyState(saved);
const encoded = encodeHierarchyKey('EMEA');
const original = decodeHierarchyKey(encoded);
// Dispose through grid.destroy() when removing the host.
```

Grouping columns are stable existing `colId`s (defaulting to `key`), never the
generated group/selection column. Missing, duplicate or incompatible columns
reject before publication. The mandatory generated group column is independent
of real data columns; configure it through `autoColumn`, not an application column
using a reserved ID. `setRowGrouping(options | false)` changes grouping;
`setHierarchyOptions(options | false)` also configures tree, aggregates and totals.
A failed candidate retains data, geometry, interaction, revisions and events.

Keys use typed canonical segments, not labels or delimiter-concatenated paths.
Text, finite numbers, booleans and valid dates retain distinct identities;
null/undefined share a blank bucket and negative zero equals zero. Unsupported
objects/non-finite values require `rowGrouping.keyGetter` returning a supported
key. Use `encodeHierarchyKey`/`decodeHierarchyKey`; do not invent/parse the encoding.
A branch address includes mode, ordered grouping columns, canonical path and kind.
Data addresses add stable identity or an epoch-scoped source identity. Retain the
returned `node.key` for structural commands, not `nodeId` as a user row ID.

Groups keep source-encounter order unless their grouping column is explicitly
sorted. Leaf sort applies within siblings; value-column sort is not aggregate
sort. Filters apply to real rows and preserve matching ancestor chains.
`aggregationScope: 'all'` changes aggregate input only, not visibility: unmatched
groups do not reappear. Expansion never changes an aggregate.

## Aggregates and Totals

Built-ins: `sum`, `count`, `min`, `max`, `avg`. Numeric functions consume finite
numbers only; count counts participating real rows even for blank values. Empty
sum/count are 0; empty min/max/avg are null. Average carries numeric sum/count,
not averages of subgroup averages. Overflow rejects the candidate.

`aggregateFunctions` is a runtime registry keyed by `aggFunc`. Definitions provide
`compute({ values, node, colId, scope })` over a guarded iterable of resolved real
input values. Return string/finite number/boolean/null, not model internals.
Optional `accumulator` has `create`, `add`, optional inverse `remove`, and `finish`,
using immutable scalar-record state. Without an inverse, touched groups may need
an ordered rescan. Failures stay atomic. Persist registry names, not callbacks;
install the same registry/tree/key callbacks before restoring saved state.

Ordinary row getters/formatter/renderer/editor receive only actual data. Synthetic
aggregate formatting uses `aggregateFormatter` with value/node/column/scope context.
Preserve desired null/empty output rather than converting an empty average to 0.
Group totals trail expanded structural children; grand totals trail the whole
display, not every page. Both default off. Terminal tree rows never have their
own subtotal; real parents and fillers may own one.

## Both Tree Inputs

Choose exactly one adapter:

```ts
treeData: { getDataPath: (row) => row.path }
// Or nested roots:
treeData: { getChildren: (row) => row.children, getTreeKey: (row) => row.id }
```

Paths are nonempty string arrays. Missing parents become synthetic fillers; real
data may occupy internal parents. Every real node contributes once to aggregates
and source counts, including real parents, never fillers. Nested sibling keys
come from `getTreeKey` or stable `getRowId`/`rowKey`, not generated indices/UUIDs.
Cycles, repeated membership, duplicate keys/paths and invalid collections reject.

Nested children become ingestion-owned sidecar edges. A scalar update returning
the same previously ingested collection reference (or undefined) preserves current
owned edges even when that unchanged caller array still contains removed children.
A different collection replaces the subtree; an empty array clears it. Adding a
root may add a subtree; removing a parent cascades. Undo/redo retains structural
edge/source deltas as well as values. Caller arrays/objects are never mutated.

Paths remain authoritative per real row. Moving only a parent's path moves that
row, not its descendants; unchanged descendants leave a filler at the old path.
Move a subtree by explicitly updating all affected paths in one transaction.
Validate final destinations together (including paths vacated in the same batch);
duplicate destinations reject atomically.

After tree ingestion a direct path/nested kind switch rejects, even if that owned
inventory is displayed flat/grouped. Approved replacement workflow:
`setHierarchyOptions(false)`, `setRowData(newInput)`, then
`setHierarchyOptions({ treeData: newAdapter, ... })`. Replacement follows normal
identity/selection/history rules. Atomic same-membership adapter migration is
deferred as DF-006, not implemented by importing stale children.

## Counts, State and Interaction

`getHierarchyCounts()` is null in flat mode. Otherwise it separates sourceRows,
eligibleRows, loadedDataRows, visibleNodes, pageNodes and displayExtent. Client
source/eligible counts count real rows. Visible/page counts include displayed
groups, fillers and totals. Pagination windows visible nodes, not top-level
groups; a subtotal may land on a different page from its owner. Remote source/
eligible totals can be null; an estimated display horizon is not an exact dataset.

`getDisplayedRowNode(displayIndex)` distinguishes leaf, real/filler tree, group
and aggregate with parent/level/key/availability. It never fabricates `T` for a
group or hole. Existing source APIs/row addresses still address real data.
It answers only while client grouping, tree data or server grouping is active: on a flat grid
it returns `undefined`, so read a displayed row there with `getRowAddress(displayIndex)` or keep
the row data in the application. A pivot result has its own `getDisplayedPivotNode`.
In a remote hierarchy, `sourceIndex` is a bounded local leaf slot, not a
server-global ordinal. Payload eviction/refetch and structural retirement have
different identity lifetimes; retain stable IDs or returned structural keys,
not a slot as a permanent application identifier.
`setFocusedDisplayCell`/`ensureDisplayNodeVisible` address structural nodes without
reserved user-ID prefixes. `ensureRowVisible` and `ensureCellVisible` take data rows only: for
the display index of a group, filler or total row they return `false`. Removed/collapsed focus falls back to surviving nodes;
stale epoch/schema keys cannot alias current data.

Synthetic groups/fillers/totals are neither row-selected nor edited. Real tree
parents are data. Group toggles are separate from data-row checkboxes; there is no
cascading group-row selection. Header select-all addresses eligible real data.
Hidden-selection policy still governs collapse/filter/page retention. Remote
selection/select-all mean loaded rows only; payload eviction may remove
unavailable selection. Ranges can have structural endpoints; copy distinguishes
raw/formatted synthetic values. Mutations/paste/fill preflight the entire rectangle
and reject synthetic/unavailable writes, never partially apply them. Remote editing
remains controlled `cellEditRequest`; local transactions/history use the existing
immutable mutation pipeline.

State v4 adds hierarchy/structural ranges; legacy v1/v2/v3 patches keep migration
semantics. Expansion is a default depth (0, a finite nonnegative depth, or `'all'`)
plus canonical path overrides, not millions of ranks. Full restore prepares all
column/query/selection/hierarchy participants atomically. Runtime registry/callbacks
are external. Returned snapshots/events remain valid after later commands/destroy
without a mutable Grid owner. Expansion paths materialize lazily when explicitly
reading `expansion.overrides` or serializing the snapshot (for example with
`JSON.stringify`); obtaining `getState()` alone does not enumerate every path.
Keep full serialization out of render loops and do not measure it as a free index lookup.

## Server-Side Group Protocol

Enable `rowModelType: 'serverSide'` with `rowGrouping` and a server-side `datasource`.
Infinite, viewport and synchronous direct/lazy sources do not run this hierarchy;
tree mode is client-only. Server grouping does not locally execute application
key/aggregate callbacks as a fallback.

`getRows(request)` receives parent-local `[startRow, endRow)`, canonical ancestor
`groupKeys`, ordered `rowGroupCols`, `valueCols`, scope/totals, query/context,
generation/request ID and AbortSignal. Root keys are empty. Use typed `nodes`
instead of flat `rows`:

```ts
return {
    startRow: request.startRow,
    nodes: [
        {
            kind: 'group',
            key: encodeHierarchyKey('EMEA'),
            label: 'EMEA',
            childCount: { kind: 'final', count: 1000 },
            childAggregate: {
                revision: 'query-42-emea',
                status: 'complete',
                values: { revenue: 12000 },
            },
        },
    ],
    rowCount: { kind: 'final', count: 1 },
    parentAggregate: {
        revision: 'query-42-root',
        status: 'complete',
        values: { revenue: 12000 },
    },
};
// At leaf depth: nodes: [{ kind: 'leaf', data: validatedSale }, ...]
```

Each parent count describes direct children, not descendants. Known/final are
exact; estimated counts are sparse provisional horizons. Validate application
JSON/query semantics. Wrong ranges, schema/key/depth, duplicates, unsupported values
or inconsistent envelopes reject the whole response. Honor AbortSignal for actual
I/O: guards cannot terminate opaque application promises/buffering.

Aggregates are authoritative server snapshots with complete/partial status and
revision, never a fold of cached blocks. Missing snapshots do not become invented
zero/complete totals. Conflicting values for the same revision reject; query
refresh is required rather than retrying incompatible data. The story backend
is a deterministic mock, not proof of a production backend.

One global payload/block/concurrency budget covers all parents, with one datasource
owner. Separate bounded metadata (default limit 10,000 entries) retains counts/weights/paths after payload
eviction. Unloaded spans are compressed: million-child counts do not allocate a
million placeholders or fetch skipped branches. Expand-all changes known-node
policy without eager loading; the existing frame demands visible ranges. Late
query/context/source/mode results cannot resurrect retired state. Datasource
destroy runs exactly once.

`remoteOptions.maxHierarchyMetadataEntries` sets the initial server hierarchy cap
(a positive safe integer, default 10,000). It is snapshotted at construction,
including when grouping is enabled later. The effective runtime cap survives
refresh and flat/group mode changes; it is not serialized authored state.
`setHierarchyMetadataLimit(limit)` increases or safely changes the budget. Unsafe
shrink or failed expand/restore leaves accepted state intact. Incoming overflow
becomes a bounded demanded-range error preserving accepted rows/ranks. Collapse
expendable branches or raise the limit, then `retryFailedRows()`. Payload eviction
preserves weights/anchors. Estimate changes retain the top structural node and
intra-row offset when possible; removed anchors fall back to surviving relatives.
Pagination retains/clamps its page, not fetches all earlier branches or follows
an off-page anchor to another page.

## Performance and Verification Boundaries

An ordinary toggle avoids full flatten/getter/aggregate passes, but a full command
can still pay for selection reconciliation. Explicit expand-all, serialization,
initial build, filters and touched-group mutations also have nonconstant cost.
`npm run bench:hierarchy` measures complete commands separately from
settled/render windows and actual long tasks on fixed10k/100k, deep10k and sparse1m
inputs. The flat baseline runs the same helper on an archived build from before
hierarchy support. Five samples give empirical p95 (the maximum), not a statistical-tail/FPS
promise, native input latency or exact heap/object bytes.

Three-engine DOM/keyboard/geometry evidence does not prove actual speech, native
touch inertia/handoff or every hardware compositor/overlay configuration. Screen
readers, Android touch and native compositor overlays are not yet verified for
hierarchy rows.
