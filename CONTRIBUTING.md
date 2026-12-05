# Contributing

Thank you for helping with `next-grid-js`. This guide covers the setup, the checks a change must
pass, and how commits are written.

## Setup

Node.js 22.6 or later is required: the unit tests run TypeScript through Node's type stripping.

```bash
npm ci                           # Install the locked dependency tree
npm run test:browser:install     # Install Playwright Chromium
npm run dev                      # Start Storybook on port 6006
```

Use `npm ci`, not `npm install`. Run `npm run test:browser:install:all` before testing in Firefox
and WebKit.

The framework adapters are npm workspaces under `packages/` with one lockfile at the root. They
resolve `next-grid-js` through the built `dist`, so run `npm run build` before
`npm run build:packages` or `npm run typecheck:packages`.

## Checks

```bash
npm run lint              # ESLint, no warnings allowed
npm run typecheck         # Library
npm run typecheck:test    # Node tests and fixtures
npm run typecheck:browser # Browser specs and Playwright suites
npm run typecheck:stories # Storybook stories
npm run test:unit         # Unit tests (Node test runner)
npm run test:browser      # Functional browser suites in Chromium
```

Browser suites are defined in `playwright/suites.ts`; every spec in `tests/browser` belongs to
exactly one suite. `scripts/test-browser.mjs` runs them one engine and a few spec files at a time.
Pass suite names, parts of spec file names and Playwright options after `--`, for example:

```bash
npm run test:browser:columns -- column-menu --engines=all -g "header"
```

`npm run test:cross-engine` runs the functional suites in Chromium, Firefox and WebKit.
`npm run test:package` packs the library and adapters and checks them as an installed dependency.

Run the narrowest checks that cover your change. Structural changes need `lint`, the type checks
and the related tests; documentation changes need only a formatting check.

## Code guidelines

- TypeScript in strict mode, no `any`.
- The core uses plain DOM APIs and has no runtime dependencies. Optional features must not add
  dependencies or hot-path work when disabled.
- Visual values go through `--next-grid-*` CSS custom properties with fallbacks. Inline styles are
  only for calculated layout (width, height, position, transform).
- `.grid-body-viewport` is the only native scroll owner. Do not create or destroy row or cell nodes
  while scrolling: rows and cells come from bounded pools and are reset before reuse.
- Logical state (rows, columns, focus, selection, editing) never lives on recycled DOM nodes.
- Framework adapters wrap lifecycle and events; they do not add a second renderer.
- Clean up listeners, observers, animation frames and renderers deterministically.
- Comments explain intent and constraints, not syntax.
- Naming: `PascalCase` for classes and types, `camelCase` for members, `kebab-case` for CSS.

Performance claims need a reproducible dataset, viewport, browser, operation and percentile. The
`Grid/StressTest`, `Grid/LazyMillion` and `Grid/Wide` stories are good starting points.

## Commits

Commit messages are in English and follow [Conventional Commits](https://www.conventionalcommits.org/):

```text
<type>(<scope>): <imperative result>
```

- Types: `feat`, `fix`, `perf`, `refactor`, `test`, `docs`, `build`, `ci`, `chore`.
- Common scopes: `core`, `data`, `columns`, `render`, `virtualization`, `events`, `grid`, `tests`.
- Describe the behavior that changed, not the list of files. Keep the subject near 72 characters
  with no final period.
- Keep each commit atomic. For changes across several components, add body bullets in the form
  `- Component: change`.
- Mark breaking changes with `type(scope)!:` and a `BREAKING CHANGE:` footer that explains the
  migration.

```text
feat(data): add stable client-side sorting

- RowModel: add display-to-source index mapping
- ValueService: centralize comparison and null ordering

Closes: #123
```

## Pull requests

Describe what changed and why, list the checks you ran, and add a test in proportion to the risk of
the change. Keep earlier behavior working unless the change is an agreed breaking change.

## License

By contributing, you agree that your contributions are licensed under the [MIT License](./LICENSE.txt).
