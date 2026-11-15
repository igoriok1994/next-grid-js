import type { Meta, StoryObj } from '@storybook/html-vite';
import type {
    ColumnDef,
    GridApi,
    HierarchyOptions,
    HierarchyState,
    GridState,
    RemoteRowsRequest,
    RemoteRowsResult,
    RemoteHierarchyNode,
    RemoteAggregateSnapshot,
} from '../src';
import { encodeHierarchyKey } from '../src';
import { createClientDataView } from '../src/data/client/ClientDataPipeline';
import { ClientSideRowModel } from '../src/model/RowModel';
import { ColumnModel } from '../src/model/ColumnModel';
import { ValueService } from '../src/model/ValueService';
import { createStoryGrid, sourceStorySelection } from './lifecycle';

interface SalesRow {
    id: string;
    region: string;
    team: string;
    product: string;
    units: number;
    revenue: number;
    children?: readonly SalesRow[];
}
type Mode = 'group' | 'path' | 'nested';
const meta: Meta = { title: 'Grid/Hierarchy' };
export default meta;
type Story = StoryObj;

const currency = new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 0,
});
const definitions: readonly ColumnDef<SalesRow>[] = [
    { key: 'product', name: 'Product', width: 220, isEditable: true },
    { key: 'region', name: 'Region', width: 130 },
    { key: 'team', name: 'Team', width: 140 },
    { key: 'units', name: 'Units', width: 110, cellDataType: 'number', isEditable: true },
    {
        key: 'revenue',
        name: 'Revenue',
        width: 150,
        cellDataType: 'number',
        isEditable: true,
        formatter: ({ value }): string => currency.format(Number(value)),
    },
];

function salesRows(): readonly SalesRow[] {
    const regions = ['Americas', 'Europe', 'Asia Pacific'];
    const teams = ['Enterprise', 'Growth', 'Retail', 'Partners'];
    return Array.from({ length: 600 }, (_, index) => ({
        id: `sale-${index}`,
        region: regions[index % regions.length],
        team: teams[Math.floor(index / regions.length) % teams.length],
        product: `Product ${index + 1}`,
        units: 1 + (index % 25),
        revenue: 1500 + index * 37,
    }));
}

function nestedRows(): readonly SalesRow[] {
    const rows = salesRows();
    return ['Americas', 'Europe', 'Asia Pacific'].map((region) => ({
        id: `region-${region}`,
        product: region,
        region,
        team: '',
        units: 0,
        revenue: 0,
        children: ['Enterprise', 'Growth', 'Retail', 'Partners'].map((team) => ({
            id: `${region}-${team}`,
            product: team,
            region,
            team,
            units: 0,
            revenue: 0,
            children: rows.filter((row) => row.region === region && row.team === team),
        })),
    }));
}

