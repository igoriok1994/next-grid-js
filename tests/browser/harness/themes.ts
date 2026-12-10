import { Grid } from '../../../src/grid/FullGrid';
import type { ColumnDef } from '../../../src/types';
import '../../../src/styles/grid.scss';

export interface Row {
    id: number;
    name: string;
    value: number;
}

export const host = document.querySelector<HTMLElement>('#grid')!;
export const rows: Row[] = Array.from({ length: 20 }, (_, index) => ({
    id: index,
    name: `Name ${index}`,
    value: index * 3,
}));
export const columns: ColumnDef<Row>[] = [
    { key: 'id', width: 80 },
    { key: 'name', width: 140 },
    { key: 'value', width: 140 },
];

export interface HarnessOptions {
    columnDefs?: ColumnDef<Row>[];
    theme?: 'light' | 'dark' | 'auto';
    density?: 'default' | 'compact';
    rowHeight?: number;
    /** Turns on single-row selection by click. */
    selectRows?: boolean;
}

export let grid: Grid<Row> | null = null;

/** Builds the one grid of the page from the options a test passes. */
export function create(options: HarnessOptions = {}): Grid<Row> {
    grid?.destroy();
    const base = {
        container: host,
        columnDefs: options.columnDefs ?? columns,
        rowData: rows,
        theme: options.theme,
        density: options.density,
        rowHeight: options.rowHeight,
    };
    grid = options.selectRows
        ? new Grid<Row>({
              ...base,
              rowSelection: { mode: 'single', selectOnRowClick: true },
              getRowId: (row: Row): string => String(row.id),
          })
        : new Grid<Row>(base);
    return grid;
}

/**
 * Appends a preset's CSS after the base stylesheet, as an application loads a theme. The theme
 * code is imported on request, so a page that never calls this never loads it. Call it before
 * `create`: a grid without `rowHeight` reads the row height token when it is built.
 */
export async function applyTheme(name: 'slate' | 'jade' | 'fjord'): Promise<void> {
    const [{ createGridTheme }, { THEME_PRESETS }] = await Promise.all([
        import('../../../src/themes/createGridTheme'),
        import('../../../src/themes/presets'),
    ]);
    const style = document.createElement('style');
    style.dataset.theme = name;
    style.textContent = createGridTheme(THEME_PRESETS[name]).css;
    document.head.append(style);
}

/** The theme's token values, to compare with what a grid computes. */
export async function themeTokens(name: 'slate' | 'jade' | 'fjord'): Promise<{
    light: Record<string, string>;
    dark: Record<string, string>;
}> {
    const [{ createGridTheme }, { THEME_PRESETS }] = await Promise.all([
        import('../../../src/themes/createGridTheme'),
        import('../../../src/themes/presets'),
    ]);
    const theme = createGridTheme(THEME_PRESETS[name]);
    return { light: { ...theme.light }, dark: { ...theme.dark } };
}
