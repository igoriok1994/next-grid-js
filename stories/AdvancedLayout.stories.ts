import type { Meta, StoryObj } from '@storybook/html-vite';
import { createStoryGrid } from './lifecycle';
import { Grid } from '../src';
import type { CellSpan } from '../src';
import { renderFullWidthStory } from './fullWidth';
import { renderPinnedRows } from './pinnedRows';

export default { title: 'Grid/Advanced Layout' } satisfies Meta;

export const PinnedRowsAndRecovery: StoryObj = { render: () => renderPinnedRows(false) };
export const PinnedTotals: StoryObj = { render: () => renderPinnedRows(true) };

export const ColumnSpans: StoryObj = { render: () => renderColumnSpans(false) };
export const ColumnSpanInteractions: StoryObj = { render: () => renderColumnSpans(true) };

function renderColumnSpans(interactive: boolean): HTMLElement {
    const wrapper = document.createElement('div');
    wrapper.className = 'next-grid-story';
    const toolbar = document.createElement('div');
    toolbar.className = 'next-grid-story-toolbar';
    const status = document.createElement('output');
    const host = document.createElement('div');
    host.style.cssText = 'width:100%;height:100%;min-height:0';
    wrapper.append(toolbar, host);
    const columns = ['dispatch', 'packing', 'carrier', 'route', 'arrival', 'notes'] as const;
    const rows = Array.from({ length: 100 }, (_, index) => ({
        id: String(index + 1),
        dispatch:
            index === 0 ? 'Confirm loading window with the dispatch team' : `Shipment ${index + 1}`,
        packing: 'Packed',
        carrier: 'Freight',
        route: 'North',
        arrival: 'Friday',
        notes: 'Standard',
    }));
    const grid = createStoryGrid({
        container: host,
        rowData: rows,
        getRowId: (row): string => row.id,
        columnDefs: [
            { key: 'id', name: 'Shipment', width: 100, pinned: 'start' },
            ...columns.map((key) => ({ key, width: 240, isEditable: interactive })),
        ],
        cellSelection: { mode: 'range' },
        clipboard: interactive ? {} : false,
        fill: interactive ? {} : false,
    });
    const spans: readonly CellSpan[] = [0, 1].map((index): CellSpan => {
        const row = grid.getRowAddress(index)!;
        return {
            spanId: `shipment-${index + 1}`,
            anchor: { row, colId: columns[0] },
            rows: [row],
            colIds: columns,
        };
    });
    grid.setCellSpans(spans);
    const button = (label: string, action: () => void): HTMLButtonElement => {
        const element = document.createElement('button');
        element.type = 'button';
        element.textContent = label;
        element.addEventListener('click', action);
        toolbar.insertBefore(element, status);
        return element;
    };
    const cell = (
        displayIndex: number,
        colId: string,
    ): { row: { displayIndex: number }; colId: string } => ({ row: { displayIndex }, colId });
    toolbar.append(status);
    if (interactive) {
        button('Select shipment note', () => {
            grid.setCellRange(cell(0, 'packing'), cell(0, 'packing'));
        });
        button('Edit shipment note', () => {
            grid.startEditing(cell(0, 'packing'));
        });
        button('Copy selection', () => {
            status.textContent = grid.getClipboardText()?.split('\t')[0] ?? '';
        });
        button('Fill next shipment', () => {
            grid.fillCells(
                { start: cell(0, 'dispatch'), end: cell(0, 'notes') },
                { start: cell(0, 'dispatch'), end: cell(1, 'notes') },
            );
        });
        button('Try invalid span', () => {
            try {
                grid.setCellSpans([{ ...spans[0], colIds: ['dispatch', 'route'] }]);
            } catch {
                status.textContent = 'Invalid span rejected';
            }
        });
    } else {
        button('Scroll to span end', () => {
            grid.ensureCellVisible(cell(0, 'notes'), 'end');
        });
        let packingVisible = true;
        const visibility = button('Hide packing', () => {
            packingVisible = !packingVisible;
            grid.setColumnVisibility('packing', packingVisible);
            visibility.textContent = packingVisible ? 'Hide packing' : 'Restore packing';
        });
        button('Move carrier before packing', () => grid.moveColumn('carrier', 2));
        button('Restore column order', () => grid.moveColumn('carrier', 3));
    }
    return wrapper;
}

