import { SourceFixtureGrid as Grid } from './SourceFixtureGrid';
import { Grid as CoreGrid } from '../../../src/grid/Grid';
import { Grid as FullGrid } from '../../../src/grid/FullGrid';
import { installedModuleNames } from '../../../src/grid/modules/GridModules';
import { ExportModule } from '../../../src/modules/export/ExportModule';
import { ClipboardModule } from '../../../src/modules/clipboard/ClipboardModule';
import type {
    CellSelectionOptions,
    ColumnDef,
    GridRenderDiagnostics,
    RowSelectionOptions,
    GridStatePatch,
    CellRendererInstance,
    CellEditRequestEvent,
    BodyMenuItemDef,
    BodyMenuItemsInput,
} from '../../../src/types';
import '../../../src/styles/grid.scss';
import { encodeHierarchyKey } from '../../../src/data/hierarchy/HierarchyKey';
import type { RemoteRowsRequest, RemoteRowsResult } from '../../../src/data/remote/RemoteTypes';

interface Row {
    id: number;
    value: number;
    path?: readonly string[];
    children?: readonly Row[];
}
interface CreateOptions {
    direction?: 'ltr' | 'rtl';
    lazy?: boolean;
    rows?: number;
    columns?: number;
    rowHeight?: number;
    pinned?: boolean;
    groups?: boolean;
    unavailable?: boolean;
    noIdentity?: boolean;
    formatterError?: boolean;
    controls?: boolean;
    noMenu?: boolean;
    bodyMenu?: false | 'record' | 'empty' | 'throwProvider' | 'throwAction' | 'invalid';
    noSort?: boolean;
    rowSelection?: false | Readonly<RowSelectionOptions>;
    cellSelection?: false | Readonly<CellSelectionOptions>;
    utilityCollision?: boolean;
    generated?: 'index' | 'uuid';
    initialState?: Readonly<GridStatePatch>;
    ariaLabel?: string;
    ariaLabelledBy?: string;
}

const host = document.querySelector<HTMLElement>('#grid')!;
let grid: Grid<Row>;
let secondary: Grid<Row> | null = null;
let secondaryHost: HTMLElement | null = null;
let frames: Readonly<GridRenderDiagnostics>[] = [];
let reads = 0;
let ids = 0;
let values = 0;
const events: string[] = [];
let retainedProbe: { grid: Grid<Row>; row: WeakRef<Row> } | null = null;
let frameHook: ((current: Grid<Row>) => void) | null = null;
/** Body menu provider calls and item runs, as JSON targets. */
let bodyMenuLog: string[] = [];
let serverRequests: Readonly<RemoteRowsRequest>[] = [];
let serverDestroys = 0;
let serverEdits: Readonly<CellEditRequestEvent>[] = [];
let serverPending: {
    request: Readonly<RemoteRowsRequest>;
    resolve: (result: RemoteRowsResult<Row>) => void;
    reject: (error: Error) => void;
}[] = [];

