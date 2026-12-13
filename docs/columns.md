# Updating columns

`setColumnDefs(columnDefs, options?)` replaces the column definitions of a live grid. It is one synchronous transaction: the grid validates everything first and, on any error, throws with nothing changed. Like other commands, it is refused inside grid callbacks and after `destroy()`.

```ts
grid.setColumnDefs(
    [
        { colId: 'name', key: 'name', name: 'Customer' },
        { colId: 'total', key: 'total', isSortable: true },
    ],
    { columnGroups: [{ groupId: 'order', name: 'Order', children: ['name', 'total'] }] },
);
```

`options.columnGroups` and `options.defaultColDef` replace the current groups and defaults. Omit either to keep it. Column groups must still name only existing columns, so a call that removes a grouped column also passes groups without it.

## Alignment and classes

Numeric columns (`cellDataType: 'number'`) use tabular figures and align the header and cells
to the logical end. Other columns align to the start. Set `align` on a column or in
`defaultColDef` to choose `'start'`, `'center'` or `'end'`. Start and end follow text direction.
Hierarchy controls keep their indentation at the start.

```ts
const columnDefs: ColumnDef<Order>[] = [
    { key: 'orderId', cellDataType: 'number', align: 'start' },
    {
        key: 'balance',
        cellDataType: 'number',
        headerClass: 'balance-title',
        cellClass: ({ data }) => (data.balance < 0 ? 'overdue' : null),
    },
];
```

Define the classes in your stylesheet. Both hooks accept a whitespace-separated string or
an array of strings. The grid ignores names beginning with `grid-` or `next-grid-` to protect
its own state. Leaf headers also reserve `sorted`, `sorted-asc`, `sorted-desc` and `locked`.
`headerClass` applies to leaf headers. A static `cellClass` also applies to totals.

A `cellClass` function receives `data`, `colId`, `value` and `formattedValue` for data cells,
including supplied pinned rows. It skips synthetic rows. Return classes, `null` or `undefined`.
The grid updates classes as it reuses cells. Replacing only these presentation options with
`setColumnDefs` preserves the current sort and filters without rerunning them.

## Reorder handle

Movable columns show a reorder handle by default. Set `reorderHandle: 'hover'` to reveal it
when the header is hovered or focused on devices with a fine pointer and hover support.
The handle overlays the label edge so it takes no extra space during auto-size. On touch
screens with a coarse pointer the handle stays visible and keeps its space.

Call `grid.setReorderHandle('hover')` or `grid.setReorderHandle('always')` to switch modes,
and `grid.getReorderHandle()` to read the current one.
Existing widths stay unchanged. Call `autoSizeColumns` to measure again. The React, Vue,
Svelte and Angular adapters also accept a live `reorderHandle` prop.

## Identity and kept state

A column is identified by its `colId`. A column whose `colId` stays keeps the state the user gave it: width, flex, visibility, pin and position. The state properties of its new definition (`width`, `flex`, `isVisible`, `pinned`) are ignored, so a re-render never undoes a resize. Call `applyColumnState` or `applyColumnStatePatch` to apply them. A kept width that is outside the new `minWidth` or `maxWidth` moves to the nearest bound, and `columnStateChanged` reports it.

A new column takes the state of its definition. It is placed after the nearest kept column that precedes it in the new definition order, or first when none does. A removed column leaves the state. `resetColumnState()` resets to the defaults of the new definitions.

Pass the same definition objects again to change nothing. A definition object identical to the previous one keeps its normalized column, and a call where nothing differs is a no-op without events. Framework users should memoize definitions: new closures on every render make every column a changed column.

## What a change does

- A changed `key`, `valueGetter`, `cellDataType`, `formatter`, `comparator`, `filterPredicate`, `quickFilterTextGetter` or `isFilterable` reruns client processing (sort, filter, quick filter, grouping and aggregates) in the same call. Like `refreshRows()`, this clears the undo history. Remote row models own their processing and do not refetch for these changes.
- Any other change (a name, a renderer, editing functions) rebuilds the affected headers and cells and keeps the undo history. A changed `cellRenderer` function destroys and recreates its renderers. An unchanged function keeps the instances and calls their `update()`. A grid created without renderers or editable columns accepts both later.
- An active edit ends when its column is removed or its editing functions change.

## Pruning removed columns

View state that names a removed column is pruned in the same call:

- sort and filter entries, with `sortChanged` and `filterChanged` (a remote row model refetches with the pruned query);
- cell ranges, where an empty range is dropped;
- focus, which moves to a neighbouring column of the same row;
- the open column menu, which closes.

## Refused changes

A call that removes a column still named by configuration throws instead of changing it silently. That configuration is:

- row grouping and tree columns;
- cell span declarations;
- `rowSelection.checkboxColId`;
- column groups.

Change that configuration first.

While pivot is enabled, only calls that keep the same `colId`s in the same order are accepted. Names, renderers and value functions may still change.

A call whose new definitions are invalid for the current state also throws with nothing changed, for example one that makes a sorted column unsortable. Like `setColumnWidth` and `setColumnPinned`, it also throws when its pinned columns would leave the center narrower than `minCenterWidth`; only a smaller container may do that.

## Events

`setColumnDefs` emits the existing events with source `api`: `columnStateChanged` when columns are added, removed or reordered, or when new `minWidth` or `maxWidth` move a kept width, the pruning events above, `selectionChanged`, `focusChanged` and one `stateChanged`. There is no dedicated event.