function renderHierarchy(
    mode: Mode,
    direction: 'ltr' | 'rtl' = 'ltr',
    options: { totals?: boolean; expanded?: number | 'all' } = {},
): HTMLElement {
    const shell = document.createElement('div');
    shell.className = 'next-grid-story';
    const toolbar = document.createElement('div');
    toolbar.className = 'next-grid-story-toolbar';
    const host = document.createElement('div');
    host.className = 'next-grid-story-host';
    const status = document.createElement('span');
    status.className = 'next-grid-story-status';
    status.setAttribute('role', 'status');
    shell.append(toolbar, host);
    const hierarchy: Readonly<HierarchyOptions<SalesRow>> = {
        ...(mode === 'group'
            ? {
                  rowGrouping: {
                      columns: ['region', 'team'],
                      autoColumn: { name: 'Region / Team', width: 240, pinned: 'start' as const },
                  },
              }
            : {
                  treeData:
                      mode === 'path'
                          ? {
                                getDataPath: (row: SalesRow): readonly string[] => [
                                    row.region,
                                    row.team,
                                    row.product,
                                ],
                                autoColumn: {
                                    name: 'Sales hierarchy',
                                    width: 260,
                                    pinned: 'start' as const,
                                },
                            }
                          : {
                                getChildren: (row: SalesRow): readonly SalesRow[] | undefined =>
                                    row.children,
                                getTreeKey: (row: SalesRow): string => row.product,
                                autoColumn: {
                                    name: 'Sales hierarchy',
                                    width: 260,
                                    pinned: 'start' as const,
                                },
                            },
              }),
        valueColumns: [
            { colId: 'units', aggFunc: 'sum' },
            { colId: 'revenue', aggFunc: 'sum' },
        ],
        groupTotals: options.totals ?? true,
        grandTotal: options.totals ?? true,
        defaultExpandedDepth: options.expanded ?? 1,
        aggregateFormatter: ({ colId, value }): string =>
            colId === 'revenue' ? currency.format(Number(value)) : String(value ?? ''),
    };
    let grid: GridApi<SalesRow> | null = null;
    let saved: Readonly<GridState> | null = null;
    let scope: HTMLSelectElement | undefined = undefined;
    let groupTotals: HTMLInputElement | undefined = undefined;
    let grandTotal: HTMLInputElement | undefined = undefined;
    const sync = (): void => {
        const counts = grid?.getHierarchyCounts();
        status.textContent = counts
            ? `${counts.sourceRows} rows | ${counts.eligibleRows} matching | ${counts.visibleNodes} nodes | ${sourceStorySelection(grid!.getSelectionState()).rowIds.length} selected`
            : 'Flat view';
        const state = grid?.getGroupingState();
        if (state && state.mode !== 'flat') {
            if (scope) scope.value = state.aggregationScope;
            if (groupTotals) groupTotals.checked = state.groupTotals;
            if (grandTotal) grandTotal.checked = state.grandTotal;
        }
    };
    grid = createStoryGrid<SalesRow>({
        ...hierarchy,
        container: host,
        columnDefs: definitions,
        rowData: mode === 'nested' ? nestedRows() : salesRows(),
        getRowId: (row) => row.id,
        direction,
        defaultColDef: { isSortable: true, isFilterable: true, isResizable: true, isMovable: true },
        rowSelection: { mode: 'multiple', showCheckbox: true, checkboxColId: 'product' },
        cellSelection: { mode: 'range' },
        clipboard: {},
        history: {},
        fill: {},
        ariaLabel: 'Sales hierarchy',
        onModelUpdated: sync,
        onHierarchyChanged: sync,
        onSelectionChanged: sync,
    });
    const command = (name: string, action: () => void): void => {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = name;
        button.addEventListener('click', action);
        toolbar.appendChild(button);
    };
    command('Expand all', (): void => {
        grid!.expandAllGroups();
    });
    command('Collapse all', (): void => {
        grid!.collapseAllGroups();
    });
    command('Save state', (): void => {
        saved = grid!.getState();
    });
    command('Restore', (): void => {
        if (saved) {
            grid!.applyState(saved);
            search.value = grid!.getState().quickFilter;
        }
    });
    command('Autosize', (): void =>
        grid!.autoSizeColumns(
            grid!
                .getColumnState()
                .columns.filter((column) => column.isVisible)
                .map((column) => column.colId),
        ),
    );
    const label = document.createElement('label');
    label.className = 'next-grid-story-control';
    label.textContent = 'Search';
    const search = document.createElement('input');
    search.type = 'search';
    search.setAttribute('aria-label', 'Search sales');
    search.addEventListener('input', (): void => grid!.setQuickFilter(search.value));
    label.appendChild(search);
    toolbar.append(label);
    const patch = (
        change: Partial<
            Pick<
                Exclude<HierarchyState, { mode: 'flat' }>,
                'aggregationScope' | 'groupTotals' | 'grandTotal'
            >
        >,
    ): void => {
        const state = grid!.getGroupingState();
        if (state.mode !== 'flat')
            grid!.applyState({ version: 4, hierarchy: { ...state, ...change } });
    };
    const scopeLabel = document.createElement('label');
    scopeLabel.className = 'next-grid-story-control';
    scopeLabel.textContent = 'Aggregates';
    scope = document.createElement('select');
    scope.setAttribute('aria-label', 'Aggregation scope');
    for (const [value, name] of [
        ['filtered', 'Filtered rows'],
        ['all', 'All rows'],
    ] as const) {
        const option = document.createElement('option');
        option.value = value;
        option.textContent = name;
        scope.append(option);
    }
    scope.addEventListener('change', (): void =>
        patch({ aggregationScope: scope!.value as 'filtered' | 'all' }),
    );
    scopeLabel.append(scope);
    toolbar.append(scopeLabel);
    const check = (name: string, key: 'groupTotals' | 'grandTotal'): HTMLInputElement => {
        const wrapper = document.createElement('label');
        wrapper.className = 'next-grid-story-toggle';
        const input = document.createElement('input');
        input.type = 'checkbox';
        input.addEventListener('change', (): void => patch({ [key]: input.checked }));
        wrapper.append(input, name);
        toolbar.append(wrapper);
        return input;
    };
    groupTotals = check('Group totals', 'groupTotals');
    grandTotal = check('Grand total', 'grandTotal');
    command('Select visible data', (): void => grid!.selectAllRows('page'));
    command('Clear selection', (): void => grid!.clearSelection());
    toolbar.append(status);
    sync();
    return shell;
}