export const NestedDetailGrid: StoryObj = {
    render: (): HTMLElement => {
        const wrapper = document.createElement('div');
        wrapper.className = 'next-grid-story';
        const tools = document.createElement('div');
        tools.className = 'next-grid-story-toolbar';
        const expand = document.createElement('button');
        expand.type = 'button';
        expand.textContent = 'Expand shipment 1';
        const collapse = document.createElement('button');
        collapse.type = 'button';
        collapse.textContent = 'Collapse';
        const host = document.createElement('div');
        host.style.cssText = 'width:100%;height:100%;min-height:0';
        tools.append(expand, collapse);
        wrapper.append(tools, host);
        const rows = Array.from({ length: 100 }, (_, index) => ({
            id: index + 1,
            shipment: `Shipment ${index + 1}`,
        }));
        const parent = createStoryGrid({
            container: host,
            rowData: rows,
            getRowId: (row): string => String(row.id),
            rowSelection: { mode: 'multiple', showCheckbox: true, checkboxColId: 'shipment' },
            cellSelection: { mode: 'range' },
            columnDefs: [
                { key: 'id', width: 90, pinned: 'start' },
                { key: 'shipment', width: 700 },
            ],
            detail: {
                isMaster: (): boolean => true,
                estimatedHeight: 220,
                renderer: ({ document, data, registerChild }) => {
                    const element = document.createElement('div');
                    element.style.cssText =
                        'height:200px;width:100%;padding:12px;box-sizing:border-box';
                    const child = new Grid({
                        container: element,
                        ariaLabel: `Items for shipment ${data.id}`,
                        columnDefs: [
                            { key: 'sku', name: 'SKU', width: 130 },
                            { key: 'item', name: 'Item', width: 420 },
                            { key: 'quantity', name: 'Quantity', width: 130 },
                        ],
                        rowData: Array.from({ length: 30 }, (_, index) => ({
                            sku: `SKU-${data.id}-${index + 1}`,
                            item: `Package item ${index + 1}`,
                            quantity: (index % 5) + 1,
                        })),
                    });
                    registerChild(child);
                    return { element, destroy: (): void => {} };
                },
            },
        });
        expand.addEventListener('click', () => parent.setDetailExpanded({ rowId: '1' }, true));
        collapse.addEventListener('click', () => parent.setDetailExpanded({ rowId: '1' }, false));
        return wrapper;
    },
};

export const AsyncMasterDetail: StoryObj = {
    render: (): HTMLElement => {
        const wrapper = document.createElement('div');
        wrapper.className = 'next-grid-story';
        const tools = document.createElement('div');
        tools.className = 'next-grid-story-toolbar';
        const host = document.createElement('div');
        host.style.cssText = 'width:100%;height:100%;min-height:0';
        wrapper.append(tools, host);
        const rows = Array.from({ length: 500 }, (_, index) => ({
            id: index + 1,
            product: `Shipment ${index + 1}`,
            region: index % 2 ? 'North' : 'South',
        }));
        const grid = createStoryGrid({
            container: host,
            rowData: rows,
            getRowId: (row): string => String(row.id),
            columnDefs: [
                { key: 'id', width: 90, pinned: 'start', isSortable: true },
                { key: 'product', width: 620, isSortable: true, isEditable: true },
                { key: 'region', width: 160, pinned: 'end' },
            ],
            detail: {
                isMaster: (): boolean => true,
                estimatedHeight: 180,
                renderer: async ({
                    data,
                    document,
                    signal,
                }): Promise<import('../src').MountedRowContent<(typeof rows)[number]>> => {
                    await new Promise<void>((resolve, reject) => {
                        if (signal.aborted) {
                            reject(new Error('Cancelled'));
                            return;
                        }
                        const abort = (): void => {
                            clearTimeout(timer);
                            reject(new Error('Cancelled'));
                        };
                        const timer = setTimeout(() => {
                            signal.removeEventListener('abort', abort);
                            resolve();
                        }, 350);
                        signal.addEventListener('abort', abort, { once: true });
                    });
                    const element = document.createElement('section');
                    element.className = 'next-grid-full-width-content';
                    const heading = document.createElement('strong');
                    heading.textContent = `${data.product}: shipment items`;
                    const list = document.createElement('ul');
                    const more = document.createElement('button');
                    more.type = 'button';
                    more.textContent = 'Show tracking events';
                    const tracking = document.createElement('ol');
                    tracking.hidden = true;
                    for (const entry of [
                        'Manifest received',
                        'Package inspected',
                        'Dispatch assigned',
                        'Delivery scheduled',
                    ]) {
                        const item = document.createElement('li');
                        item.textContent = entry;
                        tracking.append(item);
                    }
                    const toggle = (): void => {
                        tracking.hidden = !tracking.hidden;
                        more.textContent = tracking.hidden
                            ? 'Show tracking events'
                            : 'Hide tracking events';
                        more.setAttribute('aria-expanded', String(!tracking.hidden));
                    };
                    more.setAttribute('aria-expanded', 'false');
                    more.addEventListener('click', toggle);
                    for (const item of ['Packaging', 'Customs documents', 'Delivery receipt']) {
                        const li = document.createElement('li');
                        li.textContent = item;
                        list.append(li);
                    }
                    element.append(heading, list, more, tracking);
                    return {
                        element,
                        destroy: (): void => {
                            more.removeEventListener('click', toggle);
                            element.replaceChildren();
                        },
                    };
                },
            },
        });
        const select = document.createElement('select');
        select.setAttribute('aria-label', 'Shipment');
        for (const row of rows.slice(0, 20)) {
            const option = document.createElement('option');
            option.value = String(row.id);
            option.textContent = row.product;
            select.append(option);
        }
        const expand = document.createElement('button');
        expand.type = 'button';
        expand.textContent = 'Expand';
        expand.addEventListener('click', () =>
            grid.setDetailExpanded({ rowId: select.value }, true),
        );
        const collapse = document.createElement('button');
        collapse.type = 'button';
        collapse.textContent = 'Collapse';
        collapse.addEventListener('click', () =>
            grid.setDetailExpanded({ rowId: select.value }, false),
        );
        tools.append(select, expand, collapse);
        return wrapper;
    },
};

