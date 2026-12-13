import type { Meta, StoryObj } from '@storybook/html-vite';
import { Grid } from '../src';
import type { ColumnDef, GridDensity, GridTheme, RemoteRowsResult } from '../src';
import { createGridTheme } from '../src/themes';
import { THEME_PRESETS } from '../src/themes/presets';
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

/** A toolbar select with a visible label; returns the select. */
function toolbarSelect(
    toolbar: HTMLElement,
    label: string,
    values: readonly string[],
): HTMLSelectElement {
    const wrapper = document.createElement('label');
    wrapper.append(`${label} `);
    const element = document.createElement('select');
    // The wrapping label also holds the options' text, so the select names itself.
    element.setAttribute('aria-label', label);
    for (const value of values) element.add(new Option(value, value));
    wrapper.append(element);
    toolbar.append(wrapper);
    return element;
}

/** A line under the grid that shows the sizes the grid uses. */
type SizeSource = Pick<
    Grid<object>,
    'getRowHeight' | 'getHeaderRowHeight' | 'getDensity' | 'getTheme'
>;
function sizeReadout(shell: HTMLElement): (grid: SizeSource | null) => void {
    const line = document.createElement('p');
    line.setAttribute('aria-live', 'polite');
    line.style.cssText = 'font: 12px/1.4 system-ui, sans-serif; margin: 8px 0 0';
    shell.append(line);
    return (grid): void => {
        if (!grid) return;
        line.textContent = `Row height ${grid.getRowHeight()}px · header ${
            grid.getHeaderRowHeight() ?? 'from stylesheet'
        } · density ${grid.getDensity()} · color scheme ${grid.getTheme()}`;
    };
}

const SIZE_ROWS = Array.from({ length: 200 }, (_, i) => ({
    id: String(i + 1),
    region: ['North', 'South', 'East'][i % 3],
    product: `Product ${i + 1}`,
    quantity: (i * 37) % 101,
}));
type SizeRow = (typeof SIZE_ROWS)[number];
const SIZE_COLUMNS: ColumnDef<SizeRow>[] = [
    { key: 'region', name: 'Region', width: 120, pinned: 'start' },
    { key: 'product', name: 'Product', width: 220, isSortable: true },
    { key: 'quantity', name: 'Quantity', cellDataType: 'number', isSortable: true },
];
const heightValue = (value: string): number | null => (value === 'auto' ? null : Number(value));

/**
 * Color scheme, density, row height and header height change on the live grid: the top row,
 * selection and the cell range stay. Direction and locale texts are set at construction, so
 * changing them creates the grid again.
 */
function renderThemeAndDensity(): HTMLElement {
    const shell = document.createElement('div');
    shell.className = 'next-grid-showcase-story';
    const toolbar = document.createElement('div');
    toolbar.className = 'next-grid-story-toolbar';
    const theme = toolbarSelect(toolbar, 'Color scheme', ['auto', 'light', 'dark']);
    const density = toolbarSelect(toolbar, 'Density', ['default', 'compact']);
    const rowHeight = toolbarSelect(toolbar, 'Row height', ['auto', '24', '32', '40']);
    const headerHeight = toolbarSelect(toolbar, 'Header height', ['auto', '30', '40']);
    const direction = toolbarSelect(toolbar, 'Direction', ['ltr', 'rtl']);
    const locale = toolbarSelect(toolbar, 'Locale', ['en', 'ru']);
    const host = document.createElement('div');
    host.style.cssText = 'width: 760px; height: 420px';
    shell.append(toolbar, host);
    const show = sizeReadout(shell);
    let grid: Grid<SizeRow> | null = null;
    // Remounts happen after the story render, so the story owns the current grid itself.
    registerStoryCleanup(() => grid?.destroy());
    const mount = (): void => {
        grid?.destroy();
        grid = new Grid<SizeRow>({
            container: host,
            ariaLabel: 'Theme and density',
            theme: theme.value as GridTheme,
            density: density.value as GridDensity,
            rowHeight: heightValue(rowHeight.value) ?? undefined,
            headerRowHeight: heightValue(headerHeight.value) ?? undefined,
            direction: direction.value as 'ltr' | 'rtl',
            localeText: locale.value === 'ru' ? ru : undefined,
            rowData: SIZE_ROWS,
            getRowId: (row): string => row.id,
            rowSelection: { mode: 'multiple', showCheckbox: true },
            cellSelection: { mode: 'range' },
            columnDefs: SIZE_COLUMNS,
            columnGroups: [{ groupId: 'item', name: 'Item', children: ['product', 'quantity'] }],
            initialState: { version: 1, pagination: { enabled: true, page: 0, pageSize: 50 } },
        });
        grid.setCellRange(
            { row: { displayIndex: 2 }, colId: 'product' },
            { row: { displayIndex: 4 }, colId: 'quantity' },
        );
        show(grid);
    };
    const live = (change: (target: Grid<SizeRow>) => void) => (): void => {
        if (!grid) return;
        change(grid);
        show(grid);
    };
    theme.addEventListener(
        'change',
        live((target) => target.setTheme(theme.value as GridTheme)),
    );
    density.addEventListener(
        'change',
        live((target) => target.setDensity(density.value as GridDensity)),
    );
    rowHeight.addEventListener(
        'change',
        live((target) => target.setRowHeight(heightValue(rowHeight.value))),
    );
    headerHeight.addEventListener(
        'change',
        live((target) => target.setHeaderRowHeight(heightValue(headerHeight.value))),
    );
    direction.addEventListener('change', mount);
    locale.addEventListener('change', mount);
    mount();
    return shell;
}

