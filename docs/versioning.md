# Versioning and compatibility

next-grid-js follows [Semantic Versioning](https://semver.org/). It is in the 0.x series, and
this page states what 0.x releases may change.

## Public API

The public API is:

- what the package entries export: `next-grid-js`, `next-grid-js/core`, the module entries
  (`next-grid-js/clipboard`, `next-grid-js/export`, `next-grid-js/detail`,
  `next-grid-js/full-width`, `next-grid-js/grouping`, `next-grid-js/pivot`,
  `next-grid-js/remote` and `next-grid-js/spans`), `next-grid-js/locale/ru`,
  `next-grid-js/themes` (`createGridTheme` and its types), `next-grid-js/styles.css` and the
  theme stylesheets `next-grid-js/themes/*.css`;
- the `localeText` keys and their parameters ([Locale keys](./locale-keys.md));
- grid options, API methods, events and their payloads, and persisted state;
- the DOM classes and `data-*` attributes documented for styling and testing, and the
  `--next-grid-*` CSS custom properties.

Anything else is internal, even when it is reachable: files under `dist/` other than the
entries, private fields, undocumented DOM structure and the timing of internal frames.

## Releases in the 0.x series

- A patch release (`0.y.z` to `0.y.z+1`) fixes bugs and never breaks the public API.
- A minor release (`0.y` to `0.y+1`) may break it. Every break is listed in the changelog with
  what to change.
- Before removal, a deprecated option, method or export is marked `@deprecated` in the type
  declarations and in the changelog for at least one minor release, unless it is unsafe to keep.

## What each entry guarantees

- `next-grid-js` is the full grid: every feature, with every module installed. A feature does
  not leave this entry without a deprecation as above.
- `next-grid-js/core` is the grid without optional modules. Until 1.0 its composition may
  change in a minor release: a feature that is in the core today can become a module. The
  release then names the module to add to `modules`, and the core reports a missing module
  with an error that names it (see [Modules](./modules.md)). 0.2 moved detail and full-width
  rows, grouping, pivot, remote rows and cell spans out of the core this way. From 1.0 the
  composition of `./core` follows the rules above.
- Module entries (`next-grid-js/clipboard`, `next-grid-js/export` and the others) follow the
  rules above.
- Both entries share one implementation, so an application that imports both loads the core
  once.

## Framework adapters

The React, Vue, Svelte and Angular adapters are separate packages with their own versions. Each
declares a peer dependency on the core minor it was tested with, for example
`next-grid-js@^0.4.0`. In 0.x a caret range does not cross minor versions, so a new core minor
needs an adapter release.

## Supported environments

- Browsers: current desktop Chromium, Firefox and WebKit. Screen readers, touch and mobile
  browsers are not verified yet.
- Bundlers: tools that read `exports`, such as Vite, webpack 5, Rollup and esbuild.
- TypeScript: `moduleResolution` `bundler`, `node10`, `node16` and `nodenext` for ES modules,
  and `nodenext` for CommonJS files (TypeScript 5.8 or later). Under `module: node16` a
  CommonJS file cannot import the package; use `nodenext`, `bundler` or a dynamic `import()`.
- Node.js: the entries load without a DOM, for server rendering that creates no grid on the
  server. `require('next-grid-js')` loads the UMD build; the other entries are ES modules and
  load with `require()` in Node versions that support `require()` of ES modules.
- Stylesheet: import `next-grid-js/styles.css` once in the application. The JavaScript entries
  do not load it.
