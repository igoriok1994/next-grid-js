import type { Meta, StoryObj } from '@storybook/html-vite';
import type {
    BodyMenuItemDef,
    ColumnDef,
    ColumnPin,
    ColumnMenuItem,
    ColumnMenuItemDef,
    GridState,
} from '../src/types';
import { createStoryGrid } from './lifecycle';

interface Product {
    id: number;
    name: string;
    quantity: number;
    price: number;
}

const meta: Meta = { title: 'Grid/Columns' };
export default meta;
type Story = StoryObj;

const definitions: readonly ColumnDef<Product>[] = [
    { key: 'id', name: 'ID', width: 80, minWidth: 50, maxWidth: 120, isMovable: false },
    { key: 'name', name: 'Product', width: 240, flex: 1, maxWidth: 480 },
    { key: 'quantity', name: 'Quantity', width: 100, cellDataType: 'number', isResizable: false },
    {
        key: 'price',
        name: 'Unit price',
        width: 120,
        cellDataType: 'number',
        formatter: ({ value }): string => `$${Number(value).toFixed(2)}`,
    },
    {
        colId: 'total',
        name: 'Total',
        width: 160,
        cellDataType: 'number',
        valueGetter: ({ data }): number => data.quantity * data.price,
        formatter: ({ value }): string => `$${Number(value).toFixed(2)}`,
    },
];

