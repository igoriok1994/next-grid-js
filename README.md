# next-grid-js

NextGrid is a framework-agnostic TypeScript data-grid project focused on bounded DOM usage, deterministic behavior, and a zero-runtime-dependency core. It is also a personal experiment in planning, implementing, and reviewing a non-trivial codebase with AI coding agents.

The project is under active development. The client-side foundation includes synchronous sorting, filtering, quick filtering, pagination, state restore, and error containment. Column transactions, resizing, reordering, visibility, flex, fit, sampled autosize, separate pinned surfaces, logical RTL, static grouped headers and shared header menus passed the Phase 3 desktop-first gate on 2026-10-10. Selection, editing and remote row models belong to later phases. Android and actual screen-reader verification are explicitly deferred, not passed; unobserved compositor/overlay environments remain limitations. The final review was the author's source/spec review, selected by the user as an alternative to an external review, not independent approval.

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

| API                                                            | Behavior                                                                                                           |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `setRowData(rows)`                                             | Select client mode and reapply compatible current state to a new source.                                           |
| `setRowSource(source)`                                         | Select direct mode and atomically clear client-only state.                                                         |
| `refreshRows()`                                                | Reevaluate existing data and external callback dependencies, then invalidate rendered content.                     |
| `getState()` / `applyState(patch)`                             | Read schema v2; accept v1/v2 patches. Omitted groups stay unchanged; supplied columns use full restore.            |
| `getColumnState()` / `applyColumnState(state)`                 | Read/restore a complete ordered ColumnState v1 snapshot; exact current ID membership is required.                  |
| `applyColumnStatePatch(patch)` / `resetColumnState()`          | Patch supplied fields; order changes only with `applyOrder: true`. Reset to definition defaults.                   |
| `setColumnWidth()` / `setColumnVisibility()` / `moveColumn()`  | Change authored width, visibility or canonical index (including hidden columns). Width clears target flex.         |
| `setColumnPinned(colId, pinned)`                               | Pin to logical start/end or unpin with null; validate final geometry atomically.                                   |
| `setColumnFlex()` / `sizeColumnsToFit()` / `autoSizeColumns()` | Resolve center flex, fit eligible targets, or measure bounded sampled content explicitly.                          |
| `getSortModel()` / `setSortModel(model)`                       | Priority-ordered sort; an empty model restores source order after filtering.                                       |
| `getFilterModel()` / `setFilterModel(model)`                   | Filters keyed by `colId`; an empty model clears column filters.                                                    |
| `setQuickFilter(text)`                                         | Token-AND search across participating filterable columns using column-OR matching.                                 |
| `getPaginationState()` / `setPaginationState(state)`           | Zero-based pages and positive safe-integer page sizes, with page clamping after processing.                        |
| `addEventListener()` / `removeEventListener()`                 | Typed subscriptions; remove using the original listener reference.                                                 |
| `destroy()`                                                    | Idempotently release owned DOM, listeners, observers, and pending frames. Further commands and reads are rejected. |

The synchronous client pipeline is `source -> column filters -> quick filter -> stable sort -> page window`. Different column filters combine with AND; a compound filter declares AND or OR. Pagination keeps the full accepted mapping and changes its window rather than slicing row objects. Page and page-size changes do not rerun processing callbacks; visible cells still evaluate getters/formatters when rebound. Call `refreshRows()` after changing existing rows or external callback dependencies, or replace data with `setRowData()`.

Column identity is `colId ?? String(key)`. Duplicate resolved IDs are rejected; use explicit `colId` values for multiple columns backed by the same key. State refers to column IDs, never visible positions. `name` controls the label. Default row identity is the source index; provide `getRowId` for identity that survives source replacement. Source index, display index, row ID, and recycled DOM slot are separate concepts.

Keyless computed definitions require an explicit `colId` and `valueGetter`. `defaultColDef` accepts only shared properties, never identity or a value getter; explicit values override defaults and `undefined` does not erase a default. Default width is 150, minimum width is 40, maximum is unlimited, visible/movable are true, resize/sort/filter are opt-in. **Compatibility change:** narrower widths now need an explicit positive `minWidth` below 40. `editor` is reserved.

Sorting requires `isSortable`; filtering and quick-filter participation require `isFilterable`. A normal header click cycles ascending, descending, then unsorted; Shift-click changes an additive sort. Ties preserve source-index order. `null` and `undefined` sort last in either direction. Explicit data types reject incompatible values instead of coercing them; date comparison uses UTC dates and date-time comparison uses timestamps. See the [filter contract](./planning/phase-2-wp5-filtering-design.md) for operator, blank, and operand semantics.

`valueGetter`, `formatter`, `comparator`, `quickFilterTextGetter`, and `filterPredicate` receive the exported parameter objects. Callbacks run synchronously and must not issue grid mutations or call `destroy()` during evaluation. Callback results are not a general retained value cache. Render-time getter/formatter failures clear only the affected cell, set its error class/ARIA state, and emit deduplicated contextual errors; a later refresh can recover the cell. Processing failures throw and retain the previously committed state/view. Strings render through `textContent`.

For a changed mixed command, events occur in order: `columnStateChanged`, `sortChanged`, `filterChanged`, `paginationChanged` (only changed groups), `stateChanged`, then `modelUpdated`. Column-only changes emit column/state events, preserve processing and row-model versions/mapping, and never rerun sort/filter callbacks. Events describe committed state and share transaction/model/layout versions. `applyState` uses source `stateRestore`, setters use `api`, and header/footer commands use `ui`. Normalized identical commands emit nothing and schedule no render. `modelUpdated.rowCount` is page-local; `totalRowCount` is the complete matched result. Grid mutations and destroy are rejected during event delivery. `processingChanged` is reserved and not emitted by the synchronous pipeline.

### Column State And Sizing

`getState()` emits `version: 2` and a complete `columns: { version: 1, columns: [...] }` snapshot. Each ordered column item contains `colId`, authored `width`, `isVisible`, `pinned`, and `flex`. A legacy v1 patch leaves columns unchanged; legacy constructor state uses definition defaults. Full column restore always restores order; partial patches preserve omitted order/fields/flex unless explicitly requested.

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

`rowData` and `rowSource` are mutually exclusive. A synchronous `RowSource<T>` supplies `getRowCount()`, `getRow(index)`, and optionally `getRowId()`. It can access a million logical rows without materializing them; an unavailable row keeps its loading placeholder geometry.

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
implemented. With groups, set `--next-grid-header-row-height` on the grid root for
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

See [the roadmap](./planning/roadmap.md) for completed work, active work packages, and planned capabilities.

`npm run test:columns` runs the production center/pinned/group/menu suites and
mixed-layout stress in Chromium/Firefox/WebKit; install all engines using
`npm run test:surfaces:install`. `npm run test:surfaces` is the isolated
selected-surface prototype, not a substitute for production or real-device
verification. `Grid/Columns/Interactive` covers resize/reorder/visibility,
fit/autosize, flex and full restore; `StateTransactions` adds legacy constructor
and partial/legacy/full restoration with computed columns and shared defaults.
