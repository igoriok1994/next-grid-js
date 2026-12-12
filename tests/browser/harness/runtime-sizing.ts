import { Grid } from '../../../src/grid/FullGrid';
import type {
    ColumnDef,
    DetailContentParams,
    GridDensity,
    GridOptions,
    GridTheme,
    MountedRowContent,
    RemoteDatasource,
    RemoteRowsResult,
    RowContentParams,
} from '../../../src/types';
import { encodeHierarchyKey } from '../../../src/data/hierarchy/HierarchyKey';
import type { RowHeightBounds } from '../../../src/types/layout';
import '../../../src/styles/grid.scss';

export interface SizingRow {
    id: number;
    name: string;
    team: string;
    quarter: string;
}

/** A scenario is a set of options; the spec drives the sizing API on the grid it gets back. */
export interface SizingScenario {
    /** The host element: `main` (default) or `second`, for a grid to compare with. */
    target?: 'main' | 'second';
    rows?: number;
    rowHeight?: number;
    headerRowHeight?: number;
    density?: GridDensity;
    theme?: GridTheme;
    trackFrames?: boolean;
    /** Puts both columns under one group, so the header has two rows. */
    grouped?: boolean;
    /** Variable row heights; `even` gives rows with an even id 60 px and leaves the rest. */
    variable?: 'none' | 'even';
    rowHeightBounds?: RowHeightBounds;
    /**
     * Every fourth row (id 1, 5, 9, ...) is a full-width row. `estimate` uses the default
     * estimate, `estimate80` an explicit 80 px estimate (neither is measured), `measured` measures
     * content twice the body row height.
     */
    fullWidth?: 'estimate' | 'estimate80' | 'measured';
    /** Every row is a master whose detail is 90 px tall. */
    detail?: boolean;
    /** Groups the rows by team (three teams), all groups expanded unless `expandedDepth` says. */
    rowGrouping?: boolean;
    expandedDepth?: 0 | 'all';
    /** Adds the team column without grouping, so grouping can be turned on later. */
    teamColumn?: boolean;
    /** Two supplied rows pinned at the top (ids 1000, 1002) and one at the bottom (id 1001). */
    pinned?: boolean;
    /** Pins the grand total at the bottom (with `rowGrouping` or `pivot`). */
    pinnedTotals?: boolean;
    /** Starts in client pivot: rows grouped by team and name, a column per quarter. */
    pivot?: boolean;
    /**
     * Loads the rows from a datasource instead: `infinite` rows in blocks of 100, or a `hierarchy`
     * of server-side groups by team (all expanded) whose leaves load in blocks of 100.
     */
    remote?: 'infinite' | 'hierarchy';
}

let nextHeightCall: (() => void) | undefined;
let renderedFrames = 0;

const grids = new Map<string, Grid<SizingRow>>();

/** The `getRows` calls every remote datasource of this page received. */
let remoteRequests = 0;

function createRows(count: number): SizingRow[] {
    const rows = new Array<SizingRow>(count);
    for (let index = 0; index < count; index++)
        rows[index] = {
            id: index,
            name: `Name ${index}`,
            team: `Team ${index % 3}`,
            quarter: `Q${(index % 4) + 1}`,
        };
    return rows;
}

const columns: ColumnDef<SizingRow>[] = [
    { colId: 'id', key: 'id', width: 120 },
    { colId: 'name', key: 'name', width: 200, isEditable: true, isSortable: true },
];

function fullWidthOptions(
    mode: NonNullable<SizingScenario['fullWidth']>,
): Partial<GridOptions<SizingRow>> {
    return {
        getFullWidth: (params): boolean => params.data.id % 4 === 1,
        fullWidthRenderer: (params): MountedRowContent<SizingRow, RowContentParams<SizingRow>> => {
            const element = params.document.createElement('div');
            element.className = 'sizing-full-width';
            element.textContent = `Full width ${params.data.id}`;
            if (mode === 'measured')
                element.style.cssText =
                    'box-sizing:border-box;height:calc(var(--next-grid-row-height) * 2)';
            return { element, destroy: (): void => {} };
        },
        fullWidthHeight:
            mode === 'measured'
                ? undefined
                : mode === 'estimate80'
                  ? { estimatedHeight: 80, measureHeight: false }
                  : { measureHeight: false },
    };
}

