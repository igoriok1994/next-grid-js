import { Grid } from '../../src/grid/Grid';
import type { ColumnDef, GridRenderDiagnostics } from '../../src/types';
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
}

const host = document.querySelector<HTMLElement>('#grid')!;
let grid: Grid<Row>;
let frames: Readonly<GridRenderDiagnostics>[] = [];
let reads = 0;
let ids = 0;
let values = 0;
const events: string[] = [];

function create(options: Readonly<CreateOptions> = {}): void {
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
        colId: `c${index}`,
        name: `Column ${index}`,
        width: 100,
        pinned: options.pinned
            ? index === 0
                ? 'start'
                : index === columns - 1
                  ? 'end'
                  : null
            : null,
        isSortable: true,
        isFilterable: true,
        formatter: ({ data }): string => {
            values++;
            return `${data.id}:c${index}`;
        },
    }));
    const common = {
        container: host,
        columnDefs,
        direction: options.direction,
        rowHeight: options.rowHeight,
        ariaLabel: 'Interaction grid',
        columnGroups: options.groups
            ? [
                  {
                      groupId: 'all',
                      name: 'All columns',
                      children: columnDefs.map((column) => column.colId!),
                  },
              ]
            : undefined,
        getRowId: options.noIdentity
            ? undefined
            : (row: Row): string => {
                  ids++;
                  return String(row.id);
              },
        diagnostics: {
            onFrame: (frame: Readonly<GridRenderDiagnostics>): void => {
                frames.push(frame);
                if (frames.length > 256) frames.shift();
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
