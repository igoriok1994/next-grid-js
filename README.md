# next-grid-js

A framework-agnostic, ultra-high-performance TypeScript data grid prototype inspired by the architecture of ag-Grid. Engineered for raw speed, minimal bundle footprint, and extreme customizability.

## Key Features

- **Zero-Dependency Core:** Built entirely on plain DOM API and vanilla TypeScript. No runtime framework overhead.
- **Advanced Virtualization (Row Recycling):** Efficiently manages massive datasets (100k+ rows) by reuse and pooling a fixed number of DOM nodes. Zero layout thrashing during ultra-fast scrolling.
- **Design Token Customization:** Fully styleable via native CSS Custom Properties (--next-grid-* variables) out-of-the-box.
- **Column Management:** Column definitions with custom value getters, formatters, renderers, and interactive column resizing.
- **Data Operations:** Server/Client-side sorting by column and flexible text filters per column.
- **Selection Engine:** Built-in support for single or multiple row selection modes.

## Tech Stack

- **Core:** TypeScript (Strict mode) & Vanilla DOM
- **Bundler:** Vite (Library mode targeting ESM & UMD with explicit .d.ts compilation)
- **Styles:** SASS / SCSS Modules (*.module.scss) for isolated encapsulation
- **Sandbox & Tests:** Storybook for isolated component building and 100k+ row stress-testing
- **Quality Control:** ESLint (Flat Config) & Prettier