function detailOptions(): Partial<GridOptions<SizingRow>> {
    return {
        detail: {
            isMaster: (): boolean => true,
            estimatedHeight: 90,
            measureHeight: false,
            renderer: (params): MountedRowContent<SizingRow, DetailContentParams<SizingRow>> => {
                const element = params.document.createElement('section');
                element.className = 'sizing-detail';
                element.textContent = `Detail ${params.data.id}`;
                return { element, destroy: (): void => {} };
            },
        },
    };
}

function pinnedRow(id: number): { id: string; data: SizingRow } {
    return {
        id: `pin-${id}`,
        data: { id, name: `Pinned ${id}`, team: 'Pinned', quarter: 'Q1' },
    };
}

/** Answers from `count` rows; a hierarchy groups them by team at the root. */
function createDatasource(count: number): RemoteDatasource<SizingRow> {
    const rows = createRows(count);
    return {
        getRows: async (request): Promise<RemoteRowsResult<SizingRow>> => {
            remoteRequests++;
            const groups = request.groupKeys ?? [];
            if (!request.rowGroupCols?.length)
                return {
                    startRow: request.startRow,
                    rows: rows.slice(request.startRow, request.endRow),
                    rowCount: { kind: 'final', count },
                };
            if (!groups.length) {
                const teams = [...new Set(rows.map((row) => row.team))];
                return {
                    startRow: request.startRow,
                    nodes: teams.slice(request.startRow, request.endRow).map((team) => ({
                        kind: 'group' as const,
                        key: encodeHierarchyKey(team),
                        label: team,
                        childCount: {
                            kind: 'final' as const,
                            count: rows.filter((row) => row.team === team).length,
                        },
                    })),
                    rowCount: { kind: 'final', count: teams.length },
                };
            }
            const members = rows.filter((row) => encodeHierarchyKey(row.team) === groups[0]);
            return {
                startRow: request.startRow,
                nodes: members
                    .slice(request.startRow, request.endRow)
                    .map((data) => ({ kind: 'leaf' as const, data })),
                rowCount: { kind: 'final', count: members.length },
            };
        },
    };
}

/** The row source options: the rows themselves, or a datasource. */
function remoteOptions(scenario: Readonly<SizingScenario>): Readonly<Record<string, unknown>> {
    const count = scenario.rows ?? 200;
    if (!scenario.remote) return { rowData: createRows(count) };
    return {
        rowModelType: scenario.remote === 'infinite' ? 'infinite' : 'serverSide',
        datasource: createDatasource(count),
        remoteOptions: {
            blockSize: 100,
            maxBlocks: 100,
            prefetchBlocks: 0,
            initialRowCount:
                scenario.remote === 'infinite'
                    ? { kind: 'known', count }
                    : { kind: 'known', count: 3 },
        },
        ...(scenario.remote === 'hierarchy'
            ? { rowGrouping: { columns: ['team'] }, defaultExpandedDepth: 'all' }
            : {}),
    };
}

/** Builds the grid of one host, replacing the one it had. */
function create(scenario: SizingScenario = {}): Grid<SizingRow> {
    const target = scenario.target ?? 'main';
    grids.get(target)?.destroy();
    grids.delete(target);
    // The optional features are spread in, so the literal is checked as plain options.
    const grid = new Grid<SizingRow>({
        container: document.getElementById(target)!,
        columnDefs: scenario.pivot
            ? [
                  ...columns,
                  { colId: 'team', key: 'team', width: 100 },
                  { colId: 'quarter', key: 'quarter', width: 80 },
              ]
            : scenario.rowGrouping || scenario.teamColumn || scenario.remote === 'hierarchy'
              ? [...columns, { colId: 'team', key: 'team', width: 100 }]
              : columns,
        ...(scenario.grouped
            ? { columnGroups: [{ groupId: 'all', name: 'All', children: ['id', 'name'] }] }
            : {}),
        ...remoteOptions(scenario),
        getRowId: (row): string => String(row.id),
        rowHeight: scenario.rowHeight,
        headerRowHeight: scenario.headerRowHeight,
        density: scenario.density,
        theme: scenario.theme,
        ...(scenario.trackFrames
            ? {
                  diagnostics: {
                      onFrame: (): void => {
                          renderedFrames++;
                      },
                  },
              }
            : {}),
        ...(scenario.rowHeightBounds ? { rowHeightBounds: scenario.rowHeightBounds } : {}),
        ...(scenario.variable === 'even'
            ? {
                  variableRowHeights: {
                      getHeight: (params): number | undefined => {
                          const callback = nextHeightCall;
                          nextHeightCall = undefined;
                          callback?.();
                          return (params.kind === 'data' || params.kind === 'pinned') &&
                              params.data.id % 2 === 0
                              ? 60
                              : undefined;
                      },
                  },
              }
            : scenario.variable === 'none'
              ? { variableRowHeights: {} }
              : {}),
        ...(scenario.fullWidth ? fullWidthOptions(scenario.fullWidth) : {}),
        ...(scenario.detail ? detailOptions() : {}),
        ...(scenario.rowGrouping
            ? {
                  rowGrouping: { columns: ['team'] },
                  defaultExpandedDepth: scenario.expandedDepth ?? 'all',
              }
            : {}),
        ...(scenario.pinned
            ? {
                  pinnedRows: {
                      top: [pinnedRow(1000), pinnedRow(1002)],
                      bottom: [pinnedRow(1001)],
                  },
              }
            : {}),
        ...(scenario.pinnedTotals
            ? {
                  pinnedTotals: { grand: 'bottom', placement: 'copy' },
                  ...(scenario.rowGrouping ? { grandTotal: true } : {}),
              }
            : {}),
        ...(scenario.pivot
            ? {
                  pivot: {
                      rowGroupColumns: ['team', 'name'],
                      pivotColumns: ['quarter'],
                      measures: [{ measureId: 'ids', colId: 'id', aggFunc: 'sum' }],
                      rowTotals: true,
                      groupTotals: true,
                      columnTotals: true,
                  },
              }
            : {}),
    } as GridOptions<SizingRow>);
    grids.set(target, grid);
    return grid;
}

