// Type check of the installed package, compiled under several module resolutions by
// scripts/test-package.mjs (copied to check.mts and check.cts for the Node modes).
import { Grid, type GridOptions } from 'next-grid-js';
import { Grid as CoreGrid } from 'next-grid-js/core';
import { ExportModule } from 'next-grid-js/export';
import { ClipboardModule } from 'next-grid-js/clipboard';
import { DetailModule } from 'next-grid-js/detail';
import { FullWidthModule } from 'next-grid-js/full-width';
import { GroupingModule } from 'next-grid-js/grouping';
import { PivotModule } from 'next-grid-js/pivot';
import { RemoteModule } from 'next-grid-js/remote';
import { SpansModule } from 'next-grid-js/spans';
import { ru } from 'next-grid-js/locale/ru';
import { createGridTheme, type GeneratedGridTheme, type GridThemeInput } from 'next-grid-js/themes';
import { en, type GridLocaleText } from 'next-grid-js';

type Row = { id: string; name: string };
const options: GridOptions<Row> = {
    container: document.body,
    rowData: [{ id: 'a', name: 'A' }],
    getRowId: (row) => row.id,
    columnDefs: [{ colId: 'name', key: 'name' }],
};
export const full: Grid<Row> = new Grid<Row>(options);
export const core: CoreGrid<Row> = new CoreGrid<Row>({
    ...options,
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
    clipboard: {},
    dataExport: { formats: 'csv' },
});
export const isCore: boolean = full instanceof CoreGrid;
export const russian: Grid<Row> = new Grid<Row>({ ...options, localeText: ru });
const german = { ...en, overlayLoading: 'Laden' } satisfies GridLocaleText;
export const partial: Grid<Row> = new Grid<Row>({
    ...options,
    localeText: { ...german, footerPageOf: ({ page, pageCount }) => `Seite ${page}/${pageCount}` },
});
const themeInput: GridThemeInput = {
    name: 'harbor',
    accent: '#0e9f6e',
    dark: { accent: '#34d399' },
};
export const theme: GeneratedGridTheme = createGridTheme(themeInput);
export const themeCss: string = theme.css;
