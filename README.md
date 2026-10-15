# next-grid-js

NextGrid is a framework-agnostic TypeScript data-grid project focused on bounded DOM usage, deterministic behavior, and a zero-runtime-dependency core. It is also a personal experiment in planning, implementing, and reviewing a non-trivial codebase with AI coding agents.

The project is under active development. The client-side foundation includes synchronous sorting, filtering, quick filtering, pagination, state restore, and error containment. Column transactions, resizing, reordering, visibility, flex, fit, sampled autosize, separate pinned surfaces, logical RTL, static grouped headers and shared header menus passed the Phase 3 desktop-first gate on 2026-10-10. Phase 4 implements logical focus, keyboard navigation, row/cell selection and state v3, with automated stress/performance evidence and an executed independent review whose findings were fixed and verified by the author. The user admitted desktop-first Phase 4 closure on2026-10-15 and moved actual Windows/NVDA/Edge verification to [Deferred Work](./planning/deferred-work.md); screen-reader support remains unverified. Phase 5 includes pure value foundations and immutable client-row transactions; editing and remote row models are not active yet. Android and unobserved compositor/overlay environments remain limitations.

## Current Capabilities

- Recycled row, cell, and header pools bounded by the visible viewport and overscan.
- Vertical and horizontal virtualization with lazy access to million-row sources.
- Client array and direct/lazy row-model strategies.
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
- Atomic interaction reconciliation and v3 selection state with legacy v1/v2 patch migration.
- Immutable client-row add/update/remove commands with atomic processing, identity reconciliation and bounded visible-row invalidation.
- Themeable global SCSS styles based on `--next-grid-*` CSS custom properties.
- Storybook stress scenarios plus Node and Playwright regression suites.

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

`Grid<T>` implements `GridApi<T>` for object rows. Public commands and frozen, detached snapshots do not expose model or DOM ownership. The [exported types](./src/types.ts) define the complete API.

| API                                                                                    | Behavior                                                                                                           |
| -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `setRowData(rows)`                                                                     | Select client mode and reapply compatible current state to a new source.                                           |
| `applyRowTransaction(transaction)`                                                     | Atomically add, replace or remove owned client rows by ID; return frozen ID/index metadata.                        |
| `setRowSource(source)`                                                                 | Select direct mode and atomically clear client-only state.                                                         |
| `refreshRows()`                                                                        | Reevaluate existing data and external callback dependencies, then invalidate rendered content.                     |
| `getState()` / `applyState(patch)`                                                     | Read schema v3; accept v1/v2/v3 patches. Omitted groups stay unchanged; supplied columns use full restore.         |
| `getFocusPosition()` / `setFocusedCell()` / `setFocusedHeader()`                       | Logical focus, independent of pooled DOM; optional native focus and ensure-visible behavior.                       |
| `ensureRowVisible()` / `ensureColumnVisible()` / `ensureCellVisible()`                 | Scroll through the existing sole owner without changing page, processing, focus or selection.                      |
| `getSelectionState()` / `applySelectionState()`                                        | Read/restore a frozen live selection snapshot independently of processing/columns and DOM focus.                   |
| `setRowSelected()` / `isRowSelected()` / `selectAllRows()`                             | Explicit identity-based row membership; bulk client scopes default to current filtered rows across pages.          |
| `setCellRange()` / `clearCellSelection()` / `clearRowSelection()` / `clearSelection()` | Independent identity cohorts; clearing both uses one transaction.                                                  |
| `getColumnState()` / `applyColumnState(state)`                                         | Read/restore a complete ordered ColumnState v1 snapshot; exact current ID membership is required.                  |
| `applyColumnStatePatch(patch)` / `resetColumnState()`                                  | Patch supplied fields; order changes only with `applyOrder: true`. Reset to definition defaults.                   |
| `setColumnWidth()` / `setColumnVisibility()` / `moveColumn()`                          | Change authored width, visibility or canonical index (including hidden columns). Width clears target flex.         |
| `setColumnPinned(colId, pinned)`                                                       | Pin to logical start/end or unpin with null; validate final geometry atomically.                                   |
| `setColumnFlex()` / `sizeColumnsToFit()` / `autoSizeColumns()`                         | Resolve center flex, fit eligible targets, or measure bounded sampled content explicitly.                          |
| `getSortModel()` / `setSortModel(model)`                                               | Priority-ordered sort; an empty model restores source order after filtering.                                       |
| `getFilterModel()` / `setFilterModel(model)`                                           | Filters keyed by `colId`; an empty model clears column filters.                                                    |
| `setQuickFilter(text)`                                                                 | Token-AND search across participating filterable columns using column-OR matching.                                 |
| `getPaginationState()` / `setPaginationState(state)`                                   | Zero-based pages and positive safe-integer page sizes, with page clamping after processing.                        |
| `addEventListener()` / `removeEventListener()`                                         | Typed subscriptions; remove using the original listener reference.                                                 |
| `destroy()`                                                                            | Idempotently release owned DOM, listeners, observers, and pending frames. Further commands and reads are rejected. |

