import { Grid } from '../../src/grid/Grid';
import type {
    CellSelectionOptions,
    ColumnDef,
    GridRenderDiagnostics,
    RowSelectionOptions,
    GridStatePatch,
} from '../../src/types';
import '../../src/styles/grid.scss';

interface Row {
    id: number;
    value: number;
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
declare global {
    interface Window {
        nextGridInteractionFixture: typeof fixture;
    }
}
window.nextGridInteractionFixture = fixture;
create();
