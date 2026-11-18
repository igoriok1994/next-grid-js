import type { Meta, StoryObj } from '@storybook/html-vite';
import type { GridState, PivotOptions } from '../src';
import { createStoryGrid, registerStoryCleanup } from './lifecycle';
import { createServerPivotFixture, serverPivotOptions } from '../tests/fixtures/serverPivot';

interface Sale {
    id: string;
    region: string;
    team: string;
    quarter: string;
    revenue: number;
    units: number;
}
const meta: Meta = { title: 'Grid/Pivot' };
export default meta;
type Story = StoryObj;

function renderServerPivot(recovery: boolean): HTMLElement {
    const wrapper = document.createElement('div');
    wrapper.className = 'next-grid-story';
    const toolbar = document.createElement('div');
    toolbar.className = 'next-grid-story-toolbar';
    const host = document.createElement('div');
    host.style.cssText = 'width:100%;height:100%;min-height:0';
    const status = document.createElement('output');
    status.setAttribute('aria-label', 'Server pivot status');
    const server = createServerPivotFixture();
    const grid = createStoryGrid({
        container: host,
        ariaLabel: 'Server sales',
        rowModelType: 'serverSide',
        datasource: server.datasource,
        rowKey: 'id',
        remoteOptions: { blockSize: 8, maxBlocks: 12, prefetchBlocks: 0, retryCount: 0 },
        cellSelection: { mode: 'range' },
        clipboard: {},
        columnDefs: [
            { key: 'region', name: 'Region' },
            { key: 'area', name: 'Area' },
            { key: 'quarter', name: 'Quarter' },
            { key: 'revenue', name: 'Revenue', isSortable: true },
        ],
        pivotGroupColumn: { pinned: 'start' },
        pinnedTotals: { grand: 'bottom', placement: 'move' },
        pivotValueFormatter: ({ value }) =>
            Number(value).toLocaleString('en-US', { style: 'currency', currency: 'USD' }),
    });
    if (recovery) registerStoryCleanup(() => server.release());
    const button = (label: string, action: () => void): HTMLButtonElement => {
        const control = document.createElement('button');
        control.type = 'button';
        control.textContent = label;
        control.addEventListener('click', action);
        toolbar.append(control);
        return control;
    };
    const start = button('Show server pivot', () => grid.setPivot(serverPivotOptions));
    const exit = button('Show source rows', () => grid.setPivot(false));
    const refresh = button('Refresh server pivot', () => grid.refreshRows());
    const retry = recovery ? button('Retry rows', () => grid.retryFailedRows()) : null;
    const fail = recovery
        ? button('Simulate failed refresh', () => {
              server.fail();
              if (grid.getPivotState().enabled) grid.refreshRows();
              else grid.setPivot(serverPivotOptions);
          })
        : null;
    let responseHeld = false;
    const hold = recovery
        ? button('Hold refresh response', () => {
              responseHeld = true;
              server.hold();
              grid.refreshRows();
          })
        : null;
    const release = recovery
        ? button('Release response', () => {
              responseHeld = false;
              server.release();
              update();
          })
        : null;
    const search = document.createElement('input');
    search.type = 'search';
    search.setAttribute('aria-label', 'Search server sales');
    search.placeholder = 'Search sales';
    search.addEventListener('change', () => grid.setQuickFilter(search.value));
    toolbar.append(search, status);
    wrapper.append(toolbar, host);
    const update = (): void => {
        const request = grid.getPivotRequestState();
        const accepted = grid.getPivotState().enabled;
        const counts = grid.getServerPivotCounts();
        const view = accepted ? `${counts?.rootRows.count ?? 0} result groups` : 'Source rows';
        status.value =
            request.status === 'pending'
                ? `${view} · Loading server pivot`
                : request.status === 'error'
                  ? `${view} · ${request.message}`
                  : view;
        start.disabled = accepted || request.status === 'pending';
        exit.disabled = !accepted;
        refresh.disabled = !accepted || request.status === 'pending';
        if (retry)
            retry.disabled = request.status !== 'error' || request.code === 'revisionConflict';
        if (fail) fail.disabled = request.status === 'pending';
        if (hold) hold.disabled = responseHeld || !accepted || request.status === 'pending';
        if (release) release.disabled = !responseHeld;
    };
    grid.addEventListener('datasourceChanged', update);
    grid.addEventListener('pivotChanged', update);
    if (recovery) server.fail();
    grid.setPivot(serverPivotOptions);
    update();
    return wrapper;
}

export const ServerPivot: Story = { render: () => renderServerPivot(false) };
export const ServerPivotRecovery: Story = { render: () => renderServerPivot(true) };

