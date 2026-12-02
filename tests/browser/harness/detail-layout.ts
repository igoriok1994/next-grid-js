import { Grid } from '../../../src/grid/FullGrid';
import type {
    BodyMenuItemDef,
    GridOptions,
    GridState,
    RemoteRowsResult,
    DetailContentParams,
    RowContentParams,
    MountedRowContent,
} from '../../../src';
import { encodeHierarchyKey } from '../../../src/data/hierarchy/HierarchyKey';
import '../../../src/styles/grid.scss';

export type DetailMode =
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
    value: number;
    children?: readonly Row[];
}
const query = new URLSearchParams(location.search);
export const mode = (query.get('mode') ?? 'flat') as DetailMode;
const nestedChild = query.has('child');
const noId = query.has('noid');
const host = document.querySelector<HTMLElement>('#grid')!;
host.classList.add(query.has('dark') ? 'next-grid-theme-dark' : 'next-grid-theme-light');
export const stats = {
    reads: 0,
    requests: 0,
    classified: 0,
    factories: 0,
    mounted: 0,
    disposed: 0,
    childDisposed: 0,
    aborts: 0,
    frames: 0,
    fullWidthUpdates: 0,
    errors: [] as string[],
    events: [] as string[],
    menus: [] as string[],
};
/** With `bodymenu`, the parent and the nested child each get a body menu that logs its owner. */
const bodyMenu = (owner: string): Pick<GridOptions<Row>, 'bodyMenu'> =>
    query.has('bodymenu')
        ? {
              bodyMenu: {
                  getMenuItems: ({ params }): readonly BodyMenuItemDef<Row>[] => {
                      stats.menus.push(`${owner}:${JSON.stringify(params.target)}`);
                      return [{ kind: 'custom', name: `${owner} action`, action: () => undefined }];
                  },
              },
          }
        : {};