/** The grid of a host, created earlier by `create`. */
function get(target: 'main' | 'second' = 'main'): Grid<SizingRow> {
    const grid = grids.get(target);
    if (!grid) throw new Error(`No grid in ${target}`);
    return grid;
}

function failNextHeightCall(): void {
    onNextHeightCall(() => {
        throw new Error('height callback failed');
    });
}

function onNextHeightCall(callback: () => void): void {
    nextHeightCall = callback;
}

function getRenderedFrames(): number {
    return renderedFrames;
}

function getRowHeightResetVersion(): number {
    return Reflect.get(get(), 'rowHeightResetVersion') as number;
}

/** Replaces the rows of a grid with fresh rows of the same shape. */
function replaceRows(count: number, target: 'main' | 'second' = 'main'): void {
    get(target).setRowData(createRows(count));
}

/**
 * Makes the next pinned-region focus reconcile throw once. A pivot size change runs it after the
 * new geometry was accepted, so this fails the change after its presentation committed.
 */
function failNextFocusReconcile(target: 'main' | 'second' = 'main'): void {
    const pipeline = Reflect.get(get(target), 'commandPipeline') as {
        reconcilePinnedRegionFocus: () => void;
    };
    pipeline.reconcilePinnedRegionFocus = (): void => {
        Reflect.deleteProperty(pipeline, 'reconcilePinnedRegionFocus');
        throw new Error('focus reconcile failed');
    };
}

/**
 * Makes the next prepared presentation throw once right after it committed. A row height reset
 * accepts its new geometry before that point, so this fails the change after acceptance.
 */
function failAfterNextPresentation(target: 'main' | 'second' = 'main'): void {
    const coordinator = Reflect.get(get(target), 'frameCoordinator') as {
        preparePresentation: (...args: unknown[]) => () => void;
    };
    const prepare = coordinator.preparePresentation;
    coordinator.preparePresentation = (...args: unknown[]): (() => void) => {
        Reflect.deleteProperty(coordinator, 'preparePresentation');
        const commit = prepare.apply(coordinator, args);
        return Object.assign((): void => {
            commit();
            throw new Error('presentation failed after commit');
        }, commit);
    };
}

/** The `getRows` calls the remote datasources received so far. */
function getRemoteRequests(): number {
    return remoteRequests;
}

/** Gives the remote grid of a host a new datasource over the same rows. */
function replaceDatasource(count: number, target: 'main' | 'second' = 'main'): void {
    get(target).setRemoteDatasource(createDatasource(count));
}

const harness = {
    create,
    get,
    failNextHeightCall,
    failNextFocusReconcile,
    failAfterNextPresentation,
    onNextHeightCall,
    getRenderedFrames,
    getRowHeightResetVersion,
    replaceRows,
    getRemoteRequests,
    replaceDatasource,
};

declare global {
    interface Window {
        sizingHarness: typeof harness;
    }
}

window.sizingHarness = harness;
