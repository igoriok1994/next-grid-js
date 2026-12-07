// Public package entries by name: `src` by default, the installed archive with
// NEXTGRID_PACKAGE_DIR (see vite.config.ts). Use nothing but public exports here.
import 'next-grid-js/styles.css';
import { Grid } from 'next-grid-js';
import { Grid as CoreGrid } from 'next-grid-js/core';
import { ClipboardModule } from 'next-grid-js/clipboard';
import { ExportModule } from 'next-grid-js/export';
import { DetailModule } from 'next-grid-js/detail';
import { FullWidthModule } from 'next-grid-js/full-width';
import { GroupingModule } from 'next-grid-js/grouping';
import { PivotModule } from 'next-grid-js/pivot';
import { RemoteModule } from 'next-grid-js/remote';
import { SpansModule } from 'next-grid-js/spans';
import { ru } from 'next-grid-js/locale/ru';

const entries = {
    Grid,
    CoreGrid,
    ClipboardModule,
    ExportModule,
    DetailModule,
    FullWidthModule,
    GroupingModule,
    PivotModule,
    RemoteModule,
    SpansModule,
    ru,
};
declare global {
    interface Window {
        nextGridPackage: typeof entries;
    }
}
window.nextGridPackage = entries;
