import { Grid } from '../../src/grid/Grid';
import type { ColumnDef, GridState, GridRenderDiagnostics } from '../../src/types';
import '../../src/styles/grid.scss';

interface TestRow {
    id: number;
    value: number;
}
const host = document.querySelector<HTMLElement>('#grid');
if (!host) throw new Error('Column fixture missing host');
let calls = 0;
let failing = false;
let failedColumn: string | undefined;
let mutateInGetter = false;
const trace: string[] = [];
const frames: Readonly<GridRenderDiagnostics>[] = [];
const rows = Array.from({ length: 1000 }, (_, i) => ({ id: i, value: 1000 - i }));
const definitions: readonly ColumnDef<TestRow>[] = Array.from({ length: 1000 }, (_, i) => ({
    colId: `c${i}`,
    name: `Column ${i}`,
    key: 'value',
    width: 120,
    isSortable: true,
    isFilterable: true,
    isResizable: i === 0,
    minWidth: 80,
    maxWidth: i === 0 ? 220 : undefined,
    isMovable: i !== 7,
    valueGetter: ({ data }): number => {
        calls++;
        if (mutateInGetter) grid.setColumnWidth('c0', 160);
        if (failing && (failedColumn === undefined || failedColumn === `c${i}`))
            throw new Error('Column fixture failure');
        return data.value;
    },
    formatter: ({ value }): string => {
        calls++;
        return `${i}:${String(value)}`;
    },
}));
function create(initialState?: Readonly<GridState>): Grid<TestRow> {
    return new Grid({
        container: host!,
        columnDefs: definitions,
        rowData: rows,
        initialState,
        diagnostics: {
            onFrame: (frame): void => {
                frames.push(frame);
            },
        },
        onColumnStateChanged: (): void => {
            trace.push('columnStateChanged');
        },
        onSortChanged: (): void => {
            trace.push('sortChanged');
        },
        onFilterChanged: (): void => {
            trace.push('filterChanged');
        },
        onPaginationChanged: (): void => {
            trace.push('paginationChanged');
        },
        onStateChanged: (): void => {
            trace.push('stateChanged');
        },
        onModelUpdated: (): void => {
            trace.push('modelUpdated');
        },
        onError: (): void => {
            trace.push('error');
        },
    });
}
let grid = create();
window.nextGridColumnFixture = {
    get grid(): Grid<TestRow> {
        return grid;
    },
    get calls(): number {
        return calls;
    },
    get trace(): readonly string[] {
        return trace;
    },
    get frames(): readonly Readonly<GridRenderDiagnostics>[] {
        return frames;
    },
    clear(): void {
        calls = 0;
        trace.length = 0;
        frames.length = 0;
    },
    fail(value, colId): void {
        failing = value;
        failedColumn = colId;
    },
    mutate(value): void {
        mutateInGetter = value;
    },
    restoreConstructor(): void {
        const state = grid.getState();
        grid.destroy();
        grid = create(state);
    },
};

declare global {
    interface Window {
        nextGridColumnFixture: {
            readonly grid: Grid<TestRow>;
            readonly calls: number;
            readonly trace: readonly string[];
            readonly frames: readonly Readonly<GridRenderDiagnostics>[];
            clear(): void;
            fail(value: boolean, colId?: string): void;
            mutate(value: boolean): void;
            restoreConstructor(): void;
        };
    }
}
