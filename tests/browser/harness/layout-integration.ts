import { Grid } from '../../../src/grid/FullGrid';
import type {
    CellSpan,
    DetailChangedEvent,
    DetailContentParams,
    GridEventType,
    GridOptions,
    GridState,
    MountedRowContent,
    RowContentParams,
    StateChangedEvent,
} from '../../../src';
import '../../../src/styles/grid.scss';

export interface Row {
    id: string;
    team: string;
    product: string;
    status: string;
    value: number;
    full: boolean;
}
export const host = document.querySelector<HTMLElement>('#grid')!;
const rtl = new URLSearchParams(location.search).has('rtl');
export const stats = {
    frames: 0,
    mounts: 0,
    disposals: 0,
    childDisposals: 0,
    aborts: 0,
    events: [] as GridEventType[],
    errors: [] as string[],
};
export const retained: Grid<Row>[] = [];
export const retainedEvents: (DetailChangedEvent | StateChangedEvent)[] = [];
export const retiredObjects: { label: string; ref: WeakRef<object> }[] = [];
export const activeObservers = new Set<ResizeObserver>();
const NativeResizeObserver = window.ResizeObserver;
window.ResizeObserver = class extends NativeResizeObserver {
    override observe(target: Element, options?: ResizeObserverOptions): void {
        activeObservers.add(this);
        super.observe(target, options);
    }
    override disconnect(): void {
        super.disconnect();
        activeObservers.delete(this);
    }
};
export let child: Grid<{ id: string; value: string }> | null = null;
export let deferDetail = false;
export let failHeight = false;
export let failClassification = false;
const pending: (() => void)[] = [];
export function pendingDetails(): number {
    return pending.length;
}
export function releaseDetails(): void {
    for (const resolve of pending.splice(0)) resolve();
}
export function data(): Row[] {
    return Array.from({ length: 160 }, (_, index) => ({
        id: `r${index}`,
        team: index < 80 ? 'North' : 'South',
        product: `Product ${index}`,
        status: 'Ready',
        value: index,
        full: index === 8,
    }));
}
export const rectangle: CellSpan = {
    spanId: 'shipment',
    rows: [{ rowId: 'r2' }, { rowId: 'r3' }],
    colIds: ['product', 'status'],
    anchor: { row: { rowId: 'r2' }, colId: 'product' },
};

function content<P extends RowContentParams<Row>>(
    params: Readonly<P>,
    height: number,
): MountedRowContent<Row, P> {
    const element = params.document.createElement('div');
    element.style.height = `${height}px`;
    element.textContent = `Content ${params.data.id}`;
    stats.mounts++;
    return {
        element,
        destroy: (): void => {
            retiredObjects.push(
                { label: `${params.data.id}:element`, ref: new WeakRef(element) },
                { label: `${params.data.id}:data`, ref: new WeakRef(params.data) },
            );
            stats.disposals++;
            element.replaceChildren();
        },
    };
}

async function detail(
    params: Readonly<DetailContentParams<Row>>,
): Promise<MountedRowContent<Row, DetailContentParams<Row>>> {
    params.signal.addEventListener(
        'abort',
        () => {
            stats.aborts++;
        },
        { once: true },
    );
    if (deferDetail) await new Promise<void>((resolve) => pending.push(resolve));
    const mounted = content(params, 180);
    if (!params.signal.aborted) {
        const childHost = params.document.createElement('div');
        childHost.style.cssText = 'height:140px;width:100%';
        mounted.element.append(childHost);
        const childRow = { id: 'child', value: 'Edit child' };
        const instance = new Grid<{ id: string; value: string }>({
            container: childHost,
            ariaLabel: 'WP11 child',
            getRowId: (row): string => row.id,
            rowData: [childRow],
            columnDefs: [{ key: 'id' }, { key: 'value', isEditable: true }],
            cellSelection: { mode: 'range' },
        });
        child = instance;
        params.registerChild({
            destroy: () => {
                retiredObjects.push(
                    { label: 'child:host', ref: new WeakRef(childHost) },
                    { label: 'child:data', ref: new WeakRef(childRow) },
                );
                instance.destroy();
                if (child === instance) child = null;
                stats.childDisposals++;
            },
        });
    }
    return mounted;
}