export const ThemeAndDensity: Story = {
    name: 'Color scheme, density and row height',
    render: renderThemeAndDensity,
};

const LOOKS = ['default', 'slate', 'jade', 'fjord', 'custom'] as const;

/**
 * The optional themes. The shipped stylesheets `next-grid-js/themes/*.css` are built by
 * `createGridTheme` from these presets, so the story generates the same CSS. Each grid takes the
 * theme of its nearest `next-grid-look-*` class; after the class changes, `refreshStyles()` reads
 * the theme's row height. The second grid keeps `next-grid-look-default` beside it.
 */
function renderShippedThemes(): HTMLElement {
    const shell = document.createElement('div');
    shell.className = 'next-grid-showcase-story';
    const toolbar = document.createElement('div');
    toolbar.className = 'next-grid-story-toolbar';
    const look = toolbarSelect(toolbar, 'Theme', LOOKS);
    look.value = 'slate';
    const scheme = toolbarSelect(toolbar, 'Color scheme', ['auto', 'light', 'dark']);
    const density = toolbarSelect(toolbar, 'Density', ['default', 'compact']);
    const font = toolbarSelect(toolbar, 'Font family', [
        'Grid default',
        'Inherit from host',
        'Explicit stack',
    ]);
    const accentLabel = document.createElement('label');
    accentLabel.append('Custom accent ');
    const accent = document.createElement('input');
    accent.type = 'color';
    accent.value = '#d9480f';
    accentLabel.append(accent);
    toolbar.append(accentLabel);
    const error = document.createElement('span');
    error.setAttribute('role', 'status');
    toolbar.append(error);

    // Theme CSS must come after the grid stylesheet; appended to <head> it does.
    const shipped = document.createElement('style');
    shipped.textContent = Object.values(THEME_PRESETS)
        .map((preset) => createGridTheme(preset).css)
        .join('\n');
    const custom = document.createElement('style');
    const application = document.createElement('style');
    application.textContent = `
.theme-font-example { font-family: Georgia, serif; }
.theme-font-example.use-parent-font .grid-container { font-family: inherit; }
.theme-font-example.use-explicit-font .grid-container {
    --next-grid-font-family: 'Courier New', monospace;
}`;
    document.head.append(shipped, custom, application);
    registerStoryCleanup(() => {
        shipped.remove();
        custom.remove();
        application.remove();
    });

    const row = document.createElement('div');
    row.className = 'theme-font-example';
    row.style.cssText = 'display: flex; gap: 16px; flex-wrap: wrap';
    font.addEventListener('change', () => {
        row.classList.toggle('use-parent-font', font.value === 'Inherit from host');
        row.classList.toggle('use-explicit-font', font.value === 'Explicit stack');
    });
    const themed = document.createElement('div');
    const plain = document.createElement('div');
    plain.className = 'next-grid-look-default';
    const grids: Grid<SizeRow>[] = [];
    for (const [wrapper, label] of [
        [themed, 'Themed grid'],
        [plain, 'Default look'],
    ] as const) {
        const heading = document.createElement('h3');
        heading.textContent = label;
        heading.style.cssText = 'font: 600 13px system-ui, sans-serif; margin: 0 0 6px';
        const host = document.createElement('div');
        host.style.cssText = 'width: 520px; height: 360px';
        wrapper.append(heading, host);
        row.append(wrapper);
        grids.push(
            createStoryGrid<SizeRow>({
                container: host,
                ariaLabel: label,
                rowData: SIZE_ROWS,
                getRowId: (item): string => item.id,
                rowSelection: { mode: 'multiple', showCheckbox: true },
                cellSelection: { mode: 'range' },
                columnDefs: SIZE_COLUMNS,
            }),
        );
    }
    shell.append(toolbar, row);
    const show = sizeReadout(shell);

    const writeCustom = (): void => {
        try {
            custom.textContent = createGridTheme({ name: 'custom', accent: accent.value }).css;
            error.textContent = '';
        } catch (reason) {
            error.textContent = reason instanceof Error ? reason.message : String(reason);
        }
    };
    const apply = (): void => {
        themed.className = `next-grid-look-${look.value}`;
        accentLabel.hidden = look.value !== 'custom';
        for (const grid of grids) grid.refreshStyles();
        show(grids[0] ?? null);
    };
    look.addEventListener('change', apply);
    accent.addEventListener('input', () => {
        writeCustom();
        apply();
    });
    scheme.addEventListener('change', () => {
        for (const grid of grids) grid.setTheme(scheme.value as GridTheme);
        show(grids[0] ?? null);
    });
    density.addEventListener('change', () => {
        for (const grid of grids) grid.setDensity(density.value as GridDensity);
        show(grids[0] ?? null);
    });
    writeCustom();
    apply();
    return shell;
}

export const ShippedThemes: Story = {
    name: 'Themes: Slate, Jade, Fjord and createGridTheme',
    render: renderShippedThemes,
};