function renderColumns(
    options: {
        pinned?: boolean;
        groups?: boolean;
        direction?: 'ltr' | 'rtl';
        customMenu?: boolean;
        completeMenu?: boolean;
        disableMenu?: boolean;
        stateControls?: boolean;
    } = {},
): HTMLElement {
    const wrapper = document.createElement('div');
    wrapper.className = 'next-grid-story';
    const toolbar = document.createElement('div');
    toolbar.className = 'next-grid-story-toolbar';
    const host = document.createElement('div');
    host.className = 'next-grid-story-host';
    const status = document.createElement('span');
    status.className = 'next-grid-story-status';
    status.setAttribute('role', 'status');
    wrapper.append(toolbar, host);
    let sync = (): void => undefined;
    const grid = createStoryGrid<Product>({
        container: host,
        columnDefs: options.pinned
            ? definitions.map((column) => ({
                  ...column,
                  pinned: column.key === 'id' ? 'start' : column.colId === 'total' ? 'end' : null,
              }))
            : definitions,
        direction: options.direction,
        // The built-in body items act through the clipboard.
        clipboard: options.completeMenu ? {} : undefined,
        bodyMenu: options.completeMenu
            ? {
                  // Right-click a cell: the items act on that cell, and focus does not move.
                  getMenuItems: ({ params, defaultItems }): readonly BodyMenuItemDef<Product>[] => {
                      const target = params.target;
                      const colId =
                          target.kind === 'cell' || target.kind === 'region' ? target.colId : null;
                      return [
                          ...defaultItems,
                          { kind: 'builtin', id: 'copy-with-headers' },
                          { kind: 'separator' },
                          {
                              kind: 'custom',
                              name: 'Show target',
                              action: (): void => {
                                  status.textContent =
                                      target.kind === 'cell'
                                          ? `Row ${target.rowId ?? target.displayIndex}, column ${target.colId}`
                                          : `Target: ${target.kind}`;
                              },
                          },
                          { kind: 'separator' },
                          {
                              kind: 'custom',
                              name: 'Hide this column',
                              isDisabled: colId === null,
                              action: ({ api }): void => {
                                  if (colId) api.setColumnVisibility(colId, false);
                              },
                          },
                      ];
                  },
              }
            : undefined,
        columnMenu: options.disableMenu
            ? false
            : options.completeMenu
              ? {
                    // The complete list: a custom item first, renamed built-ins, and no
                    // sizing or reset items.
                    getMenuItems: ({
                        params,
                        defaultItems,
                    }): readonly ColumnMenuItemDef<Product>[] => [
                        {
                            kind: 'custom',
                            name: `Hide "${params.name}" (custom)`,
                            action: ({ api, colId }): void => api.setColumnVisibility(colId, false),
                        },
                        { kind: 'separator' },
                        { kind: 'builtin', id: 'sort-asc', name: 'Sort A to Z' },
                        { kind: 'builtin', id: 'sort-desc', name: 'Sort Z to A' },
                        { kind: 'builtin', id: 'clear-sort', name: 'Remove sort' },
                        { kind: 'separator' },
                        ...defaultItems.filter((item) =>
                            ['pin-start', 'pin-end', 'unpin'].includes(item.id),
                        ),
                    ],
                }
              : options.customMenu
                ? {
                      getItems: ({ colId }): readonly ColumnMenuItem<Product>[] => [
                          {
                              name: 'Hide with custom action',
                              action: ({ api }): void => api.setColumnVisibility(colId, false),
                          },
                          {
                              name: 'Unavailable action',
                              isDisabled: true,
                              action: (): void => undefined,
                          },
                          {
                              name: 'Fail custom action',
                              action: (): void => {
                                  throw new Error('Custom action failed');
                              },
                          },
                      ],
                  }
                : undefined,
        columnGroups: options.groups
            ? [
                  { groupId: 'product', name: 'Product', children: ['id', 'name'] },
                  {
                      groupId: 'inventory',
                      name: 'Inventory',
                      children: [
                          'quantity',
                          { groupId: 'valuation', name: 'Valuation', children: ['price', 'total'] },
                      ],
                  },
              ]
            : undefined,
        defaultColDef: { minWidth: 60, isSortable: true, isFilterable: true, isResizable: true },
        initialState: options.stateControls
            ? { version: 1, sort: [{ colId: 'id', direction: 'desc' }] }
            : undefined,
        rowData: Array.from({ length: 1000 }, (_, index) => ({
            id: index + 1,
            name: `Product ${index + 1}`,
            quantity: 1 + (index % 50),
            price: 2.5 + (index % 300) / 10,
        })),
        onColumnStateChanged: (): void => sync(),
        onError: (event): void => {
            status.textContent = event.message;
        },
    });
    let saved: Readonly<GridState> = grid.getState();
    function runCommand(action: () => void): void {
        try {
            action();
            status.textContent = '';
        } catch (error) {
            status.textContent = error instanceof Error ? error.message : 'Column command failed';
            sync();
        }
    }
    function command(label: string, action: () => void): HTMLButtonElement {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = label;
        button.addEventListener('click', (): void => {
            runCommand(action);
        });
        toolbar.appendChild(button);
        return button;
    }
    command('Fit', (): void => grid.sizeColumnsToFit());
    command('Autosize', (): void =>
        grid.autoSizeColumns(grid.getColumnState().columns.map((column) => column.colId)),
    );
    command('Save state', (): void => {
        saved = grid.getState();
    });
    command('Restore', (): void => grid.applyState(saved));
    command('Reset columns', (): void => grid.resetColumnState());
    if (options.stateControls) {
        command('Apply column patch', (): void =>
            grid.applyColumnStatePatch({
                version: 1,
                columns: [
                    { colId: 'name', width: 180, flex: null },
                    { colId: 'quantity', isVisible: false },
                ],
            }),
        );
        command('Restore legacy state', (): void =>
            grid.applyState({
                version: 1,
                sort: saved.sort,
                filters: saved.filters,
                quickFilter: saved.quickFilter,
                pagination: saved.pagination,
            }),
        );
    }
    const toggles = new Map<string, HTMLInputElement>();
    const pins = new Map<string, HTMLSelectElement>();
    for (const [id, name] of [
        ['id', 'ID'],
        ['total', 'Total'],
    ]) {
        const label = document.createElement('label');
        label.className = 'next-grid-story-control';
        const caption = document.createElement('span');
        caption.textContent = `Pin ${name}`;
        const select = document.createElement('select');
        select.setAttribute('aria-label', `Pin ${name}`);
        for (const [value, text] of [
            ['none', 'None'],
            ['start', 'Start'],
            ['end', 'End'],
        ]) {
            const option = document.createElement('option');
            option.value = value;
            option.textContent = text;
            select.appendChild(option);
        }
        select.addEventListener('change', (): void =>
            runCommand(() =>
                grid.setColumnPinned(
                    id,
                    select.value === 'none' ? null : (select.value as ColumnPin),
                ),
            ),
        );
        label.append(caption, select);
        toolbar.appendChild(label);
        pins.set(id, select);
    }
    if (options.pinned) {
        const label = document.createElement('label');
        label.className = 'next-grid-story-toggle';
        const narrow = document.createElement('input');
        narrow.type = 'checkbox';
        narrow.addEventListener('change', (): void => {
            host.style.maxWidth = narrow.checked ? '180px' : '';
        });
        label.append(narrow, document.createTextNode('Narrow host'));
        toolbar.appendChild(label);
    }
    for (const id of ['quantity', 'total']) {
        const label = document.createElement('label');
        label.className = 'next-grid-story-toggle';
        const toggle = document.createElement('input');
        toggle.type = 'checkbox';
        toggle.checked = true;
        toggle.addEventListener('change', (): void => grid.setColumnVisibility(id, toggle.checked));
        label.append(toggle, document.createTextNode(id === 'total' ? 'Total' : 'Quantity'));
        toolbar.appendChild(label);
        toggles.set(id, toggle);
    }
    const sizing = document.createElement('label');
    sizing.className = 'next-grid-story-control';
    const sizingLabel = document.createElement('span');
    sizingLabel.textContent = 'Product width';
    const mode = document.createElement('select');
    mode.setAttribute('aria-label', 'Product width');
    for (const [value, text] of [
        ['flex', 'Flex'],
        ['fixed', 'Fixed'],
    ]) {
        const option = document.createElement('option');
        option.value = value;
        option.textContent = text;
        mode.appendChild(option);
    }
    mode.addEventListener('change', (): void =>
        grid.setColumnFlex('name', mode.value === 'flex' ? 1 : null),
    );
    sizing.append(sizingLabel, mode);
    toolbar.append(sizing, status);
    sync = (): void => {
        for (const column of grid.getColumnState().columns) {
            const toggle = toggles.get(column.colId);
            if (toggle) toggle.checked = column.isVisible;
            const pin = pins.get(column.colId);
            if (pin) pin.value = column.pinned ?? 'none';
            if (column.colId === 'name') mode.value = column.flex === null ? 'fixed' : 'flex';
        }
    };
    sync();
    return wrapper;
}

