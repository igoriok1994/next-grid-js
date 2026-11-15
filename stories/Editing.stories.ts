import type { Meta, StoryObj } from '@storybook/html-vite';
import type {
    CellEditorInstance,
    CellEditorParams,
    CellMutationResult,
    CellRendererInstance,
    CellRendererParams,
    ColumnDef,
    GridApi,
    GridOptions,
} from '../src';
import { createStoryGrid, sourceStorySelection } from './lifecycle';

interface InventoryRow {
    id: string;
    product: string;
    quantity: number;
    price: number;
    available: boolean | null;
    status: string | null;
    note: string | null;
    received: Date | null;
    updated: Date | null;
}
type Mode = 'validated' | 'editors' | 'bulk' | 'transactions' | 'direct' | 'renderers';
const meta: Meta = { title: 'Grid/Editing' };
export default meta;
type Story = StoryObj;

function inventoryRow(index: number): InventoryRow {
    return {
        id: String(index + 1),
        product: `Product ${index + 1}`,
        quantity: 1 + (index % 20),
        price: 2.5 + (index % 20) / 10,
        available: index % 3 === 0,
        status: index % 5 === 4 ? 'Hold' : 'Ready',
        note: index % 2 === 0 ? 'Inspect packaging' : null,
        received: new Date(Date.UTC(2026, 9, 1 + (index % 28))),
        updated: new Date(Date.UTC(2026, 9, 17, 12, index % 60)),
    };
}

