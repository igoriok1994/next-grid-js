import type { Meta, StoryObj } from '@storybook/html-vite';
import type {
    ColumnDef,
    GridApi,
    ViewportConsumer,
    ViewportDatasource,
    ViewportRowsRequest,
    ViewportSubscription,
} from '../src';
import { createStoryGrid } from './lifecycle';

const meta: Meta = { title: 'Grid/Stabilization' };
export default meta;
type Story = StoryObj;
interface LiveRow {
    id: string;
    value: number;
}
interface Connection {
    consumer: Readonly<ViewportConsumer<LiveRow>>;
    range: Readonly<ViewportRowsRequest> | null;
    version: number;
    alive: boolean;
}

function render(direction: 'ltr' | 'rtl'): HTMLElement {
    const root = document.createElement('section');
    root.className = 'next-grid-story next-grid-stabilization-story';
    const toolbar = document.createElement('div');
    toolbar.className = 'next-grid-story-toolbar';
    const host = document.createElement('div');
    host.className = 'next-grid-story-host';
    const status = document.createElement('output');
    status.className = 'next-grid-story-status';
    status.setAttribute('role', 'status');
    status.setAttribute('aria-label', 'Live diagnostics');
    status.setAttribute('aria-live', 'off');
    root.append(toolbar, host, status);
    const controls: (HTMLButtonElement | HTMLInputElement)[] = [];
    // Constructor callbacks can run before the public instance is assigned.
    let api: GridApi<LiveRow> | undefined = undefined;
    let active: Connection | null = null;
    let updates = 0;
    let live = true;
    let failed = false;
    let destroyed = false;
    let loadMs = 0;
    const sync = (): void => {
        if (destroyed) {
            status.textContent = `Destroyed | ${updates} updates`;
            return;
        }
        const state = api?.getDatasourceState();
        const message = state?.rowModelType === 'viewport' ? state.error : undefined;
        status.textContent = `100000 rows | 1000 columns | ${updates} updates | ${message ?? 'healthy'}`;
    };
    const publish = (connection: Connection): void => {
        const range = connection.range;
        if (!connection.alive || destroyed || !range || range.lastRow < range.firstRow) return;
        if (failed) {
            connection.consumer.error(range.generation, 'Simulated datasource failure');
            return;
        }
        const tick = ++updates;
        connection.consumer.push({
            generation: range.generation,
            version: ++connection.version,
            startRow: range.firstRow,
            rows: Array.from(
                { length: range.lastRow - range.firstRow + 1 },
                (_, offset): LiveRow => {
                    const index = range.firstRow + offset;
                    return { id: `row-${index}`, value: index + tick };
                },
            ),
        });
    };
    const datasource: ViewportDatasource<LiveRow> = {
        connect: (consumer): ViewportSubscription => {
            const connection: Connection = { consumer, range: null, version: 0, alive: true };
            active = connection;
            const timer = window.setInterval(function publishLiveRows(): void {
                if (live && !failed) publish(connection);
            }, 300);
            return {
                setViewport: (range): void => {
                    connection.range = range;
                    publish(connection);
                },
                destroy: (): void => {
                    connection.alive = false;
                    connection.range = null;
                    window.clearInterval(timer);
                    if (active === connection) active = null;
                },
            };
        },
    };
    const toggle = (name: string, checked: boolean, change: (value: boolean) => void): void => {
        const label = document.createElement('label');
        const input = document.createElement('input');
        input.type = 'checkbox';
        input.checked = checked;
        input.addEventListener('change', (): void => change(input.checked));
        label.append(input, document.createTextNode(name));
        toolbar.append(label);
        controls.push(input);
    };
    toggle('Live updates', true, (value): void => {
        live = value;
    });
    toggle('Pinned columns', true, (value): void => {
        api?.setColumnPinned('c0', value ? 'start' : null);
        api?.setColumnPinned('c999', value ? 'end' : null);
    });
    const loadLabel = document.createElement('label');
    const load = document.createElement('input');
    load.type = 'number';
    load.min = '0';
    load.max = '40';
    load.step = '1';
    load.value = '0';
    load.addEventListener('input', (): void => {
        loadMs = Math.min(40, Math.max(0, Number(load.value) || 0));
        load.value = String(loadMs);
    });
    loadLabel.append(document.createTextNode('Frame load (ms)'), load);
    toolbar.append(loadLabel);
    controls.push(load);
    const command = (name: string, action: () => void): void => {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = name;
        button.addEventListener('click', action);
        toolbar.append(button);
        controls.push(button);
    };
    command('Fail source', (): void => {
        failed = true;
        if (active) publish(active);
    });
    command('Recover', (): void => {
        failed = false;
        if (active) publish(active);
    });
    command('Refresh', (): void => {
        api?.refreshRows();
    });
    command('Destroy', (): void => {
        destroyed = true;
        api?.destroy();
        for (const control of controls) control.disabled = true;
        sync();
    });
    const columns: readonly ColumnDef<LiveRow>[] = Array.from({ length: 1000 }, (_, index) => ({
        key: 'value',
        colId: `c${index}`,
        width: 120,
        name: index === 0 ? 'ID' : index === 999 ? 'Tick' : `Column ${index}`,
        pinned: index === 0 ? 'start' : index === 999 ? 'end' : null,
        formatter: ({ data }): string => (index === 0 ? data.id : `${index}:${data.value}`),
    }));
    api = createStoryGrid<LiveRow>({
        container: host,
        direction,
        rowHeight: 30,
        columnDefs: columns,
        rowModelType: 'viewport',
        viewportDatasource: datasource,
        viewportOptions: { initialRowCount: { kind: 'known', count: 100_000 } },
        getRowId: (row): string => row.id,
        rowSelection: { mode: 'multiple' },
        cellSelection: { mode: 'range' },
        onDatasourceChanged: sync,
        onError: sync,
        diagnostics: {
            onFrame: (): void => {
                if (!loadMs) return;
                const end = performance.now() + loadMs;
                while (performance.now() < end) {
                    /* Story-only bounded main-thread load, disabled by default. */
                }
            },
        },
    });
    sync();
    return root;
}

export const ScrollAndLiveUpdates: Story = { render: (): HTMLElement => render('ltr') };
export const RtlScrollAndLiveUpdates: Story = {
    name: 'RTL Scroll And Live Updates',
    render: (): HTMLElement => render('rtl'),
};
