import {
    type MountedRowContent,
    type RowContentParams,
    type RowSource,
    type RemoteDatasource,
    type RemoteDataOptions,
    type ViewportDatasource,
    type ViewportDataOptions,
    type ViewportConsumer,
    type ViewportRowsRequest,
    type ViewportSubscription,
    type RemoteRowsResult,
} from '../../../src';
import { SourceFixtureGrid as Grid } from './SourceFixtureGrid';
import { encodeHierarchyKey } from '../../../src/data/hierarchy/HierarchyKey';
import { GridRowHeightController } from '../../../src/grid/GridRowHeightController';
import { GridCommandPipeline } from '../../../src/grid/GridCommandPipeline';
import { ViewportRowModel } from '../../../src/model/ViewportRowModel';
import { ViewportModel } from '../../../src/rendering/ViewportModel';

export type FullWidthMode =
    | 'flat'
    | 'grouped'
    | 'path'
    | 'nested'
    | 'direct'
    | 'infinite'
    | 'serverSide'
    | 'viewport'
    | 'server-grouped';
interface Row {
    id: string;
    team: string;
    height: number;
    children?: readonly Row[];
}
type MatrixSource =
    | { rowData: readonly Row[] }
    | { rowSource: RowSource<Row> }
    | {
          rowModelType: 'infinite' | 'serverSide';
          remoteOptions: RemoteDataOptions;
          datasource: RemoteDatasource<Row>;
      }
    | {
          rowModelType: 'viewport';
          viewportOptions: ViewportDataOptions;
          viewportDatasource: ViewportDatasource<Row>;
      };

export async function verifyFullWidthSourceReplacement(): Promise<{
    heights: number[];
    retired: boolean;
    mounted: number;
    disposed: number;
    errors: string[];
}> {
    const host = document.createElement('div');
    host.style.cssText = 'width:640px;height:240px';
    document.body.append(host);
    const roots: HTMLElement[] = [],
        heights: number[] = [],
        errors: string[] = [];
    let disposed = 0,
        grid: Grid<Row> | undefined;
    const row = (id: string, height: number): Row => ({ id, height, team: 'North' });
    try {
        grid = new Grid<Row>({
            container: host,
            rowData: [row('a', 50)],
            columnDefs: [{ key: 'id' }],
            getRowId: (value): string => value.id,
            getFullWidth: (): boolean => true,
            fullWidthRenderer: (params): MountedRowContent<Row, RowContentParams<Row>> => {
                const element = document.createElement('div');
                element.style.height = `${params.data.height}px`;
                roots.push(element);
                return {
                    element,
                    update: (): void => {},
                    destroy: (): void => {
                        disposed++;
                    },
                };
            },
            onError: (event): void => {
                errors.push(event.message);
            },
        });
        const sample = async (): Promise<void> => {
            for (let i = 0; i < 12; i++)
                await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
            heights.push(
                host
                    .querySelector<HTMLElement>(
                        '.grid-row-content-shell:not([hidden]) .grid-row-content-inner',
                    )!
                    .getBoundingClientRect().height,
            );
        };
        await sample();
        for (const height of [50, 70]) {
            grid.setRowSource({
                getRowCount: (): number => 1,
                getRow: (): Row => row('a', height),
                getRowIndexById: (): number => 0,
            });
            await sample();
        }
        grid.setRowData([row('b', 40)]);
        await sample();
        const result = {
            heights,
            retired: roots.slice(0, -1).every((root) => !root.isConnected),
            mounted: roots.length,
            disposed: 0,
            errors,
        };
        grid.destroy();
        grid = undefined;
        result.disposed = disposed;
        return result;
    } finally {
        grid?.destroy();
        host.remove();
    }
}

