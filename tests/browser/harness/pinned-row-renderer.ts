import { ColumnModel } from '../../../src/model/ColumnModel';
import { ValueService } from '../../../src/model/ValueService';
import { RowHeightIndex } from '../../../src/model/RowHeightIndex';
import { DomBuilder } from '../../../src/rendering/DomBuilder';
import { SurfaceCoordinator } from '../../../src/rendering/SurfaceCoordinator';
import {
    GridPinnedRowsRenderer,
    type PinnedRowsFrameContext,
} from '../../../src/rendering/GridPinnedRowsRenderer';
import { captureConstructionViewportMetrics } from '../../../src/rendering/ConstructionViewportMetrics';
import { measureGridPresentation } from '../../../src/rendering/GridLayoutMeasurement';
import type { GridApi, CellRendererInstance, PinnedCellRendererParams } from '../../../src/types';
import type { PinnedDisplayRow } from '../../../src/rendering/PinnedRowsRenderContext';
import '../../../src/styles/grid.scss';

interface Row {
    amount: number;
}
const host = document.querySelector<HTMLElement>('#grid')!;
const dom = DomBuilder.build(host);
let mounts = 0,
    updates = 0,
    destroys = 0,
    getters = 0;
const columns = new ColumnModel<Row>(
    Array.from({ length: 10 }, (_, index) => ({
        key: 'amount',
        colId: `c${index}`,
        width: 100,
        pinned: index === 0 ? 'start' : index === 9 ? 'end' : null,
        valueGetter: ({ data }): number => {
            getters++;
            return data.amount;
        },
        formatter: ({ value }): string => String(value),
        cellRenderer: (): never => {
            throw new Error('Body renderer reached a pinned row');
        },
        pinnedCellRenderer: (params): CellRendererInstance<Row, PinnedCellRendererParams<Row>> => {
            if ('sourceIndex' in params || 'displayIndex' in params || 'dataEpoch' in params)
                throw new Error('Pinned renderer received a body coordinate');
            const element = params.document.createElement('span');
            element.textContent = params.formattedValue;
            return {
                element,
                mount: (): void => {
                    mounts++;
                },
                update: (next): boolean => {
                    updates++;
                    element.textContent = next.formattedValue;
                    return true;
                },
                destroy: (): void => {
                    destroys++;
                },
            };
        },
    })),
);
const surfaces = new SurfaceCoordinator(dom);
const renderer = new GridPinnedRowsRenderer(
    dom,
    columns,
    new ValueService<Row>(),
    surfaces,
    {
        api: Object.freeze({}) as GridApi<Row>,
        getIdentity: (): never => {
            throw new Error('Pinned binding requested body identity');
        },
    },
    32,
);
const supplied = (region: 'top' | 'bottom', amount: number): PinnedDisplayRow<Row> =>
    Object.freeze({
        kind: 'supplied' as const,
        address: Object.freeze({ kind: 'pinned' as const, region, id: 'same' }),
        data: { amount },
    });