export const GroupedSales: Story = {
    name: 'Grouped Sales',
    render: (): HTMLElement => renderHierarchy('group'),
};
export const RtlGroupedSales: Story = {
    name: 'RTL Grouped Sales',
    render: (): HTMLElement => renderHierarchy('group', 'rtl'),
};
export const PathTree: Story = {
    name: 'Path Tree',
    render: (): HTMLElement => renderHierarchy('path'),
};
export const NestedTree: Story = {
    name: 'Nested Tree',
    render: (): HTMLElement => renderHierarchy('nested'),
};
export const MultiLevelGrouping: Story = {
    name: 'Multi-Level Grouping',
    render: (): HTMLElement => renderHierarchy('group', 'ltr', { expanded: 0 }),
};
export const AggregationScopes: Story = {
    name: 'Aggregation Scopes',
    render: (): HTMLElement => renderHierarchy('group'),
};
export const GroupAndGrandTotals: Story = {
    name: 'Group and Grand Totals',
    render: (): HTMLElement => renderHierarchy('group', 'ltr', { totals: false }),
};
export const HierarchySelection: Story = {
    name: 'Hierarchy Selection',
    render: (): HTMLElement => renderHierarchy('group', 'ltr', { expanded: 'all' }),
};
export const StateRestore: Story = {
    name: 'State Restore',
    render: (): HTMLElement => renderHierarchy('group'),
};
export const RtlPinnedHierarchy: Story = {
    name: 'RTL Pinned Hierarchy',
    render: (): HTMLElement => renderHierarchy('group', 'rtl'),
};

