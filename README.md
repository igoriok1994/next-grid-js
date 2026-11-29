# next-grid-js

A framework-agnostic TypeScript data grid with DOM recycling virtualization and no runtime
dependencies.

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
- Theming through `--next-grid-*` CSS custom properties, with light and dark themes.

## Installation

```bash
npm install next-grid-js
```

## Quick start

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

Give the container an explicit width and height. The package entry loads the stylesheet; it is
also exported as `next-grid-js/styles.css`.

## Documentation

- [Capabilities and public contracts](./planning/capabilities.md)
- [Grouping, trees and server-side hierarchy](./docs/hierarchy.md)
- [Pivot](./docs/pivot.md)
- [Advanced layout](./docs/advanced-layout.md)
- Storybook examples: run `npm run dev` in a clone of this repository.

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
and WebKit. Project rules for contributors and coding agents are in
[INSTRUCTIONS.md](./INSTRUCTIONS.md), and the roadmap is in
[planning/roadmap.md](./planning/roadmap.md).

## License

[MIT](./LICENSE.txt)
