# next-grid-svelte

Svelte 5 adapter for [next-grid-js](https://www.npmjs.com/package/next-grid-js).
Guide: [Svelte on grid.nextjs.lt](https://grid.nextjs.lt/frameworks/svelte/).

## Installation

```sh
npm install next-grid-svelte next-grid-js svelte
```

Peers: `next-grid-js` 0.3.1 or a later 0.3, `svelte` 5.46 or later. The package ships compiled JavaScript, so it needs no
Svelte preprocessing of its own; your components still need the Svelte compiler as usual.

## Usage

```svelte
<script lang="ts">
    import { getAllContexts } from 'svelte';
    import type { ColumnDef, Grid } from 'next-grid-js/core';
    import { nextGrid } from 'next-grid-svelte';
    import 'next-grid-js/styles.css';

    interface Order {
        id: string;
        customer: string;
        total: number;
    }

    let { orders }: { orders: Order[] } = $props();
    let grid: Grid<Order> | null = null;
    // Defined once: the same definition objects keep their columns across updates.
    const columnDefs: ColumnDef<Order>[] = [
        { colId: 'customer', key: 'customer', isSortable: true },
        { colId: 'total', key: 'total', cellDataType: 'number' },
    ];
    // Component renderers mount with these contexts.
    const context = getAllContexts();
</script>

<div
    style="height: 400px"
    use:nextGrid={{
        columnDefs,
        rowData: orders,
        getRowId: (order: Order) => order.id,
        context,
        onGrid: (created) => (grid = created),
        onSortChanged: (event) => console.log(event.sort),
    }}
></div>
```

The `nextGrid` action creates a `Grid` from `next-grid-js/core` in its element. It takes the grid
options without `container`, plus two of its own:

- `context`: the contexts component renderers and editors mount with. Pass `getAllContexts()` from
  the component that uses the action so they see its `setContext` values. Read once.
- `onGrid`: called with the grid once it exists, and with `null` when the action is destroyed.
  Read once: the callback that received the grid also gets the `null`, so a new closure in a later
  argument changes nothing.

Events are the `on*` options. Optional modules go in `modules`, as with the core entry: for
example `ExportModule` from `next-grid-js/export`. Grouping and trees, pivot, remote row models, detail and full-width rows and cell spans are modules too; see [Entries and modules](https://github.com/igoriok1994/next-grid-js/blob/master/docs/modules.md).

Keep rows in `$state.raw` (or plain props) rather than deep `$state`: the grid needs plain
objects, not reactive proxies.

Options compared by value (`pinnedRows`, `pivot`, `cellSpans`, `columnGroups`, …) may be kept in
deep `$state` and changed in place: `pinned.top.push(row)` reaches the grid like a new value.
Changes inside `columnDefs` and the data props do not: give a new array, or use the grid API.

## Updating options

When the action's argument changes, options with a grid setter update the live grid:

| Option                                                                                  | Setter                                             |
| --------------------------------------------------------------------------------------- | -------------------------------------------------- |
| `columnDefs`, `columnGroups`, `defaultColDef`                                           | `setColumnDefs`                                    |
| `rowData`, `rowSource`, `datasource`, `viewportDatasource`                              | the matching `set*`                                |
| `rowGrouping`, `treeData` and the value options (`valueColumns`, `aggregationScope`, …) | `setHierarchyOptions`                              |
| `pivot`, `pivotColumnLimit`, `cellSpans`, `pinnedRows`, `pinnedTotals`, `theme`         | the matching `set*`                                |
| `rowHeight`, `headerRowHeight`, `density`                                               | `setRowHeight`, `setHeaderRowHeight`, `setDensity` |
| `on*` event options                                                                     | always the latest callback                         |

Plain objects and arrays in these options compare by value, so inline literals are no change.
`columnDefs` and `rowData` compare by reference.

- Keep `columnDefs` stable: define them once, or derive them with `$derived` from the definition
  objects you keep. A column whose definition object is the same keeps everything; new closures
  make a changed column, and changed value functions rerun sorting and filtering. Column state the
  user changed (width, order, visibility, pins) stays. The rules are in "Updating columns" of the
  next-grid-js documentation.
- Functions in `rowGrouping`, `treeData` and the value options (`getDataPath`, `keyGetter`,
  `aggregateFunctions`, …) call the latest prop, so a new closure is no change and does not
  rebuild the hierarchy. Changing another of these options rebuilds it.
- A new `rowData` array replaces the rows and starts a new data epoch: cell renderers are
  recreated and the undo history is cleared. Use `applyRowTransaction` on the grid from `onGrid`
  to update rows in place.
- `initialState` is read once.

Every other option is read when the grid is created. Changing it has no effect, and in
development the adapter warns once per option. To apply it, recreate the grid, for example inside
a `{#key}` block. Callbacks read at creation (`getRowId`, `getFullWidth`, and callbacks inside
option objects such as `columnMenu.getItems` or `detail.renderer`) always call the latest
function, so inline functions and inline option objects are fine. A `localeText` function is the
exception: the grid keeps texts it resolved through it, so a new function needs a remount like a
new dictionary.

## API access

`onGrid` receives the `Grid` instance with the whole API (`getState`, `applyState`,
`exportData`, …). Destroying the action (its element leaves the page) destroys the grid.

## Cell renderers and editors

```svelte
<!-- Total.svelte -->
<script lang="ts">
    import type { SvelteCellRendererProps } from 'next-grid-svelte';
    // The renderer parameters arrive as a store.
    let { params }: SvelteCellRendererProps<Order> = $props();
</script>

<b>{$params.value}</b>
```

```svelte
<!-- TotalEditor.svelte -->
<script lang="ts">
    import type { SvelteCellEditorProps } from 'next-grid-svelte';
    let { params }: SvelteCellEditorProps<Order> = $props();
</script>

<input
    value={params.value}
    oninput={(event) => params.setValue(Number(event.currentTarget.value))}
    onblur={() => params.commit()}
/>
```

```ts
import { svelteCellEditor, svelteCellRenderer } from 'next-grid-svelte';

const columnDefs = [
    {
        colId: 'total',
        key: 'total',
        cellRenderer: svelteCellRenderer(Total),
        cellEditor: svelteCellEditor(TotalEditor),
    },
];
```

Components are mounted with Svelte's `mount` and the `context` given to the action, so
`getContext` works in them. `svelteCellRenderer`, `sveltePinnedCellRenderer` and
`svelteCellEditor` return the same function for the same component.

- A renderer receives the core's renderer parameters as a `params` store (`$params` in markup);
  the store updates when its cell updates. It unmounts when the grid recycles or releases the
  cell.
- An editor's `params` prop is a plain object with the editor parameters and `setValue`, `commit`
  and `cancel`. The grid reads the last `setValue` when the edit commits (for example on Enter, or
  when the component calls `commit()`). Focus moves to the editor's first element that takes focus,
  skipping hidden inputs, disabled controls and elements that are not rendered; elements with
  `tabindex="-1"` come last. Enter commits, except in a `<textarea>`, where Control+Enter commits.
  The editor unmounts when the edit ends. `commit` and `cancel` act only on the editor's own edit:
  called after it ended, for example when asynchronous validation finishes after the user moved to
  another cell, they do nothing.
- Components render synchronously with the cell. Column autosize measures formatted text, not
  renderer content.

Menu items are text and an action; they do not render components.

## Server rendering

Actions do not run on the server: the element renders empty and the grid mounts on the client.

## Example

`examples/svelte` in the next-grid-js repository is a small application with a component renderer
that reads a context store, a component editor, column changes, grid access through `onGrid` and
events.