export const Interactive: Story = { render: () => renderColumns() };
export const AlignmentAndClasses: Story = {
    render: () => {
        const wrapper = document.createElement('div');
        wrapper.className = 'next-grid-story';
        const caption = document.createElement('p');
        caption.textContent = 'Stock movements · Negative changes indicate outgoing stock.';
        const host = document.createElement('div');
        host.className = 'next-grid-story-host';
        wrapper.append(caption, host);
        createStoryGrid<{ product: string; aisle: number; change: number }>({
            container: host,
            columnDefs: [
                { key: 'product', name: 'Product', flex: 1 },
                { key: 'aisle', name: 'Aisle', cellDataType: 'number', align: 'center' },
                {
                    key: 'change',
                    name: 'Change',
                    cellDataType: 'number',
                    headerClass: 'stock-change',
                    cellClass: ({ data }): string | null => (data.change < 0 ? 'stock-out' : null),
                },
            ],
            rowData: [
                { product: 'Packing paper', aisle: 2, change: 120 },
                { product: 'Tape', aisle: 3, change: -24 },
                { product: 'Shipping labels', aisle: 3, change: 800 },
                { product: 'Mailers', aisle: 5, change: -165 },
            ],
        });
        return wrapper;
    },
};
export const PinnedSurfaces: Story = { render: () => renderColumns({ pinned: true }) };
export const RtlPinnedSurfaces: Story = {
    render: () => renderColumns({ pinned: true, direction: 'rtl' }),
};
export const Grouped: Story = { render: () => renderColumns({ groups: true, pinned: true }) };
export const RtlGrouped: Story = {
    render: () => renderColumns({ groups: true, pinned: true, direction: 'rtl' }),
};
export const HeaderMenus: Story = {
    render: () => renderColumns({ groups: true, pinned: true, customMenu: true }),
};
/** Right-click a header, or use its menu button, to open a `getMenuItems` list. */
export const CustomMenuItems: Story = {
    render: () => renderColumns({ pinned: true, completeMenu: true }),
};
export const WithoutMenus: Story = { render: () => renderColumns({ disableMenu: true }) };
export const StateTransactions: Story = {
    render: () => renderColumns({ pinned: true, groups: true, stateControls: true }),
};
