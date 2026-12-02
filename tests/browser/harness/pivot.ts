import { Grid } from '../../../src/grid/FullGrid';
import type { GridOptions, GridState, PivotOptions } from '../../../src';
import '../../../src/styles/grid.scss';

interface Row {
    id: string;
    group: string;
    key: string;
    amount: number;
}
const query = new URLSearchParams(location.search);
export const stats = {
    keys: 0,
    values: 0,
    wrongCallbacks: 0,
    failFormatter: false,
    events: [] as string[],
};
export const data: readonly Row[] = Array.from({ length: 120 }, (_, i) => ({
    id: `r${i}`,
    group: `Group ${i % 6}`,
    key: `Q${(i % 4) + 1}`,
    amount: i + 1,
}));
export const config: Readonly<PivotOptions> = {
    pivotColumns: ['key'],
    rowGroupColumns: ['group'],
    measures: [{ measureId: 'sales', colId: 'amount', aggFunc: 'sum' }],
    groupTotals: true,
    columnTotals: true,
    rowTotals: true,
};
export let grid: Grid<Row>;
const options = (): GridOptions<Row> & {
    rowData: readonly Row[];
    rowMode?: 'client';
    getRowId?: (row: Row) => string;
} => ({
    container: document.querySelector<HTMLElement>('#grid')!,
    direction: query.get('direction') === 'rtl' ? 'rtl' : 'ltr',
    rowData: data,
    ...(query.has('noId')
        ? { generateRowId: 'index' as const }
        : { getRowId: (row: Row): string => row.id }),
    rowSelection: { mode: 'multiple', showCheckbox: true, checkboxPlacement: 'selectionColumn' },
    cellSelection: { mode: 'range' },
    clipboard: {},
    history: {},
    columnDefs: [
        { key: 'id', name: 'ID', pinned: 'start', width: 90 },
        { key: 'group', name: 'Group', isFilterable: true },
        { key: 'key', name: 'Quarter', isFilterable: true },
        {
            key: 'amount',
            name: 'Sales',
            isSortable: true,
            isEditable: true,
            valueGetter: ({ data }): number => {
                stats.values++;
                return data.amount;
            },
            formatter: ({ value }): string => {
                if (grid?.getPivotState().enabled) {
                    stats.wrongCallbacks++;
                    throw new Error('Source formatter reached pivot');
                }
                return String(value);
            },
        },
    ],
    defaultColDef: { isResizable: true, isSortable: true },
    pivotKeyGetter: ({ value }): string | null => {
        stats.keys++;
        return typeof value === 'string' ? value : null;
    },
    pivotValueFormatter: ({ value }): string => {
        if (stats.failFormatter) throw new Error('Pivot formatter failure');
        return `$${String(value ?? '')}`;
    },
    pivotAggregateFunctions: {
        guardedSum: {
            compute: ({ values }): number => {
                let sum = 0;
                for (const value of values) {
                    if (typeof value !== 'number') continue;
                    if (value < 0) throw new Error('Negative pivot amount');
                    sum += value;
                }
                return sum;
            },
        },
    },
    ...(query.has('fullWidth')
        ? {
              getFullWidth: ({ data }: import('../../../src').RealRowParams<Row>): boolean =>
                  data.id === 'r0',
              fullWidthHeight: { measureHeight: false },
              fullWidthRenderer: (): { element: HTMLElement; destroy(): void } => {
                  const element = document.createElement('div');
                  element.textContent = 'Source full-width row';
                  return { element, destroy(): void {} };
              },
          }
        : {}),
    ...(query.has('initial') ? { pivot: config } : {}),
    ...(query.has('heights')
        ? {
              variableRowHeights: {
                  getHeight: (params) =>
                      params.kind === 'synthetic' && params.node.kind === 'pivotResult'
                          ? params.node.level * 3 + 27.5
                          : 26,
              },
          }
        : {}),
    ...(query.has('pins')
        ? {
              pinnedRows: {
                  top: [
                      {
                          id: 'supplied',
                          data: { id: 'pin', group: 'Supplied', key: 'Q1', amount: 999 },
                      },
                  ],
              },
              pinnedTotals: { grand: 'bottom', placement: 'move' },
          }
        : {}),
    onPivotChanged: () => stats.events.push('pivotChanged'),
    onColumnStateChanged: () => stats.events.push('columns'),
    onStateChanged: () => stats.events.push('state'),
});
export function enter(): void {
    grid.setPivot(config);
}
export function snapshot(): Readonly<GridState> {
    return JSON.parse(JSON.stringify(grid.getState())) as GridState;
}
export function recreate(
    initialState?: Readonly<GridState>,
    overrides: Readonly<
        Pick<GridOptions<Row>, 'pivot' | 'variableRowHeights' | 'detail'> & {
            rowData?: readonly Row[];
        }
    > = {},
): void {
    grid?.destroy();
    grid = new Grid({ ...options(), ...overrides, ...(initialState ? { initialState } : {}) });
}
recreate();
document.querySelector('#status')!.textContent = 'ready';
