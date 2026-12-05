# Security policy

## Supported versions

Security fixes are released for the latest minor version of `next-grid-js` and of the framework
adapters (`next-grid-react`, `next-grid-vue`, `next-grid-svelte`, `next-grid-angular`). While the
project is in 0.x, update to the latest minor release to receive them.

| Version | Supported |
| ------- | --------- |
| 0.1.x   | Yes       |

## Reporting a vulnerability

Do not open a public issue for a vulnerability. Report it privately through
[Report a vulnerability](https://github.com/igoriok1994/next-grid-js/security/advisories/new)
on the repository's Security tab.

Include the affected package and version, the steps or a minimal example that reproduces the
problem, and its impact as you understand it.

You can expect a first reply within 7 days. Once the report is confirmed, a fix is prepared in a
private advisory and released as a patch version; the advisory is then published with credit to
the reporter, unless you ask not to be named.

## Scope

The grid runs in the browser and has no runtime dependencies or server component. Relevant
reports include, for example:

- HTML or script injection through cell values, headers, menus or locale texts. The
  grid writes these as text; DOM returned by application renderers and editors is the
  application's responsibility.
- Formula injection in exported files. CSV export neutralizes formulas in text cells by default
  (`neutralizeFormulas`).
- Unbounded memory or CPU use caused by data or server responses within the documented limits.

Vulnerabilities in the development tooling (Storybook, test harnesses, build scripts) are out of
scope unless they affect the published packages.
