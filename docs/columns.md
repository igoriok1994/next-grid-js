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
