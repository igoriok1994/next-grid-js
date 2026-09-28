# next-grid-js

NextGrid is a framework-agnostic TypeScript data-grid project focused on bounded DOM usage, deterministic behavior, and a zero-runtime-dependency core. It is also a personal experiment in planning, implementing, and reviewing a non-trivial codebase with AI coding agents.

The project is under active development. The current implementation provides the virtualization foundation, client-data contracts, and synchronous sorting; later work adds filtering, pagination, column interaction, selection, editing, and remote row models.

## Current Capabilities

- Recycled row, cell, and header pools bounded by the visible viewport and overscan.
- Vertical and horizontal virtualization with lazy access to million-row sources.
- Client array and direct/lazy row-model strategies.
- Typed column definitions with stable IDs, value getters, formatters, comparators, and data types.
- Immutable grid state, typed events, display-to-source index mappings, and versioned invalidation.
- Stable client-side single- and multi-column sorting through the API or recycled headers.
- Themeable global SCSS styles based on `--next-grid-*` CSS custom properties.
- Storybook stress scenarios plus Node and Playwright regression suites.

## Development

```bash
npm ci
npm run dev
npm run typecheck
npm run lint
npm test
```

See [the roadmap](./planning/roadmap.md) for completed work, active work packages, and planned capabilities.
