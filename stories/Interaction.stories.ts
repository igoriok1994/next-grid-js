import type { Meta, StoryObj } from '@storybook/html-vite';
import type {
    ColumnDef,
    GridApi,
    GridState,
    RowIdentityStrategy,
    RowSelectionOptions,
} from '../src';
import { createStoryGrid, sourceStorySelection } from './lifecycle';

interface InventoryRow {
    id: number;
    tenant: string;
    product: string;
    quantity: number;
    price: number;
    status: string;
}

interface InteractionOptions {
    rows?: false | 'single' | 'multiple';
    ranges?: boolean;
    checkboxes?: 'embedded' | 'start' | 'end';
    identity?: 'getter' | 'key' | 'composite' | 'index' | 'uuid';
    pins?: boolean;
    groups?: boolean;
    direction?: 'ltr' | 'rtl';
    lazy?: boolean;
    unavailable?: boolean;
    empty?: boolean;
    narrow?: boolean;
    retainHidden?: boolean;
    pagination?: boolean;
    rowCount?: number;
    columnCount?: number;
    rowHeight?: number;
}

const meta: Meta = { title: 'Grid/Interaction' };
export default meta;
type Story = StoryObj;

function inventoryRow(index: number): InventoryRow {
    return {
        id: index + 1,
        tenant: index % 2 === 0 ? 'North' : 'South',
        product: `Product ${index + 1}`,
        quantity: 1 + (index % 20),
        price: 2.5 + (index % 200) / 10,
        status: index % 5 === 0 ? 'Hold' : 'Ready',
    };
}

