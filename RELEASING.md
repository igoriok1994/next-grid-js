# Releasing

How a release candidate or release of `next-grid-js` is prepared. Publishing to npm is a separate
decision of the maintainer; nothing in this checklist publishes. Version rules are in
[docs/versioning.md](./docs/versioning.md).

## Order

Phase 9 delivers three release candidates, each built on the previous accepted one:

1. Modules and packaging (`next-grid-js`, `./core`, `./clipboard`, `./export`).
2. Localization and themes.
3. Framework adapters (`next-grid-react`, `next-grid-vue`, `next-grid-svelte`,
   `next-grid-angular`), released after the core version they declare as a peer.

## Checklist

1. Start from a clean tree on the release branch, with the previous candidate's fixes merged.
2. Set the version in `package.json` (`npm version <version> --no-git-tag-version`) and add the
   changelog entry: every breaking change with what to change, new options and entries,
   deprecations.
3. Static checks: `npm run lint`, `npm run typecheck`, `npm run typecheck:test`,
   `npm run typecheck:browser`, `npm run typecheck:stories`, `npm run typecheck:packages`, and
   the adapter builds: `npm run build:packages`.
4. Unit tests: `npm run test:unit`.
5. Browser suites in Chromium, Firefox and WebKit, one engine at a time:
   `node scripts/test-browser.mjs --engines=chromium`, then `firefox`, then `webkit`. Rerun a
   failing spec alone before treating it as a regression.
6. Installed packages: `npm run test:package -- --engines=all`, then
   `npm run test:package -- --peers=lowest`. It packs the core and adapter archives, checks
   TypeScript, Node loading, Vite and webpack builds in a consumer, and runs the public browser
   scenarios on the installed packages.
7. Size budgets: `node scripts/measure-package-size.mjs --check`. It fails when an entry or a
   module cost exceeds its budget, or when an entry carries a module it does not import.
8. Performance, when the release touches a measured path: `npm run bench:quick` on the
   candidate and on the previous release the same day, then
   `node scripts/run-quick-benchmarks.mjs --compare <before> <after>`, rechecking flagged cases
   in the opposite order.
9. Inspect the archives: `npm pack --dry-run` lists `dist/`, `docs/`, `README.md`, `LICENSE.txt`
   and `package.json` only, and every relative link in `README.md` and `docs/` points into the
   archive. Each React, Vue and Svelte archive (`npm pack --dry-run -w <package>`) holds `dist/`,
   `README.md`, `LICENSE.txt` and `package.json`. The Angular adapter is packed from the
   Angular Package Format output of `ng-packagr`, not from its workspace (whose archive would
   hold the sources): `npm pack --dry-run` in `packages/next-grid-angular/dist` lists
   `fesm2022/`, `types/`, `README.md`, `LICENSE.txt` and `package.json`. `test:package` packs it
   the same way.
10. Record the results with the release notes, commit, and tag the release commit
    (`v<version>`). Push and publish only after the maintainer's decision.

Release tooling is this manual checklist. The adapter workspaces under `packages/` have their own
versions; each sets its `next-grid-js` peer range and README to the core minor it was tested with
(today `^0.1.0`). A new core minor needs an adapter release, because in 0.x a caret range does
not cross minors. `ng-packagr` copies the Angular adapter's `package.json` into `dist/`, so its
version and peers are set in the workspace and the package is built again. It is built with the
lowest Angular compiler of its peer range (today 21): when the supported Angular majors change,
move its dev dependencies and the `--peers=lowest` versions in `scripts/test-package.mjs`
together. Tooling for several packages (for example changesets) is decided when the adapters
start to need versions apart from the core.

Publishing, after the maintainer's decision, from a fresh `npm run build` and
`npm run build:packages`: `npm publish` for the core, `npm publish -w <package>` for the React,
Vue and Svelte adapters, and `npm publish packages/next-grid-angular/dist` for the Angular
adapter. Its workspace refuses `npm publish`, because that archive would hold the sources.
