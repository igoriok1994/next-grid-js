import type { Meta, StoryObj } from '@storybook/html-vite';
import { Grid } from '../src';
import type { ColumnDef, GridDensity, GridTheme, RemoteRowsResult } from '../src';
import { ru } from '../src/locale/ru';
import { createStoryGrid, registerStoryCleanup } from './lifecycle';
import { badge, choices, numberEditor, numeric } from './showcase/common';

const meta: Meta = { title: 'Grid/Themes' };
export default meta;
type Story = StoryObj;
interface Row {
    id: string;
    product: string;
    quantity: number;
    status: string;
    note: string;
}

function section(parent: HTMLElement, title: string, className: string): HTMLElement {
    const band = document.createElement('section');
    const heading = document.createElement('h2');
    heading.textContent = title;
    const host = document.createElement('div');
    host.className = className;
    band.append(heading, host);
    parent.append(band);
    return host;
}

function render(direction: 'ltr' | 'rtl'): HTMLElement {
    const shell = document.createElement('div');
    shell.className = 'next-grid-theme-matrix next-grid-showcase-story';
    const toolbar = document.createElement('div');
    toolbar.className = 'next-grid-story-toolbar';
    shell.append(toolbar);
    const state = document.createElement('select');
    state.setAttribute('aria-label', 'Interaction state');
    for (const value of ['Combined', 'Rows', 'Range', 'Editing', 'Invalid', 'None'])
        state.add(new Option(value, value));
    const theme = document.createElement('select');
    theme.setAttribute('aria-label', 'Grid theme');
    for (const value of ['Page theme', 'Light', 'Dark']) theme.add(new Option(value, value));
    const outside = document.createElement('input');
    outside.type = 'search';
    outside.placeholder = 'Search products';
    outside.setAttribute('aria-label', 'Search products');
    const disabled = document.createElement('select');
    disabled.setAttribute('aria-label', 'Unavailable preset');
    disabled.add(new Option('Unavailable preset'));
    disabled.disabled = true;
    toolbar.append(state, theme, outside, disabled);
    const host = section(shell, 'Selection and editors', 'next-grid-theme-matrix-main');
    const rows: Row[] = Array.from({ length: 60 }, (_, i) => ({
        id: String(i + 1),
        product: `Product ${i + 1}`,
        quantity: i + 1,
        status: ['Paid', 'Pending', 'Refunded'][i % 3],
        note: i % 2 ? '' : 'Inspect packaging',
    }));
    const columns: ColumnDef<Row>[] = [
        { key: 'id', name: 'ID', width: 80, pinned: 'start' },
        { key: 'product', name: 'Product', width: 230, isEditable: true },
        {
            key: 'quantity',
            name: 'Quantity',
            width: 120,
            cellDataType: 'number',
            isEditable: true,
            cellEditor: (params) =>
                numberEditor<Row>('Quantity')({
                    ...params,
                    value: state.value === 'Invalid' ? -1 : params.value,
                }),
            valueValidator: numeric('Quantity', 0, 1000, true),
        },
        {
            key: 'status',
            name: 'Payment',
            width: 160,
            isEditable: true,
            cellRenderer: badge(),
            cellEditor: choices(['Pending', 'Paid', 'Refunded']),
        },
        { key: 'note', name: 'Note', width: 280, pinned: 'end', isEditable: true },
    ];
    const api = createStoryGrid({
        container: host,
        columnDefs: columns,
        rowData: rows,
        getRowId: (row): string => row.id,
        direction,
        ariaLabel: 'Theme interaction matrix',
        rowSelection: { mode: 'multiple', showCheckbox: true, checkboxColId: 'product' },
        cellSelection: { mode: 'range' },
        columnGroups: [
            { groupId: 'inventory', name: 'Inventory', children: ['product', 'quantity'] },
        ],
        initialState: { version: 1, pagination: { enabled: true, page: 0, pageSize: 15 } },
    });
    const apply = (): void => {
        api.cancelEditing();
        api.clearSelection();
        if (state.value === 'Rows' || state.value === 'Combined') {
            api.setRowSelected({ rowId: '3' }, true);
            api.setRowSelected({ rowId: '4' }, true);
        }
        if (state.value === 'Range' || state.value === 'Combined')
            api.setCellRange(
                { row: { displayIndex: 1 }, colId: 'product' },
                { row: { displayIndex: 4 }, colId: 'quantity' },
            );
        if (state.value === 'Editing' || state.value === 'Invalid') {
            api.startEditing({
                row: { displayIndex: 0 },
                colId: state.value === 'Editing' ? 'status' : 'quantity',
            });
            if (state.value === 'Invalid') api.commitEditing(-1);
        } else
            api.setFocusedCell(
                { row: { displayIndex: 4 }, colId: 'quantity' },
                { focusDom: host.isConnected, ensureVisible: host.isConnected },
            );
    };
    state.addEventListener('change', apply);
    outside.addEventListener('input', (): void => api.setQuickFilter(outside.value));
    const frames: HTMLElement[] = [host];
    theme.addEventListener('change', (): void => {
        for (const current of frames) {
            current.classList.remove('next-grid-theme-light', 'next-grid-theme-dark');
            if (theme.value !== 'Page theme')
                current.classList.add(`next-grid-theme-${theme.value.toLowerCase()}`);
        }
    });

    const statuses = document.createElement('div');
    statuses.className = 'next-grid-theme-matrix-statuses';
    shell.append(statuses);
    for (const kind of ['Loading', 'Data error', 'Formatter error'] as const) {
        const target = section(statuses, kind, 'next-grid-theme-matrix-status');
        frames.push(target);
        if (kind === 'Formatter error') {
            createStoryGrid({
                container: target,
                columnDefs: [
                    {
                        key: 'product',
                        name: 'Product',
                        width: 260,
                        formatter: (): string => {
                            throw new Error('Formatter unavailable');
                        },
                    },
                ],
                rowData: rows.slice(0, 2),
                ariaLabel: kind,
            });
        } else {
            createStoryGrid<Row>({
                container: target,
                columnDefs: [{ key: 'product', name: 'Product', width: 260 }],
                rowModelType: 'infinite',
                ariaLabel: kind,
                remoteOptions: {
                    initialRowCount: { kind: 'known', count: 2 },
                    blockSize: 2,
                    retryCount: 0,
                },
                datasource: {
                    getRows: (request): Promise<Readonly<RemoteRowsResult<Row>>> => {
                        if (kind === 'Data error')
                            return Promise.reject(new Error('Connection unavailable'));
                        return new Promise((resolve) => {
                            const release = (): void =>
                                resolve({ startRow: request.startRow, rows: [] });
                            if (request.signal.aborted) release();
                            else request.signal.addEventListener('abort', release, { once: true });
                        });
                    },
                },
            });
        }
    }
    apply();
    return shell;
}