let frame: PinnedRowsFrameContext<Row> = {
    top: {
        region: 'top',
        rows: [supplied('top', 10), supplied('top', 20)],
        geometry: new RowHeightIndex(2, 32),
        dataVersion: 1,
        clipHeight: 64,
        ariaRowOffset: 1,
        totalValue: (): never => {
            throw new Error('No total');
        },
    },
    bottom: {
        region: 'bottom',
        rows: [supplied('bottom', 30)],
        geometry: new RowHeightIndex(1, 32),
        dataVersion: 1,
        clipHeight: 32,
        ariaRowOffset: 103,
        totalValue: (): never => {
            throw new Error('No total');
        },
    },
    columns: { first: 0, last: 5 },
    overscan: 1,
};
// Same ID across regions is intentional; IDs within the top region remain unique.
frame = {
    ...frame,
    top: {
        ...frame.top,
        rows: [
            frame.top.rows[0],
            {
                kind: 'supplied',
                address: { kind: 'pinned', region: 'top', id: 'second' },
                data: { amount: 20 },
            },
        ],
    },
};
function render(): void {
    const calibration = captureConstructionViewportMetrics(host);
    const reflow = columns.prepareReflow(calibration);
    if (reflow) columns.commitPrepared(reflow);
    const layout = columns.getLayoutSnapshot();
    const metrics = measureGridPresentation(host, calibration, {
        canvasWidth: layout.start.clipWidth + layout.center.totalWidth + layout.end.clipWidth,
        canvasHeight: 3200,
        totalRowCount: 100,
        pagination: { enabled: false, page: 0, pageSize: 50 },
        pinBudgetExceeded: false,
        pinnedRows: {
            topHeight: frame.top.clipHeight,
            bottomHeight: frame.bottom.clipHeight,
            minBodyHeight: 80,
            intent: 'external',
        },
    });
    surfaces.commitLayout(layout, metrics, 3200);
    const results = renderer.render(frame);
    if (results.some((result) => result.errors.length))
        throw results.flatMap((result) => result.errors)[0];
}
window.nextGridPinnedRenderer = {
    render,
    scroll(left: number, top: number): void {
        surfaces.writeOffsets(left, top);
    },
    update(): void {
        frame = {
            ...frame,
            top: {
                ...frame.top,
                dataVersion: frame.top.dataVersion + 1,
                rows: [supplied('top', 99)],
                geometry: new RowHeightIndex(1, 32),
                clipHeight: 32,
            },
        };
        render();
    },
    clip(height: number): void {
        frame = { ...frame, top: { ...frame.top, clipHeight: height } };
        render();
    },
    get counts(): Readonly<{ mounts: number; updates: number; destroys: number; getters: number }> {
        return { mounts, updates, destroys, getters };
    },
    reachable(rank: number): boolean {
        return renderer.boundCell('top', rank, 'c0') !== null;
    },
    totals(): void {
        const key = { mode: 'group', kind: 'grandTotal', columns: ['amount'], path: [] } as const;
        frame = {
            ...frame,
            bottom: {
                ...frame.bottom,
                dataVersion: 2,
                rows: [
                    {
                        kind: 'total',
                        handle: 1,
                        rank: 100,
                        address: {
                            kind: 'pinnedTotal',
                            region: 'bottom',
                            owner: { kind: 'node', key },
                        },
                        node: {
                            kind: 'aggregate',
                            totalKind: 'grandTotal',
                            key,
                            nodeId: 'grand',
                            displayIndex: 100,
                            level: 1,
                            parent: null,
                            availability: 'loaded',
                            revision: 1,
                            values: Object.freeze(
                                Object.fromEntries(
                                    Array.from({ length: 10 }, (_, index) => [`c${index}`, 999]),
                                ),
                            ),
                        },
                    },
                ],
                totalValue: (row, colId): string => `Total:${String(row.node.values[colId])}`,
            },
        };
        render();
    },
    measureBudget(
        width: number,
        height: number,
    ): {
        lane: number;
        top: number;
        bottom: number;
        body: number;
        recovery: number;
        visible: boolean;
    } {
        const previous = host.style.cssText;
        try {
            host.style.width = `${width}px`;
            host.style.height = `${height}px`;
            const calibration = captureConstructionViewportMetrics(host);
            const input = {
                canvasWidth: 1000,
                canvasHeight: 3200,
                totalRowCount: 100,
                pagination: { enabled: true, page: 0, pageSize: 50 },
                pinBudgetExceeded: true,
            };
            const base = measureGridPresentation(host, calibration, input);
            const measured = measureGridPresentation(host, calibration, {
                ...input,
                pinnedRows: {
                    topHeight: 150,
                    bottomHeight: 200,
                    minBodyHeight: 37.5,
                    intent: 'external',
                },
            });
            const budget = measured.pinnedRows!;
            return {
                lane: base.nativeHeight,
                top: budget.topClip,
                bottom: budget.bottomClip,
                body: budget.bodyHeight,
                recovery: budget.recoveryHeight,
                visible: budget.recoveryVisible,
            };
        } finally {
            host.style.cssText = previous;
        }
    },
    clear(): void {
        frame = {
            ...frame,
            top: {
                ...frame.top,
                rows: [],
                geometry: new RowHeightIndex(0, 32),
                clipHeight: 0,
                dataVersion: 10,
            },
            bottom: {
                ...frame.bottom,
                rows: [],
                geometry: new RowHeightIndex(0, 32),
                clipHeight: 0,
                dataVersion: 10,
            },
        };
        render();
    },
    destroy(): void {
        renderer.destroy();
        surfaces.destroy();
        dom.gridContainer.remove();
    },
};
render();

declare global {
    interface Window {
        nextGridPinnedRenderer: {
            render(): void;
            scroll(left: number, top: number): void;
            update(): void;
            clip(height: number): void;
            readonly counts: Readonly<{
                mounts: number;
                updates: number;
                destroys: number;
                getters: number;
            }>;
            reachable(rank: number): boolean;
            clear(): void;
            destroy(): void;
            totals(): void;
            measureBudget(
                width: number,
                height: number,
            ): {
                lane: number;
                top: number;
                bottom: number;
                body: number;
                recovery: number;
                visible: boolean;
            };
        };
    }
}
