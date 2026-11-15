import type { Meta, StoryObj } from '@storybook/html-vite';
import type {
    ColumnDef,
    GridApi,
    GridOptions,
    GridState,
    RemoteRowsRequest,
    RemoteRowsResult,
    RemoteDatasource,
    ViewportDatasource,
    ViewportConsumer,
    ViewportRowsRequest,
    ViewportSubscription,
    CellValueChangeRecord,
} from '../src';
import { createStoryGrid, sourceStorySelection } from './lifecycle';
import { createClientDataView } from '../src/data/client/ClientDataPipeline';
import { ClientSideRowModel } from '../src/model/RowModel';
import { ColumnModel } from '../src/model/ColumnModel';
import { ValueService } from '../src/model/ValueService';

interface Sensor {
    id: string;
    name: string;
    value: number;
    region: string;
}
type Scene =
    | 'infinite'
    | 'estimated'
    | 'server'
    | 'failures'
    | 'live'
    | 'wide'
    | 'rtl'
    | 'row-only';
const meta: Meta = { title: 'Grid/Remote' };
export default meta;
type Story = StoryObj;

function sensor(index: number, tenant = 'A'): Sensor {
    return {
        id: `${tenant === 'A' ? '' : `${tenant}-`}R-${index}`,
        name: `Sensor ${index}`,
        value: index,
        region: ['West', 'East', 'North', 'South'][index % 4],
    };
}