export const InteractionStates: Story = { render: (): HTMLElement => render('ltr') };
export const RtlInteractionStates: Story = { render: (): HTMLElement => render('rtl') };

/**
 * Theme (switched live with `setTheme`), density, direction and locale texts (all three set at
 * construction).
 */
function renderThemeAndDensity(): HTMLElement {
    const shell = document.createElement('div');
    shell.className = 'next-grid-showcase-story';
    const toolbar = document.createElement('div');
    toolbar.className = 'next-grid-story-toolbar';
    const select = (label: string, values: readonly string[]): HTMLSelectElement => {
        const element = document.createElement('select');
        element.setAttribute('aria-label', label);
        for (const value of values) element.add(new Option(value, value));
        toolbar.append(element);
        return element;
    };
    const theme = select('Theme', ['auto', 'light', 'dark']);
    const density = select('Density', ['default', 'compact']);
    const direction = select('Direction', ['ltr', 'rtl']);
    const locale = select('Locale', ['en', 'ru']);
    const host = document.createElement('div');
    host.style.cssText = 'width: 760px; height: 420px';
    shell.append(toolbar, host);
    const rows = Array.from({ length: 200 }, (_, i) => ({
        id: String(i + 1),
        region: ['North', 'South', 'East'][i % 3],
        product: `Product ${i + 1}`,
        quantity: (i * 37) % 101,
    }));
    type Row = (typeof rows)[number];
    let grid: Grid<Row> | null = null;
    // Remounts happen after the story render, so the story owns the current grid itself.
    registerStoryCleanup(() => grid?.destroy());
    const mount = (): void => {
        grid?.destroy();
        grid = new Grid<Row>({
            container: host,
            ariaLabel: 'Theme and density',
            theme: theme.value as GridTheme,
            density: density.value as GridDensity,
            direction: direction.value as 'ltr' | 'rtl',
            localeText: locale.value === 'ru' ? ru : undefined,
            rowData: rows,
            getRowId: (row): string => row.id,
            rowSelection: { mode: 'multiple', showCheckbox: true },
            cellSelection: { mode: 'range' },
            columnDefs: [
                { key: 'region', name: 'Region', width: 120, pinned: 'start' },
                { key: 'product', name: 'Product', width: 220, isSortable: true },
                { key: 'quantity', name: 'Quantity', cellDataType: 'number', isSortable: true },
            ],
            columnGroups: [{ groupId: 'item', name: 'Item', children: ['product', 'quantity'] }],
            initialState: { version: 1, pagination: { enabled: true, page: 0, pageSize: 50 } },
        });
        grid.setCellRange(
            { row: { displayIndex: 2 }, colId: 'product' },
            { row: { displayIndex: 4 }, colId: 'quantity' },
        );
    };
    theme.addEventListener('change', (): void => grid?.setTheme(theme.value as GridTheme));
    density.addEventListener('change', mount);
    direction.addEventListener('change', mount);
    locale.addEventListener('change', mount);
    mount();
    return shell;
}

export const ThemeAndDensity: Story = { render: renderThemeAndDensity };
