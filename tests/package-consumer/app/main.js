// A bundled application on the installed package: every entry and the stylesheet.
import { Grid } from 'next-grid-js';
import { Grid as CoreGrid } from 'next-grid-js/core';
import { ExportModule } from 'next-grid-js/export';
import { ClipboardModule } from 'next-grid-js/clipboard';
import { DetailModule } from 'next-grid-js/detail';
import { FullWidthModule } from 'next-grid-js/full-width';
import { GroupingModule } from 'next-grid-js/grouping';
import { PivotModule } from 'next-grid-js/pivot';
import { RemoteModule } from 'next-grid-js/remote';
import { SpansModule } from 'next-grid-js/spans';
import { createGridTheme } from 'next-grid-js/themes';
import 'next-grid-js/styles.css';
import 'next-grid-js/themes/jade.css';

const container = document.getElementById('app');
const core = new CoreGrid({
    container,
    rowData: [],
    columnDefs: [],
    modules: [
        ExportModule,
        ClipboardModule,
        DetailModule,
        FullWidthModule,
        GroupingModule,
        PivotModule,
        RemoteModule,
        SpansModule,
    ],
});
console.log(new Grid({ container: document.createElement('div'), rowData: [], columnDefs: [] }));
console.log(createGridTheme({ accent: '#0e9f6e' }).css.length);
core.destroy();
