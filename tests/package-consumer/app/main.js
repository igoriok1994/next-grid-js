// A bundled application on the installed package: every entry and the stylesheet.
import { Grid } from 'next-grid-js';
import { Grid as CoreGrid } from 'next-grid-js/core';
import { ExportModule } from 'next-grid-js/export';
import { ClipboardModule } from 'next-grid-js/clipboard';
import 'next-grid-js/styles.css';

const container = document.getElementById('app');
const core = new CoreGrid({
    container,
    rowData: [],
    columnDefs: [],
    modules: [ExportModule, ClipboardModule],
});
console.log(new Grid({ container: document.createElement('div'), rowData: [], columnDefs: [] }));
core.destroy();
