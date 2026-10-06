# next-grid-js

NextGrid is a framework-agnostic TypeScript data-grid project focused on bounded DOM usage, deterministic behavior, and a zero-runtime-dependency core. It is also a personal experiment in planning, implementing, and reviewing a non-trivial codebase with AI coding agents.

The project is under active development. The client-side foundation includes synchronous sorting, filtering, quick filtering, pagination, state restore, and error containment. Column interaction, selection, editing, and remote row models are later milestones.

## Current Capabilities

- Recycled row, cell, and header pools bounded by the visible viewport and overscan.
- Vertical and horizontal virtualization with lazy access to million-row sources.
- Client array and direct/lazy row-model strategies.
- Typed column definitions with stable IDs, value getters, formatters, comparators, and data types.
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

| API                                                  | Behavior                                                                                                                       |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `setRowData(rows)`                                   | Select client mode and reapply compatible current state to a new source.                                                       |
| `setRowSource(source)`                               | Select direct mode and atomically clear client-only state.                                                                     |
| `refreshRows()`                                      | Reevaluate existing data and external callback dependencies, then invalidate rendered content.                                 |
| `getState()` / `applyState(patch)`                   | Read or restore schema-version-1 state; omitted feature groups stay unchanged. Supplied sort/filter groups replace that group. |
| `getSortModel()` / `setSortModel(model)`             | Priority-ordered sort; an empty model restores source order after filtering.                                                   |
| `getFilterModel()` / `setFilterModel(model)`         | Filters keyed by `colId`; an empty model clears column filters.                                                                |
| `setQuickFilter(text)`                               | Token-AND search across participating filterable columns using column-OR matching.                                             |
| `getPaginationState()` / `setPaginationState(state)` | Zero-based pages and positive safe-integer page sizes, with page clamping after processing.                                    |
| `addEventListener()` / `removeEventListener()`       | Typed subscriptions; remove using the original listener reference.                                                             |
| `destroy()`                                          | Idempotently release owned DOM, listeners, observers, and pending frames. Further commands and reads are rejected.             |

The synchronous client pipeline is `source -> column filters -> quick filter -> stable sort -> page window`. Different column filters combine with AND; a compound filter declares AND or OR. Pagination keeps the full accepted mapping and changes its window rather than slicing row objects. Page and page-size changes do not rerun processing callbacks; visible cells still evaluate getters/formatters when rebound. Call `refreshRows()` after changing existing rows or external callback dependencies, or replace data with `setRowData()`.

Column identity is `colId ?? String(key)`. Duplicate resolved IDs are rejected; use explicit `colId` values for multiple columns backed by the same key. State refers to column IDs, never visible positions. `name` controls the label. Default row identity is the source index; provide `getRowId` for identity that survives source replacement. Source index, display index, row ID, and recycled DOM slot are separate concepts.

Sorting requires `isSortable`; filtering and quick-filter participation require `isFilterable`. A normal header click cycles ascending, descending, then unsorted; Shift-click changes an additive sort. Ties preserve source-index order. `null` and `undefined` sort last in either direction. Explicit data types reject incompatible values instead of coercing them; date comparison uses UTC dates and date-time comparison uses timestamps. See the [filter contract](./planning/phase-2-wp5-filtering-design.md) for operator, blank, and operand semantics.

`valueGetter`, `formatter`, `comparator`, `quickFilterTextGetter`, and `filterPredicate` receive the exported parameter objects. Callbacks run synchronously and must not issue grid mutations or call `destroy()` during evaluation. Callback results are not a general retained value cache. Render-time getter/formatter failures clear only the affected cell, set its error class/ARIA state, and emit deduplicated contextual errors; a later refresh can recover the cell. Processing failures throw and retain the previously committed state/view. Strings render through `textContent`.

For a changed command, feature events occur in order: `sortChanged`, `filterChanged`, `paginationChanged` (only changed groups), `stateChanged`, then `modelUpdated`. Events describe committed state and share transaction/model versions. `applyState` uses source `stateRestore`, setters use `api`, and header/footer commands use `ui`. Normalized identical commands emit nothing and schedule no render. `modelUpdated.rowCount` is page-local; `totalRowCount` is the complete matched result. Grid mutations and destroy are rejected during event delivery. `processingChanged` is reserved and not emitted by the synchronous pipeline.

### Direct And Lazy Sources

`rowData` and `rowSource` are mutually exclusive. A synchronous `RowSource<T>` supplies `getRowCount()`, `getRow(index)`, and optionally `getRowId()`. It can access a million logical rows without materializing them; an unavailable row keeps its loading placeholder geometry.

Local sort, column filters, quick filter, and enabled pagination require `rowData`. In direct mode, unsupported state is rejected before mutation, including constructor `initialState`. Switching with `setRowSource()` clears that state; `setRowData()` enables client operations again. Remote fetching/query delegation and asynchronous processing are not implemented in this phase.

`isResizable` and `editor` are reserved column capabilities; resize and editing are not active. Pinning follows the separate-surface [ADR](./planning/adr-001-pinned-surfaces-dom-contract.md) in Phase 3. Worker processing remains an optional Phase 10 candidate.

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
