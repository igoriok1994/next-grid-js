# Releasing

How a release candidate or release of `next-grid-js` is prepared. Publishing to npm is a separate
decision of the maintainer; nothing in this checklist publishes. Version rules are in
[docs/versioning.md](./docs/versioning.md).

## Order

Phase 9 delivers three release candidates, each built on the previous accepted one:

1. Modules and packaging (`next-grid-js`, `./core`, `./clipboard`, `./export`).
2. Localization and themes.
3. Framework adapters (`next-grid-react`, `next-grid-vue`, `next-grid-svelte`), released after
   the core version they declare as a peer.

## Checklist

1. Start from a clean tree on the release branch, with the previous candidate's fixes merged.
2. Set the version in `package.json` (`npm version <version> --no-git-tag-version`) and add the
   changelog entry: every breaking change with what to change, new options and entries,
   deprecations.
3. Static checks: `npm run lint`, `npm run typecheck`, `npm run typecheck:test`,
   `npm run typecheck:browser`, `npm run typecheck:stories`.
4. Unit tests: `npm run test:unit`.
5. Browser suites in Chromium, Firefox and WebKit, one engine at a time:
   `node scripts/test-browser.mjs --engines=chromium`, then `firefox`, then `webkit`. Rerun a
   failing spec alone before treating it as a regression.
6. Installed package: `npm run test:package -- --engines=all`. It packs the archive, checks
   TypeScript, Node loading, Vite and webpack builds in a consumer, and runs the public browser
   scenarios on the installed package.
7. Size budgets: `node scripts/measure-package-size.mjs`, compared with the budgets in the
   Phase 9 plan.
8. Performance, when the release touches a measured path: `npm run bench:quick` on the
   candidate and on the previous release the same day, then
   `node scripts/run-quick-benchmarks.mjs --compare <before> <after>`, rechecking flagged cases
   in the opposite order.
9. Inspect the archive: `npm pack --dry-run` lists `dist/`, `docs/`, `README.md`, `LICENSE.txt`
   and `package.json` only, and every relative link in `README.md` and `docs/` points into the
   archive.
10. Record the results with the release notes, commit, and tag the release commit
    (`v<version>`). Push and publish only after the maintainer's decision.

Release tooling is this manual checklist while the repository publishes one package. The adapter
workspaces under `packages/` are `private` with version `0.0.0` until their first candidate; tooling
for several packages (for example changesets) is decided before that candidate.
