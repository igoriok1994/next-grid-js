import type { Meta, StoryObj } from '@storybook/html-vite';
import { createStoryGrid } from './lifecycle';
import { Grid } from '../src';

export default { title: 'Grid/Advanced Layout' } satisfies Meta;

export const NestedDetailGrid: StoryObj = {
    render: (): HTMLElement => {
        const wrapper = document.createElement('div');
        const expand = document.createElement('button');
        expand.type = 'button';
        expand.textContent = 'Expand shipment 1';
        const collapse = document.createElement('button');
        collapse.type = 'button';
        collapse.textContent = 'Collapse';
        const host = document.createElement('div');
        host.style.cssText = 'width:960px;max-width:100%;height:540px;margin-top:12px';
        wrapper.append(expand, collapse, host);
        const rows = Array.from({ length: 100 }, (_, index) => ({
            id: index + 1,
            shipment: `Shipment ${index + 1}`,
        }));
        const parent = createStoryGrid({
            container: host,
            rowData: rows,
            getRowId: (row): string => String(row.id),
            columnDefs: [
                { key: 'id', width: 90, pinned: 'start' },
                { key: 'shipment', width: 700 },
            ],
            detail: {
                isMaster: (): boolean => true,
                estimatedHeight: 220,
                measureHeight: false,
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
        const tools = document.createElement('div');
        tools.style.cssText = 'display:flex;gap:8px;margin-bottom:12px';
        const host = document.createElement('div');
        host.style.cssText = 'width:960px;max-width:100%;height:540px';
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
                { key: 'product', width: 620, isSortable: true },
                { key: 'region', width: 160, pinned: 'end' },
            ],
            detail: {
                isMaster: (): boolean => true,
                estimatedHeight: 180,
                measureHeight: false,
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
                    element.style.cssText = 'padding:20px';
                    const heading = document.createElement('strong');
                    heading.textContent = `${data.product}: shipment items`;
                    const list = document.createElement('ul');
                    for (const item of ['Packaging', 'Customs documents', 'Delivery receipt']) {
                        const li = document.createElement('li');
                        li.textContent = item;
                        list.append(li);
                    }
                    element.append(heading, list);
                    return {
                        element,
                        destroy: (): void => {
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
    render: (): HTMLElement => {
        const host = document.createElement('div');
        host.style.cssText = 'width:960px;max-width:100%;height:540px';
        const rows = Array.from({ length: 300 }, (_, index) => ({
            id: index + 1,
            product: `Shipment ${index + 1}`,
            status: index % 7 === 0 ? 'Review' : 'Ready',
        }));
        createStoryGrid({
            container: host,
            rowData: rows,
            getRowId: (row): string => String(row.id),
            columnDefs: [
                { key: 'id', width: 90, pinned: 'start', isSortable: true },
                { key: 'product', width: 1400, isSortable: true },
                { key: 'status', width: 130, pinned: 'end' },
            ],
            getFullWidth: ({ data }): boolean => data.status === 'Review',
            fullWidthHeight: { estimatedHeight: 112, measureHeight: false },
            fullWidthRenderer: ({ data, document }) => {
                const element = document.createElement('section');
                element.style.cssText =
                    'display:flex;align-items:center;gap:20px;padding:20px;box-sizing:border-box;min-height:100%';
                const title = document.createElement('strong');
                title.textContent = `${data.product}: delivery exception`;
                const button = document.createElement('button');
                button.type = 'button';
                button.textContent = 'Mark reviewed';
                button.addEventListener('click', () => {
                    button.textContent = 'Reviewed';
                    button.disabled = true;
                });
                element.append(title, button);
                return {
                    element,
                    destroy: (): void => {
                        element.replaceChildren();
                    },
                };
            },
        });
        return host;
    },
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