The synchronous client pipeline is `source -> column filters -> quick filter -> stable sort -> page window`. Different column filters combine with AND; a compound filter declares AND or OR. Pagination keeps the full accepted mapping and changes its window rather than slicing row objects. Page and page-size changes do not rerun processing callbacks; visible cells still evaluate getters/formatters when rebound. Call `refreshRows()` after changing existing rows or external callback dependencies, or replace data with `setRowData()`.

Column identity is `colId ?? String(key)`. Duplicate resolved IDs are rejected; use explicit `colId` values for multiple columns backed by the same key. State refers to column IDs, never visible positions. `name` controls the label. Selection-disabled display/focus/navigation retains source-index fallback; enabled row or cell selection requires an explicit identity strategy described below. Source index, current-page display index, row ID, and recycled DOM slot are separate concepts.

Keyless computed definitions require an explicit `colId` and `valueGetter`. `defaultColDef` accepts only shared properties, never identity or a value getter; explicit values override defaults and `undefined` does not erase a default. Default width is 150, minimum width is 40, maximum is unlimited, visible/movable are true, resize/sort/filter are opt-in. **Compatibility change:** narrower widths now need an explicit positive `minWidth` below 40. `editor` is reserved.

Phase5 foundation contracts normalize `isEditable` (default false), `valueParser`, `valueValidator`, `valueSetter` and `valueEquals`, and export their parameter/origin types. Cell mutation callbacks remain dormant during ordinary rendering, sorting, column changes and authoritative full-row transactions. Editing, direct edit requests, clipboard and history are not active yet. See the [implementation plan](./planning/phase-5-implementation.md) for frozen semantics and remaining integration work.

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

Unchanged visible rows retain their content bindings; changed rows and source-index shifts reformat through the normal frame. Cross-row/external formatter dependencies still require explicit `refreshRows()`. After existing column/pagination/selection/focus/state events, one `rowDataChanged` event carries `transaction: RowTransactionResult`, followed by `modelUpdated`, with the same committed versions. Event observers may read state but cannot mutate/destroy the grid; an observer failure does not undo a committed transaction. History and async batching are separate later packages.

### Value And Processing Semantics

Sorting requires `isSortable`; filtering and quick-filter participation require `isFilterable`. A normal header click cycles ascending, descending, then unsorted; Shift-click changes an additive sort. Ties preserve source-index order. `null` and `undefined` sort last in either direction. Explicit data types reject incompatible values instead of coercing them; date comparison uses UTC dates and date-time comparison uses timestamps. See the [filter contract](./planning/phase-2-wp5-filtering-design.md) for operator, blank, and operand semantics.

`valueGetter`, `formatter`, `comparator`, `quickFilterTextGetter`, and `filterPredicate` receive the exported parameter objects. Callbacks run synchronously and must not issue grid mutations or call `destroy()` during evaluation. Callback results are not a general retained value cache. Render-time getter/formatter failures clear only the affected cell, set its error class/ARIA state, and emit deduplicated contextual errors; a later refresh can recover the cell. Processing failures throw and retain the previously committed state/view. Strings render through `textContent`.

