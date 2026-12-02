import { Grid } from '../../../src/grid/FullGrid';
import { DomBuilder } from '../../../src/rendering/DomBuilder';
import { SurfaceCoordinator } from '../../../src/rendering/SurfaceCoordinator.ts';
import { ColumnModel } from '../../../src/model/ColumnModel';
import type { ColumnDef, GridState, GridRenderDiagnostics } from '../../../src/types';
import '../../../src/styles/grid.scss';
import {
    captureConstructionViewportMetrics,
    type ConstructionViewportMetrics,
} from '../../../src/rendering/ConstructionViewportMetrics.ts';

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
    inspectSurfaceShells(): {
        exposed: readonly string[];
        hiddenPins: number;
        centerParent: string | null;
    } {
        const container = document.createElement('div');
        const dom = DomBuilder.build(container);
        const exposed = [
            'headerPinnedStart',
            'headerPinnedEnd',
            'bodyPinnedStart',
            'bodyPinnedEnd',
            'bodyPinnedStartContent',
            'bodyPinnedEndContent',
            'headerStartRow',
            'headerEndRow',
            'bodyCenterContent',
        ].filter((key) => Reflect.get(dom, key) instanceof HTMLElement);
        const result = {
            exposed,
            hiddenPins: container.querySelectorAll('[style*="display: none"][class*="pinned"]')
                .length,
            centerParent:
                container.querySelector('.grid-body-center-content')?.parentElement?.className ??
                null,
        };
        dom.gridContainer.remove();
        return result;
    },
    createSurfaceHarness(): SurfaceHarness {
        const container = document.createElement('div');
        container.style.width = '600px';
        container.style.height = '300px';
        document.body.appendChild(container);
        const dom = DomBuilder.build(container);
        const coordinator = new SurfaceCoordinator(dom);
        const columns = new ColumnModel<TestRow>([
            { key: 'id', colId: 'start', width: 80, pinned: 'start' },
            { key: 'value', colId: 'center', width: 1200 },
            { key: 'id', colId: 'end', width: 120, pinned: 'end' },
        ]);
        const metrics = captureConstructionViewportMetrics(container);
        return {
            dom,
            coordinator,
            columns,
            metrics,
            destroy(): void {
                coordinator.destroy();
                container.remove();
            },
        };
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
    attemptPinnedConstructor(width): {
        error: string;
        children: number;
        probes: number;
        callbacks: number;
    } {
        const container = document.createElement('div');
        container.style.width = `${width}px`;
        container.style.height = '300px';
        document.body.appendChild(container);
        let error = '';
        let callbacks = 0;
        let instance: Grid<TestRow> | undefined;
        try {
            instance = new Grid<TestRow>({
                container,
                rowData: [{ id: 0, value: 1 }],
                columnDefs: [
                    { key: 'id', width: 120, pinned: 'end' },
                    {
                        key: 'value',
                        valueGetter: ({ data }): number => {
                            callbacks++;
                            return data.value;
                        },
                    },
                ],
            });
        } catch (cause) {
            error = cause instanceof Error ? cause.message : String(cause);
        } finally {
            instance?.destroy();
        }
        const result = {
            error,
            children: container.childElementCount,
            probes: document.querySelectorAll('[data-grid-geometry-probe]').length,
            callbacks,
        };
        container.remove();
        return result;
    },
    captureConstructionMetrics(
        width,
        hidden = false,
        direction = 'ltr',
    ): Readonly<ConstructionViewportMetrics> {
        const container = document.createElement('div');
        container.style.width = `${width}px`;
        container.style.height = '300px';
        if (hidden) container.style.display = 'none';
        document.body.appendChild(container);
        try {
            return captureConstructionViewportMetrics(container, direction);
        } finally {
            container.remove();
        }
    },
};

interface SurfaceHarness {
    readonly dom: ReturnType<typeof DomBuilder.build>;
    readonly coordinator: SurfaceCoordinator;
    readonly columns: ColumnModel<TestRow>;
    readonly metrics: Readonly<ConstructionViewportMetrics>;
    destroy(): void;
}

declare global {
    interface Window {
        nextGridColumnFixture: {
            readonly grid: Grid<TestRow>;
            readonly calls: number;
            readonly trace: readonly string[];
            readonly frames: readonly Readonly<GridRenderDiagnostics>[];
            clear(): void;
            inspectSurfaceShells(): {
                exposed: readonly string[];
                hiddenPins: number;
                centerParent: string | null;
            };
            createSurfaceHarness(): SurfaceHarness;
            fail(value: boolean, colId?: string): void;
            mutate(value: boolean): void;
            restoreConstructor(): void;
            attemptPinnedConstructor(width: number): {
                error: string;
                children: number;
                probes: number;
                callbacks: number;
            };
            captureConstructionMetrics(
                width: number,
                hidden?: boolean,
                direction?: 'ltr' | 'rtl',
            ): Readonly<ConstructionViewportMetrics>;
        };
    }
}
