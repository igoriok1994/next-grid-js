# Entries and modules

The package has two ways to create a grid:

- `next-grid-js` exports the full `Grid`: every feature, nothing to configure. Existing
  applications keep using it unchanged.
- `next-grid-js/core` exports the same `Grid` without optional modules. An application adds the
  modules it needs in the `modules` option and leaves the others out of its bundle.

```ts
import { Grid } from 'next-grid-js/core';
import { ExportModule } from 'next-grid-js/export';
import 'next-grid-js/styles.css';

const grid = new Grid<Order>({
    container,
    columnDefs,
    rowData,
    modules: [ExportModule],
    dataExport: { formats: ['csv', 'xlsx'] },
});
```

Both entries share one implementation. A grid from `next-grid-js` is `instanceof` the core
`Grid`, and an application that imports both entries loads the core once. Modules are installed
per grid; there is no global registration. Passing a module twice, or passing a module the full
`Grid` already has, installs it once.

The stylesheet is separate from the JavaScript: import `next-grid-js/styles.css` once with either
entry.

## Moving from `next-grid-js` to `next-grid-js/core`

1. Import `Grid` from `next-grid-js/core` instead of `next-grid-js`. Types, options, events and
   state are the same; they can still be imported from `next-grid-js`.
2. For each optional capability the application uses, import its module and add it to
   `modules`. The table below lists what each module covers.
