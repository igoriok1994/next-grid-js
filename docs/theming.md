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

Density is set at construction; to change it, create the grid again. Sizes that the grid
virtualizes come from options, so the DOM and the scroll geometry always agree:

- the body row height: `rowHeight`, otherwise the `--next-grid-row-height` token set for
  `.grid-container` in the application's stylesheet (a pixel value, read once when the grid is
  created, so the container must be attached to the document at that moment; otherwise the
  default is used), otherwise the density. Heights for single rows, such as `variableRowHeights`, detail
  and full-width rows, still win for their rows;
- one header row: `headerRowHeight`, otherwise the `--next-grid-header-row-height` token set for
  `.grid-container` in the application's stylesheet, otherwise the density. Grouped column
  headers stack one such row per level.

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

## Forced colors

With the OS high-contrast mode (`forced-colors: active`) the browser replaces the theme colors
with system colors. The grid keeps focus, selection, the active editor, copied and pasted cells,
the fill handle and error cells visible there with system colors (`Highlight`, `HighlightText`,
`Mark`). There is no separate high-contrast theme.