export async function verifyFullWidthLazyEndpoints(
    direction: 'ltr' | 'rtl',
    enabled = true,
): Promise<{
    endpoints: string[];
    reads: number;
    shells: number;
    retained: boolean;
    laneClear: boolean;
    scaled: boolean;
    observations: number;
    mounted: number;
    disposed: number;
    remaining: number;
    errors: string[];
}> {
    const count = 2_000_000;
    const host = document.createElement('div');
    host.style.cssText = 'width:900px;height:260px';
    document.body.prepend(host);
    const Native = window.ResizeObserver;
    let observations = 0,
        reads = 0,
        mounted = 0,
        disposed = 0;
    const errors: string[] = [],
        endpoints: string[] = [];
    window.ResizeObserver = class extends Native {
        override observe(target: Element, options?: ResizeObserverOptions): void {
            if (host.contains(target) && target.classList.contains('grid-row-content-inner'))
                observations++;
            super.observe(target, options);
        }
    };
    let grid: Grid<Row> | undefined;
    try {
        grid = new Grid<Row>({
            container: host,
            direction,
            rowHeight: 13.5,
            rowSource: {
                getRowCount: (): number => count,
                getRow: (index): Row => {
                    reads++;
                    return { id: String(index), team: 'North', height: 80 };
                },
                getRowIndexById: (id): number | undefined => {
                    const index = Number(id);
                    return Number.isSafeInteger(index) && index >= 0 && index < count
                        ? index
                        : undefined;
                },
            },
            getRowId: (row): string => row.id,
            columnDefs: [
                { key: 'id', width: 100, pinned: 'start' },
                { key: 'team', width: 1400 },
                { key: 'height', width: 100, pinned: 'end' },
            ],
            ...(enabled
                ? {
                      getFullWidth: (
                          params: Readonly<import('../../../src').RealRowParams<Row>>,
                      ): boolean => params.data.id === '0' || params.data.id === String(count - 1),
                      fullWidthHeight: { estimatedHeight: 80, measureHeight: false },
                      fullWidthRenderer: (
                          params: Readonly<RowContentParams<Row>>,
                      ): MountedRowContent<Row, RowContentParams<Row>> => {
                          mounted++;
                          const element = document.createElement('div');
                          element.textContent = params.data.id;
                          return {
                              element,
                              destroy: (): void => {
                                  disposed++;
                              },
                          };
                      },
                  }
                : {}),
            onError: (event): void => {
                errors.push(event.message);
            },
        });
        const settle = async (): Promise<void> => {
            for (let i = 0; i < 12; i++)
                await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
        };
        await settle();
        const owner = host.querySelector<HTMLElement>('.grid-body-viewport')!;
        const shells = [...host.querySelectorAll<HTMLElement>('.grid-row-content-shell')];
        let laneClear = true;
        for (const last of [false, true, false]) {
            owner.scrollTop = last ? owner.scrollHeight : 0;
            await settle();
            const content = host.querySelector<HTMLElement>(
                '.grid-row-content-shell:not([hidden])',
            );
            endpoints.push(
                enabled
                    ? (content?.textContent ?? 'missing')
                    : String(host.querySelectorAll('.grid-row-content-shell').length),
            );
            if (content) {
                const box = content.getBoundingClientRect(),
                    viewport = owner.getBoundingClientRect();
                laneClear &&= box.right <= viewport.left + owner.clientWidth + 1 && box.width > 800;
                if (Math.abs(box.height - 80) > 1)
                    throw new Error('Incorrect endpoint full-width height');
            }
        }
        const result = {
            endpoints,
            reads,
            shells: shells.length,
            retained:
                shells.every((element) => element.isConnected) &&
                host.querySelectorAll('.grid-row-content-shell').length === shells.length,
            laneClear,
            scaled: owner.scrollHeight <= 16_000_001,
            observations,
            mounted,
            disposed: 0,
            remaining: 0,
            errors,
        };
        grid.destroy();
        grid = undefined;
        result.disposed = disposed;
        result.remaining = host.querySelectorAll('.grid-row-content-shell').length;
        return result;
    } finally {
        grid?.destroy();
        host.remove();
        window.ResizeObserver = Native;
    }
}

