# Changelog

All notable changes to `next-grid-js` are listed here. The project follows
[Semantic Versioning](https://semver.org/); see [Versioning](./docs/versioning.md) for what 0.x
releases may change. Breaking changes list what to change in the application.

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