export const FullWidthRows: StoryObj = {
    render: (): HTMLElement => renderFullWidthStory(),
};

export const FullWidthFixedHeight: StoryObj = {
    render: (): HTMLElement => renderFullWidthStory({ fixed: true }),
};
export const FullWidthHierarchy: StoryObj = {
    render: (): HTMLElement => renderFullWidthStory({ source: 'grouped' }),
};
export const FullWidthLazySource: StoryObj = {
    render: (): HTMLElement => renderFullWidthStory({ source: 'direct' }),
};
export const FullWidthInfiniteSource: StoryObj = {
    render: (): HTMLElement => renderFullWidthStory({ source: 'infinite' }),
};
export const FullWidthRtl: StoryObj = {
    render: (): HTMLElement => renderFullWidthStory({ direction: 'rtl' }),
};

export const VariableHeights: StoryObj = {
    render: (): HTMLElement => {
        const wrapper = document.createElement('div');
        const tools = document.createElement('div');
        tools.style.cssText = 'display:flex;gap:8px;margin-bottom:12px;flex-wrap:wrap';
        const host = document.createElement('div');
        host.style.cssText = 'width:960px;max-width:100%;height:540px';
        const rows = Array.from({ length: 2000 }, (_, index) => ({
            id: index + 1,
            product: `Product ${index + 1}`,
            height: 26 + (index % 4) * 26,
            status: index % 3 ? 'Ready' : 'Review',
        }));
        wrapper.append(tools, host);
        const grid = createStoryGrid({
            container: host,
            rowData: rows,
            getRowId: (row) => String(row.id),
            variableRowHeights: {
                getHeight: (params) => (params.kind === 'data' ? params.data.height : undefined),
            },
            columnDefs: [
                { key: 'id', name: 'ID', width: 90, isSortable: true, pinned: 'start' },
                {
                    key: 'product',
                    name: 'Product',
                    width: 400,
                    isSortable: true,
                    isFilterable: true,
                },
                { key: 'height', name: 'Height (px)', width: 150, isSortable: true },
                { key: 'status', name: 'Status', width: 160, isFilterable: true },
            ],
        });
        const search = document.createElement('input');
        search.type = 'search';
        search.placeholder = 'Search';
        search.setAttribute('aria-label', 'Search');
        search.addEventListener('input', () => grid.setQuickFilter(search.value));
        const sort = document.createElement('button');
        sort.type = 'button';
        sort.textContent = 'Reverse ID';
        sort.addEventListener('click', () =>
            grid.setSortModel([{ colId: 'id', direction: 'desc' }]),
        );
        const reset = document.createElement('button');
        reset.type = 'button';
        reset.textContent = 'Reset';
        reset.addEventListener('click', () => {
            search.value = '';
            grid.setQuickFilter('');
            grid.setSortModel([]);
        });
        tools.append(search, sort, reset);
        return wrapper;
    },
};
