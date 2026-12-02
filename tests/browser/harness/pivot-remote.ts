import { Grid } from '../../../src/grid/FullGrid';
import type {
    GridState,
    GridOptions,
    GridEventType,
    PivotResultCellAddress,
    MountedRowContent,
    RowContentParams,
} from '../../../src';
import {
    createServerPivotFixture,
    serverPivotOptions,
    type ServerSales,
} from '../../fixtures/serverPivot';
import '../../../src/styles/grid.scss';

const params = new URLSearchParams(location.search);
export let grid: Grid<ServerSales>;
export let server: ReturnType<typeof createServerPivotFixture>;
export const events: GridEventType[] = [];
export let failBindings = 0;
export const measured = {
    height: 64,
    mounts: 0,
    disposals: 0,
    element: null as HTMLElement | null,
};

export function failNextBindings(attempts: number): void {
    failBindings = attempts;
}

export function recreate(
    overrides: Partial<
        Pick<GridOptions<ServerSales>, 'remoteOptions' | 'initialState' | 'pivot'>
    > = {},
    prepare?: (fixture: typeof server) => void,
): void {
    grid?.destroy();
    events.length = 0;
    server = createServerPivotFixture(params.has('scaled') ? 135 : 36);
    prepare?.(server);
    grid = new Grid({
        container: document.querySelector<HTMLElement>('#grid')!,
        rowModelType: 'serverSide',
        datasource: server.datasource,
        remoteOptions: {
            blockSize: 4,
            maxBlocks: 14,
            retryCount: 0,
            prefetchBlocks: 0,
            initialRowCount: { kind: 'estimated', count: 18 },
        },
        ...(params.has('initial') ? { pivot: serverPivotOptions } : {}),
        direction: params.has('rtl') ? 'rtl' : 'ltr',
        rowHeight: params.has('fractional') ? 29.5 : 26,
        rowKey: 'id',
        cellSelection: { mode: 'range' },
        clipboard: {},
        columnDefs: [
            { key: 'id', pinned: 'start' },
            { key: 'region', isFilterable: true },
            { key: 'area' },
            { key: 'quarter' },
            { key: 'revenue', isSortable: true },
        ],
        pivotValueFormatter: ({ value }): string => {
            if (failBindings > 0) {
                failBindings--;
                throw new Error('Controlled pivot binding failure');
            }
            return String(value);
        },
        pinnedTotals: { grand: 'bottom', placement: 'move' },
        pivotGroupColumn: { pinned: 'start' },
        ...(params.has('measured')
            ? {
                  getFullWidth: ({ data }: { data: ServerSales }): boolean => data.id === '0',
                  fullWidthHeight: { estimatedHeight: 26, measureHeight: true },
                  fullWidthRenderer: ({
                      document,
                  }: Readonly<RowContentParams<ServerSales>>): MountedRowContent<
                      ServerSales,
                      RowContentParams<ServerSales>
                  > => {
                      const element = document.createElement('div');
                      element.style.height = `${measured.height}px`;
                      element.textContent = 'Measured source';
                      measured.element = element;
                      measured.mounts++;
                      return {
                          element,
                          destroy(): void {
                              measured.disposals++;
                              if (measured.element === element) measured.element = null;
                          },
                      };
                  },
              }
            : {}),
        ...overrides,
    });
    for (const type of ['pivotChanged', 'stateChanged', 'datasourceChanged', 'error'] as const)
        grid.addEventListener(type, () => events.push(type));
    if (params.has('scaled')) {
        const viewport: unknown = Reflect.get(grid, 'viewportModel');
        if (viewport && typeof viewport === 'object')
            Reflect.set(viewport, 'maxPhysicalHeight', 1700);
    }
}

export const config = serverPivotOptions;
export function replaceServer(regions: number, revision: string): void {
    const replacement = createServerPivotFixture(regions);
    replacement.setRevision(revision);
    grid.setRemoteDatasource(replacement.datasource);
}
export function restore(state: Readonly<GridState>): void {
    grid.applyState(state);
}
export function measureId(): string {
    return grid.getState().columns.columns.find(({ colId }) => colId.startsWith('["pivotColumn"'))!
        .colId;
}
export function selectionCell(index: number): Readonly<PivotResultCellAddress> | null {
    const row = grid.getDisplayedPivotNode(index)?.address;
    return row
        ? {
              row,
              column: {
                  kind: 'pivotColumn' as const,
                  schemaKey: row.key.schemaKey,
                  colId: measureId(),
              },
          }
        : null;
}
recreate();
document.querySelector<HTMLOutputElement>('#status')!.value = 'ready';
