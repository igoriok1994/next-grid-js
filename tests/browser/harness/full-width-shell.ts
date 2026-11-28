import type { FullWidthRowDescriptor } from '../../../src/grid/GridRowContentController';
import type { RenderableRowModel } from '../../../src/model/RowModel';
import { ColumnModel } from '../../../src/model/ColumnModel';
import { ValueService } from '../../../src/model/ValueService';
import { RowHeightIndex } from '../../../src/model/RowHeightIndex';
import { DomBuilder } from '../../../src/rendering/DomBuilder';
import { RowPool } from '../../../src/rendering/RowPool';
import { RowRenderer } from '../../../src/rendering/RowRenderer';
import { RowContentLifecycle } from '../../../src/rendering/RowContentLifecycle';
import { SurfaceCoordinator } from '../../../src/rendering/SurfaceCoordinator';
import { ViewportModel } from '../../../src/rendering/ViewportModel';
import { grid, type LayoutRow } from './advanced-layout.ts';

type ShellRow = LayoutRow;

/** Lower-level prototype, not admission of an unsupported Grid datasource mode. */
export async function verifyScaledFullWidthShell(direction: 'ltr' | 'rtl'): Promise<{
    samples: {
        last: number;
        alignment: number;
        width: number;
        visible: number;
        laneClear: boolean;
    }[];
    newShells: number;
    reads: number;
    mounted: number;
    disposed: number;
    remaining: number;
}> {
    const count = 1_000_000;
    const host = document.createElement('div');
    host.style.cssText = 'width:900px;height:240px';
    document.body.prepend(host);
    const dom = DomBuilder.build(host, true);
    dom.gridRoot.setAttribute('role', 'grid');
    dom.gridRoot.setAttribute('aria-rowcount', String(count + 1));
    const columns = new ColumnModel<ShellRow>([
        { key: 'id', width: 100, pinned: 'start' },
        { key: 'label', width: 1400 },
        { key: 'height', width: 150, pinned: 'end' },
    ]);
    const columnChange = columns.prepareReflow({
        availableWidth: 884,
        minCenterWidth: 80,
        isMeasurable: true,
        direction,
    });
    if (columnChange) columns.commitPrepared(columnChange);
    const coordinator = new SurfaceCoordinator(dom);
    // Force browser scaling with fractional rows while keeping lazy logical positions.
    const viewport = new ViewportModel(13.5, 8, 2, 200_000);
    const geometry = new RowHeightIndex(count, 13.5).withHeight(1, 120).withHeight(count - 1, 120);
    viewport.setRowGeometry(geometry);
    const pool = new RowPool(false, false, false, true);
    let mounted = 0,
        disposed = 0,
        reads = 0;
    const lifecycle = new RowContentLifecycle<ShellRow>(
        ({ document, data }) => {
            const element = document.createElement('section');
            element.textContent = `Full-width ${data.id}`;
            mounted++;
            return {
                element,
                destroy: (): void => {
                    disposed++;
                },
            };
        },
        { api: grid },
    );
    const renderer = new RowRenderer(
        pool,
        columns,
        new ValueService<ShellRow>(),
        dom.bodyCenterContent,
        13.5,
        1,
        dom.bodyViewport,
        undefined,
        lifecycle,
    );
    const source: RenderableRowModel<ShellRow> = {
        getSourceRowCount: () => count,
        getDisplayedRowCount: () => count,
        getTotalRowCount: () => count,
        getSourceIndex: (rank) => (rank >= 0 && rank < count ? rank : undefined),
        getRow: (rank) => {
            reads++;
            return { id: rank, label: `Row ${rank}`, height: 13.5 };
        },
        getDataVersion: () => 0,
        getMappingVersion: () => 0,
    };
    const canvas = viewport.getPhysicalCanvasHeight(count);
    const samples: Awaited<ReturnType<typeof verifyScaledFullWidthShell>>['samples'] = [];
    try {
        dom.bodyContent.style.height = `${canvas}px`;
        dom.bodyContent.style.width = '1650px';
        coordinator.commitLayout(
            columns.getLayoutSnapshot(),
            {
                nativeWidth: dom.bodyViewport.clientWidth,
                nativeHeight: dom.bodyViewport.clientHeight,
                nativeGutter: dom.bodyViewport.offsetWidth - dom.bodyViewport.clientWidth,
                nativeScrollInset: 0,
                overlayGuard: 0,
            },
            canvas,
        );
        viewport.update(coordinator.getViewportSnapshot());
        pool.ensureCapacity(
            dom.bodyCenterContent,
            viewport.getRequiredRowCapacity(),
            3,
            { start: dom.bodyPinnedStartContent, end: dom.bodyPinnedEndContent },
            false,
            dom.bodyRowContent,
        );
        const shells = new Set(host.querySelectorAll('.grid-row-content-shell'));
        for (const end of [false, true, false]) {
            dom.bodyViewport.scrollTop = end ? canvas : 0;
            dom.bodyViewport.scrollLeft = end ? 300 : 0;
            coordinator.captureOffsets();
            viewport.update(coordinator.getViewportSnapshot());
            const range = viewport.getRowRange(count);
            const fullWidthRows = new Map<number, FullWidthRowDescriptor<ShellRow>>();
            for (const rank of [1, count - 1])
                if (rank >= range.first && rank <= range.last)
                    fullWidthRows.set(rank, {
                        key: `shell:${rank}`,
                        address: { rowId: String(rank) },
                        params: {
                            kind: 'data',
                            data: { id: rank, label: `Row ${rank}`, height: 13.5 },
                            sourceIndex: rank,
                            dataVersion: 0,
                            address: { rowId: String(rank) },
                        },
                        displayIndex: rank,
                        contentRevision: 'data:0',
                        bindingContext: 'shell',
                    });
            const result = renderer.render(
                source,
                range,
                viewport.getColumnRange(columns),
                viewport.getVerticalScrollState(count),
                {
                    centerCanvasWidth: coordinator.getGeometry().centerCanvasWidth,
                    rowGeometry: geometry,
                    fullWidthRows,
                },
            );
            if (result.errors.length) throw result.errors[0];
            await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
            const target = end ? count - 1 : 1;
            const row = renderer.getActiveRows().get(target)!;
            const content = row.contentHost!.getBoundingClientRect();
            const ordinary = row.element.getBoundingClientRect();
            const native = dom.bodyViewport.getBoundingClientRect();
            samples.push({
                last: range.last,
                alignment: Math.abs(content.top - ordinary.top),
                width: content.width,
                visible: host.querySelectorAll('.grid-row-content-shell:not([hidden])').length,
                laneClear:
                    content.right <=
                    native.left + dom.bodyViewport.clientLeft + dom.bodyViewport.clientWidth + 1,
            });
        }
        const newShells = [...host.querySelectorAll('.grid-row-content-shell')].filter(
            (shell) => !shells.has(shell),
        ).length;
        renderer.destroy();
        pool.destroy();
        coordinator.destroy();
        columns.destroy();
        return {
            samples,
            newShells,
            reads,
            mounted,
            disposed,
            remaining: host.querySelectorAll('.grid-row-content-shell').length,
        };
    } finally {
        renderer.destroy();
        pool.destroy();
        coordinator.destroy();
        columns.destroy();
        host.remove();
    }
}
