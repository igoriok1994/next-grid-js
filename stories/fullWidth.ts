import type {
    Grid,
    GridOptions,
    GridState,
    MountedRowContent,
    RowContentParams,
    RowSource,
    RemoteDataOptions,
    RemoteDatasource,
} from '../src';
import { createStoryGrid, sourceStorySelection } from './lifecycle';

type Source = 'client' | 'grouped' | 'direct' | 'infinite';
interface Shipment {
    id: number;
    product: string;
    region: string;
    quantity: number;
    status: 'Review' | 'Ready';
}
interface Options {
    source?: Source;
    fixed?: boolean;
    direction?: 'ltr' | 'rtl';
}

type SourceOptions =
    | { rowData: readonly Shipment[] }
    | {
          rowData: readonly Shipment[];
          rowGrouping: { columns: readonly string[] };
          defaultExpandedDepth: 'all';
      }
    | { rowSource: RowSource<Shipment> }
    | {
          rowModelType: 'infinite';
          remoteOptions: RemoteDataOptions;
          datasource: RemoteDatasource<Shipment>;
      };

function shipment(index: number): Shipment {
    return {
        id: index + 1,
        product: `Shipment ${index + 1}`,
        region: index % 2 ? 'South' : 'North',
        quantity: (index % 24) + 1,
        status: index % 7 === 0 ? 'Review' : 'Ready',
    };
}

function content(
    params: Readonly<RowContentParams<Shipment>>,
    review: (row: Shipment) => void,
    expanded: Set<number>,
): MountedRowContent<Shipment, RowContentParams<Shipment>> {
    const doc = params.document;
    let current: Readonly<RowContentParams<Shipment>> | null = params;
    const element = doc.createElement('section');
    element.className = 'next-grid-full-width-content';
    const heading = doc.createElement('div');
    heading.className = 'next-grid-full-width-heading';
    const title = doc.createElement('strong');
    const badge = doc.createElement('span');
    badge.className = 'next-grid-showcase-badge';
    badge.dataset.tone = 'amber';
    badge.textContent = 'Awaiting clearance';
    heading.append(title, badge);
    const description = doc.createElement('p');
    const documents = doc.createElement('ul');
    documents.hidden = !expanded.has(params.data.id);
    documents.id = `shipment-documents-${params.data.id}-${params.mountGeneration}`;
    for (const name of ['Packing list', 'Compliance certificate', 'Delivery receipt']) {
        const item = doc.createElement('li');
        item.textContent = name;
        documents.append(item);
    }
    const actions = doc.createElement('div');
    actions.className = 'next-grid-full-width-actions';
    const expand = doc.createElement('button');
    expand.type = 'button';
    expand.textContent = documents.hidden ? 'Show documents' : 'Hide documents';
    expand.setAttribute('aria-expanded', String(!documents.hidden));
    expand.setAttribute('aria-controls', documents.id);
    const resolve = doc.createElement('button');
    resolve.type = 'button';
    resolve.textContent = 'Mark reviewed';
    const toggle = (): void => {
        if (!current) return;
        documents.hidden = !documents.hidden;
        if (documents.hidden) expanded.delete(current.data.id);
        else expanded.add(current.data.id);
        expand.textContent = documents.hidden ? 'Show documents' : 'Hide documents';
        expand.setAttribute('aria-expanded', String(!documents.hidden));
    };
    const accept = (): void => {
        if (current) review(current.data);
    };
    expand.addEventListener('click', toggle);
    resolve.addEventListener('click', accept);
    actions.append(expand, resolve);
    element.append(heading, description, documents, actions);
    const paint = (): void => {
        if (!current) return;
        title.textContent = `${current.data.product}: delivery exception`;
        description.textContent = `${current.data.region} distribution | ${current.data.quantity} packages. The compliance certificate needs a final review before dispatch.`;
    };
    paint();
    return {
        element,
        update: (next): void => {
            current = next;
            paint();
        },
        destroy: (): void => {
            current = null;
            expand.removeEventListener('click', toggle);
            resolve.removeEventListener('click', accept);
            element.replaceChildren();
        },
    };
}

