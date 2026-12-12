# Themes

The package ships three optional themes and a generator for your own. A theme changes the colors
and the look of the grid: taller rows, a slightly larger font, roomier cells, rounded corners and
no vertical lines between cells. Without a theme the grid looks exactly as before.

In this guide "color scheme" means light, dark or auto, which you set with the `theme` option or
`setTheme()` (see [Themes and density](./theming.md)). Those names are unchanged; a theme in this
guide is one of the looks below.

## Use a shipped theme

```ts
import 'next-grid-js/styles.css';
import 'next-grid-js/themes/jade.css';
```

| Theme   | File                            | Character                              |
| ------- | ------------------------------- | -------------------------------------- |
| `slate` | `next-grid-js/themes/slate.css` | Cool grey with an indigo accent        |
| `jade`  | `next-grid-js/themes/jade.css`  | Green-tinted greys with a green accent |
| `fjord` | `next-grid-js/themes/fjord.css` | Blue-grey with a teal accent           |

A theme file must load after `next-grid-js/styles.css`. Loaded before it, the theme silently has no
effect. If a theme does nothing, check the stylesheet order, for example the import order in your
bundler.

Importing a theme file styles every grid on the page that is not inside a `next-grid-look-*`
element.

## Several themes on one page

Put `next-grid-look-<name>` on any ancestor of a grid to give it that theme. The theme's file must
be loaded. `next-grid-look-default` keeps the default look:

```html
<div class="next-grid-look-fjord">...a grid with the Fjord theme...</div>
<div class="next-grid-look-default">...a grid with the default look...</div>
```

The nearest look ancestor decides, up to three levels of nesting. When several theme files are
loaded, the last one loaded styles the grids that are outside any look element. To make the page
look independent of the load order, put `next-grid-look-<name>` on `<html>`.

The grid reads the `--next-grid-row-height` token when it is created and again on
`refreshStyles()`, `setTheme()` and `setDensity()`. An explicit `rowHeight` takes precedence.
A grid created in a detached container without an explicit row height starts with the density
default. If a runtime change needs the token while the container is detached, the grid keeps
its current row height and reads the token after reconnection. To switch looks at runtime,
change the `next-grid-look-*` class and call `grid.refreshStyles()` on each grid. Header height,
fonts, padding and colors follow the CSS live.

## Color scheme and density

Every theme ships a light and a dark palette. The `theme` option, `setTheme()` and a
`next-grid-theme-light` or `next-grid-theme-dark` class on an ancestor choose between them as
described in [Themes and density](./theming.md); with `'auto'` the OS preference decides.

Under a theme the sizes are:

| Size          | Theme            | Theme, `density: 'compact'` |
| ------------- | ---------------- | --------------------------- |
| Body row      | 36px             | 30px                        |
| Header row    | 38px             | 32px                        |
| Cell padding  | `0 12px`         | `0 12px`                    |
| Body text     | 13px             | 13px                        |
| Header text   | 12px, weight 500 | 12px, weight 500            |
| Corner radius | 10px             | 10px                        |

An explicit `rowHeight` or `headerRowHeight` wins over the theme, and heights for single rows (for
example `variableRowHeights`) win for their rows. If a theme's row height is outside
`rowHeightBounds`, the default height is used.

The vertical lines between cells are removed (`--next-grid-column-divider-color` and
`--next-grid-header-column-divider-color` are `transparent`). The lines of column group headers and
the edge of a pinned column stay.

Forced colors (Windows high contrast) keep working: the grid uses system colors there under every
theme.

## Override one token after a theme

Use the same selectors as without a theme, in a stylesheet loaded after the theme. No `!important`
is needed.

```css
/* every grid */
.grid-container {
    --next-grid-focus-color: #7c3aed;
}

/* a grid created with theme: 'dark' */
.grid-container.next-grid-theme-dark {
    --next-grid-focus-color: #c4b5fd;
}

/* grids under an ancestor with the dark color scheme class */
.next-grid-theme-dark .grid-container {
    --next-grid-focus-color: #c4b5fd;
}
```

A rule for plain `.grid-container` loses to the class that the `theme: 'light'` or `'dark'` option
puts on the container, and to a `next-grid-theme-light` or `next-grid-theme-dark` class on an
ancestor, so use the second form for those grids. Shipped themes keep error colors
red; overriding the error tokens is your choice.

## Create your own theme

`createGridTheme` builds a theme from an accent color and an optional tint. It is a pure,
synchronous function that does not touch the DOM, so it runs in the browser and in Node.

```ts
import { createGridTheme } from 'next-grid-js/themes';

const theme = createGridTheme({
    accent: '#d9480f',
    tint: '#8a6f5e', // the hue the greys lean toward; plain grey when omitted
    name: 'ember', // the class is next-grid-look-ember; defaults to 'custom'
    dark: { accent: '#ff922b' }, // optional: other colors for the dark palette
    overrides: { light: { 'header-bg': '#fffaf5' } }, // optional: exact single tokens
});
```

| Input       | Meaning                                                                                             |
| ----------- | --------------------------------------------------------------------------------------------------- |
| `accent`    | Required. Focus, selection, the sorted header and the other indicators.                             |
| `tint`      | The hue of the greys. Plain grey when omitted.                                                      |
| `name`      | Lowercase letters, digits and dashes, starting with a letter; not `'default'`. Default `'custom'`.  |
| `dark`      | `{ accent?, tint? }` for the dark palette where they differ. They default to the light ones.        |
| `overrides` | `{ light?, dark? }`: color tokens by name without the `--next-grid-` prefix, such as `'header-bg'`. |

Colors are `#rgb` or `#rrggbb` only. Anything else, an unknown token name or an invalid `name`
throws a `TypeError`.

The result has `name`, `css`, and the token values `light`, `dark`, `geometry` and `compact`. The
`css` string applies the theme page-wide and under `next-grid-look-<name>`, in both color schemes,
with the sizes above.

The generated palettes meet WCAG AA by adjusting colors: 4.5:1 for text and 3:1 for focus rings,
selection borders and other indicators. Values in `overrides` are validated the same way: a
text color that would not read on its background is adjusted, and if no readable color exists for
the combination, `createGridTheme` throws a `TypeError`.

### At runtime

Append the CSS after the base stylesheet has loaded:

```ts
import { createGridTheme } from 'next-grid-js/themes';

const theme = createGridTheme({ accent: '#d9480f', name: 'ember' });
const style = document.createElement('style');
style.textContent = theme.css;
document.head.append(style); // after next-grid-js/styles.css
```

The theme is page-wide. To scope it, put `next-grid-look-ember` on an ancestor and give the
other grids a look class of their own, or `next-grid-look-default`.

Create the grids after the CSS is appended: a grid reads the body row height token when it is
created, and its container must be attached to the document at that moment, otherwise the default
row height is used. To change the look later, change the class or stylesheet and call
`grid.refreshStyles()`, or pass an explicit `rowHeight`. Header height, fonts, padding and colors
follow the CSS live.

### At build time

Write the CSS to a file and import it after the base stylesheet:

```js
// build-theme.mjs
import { writeFileSync } from 'node:fs';
import { createGridTheme } from 'next-grid-js/themes';

writeFileSync('ember.css', createGridTheme({ accent: '#d9480f', name: 'ember' }).css);
```

```ts
import 'next-grid-js/styles.css';
import './ember.css';
```