function render(scene: Scene): HTMLElement {
    const shell = document.createElement('div');
    shell.className = 'next-grid-story next-grid-remote-story';
    const toolbar = document.createElement('div');
    toolbar.className = 'next-grid-story-toolbar';
    const host = document.createElement('div');
    host.className = 'next-grid-story-host';
    const diagnostics = document.createElement('output');
    diagnostics.className = 'remote-diagnostics';
    const lastRequest = document.createElement('pre');
    lastRequest.className = 'remote-request';
    const message = document.createElement('span');
    message.className = 'remote-message';
    message.setAttribute('role', 'status');
    shell.append(toolbar, host, message, diagnostics, lastRequest);
    let api: GridApi<Sensor> | undefined = undefined;
    let destroyed = false;
    let requests = 0;
    let frames = 0;
    let disconnects = 0;
    let saved: Readonly<GridState> | undefined;
    let mode = scene === 'failures' ? 'network' : 'healthy';
    let hold = false;
    let ignoreAbort = false;
    let paused = false;
    let requested: readonly Readonly<CellValueChangeRecord>[] = [];
    const overrides = new Map<string, Sensor>();
    const tasks = new Set<() => void>();
    const timers = new Set<ReturnType<typeof setTimeout>>();
    let consumer: Readonly<ViewportConsumer<Sensor>> | undefined;
    let range: Readonly<ViewportRowsRequest> | undefined;
    let version = 0;
    let editReason = '';
    const sync = (): void => {
        if (!api || destroyed) return;
        const state = api.getDatasourceState();
        diagnostics.textContent = JSON.stringify({
            ...state,
            countKind: state?.rowCount.kind,
            requests,
            frames,
            selected: sourceStorySelection(api.getSelectionState()).rowIds.length,
            disconnects,
            editReason,
            editSession: api.getEditSession()?.colId ?? '',
        });
    };
    const button = (label: string, action: () => void): HTMLButtonElement => {
        const element = document.createElement('button');
        element.type = 'button';
        element.textContent = label;
        element.addEventListener('click', (): void => {
            if (!destroyed || label === 'Late push') action();
        });
        toolbar.append(element);
        return element;
    };
    const check = (label: string, action: (value: boolean) => void): void => {
        const wrapper = document.createElement('label');
        const input = document.createElement('input');
        input.type = 'checkbox';
        input.addEventListener('change', (): void => action(input.checked));
        wrapper.append(input, label);
        toolbar.append(wrapper);
    };
    const select = (
        label: string,
        values: readonly string[],
        action: (value: string) => void,
    ): void => {
        const wrapper = document.createElement('label');
        wrapper.textContent = label;
        const input = document.createElement('select');
        input.setAttribute('aria-label', label);
        for (const value of values) {
            const option = document.createElement('option');
            option.value = value;
            option.textContent = value;
            input.append(option);
        }
        input.addEventListener('change', (): void => action(input.value));
        wrapper.append(input);
        toolbar.append(wrapper);
    };
    button('Refresh', (): void => api?.refreshRows());
    button('Retry failed rows', (): void => api?.retryFailedRows());
    const server = scene === 'server' || scene === 'rtl' || scene === 'row-only';
    const columns: ColumnDef<Sensor>[] = [
        { key: 'id', name: 'ID', width: 130, pinned: 'start' },
        { key: 'name', name: 'Sensor', width: 240, isSortable: server, isFilterable: server },
        {
            key: 'value',
            name: 'Reading',
            width: 170,
            isSortable: server,
            isFilterable: server,
            isEditable: true,
            cellDataType: 'number',
        },
        { key: 'region', name: 'Region', width: 160, pinned: 'end', isFilterable: true },
    ];
    if (scene === 'wide')
        for (let index = 4; index < 1000; index++)
            columns.push({
                key: 'name',
                colId: `c${index}`,
                name: `Column ${index}`,
                width: 120,
                valueGetter: ({ data }): string => `${data.value}:${index}`,
            });
    let total = server
        ? 5000
        : scene === 'estimated'
          ? 1375
          : scene === 'failures'
            ? 10000
            : 1_000_000;
    // This in-process backend uses the existing client kernel to emulate a server.
    // Remote models themselves never execute local sort/filter callbacks.
    const backendColumns = server ? new ColumnModel(columns) : null;
    const backendValues = new ValueService<Sensor>();
    const getResult = (
        request: Readonly<RemoteRowsRequest>,
    ): Readonly<RemoteRowsResult<Sensor>> => {
        const tenant = request.context === 'B' ? 'B' : 'A';
        let rows: Sensor[];
        let count = total;
        if (server) {
            const source = new ClientSideRowModel(
                Array.from(
                    { length: total },
                    (_, index) => overrides.get(sensor(index, tenant).id) ?? sensor(index, tenant),
                ),
            );
            const candidate = createClientDataView(source, backendColumns!, backendValues, {
                sort: request.sort,
                filters: request.filters,
                quickFilter: request.quickFilter,
                pagination: { enabled: false, page: 0, pageSize: 25 },
            });
            source.commitDisplayView(candidate.view, 1);
            count = source.getDisplayedRowCount();
            rows = Array.from(
                { length: Math.max(0, Math.min(request.endRow, count) - request.startRow) },
                (_, offset) => source.getRow(request.startRow + offset)!,
            );
        } else
            rows = Array.from(
                { length: Math.max(0, Math.min(request.endRow, total) - request.startRow) },
                (_, offset) => sensor(request.startRow + offset, tenant),
            );
        if (mode === 'partial' && rows.length)
            return { startRow: request.startRow, rows: rows.slice(0, 2) };
        return {
            startRow: request.startRow,
            rows,
            ...(scene === 'estimated' && request.endRow < total
                ? {}
                : { rowCount: { kind: 'final' as const, count } }),
        };
    };
    const datasource: RemoteDatasource<Sensor> = {
        getRows: (request): Promise<Readonly<RemoteRowsResult<Sensor>>> => {
            requests++;
            lastRequest.textContent = JSON.stringify({
                startRow: request.startRow,
                endRow: request.endRow,
                generation: request.generation,
                requestId: request.requestId,
                sort: request.sort,
                filters: request.filters,
                quickFilter: request.quickFilter,
                context: request.context,
                groupKeys: request.groupKeys,
                rowGroupCols: request.rowGroupCols,
                valueCols: request.valueCols,
            });
            return new Promise((resolve, reject) => {
                let timer: ReturnType<typeof setTimeout> | undefined;
                const cleanup = (): void => {
                    tasks.delete(deliver);
                    request.signal.removeEventListener('abort', abort);
                    if (timer !== undefined) {
                        clearTimeout(timer);
                        timers.delete(timer);
                    }
                };
                const deliver = (): void => {
                    cleanup();
                    if (destroyed) return;
                    if (mode === 'network') reject(new Error('Demo connection unavailable'));
                    else {
                        try {
                            resolve(getResult(request));
                        } catch (error) {
                            reject(error);
                        }
                    }
                };
                const abort = (): void => {
                    if (ignoreAbort) return;
                    cleanup();
                    reject(new DOMException('Cancelled', 'AbortError'));
                };
                tasks.add(deliver);
                request.signal.addEventListener('abort', abort, { once: true });
                if (!hold) {
                    timer = setTimeout(deliver, 60);
                    timers.add(timer);
                }
            });
        },
        destroy: (): void => {
            for (const timer of timers) clearTimeout(timer);
            timers.clear();
            tasks.clear();
        },
    };
    const push = (value?: number): void => {
        if (!consumer || !range || range.lastRow < range.firstRow) return;
        const rows = Array.from({ length: range.lastRow - range.firstRow + 1 }, (_, offset) => {
            const row = sensor(range!.firstRow + offset);
            return value === undefined ? row : { ...row, value };
        });
        consumer.push({
            generation: range.generation,
            version: ++version,
            startRow: range.firstRow,
            rows,
        });
    };
    const viewportDatasource: ViewportDatasource<Sensor> = {
        connect: (next): ViewportSubscription => {
            consumer = next;
            const interval = setInterval((): void => {
                if (!paused) push(Math.round(50 + Math.sin(version / 10) * 30));
            }, 250);
            return {
                setViewport: (nextRange): void => {
                    range = nextRange;
                    requests++;
                    lastRequest.textContent = JSON.stringify(nextRange);
                    push();
                },
                destroy: (): void => {
                    clearInterval(interval);
                    disconnects++;
                },
            };
        },
    };
    if (server) {
        button('Replace datasource', (): void => {
            api?.setRemoteDatasource({
                getRows: async (request): Promise<Readonly<RemoteRowsResult<Sensor>>> => {
                    const result = await datasource.getRows(request);
                    if (result.rows === undefined)
                        throw new Error('This flat story requires a rows response');
                    return {
                        ...result,
                        rows: result.rows.map((row) => ({ ...row, id: `new-${row.id}` })),
                    };
                },
                destroy: datasource.destroy,
            });
        });
        button('Shrink to 13', (): void => {
            total = 13;
            api?.refreshRows();
        });
        const search = document.createElement('input');
        search.type = 'search';
        search.setAttribute('aria-label', 'Search remote rows');
        search.addEventListener('input', (): void => api?.setQuickFilter(search.value));
        toolbar.append(search);
        button('Sort descending', (): void =>
            api?.setSortModel([{ colId: 'value', direction: 'desc' }]),
        );
        button('West region', (): void =>
            api?.setFilterModel({ region: { type: 'text', operator: 'equals', value: 'West' } }),
        );
        button('Save state', (): void => {
            saved = api?.getState();
        });
        button('Restore state', (): void => {
            if (saved) api?.applyState(saved);
        });
        select('Tenant', ['A', 'B'], (tenant): void => api?.setDatasourceContext(tenant));
        button('Apply requested change', (): void => {
            for (const change of requested) {
                const index = Number(change.rowId.split('R-').at(-1));
                const row = overrides.get(change.rowId) ?? { ...sensor(index), id: change.rowId };
                overrides.set(change.rowId, { ...row, value: Number(change.newValue) });
            }
            requested = [];
            api?.refreshRows();
            message.textContent = 'Accepted externally';
        });
        check('Hold responses', (value): void => {
            hold = value;
        });
        check('Ignore abort', (value): void => {
            ignoreAbort = value;
        });
        button('Release newest', (): void => {
            [...tasks].at(-1)?.();
        });
        button('Release all', (): void => {
            for (const task of [...tasks].reverse()) task();
        });
    }
    if (scene === 'failures')
        button('Use local rows', (): void =>
            api?.setRowData([{ id: 'local', name: 'Local row', value: 1, region: 'West' }]),
        );
    if (scene === 'failures')
        select('Response mode', ['network', 'partial', 'healthy'], (value): void => {
            mode = value;
        });
    if (scene === 'infinite')
        button('Probe unloaded clipboard', (): void => {
            if (!api) return;
            api.clearCellSelection();
            api.setFocusedCell(
                { row: { displayIndex: 1000 }, colId: 'value' },
                { ensureVisible: false, focusDom: false },
            );
            let copy = 'available';
            try {
                api.getClipboardText();
            } catch {
                copy = 'unavailable';
            }
            const paste = api.pasteFromText('7');
            message.textContent = `Copy: ${copy}; paste: ${paste?.status}`;
        });
    if (scene === 'live') {
        const pause = button('Pause', (): void => {
            paused = !paused;
            pause.textContent = paused ? 'Resume' : 'Pause';
        });
        button('Burst 1000', (): void => {
            for (let index = 0; index < 1000; index++) push(index);
        });
        button('Late push', (): void => {
            push(123456);
        });
    }
    button('Destroy', (): void => {
        api?.destroy();
        destroyed = true;
        message.textContent = `Disconnected: ${disconnects}`;
    });
    const common = {
        container: host,
        columnDefs: columns,
        columnGroups: server
            ? [
                  { groupId: 'identity', name: 'Identity', children: ['id', 'name'] },
                  { groupId: 'telemetry', name: 'Telemetry', children: ['value', 'region'] },
              ]
            : undefined,
        direction: scene === 'rtl' ? ('rtl' as const) : ('ltr' as const),
        getRowId: (row: Sensor): string => row.id,
        rowSelection: { mode: 'multiple' as const, showCheckbox: true, checkboxColId: 'name' },
        cellSelection: scene === 'row-only' ? (false as const) : { mode: 'range' as const },
        clipboard: {},
        ariaLabel: `Remote ${scene}`,
        onDatasourceChanged: (): void => sync(),
        onSelectionChanged: (): void => sync(),
        diagnostics: {
            onFrame: (): void => {
                frames++;
                sync();
            },
        },
    };
    const options: GridOptions<Sensor> =
        scene === 'live'
            ? {
                  ...common,
                  rowModelType: 'viewport',
                  viewportDatasource,
                  viewportOptions: { initialRowCount: { kind: 'known', count: total } },
              }
            : {
                  ...common,
                  rowModelType: server ? 'serverSide' : 'infinite',
                  datasource,
                  remoteOptions: {
                      initialRowCount: {
                          kind: scene === 'estimated' ? 'estimated' : 'known',
                          count: scene === 'estimated' ? 300 : total,
                      },
                      blockSize: 100,
                      maxBlocks: 3,
                      maxConcurrentRequests: 2,
                      prefetchBlocks: 0,
                      retryCount: scene === 'failures' ? 1 : 0,
                      retryDelayMs: 20,
                      context: 'A',
                  },
                  ...(server
                      ? {
                            initialState: {
                                version: 1 as const,
                                pagination: { enabled: true, page: 0, pageSize: 25 },
                            },
                        }
                      : {}),
              };
    api = createStoryGrid(options);
    api.addEventListener('cellEditRequest', (event): void => {
        requested = event.changes;
        message.textContent = `${requested.length} change requested`;
    });
    api.addEventListener('editSessionChanged', (event): void => {
        editReason = event.reason;
        sync();
    });
    sync();
    return shell;
}

export const Infinite: Story = { render: (): HTMLElement => render('infinite') };
export const Estimated: Story = { render: (): HTMLElement => render('estimated') };
export const ServerSide: Story = { render: (): HTMLElement => render('server') };
export const Failures: Story = { render: (): HTMLElement => render('failures') };
export const LiveViewport: Story = { render: (): HTMLElement => render('live') };
export const Wide: Story = { render: (): HTMLElement => render('wide') };
export const RtlServerSide: Story = { render: (): HTMLElement => render('rtl') };
export const RowSelection: Story = { render: (): HTMLElement => render('row-only') };