/** Real Grid admission, not a lower-level renderer or a production staging flag. */
export async function verifyFullWidthMatrix(
    mode: FullWidthMode,
    measured = true,
): Promise<{
    mode: FullWidthMode;
    heights: number[];
    focused: boolean;
    cellFocused: boolean;
    cellError: string;
    selected: readonly string[];
    errors: string[];
    addresses: string[];
    classified: string[];
    requests: number;
    reads: number;
    live: number;
    disposed: number;
    remaining: number;
    observations: number;
    remainingObservations: number;
}> {
    const host = document.createElement('div');
    host.style.cssText = 'width:640px;height:260px';
    host.dataset.wp3Matrix = mode;
    const style = document.createElement('style');
    style.textContent = '[data-wp3-matrix] .grid-row-content-shell{padding:0;border:0}';
    document.head.append(style);
    document.body.append(host);
    const Native = window.ResizeObserver;
    const observed = new Set<Element>();
    let observations = 0;
    window.ResizeObserver = class extends Native {
        private readonly owned = new Set<Element>();
        override observe(target: Element, options?: ResizeObserverOptions): void {
            if (host.contains(target) && target.classList.contains('grid-row-content-inner')) {
                observed.add(target);
                this.owned.add(target);
                observations++;
            }
            super.observe(target, options);
        }
        override unobserve(target: Element): void {
            observed.delete(target);
            this.owned.delete(target);
            super.unobserve(target);
        }
        override disconnect(): void {
            for (const target of this.owned) observed.delete(target);
            this.owned.clear();
            super.disconnect();
        }
    };
    const data: readonly Row[] = [
        { id: 'a', team: 'North', height: 26 },
        { id: 'b', team: 'North', height: 50 },
        { id: 'c', team: 'North', height: 26 },
    ];
    let requests = 0,
        reads = 0,
        mounted = 0,
        disposed = 0,
        version = 0;
    const errors: string[] = [],
        addresses: string[] = [],
        classified: string[] = [];
    const source: MatrixSource =
        mode === 'direct'
            ? {
                  rowSource: {
                      getRowCount: (): number => data.length,
                      getRow: (index): Row | undefined => {
                          reads++;
                          return data[index];
                      },
                      getRowIndexById: (id): number | undefined => {
                          const index = data.findIndex((row) => row.id === id);
                          return index < 0 ? undefined : index;
                      },
                  },
              }
            : mode === 'viewport'
              ? {
                    rowModelType: 'viewport',
                    viewportOptions: { initialRowCount: { kind: 'known', count: 3 } },
                    viewportDatasource: {
                        connect: (consumer) => ({
                            setViewport: (request): void => {
                                requests++;
                                consumer.push({
                                    generation: request.generation,
                                    version: ++version,
                                    startRow: request.firstRow,
                                    rows: data.slice(request.firstRow, request.lastRow + 1),
                                    rowCount: { kind: 'final', count: 3 },
                                });
                            },
                            destroy: (): void => {},
                        }),
                    },
                }
              : mode === 'infinite' || mode === 'serverSide' || mode === 'server-grouped'
                ? {
                      rowModelType: mode === 'infinite' ? 'infinite' : 'serverSide',
                      remoteOptions: {
                          initialRowCount: {
                              kind: 'known',
                              count: mode === 'server-grouped' ? 1 : 3,
                          },
                          blockSize: 4,
                          prefetchBlocks: 0,
                      },
                      datasource: {
                          getRows: async (request): Promise<RemoteRowsResult<Row>> => {
                              requests++;
                              if (mode === 'server-grouped') {
                                  const root = request.groupKeys.length === 0;
                                  return {
                                      startRow: request.startRow,
                                      rowCount: { kind: 'final' as const, count: root ? 1 : 3 },
                                      nodes: root
                                          ? [
                                                {
                                                    kind: 'group' as const,
                                                    key: encodeHierarchyKey('North'),
                                                    label: 'North',
                                                    childCount: {
                                                        kind: 'final' as const,
                                                        count: 3,
                                                    },
                                                },
                                            ]
                                          : data
                                                .slice(request.startRow, request.endRow)
                                                .map((row) => ({
                                                    kind: 'leaf' as const,
                                                    data: row,
                                                })),
                                  };
                              }
                              return {
                                  startRow: request.startRow,
                                  rows: data.slice(request.startRow, request.endRow),
                                  rowCount: { kind: 'final' as const, count: 3 },
                              };
                          },
                      },
                  }
                : {
                      rowData: mode === 'nested' ? [{ ...data[0], children: data.slice(1) }] : data,
                  };
    let grid: Grid<Row> | undefined;
    try {
        grid = new Grid<Row>({
            container: host,
            ...source,
            columnDefs: [
                { key: 'id', width: 80, pinned: 'start' },
                { key: 'team', width: 1000, isEditable: true },
                { key: 'height', width: 80, pinned: 'end' },
            ],
            getRowId: (row): string => row.id,
            ...(measured ? {} : { fullWidthHeight: { measureHeight: false } }),
            rowSelection: { mode: 'multiple' },
            cellSelection: { mode: 'range' },
            ...(mode === 'grouped' || mode === 'server-grouped'
                ? { rowGrouping: { columns: ['team'] }, defaultExpandedDepth: 'all' as const }
                : mode === 'path'
                  ? {
                        treeData: {
                            getDataPath: (row: Row): readonly string[] => ['root', row.id],
                        },
                        defaultExpandedDepth: 'all' as const,
                    }
                  : mode === 'nested'
                    ? {
                          treeData: {
                              getChildren: (row: Row): readonly Row[] | undefined => row.children,
                              getTreeKey: (row: Row): string => row.id,
                          },
                          defaultExpandedDepth: 'all' as const,
                      }
                    : {}),
            getFullWidth: (params): boolean => {
                classified.push(params.data.id);
                addresses.push(JSON.stringify(params.address));
                return params.data.id === 'b';
            },
            fullWidthRenderer: (params): MountedRowContent<Row, RowContentParams<Row>> => {
                mounted++;
                const element = document.createElement('div');
                element.style.height = `${params.data.height}px`;
                element.textContent = params.data.id;
                return {
                    element,
                    update: (next): void => {
                        element.style.height = `${next.data.height}px`;
                    },
                    destroy: (): void => {
                        disposed++;
                    },
                };
            },
            onError: (event): void => {
                errors.push(event.message);
            },
        });
        const settle = async (): Promise<void> => {
            for (let index = 0; index < 16; index++)
                await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
        };
        await settle();
        const heights = [
            ...host.querySelectorAll<HTMLElement>('.grid-row-content-shell:not([hidden])'),
        ].map((element) => element.getBoundingClientRect().height);
        const focused = grid.setFocusedFullWidthRow(
            { rowId: 'b' },
            { focusDom: false, ensureVisible: false },
        );
        const cellFocused = grid.setFocusedCell(
            { row: { rowId: 'b' }, colId: 'team' },
            { focusDom: false, ensureVisible: false },
        );
        let cellError = '';
        try {
            grid.setCellRange(
                { row: { rowId: 'a' }, colId: 'team' },
                { row: { rowId: 'c' }, colId: 'team' },
            );
        } catch (cause) {
            cellError = cause instanceof Error ? cause.name : String(cause);
        }
        grid.setRowSelected({ rowId: 'b' }, true);
        const selected = grid.getSelectionState().rowIds;
        const live = mounted;
        grid.destroy();
        grid = undefined;
        return {
            mode,
            heights,
            focused,
            cellFocused,
            cellError,
            selected,
            errors,
            addresses,
            classified,
            requests,
            reads,
            live,
            disposed,
            remaining: host.querySelectorAll('.grid-row-content-shell').length,
            observations,
            remainingObservations: observed.size,
        };
    } finally {
        grid?.destroy();
        window.ResizeObserver = Native;
        host.remove();
        style.remove();
    }
}