function renderEditing(mode: Mode, direction: 'ltr' | 'rtl' = 'ltr'): HTMLElement {
    const shell = document.createElement('div');
    shell.className = 'next-grid-story next-grid-editing-story';
    const toolbar = document.createElement('div');
    toolbar.className = 'next-grid-story-toolbar';
    const host = document.createElement('div');
    host.className = 'next-grid-story-host';
    const detail = document.createElement('div');
    detail.className = 'next-grid-editing-detail';
    const summary = document.createElement('span');
    summary.className = 'next-grid-story-status next-grid-editing-summary';
    const resources = document.createElement('span');
    resources.className = 'next-grid-editing-resources';
    const message = document.createElement('span');
    message.className = 'next-grid-editing-message';
    message.setAttribute('role', 'status');
    const after = document.createElement('button');
    after.className = 'next-grid-story-after';
    after.type = 'button';
    after.textContent = 'After grid';
    detail.append(resources, message, after);
    shell.append(toolbar, host, detail);

    let grid: GridApi<InventoryRow> | null = null;
    let displayedRows = mode === 'direct' ? 1_000_000 : 100;
    let editorSessions = 0;
    let disposedEditors = 0;
    let activeRenderers = 0;
    let disposedRenderers = 0;
    let nextId = 101;
    let acceptRequests = true;
    let target: 'quantity' | 'note' = 'quantity';
    let multipleRangesInput: HTMLInputElement | null = null;
    const overrides = new Map<string, InventoryRow>();
    const buttons = new Map<string, HTMLButtonElement>();
    const queuedDemoIds = new Set(['1', '2']);
    const isMounted = (): boolean =>
        host.isConnected && host.querySelector('.grid-container') !== null;
    const syncResources = (): void => {
        resources.textContent = `${editorSessions} editors active | ${disposedEditors} editors disposed | ${activeRenderers} renderers active | ${disposedRenderers} renderers disposed`;
    };
    const sync = (): void => {
        syncResources();
        if (!grid) return;
        const history = grid.getHistoryState();
        const selection = sourceStorySelection(grid.getSelectionState());
        if (multipleRangesInput) multipleRangesInput.checked = selection.ranges.length > 1;
        summary.textContent = `${displayedRows} rows | ${history.undoCount} undo | ${history.redoCount} redo | ${selection.ranges.length} ranges`;
        const undo = buttons.get('Undo');
        const redo = buttons.get('Redo');
        const remove = buttons.get('Remove selected');
        const queue = buttons.get('Queue updates');
        if (undo) undo.disabled = !grid.canUndo();
        if (redo) redo.disabled = !grid.canRedo();
        if (remove) remove.disabled = selection.rowIds.length === 0;
        if (queue) {
            queue.disabled = !queuedDemoIds.has('1') || !queuedDemoIds.has('2');
            queue.title = queue.disabled
                ? 'Rows 1 and 2 are required for this batch'
                : 'Queue updates for rows 1 and 2';
        }
    };
    const fail = (error: unknown): void => {
        message.textContent = error instanceof Error ? error.message : String(error);
    };
    const mutation = (result: Readonly<CellMutationResult> | null): void => {
        message.textContent =
            result === null ? 'No target' : 'message' in result ? result.message : result.status;
    };
    const command = (
        name: string,
        action: () => void | Promise<void>,
        symbol?: string,
    ): HTMLButtonElement => {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = symbol ?? name;
        button.setAttribute('aria-label', name);
        button.title = name;
        if (symbol) button.className = 'next-grid-editing-icon';
        button.addEventListener('click', (): void => {
            message.textContent = '';
            try {
                const pending = action();
                if (pending)
                    void pending.then(
                        (): void => {
                            if (isMounted()) sync();
                        },
                        (error: unknown): void => {
                            if (isMounted()) fail(error);
                        },
                    );
                sync();
            } catch (error) {
                fail(error);
            }
        });
        buttons.set(name, button);
        toolbar.appendChild(button);
        return button;
    };
    const toggle = (
        name: string,
        initial: boolean,
        action: (checked: boolean) => void,
    ): HTMLInputElement => {
        const label = document.createElement('label');
        label.className = 'next-grid-story-toggle';
        const input = document.createElement('input');
        input.type = 'checkbox';
        input.checked = initial;
        input.addEventListener('change', (): void => {
            try {
                action(input.checked);
                sync();
            } catch (error) {
                input.checked = !input.checked;
                fail(error);
            }
        });
        label.append(input, document.createTextNode(name));
        toolbar.appendChild(label);
        return input;
    };

    const statusEditor = (params: Readonly<CellEditorParams<InventoryRow>>): CellEditorInstance => {
        const select = params.document.createElement('select');
        for (const value of ['', 'Ready', 'Hold', 'Review']) {
            const option = params.document.createElement('option');
            option.value = value;
            option.textContent = value || 'None';
            select.appendChild(option);
        }
        select.value = typeof params.value === 'string' ? params.value : '';
        const onChange = (): void => {
            message.textContent = select.value || 'None';
        };
        select.addEventListener('change', onChange);
        return {
            element: select,
            getValue: (): string | null => select.value || null,
            destroy: (): void => {
                select.removeEventListener('change', onChange);
                disposedEditors++;
                syncResources();
            },
        };
    };
    const stockRenderer = (
        params: Readonly<CellRendererParams<InventoryRow>>,
    ): CellRendererInstance<InventoryRow> => {
        const { api, rowId, colId } = params;
        const input = params.document.createElement('input');
        input.type = 'checkbox';
        input.className = 'next-grid-stock-control';
        input.setAttribute('aria-label', `In stock: ${params.data.product}`);
        let current = params.value;
        const paint = (value: unknown): void => {
            input.checked = value === true;
            input.indeterminate = value === null;
        };
        paint(current);
        const change = (): void => {
            try {
                const result = api.applyCellChanges([
                    { cell: { row: { rowId }, colId }, newValue: input.checked },
                ]);
                mutation(result);
                if (result.status !== 'applied' && result.status !== 'unchanged') paint(current);
            } catch (error) {
                paint(current);
                fail(error);
            }
        };
        input.addEventListener('change', change);
        activeRenderers++;
        syncResources();
        return {
            element: input,
            update: (next): boolean => {
                current = next.value;
                paint(current);
                input.setAttribute('aria-label', `In stock: ${next.data.product}`);
                return true;
            },
            destroy: (): void => {
                input.removeEventListener('change', change);
                activeRenderers--;
                disposedRenderers++;
                syncResources();
            },
        };
    };
    const columns: ColumnDef<InventoryRow>[] = [
        { key: 'id', name: 'ID', width: 80, pinned: 'start' },
        {
            key: 'product',
            name: 'Product',
            width: 210,
            isEditable: true,
            cellDataType: 'text',
            valueValidator: ({ newValue }): string | null =>
                typeof newValue === 'string' && newValue.trim() ? null : 'Product is required',
            ...(mode === 'editors'
                ? {
                      editor: (value: unknown): HTMLTextAreaElement => {
                          const element = document.createElement('textarea');
                          element.value = typeof value === 'string' ? value : '';
                          return element;
                      },
                  }
                : {}),
        },
        {
            key: 'quantity',
            name: 'Quantity',
            width: 100,
            isEditable: true,
            cellDataType: 'number',
            valueValidator: ({ newValue }): string | null =>
                typeof newValue === 'number' &&
                Number.isSafeInteger(newValue) &&
                newValue >= 0 &&
                newValue <= 10_000
                    ? null
                    : 'Quantity must be an integer from 0 to 10000',
        },
        {
            key: 'price',
            name: 'Price',
            width: 100,
            cellDataType: 'number',
            valueParser: ({ newValue }): unknown => {
                if (typeof newValue !== 'string' || newValue === '')
                    return newValue === '' ? null : newValue;
                const text = newValue.trim().replace(/^\$/, '');
                return text.trim() ? Number(text) : Number.NaN;
            },
            isEditable: ({ data }): boolean => data.status !== 'Hold',
            formatter: ({ value }): string =>
                value === null ? '' : `$${Number(value).toFixed(2)}`,
            valueValidator: ({ newValue }): string | null =>
                typeof newValue === 'number' && Number.isFinite(newValue) && newValue >= 0
                    ? null
                    : 'Price must be nonnegative',
        },
        {
            key: 'available',
            name: 'Stock',
            width: 90,
            isEditable: true,
            cellDataType: 'boolean',
            ...(mode === 'renderers' ? { cellRenderer: stockRenderer } : {}),
        },
        {
            key: 'status',
            name: 'Status',
            width: 110,
            isEditable: true,
            cellDataType: 'text',
            valueValidator: ({ newValue }): string | null =>
                newValue === null || ['Ready', 'Hold', 'Review'].includes(String(newValue))
                    ? null
                    : 'Choose Ready, Hold or Review',
            ...(mode === 'editors' ? { cellEditor: statusEditor } : {}),
        },
        { key: 'note', name: 'Note', width: 200, isEditable: true, cellDataType: 'text' },
        { key: 'received', name: 'Received', width: 140, isEditable: true, cellDataType: 'date' },
        { key: 'updated', name: 'Updated', width: 200, isEditable: true, cellDataType: 'dateTime' },
        {
            colId: 'total',
            name: 'Total',
            width: 120,
            pinned: 'end',
            cellDataType: 'number',
            isEditable: ({ data }): boolean => data.quantity > 0 && data.status !== 'Hold',
            valueGetter: ({ data }): number => data.quantity * data.price,
            formatter: ({ value }): string => `$${Number(value).toFixed(2)}`,
            valueValidator: ({ newValue }): string | null =>
                typeof newValue === 'number' && Number.isFinite(newValue) && newValue >= 0
                    ? null
                    : 'Total must be nonnegative',
            valueEquals: ({ oldValue, newValue }): boolean =>
                typeof oldValue === 'number' &&
                typeof newValue === 'number' &&
                Math.abs(oldValue - newValue) < 1e-9,
            valueSetter: ({ data, newValue }): InventoryRow => ({
                ...data,
                price: Number(newValue) / data.quantity,
            }),
        },
    ];
    const common = {
        container: host,
        columnDefs: columns,
        direction,
        rowHeight: 34,
        ariaLabel: 'Editable inventory',
        defaultColDef: { isSortable: true, isResizable: true, isFilterable: true },
        getRowId: (row: InventoryRow): string => row.id,
        rowSelection: { mode: 'multiple' as const, showCheckbox: true, checkboxColId: 'product' },
        cellSelection: { mode: 'range' as const },
        history: {},
        clipboard: {},
        fill: {},
        onModelUpdated: (event): void => {
            displayedRows = event.rowCount;
            sync();
        },
        onSelectionChanged: (): void => sync(),
        onError: (event): void => {
            message.textContent = event.message;
        },
    } satisfies Partial<GridOptions<InventoryRow>>;
    const options: GridOptions<InventoryRow> =
        mode === 'direct'
            ? {
                  ...common,
                  rowSource: {
                      getRowCount: (): number => 1_000_000,
                      getRow: (index): InventoryRow =>
                          overrides.get(String(index + 1)) ?? inventoryRow(index),
                      getRowIndexById: (id): number | undefined =>
                          /^[1-9]\d*$/.test(id) && Number(id) <= 1_000_000
                              ? Number(id) - 1
                              : undefined,
                  },
              }
            : {
                  ...common,
                  rowData: Array.from({ length: 100 }, (_, index) => inventoryRow(index)),
              };
    grid = createStoryGrid(options);
    const api = grid;
    if (mode === 'transactions')
        api.addEventListener('rowDataChanged', ({ transaction }): void => {
            for (const row of transaction.removed) queuedDemoIds.delete(row.rowId);
            for (const row of transaction.updated) queuedDemoIds.delete(row.previousRowId);
            for (const row of [...transaction.added, ...transaction.updated])
                if (row.rowId === '1' || row.rowId === '2') queuedDemoIds.add(row.rowId);
            sync();
        });
    api.addEventListener('historyChanged', sync);
    api.addEventListener('editSessionChanged', (event): void => {
        editorSessions = event.session ? 1 : 0;
        syncResources();
    });
    if (mode === 'direct')
        api.addEventListener('cellEditRequest', (event): void => {
            const changes = event.changes;
            const accepted = acceptRequests;
            queueMicrotask((): void => {
                if (!isMounted()) return;
                try {
                    if (!accepted) {
                        message.textContent = `Declined request ${event.requestId}`;
                        return;
                    }
                    const candidates = new Map<string, InventoryRow>();
                    for (const change of changes) {
                        const row =
                            candidates.get(change.rowId) ??
                            overrides.get(change.rowId) ??
                            inventoryRow(change.sourceIndex);
                        candidates.set(
                            change.rowId,
                            change.colId === 'total'
                                ? { ...row, price: Number(change.newValue) / row.quantity }
                                : { ...row, [change.colId]: change.newValue },
                        );
                    }
                    for (const [id, row] of candidates) overrides.set(id, row);
                    api.refreshRows();
                    message.textContent = `Accepted request ${event.requestId}`;
                } catch (error) {
                    fail(error);
                }
            });
        });

    command(
        'Undo',
        (): void => {
            api.undo();
        },
        '\u21b6',
    );
    command(
        'Redo',
        (): void => {
            api.redo();
        },
        '\u21b7',
    );
    command('Reset data', (): void => {
        if (mode === 'direct') {
            overrides.clear();
            api.refreshRows();
        } else {
            api.setRowData(Array.from({ length: 100 }, (_, index) => inventoryRow(index)));
            queuedDemoIds.add('1');
            queuedDemoIds.add('2');
        }
        nextId = 101;
    });
    if (mode !== 'direct') {
        const label = document.createElement('label');
        label.className = 'next-grid-story-control';
        const caption = document.createElement('span');
        caption.textContent = 'Search';
        const search = document.createElement('input');
        search.type = 'search';
        search.setAttribute('aria-label', 'Search inventory');
        search.addEventListener('input', (): void => {
            try {
                api.setQuickFilter(search.value);
            } catch (error) {
                fail(error);
            }
        });
        label.append(caption, search);
        toolbar.appendChild(label);
    }
    if (mode === 'editors')
        toggle('Status column', true, (visible): void =>
            api.setColumnVisibility('status', visible),
        );
    if (mode === 'renderers')
        toggle('Stock column', true, (visible): void =>
            api.setColumnVisibility('available', visible),
        );
    if (mode === 'direct')
        toggle('Accept requests', true, (value): void => {
            acceptRequests = value;
        });
    if (mode === 'transactions') {
        command('Add row', (): void => {
            const row = inventoryRow(nextId - 1);
            api.applyRowTransaction({ add: [row] });
            nextId++;
        });
        command('Remove selected', (): void => {
            api.applyRowTransaction({
                remove: sourceStorySelection(api.getSelectionState()).rowIds,
            });
        });
        command('Replace selected', (): void => {
            api.applyRowTransaction({
                update: sourceStorySelection(api.getSelectionState()).rowIds.map((rowId) => ({
                    rowId,
                    data: { ...inventoryRow(Number(rowId) - 1), quantity: 10 },
                })),
            });
        });
        command('Queue updates', async (): Promise<void> => {
            const first = api.applyRowTransactionAsync({
                update: [{ rowId: '1', data: { ...inventoryRow(0), quantity: 20 } }],
            });
            const second = api.applyRowTransactionAsync({
                update: [
                    { rowId: '1', data: { ...inventoryRow(0), quantity: 25 } },
                    { rowId: '2', data: { ...inventoryRow(1), quantity: 30 } },
                ],
            });
            const results = await Promise.all([first, second]);
            message.textContent = `${results[0].status} batch ${results[0].batchId}`;
        });
        command('Flush updates', async (): Promise<void> => {
            await api.flushAsyncTransactions();
        });
    }
    if (mode === 'bulk') {
        const text = document.createElement('textarea');
        text.setAttribute('aria-label', 'TSV');
        text.spellcheck = false;
        text.value = '7\n8\n9';
        text.className = 'next-grid-editing-tsv';
        detail.prepend(text);
        const selectFirst = (): void => {
            api.setCellRange(
                { row: { displayIndex: 0 }, colId: target },
                { row: { displayIndex: 2 }, colId: target },
            );
            if (host.isConnected) api.ensureColumnVisible(target);
        };
        const label = document.createElement('label');
        label.className = 'next-grid-story-control';
        const caption = document.createElement('span');
        caption.textContent = 'Target';
        const select = document.createElement('select');
        select.setAttribute('aria-label', 'Target column');
        for (const name of ['quantity', 'note'] as const) {
            const option = document.createElement('option');
            option.value = name;
            option.textContent = name === 'quantity' ? 'Quantity' : 'Note';
            select.appendChild(option);
        }
        select.addEventListener('change', (): void => {
            target = select.value === 'note' ? 'note' : 'quantity';
            try {
                selectFirst();
            } catch (error) {
                fail(error);
            }
        });
        label.append(caption, select);
        toolbar.appendChild(label);
        command('Select first 3', selectFirst);
        multipleRangesInput = toggle('Multiple ranges', false, (multiple): void => {
            selectFirst();
            if (multiple)
                api.setCellRange(
                    { row: { displayIndex: 4 }, colId: 'price' },
                    { row: { displayIndex: 5 }, colId: 'price' },
                    true,
                );
        });
        command('Preview TSV', (): void => {
            text.value = api.getClipboardText() ?? '';
        });
        command('Copy', async (): Promise<void> => {
            const value = await api.copyToClipboard();
            if (value !== null) text.value = value;
        });
        command('Cut', async (): Promise<void> => {
            mutation(await api.cutToClipboard());
        });
        command('Paste', async (): Promise<void> => {
            mutation(await api.pasteFromClipboard());
        });
        command('Apply TSV', (): void => mutation(api.pasteFromText(text.value)));
        command('Delete values', (): void => mutation(api.deleteSelectedCells()));
        command('Fill first 3', (): void =>
            mutation(
                api.fillCells(
                    {
                        start: { row: { displayIndex: 0 }, colId: target },
                        end: { row: { displayIndex: 0 }, colId: target },
                    },
                    {
                        start: { row: { displayIndex: 0 }, colId: target },
                        end: { row: { displayIndex: 2 }, colId: target },
                    },
                ),
            ),
        );
        selectFirst();
    }
    toolbar.appendChild(summary);
    sync();
    return shell;
}

export const ValidatedInventory: Story = { render: () => renderEditing('validated') };
export const CustomEditors: Story = { render: () => renderEditing('editors') };
export const ClipboardFillHistory: Story = { render: () => renderEditing('bulk') };
export const Transactions: Story = { render: () => renderEditing('transactions') };
export const DirectRequests: Story = { render: () => renderEditing('direct') };
export const RendererLifecycle: Story = { render: () => renderEditing('renderers') };
export const RtlWorkflow: Story = { render: () => renderEditing('bulk', 'rtl') };