3. Run the application's tests. A capability used without its module fails with an error that
   names the module: see [Missing modules](#missing-modules).

| Module            | Import                    | Covers                                                              |
| ----------------- | ------------------------- | ------------------------------------------------------------------- |
| `ClipboardModule` | `next-grid-js/clipboard`  | system clipboard copy, cut, paste and delete                        |
| `ExportModule`    | `next-grid-js/export`     | CSV, JSON, Markdown and Excel export                                |
| `DetailModule`    | `next-grid-js/detail`     | master/detail rows                                                  |
| `FullWidthModule` | `next-grid-js/full-width` | full-width rows                                                     |
| `GroupingModule`  | `next-grid-js/grouping`   | client row grouping and tree data, with their aggregates and totals |
| `PivotModule`     | `next-grid-js/pivot`      | client and server pivot                                             |
| `RemoteModule`    | `next-grid-js/remote`     | infinite, server-side and viewport row models, server grouping      |
| `SpansModule`     | `next-grid-js/spans`      | cell spans                                                          |

Everything else is part of the core: client arrays and row sources, sorting and filtering,
pagination, selection, editing, fill, history, pinned columns and rows, column groups, column
menus, resize and reorder, body menus and state. Until 1.0 a later minor release may move a
capability from the core into a module; see [Versioning](./versioning.md).

Some features need two modules: server pivot needs `PivotModule` and `RemoteModule`; replacing
the rows of a server-grouped grid with `setRowData` builds a client hierarchy, so it needs
`GroupingModule` as well.

`pinnedTotals` is part of the core. It pins the totals of the current client grouping or tree,
server grouping or pivot, so the module it needs is the one that produces those totals. Without
grouping or pivot the option is accepted and pins nothing.

## Changes in 0.2.0

In 0.1 only clipboard and export were modules. In 0.2 six more capabilities left
`next-grid-js/core`. Applications that import `next-grid-js` change nothing. Applications that
import `next-grid-js/core`, and the framework adapters, which create the core grid, add a module
for each capability they use:

| The application uses                                                                    | Add               |
| --------------------------------------------------------------------------------------- | ----------------- |
| the `detail` option                                                                     | `DetailModule`    |
| the `getFullWidth` option                                                               | `FullWidthModule` |
| client `rowGrouping` or `treeData`                                                      | `GroupingModule`  |
| `pivot` or another `pivot*` option, `setPivot` with options, a saved state with a pivot | `PivotModule`     |
| `rowModelType` `infinite`, `serverSide` or `viewport`                                   | `RemoteModule`    |
| a nonempty `cellSpans` option or `setCellSpans` with declarations                       | `SpansModule`     |

```ts
import { Grid } from 'next-grid-js/core';
import { GroupingModule } from 'next-grid-js/grouping';
import { PivotModule } from 'next-grid-js/pivot';

new Grid<Sale>({
    container,
    columnDefs,
    rowData,
    rowGrouping: { columns: ['region'] },
    modules: [GroupingModule, PivotModule],
});
```

The options, methods, events and state of these features did not change. Without the module the
grid reports an error that names it; see [Missing modules](#missing-modules).

## ClipboardModule

Copy, cut, paste and delete through the system clipboard.

- **Option:** `clipboard: { copyMode?, maxCells?, maxTextLength? }`. Off by default.
- **API:** `getClipboardText`, `copyToClipboard`, `cutToClipboard`, `pasteFromText`,
  `pasteFromClipboard`, `deleteSelectedCells`. With the module installed and `clipboard` off,
  they return `null` as before.
- **Keys:** native copy, cut and paste (Ctrl/⌘+C, X, V) and Delete/Backspace on cell targets.
- **Body menu:** the `copy`, `copy-row` and `paste` items in the default menu, and
  `copy-with-headers` by id.
- **Feedback:** the copied and pasted cell marks and the clipboard status element.
- **Events:** failures report `error` events with the `clipboardRead`, `clipboardWrite` or
  `clipboardData` operation. Accepted pastes, cuts and deletes emit the usual cell change events.
- **Persisted state:** none.
- **Dependencies:** none. Paste, cut and delete write through the core's edit path, so
  validators, parsers and history apply as for any edit.

## ExportModule

CSV, JSON, Markdown and Excel export of the grid's rows.

- **Option:** `dataExport: { formats?, values?, csv?, fileName? }` adds the footer Export
  control. Off by default.
- **API:** `exportData(request)` and `downloadExport(request)`. A request carries its own
  settings: the `dataExport` option configures only the footer and menu exports, so a request
  without `fileName` downloads as `export-<date and time>.<extension>`.
- **Body menu:** an `export-<format>` item for each format in `dataExport.formats`.
- **Events:** a failed footer or menu export reports an `error` event with the `export`
  operation.
- **Persisted state:** none.
- **Dependencies:** none. The Excel writer is a separate chunk that loads when an Excel export
  runs.

## DetailModule

Master/detail rows: a detail region under a row, with its own content and height.

- **Option:** `detail` ([Advanced layout](./advanced-layout.md#masterdetail-and-child-ownership)).
- **API:** `setDetailExpanded` and `getDetailState`. Without the module `getDetailState` returns
  the empty state and `setDetailExpanded` returns `false`.
- **Events:** `detailChanged`.
- **Persisted state:** none.

## FullWidthModule

Rows that span the whole width of the grid.

- **Option:** `getFullWidth` ([Advanced layout](./advanced-layout.md#heights-and-full-width-rows)).
- **Persisted state:** none.

## GroupingModule

Client row grouping and tree data, with aggregates, group rows and totals.

- **Options:** `rowGrouping` and `treeData` on client rows ([Hierarchy](./hierarchy.md)).
- **API:** `setRowGrouping` and `setHierarchyOptions`. Expansion, counts and state
  (`setGroupExpanded`, `expandAllGroups`, `getGroupingState`, `getHierarchyCounts`) stay in the
  core and also serve server grouping.
- **Events:** `hierarchyChanged` comes from the core when the hierarchy state changes, so server
  grouping reports it with `RemoteModule` alone.
- **Persisted state:** the `hierarchy` section of the grid state. Server grouping keeps its
  state there too and restores it with `RemoteModule` alone.
- **Dependencies:** none. Server grouping on a `serverSide` datasource runs with `RemoteModule`
  alone.

## PivotModule

Pivot result groups and generated measure columns, from client rows or a server datasource.

- **Options:** `pivot`, `pivotColumnLimit`, `pivotAggregateFunctions`, `pivotKeyGetter`,
  `pivotValueFormatter` and `pivotGroupColumn` ([Pivot](./pivot.md)).
- **API:** `setPivot`, `setPivotColumnLimit`, `setPivotGroupExpanded`, `setFocusedPivotCell`
  and `setPivotCellRange`. Without the module `getPivotState` returns `{ enabled: false }`,
  the counts read `null`, `getDisplayedPivotNode` returns `undefined`, focus, range and
  expansion calls return `false`, and `setPivot(false)` does nothing.
- **Events:** `pivotChanged`.
- **Persisted state:** the `pivot` section of the grid state. A state that enables pivot fails
  to apply without the module, and nothing changes.
- **Dependencies:** server pivot also needs `RemoteModule`.

## RemoteModule

Rows loaded from a datasource: infinite and server-side row models, with block cache, request
budgets and server grouping, and live viewport rows.

- **Options:** `rowModelType` with `datasource` and `remoteOptions`, or with
  `viewportDatasource` and `viewportOptions`.
- **API:** `setRemoteDatasource`, `setViewportDatasource`, `setDatasourceContext`,
  `retryFailedRows` and `refreshRows`. Without the module `getDatasourceState` returns `null`
  and the datasource methods fail as on client rows.
- **Events:** `datasourceChanged`.
- **Persisted state:** none of its own; sort, filter and grouping state reach the datasource
  in its requests.

## SpansModule

Cells that span several columns or rows.

- **Option:** `cellSpans` ([Advanced layout](./advanced-layout.md#cell-spans)).
- **API:** `setCellSpans`. Without the module `setCellSpans([])` does nothing and
  `getCellSpanState` reads empty.
- **Events:** `cellSpansChanged`.
- **Persisted state:** none.

## Missing modules

The core checks for a missing module where the capability is used, and the error names the
module:

- An active option fails when the grid is created, before anything is mounted:
  `Grid option "dataExport" requires ExportModule`. Leaving the option out, or `false`, is
  valid.
- An API method throws, or rejects when it returns a promise: `exportData requires ExportModule`,
  `getClipboardText requires ClipboardModule`. On a destroyed grid the existing destroyed-grid
  error comes first.
- A built-in menu id in `bodyMenu.getMenuItems` reports an `error` event with the
  `bodyMenuProvider` operation when the menu opens, and the menu does not open:
  `Built-in menu item "export-csv" requires ExportModule`.
- Client grouping and tree data fail when the grid is created and in `setRowGrouping`,
  `setHierarchyOptions` and `applyState`, before anything changes:
  `Client grouping and tree require GroupingModule`.
- Pivot commands and a state that enables pivot fail with `Pivot requires PivotModule`.
- `rowModelType` fails when the grid is created: `Grid option "rowModelType" requires
RemoteModule`.
- `setCellSpans` with declarations fails with `Cell spans require SpansModule`.
- Without the clipboard module, clipboard keys and native clipboard events are not handled, as
  with `clipboard: false`.
- Typed listeners for module events stay valid; those events never fire.
- Without any module, the body menu has no default items.
