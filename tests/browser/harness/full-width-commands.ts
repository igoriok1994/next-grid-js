import { type GridState, type MountedRowContent, type RowContentParams } from '../../../src';
import { SourceFixtureGrid as Grid } from './SourceFixtureGrid';

interface Row {
    id: string;
    value: number;
    full: boolean;
}
interface Probe {
    grid: Grid<Row>;
    host: HTMLElement;
    externalKinds: Set<string>;
    errors: string[];
    counts: { parses: number; writes: number; mounts: number; disposals: number };
    settle(): Promise<void>;
    destroy(): void;
}
let current: Probe | null = null;

export async function mountFullWidthCommands(master = false): Promise<void> {
    current?.destroy();
    const host = document.createElement('div');
    host.style.cssText = 'width:600px;height:180px';
    host.dataset.wp3Commands = 'true';
    document.body.append(host);
    const externalKinds = new Set<string>();
    const errors: string[] = [];
    const counts = { parses: 0, writes: 0, mounts: 0, disposals: 0 };
    let grid: Grid<Row>;
    try {
        grid = new Grid<Row>({
            container: host,
            columnDefs: [
                { key: 'id', width: 80, pinned: 'start' },
                {
                    key: 'value',
                    width: 1000,
                    isEditable: !master,
                    valueParser: (params): number => {
                        counts.parses++;
                        return Number(params.newValue);
                    },
                    valueSetter: (params): Row => {
                        counts.writes++;
                        return { ...params.data, value: Number(params.newValue) };
                    },
                },
            ],
            rowData: Array.from(
                { length: 40 },
                (_, index): Row => ({
                    id: index < 3 ? ['a', 'b', 'c'][index] : 'row' + index,
                    value: index,
                    full: index === 1,
                }),
            ),
            getRowId: (row): string => row.id,
            getFullWidth: (params): boolean =>
                params.data.full || externalKinds.has(params.data.id),
            fullWidthHeight: { estimatedHeight: 80, measureHeight: master },
            fullWidthRenderer: (params): MountedRowContent<Row, RowContentParams<Row>> => {
                counts.mounts++;
                const element = document.createElement('div');
                element.style.height = '150px';
                const button = document.createElement('button');
                button.textContent = 'Inspect ' + params.data.id;
                element.append(button);
                return {
                    element,
                    destroy: (): void => {
                        counts.disposals++;
                    },
                };
            },
            rowSelection: master ? false : { mode: 'multiple', showCheckbox: true },
            cellSelection: master ? false : { mode: 'range' },
            clipboard: master ? false : {},
            fill: master ? false : {},
            detail: master
                ? {
                      isMaster: (params): boolean => params.data.id === 'b',
                      estimatedHeight: 120,
                      measureHeight: false,
                      renderer: (): MountedRowContent<Row> => {
                          counts.mounts++;
                          const element = document.createElement('button');
                          element.textContent = 'Detail child';
                          return {
                              element,
                              destroy: (): void => {
                                  counts.disposals++;
                              },
                          };
                      },
                  }
                : undefined,
            onError: (event): void => {
                errors.push(event.message);
            },
        });
    } catch (error) {
        host.remove();
        throw error;
    }
    current = {
        grid,
        host,
        externalKinds,
        errors,
        counts,
        settle: async (): Promise<void> => {
            for (let i = 0; i < 4; i++)
                await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
        },
        destroy: (): void => {
            grid.destroy();
            host.remove();
        },
    };
    await current.settle();
}