function renderServerHierarchy(failures: boolean): HTMLElement {
    const shell = document.createElement('div');
    shell.className = 'next-grid-story next-grid-remote-story';
    const toolbar = document.createElement('div');
    toolbar.className = 'next-grid-story-toolbar';
    const host = document.createElement('div');
    host.className = 'next-grid-story-host';
    const status = document.createElement('output');
    status.className = 'next-grid-story-status remote-hierarchy-diagnostics';
    status.setAttribute('role', 'status');
    shell.append(toolbar, host, status);
    const rows = salesRows();
    const columns = new ColumnModel<SalesRow>(
        definitions.map((column) => ({
            isSortable: true,
            isFilterable: true,
            ...column,
            isEditable: false,
        })),
    );
    const model = new ClientSideRowModel(rows);
    const values = new ValueService<SalesRow>();
    let api: GridApi<SalesRow> | null = null;
    let saved: Readonly<GridState> | undefined;
    let requests = 0;
    let failure = failures ? 'root' : 'none';
    const sync = (): void => {
        if (!api) return;
        const data = api.getDatasourceState();
        status.textContent = `${requests} requests | ${data?.loadedRows ?? 0} loaded | ${api.getHierarchyCounts()?.visibleNodes ?? 0} nodes | ${data && data.rowModelType !== 'viewport' ? data.pendingRequests : 0} pending`;
    };
    const button = (name: string, action: () => void): void => {
        const element = document.createElement('button');
        element.type = 'button';
        element.textContent = name;
        element.addEventListener('click', action);
        toolbar.append(element);
    };
    button('Expand all', (): void => {
        api!.expandAllGroups();
    });
    button('Collapse all', (): void => {
        api!.collapseAllGroups();
    });
    button('Refresh', (): void => api!.refreshRows());
    button('Retry failed rows', (): void => api!.retryFailedRows());
    button('Save state', (): void => {
        saved = api!.getState();
    });
    button('Restore', (): void => {
        if (saved) {
            api!.applyState(saved);
            search.value = api!.getState().quickFilter;
        }
    });
    const label = document.createElement('label');
    label.className = 'next-grid-story-control';
    label.textContent = 'Server';
    const select = document.createElement('select');
    select.setAttribute('aria-label', 'Server failure');
    for (const [value, name] of [
        ['none', 'Healthy'],
        ['root', 'Root unavailable'],
        ['children', 'Children unavailable'],
    ]) {
        const option = document.createElement('option');
        option.value = value;
        option.textContent = name;
        select.append(option);
    }
    select.value = failure;
    select.addEventListener('change', (): void => {
        failure = select.value;
    });
    label.append(select);
    toolbar.append(label);
    const search = document.createElement('input');
    search.type = 'search';
    search.setAttribute('aria-label', 'Search server sales');
    search.placeholder = 'Search sales';
    search.addEventListener('input', (): void => api!.setQuickFilter(search.value));
    const searchLabel = document.createElement('label');
    searchLabel.className = 'next-grid-story-control';
    searchLabel.append('Search', search);
    toolbar.append(searchLabel);
    const getRows = async (
        request: Readonly<RemoteRowsRequest>,
    ): Promise<RemoteRowsResult<SalesRow>> => {
        requests++;
        const path = request.groupKeys;
        if (
            (failure === 'root' && path.length === 0) ||
            (failure === 'children' && path.length > 0)
        )
            throw new Error('Sales service unavailable');
        if (request.signal.aborted) throw new DOMException('Aborted', 'AbortError');
        const result = createClientDataView(model, columns, values, {
            sort: request.sort,
            filters: request.filters,
            quickFilter: request.quickFilter,
            pagination: { enabled: false, page: 0, pageSize: 100 },
        });
        const filtered = result.view.mapping
            ? Array.from(result.view.mapping, (index) => rows[index])
            : rows;
        const groupValue = (row: SalesRow, level: number): string =>
            level === 0 ? row.region : row.team;
        const belongs = (row: SalesRow, prefix: readonly string[]): boolean =>
            prefix.every((key, level) => encodeHierarchyKey(groupValue(row, level)) === key);
        const siblings = filtered.filter((row) => belongs(row, path));
        const aggregateRows = request.aggregationScope === 'all' ? rows : filtered;
        const aggregate = (prefix: readonly string[]): Readonly<RemoteAggregateSnapshot> => {
            const source = aggregateRows.filter((row) => belongs(row, prefix));
            return {
                revision: JSON.stringify([
                    request.generation,
                    request.quickFilter,
                    request.filters,
                    request.aggregationScope,
                    prefix,
                ]),
                status: 'complete',
                values: {
                    units: source.reduce((sum, row) => sum + row.units, 0),
                    revenue: source.reduce((sum, row) => sum + row.revenue, 0),
                },
            };
        };
        const nodes: readonly Readonly<RemoteHierarchyNode<SalesRow>>[] =
            path.length >= 2
                ? siblings.map((data) => ({ kind: 'leaf', data }))
                : [...new Set(siblings.map((row) => groupValue(row, path.length)))].map((name) => {
                      const key = encodeHierarchyKey(name);
                      const childPath = [...path, key];
                      const children = siblings.filter((row) => belongs(row, childPath));
                      const childCount =
                          childPath.length === 2
                              ? children.length
                              : new Set(children.map((row) => groupValue(row, childPath.length)))
                                    .size;
                      return {
                          kind: 'group',
                          key,
                          label: name,
                          childCount: { kind: 'final', count: childCount },
                          childAggregate: aggregate(childPath),
                      };
                  });
        return {
            startRow: request.startRow,
            nodes: nodes.slice(request.startRow, request.endRow),
            rowCount: { kind: 'final', count: nodes.length },
            parentAggregate: aggregate(path),
        };
    };
    api = createStoryGrid<SalesRow>({
        container: host,
        columnDefs: definitions.map((column) => ({ ...column, isEditable: false })),
        defaultColDef: { isSortable: true, isFilterable: true, isResizable: true, isMovable: true },
        ariaLabel: 'Server sales hierarchy',
        rowModelType: 'serverSide',
        remoteOptions: {
            blockSize: 20,
            maxBlocks: 6,
            maxConcurrentRequests: 2,
            prefetchBlocks: 0,
            retryCount: 0,
            initialRowCount: { kind: 'known', count: 3 },
        },
        datasource: { getRows },
        getRowId: (row): string => row.id,
        rowGrouping: {
            columns: ['region', 'team'],
            autoColumn: { name: 'Region / Team', pinned: 'start', width: 240 },
        },
        valueColumns: [
            { colId: 'units', aggFunc: 'sum' },
            { colId: 'revenue', aggFunc: 'sum' },
        ],
        groupTotals: true,
        grandTotal: true,
        rowSelection: { mode: 'multiple', showCheckbox: true, checkboxColId: 'product' },
        cellSelection: { mode: 'range' },
        clipboard: {},
        aggregateFormatter: ({ colId, value }): string =>
            colId === 'revenue' ? currency.format(Number(value)) : String(value ?? ''),
        onDatasourceChanged: sync,
        onModelUpdated: sync,
        onHierarchyChanged: sync,
    });
    sync();
    return shell;
}

export const ServerGroups: Story = {
    name: 'Server Groups',
    render: (): HTMLElement => renderServerHierarchy(false),
};
export const ServerFailuresAndRetry: Story = {
    name: 'Server Failures and Retry',
    render: (): HTMLElement => renderServerHierarchy(true),
};
