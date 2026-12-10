<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/igoriok1994/next-grid-js/master/docs/assets/logo/logo-dark.svg">
    <img alt="NextGrid" src="https://raw.githubusercontent.com/igoriok1994/next-grid-js/master/docs/assets/logo/logo-light.svg" height="64">
  </picture>
</h1>

[![CI][ci-badge]][ci]
[![npm][npm-badge]][npm]
[![types][types-badge]][npm]
[![license][license-badge]](./LICENSE.txt)

[ci-badge]: https://github.com/igoriok1994/next-grid-js/actions/workflows/ci.yml/badge.svg
[ci]: https://github.com/igoriok1994/next-grid-js/actions/workflows/ci.yml
[npm-badge]: https://img.shields.io/npm/v/next-grid-js
[types-badge]: https://img.shields.io/npm/types/next-grid-js
[npm]: https://www.npmjs.com/package/next-grid-js
[license-badge]: https://img.shields.io/npm/l/next-grid-js

`next-grid-js` is a framework-agnostic TypeScript data grid with DOM recycling virtualization and
no runtime dependencies.

Documentation, guides and live examples: **[grid.nextjs.lt](https://grid.nextjs.lt)**.
Examples: [Storybook](https://grid-storybook.nextjs.lt).

> **Alpha.** The API can change in any 0.x release. Desktop Chromium, Firefox and WebKit are
> tested; screen-reader, touch and mobile support are not verified yet.

## Features

- Row and column virtualization with a DOM bounded by the viewport, for millions of rows and
  thousands of columns.
- Client arrays, lazy sources, infinite and server-side row models, and live viewport updates.
- Sorting, column filters, quick filter, pagination and serializable grid state.
- Column resize, reorder, visibility, flex and autosize, pinned columns, column groups, header
  menus and RTL layout.
- Keyboard navigation, row and range selection, cell editors with validation, TSV clipboard,
  fill and undo/redo.
- Row grouping, aggregates, trees, client and server pivot, master/detail, full-width rows,
  pinned rows, cell spans and variable row heights.
- Light and dark themes, compact density and forced-colors support, with `--next-grid-*` CSS
  custom properties for the rest.

## Installation

```bash
npm install next-grid-js
```

## Quick start

```ts
import { Grid } from 'next-grid-js';
import type { GridApi } from 'next-grid-js';
import 'next-grid-js/styles.css';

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
        { key: 'score', name: 'Score', cellDataType: 'number', isSortable: true },
    ],
    rowData: [
        { id: 1, name: 'Ada', score: 95 },
        { id: 2, name: 'Grace', score: 88 },
    ],
    getRowId: (row) => String(row.id),
});

grid.applyState({ version: 1, sort: [{ colId: 'score', direction: 'desc' }] });

// When the application removes the grid:
grid.destroy();
```

Give the container an explicit width and height. Import the stylesheet `next-grid-js/styles.css`
once in the application; the JavaScript entries do not load it.

## Entries and modules

`next-grid-js` is the full grid. `next-grid-js/core` is the same grid without optional modules,
for applications that add only what they use. The modules are clipboard, export, detail and
full-width rows, grouping and trees, pivot, remote row models and cell spans:

```ts
import { Grid } from 'next-grid-js/core';
import { ClipboardModule } from 'next-grid-js/clipboard';
import { ExportModule } from 'next-grid-js/export';

new Grid<Member>({ container, columnDefs, rowData, modules: [ClipboardModule, ExportModule] });
```

Using a capability without its module fails with an error that names the module. See
[Entries and modules](./docs/modules.md) for what each module covers and how to move from
`next-grid-js` to `next-grid-js/core`, and [Versioning](./docs/versioning.md) for what 0.x
releases may change and the supported bundlers, TypeScript settings and browsers.

## Framework adapters

Separate packages wrap the same grid for React, Vue, Svelte and Angular. They pass changed props
to the live grid, render cell renderers and editors as framework components, and destroy the grid
on unmount.

| Package             | Framework             | Gives                                                |
| ------------------- | --------------------- | ---------------------------------------------------- |
| `next-grid-react`   | React 18 and 19       | `NextGrid` component, component cells and editors    |
| `next-grid-vue`     | Vue 3.4 and later     | `NextGrid` component, component cells and editors    |
| `next-grid-svelte`  | Svelte 5.46 and later | `use:nextGrid` action, component cells and editors   |
| `next-grid-angular` | Angular 21 and 22     | `<next-grid>` component, component cells and editors |

Each package documents its props, update rules and renderer lifecycles in its own README.

## Documentation

- [Documentation site](https://grid.nextjs.lt) with guides, API reference and live demos
- [Storybook](https://grid-storybook.nextjs.lt) with an example per feature and showcases
- [Entries and modules](./docs/modules.md)
- [Versioning and compatibility](./docs/versioning.md)
- [Localization](./docs/localization.md) and the [locale keys](./docs/locale-keys.md)
- [Color scheme and density](./docs/theming.md)
- [Optional themes and `createGridTheme`](./docs/themes.md)
- [Grouping, trees and server-side hierarchy](./docs/hierarchy.md)
- [Pivot](./docs/pivot.md)
- [Advanced layout](./docs/advanced-layout.md)
- [Updating columns](./docs/columns.md)

## Development

```bash
npm ci
npm run dev
npm run typecheck
npm run lint
npm test
```

Install Chromium once with `npm run test:browser:install`. `npm test` runs the unit tests and the
browser suites in Chromium a few spec files at a time; `npm run test:cross-engine` adds Firefox
and WebKit. How to contribute is in `CONTRIBUTING.md`, and the release checklist is in
`RELEASING.md`.

## License

[MIT](./LICENSE.txt)
