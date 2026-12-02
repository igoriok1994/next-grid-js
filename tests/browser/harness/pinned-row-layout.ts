import { Grid } from '../../../src/grid/FullGrid';
import type {
    GridOptions,
    RemoteRowsResult,
    ViewportSubscription,
    CellRendererInstance,
    PinnedCellRendererParams,
    MountedRowContent,
    RowContentParams,
    DetailContentParams,
} from '../../../src';
import { encodeHierarchyKey } from '../../../src/data/hierarchy/HierarchyKey';
import { SurfaceCoordinator } from '../../../src/rendering/SurfaceCoordinator';
import '../../../src/styles/grid.scss';

interface Row {
    id: string;
    team: string;
    value: number;
    children?: readonly Row[];
}
const query = new URLSearchParams(location.search);
export const mode = query.get('mode') ?? 'flat';
export const stats = {
    reads: 0,
    requests: 0,
    mounts: 0,
    updates: 0,
    destroys: 0,
    heights: 0,
    events: [] as string[],
    errors: [] as string[],
};
const host = document.querySelector<HTMLElement>('#grid')!;
host.classList.add('next-grid-theme-dark');
const make = (index: number): Row => ({
    id: `r${index}`,
    team: index % 2 ? 'South' : 'North',
    value: index,
});
const data = Array.from({ length: 60 }, (_, index) => make(index));
const count = 1_000_000;
const source = (
    mode === 'direct'
        ? {
              rowSource: {
                  getRowCount: (): number => count,
                  getRow: (index: number): Row => {
                      stats.reads++;
                      return make(index);
                  },
              },
          }
        : mode === 'viewport'
          ? {
                rowModelType: 'viewport' as const,
                viewportOptions: { initialRowCount: { kind: 'known' as const, count } },
                viewportDatasource: {
                    connect: (consumer): ViewportSubscription => {
                        let active = true,
                            version = 0;
                        return {
                            setViewport: (request): void => {
                                stats.requests++;
                                const rows = Array.from(
                                    { length: request.lastRow - request.firstRow + 1 },
                                    (_, index) => make(request.firstRow + index),
                                );
                                stats.reads += rows.length;
                                queueMicrotask(() => {
                                    if (active)
                                        consumer.push({
                                            generation: request.generation,
                                            version: ++version,
                                            startRow: request.firstRow,
                                            rows,
                                            rowCount: { kind: 'final', count },
                                        });
                                });
                            },
                            destroy: (): void => {
                                active = false;
                            },
                        };
                    },
                },
            }
          : ['infinite', 'serverSide', 'server-grouped'].includes(mode)
            ? {
                  rowModelType:
                      mode === 'infinite' ? ('infinite' as const) : ('serverSide' as const),
                  remoteOptions: {
                      initialRowCount: {
                          kind: 'known' as const,
                          count: mode === 'server-grouped' ? 1 : count,
                      },
                      blockSize: 50,
                      maxBlocks: 3,
                      prefetchBlocks: 0,
                  },
                  datasource: {
                      getRows: async (request): Promise<RemoteRowsResult<Row>> => {
                          stats.requests++;
                          if (mode === 'server-grouped') {
                              const root = request.groupKeys.length === 0;
                              return {
                                  startRow: request.startRow,
                                  rowCount: { kind: 'final', count: root ? 1 : 3 },
                                  nodes: root
                                      ? [
                                            {
                                                kind: 'group',
                                                key: encodeHierarchyKey('North'),
                                                label: 'North',
                                                childCount: { kind: 'final', count: 3 },
                                            },
                                        ]
                                      : data
                                            .slice(0, 3)
                                            .map((row) => ({ kind: 'leaf' as const, data: row })),
                              };
                          }
                          const rows = Array.from(
                              { length: request.endRow - request.startRow },
                              (_, index) => make(request.startRow + index),
                          );
                          stats.reads += rows.length;
                          return {
                              startRow: request.startRow,
                              rows,
                              rowCount: { kind: 'final', count },
                          };
                      },
                  },
              }
            : {
                  rowData: query.has('empty')
                      ? []
                      : mode === 'nested'
                        ? [{ ...data[0], children: data.slice(1) }]
                        : data,
              }
) satisfies Pick<
    GridOptions<Row>,
    | 'rowData'
    | 'rowSource'
    | 'rowModelType'
    | 'remoteOptions'
    | 'datasource'
    | 'viewportOptions'
    | 'viewportDatasource'
