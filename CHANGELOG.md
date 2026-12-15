# Changelog

All notable changes to `next-grid-js` are listed here. The project follows
[Semantic Versioning](https://semver.org/); see [Versioning](./docs/versioning.md) for what 0.x
releases may change. Breaking changes list what to change in the application.

## 0.3.1 - 2026-12-15

### Added

- Column definitions and `defaultColDef` accept `align`, `cellClass` and `headerClass`.
  A `cellClass` callback can style each data cell using its row, raw value and formatted text.
  See [Alignment and classes](./docs/columns.md#alignment-and-classes).
- Set `reorderHandle: 'hover'` to show reorder handles on hover or keyboard focus with a fine
  pointer. Switch modes with `setReorderHandle` or the matching framework adapter prop, and read
  the current mode with `getReorderHandle`.

### Changed

- Columns with `cellDataType: 'number'` use tabular figures and align cells and headers to the
  logical end. Set `align: 'start'` to restore the previous alignment.
- Reorder and column menu controls use SVG icons. Auto-sized header widths may change slightly.
- The React, Vue, Svelte and Angular adapters 0.3.1 need `next-grid-js` 0.3.1 or a later 0.3
  release, for the `reorderHandle` prop. Upgrade the core together with the adapter.

### Fixed

- Without `PivotModule`, a rejected `setColumnDefs` call reports the original error and restores
  the previous state.
- The grid no longer appends a serif fallback to the configured font family.
  See [Font family](./docs/theming.md#font-family) for inheriting the surrounding font.

## 0.3.0 - 2026-12-12

### Added

- Runtime sizing: `setRowHeight`, `getRowHeight`, `setHeaderRowHeight`, `getHeaderRowHeight`,
  `setDensity`, `getDensity` and `refreshStyles` change the sizes of a live grid without creating
  it again; `isSizingPending` tells whether a change still waits for its layout. The row at the
  top stays in place, and selection, focus, editors, expanded groups and details, pinned rows,
  pivot state and loaded remote blocks are kept. `setTheme` and, with theme
  `'auto'`, a change of the system color scheme read the size tokens again. The React, Vue, Svelte
  and Angular adapters apply changed `rowHeight`, `headerRowHeight` and `density` props on the
  live grid. See [Themes and density](./docs/theming.md).
- Optional themes Slate, Jade and Fjord (`next-grid-js/themes/*.css`) and `createGridTheme`
  (`next-grid-js/themes`) to build your own. See [Themes](./docs/themes.md).
- Tokens `--next-grid-column-divider-color` and `--next-grid-header-column-divider-color` set the
  color of the vertical lines between body cells and between header cells. They default to the
  colors used before; `transparent` removes the lines. The pinned column edge keeps
  `--next-grid-border-color`.

### Changed

- When `rowHeight` is not set, the body row height comes from the
  `--next-grid-row-height` token that the application's stylesheet sets for `.grid-container`,
  read when the grid is created and again by `refreshStyles`, `setTheme` and `setDensity`. A
  missing or invalid token falls back to the density default (26px, or 22px with
  `density: 'compact'`) when that default satisfies the required row-height bounds.

### Fixed

- On a grid with variable row heights, turning on row grouping after `setRowData` no longer
  throws "Hierarchy pixel geometry is not configured", and pinned rows keep their `getHeight`
  heights after `setRowData`.
- `setRemoteDatasource` on a scrolled server-side hierarchy no longer throws "Cannot read
  properties of undefined (reading 'mode')" when some of its rows are not loaded.

## 0.2.1 - 2026-12-08

### Fixes

- Cell spans: a span that covers several rows no longer hides the row separators of the other
  cells in its first row, and draws the separator under its own last row. Before, the span looked
  larger than it was and merged with the empty cells next to it.
- Cell renderers: the content box of a cell fills the cell, so a rendered element with a
  percentage width, such as a progress bar with `width: 100%`, takes the cell's width instead
  of collapsing to zero, and `text-align` on the content applies across the cell.
- Row selection: with `checkboxPlacement: 'selectionColumn'`, a click anywhere in the selection
  cell works like a click on its checkbox: it toggles the row, and Shift selects the rows from
  the row clicked last. Before, a click beside the checkbox replaced the selection with that row,
  or did nothing when `selectOnRowClick` was `false`.

## 0.2.0 - 2026-12-08

### Breaking changes

- Six capabilities left `next-grid-js/core` and became modules. `next-grid-js` still includes
  all of them, so applications that import it change nothing. Applications that import
  `next-grid-js/core`, and the framework adapters, add the module for each capability they use:

    | Capability                                               | Module            | Import                    |
    | -------------------------------------------------------- | ----------------- | ------------------------- |
    | master/detail rows (`detail`)                            | `DetailModule`    | `next-grid-js/detail`     |
    | full-width rows (`getFullWidth`)                         | `FullWidthModule` | `next-grid-js/full-width` |
    | client grouping and trees (`rowGrouping`, `treeData`)    | `GroupingModule`  | `next-grid-js/grouping`   |
    | pivot (`pivot` and the `pivot*` options)                 | `PivotModule`     | `next-grid-js/pivot`      |
    | infinite, server-side and viewport rows (`rowModelType`) | `RemoteModule`    | `next-grid-js/remote`     |
    | cell spans (`cellSpans`)                                 | `SpansModule`     | `next-grid-js/spans`      |

    Server pivot needs `PivotModule` and `RemoteModule`. Options, methods, events and state are
    unchanged. A capability used without its module fails with an error that names the module.
    See [Entries and modules](./docs/modules.md#changes-in-020).

### Changed

- `next-grid-js/core` is about 31% smaller: 184 KB gzip instead of 266 KB. The full entry stays
  about 280 KB.

## 0.1.0 - 2026-12-05

### Added

- First public release of the grid, in alpha:
    - row and column virtualization with a DOM bounded by the viewport;
    - client arrays, lazy sources, infinite and server-side row models and live viewport
      updates;
    - sorting, column filters, quick filter, pagination and serializable grid state;
    - column resize, reorder, visibility, flex and autosize, pinned columns, column groups,
      header and body menus, and RTL layout;
    - keyboard navigation, row and range selection, cell editors with validation, TSV
      clipboard, fill and undo/redo;
    - row grouping, aggregates, trees, client and server pivot, master/detail, full-width rows,
      pinned rows, cell spans and variable row heights;
    - CSV, JSON, Markdown and Excel export of filtered, page or selected rows;
    - light and dark themes, compact density, forced-colors support and `--next-grid-*` CSS
      custom properties.
- Entries: `next-grid-js` (the full grid), `next-grid-js/core` (the grid without optional
  modules), the `next-grid-js/clipboard` and `next-grid-js/export` modules, the
  `next-grid-js/locale/ru` locale and `next-grid-js/styles.css`.

- First release of the framework adapters, as separate packages at 0.1.0: `next-grid-react`
  (React 18 and 19), `next-grid-vue` (Vue 3.4 and later), `next-grid-svelte` (Svelte 5.46 and
  later) and `next-grid-angular` (Angular 21 and 22). Each declares `next-grid-js@^0.1.0` as a
  peer.
