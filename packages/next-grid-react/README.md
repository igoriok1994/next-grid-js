# next-grid-react

React adapter for [next-grid-js](https://www.npmjs.com/package/next-grid-js).
Guide: [React on grid.nextjs.lt](https://grid.nextjs.lt/frameworks/react/).

## Installation

```sh
npm install next-grid-react next-grid-js react react-dom
```

Peers: `next-grid-js` 0.3.1 or a later 0.3, `react` and `react-dom` 18 or 19.

## Usage

```ts
import { createElement, useMemo, useRef } from 'react';
import type { Grid } from 'next-grid-js/core';
import { NextGrid } from 'next-grid-react';
import 'next-grid-js/styles.css';

interface Order {
    id: string;
    customer: string;
    total: number;
}

export function Orders({ orders }: { orders: Order[] }) {
    const grid = useRef<Grid<Order>>(null);
    const columnDefs = useMemo(
        () => [
            { colId: 'customer', key: 'customer' as const, isSortable: true },
            { colId: 'total', key: 'total' as const, cellDataType: 'number' as const },
        ],
        [],
    );
    return createElement(NextGrid<Order>, {
        ref: grid,
        style: { height: 400 },
        columnDefs,
        rowData: orders,
        getRowId: (order: Order) => order.id,
        onSortChanged: (event) => console.log(event.sort),
    });
}
```

`NextGrid` creates a `Grid` from `next-grid-js/core` in its element. Its props are the grid
options without `container`, plus `className`, `style` and `id` for that element. Optional modules
go in `modules`, as with the core entry: for example `ExportModule` from `next-grid-js/export`. Grouping and trees, pivot, remote row models, detail and full-width rows and cell spans are modules too; see [Entries and modules](https://github.com/igoriok1994/next-grid-js/blob/master/docs/modules.md).

## Updating props

Props with a grid setter update the live grid:

| Prop                                                                                    | Setter                                             |
| --------------------------------------------------------------------------------------- | -------------------------------------------------- |
| `columnDefs`, `columnGroups`, `defaultColDef`                                           | `setColumnDefs`                                    |
| `rowData`, `rowSource`, `datasource`, `viewportDatasource`                              | the matching `set*`                                |
| `rowGrouping`, `treeData` and the value options (`valueColumns`, `aggregationScope`, …) | `setHierarchyOptions`                              |
| `pivot`, `pivotColumnLimit`, `cellSpans`, `pinnedRows`, `pinnedTotals`, `theme`         | the matching `set*`                                |
| `rowHeight`, `headerRowHeight`, `density`                                               | `setRowHeight`, `setHeaderRowHeight`, `setDensity` |
| `on*` event props                                                                       | always the latest callback                         |

Plain objects and arrays in these props compare by value, so inline literals such as
`pivot={{ ... }}` are no change. `columnDefs` and `rowData` compare by reference.

- Keep `columnDefs` stable with `useMemo`. A column whose definition object is the same keeps
  everything; new closures make a changed column, and changed value functions rerun sorting and
  filtering. Column state the user changed (width, order, visibility, pins) stays. The rules are
  in "Updating columns" of the next-grid-js documentation.
- Functions in `rowGrouping`, `treeData` and the value options (`getDataPath`, `keyGetter`,
  `aggregateFunctions`, …) call the latest prop, so a new closure is no change and does not
  rebuild the hierarchy. Changing another of these options rebuilds it.
- A new `rowData` array replaces the rows and starts a new data epoch: cell renderers are
  recreated and the undo history is cleared. Use `applyRowTransaction` through the ref to update
  rows in place.
- `initialState` is read once.

Every other prop is read when the grid is created. Changing it has no effect, and in development
the adapter warns once per prop. To apply it, remount the grid with a new `key`. Callbacks read at
creation (`getRowId`, `getFullWidth`, and callbacks inside option objects such as
`columnMenu.getItems` or `detail.renderer`) always call the latest function, so inline functions and
inline option objects are fine. A `localeText` function is the exception: the grid keeps texts it
resolved through it, so a new function needs a remount like a new dictionary.

## API access

The `ref` is the `Grid` instance with the whole API (`getState`, `applyState`, `exportData`, …).
It is `null` before mount and after unmount. Unmounting destroys the grid.

## Cell renderers and editors

```ts
import {
    reactCellEditor,
    reactCellRenderer,
    type CellEditorProps,
    type CellRendererProps,
} from 'next-grid-react';

function Total({ value }: CellRendererProps<Order>) {
    return createElement('b', null, String(value));
}

function TotalEditor({ value, setValue, commit }: CellEditorProps<Order>) {
    return createElement('input', {
        defaultValue: String(value),
        onChange: (event) => setValue(Number(event.target.value)),
        onBlur: commit,
    });
}

const columnDefs = [
    {
        colId: 'total',
        key: 'total',
        cellRenderer: reactCellRenderer(Total),
        cellEditor: reactCellEditor(TotalEditor),
    },
];
```

Components render through portals inside your component tree, so they see your context (theme,
router, store). `reactCellRenderer`, `reactPinnedCellRenderer` and `reactCellEditor` return the
same function for the same component.

- A renderer receives the core's renderer parameters as props and rerenders with new ones when
  its cell updates. It unmounts when the grid recycles or releases the cell.
- An editor reports its value with `setValue`; the grid reads it when the edit commits (for example
  on Enter, or when the component calls `commit()`). `cancel()` cancels. Focus moves to the editor's
  first element that takes focus once React has rendered it, skipping hidden inputs, disabled
  controls and elements that are not rendered; elements with `tabindex="-1"` come last. Enter
  commits, except in a `<textarea>`, where Control+Enter commits. The editor unmounts when the edit
  ends. `commit` and `cancel` act only on the editor's own edit: called after it ended, for example
  when asynchronous validation finishes after the user moved to another cell, they do nothing.
- Components appear on React's next commit, just after the grid renders the cell. Column autosize
  measures formatted text, not renderer content, so it is not affected.

Menu items are text and an action; they do not render components.

## Server rendering

Nothing is created on the server: the component renders an empty element and the grid mounts on
the client. Hydration produces no warnings. Under `StrictMode` the development double mount
destroys the first grid before creating the second.
