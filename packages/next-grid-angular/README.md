# next-grid-angular

Angular adapter for [next-grid-js](https://www.npmjs.com/package/next-grid-js). Not released yet.
Component cell renderers and editors are not part of it yet.

## Installation

```sh
npm install next-grid-angular next-grid-js
```

Peers: `next-grid-js` 0.1, `@angular/core` 21 or 22. Nothing else: no `@angular/common`, no
`zone.js`. Standalone components only; the adapter works in zoneless applications and in
applications with zone.js.

The package is in the Angular Package Format with partial Ivy compilation, like other Angular
libraries. The Angular CLI links it during the build. A build without the Angular CLI (Vite or
webpack on their own) must run the Angular linker over dependencies, for example the Babel plugin
`@angular/compiler-cli/linker/babel` on files that contain `ɵɵngDeclare`. Without the linker the
component fails at runtime.

## Usage

```ts
import { Component, signal } from '@angular/core';
import type { ColumnDef, Grid, SortChangedEvent } from 'next-grid-js/core';
import { NextGrid } from 'next-grid-angular';

interface Order {
    id: string;
    customer: string;
    total: number;
}

@Component({
    selector: 'app-orders',
    imports: [NextGrid],
    template: `
        <next-grid
            style="height: 400px"
            [columnDefs]="columnDefs"
            [rowData]="orders()"
            [getRowId]="rowId"
            (sortChanged)="onSort($event)"
            (gridReady)="grid = $event"
        />
    `,
})
export class OrdersComponent {
    // Defined once: the same definition objects keep their columns across changes.
    readonly columnDefs: ColumnDef<Order>[] = [
        { colId: 'customer', key: 'customer', isSortable: true },
        { colId: 'total', key: 'total', cellDataType: 'number' },
    ];
    readonly orders = signal<Order[]>([]);
    readonly rowId = (order: Order): string => order.id;
    grid: Grid<Order> | null = null;

    onSort(event: SortChangedEvent): void {
        console.log(event);
    }
}
```

Add `next-grid-js/styles.css` to the application's global styles (`styles` in `angular.json`).

`<next-grid>` creates a `Grid` from `next-grid-js/core` inside its own element. The element is a
block (`:host { display: block }`): give it a height, as above, or size it with CSS. Optional
modules go in the `modules` input, as with the core entry: for example `ExportModule` from
`next-grid-js/export`.

### Inputs and outputs

- **Inputs:** every grid option except `container` is an input with the option's name and type:
  `[columnDefs]`, `[rowData]`, `[pinnedRows]`, `[theme]`, `[modules]`, …
- **Outputs:** every grid event is an output named without the `on` prefix: `(sortChanged)`,
  `(modelUpdated)`, `(selectionChanged)`, `(pinnedRowsChanged)`, … The grid's `error` event is
  `(gridError)`, because an output named `error` would also receive DOM `error` events from the
  element.
- **`(gridReady)`** emits the `Grid` instance once it exists.

## Updating inputs

Inputs with a grid setter update the live grid:

| Input                                                                                   | Setter                |
| --------------------------------------------------------------------------------------- | --------------------- |
| `columnDefs`, `columnGroups`, `defaultColDef`                                           | `setColumnDefs`       |
| `rowData`, `rowSource`, `datasource`, `viewportDatasource`                              | the matching `set*`   |
| `rowGrouping`, `treeData` and the value options (`valueColumns`, `aggregationScope`, …) | `setHierarchyOptions` |
| `pivot`, `pivotColumnLimit`, `cellSpans`, `pinnedRows`, `pinnedTotals`, `theme`         | the matching `set*`   |

Changes arrive through `ngOnChanges`, that is when an input gets a new value. An object or array
changed in place keeps its reference and is not seen, as with any `OnPush` component: give the
input a new value (`pinnedRows = { ...pinnedRows, top: [...top, row] }`), or use the grid API.

Plain objects and arrays in these inputs compare by value, so a new literal equal to the previous
one is no change. `columnDefs` and `rowData` compare by reference.

- Keep `columnDefs` stable: define them once, or build them in a `computed` from the definition
  objects you keep. A column whose definition object is the same keeps everything; new closures
  make a changed column, and changed value functions rerun sorting and filtering. Column state the
  user changed (width, order, visibility, pins) stays. The rules are in "Updating columns" of the
  next-grid-js documentation.
- Functions in `rowGrouping`, `treeData` and the value options (`getDataPath`, `keyGetter`,
  `aggregateFunctions`, …) call the latest input, so a new closure is no change and does not
  rebuild the hierarchy. Changing another of these options rebuilds it.
- A new `rowData` array replaces the rows and starts a new data epoch: cell renderers are
  recreated and the undo history is cleared. Use `applyRowTransaction` on the grid to update rows
  in place.
- `initialState` is read once.

Every other input is read when the grid is created. Changing it has no effect, and the adapter
warns once per input. To apply it, recreate the component, for example inside an `@if` or a `@for`
with a new `track` key. Callbacks read at creation (`getRowId`, `getFullWidth`, and callbacks
inside option objects such as `columnMenu.getItems` or `detail.renderer`) always call the latest
function. A `localeText` function is the exception: the grid keeps texts it resolved through it,
so a new function needs a new component like a new dictionary.

The warning is meant for development. The adapter decides that from `process.env.NODE_ENV`, which
Angular CLI builds do not define, so they show it in production too. To silence it there, define
`process.env.NODE_ENV` as `"production"` in the production build (the `define` option of the
application builder).

## Creation timing and API access

The grid is created after the component's first render in the browser, never on the server:

- Inputs set before that, also several times, reach the grid at creation; it is created with their
  latest values.
- `grid` on the component is `null` until then. A parent's `ngAfterViewInit`, and its own
  `afterNextRender`, may still see `null` through `@ViewChild(NextGrid)`. Use `(gridReady)`: it
  emits the grid when it exists, and `grid` is set from then on.
- A component destroyed before its first render creates no grid.
- Destroying the component destroys the grid and removes its DOM. `grid` is `null` again.

`grid` is the `Grid` instance with the whole API (`getState`, `applyState`, `exportData`, …).

## Zones and change detection

The grid is created and runs outside the Angular zone, so scrolling, resizing and the grid's frames
start no change detection. An output re-enters the zone only when something subscribes to it, and
its handler runs inside the zone like any template event handler. The grid renders itself and
needs no change detection. In a zone.js application, a grid API call made inside the zone schedules
the grid's next frame there too, which can start one change detection; make frequent calls inside
`NgZone.runOutsideAngular` where that matters.

## Server rendering

Nothing is created on the server: the component renders an empty `<next-grid>` element and the grid
is created in the browser after the first render.