function create(options: Readonly<CreateOptions> = {}): void {
    frameHook = null;
    secondary?.destroy();
    secondaryHost?.remove();
    secondary = null;
    secondaryHost = null;
    grid?.destroy();
    frames = [];
    reads = 0;
    ids = 0;
    values = 0;
    events.length = 0;
    bodyMenuLog = [];
    const count = options.rows ?? 1000;
    const columns = options.columns ?? 20;
    const columnDefs: readonly ColumnDef<Row>[] = Array.from({ length: columns }, (_, index) => ({
        key: 'value',
        colId: options.utilityCollision && index === 0 ? '__next_grid_selection__' : `c${index}`,
        name: `Column ${index}`,
        width: 100,
        pinned: options.pinned
            ? index === 0
                ? 'start'
                : index === columns - 1
                  ? 'end'
                  : null
            : null,
        isSortable: !options.noSort,
        isFilterable: true,
        isResizable: options.controls ?? false,
        isMovable: options.controls ?? false,
        formatter: ({ data }): string => {
            values++;
            if (options.formatterError && index === 0) throw new Error('Fixture formatter failure');
            return `${data.id}:c${index}`;
        },
    }));
    const common = {
        container: host,
        columnDefs,
        initialState: options.initialState,
        direction: options.direction,
        rowHeight: options.rowHeight,
        ariaLabel:
            options.ariaLabel ??
            (options.ariaLabelledBy !== undefined ? undefined : 'Interaction grid'),
        ariaLabelledBy: options.ariaLabelledBy,
        columnMenu: options.noMenu ? (false as const) : undefined,
        bodyMenu:
            options.bodyMenu === false
                ? (false as const)
                : options.bodyMenu
                  ? {
                        getMenuItems: ({
                            params,
                        }: Readonly<BodyMenuItemsInput<Row>>): readonly BodyMenuItemDef<Row>[] => {
                            bodyMenuLog.push(
                                `provider:${JSON.stringify(params.target)}:${params.isInSelection}`,
                            );
                            if (options.bodyMenu === 'empty') return [];
                            if (options.bodyMenu === 'throwProvider')
                                throw new Error('body provider failed');
                            if (options.bodyMenu === 'invalid')
                                return [
                                    { kind: 'builtin', id: 'missing' },
                                ] as unknown as readonly BodyMenuItemDef<Row>[];
                            return [
                                {
                                    kind: 'custom',
                                    name: 'Record target',
                                    action: ({ target }): void => {
                                        bodyMenuLog.push(`action:${JSON.stringify(target)}`);
                                        if (options.bodyMenu === 'throwAction')
                                            throw new Error('body action failed');
                                    },
                                },
                                { kind: 'separator' },
                                {
                                    kind: 'custom',
                                    name: 'Unavailable',
                                    isDisabled: true,
                                    action: (): void => undefined,
                                },
                                {
                                    kind: 'custom',
                                    name: 'Second action',
                                    action: (): void => {
                                        bodyMenuLog.push('second');
                                    },
                                },
                            ];
                        },
                    }
                  : undefined,
        columnGroups: options.groups
            ? [
                  {
                      groupId: 'all',
                      name: 'All columns',
                      children: columnDefs.map((column) => column.colId!),
                  },
              ]
            : undefined,
        ...(options.noIdentity
            ? { getRowId: undefined, rowSelection: false as const, cellSelection: false as const }
            : options.generated
              ? {
                    rowSelection: options.rowSelection ?? false,
                    cellSelection: options.cellSelection ?? false,
                    generateRowId: options.generated,
                }
              : {
                    rowSelection: options.rowSelection ?? false,
                    cellSelection: options.cellSelection ?? false,
                    getRowId: (row: Row): string => {
                        ids++;
                        return String(row.id);
                    },
                }),
        diagnostics: {
            onFrame: (frame: Readonly<GridRenderDiagnostics>): void => {
                frames.push(frame);
                if (frames.length > 256) frames.shift();
                frameHook?.(grid);
            },
        },
    };
    grid = options.lazy
        ? new Grid({
              ...common,
              rowSource: {
                  getRowCount: (): number => count,
                  getRow: (index: number): Row | undefined => {
                      reads++;
                      return options.unavailable ? undefined : { id: index, value: count - index };
                  },
                  getRowIndexById: (id: string): number | undefined =>
                      /^\d+$/.test(id) && Number(id) < count ? Number(id) : undefined,
              },
          })
        : new Grid({
              ...common,
              rowData: Array.from({ length: count }, (_, id) => ({ id, value: count - id })),
          });
    for (const type of [
        'focusChanged',
        'selectionChanged',
        'columnStateChanged',
        'sortChanged',
        'filterChanged',
        'paginationChanged',
        'stateChanged',
        'modelUpdated',
    ] as const)
        grid.addEventListener(type, (): void => {
            events.push(type);
        });
}