const pending: (() => void)[] = [];
const make = (index: number): Row => ({
    id: `r${index}`,
    team: index % 2 ? 'South' : 'North',
    value: index,
});
const data = Array.from({ length: 30 }, (_, index) => make(index));
const remote = mode === 'infinite' || mode === 'serverSide' || mode === 'server-grouped';
const count = mode === 'server-grouped' ? 3 : 100_000;
const source = (
    mode === 'direct'
        ? {
              rowSource: {
                  getRowCount: (): number => count,
                  getRow: (index: number): Row => {
                      stats.reads++;
                      return make(index);
                  },
                  getRowIndexById: (id: string): number | undefined => {
                      const index = Number(id.slice(1));
                      return Number.isSafeInteger(index) && index >= 0 && index < count
                          ? index
                          : undefined;
                  },
              },
          }
        : mode === 'viewport'
          ? {
                rowModelType: 'viewport' as const,
                viewportOptions: { initialRowCount: { kind: 'known' as const, count } },
                viewportDatasource: {
                    connect: (
                        consumer,
                    ): {
                        setViewport: (
                            request: Readonly<import('../../../src/types').ViewportRowsRequest>,
                        ) => void;
                        destroy: () => void;
                    } => {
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
          : remote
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
            : { rowData: mode === 'nested' ? [{ ...data[0], children: data.slice(1) }] : data }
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

function renderDetail(
    params: Readonly<DetailContentParams<Row>>,
): MountedRowContent<Row, DetailContentParams<Row>> {
    stats.mounted++;
    const element = params.document.createElement('section');
    element.dataset.master = params.data.id;
    element.dataset.value = String(params.data.value);
    element.style.cssText = `box-sizing:border-box;height:${query.has('intrinsic') ? 'auto' : `${nestedChild ? 190 : 72}px`};width:100%`;
    const text = params.document.createElement('span');
    text.textContent = `Detail ${params.data.id}`;
    const grow = params.document.createElement('button');
    grow.type = 'button';
    grow.textContent = 'Grow details';
    const increase = (): void => {
        element.style.height = '124px';
    };
    grow.addEventListener('click', increase);
    const input = params.document.createElement('input');
    input.setAttribute('aria-label', 'Detail note');
    element.append(text, grow, input);
    if (query.has('intrinsic')) {
        const paragraph = params.document.createElement('p');
        paragraph.style.margin = '0';
        paragraph.textContent = 'Shipment inspection and delivery information. '.repeat(25);
        element.append(paragraph);
    }
    if (nestedChild) {
        const childHost = params.document.createElement('div');
        childHost.style.cssText = 'height:140px;width:100%';
        element.append(childHost);
        const child = new Grid({
            container: childHost,
            ariaLabel: 'Detail child',
            ...(bodyMenu('child') as object),
            getRowId: (row): string => row.id,
            rowData: Array.from({ length: 20 }, (_, index) => ({
                id: String(index),
                item: `Child item ${index}`,
            })),
            columnDefs: [
                { key: 'id', width: 100 },
                { key: 'item', width: 1000, isEditable: true },
            ],
            rowSelection: { mode: 'multiple' },
            cellSelection: { mode: 'range' },
            clipboard: {},
            onError: (event): void => {
                stats.errors.push(`child:${event.message}`);
            },
        });
        params.registerChild({
            destroy: (): void => {
                child.destroy();
                stats.childDisposed++;
            },
        });
    }
    return {
        element,
        update: (next): void => {
            text.textContent = `Detail ${next.data.id}`;
        },
        destroy: (): void => {
            stats.disposed++;
            grow.removeEventListener('click', increase);
            element.replaceChildren();
        },
    };
}

export const grid = new Grid<Row>({
    ...source,
    container: host,
    ariaLabel: 'Detail parent',
    ...bodyMenu('parent'),
    direction: query.has('rtl') ? 'rtl' : 'ltr',
    columnDefs: [
        { key: 'id', width: 110, pinned: 'start', isSortable: true },
        { key: 'team', width: 1000, isEditable: true, isFilterable: true },
        { key: 'value', width: 110, pinned: 'end' },
    ],
    ...(!noId
        ? {
              rowSelection: { mode: 'multiple' as const },
              cellSelection: { mode: 'range' as const },
              clipboard: {},
              getRowId: (row: Row): string => row.id,
          }
        : { rowSelection: false as const, cellSelection: false as const }),
    ...(mode === 'grouped' || mode === 'server-grouped'
        ? { rowGrouping: { columns: ['team'] }, defaultExpandedDepth: 'all' as const }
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
    ...(query.has('fullwidth')
        ? {
              getFullWidth: (params): boolean => params.data.id === 'r2',
              fullWidthRenderer: (params): MountedRowContent<Row, RowContentParams<Row>> => {
                  const element = document.createElement('div');
                  element.style.height = '48px';
                  const label = document.createElement('span');
                  label.textContent = `Master ${params.data.id}`;
                  const button = document.createElement('button');
                  button.type = 'button';
                  button.textContent = 'Expand master';
                  const toggle = (): void => {
                      const expanded = element.style.height === '48px';
                      element.style.height = expanded ? '96px' : '48px';
                      button.textContent = expanded ? 'Collapse master' : 'Expand master';
                  };
                  button.addEventListener('click', toggle);
                  element.append(label, button);
                  return {
                      element,
                      update: (next): void => {
                          stats.fullWidthUpdates++;
                          label.textContent = `Master ${next.data.id}`;
                      },
                      destroy: (): void => {
                          button.removeEventListener('click', toggle);
                      },
                  };
              },
          }
        : {}),
    detail: {
        isMaster: (params): boolean => {
            stats.classified++;
            if (params.kind !== 'data') throw new Error('Synthetic master callback');
            return true;
        },
        renderer: async (params): Promise<MountedRowContent<Row, DetailContentParams<Row>>> => {
            stats.factories++;
            params.signal.addEventListener(
                'abort',
                (): void => {
                    stats.aborts++;
                },
                { once: true },
            );
            if (query.has('pending')) await new Promise<void>((resolve) => pending.push(resolve));
            else await Promise.resolve();
            return renderDetail(params);
        },
    },
    diagnostics: {
        onFrame: (): void => {
            stats.frames++;
        },
    },
    onError: (event): void => {
        stats.errors.push(event.message);
    },
    onStateChanged: (): void => {
        stats.events.push('stateChanged');
    },
    onModelUpdated: (): void => {
        stats.events.push('modelUpdated');
    },
});
grid.addEventListener('detailChanged', () => {
    stats.events.push('detailChanged');
});

let saved: Readonly<GridState> | undefined;
document.querySelector('#reset')!.addEventListener('click', () => grid.resetRowHeights());
document.querySelector('#save')!.addEventListener('click', () => {
    saved = grid.getState();
});
document.querySelector('#restore')!.addEventListener('click', () => {
    if (saved) grid.applyState(saved);
});
document.querySelector('#resolve')!.addEventListener('click', () => {
    for (const resolve of pending.splice(0)) resolve();
});
document.querySelector('#destroy')!.addEventListener('click', () => grid.destroy());
document.querySelector('#status')!.textContent = 'ready';
window.addEventListener('pagehide', () => {
    grid.destroy();
    for (const resolve of pending.splice(0)) resolve();
});
