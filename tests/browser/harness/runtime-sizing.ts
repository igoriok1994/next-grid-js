import { Grid } from '../../../src/grid/FullGrid';
import type { ColumnDef, GridDensity, GridTheme } from '../../../src/types';
import '../../../src/styles/grid.scss';

export interface SizingRow {
    id: number;
    name: string;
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
    /** Puts both columns under one group, so the header has two rows. */
    grouped?: boolean;
}

const grids = new Map<string, Grid<SizingRow>>();

function createRows(count: number): SizingRow[] {
    const rows = new Array<SizingRow>(count);
    for (let index = 0; index < count; index++) rows[index] = { id: index, name: `Name ${index}` };
    return rows;
}

const columns: ColumnDef<SizingRow>[] = [
    { colId: 'id', key: 'id', width: 120 },
    { colId: 'name', key: 'name', width: 200, isEditable: true, isSortable: true },
];

/** Builds the grid of one host, replacing the one it had. */
function create(scenario: SizingScenario = {}): Grid<SizingRow> {
    const target = scenario.target ?? 'main';
    grids.get(target)?.destroy();
    grids.delete(target);
    const grid = new Grid<SizingRow>({
        container: document.getElementById(target)!,
        columnDefs: columns,
        ...(scenario.grouped
            ? { columnGroups: [{ groupId: 'all', name: 'All', children: ['id', 'name'] }] }
            : {}),
        rowData: createRows(scenario.rows ?? 200),
        rowHeight: scenario.rowHeight,
        headerRowHeight: scenario.headerRowHeight,
        density: scenario.density,
        theme: scenario.theme,
    });
    grids.set(target, grid);
    return grid;
}

/** The grid of a host, created earlier by `create`. */
function get(target: 'main' | 'second' = 'main'): Grid<SizingRow> {
    const grid = grids.get(target);
    if (!grid) throw new Error(`No grid in ${target}`);
    return grid;
}

const harness = { create, get };

declare global {
    interface Window {
        sizingHarness: typeof harness;
    }
}

window.sizingHarness = harness;
