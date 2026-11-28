import { Grid, type GridEventSource, type GridRenderDiagnostics } from '../../../src';
import { SurfaceCoordinator } from '../../../src/rendering/SurfaceCoordinator';
import { encodeHierarchyKey } from '../../../src/data/hierarchy/HierarchyKey';
import type { RemoteRowsRequest, RemoteRowsResult } from '../../../src';
export interface Row {
    id: string;
    team: string;
    height: number;
    value: number;
    children?: readonly Row[];
}
export const rows: Row[] = Array.from({ length: 180 }, (_, index) => ({
    id: `r${index}`,
    team: `G${Math.floor(index / 30)}`,
    height: 13.5 + (index % 4) * 6,
    value: index,
}));
export const frames: Readonly<GridRenderDiagnostics>[] = [];
export let modelEvents = 0;
export const modelEventSources: GridEventSource[] = [];
export let requests = 0;
let heldBlock: (() => void) | undefined;
let holdBlock = new URLSearchParams(location.search).has('hold-block');
export function hasHeldBlock(): boolean {
    return heldBlock !== undefined;
}
export function releaseHeldBlock(): void {
    holdBlock = false;
    heldBlock?.();
    heldBlock = undefined;
}
let callbacks = 0;
let rejectHeight = false;
export function heightCalls(): number {
    return callbacks;
}
export function setHeightFailure(value: boolean): void {
    rejectHeight = value;
}
export function failNextSurfaceCommit(): void {
    const original = SurfaceCoordinator.prototype.commitLayout;
    SurfaceCoordinator.prototype.commitLayout = function (): never {
        SurfaceCoordinator.prototype.commitLayout = original;
        throw new Error('Injected native surface failure');
    };
}
const mode = new URLSearchParams(location.search).get('mode');
const nested = mode === 'nested';
const tree = mode === 'tree';
const remote = mode === 'remote';
const noId = new URLSearchParams(location.search).get('noid') === '1';
const sourceRows = nested
    ? Array.from(
          { length: 6 },
          (_, index): Row => ({
              id: `parent${index}`,
              team: `G${index}`,
              height: 42.5,
              value: 0,
              children: rows.slice(index * 30, (index + 1) * 30),
          }),
      )
    : rows;
export const grid = ((): Grid<Row> => {
    try {
        const value = new Grid<Row>({
            container: document.querySelector<HTMLElement>('#grid')!,
            direction:
                new URLSearchParams(location.search).get('direction') === 'rtl' ? 'rtl' : 'ltr',
            ...(remote
                ? {
                      rowModelType: 'serverSide' as const,
                      datasource: {
                          getRows: async (
                              request: Readonly<RemoteRowsRequest>,
                          ): Promise<RemoteRowsResult<Row>> => {
                              requests++;
                              if (
                                  holdBlock &&
                                  request.groupKeys[0] === encodeHierarchyKey('G0') &&
                                  request.startRow === 20
                              ) {
                                  holdBlock = false;
                                  await new Promise<void>((resolve) => {
                                      heldBlock = resolve;
                                  });
                              }
                              const data = request.groupKeys.length
                                  ? rows.filter(
                                        (row) =>
                                            encodeHierarchyKey(row.team) === request.groupKeys[0],
                                    )
                                  : Array.from({ length: 6 }, (_, index) => `G${index}`);
                              return {
                                  startRow: request.startRow,
                                  rowCount: { kind: 'final', count: data.length },
                                  nodes: data
                                      .slice(request.startRow, request.endRow)
                                      .map((entry) =>
                                          typeof entry === 'string'
                                              ? {
                                                    kind: 'group' as const,
                                                    key: encodeHierarchyKey(entry),
                                                    label: entry,
                                                    childCount: {
                                                        kind: 'final' as const,
                                                        count: 30,
                                                    },
                                                }
                                              : { kind: 'leaf' as const, data: entry },
                                      ),
                              };
                          },
                      },
                      remoteOptions: {
                          initialRowCount: { kind: 'known' as const, count: 6 },
                          blockSize: 10,
                          prefetchBlocks: 0,
                          maxBlocks: 4,
                      },
                  }
                : { rowData: sourceRows }),
            ...(noId
                ? { cellSelection: false as const }
                : {
                      getRowId: (row: Row): string => row.id,
                      cellSelection: { mode: 'range' as const },
                  }),
            variableRowHeights: {
                getHeight: (params): number => {
                    callbacks++;
                    if (params.kind === 'data') {
                        if (rejectHeight) throw new Error('Height callback rejected');
                        return params.data.height;
                    }
                    if (params.kind === 'synthetic') {
                        if ('data' in params) throw new Error('Fabricated synthetic data');
                        return params.node.kind === 'aggregate' ? 15.5 : 31.5;
                    }
                    throw new Error('Unexpected height region');
                },
            },
            columnDefs: [
                { key: 'id', width: 90, pinned: 'start' },
                { key: 'team', width: 480, isSortable: true, isFilterable: true },
                { key: 'height', width: 100 },
                { key: 'value', width: 100, pinned: 'end', cellDataType: 'number' },
            ],
            ...(nested
                ? {
                      treeData: {
                          getChildren: (row: Row): readonly Row[] | undefined => row.children,
                          getTreeKey: (row: Row): string => row.id,
                      },
                  }
                : tree
                  ? {
                        treeData: {
                            getDataPath: (row: Row): readonly string[] => [row.team, row.id],
                        },
                    }
                  : { rowGrouping: { columns: ['team'] } }),
            groupTotals: true,
            grandTotal: true,
            defaultExpandedDepth: 'all',
            diagnostics: {
                onFrame: (frame): void => {
                    frames.push(frame);
                },
            },
        });
        document.querySelector('#status')!.textContent = 'ready';
        return value;
    } catch (error) {
        document.querySelector('#status')!.textContent = String(error);
        throw error;
    }
})();
grid.addEventListener('modelUpdated', ({ source }): void => {
    modelEvents++;
    modelEventSources.push(source);
});
window.addEventListener(
    'pagehide',
    () => {
        grid.destroy();
        releaseHeldBlock();
    },
    { once: true },
);
