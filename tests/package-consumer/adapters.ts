// Type check of the installed adapter archives, compiled by scripts/test-package.mjs. Each
// adapter resolves `next-grid-js/core` from the installed core archive, with no workspace links.
import { createElement, createRef, type ReactElement } from 'react';
import type { CellRendererParams, Grid } from 'next-grid-js/core';
import {
    angularCellEditor,
    angularCellRenderer,
    NextGrid as AngularGrid,
    type AngularCellEditorParams,
    type NextGridOptions as AngularOptions,
} from 'next-grid-angular';
import {
    NextGrid,
    reactCellEditor,
    reactCellRenderer,
    type CellEditorProps,
    type CellRendererProps,
    type NextGridOptions as ReactOptions,
} from 'next-grid-react';
import type { NextGridOptions as SvelteOptions } from 'next-grid-svelte';
import type { NextGridOptions as VueOptions } from 'next-grid-vue';

type Row = { id: string; name: string };
const options = {
    rowData: [{ id: 'a', name: 'A' }],
    getRowId: (row: Row): string => row.id,
    columnDefs: [{ colId: 'name', key: 'name' as const }],
};
export const react: ReactOptions<Row> = options;
export const vue: VueOptions<Row> = options;
export const angular: AngularOptions<Row> = options;
// A remote member of the options union: the distributive `Omit` must keep each member intact.
export const svelte: SvelteOptions<Row> = {
    columnDefs: options.columnDefs,
    rowModelType: 'infinite',
    datasource: { getRows: ({ startRow }) => Promise.resolve({ startRow, rows: [] }) },
};

// The React component: props are the options without `container`, plus element props and a ref.
function Name({ value, formattedValue }: CellRendererProps<Row>): ReactElement {
    return createElement('b', { title: formattedValue }, String(value));
}
function NameEditor({ value, setValue, commit }: CellEditorProps<Row>): ReactElement {
    return createElement('input', {
        defaultValue: String(value),
        onChange: (event: { target: { value: string } }) => setValue(event.target.value),
        onBlur: commit,
    });
}
const ref = createRef<Grid<Row>>();
export const element = createElement(NextGrid<Row>, {
    ...options,
    columnDefs: [
        {
            colId: 'name',
            key: 'name',
            cellRenderer: reactCellRenderer(Name),
            cellEditor: reactCellEditor(NameEditor),
        },
    ],
    className: 'orders',
    style: { height: 400 },
    onSortChanged: (event) => event.sort,
    ref,
});

// The Angular adapter: the component's inputs and the factories for a component with `params`.
class NameCell {
    params!: CellRendererParams<Row>;
}
class NameInput {
    params!: AngularCellEditorParams<Row>;
}
class NoParams {
    label = '';
}
export const angularGrid: AngularGrid<Row> | null = null;
export const angularColumns: AngularOptions<Row>['columnDefs'] = [
    {
        colId: 'name',
        key: 'name',
        cellRenderer: angularCellRenderer<Row>(NameCell),
        cellEditor: angularCellEditor<Row>(NameInput),
    },
];
// @ts-expect-error A component without a `params` input cannot render cells.
export const missingParams = angularCellRenderer<Row>(NoParams);