export const ClientPivot: Story = {
    render: (): HTMLElement => {
        const wrapper = document.createElement('div');
        wrapper.className = 'next-grid-story';
        const toolbar = document.createElement('div');
        toolbar.className = 'next-grid-story-toolbar';
        const host = document.createElement('div');
        host.style.cssText = 'width:100%;height:100%;min-height:0';
        const status = document.createElement('output');
        status.setAttribute('aria-label', 'Pivot results');
        wrapper.append(toolbar, host);
        const controller = new AbortController();
        registerStoryCleanup(() => controller.abort());
        const rows: readonly Sale[] = Array.from({ length: 96 }, (_, i) => ({
            id: `sale-${i}`,
            region: ['Americas', 'Europe', 'Asia Pacific'][i % 3],
            team: ['Enterprise', 'Growth', 'Retail', 'Partners'][Math.floor(i / 3) % 4],
            quarter: `Q${(Math.floor(i / 12) % 4) + 1}`,
            revenue: 1200 + i * 37.5,
            units: (i % 15) + 1,
        }));
        let grouped = false,
            totals = true;
        const config = (): Readonly<PivotOptions> => ({
            pivotColumns: ['quarter'],
            rowGroupColumns: grouped ? ['region', 'team'] : ['region'],
            measures: [
                { measureId: 'Revenue', colId: 'revenue', aggFunc: 'sum' },
                { measureId: 'Units', colId: 'units', aggFunc: 'sum' },
            ],
            rowTotals: totals,
            columnTotals: totals,
            groupTotals: totals,
        });
        const currency = new Intl.NumberFormat('en-US', {
            style: 'currency',
            currency: 'USD',
            maximumFractionDigits: 0,
        });
        const grid = createStoryGrid<Sale>({
            container: host,
            rowData: rows,
            getRowId: (row) => row.id,
            ariaLabel: 'Client pivot sales',
            cellSelection: { mode: 'range' },
            clipboard: {},
            pivot: config(),
            columnDefs: [
                { key: 'region', name: 'Region', isFilterable: true },
                { key: 'team', name: 'Team', isFilterable: true },
                { key: 'quarter', name: 'Quarter' },
                { key: 'revenue', name: 'Revenue', cellDataType: 'number' },
                { key: 'units', name: 'Units', cellDataType: 'number' },
            ],
            pivotValueFormatter: ({ value, pivot }) =>
                value == null
                    ? ''
                    : pivot.measureId === 'Revenue'
                      ? currency.format(Number(value))
                      : String(value),
            onStateChanged: () => updateStatus(),
        });
        let saved: Readonly<GridState> = JSON.parse(JSON.stringify(grid.getState())) as GridState;
        const bind = <K extends keyof HTMLElementEventMap>(
            element: HTMLElement,
            type: K,
            handler: (event: HTMLElementEventMap[K]) => void,
        ): void => element.addEventListener(type, handler, { signal: controller.signal });
        const checkbox = (
            name: string,
            checked: boolean,
            change: (value: boolean) => void,
        ): HTMLInputElement => {
            const label = document.createElement('label');
            label.className = 'next-grid-story-toggle';
            const input = document.createElement('input');
            input.type = 'checkbox';
            input.checked = checked;
            label.append(input, name);
            toolbar.append(label);
            bind(input, 'change', () => change(input.checked));
            return input;
        };
        const pivotToggle = checkbox('Pivot', true, (active) => {
            grid.setPivot(active ? config() : false);
            updateStatus();
        });
        const totalsToggle = checkbox('Totals', true, (enabled) => {
            totals = enabled;
            if (grid.getPivotState().enabled) grid.setPivot(config());
        });
        const grouping = document.createElement('select');
        grouping.setAttribute('aria-label', 'Group by');
        for (const [value, label] of [
            ['region', 'Region'],
            ['team', 'Region and team'],
        ]) {
            const option = document.createElement('option');
            option.value = value;
            option.textContent = label;
            grouping.append(option);
        }
        toolbar.append(grouping);
        bind(grouping, 'change', () => {
            grouped = grouping.value === 'team';
            if (grid.getPivotState().enabled) grid.setPivot(config());
        });
        const search = document.createElement('input');
        search.type = 'search';
        search.placeholder = 'Search sales';
        search.setAttribute('aria-label', 'Search sales');
        toolbar.append(search);
        bind(search, 'input', () => grid.setQuickFilter(search.value));
        const button = (name: string, command: () => void): void => {
            const element = document.createElement('button');
            element.type = 'button';
            element.textContent = name;
            toolbar.append(element);
            bind(element, 'click', command);
        };
        button('Expand all', () => grid.expandAllGroups());
        button('Collapse all', () => grid.collapseAllGroups());
        button('Save state', () => {
            saved = JSON.parse(JSON.stringify(grid.getState())) as GridState;
        });
        button('Restore state', () => {
            grid.applyState(saved);
            search.value = saved.quickFilter;
            const pivot = grid.getPivotState();
            pivotToggle.checked = pivot.enabled;
            if (pivot.enabled) {
                grouped = pivot.rowGroupColumns.length > 1;
                totals = pivot.rowTotals && pivot.columnTotals && pivot.groupTotals;
                grouping.value = grouped ? 'team' : 'region';
                totalsToggle.checked = totals;
            }
            updateStatus();
        });
        toolbar.append(status);
        function updateStatus(): void {
            const counts = grid.getPivotCounts();
            status.textContent = counts
                ? `${counts.matchingRows} sales / ${counts.pageRows} results`
                : `${rows.length} sales`;
        }
        updateStatus();
        return wrapper;
    },
};
