import { Grid } from '../../../src/grid/FullGrid.ts';
import { SurfaceCoordinator } from '../../../src/rendering/SurfaceCoordinator.ts';
import type { GridOptions, RowHeightAddress } from '../../../src/types';
import type { ViewportSubscription, RemoteRowsResult } from '../../../src/data/remote/RemoteTypes';
import '../../../src/styles/grid.scss';

interface Row {
    id: string;
    height: number;
    value: number;
}
export let reads = 0;
export let callbacks = 0;
export let failure = false;
export const errors: string[] = [];
export let lastFrame: unknown;
export function setFailure(value: boolean): void {
    failure = value;
}
export function failNextSurfaceCommit(): void {
    const original = SurfaceCoordinator.prototype.commitLayout;
    SurfaceCoordinator.prototype.commitLayout = function (): never {
        SurfaceCoordinator.prototype.commitLayout = original;
        throw new Error('Injected flat height surface failure');
    };
}
const container = document.querySelector<HTMLElement>('#grid')!;
const mode = new URLSearchParams(location.search).get('mode') ?? 'direct';
const noId = new URLSearchParams(location.search).get('noid') === '1';
export const heightAddresses = new Map<string, Readonly<RowHeightAddress>>();
export const heightOverrides = new Map<number, number>();
function row(index: number): Row {
    return {
        id: `r${index}`,
        height: index === 555_555 ? 500 : 13.5 + (index % 4) * 7,
        value: index,
    };
}
export const clientRows =
    mode === 'client' ? Array.from({ length: 100 }, (_, index) => row(index)) : [];
const source = (
    mode === 'client'
        ? { rowData: clientRows }
        : mode === 'direct'
          ? {
                rowSource: {
                    getRowCount: (): number => 1_000_000,
                    getRow: (index): Row => {
                        reads++;
                        return row(index);
                    },
                },
            }
          : mode === 'viewport'
            ? {
                  rowModelType: 'viewport',
                  viewportOptions: { initialRowCount: { kind: 'known', count: 1_000_000 } },
                  viewportDatasource: {
                      connect: (consumer): ViewportSubscription => {
                          let version = 0;
                          let active = true;
                          return {
                              setViewport: (request): void => {
                                  const update = {
                                      generation: request.generation,
                                      version: ++version,
                                      startRow: request.firstRow,
                                      rows: Array.from(
                                          { length: request.lastRow - request.firstRow + 1 },
                                          (_, index) => row(request.firstRow + index),
                                      ),
                                      rowCount: { kind: 'final' as const, count: 1_000_000 },
                                  };
                                  reads += update.rows.length;
                                  queueMicrotask(() => {
                                      if (active) consumer.push(update);
                                  });
                              },
                              destroy: (): void => {
                                  active = false;
                              },
                          };
                      },
                  },
              }
            : {
                  rowModelType: mode === 'serverSide' ? 'serverSide' : 'infinite',
                  remoteOptions: {
                      initialRowCount: { kind: 'known', count: 1_000_000 },
                      blockSize: 50,
                      maxBlocks: 2,
                      prefetchBlocks: 0,
                  },
                  datasource: {
                      getRows: async (request): Promise<Readonly<RemoteRowsResult<Row>>> => {
                          const rows = Array.from(
                              { length: request.endRow - request.startRow },
                              (_, index) => row(request.startRow + index),
                          );
                          reads += rows.length;
                          return {
                              startRow: request.startRow,
                              rows,
                              rowCount: { kind: 'final', count: 1_000_000 },
                          };
                      },
                  },
              }
) satisfies Pick<
    GridOptions<Row>,
    | 'rowModelType'
    | 'rowData'
    | 'rowSource'
    | 'datasource'
    | 'remoteOptions'
    | 'viewportDatasource'
    | 'viewportOptions'
>;
export const grid = new Grid<Row>({
    ...source,
    container,
    columnDefs: [
        { key: 'id', width: 120, pinned: 'start', isFilterable: true },
        { key: 'height', width: 900 },
        { key: 'value', width: 120, pinned: 'end' },
    ],
    getRowId: noId ? undefined : (row: Row): string => row.id,
    variableRowHeights: {
        getHeight: (params): number | undefined => {
            callbacks++;
            if (failure) throw new Error('height callback failed');
            if (
                !noId &&
                params.kind === 'data' &&
                (!('rowId' in params.address) || params.address.rowId !== params.data.id)
            )
                throw new Error('Height callback lost the configured source identity');
            if (params.kind === 'data') {
                if (mode === 'client' || params.data.id === 'r40')
                    heightAddresses.set(params.data.id, params.address);
                return heightOverrides.get(params.sourceIndex) ?? params.data.height;
            }
            return undefined;
        },
    },
    diagnostics: {
        onFrame: (frame): void => {
            lastFrame = frame;
        },
    },
    onError: (event): void => {
        errors.push(event.message);
    },
});
document.querySelector('#status')!.textContent = 'ready';
window.addEventListener('pagehide', () => grid.destroy());
