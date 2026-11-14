import { createStoryGrid } from './lifecycle';
import type { PinnedRow, CellRendererInstance, PinnedCellRendererParams } from '../src';

interface Shipment {
    id: string;
    shipment: string;
    region: string;
    amount: number;
}

export function renderPinnedRows(totals: boolean): HTMLElement {
    const wrapper = document.createElement('div');
    wrapper.className = 'next-grid-story';
    const toolbar = document.createElement('div');
    toolbar.className = 'next-grid-story-toolbar';
    const host = document.createElement('div');
    host.style.cssText = 'width:100%;height:100%;min-height:0';
    const status = document.createElement('output');
    status.setAttribute('aria-label', 'Pinned row status');
    const rows = Array.from(
        { length: 300 },
        (_, index): Shipment => ({
            id: String(index + 1),
            shipment: `Shipment ${index + 1}`,
            region: index % 2 ? 'South' : 'North',
            amount: (index + 1) * 12.5,
        }),
    );
    const pins = (region: 'top' | 'bottom'): readonly PinnedRow<Shipment>[] => [
        {
            id: 'summary',
            data: {
                id: region === 'top' ? 'Queue' : 'Review',
                shipment: region === 'top' ? 'Priority dispatch' : 'Awaiting dispatch approval',
                region: 'Operations',
                amount: 1250,
            },
        },
    ];
    wrapper.append(toolbar, host);
    const grid = createStoryGrid<Shipment>({
        container: host,
        ariaLabel: totals ? 'Pinned totals' : 'Pinned rows and recovery',
        rowData: rows,
        getRowId: (row): string => row.id,
        rowSelection: { mode: 'multiple', showCheckbox: true, checkboxColId: 'shipment' },
        cellSelection: { mode: 'range' },
        clipboard: {},
        columnDefs: [
            { key: 'id', name: 'ID', width: 100, pinned: 'start' },
            {
                key: 'shipment',
                name: 'Shipment',
                width: 560,
                isFilterable: true,
                pinnedCellRenderer: ({
                    document,
                    formattedValue,
                }): CellRendererInstance<Shipment, PinnedCellRendererParams<Shipment>> => {
                    const element = document.createElement('button');
                    element.type = 'button';
                    element.textContent = formattedValue;
                    element.setAttribute('aria-pressed', 'false');
                    const toggle = (): void =>
                        element.setAttribute(
                            'aria-pressed',
                            String(element.getAttribute('aria-pressed') !== 'true'),
                        );
                    element.addEventListener('click', toggle);
                    return {
                        element,
                        update: (next): boolean => {
                            element.textContent = next.formattedValue;
                            return true;
                        },
                        destroy: (): void => element.removeEventListener('click', toggle),
                    };
                },
            },
            { key: 'region', name: 'Region', width: 160, isFilterable: true },
            {
                key: 'amount',
                name: 'Amount',
                width: 150,
                pinned: 'end',
                formatter: ({ value }): string =>
                    typeof value === 'number' ? `$${value.toFixed(2)}` : '',
            },
        ],
        ...(totals
            ? {
                  rowGrouping: { columns: ['region'] },
                  defaultExpandedDepth: 'all',
                  valueColumns: [{ colId: 'amount', aggFunc: 'sum' }],
                  groupTotals: true,
                  grandTotal: true,
                  pinnedTotals: { group: 'bottom', grand: 'bottom', placement: 'copy' },
              }
            : { pinnedRows: { top: pins('top'), bottom: pins('bottom') } }),
        variableRowHeights: {
            getHeight: (params): number =>
                params.kind === 'pinned' ? (params.address.region === 'top' ? 31.5 : 47.5) : 26,
        },
        onPinnedRowsChanged: ({ pinnedRows }): void => {
            status.textContent = `${pinnedRows.top.length} top | ${pinnedRows.bottom.length} bottom`;
        },
    });
    const command = (name: string, run: () => void): void => {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = name;
        button.addEventListener('click', run);
        toolbar.append(button);
    };
    command('Clear pins', () => grid.clearPinnedRows());
    command('Restore pins', () => {
        if (totals) grid.setPinnedTotals({ group: 'bottom', grand: 'bottom', placement: 'copy' });
        else {
            grid.setPinnedRows('top', pins('top'));
            grid.setPinnedRows('bottom', pins('bottom'));
        }
    });
    if (totals) {
        command('Move totals', () =>
            grid.setPinnedTotals({ group: 'bottom', grand: 'bottom', placement: 'move' }),
        );
        command('Copy totals', () =>
            grid.setPinnedTotals({ group: 'bottom', grand: 'bottom', placement: 'copy' }),
        );
        command('Collapse all', () => {
            grid.collapseAllGroups();
        });
        command('Expand all', () => {
            grid.expandAllGroups();
        });
        const search = document.createElement('input');
        search.type = 'search';
        search.setAttribute('aria-label', 'Search shipments');
        search.addEventListener('input', () => grid.setQuickFilter(search.value));
        toolbar.append(search);
    } else {
        command('Copy pinned amount', () => {
            if (
                grid.setFocusedRegionCell(
                    { kind: 'pinned', region: 'bottom', id: 'summary' },
                    'amount',
                )
            )
                status.textContent = grid.getClipboardText() ?? '';
        });
        command('Focus pinned shipment', () => {
            grid.setFocusedRegionCell(
                { kind: 'pinned', region: 'bottom', id: 'summary' },
                'shipment',
            );
        });
        command('Reset heights', () => grid.resetRowHeights());
        const label = document.createElement('label'),
            narrow = document.createElement('input');
        narrow.type = 'checkbox';
        label.append(narrow, 'Narrow host');
        narrow.addEventListener('change', () => {
            host.style.width = narrow.checked ? '190px' : '100%';
            host.style.height = narrow.checked ? '145px' : '100%';
        });
        toolbar.append(label);
    }
    toolbar.append(status);
    return wrapper;
}