function renderInteraction(options: Readonly<InteractionOptions> = {}): HTMLElement {
    const wrapper = document.createElement('div');
    wrapper.className = 'next-grid-story';
    const toolbar = document.createElement('div');
    toolbar.className = 'next-grid-story-toolbar';
    const host = document.createElement('div');
    host.className = 'next-grid-story-host';
    const summary = document.createElement('span');
    summary.className = 'next-grid-story-status next-grid-interaction-summary';
    const message = document.createElement('span');
    message.className = 'next-grid-story-status next-grid-interaction-message';
    message.setAttribute('role', 'status');
    const after = document.createElement('button');
    after.type = 'button';
    after.textContent = 'After grid';
    after.className = 'next-grid-story-after';
    wrapper.append(toolbar, host, after);

    let grid: GridApi<InventoryRow> | null = null;
    let saved: Readonly<GridState> | null = null;
    const sourceCount = options.rowCount ?? (options.lazy ? 1_000_000 : 1000);
    let rows =
        options.empty || options.lazy
            ? []
            : Array.from({ length: sourceCount }, (_, index) => inventoryRow(index));
    let unavailable = options.unavailable ?? false;
    let failFormatter = false;
    let displayedRows = options.lazy
        ? sourceCount
        : options.pagination
          ? Math.min(25, rows.length)
          : rows.length;

    const definitions: ColumnDef<InventoryRow>[] = [
        { key: 'id', name: 'ID', width: 80, pinned: options.pins ? 'start' : null },
        { key: 'tenant', name: 'Tenant', width: 100 },
        { key: 'product', name: 'Product', width: 230 },
        { key: 'quantity', name: 'Quantity', width: 100, cellDataType: 'number' },
        { key: 'price', name: 'Price', width: 120, cellDataType: 'number' },
        { key: 'status', name: 'Status', width: 120 },
        {
            colId: 'total',
            name: 'Total',
            width: 150,
            pinned: options.pins ? 'end' : null,
            cellDataType: 'number',
            valueGetter: ({ data }): number => data.quantity * data.price,
            formatter: ({ value, data }): string => {
                if (failFormatter && data.id === 3) throw new Error('Total formatter failed');
                return `$${Number(value).toFixed(2)}`;
            },
        },
    ];

    if (options.columnCount) {
        // Stress leaves reuse row fields, never a materialized row-by-column data matrix.
        const extra: ColumnDef<InventoryRow>[] = Array.from(
            { length: Math.max(0, options.columnCount - 7) },
            (_, index) => ({
                colId: `metric-${index + 7}`,
                name: `Metric ${index + 7}`,
                width: 80 + (index % 5) * 20,
                cellDataType: 'number',
                isFilterable: false,
                valueGetter: ({ data }): number => data.id + data.quantity * (index + 1),
            }),
        );
        definitions.push(...extra);
    }
    const labels = new Map(
        definitions.map((column) => [column.colId ?? String(column.key), column.name]),
    );

    function sync(): void {
        if (!grid) return;
        rowInput.max = String(Math.max(1, displayedRows));
        focusRow.disabled = displayedRows === 0;
        lastRow.disabled = displayedRows === 0;
        const selection = sourceStorySelection(grid.getSelectionState());
        const rowCount = selection.rowIds.length;
        const rangeCount = selection.ranges.length;
        const focus = grid.getFocusPosition();
        const columnName =
            focus && focus.kind !== 'fullWidth' && focus.kind !== 'pivotResult'
                ? (labels.get(focus.colId) ?? 'Row selection')
                : '';
        summary.textContent = `${rowCount} ${rowCount === 1 ? 'row' : 'rows'} selected | ${rangeCount} ${rangeCount === 1 ? 'range' : 'ranges'} | ${focus?.kind === 'cell' ? `Row ${focus.displayIndex + 1}, ${columnName}` : focus?.kind === 'header' ? columnName : 'No focus'}`;
    }
    function command(
        name: string,
        action: (api: GridApi<InventoryRow>) => void,
    ): HTMLButtonElement {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = name;
        button.addEventListener('click', (): void => {
            if (!grid) return;
            message.textContent = '';
            try {
                action(grid);
            } catch (error) {
                message.textContent = error instanceof Error ? error.message : 'Command failed';
            }
            sync();
        });
        toolbar.appendChild(button);
        return button;
    }

    const rowSelection: false | Readonly<RowSelectionOptions> = options.rows
        ? {
              mode: options.rows,
              retainHiddenSelection: options.retainHidden ?? false,
              showCheckbox: options.checkboxes !== undefined,
              ...(options.checkboxes === 'embedded'
                  ? { checkboxPlacement: 'column', checkboxColId: 'product' }
                  : options.checkboxes
                    ? { checkboxPlacement: 'selectionColumn', checkboxPinned: options.checkboxes }
                    : {}),
          }
        : false;
    const identity: RowIdentityStrategy<InventoryRow> =
        options.identity === 'key'
            ? { rowKey: 'id' }
            : options.identity === 'composite'
              ? { rowKey: ['tenant', 'id'] }
              : options.identity === 'index' || options.identity === 'uuid'
                ? { generateRowId: options.identity }
                : { getRowId: (row): string => String(row.id) };
    const common = {
        container: host,
        ariaLabel: 'Inventory',
        columnDefs: definitions,
        defaultColDef: { isSortable: true, isFilterable: true, isResizable: true },
        direction: options.direction,
        rowHeight: options.rowHeight,
        initialState: options.pagination
            ? { version: 1 as const, pagination: { enabled: true, page: 0, pageSize: 25 } }
            : undefined,
        columnGroups: options.groups
            ? [
                  { groupId: 'identity', name: 'Identity', children: ['id', 'tenant', 'product'] },
                  {
                      groupId: 'inventory',
                      name: 'Inventory',
                      children: [
                          'quantity',
                          { groupId: 'valuation', name: 'Valuation', children: ['price', 'total'] },
                          'status',
                      ],
                  },
              ]
            : undefined,
        onSelectionChanged: (): void => sync(),
        onFocusChanged: (): void => sync(),
        onStateChanged: (): void => sync(),
        onModelUpdated: (event: { readonly rowCount: number }): void => {
            displayedRows = event.rowCount;
            sync();
        },
        onError: (event: { readonly message: string }): void => {
            message.textContent = event.message;
        },
    };
    const interaction =
        rowSelection !== false || options.ranges
            ? {
                  ...common,
                  ...identity,
                  rowSelection,
                  cellSelection: options.ranges ? { mode: 'range' as const } : (false as const),
              }
            : { ...common, rowSelection: false as const, cellSelection: false as const };
    grid = options.lazy
        ? createStoryGrid<InventoryRow>({
              ...interaction,
              rowSource: {
                  getRowCount: (): number => sourceCount,
                  getRow: (index): InventoryRow | undefined =>
                      unavailable ? undefined : inventoryRow(index),
                  getRowIndexById: (id): number | undefined => {
                      if (!/^[1-9]\d*$/.test(id)) return undefined;
                      const index = Number(id) - 1;
                      return Number.isSafeInteger(index) && index < sourceCount ? index : undefined;
                  },
              },
          })
        : createStoryGrid<InventoryRow>({ ...interaction, rowData: rows });
    saved = grid.getState();

    const rowLabel = document.createElement('label');
    rowLabel.className = 'next-grid-story-control';
    const caption = document.createElement('span');
    caption.textContent = 'Row';
    const rowInput = document.createElement('input');
    rowInput.type = 'number';
    rowInput.min = '1';
    rowInput.max = String(Math.max(1, displayedRows));
    rowInput.step = '1';
    rowInput.value = '1';
    rowLabel.append(caption, rowInput);
    toolbar.appendChild(rowLabel);
    const focusRow = command('Focus row', (api): void => {
        api.setFocusedCell({ row: { displayIndex: Number(rowInput.value) - 1 }, colId: 'product' });
    });
    const lastRow = command('Last row', (api): void => {
        api.setFocusedCell({
            row: { displayIndex: displayedRows - 1 },
            colId: 'total',
        });
    });
    if (rowSelection !== false || options.ranges) {
        command('Clear selection', (api): void => api.clearSelection());
        command('Save state', (api): void => {
            saved = api.getState();
        });
        command('Restore state', (api): void => {
            if (saved) api.applyState(saved);
        });
    }
    command('Refresh rows', (api): void => api.refreshRows());
    if (!options.lazy) {
        command('Reverse rows', (api): void => {
            const next = [...rows].reverse();
            api.setRowData(next);
            rows = next;
        });
        command('No matches', (api): void => api.setQuickFilter('not-present-in-inventory'));
        command('Clear filters', (api): void =>
            api.applyState({ version: 1, filters: {}, quickFilter: '' }),
        );
        command('Load rows', (api): void => {
            const next = Array.from({ length: sourceCount }, (_, index) => inventoryRow(index));
            api.setRowData(next);
            rows = next;
        });
        if (rowSelection !== false || options.ranges) {
            const duplicate = command('Duplicate IDs', (api): void => {
                const first = inventoryRow(0);
                api.setRowData([first, { ...inventoryRow(1), id: first.id, tenant: first.tenant }]);
            });
            duplicate.disabled = options.identity === 'index' || options.identity === 'uuid';
        }
    } else if (options.unavailable) {
        command('Load rows', (api): void => {
            unavailable = false;
            api.refreshRows();
        });
    }
    command('Fail formatter', (api): void => {
        failFormatter = true;
        api.refreshRows();
    });
    command('Recover formatter', (api): void => {
        failFormatter = false;
        api.refreshRows();
    });
    if (options.pins) {
        const narrowLabel = document.createElement('label');
        narrowLabel.className = 'next-grid-story-toggle';
        const narrow = document.createElement('input');
        narrow.type = 'checkbox';
        narrow.checked = options.narrow ?? false;
        host.style.maxWidth = narrow.checked ? '180px' : '';
        narrow.addEventListener('change', (): void => {
            host.style.maxWidth = narrow.checked ? '180px' : '';
        });
        narrowLabel.append(narrow, document.createTextNode('Narrow host'));
        toolbar.appendChild(narrowLabel);
    }
    toolbar.append(summary, message);
    sync();
    return wrapper;
}