export async function verifyFullWidthAvailability(newerDuringMeasurement = false): Promise<{
    focus: unknown;
    ranges: number;
    selected: readonly string[];
    height: number;
    events: number;
    errors: string[];
    injected: boolean;
    pendingAtInjection: number | null;
    pendingAfterCorrection: boolean;
    newerEvents: number;
}> {
    const host = document.createElement('div');
    host.style.cssText = 'width:640px;height:260px';
    document.body.append(host);
    let consumer: Readonly<ViewportConsumer<Row>> | undefined;
    let request: Readonly<ViewportRowsRequest> | undefined;
    let remoteHeight = 50;
    let injected = false;
    let pendingAtInjection: number | null = null;
    let pendingAfterCorrection = false;
    let pipeline: GridCommandPipeline<Row> | undefined;
    let version = 0,
        full = false,
        events = 0;
    const errors: string[] = [];
    const push = (): void => {
        if (!consumer || !request) throw new Error('Missing viewport consumer');
        consumer.push({
            generation: request.generation,
            version: ++version,
            startRow: 0,
            rows: ['a', 'b', 'c'].map((id) => ({
                id,
                team: 'North',
                height: full && id === 'b' ? remoteHeight : 26,
            })),
            rowCount: { kind: 'final', count: 3 },
        });
    };
    const settle = async (): Promise<void> => {
        for (let index = 0; index < 16; index++)
            await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    };
    let grid: Grid<Row> | undefined;
    try {
        grid = new Grid<Row>({
            container: host,
            columnDefs: [{ key: 'id' }, { key: 'team' }],
            getRowId: (row): string => row.id,
            rowModelType: 'viewport',
            viewportOptions: { initialRowCount: { kind: 'known', count: 3 } },
            viewportDatasource: {
                connect: (next): ViewportSubscription => {
                    consumer = next;
                    return {
                        setViewport: (nextRequest): void => {
                            request = nextRequest;
                            push();
                        },
                        destroy: (): void => {},
                    };
                },
            },
            rowSelection: { mode: 'multiple' },
            cellSelection: { mode: 'range' },
            getFullWidth: (params): boolean => params.data.height >= 50,
            fullWidthRenderer: (params): MountedRowContent<Row, RowContentParams<Row>> => {
                const element = document.createElement('div');
                element.style.height = params.data.height + 'px';
                return { element, destroy: (): void => {} };
            },
            onDatasourceChanged: (): void => {
                events++;
            },
            onError: (event): void => {
                errors.push(event.message);
            },
            diagnostics: {
                onFrame: (): void => {
                    const model = pipeline?.getRowModel();
                    if (
                        injected &&
                        model instanceof ViewportRowModel &&
                        model.getPendingDatasourceRevision() === pendingAtInjection
                    )
                        pendingAfterCorrection = true;
                },
            },
        });
        const owner = Reflect.get(grid, 'commandPipeline');
        if (!(owner instanceof GridCommandPipeline)) throw new Error('Missing command owner');
        pipeline = owner;
        await settle();
        grid.setCellRange(
            { row: { rowId: 'b' }, colId: 'team' },
            { row: { rowId: 'c' }, colId: 'team' },
        );
        grid.setRowSelected({ rowId: 'b' }, true);
        grid.setFocusedCell(
            { row: { rowId: 'b' }, colId: 'team' },
            { focusDom: false, ensureVisible: false },
        );
        const before = events;
        full = true;
        push();
        await settle();
        const beforeNewer = events;
        if (newerDuringMeasurement) {
            const heights = Reflect.get(grid, 'rowHeightController');
            if (!(heights instanceof GridRowHeightController))
                throw new Error('Missing height owner');
            const prepare = GridRowHeightController.prototype.prepareMeasuredHeights;
            GridRowHeightController.prototype.prepareMeasuredHeights = function (
                ...args
            ): ReturnType<typeof prepare> {
                const candidate = prepare.apply(this, args);
                if (candidate && this === heights && !injected) {
                    injected = true;
                    remoteHeight = 70;
                    push();
                    const model = pipeline!.getRowModel();
                    if (!(model instanceof ViewportRowModel))
                        throw new Error('Missing viewport owner');
                    pendingAtInjection = model.getPendingDatasourceRevision();
                }
                return candidate;
            };
            try {
                const element = host.querySelector<HTMLElement>('.grid-row-content-inner > div');
                if (!element) throw new Error('Missing mounted content');
                element.style.height = '80px';
                await settle();
            } finally {
                GridRowHeightController.prototype.prepareMeasuredHeights = prepare;
            }
        }
        return {
            focus: grid.getFocusPosition(),
            ranges: grid.getSelectionState().ranges.length,
            selected: grid.getSelectionState().rowIds,
            events: events - before,
            errors,
            injected,
            pendingAtInjection,
            pendingAfterCorrection,
            newerEvents: events - beforeNewer,
            height:
                host
                    .querySelector<HTMLElement>('.grid-row-content-shell:not([hidden])')
                    ?.getBoundingClientRect().height ?? 0,
        };
    } finally {
        grid?.destroy();
        host.remove();
    }
}