export function create(): Grid<Row> {
    return new Grid({
        container: host,
        ariaLabel: 'WP11 parent',
        direction: rtl ? 'rtl' : 'ltr',
        getRowId: (row: Row) => row.id,
        rowData: data(),
        rowHeight: 26,
        rowSelection: { mode: 'multiple', showCheckbox: false },
        cellSelection: { mode: 'range' },
        history: {},
        clipboard: {},
        fill: {},
        columnDefs: [
            { key: 'id', pinned: 'start', width: 100 },
            { key: 'team', width: 120, isFilterable: true },
            { key: 'product', width: 180, isEditable: true },
            { key: 'status', width: 120 },
            { key: 'value', width: 700, isSortable: true, isEditable: true },
            { key: 'full', pinned: 'end', width: 90 },
        ],
        variableRowHeights: {
            getHeight: (params): number => {
                if (failHeight) throw new Error('WP11 height failure');
                return params.kind === 'pinned'
                    ? 29.5
                    : params.kind === 'data' && params.data.full
                      ? 64
                      : 21.5 + (params.kind === 'data' ? params.sourceIndex % 3 : 0) * 8;
            },
        },
        getFullWidth: (params): boolean => {
            if (failClassification) throw new Error('WP11 classification failure');
            return params.data.full;
        },
        fullWidthRenderer: (params) => content(params, 64),
        detail: {
            isMaster: () => true,
            estimatedHeight: 180,
            measureHeight: true,
            renderer: detail,
        },
        pinnedRows: {
            top: [{ id: 'top', data: { ...data()[0], id: 'top' } }],
            bottom: [{ id: 'bottom', data: { ...data()[0], id: 'bottom' } }],
        },
        cellSpans: [rectangle],
        diagnostics: {
            onFrame: (): void => {
                stats.frames++;
            },
        },
        onError: (event): void => {
            stats.errors.push(event.message);
        },
    });
}
export let grid = create();
function listen(): void {
    for (const type of [
        'columnStateChanged',
        'pivotChanged',
        'detailChanged',
        'pinnedRowsChanged',
        'cellSpansChanged',
        'sortChanged',
        'filterChanged',
        'paginationChanged',
        'selectionChanged',
        'focusChanged',
        'stateChanged',
        'modelUpdated',
    ] as const)
        grid.addEventListener(type, () => stats.events.push(type));
}
listen();
export function retainLifecycleEvents(): void {
    grid.addEventListener('detailChanged', (event) => retainedEvents.push(event));
    grid.addEventListener('stateChanged', (event) => retainedEvents.push(event));
}
export function recreate(): void {
    grid.destroy();
    retained.push(grid);
    grid = create();
    listen();
}
export function saved(): Readonly<GridState> {
    return grid.getState();
}
export function setFailures(height: boolean, classification: boolean): void {
    failHeight = height;
    failClassification = classification;
}
export function holdDetails(): void {
    deferDetail = true;
}
export function replaceMaster(full: boolean): void {
    grid.applyRowTransaction({ update: [{ rowId: 'r8', data: { ...data()[8], full } }] });
}
window.addEventListener('pagehide', () => {
    grid.destroy();
    releaseDetails();
});

export interface PlainRowGeometry {
    /** Distance between the tops of rows 0/1 and 1/2. */
    steps: number[];
    /** Rendered heights of rows 0, 1 and 2. */
    heights: number[];
    /** The virtual body height. */
    content: number;
    /** The inline row height token on the grid frame. */
    token: string;
    /** Whether the last row is fully inside the viewport after scrolling to the end. */
    lastVisible: boolean;
    lastHeight: number;
}

const frame = (): Promise<void> =>
    new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));

/** Builds a plain grid in a fresh host, optionally under extra CSS, and measures its rows. */
export async function plainRowGeometry(
    options: Partial<GridOptions<Row>>,
    css = '',
): Promise<PlainRowGeometry> {
    const style = document.createElement('style');
    style.textContent = css;
    document.head.append(style);
    const element = document.createElement('div');
    element.style.cssText = 'width: 720px; height: 440px';
    document.body.append(element);
    const created = new Grid<Row>({
        container: element,
        getRowId: (row: Row) => row.id,
        rowData: data(),
        columnDefs: [
            { key: 'id', width: 100 },
            { key: 'value', width: 100 },
        ],
        ...options,
    } as GridOptions<Row>);
    try {
        await frame();
        const row = (index: number): DOMRect =>
            element
                .querySelector(`.grid-body-viewport .grid-row[data-source-index="${index}"]`)!
                .getBoundingClientRect();
        const rows = [row(0), row(1), row(2)];
        const viewport = element.querySelector<HTMLElement>('.grid-body-viewport')!;
        const content = element.querySelector<HTMLElement>('.grid-body-content')!;
        const result = {
            steps: [rows[1].top - rows[0].top, rows[2].top - rows[1].top],
            heights: rows.map((rect) => rect.height),
            content: content.getBoundingClientRect().height,
            token: element
                .querySelector<HTMLElement>('.grid-container')!
                .style.getPropertyValue('--next-grid-row-height'),
        };
        viewport.scrollTop = viewport.scrollHeight;
        await frame();
        await frame();
        const last = row(159);
        const bounds = viewport.getBoundingClientRect();
        return {
            ...result,
            lastVisible:
                last.top >= bounds.top - 0.5 &&
                last.bottom <= bounds.top + viewport.clientHeight + 0.5,
            lastHeight: last.height,
        };
    } finally {
        created.destroy();
        element.remove();
        style.remove();
    }
}