export const KeyboardNavigation: Story = { render: () => renderInteraction() };
export const SingleRows: Story = {
    render: () => renderInteraction({ rows: 'single', checkboxes: 'embedded' }),
};
export const MultipleRows: Story = {
    render: () => renderInteraction({ rows: 'multiple', checkboxes: 'embedded' }),
};
export const PinnedCheckboxes: Story = {
    render: () => renderInteraction({ rows: 'multiple', checkboxes: 'start', pins: true }),
};
export const EndCheckboxes: Story = {
    render: () => renderInteraction({ rows: 'multiple', checkboxes: 'end', pins: true }),
};
export const CellRanges: Story = { render: () => renderInteraction({ ranges: true }) };
export const PinnedGroupedRtl: Story = {
    render: () =>
        renderInteraction({
            rows: 'multiple',
            ranges: true,
            checkboxes: 'end',
            groups: true,
            pins: true,
            direction: 'rtl',
        }),
};
export const KeyIdentity: Story = {
    render: () =>
        renderInteraction({
            rows: 'multiple',
            ranges: true,
            checkboxes: 'embedded',
            identity: 'key',
        }),
};
export const CompositeIdentity: Story = {
    render: () =>
        renderInteraction({
            rows: 'multiple',
            ranges: true,
            checkboxes: 'embedded',
            identity: 'composite',
        }),
};
export const GeneratedIndex: Story = {
    render: () =>
        renderInteraction({
            rows: 'multiple',
            ranges: true,
            checkboxes: 'start',
            identity: 'index',
        }),
};
export const GeneratedUuid: Story = {
    render: () =>
        renderInteraction({
            rows: 'multiple',
            ranges: true,
            checkboxes: 'start',
            identity: 'uuid',
        }),
};
export const StateRestore: Story = {
    render: () =>
        renderInteraction({ rows: 'multiple', ranges: true, checkboxes: 'embedded', pins: true }),
};
export const DuplicateDiagnostics: Story = {
    render: () => renderInteraction({ rows: 'multiple', checkboxes: 'embedded' }),
};
export const RetainedHiddenRows: Story = {
    render: () =>
        renderInteraction({
            rows: 'multiple',
            checkboxes: 'embedded',
            retainHidden: true,
            pagination: true,
        }),
};
export const PagedRows: Story = {
    render: () => renderInteraction({ rows: 'multiple', checkboxes: 'embedded', pagination: true }),
};
export const DirectLazy: Story = {
    render: () =>
        renderInteraction({
            lazy: true,
            rows: 'multiple',
            ranges: true,
            checkboxes: 'start',
            pins: true,
        }),
};
export const UnavailableRows: Story = {
    render: () =>
        renderInteraction({
            lazy: true,
            unavailable: true,
            rows: 'multiple',
            ranges: true,
            checkboxes: 'start',
            pins: true,
        }),
};
export const EmptyAndErrors: Story = {
    render: () =>
        renderInteraction({ empty: true, rows: 'multiple', ranges: true, checkboxes: 'embedded' }),
};
export const ZeroCenterRecovery: Story = {
    render: () =>
        renderInteraction({
            rows: 'multiple',
            ranges: true,
            checkboxes: 'start',
            pins: true,
            narrow: true,
        }),
};
export const ClientStress: Story = {
    name: 'Client Stress (100k rows x 1000 columns)',
    render: () =>
        renderInteraction({
            rowCount: 100_000,
            columnCount: 1000,
            rows: 'multiple',
            ranges: true,
            checkboxes: 'start',
            pins: true,
            groups: true,
        }),
};
export const DirectStress: Story = {
    name: 'Direct Stress (1M rows x 1000 columns)',
    render: () =>
        renderInteraction({
            lazy: true,
            columnCount: 1000,
            rowHeight: 47.5,
            rows: 'multiple',
            ranges: true,
            checkboxes: 'start',
            pins: true,
            groups: true,
            direction: 'rtl',
        }),
};