export async function verifyFullWidthCommandRejection(): Promise<{
    rejected: number;
    copy: string | null;
    cut: unknown;
    deleted: unknown;
    parses: number;
    writes: number;
    selection: readonly string[];
    checkboxCount: number;
    selected: boolean;
}> {
    const p = current!;
    const { grid } = p;
    let rejected = 0;
    const attempt = (run: () => unknown): void => {
        try {
            run();
        } catch (error) {
            if (!(error instanceof Error) || !/full.width/i.test(error.message)) throw error;
            rejected++;
        }
    };
    if (!grid.startEditing({ row: { rowId: 'b' }, colId: 'value' })) rejected++;
    attempt(() =>
        grid.setCellRange(
            { row: { rowId: 'a' }, colId: 'value' },
            { row: { rowId: 'c' }, colId: 'value' },
        ),
    );
    grid.setFocusedCell({ row: { rowId: 'a' }, colId: 'value' });
    attempt(() => grid.pasteFromText('1\r\n2'));
    attempt(() =>
        grid.fillCells(
            {
                start: { row: { rowId: 'a' }, colId: 'value' },
                end: { row: { rowId: 'a' }, colId: 'value' },
            },
            {
                start: { row: { rowId: 'a' }, colId: 'value' },
                end: { row: { rowId: 'c' }, colId: 'value' },
            },
        ),
    );
    grid.setFocusedFullWidthRow({ rowId: 'b' });
    const copy = await grid.copyToClipboard();
    const cut = await grid.cutToClipboard();
    const deleted = grid.deleteSelectedCells();
    grid.selectAllRows('all');
    await p.settle();
    const shell = p.host.querySelector<HTMLElement>('.grid-row-content-shell:not([hidden])')!;
    return {
        rejected,
        copy,
        cut,
        deleted,
        parses: p.counts.parses,
        writes: p.counts.writes,
        selection: grid.getSelectionState().rowIds,
        checkboxCount: shell.querySelectorAll('input[type=checkbox]').length,
        selected: shell.classList.contains('grid-row-selected'),
    };
}

export async function verifyFullWidthKindReset(): Promise<{
    before: number;
    after: number;
    focus: ReturnType<Grid<Row>['getFocusPosition']>;
    restoredFocus: ReturnType<Grid<Row>['getFocusPosition']>;
    ordinary: boolean;
    events: string[];
}> {
    const p = current!;
    const { grid } = p;
    grid.setCellRange(
        { row: { rowId: 'a' }, colId: 'value' },
        { row: { rowId: 'a' }, colId: 'value' },
    );
    grid.setCellRange(
        { row: { rowId: 'c' }, colId: 'value' },
        { row: { rowId: 'c' }, colId: 'value' },
        true,
    );
    grid.setFocusedCell({ row: { rowId: 'a' }, colId: 'value' });
    const before = grid.getSelectionState().ranges.length;
    const events: string[] = [];
    grid.addEventListener('selectionChanged', () => events.push('selection'));
    grid.addEventListener('focusChanged', () => events.push('focus'));
    grid.addEventListener('modelUpdated', () => events.push('data'));
    p.externalKinds.add('a');
    grid.resetRowHeights([{ rowId: 'a' }]);
    await p.settle();
    const focus = grid.getFocusPosition();
    p.externalKinds.delete('a');
    grid.resetRowHeights([{ rowId: 'a' }]);
    await p.settle();
    return {
        before,
        after: grid.getSelectionState().ranges.length,
        focus,
        restoredFocus: grid.getFocusPosition(),
        ordinary: grid.setFocusedCell(
            { row: { rowId: 'a' }, colId: 'value' },
            { focusDom: false, ensureVisible: false },
        ),
        events,
    };
}

export async function prepareFullWidthNative(): Promise<void> {
    current!.grid.clearSelection();
    current!.grid.setFocusedFullWidthRow({ rowId: 'b' });
    await current!.settle();
}

export function fullWidthCommandState(): {
    selected: readonly string[];
    focus: ReturnType<Grid<Row>['getFocusPosition']>;
    errors: string[];
} {
    return {
        selected: current!.grid.getSelectionState().rowIds,
        focus: current!.grid.getFocusPosition(),
        errors: current!.errors,
    };
}

export async function restoreFullWidthState(): Promise<GridState['focus']> {
    const p = current!;
    p.grid.setFocusedFullWidthRow({ rowId: 'b' });
    const state = p.grid.getState();
    p.grid.setFocusedHeader('id');
    p.grid.applyState(state);
    await p.settle();
    return p.grid.getState().focus;
}

export async function hideFullWidthPreferredColumn(): Promise<void> {
    const grid = current!.grid;
    grid.setFocusedCell({ row: { rowId: 'c' }, colId: 'value' });
    grid.setFocusedFullWidthRow({ rowId: 'b' });
    grid.setColumnVisibility('value', false);
    await current!.settle();
}

export async function removeFocusedFullWidth(): Promise<void> {
    current!.grid.applyRowTransaction({ remove: ['b'] });
    await current!.settle();
}

export async function setAllColumnsHidden(hidden: boolean): Promise<void> {
    current!.grid.applyColumnStatePatch({
        version: 1,
        columns: [
            { colId: 'id', isVisible: !hidden },
            { colId: 'value', isVisible: !hidden },
        ],
    });
    await current!.settle();
}

export function destroyFullWidthCommands(): void {
    current?.destroy();
    current = null;
}
