# next-grid-vue

Vue 3 adapter for [next-grid-js](https://www.npmjs.com/package/next-grid-js).
Guide: [Vue on grid.nextjs.lt](https://grid.nextjs.lt/frameworks/vue/).

## Installation

```sh
npm install next-grid-vue next-grid-js vue
```

Peers: `next-grid-js` 0.3.1 or a later 0.3, `vue` 3.4 or later.

## Usage

```vue
<script setup lang="ts">
import { shallowRef } from 'vue';
import type { ColumnDef } from 'next-grid-js/core';
import { NextGrid, type NextGridExposed } from 'next-grid-vue';
import 'next-grid-js/styles.css';

interface Order {
    id: string;
    customer: string;
    total: number;
}

const props = defineProps<{ orders: Order[] }>();
const grid = shallowRef<NextGridExposed<Order> | null>(null);
// Defined once: the same definition objects keep their columns across renders.
const columnDefs: ColumnDef<Order>[] = [
    { colId: 'customer', key: 'customer', isSortable: true },
    { colId: 'total', key: 'total', cellDataType: 'number' },
];
</script>

<template>
    <NextGrid
        ref="grid"
        style="height: 400px"
        :column-defs="columnDefs"
        :row-data="props.orders"
        :get-row-id="(order: Order) => order.id"
        @sort-changed="(event) => console.log(event.sort)"
    />
</template>
```

`NextGrid` creates a `Grid` from `next-grid-js/core` in its element. Its props are the grid
options without `container`. Attributes that are not grid options (`class`, `style`, `id`, …) go
to that element. Events are the `on*` options, written `@sort-changed` in templates. Optional
modules go in `modules`, as with the core entry: for example `ExportModule` from
`next-grid-js/export`. Grouping and trees, pivot, remote row models, detail and full-width rows and cell spans are modules too; see [Entries and modules](https://github.com/igoriok1994/next-grid-js/blob/master/docs/modules.md).

The adapter passes the grid plain values (`toRaw`), also inside plain objects and arrays of
options such as `pinnedRows` or `pivot`. `columnDefs` and the data props are compared by
reference, so only their outer proxy is removed. Rows the application keeps in `ref` or
`reactive` stay deeply reactive in the application. Prefer `shallowRef` for row arrays: the grid
does not need Vue to track every field.

Options compared by value (`pinnedRows`, `pivot`, `cellSpans`, `columnGroups`, …) may be changed
in place in `reactive` state: `state.pinned.top.push(row)` reaches the grid like a new value.
Changes inside `columnDefs` and the data props do not: give a new array, or use the grid API.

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
`:pivot="{ ... }"` are no change. `columnDefs` and `rowData` compare by reference.

- Keep `columnDefs` stable: define them once, or build them in a `computed` from the definition
  objects you keep. A column whose definition object is the same keeps everything; new closures
  make a changed column, and changed value functions rerun sorting and filtering. Column state the
  user changed (width, order, visibility, pins) stays. The rules are in "Updating columns" of the
  next-grid-js documentation.
- Functions in `rowGrouping`, `treeData` and the value options (`getDataPath`, `keyGetter`,
  `aggregateFunctions`, …) call the latest prop, so a new closure is no change and does not
  rebuild the hierarchy. Changing another of these options rebuilds it.
- A new `rowData` array replaces the rows and starts a new data epoch: cell renderers are
  recreated and the undo history is cleared. Use `applyRowTransaction` through the template ref
  to update rows in place.
- `initialState` is read once.

Every other prop is read when the grid is created. Changing it has no effect, and in development
the adapter warns once per prop. To apply it, remount the grid with a new `key`. Callbacks read at
creation (`getRowId`, `getFullWidth`, and callbacks inside option objects such as
`columnMenu.getItems` or `detail.renderer`) always call the latest function, so inline functions and
inline option objects are fine. A `localeText` function is the exception: the grid keeps texts it
resolved through it, so a new function needs a remount like a new dictionary.

## API access

A template ref exposes `grid`: the `Grid` instance with the whole API (`getState`, `applyState`,
`exportData`, …). It is `null` before mount and after unmount. Unmounting destroys the grid.

## Cell renderers and editors

```vue
<!-- Total.vue -->
<script setup lang="ts">
import type { CellRendererParams } from 'next-grid-js/core';
defineProps<{ params: CellRendererParams<Order> }>();
</script>
<template>
    <b>{{ params.value }}</b>
</template>
```

```vue
<!-- TotalEditor.vue -->
<script setup lang="ts">
import type { VueCellEditorParams } from 'next-grid-vue';
const props = defineProps<{ params: VueCellEditorParams<Order> }>();
</script>
<template>
    <input
        :value="params.value"
        @input="props.params.setValue(Number(($event.target as HTMLInputElement).value))"
        @blur="props.params.commit()"
    />
</template>
```

```ts
import { vueCellEditor, vueCellRenderer } from 'next-grid-vue';

const columnDefs = [
    {
        colId: 'total',
        key: 'total',
        cellRenderer: vueCellRenderer(Total),
        cellEditor: vueCellEditor(TotalEditor),
    },
];
```

Components render through `Teleport` inside your component tree, so they see what the tree
provides (`provide`/`inject`, plugins such as a router or store, app config).
`vueCellRenderer`, `vuePinnedCellRenderer` and `vueCellEditor` return the same function for the
same component.

- A renderer receives the core's renderer parameters as its `params` prop and rerenders with new
  ones when its cell updates. It unmounts when the grid recycles or releases the cell.
- An editor's `params` prop holds the editor parameters and `setValue`, `commit` and `cancel`. The
  grid reads the last `setValue` when the edit commits (for example on Enter, or when the component
  calls `commit()`). Focus moves to the editor's first element that takes focus once Vue has
  rendered it, skipping hidden inputs, disabled controls and elements that are not rendered;
  elements with `tabindex="-1"` come last. Enter commits, except in a `<textarea>`, where
  Control+Enter commits. The editor unmounts when the edit ends. `commit` and `cancel` act only on
  the editor's own edit: called after it ended, for example when asynchronous validation finishes
  after the user moved to another cell, they do nothing.
- Components appear on Vue's next flush, just after the grid renders the cell. Column autosize
  measures formatted text, not renderer content, so it is not affected.

Menu items are text and an action; they do not render components.

## Server rendering

Nothing is created on the server: the component renders an empty element and the grid mounts on
the client.

## Example

`examples/vue` in the next-grid-js repository is a small application with a component renderer
that reads `inject`, a component editor, column changes, the template ref and events.
