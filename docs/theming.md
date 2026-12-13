# Themes and density

The `theme` option and `setTheme()` choose the color scheme: light, dark or auto. The names stay as
they are. For the optional look themes Slate, Jade and Fjord and for `createGridTheme`, see
[Themes](./themes.md).

## Theme

```ts
const grid = new Grid({ container, columnDefs, rowData, theme: 'dark' });
grid.setTheme('light'); // switches colors without recreating the grid
grid.getTheme(); // 'light'
```

- `theme: 'auto'` (the default) sets no theme class. The grid then follows a
  `next-grid-theme-light` or `next-grid-theme-dark` class on an ancestor, the nearest one
  winning, and otherwise the OS `prefers-color-scheme`.
- `'light'` and `'dark'` set that class on the grid's container.
- Switching the color scheme changes colors only, never sizes, so it keeps scroll, focus and selection.
- Text and focus indicators meet WCAG AA in both color schemes (4.5:1 for text, 3:1 for focus rings
  and selection borders); a unit test checks the token pairs.

## Density

```ts
new Grid({ container, columnDefs, rowData, density: 'compact' });
```

| Size              | `default` | `compact` |
| ----------------- | --------- | --------- |
| Body row          | 26px      | 22px      |
| Header row        | 30px      | 26px      |
| Cell padding      | 0 10px    | 0 6px     |
| Footer controls   | 26px      | 22px      |
| Footer gap        | 8px       | 6px       |
| Menu item padding | 6px 8px   | 4px 8px   |

Change the density on a live grid with `grid.setDensity('compact')`. Read the current density
with `getDensity()`. Sizes that the grid virtualizes come from options, so the DOM and the scroll
geometry always agree.

- the body row height: `rowHeight`, otherwise the `--next-grid-row-height` token set for
  `.grid-container` in the application's stylesheet (a pixel value, read when the grid is
  created and again by `setRowHeight(null)`, `setDensity`, `setTheme` and `refreshStyles()`),
  otherwise the density default. A grid created in a detached container without an explicit
  row height starts with the density default. If a runtime change needs the token while the
  container is detached, the grid keeps its current row height and reads the token after
  reconnection. Heights for single rows, such as `variableRowHeights`, detail and full-width
  rows, still win for their rows.
- one header row: `headerRowHeight`, otherwise the `--next-grid-header-row-height` token set for
  `.grid-container` in the application's stylesheet, otherwise the density. Grouped column
  headers stack one such row per level.

### Changing sizes on a live grid

```ts
grid.setRowHeight(32); // explicit body row height
grid.setRowHeight(null); // back to the token, then the density default (26 or 22)
grid.setHeaderRowHeight(40); // `null` works the same way
grid.setDensity('compact');
grid.refreshStyles(); // after changing a look class or a stylesheet yourself
```

`getRowHeight()` returns the height in use, `getHeaderRowHeight()` the explicit header height or
`null`. The order is: explicit value, then the token (inside `rowHeightBounds`; a token outside
them is ignored), then the density default. An explicit height is checked against
`rowHeightBounds` only with variable heights, full-width rows or detail rows, as at construction,
with the same messages.

The visible top row stays in place. Selection, focus, open editors, expanded groups and details,
pinned rows, pivot state and loaded remote blocks are kept. Heights from `getHeight`, an explicit
`fullWidthHeight` and `detail.estimatedHeight` stay; rows sized by their content are measured
again, and the default full-width estimate follows the row height.

Pinned rows take the new height too. If they no longer fit beside `minBodyHeight`, the change is
not rejected: the pinned rows are clipped and **Clear pinned rows** appears, as after the
container gets smaller. Going back to a height that fits shows them in full again.

A call made while the grid is busy (inside an event handler, during a server pivot restore or
inside a menu provider) does not throw: values and CSS apply at once, the layout on the next free
frame, and the newest call wins. A call with the current values does nothing. While the container
is detached the layout waits until it is connected again, and `getRowHeight()` keeps the previous
value until then. If a change fails (for example a `getHeight` callback throws), the grid stays as
it was and the error is thrown. `isSizingPending()` is `true` while a change waits for its layout;
if that layout fails, the grid returns to the sizes it had and the error is thrown from the frame.
The adapters use it to send such a prop again with the next update.

`setTheme` reads the size tokens again, and with theme `'auto'` so does a change of the system
color scheme. The framework adapters apply changed `rowHeight`, `headerRowHeight` and `density`
props on the live grid; removing a prop returns to the default.

## Tokens

Colors and sizes are `--next-grid-*` custom properties declared in the package stylesheet
(`next-grid-js/styles.css`). Override them for `.grid-container` or a color scheme class in a
stylesheet loaded after it (after an optional theme file too; see [Themes](./themes.md)):

```css
.grid-container {
    --next-grid-focus-color: #7c3aed;
    --next-grid-font-family: Inter, system-ui, sans-serif;
}
.next-grid-theme-dark .grid-container {
    --next-grid-row-alt-bg: #1c1c1c;
}
```

The vertical lines between cells use `--next-grid-column-divider-color` (body cells, default
`--next-grid-cell-border-color`) and `--next-grid-header-column-divider-color` (header cells,
default `--next-grid-border-color`). Set both to `transparent` to remove them; the edge of a
pinned column keeps `--next-grid-border-color`.

Custom properties the grid sets while it runs (layout sizes, range segments, hierarchy levels)
are internal. Changing a token's name or meaning is a breaking change; see
[Versioning](./versioning.md).

## Font family

The base stack is `'Segoe UI', system-ui, sans-serif`. The optional themes add `Inter` at the
front of the stack.

To use the parent element's font family, load this rule after the grid stylesheet and any
theme stylesheet.

```css
.grid-container {
    font-family: inherit;
}
```

Set `inherit` on `font-family` itself. On `--next-grid-font-family`, it would inherit the
parent's custom property value. To specify a font stack directly, set `--next-grid-font-family`
on `.grid-container` in your application stylesheet after the theme.

## Forced colors

With the OS high-contrast mode (`forced-colors: active`) the browser replaces the theme colors
with system colors. The grid keeps focus, selection, the active editor, copied and pasted cells,
the fill handle and error cells visible there with system colors (`Highlight`, `HighlightText`,
`Mark`). There is no separate high-contrast theme.
