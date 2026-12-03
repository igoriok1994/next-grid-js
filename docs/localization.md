# Localization

The grid's UI and ARIA texts (overlays, footer, menus, clipboard messages, accessible names) and
the labels it shows as values (total rows, generated column names) come from one dictionary.
English is built in; set `localeText` when the grid is created to change them.

```ts
import { Grid, en, type GridLocaleText } from 'next-grid-js';
import { ru } from 'next-grid-js/locale/ru';

// A complete dictionary.
new Grid({ container, columnDefs, rowData, localeText: ru });

// A partial dictionary: missing keys stay English. Values are strings, templates or functions.
new Grid({
    container,
    columnDefs,
    rowData,
    localeText: {
        overlayLoading: 'Laden',
        footerPageOf: 'Seite {page} von {pageCount}',
        clipboardCopiedCells: ({ count }) => `${count} Zellen kopiert`,
    },
});

// A complete custom dictionary, checked by TypeScript.
const de = { ...en, overlayLoading: 'Laden' } satisfies GridLocaleText;

// A resolver for the application's i18n library; `undefined` falls back to English. The grid
// calls it whenever it needs a text, so it must return the same text for the same key and
// parameters for the life of the grid.
new Grid({
    container,
    columnDefs,
    rowData,
    localeText: (key, params) => i18n.t(`grid.${key}`, params),
});
```

## Rules

- The keys and their parameters are listed in [Locale keys](./locale-keys.md). Adding a key is
  not breaking; renaming or removing one is.
- A template uses its parameters as `{name}`. An unknown key, an unknown placeholder or a value
  that is not a string or a function fails when the grid is created.
- Parameters such as counts are numbers. Plural forms are the dictionary's business: the core has
  no plural engine. The Russian dictionary uses `Intl.PluralRules('ru')`.
- A key set to `undefined` in a dictionary stays English, like a missing key.
- The language is set at construction. To change it, create the grid again. A resolver that
  switches language later leaves the grid in two languages: texts read once (footer, overlays,
  value labels) keep the first, and texts read on each render (accessible names, menus,
  clipboard messages) take the new one.
- `next-grid-js/locale/ru` is a separate entry of about 2 KB gzip; it is not in the base bundle.

## What changes with the language

- Labels shown as cell values or column names follow the dictionary: `Grand total`,
  `<group> total`, `(Blank)`, the pivot `Total` column and `Totals` group, the `Group` auto
  column and the `Row selection` column. Formatted exports and copied text show them as the cells
  do; raw values do not change.
- Refusal reasons returned by the API (`CellMutationResult.message`, for example
  `Cell is read-only`) stay English, so programs can rely on them. The grid shows them to the
  user in the dictionary's language, in the editor error and the clipboard status. Messages from
  a column's validator are shown as they are.
- Error messages for developers (`Error` and `TypeError`, option validation) stay English.
- Values are formatted by the column callbacks, not by the locale.
