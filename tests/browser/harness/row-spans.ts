import { Grid } from '../../../src/grid/FullGrid';
import {
    GridSpanCommands,
    type ResolvedSpanRow,
    type ResolvedSpanColumn,
} from '../../../src/grid/commands/GridSpanCommands';
import type {
    CellSpan,
    ColumnDef,
    CellEditorInstance,
    CellRendererInstance,
    MountedRowContent,
    DetailContentParams,
    GridOptions,
} from '../../../src/types';
import '../../../src/styles/grid.scss';

interface Row {
    id: string;
    value?: unknown;
    children?: readonly Row[];
}
const parameters = new URLSearchParams(location.search);
const start = parameters.has('scaled') ? 1_900_000 : 0;
const spanWidth = parameters.has('pin') ? 3 : 100;
const source = parameters.get('source');
let memberHeight = 500;
export const mounted: string[] = [];
export const disposed: string[] = [];
export const reads: string[] = [];
export const writes: string[] = [];
export const editors: string[] = [];
export const rows: Row[] = Array.from({ length: 300 }, (_, index) => ({ id: `r${index + start}` }));
const columns: ColumnDef<Row>[] = Array.from({ length: 104 }, (_, index) => ({
    colId: `c${index}`,
    name: `Column ${index}`,
    width: 80,
    pinned:
        index < spanWidth && parameters.has('pin')
            ? (parameters.get('pin') as 'start' | 'end')
            : undefined,
    valueGetter: ({ data, colId }): unknown => {
        reads.push(`${data.id}:${colId}`);
        return colId === 'c103' ? 'group' : 'value' in data ? data.value : `${data.id}:${colId}`;
    },
    isEditable: true,
    cellEditor: parameters.has('custom')
        ? ({ document, rowId, colId, value }): CellEditorInstance => {
              const element = document.createElement('input');
              element.value = String(value ?? '');
              return {
                  element,
                  getValue: (): string => element.value,
                  mount: (): void => {
                      editors.push(`mount:${rowId}:${colId}`);
                  },
                  destroy: (): void => {
                      editors.push(`destroy:${rowId}:${colId}`);
                  },
              };
          }
        : undefined,
    valueSetter: ({ data, colId, newValue }): Row => {
        writes.push(`${data.id}:${colId}`);
        return { ...data, value: newValue };
    },
    cellRenderer: parameters.has('plain')
        ? undefined
        : ({ document, rowId, colId, formattedValue }): CellRendererInstance<Row> => {
              const id = `${rowId}:${colId}`;
              const element = document.createElement('span');
              element.textContent = formattedValue;
              return {
                  element,
                  mount: (): void => {
                      mounted.push(id);
                  },
                  destroy: (): void => {
                      disposed.push(id);
                  },
              };
          },
}));
export const declaration: CellSpan = {
    spanId: 'rectangle',
    rows: rows.slice(0, 100).map(({ id }) => ({ rowId: id })),
    colIds: columns.slice(0, spanWidth).map(({ colId }) => colId!),
    anchor: { row: { rowId: `r${start}` }, colId: 'c0' },
};
const common: Pick<
    GridOptions<Row>,
    | 'container'
    | 'columnDefs'
    | 'direction'
    | 'rowHeight'
    | 'variableRowHeights'
    | 'rowOverscan'
    | 'columnOverscan'
    | 'cellSelection'
    | 'rowSelection'
    | 'clipboard'
    | 'fill'
    | 'history'
    | 'detail'
    | 'cellSpans'
> = {
    container: document.querySelector<HTMLElement>('#grid')!,
    columnDefs: columns,
    direction: parameters.has('rtl') ? 'rtl' : 'ltr',
    rowHeight: parameters.has('fractional') ? 27.5 : 26,
    variableRowHeights: parameters.has('variable')
        ? {
              getHeight: (params): number =>
                  params.kind === 'data' && params.sourceIndex === 50 ? memberHeight : 13.5,
          }
        : undefined,
    rowOverscan: parameters.has('capacity') ? 2048 : 0,
    columnOverscan: 0,
    cellSelection: { mode: 'range' as const },
    rowSelection: { mode: 'multiple' as const, showCheckbox: false },
    clipboard: {},
    fill: {},
    history: {},
    detail: parameters.has('detail')
        ? {
              isMaster: (): boolean => true,
              renderer: ({ document }): MountedRowContent<Row, DetailContentParams<Row>> => {
                  const element = document.createElement('div');
                  element.textContent = 'Detail';
                  return { element, destroy(): void {} };
              },
          }
        : undefined,
    cellSpans:
        parameters.has('prototype') || parameters.has('noid') || parameters.has('capacity')
            ? undefined
            : [declaration],
};

function createGrid(): Grid<Row> {
    const identity = parameters.has('noid')
        ? { generateRowId: 'index' as const }
        : { getRowId: ({ id }: Row): string => id };
    if (parameters.has('scaled') || source === 'direct')
        return new Grid<Row>({
            ...common,
            ...identity,
            rowSource: {
                getRowCount: (): number => (parameters.has('scaled') ? 2_000_000 : 300),
                getRow: (index: number): Row => ({ id: `r${index}` }),
                getRowIndexById: (id: string): number => Number(id.slice(1)),
            },
        });
    if (source === 'grouped')
        return new Grid<Row>({
            ...common,
            ...identity,
            rowData: rows,
            rowGrouping: { columns: ['c103'] },
            defaultExpandedDepth: 'all',
        });
    if (source === 'path')
        return new Grid<Row>({
            ...common,
            ...identity,
            rowData: rows,
            treeData: { getDataPath: ({ id }): readonly string[] => ['Branch', id] },
            defaultExpandedDepth: 'all',
        });
    if (source === 'nested')
        return new Grid<Row>({
            ...common,
            ...identity,
            rowData: [{ id: 'parent', children: rows }],
            treeData: {
                getChildren: (data): readonly Row[] | undefined => data.children,
                getTreeKey: (data): string => data.id,
            },
            defaultExpandedDepth: 'all',
        });
    return new Grid<Row>({ ...common, ...identity, rowData: rows });
}

export const grid = createGrid();

export function changeMemberHeight(height: number): void {
    memberHeight = height;
    grid.resetRowHeights();
}

// The opt-in prototype exercises the production pool/renderer while public
// constructor/command admission remains closed until the three-engine gate.
if (parameters.has('prototype')) {
    // Constructor binding precedes the prototype injection; its ordinary-cell
    // reads are outside the declared-span evidence boundary.
    reads.length = 0;
    const owner = new GridSpanCommands();
    owner
        .prepare([declaration], {
            allowRowSpans: true,
            sourceEpoch: Reflect.get(grid, 'commandPipeline').getIdentityModel().getDataEpoch(),
            pivot: false,
            checkboxColId: null,
            resolveRow: (address): ResolvedSpanRow | undefined =>
                address.kind === undefined
                    ? { identity: address.rowId, displayIndex: Number(address.rowId.slice(1)) }
                    : undefined,
            resolveColumn: (id): ResolvedSpanColumn => {
                const index = Number(id.slice(1));
                return {
                    partition: (parameters.get('pin') ?? 'center') as 'start' | 'center' | 'end',
                    index,
                    order: index,
                    offset: index * 80,
                    width: 80,
                };
            },
        })
        .accept();
    Reflect.set(Reflect.get(grid, 'commandPipeline'), 'spanCommands', owner);
    Reflect.get(grid, 'scheduleRender').call(grid);
}