For a changed mixed command, events occur in order: `columnStateChanged`, `sortChanged`, `filterChanged`, `paginationChanged`, `selectionChanged`, `focusChanged` (only changed groups), `stateChanged`, then `modelUpdated`. Pure focus emits no persisted-state/model update; selection changes emit selection/state events without recomputing processing or layout. Column-only changes preserve processing and row-model versions/mapping and never rerun sort/filter callbacks, but can reconcile selection/focus. Events describe final committed state and share transaction/model/layout/focus/selection versions. `applyState` uses source `stateRestore`, setters use `api`, and delegated interactions use `ui`. Normalized identical commands emit nothing and schedule no render. `modelUpdated.rowCount` is page-local; `totalRowCount` is the complete matched result. Grid mutations and destroy are rejected during event delivery and diagnostics `onFrame`; readonly observations remain allowed. Listener failures do not roll back committed state and do not prevent the remaining listeners from running. `processingChanged` is reserved and not emitted by the synchronous pipeline.

### Column State And Sizing

`getState()` emits `version: 3`, a complete `columns: { version: 1, columns: [...] }` snapshot and a selection snapshot. Each ordered column item contains `colId`, authored `width`, `isVisible`, `pinned`, and `flex`. Legacy v1/v2 patches leave omitted columns/selection unchanged; legacy constructor state uses definition defaults and empty selection. Full column restore always restores order; partial patches preserve omitted order/fields/flex unless explicitly requested. Focus is transient, not serialized.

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

Local sort, column filters, quick filter, and enabled pagination require `rowData`. In direct mode, unsupported state is rejected before mutation, including constructor `initialState`. Switching with `setRowSource()` clears that state; `setRowData()` enables client operations again. Remote fetching/query delegation and asynchronous processing are not implemented in this phase.

Column layout/sizing/pinning commands and static groups work in direct mode; unavailable rows are not prefetched. Production pinning follows the separate-surface [ADR](./planning/adr-001-pinned-surfaces-dom-contract.md) and the admitted desktop-first gate. Physical Android, actual AT and unobserved overlay/compositor environments remain unverified. Editing remains reserved. Worker processing remains an optional Phase 10 candidate.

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
checks are not a physical pen or Android support claim. Editors, clipboard/paste,
delete and undo remain Phase 5 work.

## Development

```bash
npm ci
npm run dev
npm run typecheck
npm run lint
npm test
npm run test:stories
```

Install Chromium once with `npm run test:browser:install`. `npm run test:browser` reruns the inherited virtualization/lifecycle gates and combined 100k-row / 1,000-column processing stress case. `npm run test:stories` starts live Storybook on port 6008 and verifies sorting, filtering, state restore, footer controls, overlays, errors, and light/dark themes. `npm run test:processing-benchmark` records 10k/100k synchronous processing distributions; timing values are diagnostic, not portable CI thresholds. Raw browser gate data is attached to the Playwright report.

The Storybook test server uses `agent_sandbox/storybook-tests-cache/` through its `CACHE_DIR` environment, keeping its generated modules and dependency cache separate from a running developer Storybook instance.

`Grid/Interaction` contains keyboard, row/range selection, checkbox, identity,
state restore, error/recovery, pinned/grouped RTL and client/direct stress stories.
Its controls call the public Grid API. `npm run test:interaction` runs the
three-engine interaction and 100k-client / million-direct x1000-column stress
matrix; scanner and DOM results do not establish actual screen-reader support.

See [the roadmap](./planning/roadmap.md) for completed work, active work packages, and planned capabilities.

`npm run test:columns` runs the production center/pinned/group/menu suites and
mixed-layout stress in Chromium/Firefox/WebKit; install all engines using
`npm run test:surfaces:install`. `npm run test:surfaces` is the isolated
selected-surface prototype, not a substitute for production or real-device
verification. `Grid/Columns/Interactive` covers resize/reorder/visibility,
fit/autosize, flex and full restore; `StateTransactions` adds legacy constructor
and partial/legacy/full restoration with computed columns and shared defaults.
