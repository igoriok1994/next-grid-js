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

| Module            | Import                   | Without the module, these report the module                                                                      |
| ----------------- | ------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| `ClipboardModule` | `next-grid-js/clipboard` | the `clipboard` option, the clipboard API methods, the `copy`, `copy-row`, `copy-with-headers`, `paste` menu ids |
| `ExportModule`    | `next-grid-js/export`    | the `dataExport` option, `exportData`, `downloadExport`, the `export-*` menu ids                                 |

Everything else (row models, sorting and filtering, selection, editing, history, grouping and
trees, pivot, detail and full-width rows, pinning, spans, menus, state) is part of the core.
Until 1.0 a later minor release may move a capability from the core into a module; see
[Versioning](./versioning.md).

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
- **API:** `exportData(request)` and `downloadExport(request)`.
- **Body menu:** an `export-<format>` item for each format in `dataExport.formats`.
- **Events:** a failed footer or menu export reports an `error` event with the `export`
  operation.
- **Persisted state:** none.
- **Dependencies:** none. The Excel writer is a separate chunk that loads when an Excel export
  runs.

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
- Without the clipboard module, clipboard keys and native clipboard events are not handled, as
  with `clipboard: false`.
- Typed listeners for module events stay valid; those events never fire.
- Without any module, the body menu has no default items.