>;
export const grid = new Grid<Row>({
    ...source,
    container: host,
    ariaLabel: 'Pinned row admission',
    direction: query.has('rtl') ? 'rtl' : 'ltr',
    minBodyHeight: 63.5,
    ...(!query.has('noid')
        ? {
              getRowId: (row: Row): string => row.id,
              rowSelection: { mode: 'multiple' as const },
              cellSelection: { mode: 'range' as const },
              clipboard: {},
          }
        : { rowSelection: false as const, cellSelection: false as const }),
    columnDefs: [
        { key: 'id', width: 110, pinned: 'start' },
        {
            key: 'team',
            width: 1000,
            isFilterable: true,
            isEditable: true,
            pinnedCellRenderer: (
                params,
            ): CellRendererInstance<Row, PinnedCellRendererParams<Row>> => {
                stats.mounts++;
                const element = params.document.createElement('button');
                element.type = 'button';
                element.textContent = params.formattedValue;
                return {
                    element,
                    update: (next): boolean => {
                        stats.updates++;
                        element.textContent = next.formattedValue;
                        return true;
                    },
                    destroy: (): void => {
                        stats.destroys++;
                    },
                };
            },
        },
        {
            key: 'value',
            width: 110,
            pinned: 'end',
            formatter: ({ value }): string => `Value ${String(value)}`,
        },
    ],
    ...(mode === 'grouped' || mode === 'server-grouped'
        ? {
              rowGrouping: { columns: ['team'] },
              defaultExpandedDepth: 'all' as const,
              ...(mode === 'grouped'
                  ? {
                        valueColumns: [{ colId: 'value', aggFunc: 'sum' as const }],
                        groupTotals: true,
                        grandTotal: true,
                    }
                  : {}),
          }
        : mode === 'path'
          ? {
                treeData: { getDataPath: (row: Row): readonly string[] => ['root', row.id] },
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
    pinnedRows: {
        top: [{ id: 'same', data: { id: 'top', team: 'Top control', value: 101 } }],
        bottom: [{ id: 'same', data: { id: 'bottom', team: 'Bottom control', value: 202 } }],
    },
    variableRowHeights: {
        getHeight: (params): number => {
            if (params.kind === 'pinned') {
                stats.heights++;
                return params.address.region === 'top' ? 13.5 : 47.5;
            }
            return 26;
        },
    },
    ...(query.has('content')
        ? {
              getFullWidth: (params): boolean => params.data.id === 'r2',
              fullWidthRenderer: ({ document }): MountedRowContent<Row, RowContentParams<Row>> => {
                  const element = document.createElement('div');
                  element.style.height = '64px';
                  element.textContent = 'Full width master';
                  return { element, destroy: (): void => {} };
              },
              detail: {
                  isMaster: (): boolean => true,
                  estimatedHeight: 72,
                  renderer: ({ document }): MountedRowContent<Row, DetailContentParams<Row>> => {
                      const element = document.createElement('div');
                      element.style.height = '72px';
                      element.textContent = 'Detail content';
                      return { element, destroy: (): void => {} };
                  },
              },
          }
        : {}),
    onPinnedRowsChanged: (): void => {
        stats.events.push('pins');
    },
    onError: (event): void => {
        stats.errors.push(event.message);
    },
});
document.querySelector('#status')!.textContent = 'ready';
(import.meta as ImportMeta & { hot?: { dispose(callback: () => void): void } }).hot?.dispose(() =>
    grid.destroy(),
);

export function failNextSurfaceCommit(): void {
    const original = SurfaceCoordinator.prototype.commitLayout;
    SurfaceCoordinator.prototype.commitLayout = function (): never {
        SurfaceCoordinator.prototype.commitLayout = original;
        throw new Error('WP5 injected accepted presentation failure');
    };
}