export async function verifyFullWidthSourceTransitions(mode: 'infinite' | 'viewport'): Promise<{
    page: { heights: number[]; focus: unknown };
    query: { heights: number[]; focus: unknown };
    refresh: { heights: number[]; focus: unknown };
    errors: string[];
    pageFocus: unknown;
    queryClassifications: number;
    refreshClassifications: number;
}> {
    const host = document.createElement('div');
    host.style.cssText = 'width:640px;height:240px';
    document.body.append(host);
    const rows = ['a', 'b', 'c', 'd', 'e', 'f'].map(
        (id): Row => ({ id, team: 'North', height: id === 'b' || id === 'f' ? 80 : 26 }),
    );
    let version = 0;
    const source: MatrixSource =
        mode === 'infinite'
            ? {
                  rowModelType: 'infinite',
                  remoteOptions: {
                      initialRowCount: { kind: 'known', count: 6 },
                      blockSize: 6,
                      prefetchBlocks: 0,
                  },
                  datasource: {
                      getRows: async (request): Promise<RemoteRowsResult<Row>> =>
                          request.quickFilter
                              ? new Promise<RemoteRowsResult<Row>>(() => {})
                              : {
                                    startRow: request.startRow,
                                    rows: rows.slice(request.startRow, request.endRow),
                                    rowCount: { kind: 'final', count: 6 },
                                },
                  },
              }
            : {
                  rowModelType: 'viewport',
                  viewportOptions: { initialRowCount: { kind: 'known', count: 6 } },
                  viewportDatasource: {
                      connect: (consumer): ViewportSubscription => ({
                          setViewport: (request): void => {
                              if (!request.quickFilter)
                                  consumer.push({
                                      generation: request.generation,
                                      version: ++version,
                                      startRow: request.firstRow,
                                      rows: rows.slice(request.firstRow, request.lastRow + 1),
                                      rowCount: { kind: 'final', count: 6 },
                                  });
                          },
                          destroy: (): void => {},
                      }),
                  },
              };
    const errors: string[] = [];
    let classifications = 0;
    let grid: Grid<Row> | undefined;
    const settle = async (): Promise<void> => {
        for (let i = 0; i < 12; i++)
            await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    };
    try {
        grid = new Grid<Row>({
            container: host,
            ...source,
            columnDefs: [{ key: 'id' }, { key: 'team' }],
            getRowId: (row): string => row.id,
            initialState: { version: 1, pagination: { enabled: true, page: 0, pageSize: 3 } },
            getFullWidth: (params): boolean => {
                classifications++;
                return params.data.height === 80;
            },
            fullWidthHeight: { estimatedHeight: 80, measureHeight: false },
            fullWidthRenderer: (params): MountedRowContent<Row, RowContentParams<Row>> => {
                const element = document.createElement('div');
                element.textContent = params.data.id;
                return { element, destroy: (): void => {} };
            },
            onError: (event): void => {
                errors.push(event.message);
            },
        });
        const viewport = Reflect.get(grid, 'viewportModel');
        if (!(viewport instanceof ViewportModel)) throw new Error('Missing viewport owner');
        const snapshot = (): { heights: number[]; focus: unknown } => ({
            heights: [0, 1, 2].map((rank) => viewport.getRowGeometry(3).heightOf(rank)),
            focus: grid!.getFocusPosition(),
        });
        await settle();
        grid.applyState({
            version: 5,
            pagination: { enabled: true, page: 1, pageSize: 3 },
            focus: { kind: 'fullWidth', row: { rowId: 'e' }, preferredColId: 'team' },
        });
        const page = snapshot();
        grid.applyState({
            version: 5,
            focus: { kind: 'fullWidth', row: { rowId: 'f' }, preferredColId: 'team' },
        });
        const pageFocus = grid.getFocusPosition();
        await settle();
        grid.setPaginationState({ enabled: true, page: 0, pageSize: 3 });
        await settle();
        if (!grid.setFocusedFullWidthRow({ rowId: 'b' }, { focusDom: false, ensureVisible: false }))
            throw new Error('Missing original full-width row');
        const saved = grid.getState().focus;
        const beforeQuery = classifications;
        grid.applyState({ version: 5, quickFilter: 'new', focus: saved });
        const query = snapshot();
        const queryClassifications = classifications - beforeQuery;
        await settle();
        const beforeRefresh = classifications;
        grid.refreshRows();
        const refresh = snapshot();
        const refreshClassifications = classifications - beforeRefresh;
        await settle();
        return {
            page,
            query,
            refresh,
            errors,
            pageFocus,
            queryClassifications,
            refreshClassifications,
        };
    } finally {
        grid?.destroy();
        host.remove();
    }
}