export function renderFullWidthStory(options: Readonly<Options> = {}): HTMLElement {
    const source = options.source ?? 'client';
    const local = source === 'client' || source === 'grouped';
    const count = local ? 300 : source === 'direct' ? 1_000_000 : 100_000;
    const changes = new Map<number, Shipment>();
    const expanded = new Set<number>();
    const at = (index: number): Shipment => changes.get(index + 1) ?? shipment(index);
    const wrapper = document.createElement('div');
    wrapper.className = 'next-grid-story next-grid-full-width-story';
    const tools = document.createElement('div');
    tools.className = 'next-grid-story-toolbar';
    const host = document.createElement('div');
    host.className = 'next-grid-full-width-host';
    const status = document.createElement('output');
    status.className = 'next-grid-story-status';
    status.setAttribute('role', 'status');
    status.setAttribute('aria-label', 'Shipment summary');
    wrapper.append(tools, host, status);
    // Initial model events can run before createStoryGrid returns its owner.
    let grid: Grid<Shipment> | undefined = undefined;
    let saved: Readonly<GridState> | undefined;
    let failure: string | null = null;
    const summarize = (): void => {
        if (!grid) return;
        if (failure) {
            status.textContent = `Error: ${failure}`;
            return;
        }
        const selected = sourceStorySelection(grid.getSelectionState()).rowIds.length;
        const remote = grid.getDatasourceState();
        status.textContent = `${count.toLocaleString('en-US')} shipments | ${selected} selected${remote ? ` | ${remote.loadedRows} loaded` : ''}`;
    };
    const command = (name: string, action: () => void): HTMLButtonElement => {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = name;
        button.addEventListener('click', () => {
            try {
                action();
                summarize();
            } catch (error) {
                failure = error instanceof Error ? error.message : String(error);
                status.textContent = `Error: ${failure}`;
            }
        });
        tools.append(button);
        return button;
    };
    const directSource = (): NonNullable<GridOptions<Shipment>['rowSource']> => ({
        getRowCount: (): number => count,
        getRow: (index): Shipment | undefined =>
            index >= 0 && index < count ? at(index) : undefined,
        getRowIndexById: (id): number | undefined => {
            const index = Number(id) - 1;
            return Number.isSafeInteger(index) && index >= 0 && index < count ? index : undefined;
        },
    });
    const data: SourceOptions =
        source === 'direct'
            ? { rowSource: directSource() }
            : source === 'infinite'
              ? {
                    rowModelType: 'infinite',
                    remoteOptions: {
                        initialRowCount: { kind: 'known', count },
                        blockSize: 60,
                        maxBlocks: 4,
                        prefetchBlocks: 0,
                    },
                    datasource: {
                        getRows: async (request) => ({
                            startRow: request.startRow,
                            rows: Array.from(
                                {
                                    length: Math.max(
                                        0,
                                        Math.min(count, request.endRow) - request.startRow,
                                    ),
                                },
                                (_, index) => at(request.startRow + index),
                            ),
                            rowCount: { kind: 'final' as const, count },
                        }),
                    },
                }
              : source === 'grouped'
                ? {
                      rowData: Array.from({ length: count }, (_, index) => at(index)),
                      rowGrouping: { columns: ['region'] },
                      defaultExpandedDepth: 'all',
                  }
                : { rowData: Array.from({ length: count }, (_, index) => at(index)) };
    const review = (row: Shipment): void => {
        if (!grid) return;
        const next: Shipment = { ...row, status: 'Ready' };
        changes.set(row.id, next);
        if (local) grid.applyRowTransaction({ update: [{ rowId: String(row.id), data: next }] });
        else grid.refreshRows();
    };
    grid = createStoryGrid<Shipment>({
        container: host,
        ...data,
        ariaLabel: 'Shipment exceptions',
        direction: options.direction ?? 'ltr',
        getRowId: (row): string => String(row.id),
        rowSelection: { mode: 'multiple', showCheckbox: true, checkboxColId: 'product' },
        cellSelection: { mode: 'range' },
        columnDefs: [
            { key: 'id', name: 'ID', width: 90, pinned: 'start', isSortable: local },
            { key: 'product', name: 'Shipment', width: 1000, isSortable: local },
            { key: 'quantity', name: 'Packages', width: 120 },
            { key: 'region', name: 'Region', width: 130, isSortable: local },
            { key: 'status', name: 'Status', width: 130, pinned: 'end' },
        ],
        getFullWidth: ({ data: row }): boolean => row.status === 'Review',
        rowHeightBounds: { maxHeight: 280 },
        ...(options.fixed
            ? { fullWidthHeight: { estimatedHeight: 112, measureHeight: false } }
            : {}),
        fullWidthRenderer: (params) => content(params, review, expanded),
        onSelectionChanged: summarize,
        onModelUpdated: summarize,
        onError: (event): void => {
            failure = event.message;
            status.textContent = `Error: ${failure}`;
        },
    });
    const exception = (): number => {
        for (let index = 0; index < Math.min(count, 60); index += 7)
            if (at(index).status === 'Review') return index + 1;
        return 1;
    };
    command('Focus exception', () => {
        grid!.setFocusedFullWidthRow({ rowId: String(exception()) });
    });
    command('Select exception', () => {
        grid!.setRowSelected({ rowId: String(exception()) }, true);
    });
    command('Recalculate heights', () => grid!.resetRowHeights());
    command('Reload shipments', () => {
        failure = null;
        changes.clear();
        expanded.clear();
        if (local) grid!.setRowData(Array.from({ length: count }, (_, index) => at(index)));
        else if (source === 'direct') grid!.setRowSource(directSource());
        else grid!.refreshRows();
    });
    command('Save view', () => {
        saved = grid!.getState();
        restore.disabled = false;
    });
    const restore = command('Restore view', () => {
        if (saved) grid!.applyState(saved);
    });
    restore.disabled = true;
    const compact = document.createElement('label');
    compact.className = 'next-grid-story-toggle';
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.addEventListener('change', () =>
        wrapper.classList.toggle('is-compact', checkbox.checked),
    );
    compact.append(checkbox, 'Compact view');
    tools.append(compact);
    summarize();
    return wrapper;
}