const fixture = {
    create,
    createServerHierarchy(
        options: {
            initialState?: Readonly<GridStatePatch>;
            direction?: 'ltr' | 'rtl';
            anchor?: boolean;
            anchorCount?: number;
            rowHeight?: number;
            generated?: boolean;
            retainHiddenSelection?: boolean;
            holdSouth?: boolean;
            manual?: boolean;
            blockSize?: number;
            maxBlocks?: number;
            editable?: boolean;
            clipboard?: boolean;
            metadataLimit?: number;
        } = {},
    ): void {
        grid?.destroy();
        serverRequests = [];
        serverDestroys = 0;
        serverEdits = [];
        serverPending = [];
        frames = [];
        events.length = 0;
        grid = new Grid<Row>({
            container: host,
            ariaLabel: 'Server hierarchy',
            direction: options.direction,
            rowHeight: options.rowHeight,
            rowModelType: 'serverSide',
            remoteOptions: {
                blockSize: options.blockSize ?? (options.anchor ? 20 : 2),
                maxHierarchyMetadataEntries: options.metadataLimit,
                maxBlocks: options.maxBlocks ?? (options.anchor ? 8 : 2),
                maxConcurrentRequests: options.anchor ? 16 : 2,
                initialRowCount: {
                    kind: 'known',
                    count: options.anchor ? (options.anchorCount ?? 200) : 2,
                },
                prefetchBlocks: 0,
                retryCount: 0,
            },
            initialState: options.initialState,
            columnDefs: [
                { key: 'id', width: 140 },
                {
                    key: 'value',
                    width: 160,
                    isSortable: true,
                    isFilterable: true,
                    isEditable: options.editable === true,
                    cellDataType: 'number',
                },
            ],
            rowGrouping: { columns: ['value'], autoColumn: { pinned: 'start', width: 200 } },
            valueColumns: [{ colId: 'id', aggFunc: 'sum' }],
            groupTotals: !options.anchor,
            grandTotal: !options.anchor,
            defaultExpandedDepth: options.anchor ? 'all' : 0,
            aggregateFormatter: ({ value }): string => `$${value}`,
            ...(options.generated
                ? { generateRowId: 'index' as const }
                : { getRowId: (row: Row): string => String(row.id) }),
            rowSelection: {
                mode: 'multiple' as const,
                retainHiddenSelection: options.retainHiddenSelection,
            },
            cellSelection: { mode: 'range' as const },
            clipboard: options.clipboard ? {} : false,
            diagnostics: {
                onFrame: (diagnostics): void => {
                    frames.push(diagnostics);
                },
            },
            datasource: {
                getRows: async (request): Promise<RemoteRowsResult<Row>> => {
                    serverRequests.push(request);
                    if (
                        options.anchor ||
                        options.manual ||
                        (options.holdSouth &&
                            request.groupKeys?.[0] === encodeHierarchyKey('South'))
                    )
                        return new Promise((resolve, reject) =>
                            serverPending.push({ request, resolve, reject }),
                        );
                    const groups = request.groupKeys ?? [];
                    if (!request.rowGroupCols?.length)
                        return {
                            startRow: request.startRow,
                            rows: [
                                { id: 0, value: 0 },
                                { id: 1, value: 1 },
                            ].slice(request.startRow, request.endRow),
                            rowCount: { kind: 'final', count: 2 },
                        };
                    if (request.quickFilter)
                        return {
                            startRow: request.startRow,
                            nodes: [],
                            rowCount: { kind: 'final', count: 0 },
                        };
                    if (!groups.length)
                        return {
                            startRow: request.startRow,
                            nodes: ['North', 'South']
                                .slice(request.startRow, request.endRow)
                                .map((label) => ({
                                    kind: 'group' as const,
                                    key: encodeHierarchyKey(label),
                                    label,
                                    childCount: { kind: 'final' as const, count: 3 },
                                    childAggregate: {
                                        revision: label,
                                        status: 'complete' as const,
                                        values: { id: label === 'North' ? 3 : 33 },
                                    },
                                })),
                            rowCount: { kind: 'final', count: 2 },
                            parentAggregate: {
                                revision: 'root',
                                status: 'complete',
                                values: { id: 36 },
                            },
                        };
                    const base = groups[0] === encodeHierarchyKey('North') ? 0 : 10;
                    return {
                        startRow: request.startRow,
                        nodes: Array.from(
                            { length: Math.max(0, Math.min(request.endRow, 3) - request.startRow) },
                            (_, index) => ({
                                kind: 'leaf' as const,
                                data: { id: base + request.startRow + index, value: base },
                            }),
                        ),
                        rowCount: { kind: 'final', count: 3 },
                        parentAggregate: {
                            revision: base === 0 ? 'North' : 'South',
                            status: 'complete',
                            values: { id: base === 0 ? 3 : 33 },
                        },
                    };
                },
                destroy: (): void => {
                    serverDestroys++;
                },
            },
        });
        for (const type of [
            'hierarchyChanged',
            'stateChanged',
            'modelUpdated',
            'datasourceChanged',
            'sortChanged',
            'filterChanged',
            'selectionChanged',
            'focusChanged',
        ] as const)
            grid.addEventListener(type, (): void => {
                events.push(type);
            });
        grid.addEventListener('cellEditRequest', (event): void => {
            serverEdits.push(event);
        });
    },
    serverStats: (): Readonly<{
        requests: readonly Readonly<
            Pick<
                RemoteRowsRequest,
                'groupKeys' | 'quickFilter' | 'generation' | 'requestId' | 'startRow' | 'endRow'
            > & { readonly aborted: boolean }
        >[];
        destroys: number;
        edits: readonly Readonly<CellEditRequestEvent>[];
    }> => ({
        requests: serverRequests.map((request) => ({
            groupKeys: request.groupKeys,
            quickFilter: request.quickFilter,
            generation: request.generation,
            requestId: request.requestId,
            startRow: request.startRow,
            endRow: request.endRow,
            aborted: request.signal.aborted,
        })),
        destroys: serverDestroys,
        edits: [...serverEdits],
    }),
    resolveServerHierarchy(
        requestId: number,
        result: Readonly<RemoteRowsResult<Row>>,
        generation?: number,
    ): void {
        const entry = serverPending.find(
            ({ request }) =>
                request.requestId === requestId &&
                (generation === undefined || request.generation === generation),
        );
        if (!entry) throw new Error(`No held hierarchy request ${requestId}`);
        serverPending = serverPending.filter((pending) => pending !== entry);
        entry.resolve(result);
    },
    rejectServerHierarchy(requestId: number, message: string): void {
        const entry = serverPending.find(({ request }) => request.requestId === requestId);
        if (!entry) throw new Error(`No held hierarchy request ${requestId}`);
        serverPending = serverPending.filter((pending) => pending !== entry);
        entry.reject(new Error(message));
    },
    resolveServerAnchor(
        start: number,
        options: { parent?: number; childCount?: number; rootCount?: number } = {},
    ): void {
        const entry = serverPending.find(
            ({ request }) =>
                !request.signal.aborted &&
                request.startRow === start &&
                (options.parent === undefined
                    ? !request.groupKeys?.length
                    : request.groupKeys?.[0] === encodeHierarchyKey(options.parent)),
        );
        if (!entry)
            throw new Error(`No pending server anchor range ${start}/${options.parent ?? 'root'}`);
        serverPending = serverPending.filter((pending) => pending !== entry);
        const count =
            options.parent === undefined ? (options.rootCount ?? 200) : (options.childCount ?? 1);
        const length = Math.max(0, Math.min(entry.request.endRow, count) - start);
        entry.resolve(
            options.parent === undefined
                ? {
                      startRow: start,
                      rowCount: { kind: 'final', count },
                      nodes: Array.from({ length }, (_, index) => ({
                          kind: 'group' as const,
                          key: encodeHierarchyKey(start + index),
                          label: `Group ${start + index}`,
                          childCount: { kind: 'final' as const, count: options.childCount ?? 1 },
                      })),
                  }
                : {
                      startRow: start,
                      rowCount: { kind: 'final', count },
                      nodes: Array.from({ length }, (_, index) => ({
                          kind: 'leaf' as const,
                          data: {
                              id: options.parent! * 1000 + start + index,
                              value: options.parent!,
                          },
                      })),
                  },
        );
    },
    createHierarchy(
        options: {
            direction?: 'ltr' | 'rtl';
            pinned?: boolean;
            rows?: number;
            initialState?: Readonly<GridStatePatch>;
            customRenderer?: boolean;
            rowHeight?: number;
            trackSetters?: boolean;
        } = {},
    ): void {
        grid?.destroy();
        frames = [];
        reads = 0;
        ids = 0;
        values = 0;
        events.length = 0;
        grid = new Grid<Row>({
            container: host,
            rowData: Array.from({ length: options.rows ?? 200 }, (_, id) => ({
                id,
                value: Math.floor(id / 5),
            })),
            columnDefs: [
                {
                    key: 'id',
                    width: 140,
                    isSortable: true,
                    isFilterable: true,
                    formatter: ({ data }): string => {
                        values++;
                        return `Row ${data.id}`;
                    },
                    cellRenderer: options.customRenderer
                        ? (params): CellRendererInstance<Row> => {
                              if (!Number.isSafeInteger(params.data.id))
                                  throw new Error('Synthetic renderer data');
                              events.push('rendererCreate');
                              const element = params.document.createElement('span');
                              element.className = 'hierarchy-data-renderer';
                              element.textContent = params.formattedValue;
                              return {
                                  element,
                                  destroy: (): void => {
                                      events.push('rendererDestroy');
                                  },
                              };
                          }
                        : undefined,
                },
                {
                    key: 'value',
                    width: 160,
                    isEditable: true,
                    isFilterable: true,
                    valueSetter: options.trackSetters
                        ? (params): Row => {
                              events.push('hierarchyValueSetter');
                              return { ...params.data, value: Number(params.newValue) };
                          }
                        : undefined,
                },
            ],
            direction: options.direction,
            rowGrouping: {
                columns: ['value'],
                autoColumn: { pinned: options.pinned ? 'start' : null, width: 200 },
            },
            valueColumns: [{ colId: 'id', aggFunc: 'sum' }],
            grandTotal: true,
            rowHeight: options.rowHeight,
            initialState: options.initialState,
            getRowId: (row): string => {
                ids++;
                return String(row.id);
            },
            cellSelection: { mode: 'range' },
            rowSelection: { mode: 'multiple', showCheckbox: true, checkboxColId: 'id' },
            clipboard: {},
            history: {},
            fill: {},
            diagnostics: {
                onFrame: (frame): void => {
                    frames.push(frame);
                },
            },
            onHierarchyChanged: (): void => {
                events.push('hierarchyChanged');
            },
            onStateChanged: (): void => {
                events.push('stateChanged');
            },
            onModelUpdated: (): void => {
                events.push('modelUpdated');
            },
            onFocusChanged: (): void => {
                events.push('focusChanged');
            },
            onSelectionChanged: (): void => {
                events.push('selectionChanged');
            },
            onError: (): void => {
                events.push('error');
            },
        });
    },
    createTreeHierarchy(
        kind: 'path' | 'nested',
        direction: 'ltr' | 'rtl' = 'ltr',
        options: {
            initialState?: Readonly<GridStatePatch>;
            onRead?: () => void;
            groupTotals?: boolean;
        } = {},
    ): void {
        grid?.destroy();
        frames = [];
        ids = 0;
        values = 0;
        const input: readonly Row[] =
            kind === 'path'
                ? [
                      { id: 1, value: 4, path: ['Root', 'Child'] },
                      { id: 2, value: 8, path: ['Other'] },
                  ]
                : [
                      { id: 0, value: 10, children: [{ id: 1, value: 4 }] },
                      { id: 2, value: 8 },
                  ];
        grid = new Grid<Row>({
            container: host,
            rowData: input,
            direction,
            initialState: options.initialState,
            columnDefs: [
                {
                    key: 'id',
                    width: 130,
                    formatter: ({ data }): string => {
                        values++;
                        return `Row ${data.id}`;
                    },
                },
                { key: 'value', width: 160 },
            ],
            treeData:
                kind === 'path'
                    ? {
                          getDataPath: (row): readonly string[] => {
                              options.onRead?.();
                              return row.path!;
                          },
                          autoColumn: { pinned: 'start' },
                      }
                    : {
                          getChildren: (row): readonly Row[] | undefined => {
                              options.onRead?.();
                              return row.children;
                          },
                          autoColumn: { pinned: 'start' },
                      },
            valueColumns: [{ colId: 'value', aggFunc: 'sum' }],
            groupTotals: options.groupTotals,
            grandTotal: true,
            getRowId: (row): string => {
                ids++;
                return String(row.id);
            },
            rowSelection: { mode: 'multiple', showCheckbox: true, checkboxColId: 'id' },
            cellSelection: { mode: 'range' },
            clipboard: {},
            diagnostics: {
                onFrame: (frame): void => {
                    frames.push(frame);
                },
            },
        });
    },
    setFrameHook(hook: ((current: Grid<Row>) => void) | null): void {
        frameHook = hook;
    },
    createRetentionProbe(
        kind: 'rows' | 'columnCallbacks' | 'diagnostics' | 'menu' | 'source' | 'identity' = 'rows',
    ): void {
        grid.destroy();
        const row: Row = { id: 42, value: 17 };
        const common = {
            container: host,
            columnDefs: [
                {
                    key: 'value' as const,
                    colId: 'c0',
                    ...(kind === 'columnCallbacks'
                        ? {
                              valueGetter: (): number => row.value,
                              formatter: (): string => String(row.value),
                              comparator: (): number => row.value,
                              filterPredicate: (): boolean => row.value > 0,
                              quickFilterTextGetter: (): string => String(row.value),
                              editor: (): HTMLElement => {
                                  const element = document.createElement('input');
                                  element.value = String(row.value);
                                  return element;
                              },
                          }
                        : {}),
                },
            ],
            ...(kind === 'diagnostics'
                ? {
                      diagnostics: {
                          onFrame: (): void => {
                              void row.value;
                          },
                      },
                  }
                : {}),
            ...(kind === 'menu'
                ? {
                      columnMenu: {
                          getItems: (): [] => {
                              void row.value;
                              return [];
                          },
                      },
                  }
                : {}),
            ...(kind === 'identity' ? { getRowId: (): string => String(row.id) } : {}),
        };
        grid =
            kind === 'source'
                ? new Grid({
                      ...common,
                      rowSource: { getRowCount: (): number => 1, getRow: (): Row => row },
                  })
                : new Grid({ ...common, rowData: [row] });
        retainedProbe = { grid, row: new WeakRef(row) };
        grid.destroy();
    },
    hasRetainedProbeRow(): boolean {
        return retainedProbe?.row.deref() !== undefined;
    },
    createSecondary(selection = false): void {
        secondary?.destroy();
        secondaryHost?.remove();
        secondaryHost = document.createElement('div');
        secondaryHost.id = 'secondary-grid';
        secondaryHost.style.width = '400px';
        secondaryHost.style.height = '240px';
        document.querySelector('#after')!.after(secondaryHost);
        const options = {
            container: secondaryHost,
            columnDefs: [{ key: 'value' as const, colId: 'c0' }],
            rowData: [{ id: 0, value: 1 }],
            ariaLabel: 'Secondary grid',
        };
        secondary = selection
            ? new Grid({
                  ...options,
                  getRowId: (row: Row): string => String(row.id),
                  rowSelection: { mode: 'multiple' },
                  cellSelection: { mode: 'range' },
              })
            : new Grid(options);
    },
    get bodyMenuLog(): readonly string[] {
        return [...bodyMenuLog];
    },
    get secondary(): Grid<Row> | null {
        return secondary;
    },
    get grid(): Grid<Row> {
        return grid;
    },
    get stats(): {
        frames: readonly Readonly<GridRenderDiagnostics>[];
        reads: number;
        ids: number;
        values: number;
        events: readonly string[];
    } {
        return { frames, reads, ids, values, events: [...events] };
    },
};
/** The module contract classes for interaction-modules.spec.ts. */
const modules = {
    CoreGrid,
    FullGrid,
    ClipboardModule,
    ExportModule,
    installedModules: installedModuleNames,
};
declare global {
    interface Window {
        nextGridInteractionFixture: typeof fixture;
        nextGridModules: typeof modules;
    }
}
window.nextGridInteractionFixture = fixture;
window.nextGridModules = modules;
create();