export async function verifyFullWidthHierarchyReset(filtered = false): Promise<{
    ranges: number;
    selected: readonly string[];
    cellError: string;
    frozen: number;
    recovered: number;
    focusPreserved: boolean;
    modelEvents: number;
    errors: string[];
}> {
    const host = document.createElement('div');
    host.style.cssText = 'width:640px;height:240px';
    host.dataset.wp3Reset = 'true';
    document.body.append(host);
    const style = document.createElement('style');
    style.textContent = '[data-wp3-reset] .grid-row-content-shell{border:0;padding:0}';
    document.head.append(style);
    let hierarchical = false,
        target = 'b',
        modelEvents = 0;
    const errors: string[] = [],
        elements = new Map<string, HTMLElement>();
    const settle = async (): Promise<void> => {
        for (let i = 0; i < 12; i++)
            await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    };
    let grid: Grid<Row> | undefined;
    try {
        grid = new Grid<Row>({
            container: host,
            rowData: ['a', 'b', 'c'].map((id): Row => ({ id, team: 'North', height: 50 })),
            columnDefs: [{ key: 'id' }, { key: 'team' }],
            getRowId: (row): string => row.id,
            rowSelection: { mode: 'multiple', retainHiddenSelection: true },
            cellSelection: { mode: 'range' },
            getFullWidth: (params): boolean => {
                if (hierarchical && (!('kind' in params.address) || params.address.kind !== 'node'))
                    throw new Error('Non-canonical hierarchy callback address');
                return params.data.id === target;
            },
            fullWidthRenderer: (params): MountedRowContent<Row, RowContentParams<Row>> => {
                const element = document.createElement('div');
                element.style.height = '50px';
                elements.set(params.data.id, element);
                return {
                    element,
                    update: (): void => {},
                    destroy: (): void => {
                        elements.delete(params.data.id);
                    },
                };
            },
            onModelUpdated: (): void => {
                modelEvents++;
            },
            onError: (event): void => {
                errors.push(event.message);
            },
        });
        await settle();
        grid.setCellRange(
            { row: { rowId: 'a' }, colId: 'id' },
            { row: { rowId: 'a' }, colId: 'team' },
        );
        grid.setRowSelected({ rowId: 'a' }, true);
        const flat = grid.getSelectionState();
        hierarchical = true;
        grid.setRowGrouping({ columns: ['team'] });
        await settle();
        if (filtered) {
            grid.setQuickFilter('missing');
            await settle();
        }
        grid.applySelectionState(flat);
        target = 'a';
        const before = modelEvents;
        grid.resetRowHeights([{ rowId: 'a' }]);
        const ranges = grid.getSelectionState().ranges.length,
            selected = grid.getSelectionState().rowIds;
        let cellError = '';
        try {
            grid.applySelectionState(flat);
        } catch (cause) {
            cellError = cause instanceof Error ? cause.name : String(cause);
        }
        const resetEvents = modelEvents - before;
        if (filtered) {
            grid.setQuickFilter('');
            await settle();
        }
        grid.expandAllGroups();
        await settle();
        if (!grid.setFocusedFullWidthRow({ rowId: 'a' }, { focusDom: false, ensureVisible: false }))
            throw new Error('Missing full-width hierarchy row');
        const element = elements.get('a');
        if (!element) throw new Error('Missing measured hierarchy content');
        for (const value of [40, 30, 20]) {
            element.style.height = value + 'px';
            await settle();
        }
        const height = (): number =>
            host
                .querySelector<HTMLElement>('.grid-row-content-shell:not([hidden])')!
                .getBoundingClientRect().height;
        const frozen = height();
        const focus = grid.getFocusPosition();
        grid.resetRowHeights([{ rowId: 'a' }]);
        await settle();
        return {
            ranges,
            selected,
            cellError,
            frozen,
            recovered: height(),
            focusPreserved: JSON.stringify(grid.getFocusPosition()) === JSON.stringify(focus),
            modelEvents: resetEvents,
            errors,
        };
    } finally {
        grid?.destroy();
        host.remove();
        style.remove();
    }
}
