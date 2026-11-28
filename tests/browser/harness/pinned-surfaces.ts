import { ColumnModel } from '../../../src/model/ColumnModel';
import { DirectRowModel } from '../../../src/model/RowModel';
import { RowPool } from '../../../src/rendering/RowPool';
import { RowRenderer } from '../../../src/rendering/RowRenderer';
import { HeaderRenderer } from '../../../src/rendering/HeaderRenderer';
import { ValueService } from '../../../src/model/ValueService';
import { ViewportModel } from '../../../src/rendering/ViewportModel';
import { SurfaceCoordinator } from '../../../src/rendering/SurfaceCoordinator';
import { captureConstructionViewportMetrics } from '../../../src/rendering/ConstructionViewportMetrics';
import type { ColumnStatePatch, IndexRange } from '../../../src/types';
import { PinnedKineticScroll } from '../../../src/grid/PinnedKineticScroll';
import { toNativeCenterOffset } from '../../../src/model/PinnedSurfaceGeometry';

interface PrototypeRow {
    index: number;
}
interface Surface {
    readonly body: HTMLElement;
    readonly header: HTMLElement;
}

const host = document.querySelector<HTMLElement>('#surfaces');
const ready = document.querySelector<HTMLElement>('[data-testid="surfaces-ready"]');
if (!host || !ready) throw new Error('Separate-surface fixture shell missing');
const root = element('grid-container', host);
const headerWrapper = element('grid-header-wrapper', root);
const header = element('grid-header', headerWrapper);
const startHeader = element('grid-header-pinned-left', header);
const headerViewport = element('grid-header-viewport', header);
const headerContent = element('grid-header-content', headerViewport);
const endHeader = element('grid-header-pinned-right', header);
const bodyWrapper = element('grid-body-wrapper', root);
const body = element('grid-body', bodyWrapper);
const startBody = element('grid-body-pinned-left', body);
const viewport = element('grid-body-viewport', body);
const content = element('grid-body-content', viewport);
const centerContent = element('grid-body-center-content', content);
const endBody = element('grid-body-pinned-right', body);
const footerWrapper = element('grid-footer-wrapper', root);
const footer = element('grid-footer', footerWrapper);
const recover = document.createElement('button');
recover.type = 'button';
recover.textContent = 'Unpin all columns';
recover.className = 'grid-columns-unpin-all';
footer.appendChild(recover);
footerWrapper.style.display = 'none';
const start = surface(element('pin-content', startBody), element('grid-header-row', startHeader));
const center = surface(centerContent, element('grid-header-row', headerContent));
const end = surface(element('pin-content', endBody), element('grid-header-row', endHeader));
const surfaces = [start, center, end];
let rowCount = 1000;
let rowHeight = 32;
let direction: 'ltr' | 'rtl' = 'ltr';
let destroyed = false;
let raf: number | null = null;
let rendering = false;
let scheduledFrames = 0;
let renderedFrames = 0;
const kinetic = new PinnedKineticScroll();
let gutter = 0;
let nativeHeight = 0;
const coordinator = new SurfaceCoordinator({
    gridContainer: root,
    headerViewport,
    headerContent,
    headerPinnedStart: startHeader,
    headerPinnedEnd: endHeader,
    headerStartRow: start.header,
    headerEndRow: end.header,
    headerStartContent: start.header,
    headerEndContent: end.header,
    bodyViewport: viewport,
    bodyContent: content,
    bodyCenterContent: centerContent,
    bodyPinnedStart: startBody,
    bodyPinnedEnd: endBody,
    bodyPinnedStartContent: start.body,
    bodyPinnedEndContent: end.body,
});
let geometry = coordinator.getGeometry();
let touch: { id: number; x: number; y: number } | null = null;
let range: IndexRange = { first: 0, last: -1 };
const columns = new ColumnModel<PrototypeRow>(
    Array.from({ length: 100 }, (_, index) => ({
        key: 'index',
        colId: `c${index}`,
        name: `Column ${index}`,
        width: 80 + (index % 5) * 20,
        pinned: index === 0 ? 'start' : index === 99 ? 'end' : null,
        formatter: ({ data }): string => `${data.index}:c${index}`,
    })),
);
const rows = new DirectRowModel<PrototypeRow>({
    getRowCount: (): number => rowCount,
    getRow: (index): PrototypeRow => ({ index }),
});
const pool = new RowPool();
const renderer = new RowRenderer(pool, columns, new ValueService(), content, rowHeight);
const headers = new HeaderRenderer(columns, center.header);
let model = new ViewportModel(rowHeight, 2, 2);

function element(className: string, parent: HTMLElement): HTMLElement {
    const node = document.createElement('div');
    node.className = className;
    parent.appendChild(node);
    return node;
}
function surface(body: HTMLElement, header: HTMLElement): Surface {
    return { body, header };
}
function schedule(): void {
    if (destroyed || rendering || raf !== null) return;
    scheduledFrames++;
    raf = requestAnimationFrame((time) => {
        raf = null;
        rendering = true;
        try {
            kinetic.advance(time, (x, y) => {
                const beforeX = viewport.scrollLeft;
                const beforeY = viewport.scrollTop;
                moveNative(x, y);
                return { x: viewport.scrollLeft - beforeX, y: viewport.scrollTop - beforeY };
            });
            render();
            renderedFrames++;
        } finally {
            rendering = false;
        }
        if (kinetic.isActive()) schedule();
    });
}
function synchronizeOffsets(): void {
    coordinator.synchronizeOffsets();
}
function onScroll(event?: Event): void {
    // Geometry follows native offsets before rAF; pooled binding remains one scheduled pass.
    const previous = coordinator.getNativeOffsets();
    coordinator.captureOffsets();
    const { scrollTop: top, scrollLeft: left } = coordinator.getNativeOffsets();
    // Queued notifications of our own writes match the captured pair; external scroll cancels.
    if (event && top === previous.scrollTop && left === previous.scrollLeft) return;
    if (event && (top !== previous.scrollTop || left !== previous.scrollLeft)) cancelTouchMotion();
    schedule();
}
function resize(resetHorizontal = false): void {
    // Prototype calibration is outside render; WP8 must consolidate this measurement phase.
    cancelTouchMotion();
    content.style.height = `${model.getPhysicalCanvasHeight(rowCount)}px`;
    gutter = viewport.offsetWidth - viewport.clientWidth;
    const nativeWidth = viewport.clientWidth;
    const candidate = columns.prepareReflow({
        availableWidth: Math.max(0, nativeWidth - (gutter > 0 ? 0 : 16)),
        minCenterWidth: 80,
        isMeasurable: host!.clientWidth > 0,
        direction,
    });
    if (candidate) columns.commitPrepared(candidate);
    const layout = columns.getLayoutSnapshot();
    const calibration = captureConstructionViewportMetrics(
        host!,
        direction,
        getComputedStyle(viewport).scrollbarWidth,
    );
    coordinator.commitLayout(
        layout,
        {
            nativeWidth,
            nativeHeight: viewport.clientHeight,
            nativeGutter: gutter,
            nativeScrollInset: calibration.nativeScrollInset,
            overlayGuard: 16,
        },
        model.getPhysicalCanvasHeight(rowCount),
        resetHorizontal,
    );
    geometry = coordinator.getGeometry();
    startHeader.style.height = endHeader.style.height = '100%';
    headerViewport.style.height = '100%';
    for (const current of surfaces) {
        current.body.dir = current.header.dir = direction;
    }
    headerContent.dir = direction;
    footerWrapper.style.display = layout.pinBudgetExceeded ? 'block' : 'none';
    onScroll();
}
function render(): void {
    if (destroyed) return;
    const snapshot = {
        scrollTop: coordinator.getNativeOffsets().scrollTop,
        scrollLeft: coordinator.getViewportSnapshot().scrollLeft,
        width: geometry.centerWidth,
        height: viewport.clientHeight,
    };
    nativeHeight = snapshot.height;
    startBody.style.height = endBody.style.height = `${nativeHeight}px`;
    model.update(host!.clientWidth > 0 ? snapshot : { ...snapshot, height: 0 });
    range = model.getRowRange(rows.getDisplayedRowCount());
    const vertical = model.getVerticalScrollState(rowCount);
    content.style.height = `${model.getPhysicalCanvasHeight(rowCount)}px`;
    centerContent.style.height = content.style.height;
    const layout = columns.getLayoutSnapshot();
    const centerRange =
        snapshot.width > 0
            ? columns.getVisibleRange(snapshot.scrollLeft, snapshot.width, 2)
            : { first: 0, last: -1 };
    const centerCapacity =
        snapshot.width > 0 ? columns.getMaxVisibleColumnCount(snapshot.width, 2) : 0;
    const pinnedCapacity = [layout.start.renderRange, layout.end.renderRange].reduce(
        (sum, cols) => sum + Math.max(0, cols.last - cols.first + 1),
        0,
    );
    pool.ensureCapacity(
        center.body,
        model.getRequiredRowCapacity(),
        centerCapacity + pinnedCapacity,
        { start: start.body, end: end.body },
    );
    renderer.render(rows, range, centerRange, vertical, {
        centerCanvasWidth: geometry.centerCanvasWidth,
    });
    root.setAttribute('role', 'grid');
    root.setAttribute('aria-rowcount', String(rowCount + 1));
    root.setAttribute(
        'aria-colcount',
        String(
            layout.start.columns.length + layout.center.columns.length + layout.end.columns.length,
        ),
    );
    headers.ensureCapacity(centerCapacity + pinnedCapacity);
    headers.render(centerRange, [], {
        start: start.header,
        end: end.header,
        centerCanvasWidth: geometry.centerCanvasWidth,
    });
    start.header.style.width = `${layout.start.totalWidth}px`;
    center.header.style.width = `${geometry.centerCanvasWidth}px`;
    end.header.style.width = `${layout.end.totalWidth}px`;
    synchronizeOffsets();
    ready!.textContent = 'ready';
}
function forwardWheel(event: WheelEvent): void {
    cancelTouchMotion();
    if (event.ctrlKey || event.metaKey) return;
    const factor =
        event.deltaMode === 1 ? rowHeight : event.deltaMode === 2 ? viewport.clientHeight : 1;
    const xFactor = event.deltaMode === 2 ? geometry.centerWidth : factor;
    if (moveNative(event.deltaX * xFactor, event.deltaY * factor)) event.preventDefault();
}
function moveNative(deltaX: number, deltaY: number): boolean {
    const previousTop = viewport.scrollTop;
    const previousLeft = viewport.scrollLeft;
    const y = Math.max(
        0,
        Math.min(viewport.scrollHeight - viewport.clientHeight, previousTop + deltaY),
    );
    const x = previousLeft + deltaX;
    const clampedX = Math.max(0, Math.min(geometry.maxScrollX, x));
    if (y === previousTop && clampedX === previousLeft) return false;
    viewport.scrollTop = y;
    viewport.scrollLeft = clampedX;
    onScroll();
    // Native clamping (including gutter geometry) can reject a calculated target entirely.
    const offsets = coordinator.getNativeOffsets();
    return offsets.scrollTop !== previousTop || offsets.scrollLeft !== previousLeft;
}
function cancelTouchMotion(): void {
    kinetic.cancel();
    touch = null;
}
function onTouchStart(event: TouchEvent): void {
    cancelTouchMotion();
    if (event.touches.length !== 1) {
        touch = null;
        return;
    }
    const point = event.touches[0];
    touch = { id: point.identifier, x: point.clientX, y: point.clientY };
    onScroll();
    const offsets = coordinator.getNativeOffsets();
    kinetic.begin(performance.now(), { x: offsets.scrollLeft, y: offsets.scrollTop });
}
function onTouchMove(event: TouchEvent): void {
    if (event.touches.length !== 1) {
        cancelTouchMotion();
        return;
    }
    const point = event.touches[0];
    if (!touch) return;
    if (point.identifier !== touch.id) {
        cancelTouchMotion();
        return;
    }
    const consumed = moveNative(touch.x - point.clientX, touch.y - point.clientY);
    touch = { id: point.identifier, x: point.clientX, y: point.clientY };
    kinetic.sample(performance.now(), { x: viewport.scrollLeft, y: viewport.scrollTop });
    if (consumed) event.preventDefault();
}
function onTouchEnd(event: TouchEvent): void {
    const changed = event.changedTouches;
    if (
        !touch ||
        event.touches.length !== 0 ||
        (changed?.length && !Array.from(changed).some((point) => point.identifier === touch!.id))
    ) {
        cancelTouchMotion();
        return;
    }
    touch = null;
    if (kinetic.release(performance.now())) schedule();
}
function applyColumns(patch: Readonly<ColumnStatePatch>, count = rowCount): void {
    cancelTouchMotion();
    if (!Number.isSafeInteger(count) || count < 0)
        throw new Error('Prototype row count must be nonnegative');
    const change = columns.prepareColumnState(patch);
    if (change) columns.commitPrepared(change);
    rowCount = count;
    rows.invalidate();
    resize();
}
function unpinAll(): void {
    cancelTouchMotion();
    const change = columns.prepareColumnState({
        version: 1,
        columns: columns
            .getColumnState()
            .columns.map((col) => ({ colId: col.colId, pinned: null })),
    });
    if (change) columns.commitPrepared(change);
    resize();
}
function snapshot(): Window['nextGridSurfacesPrototype'] extends { snapshot(): infer S }
    ? S
    : never {
    let maxRowDelta = 0;
    let maxHeaderDelta = 0;
    for (const row of renderer.getActiveRows().values()) {
        const top = row.element.getBoundingClientRect().top;
        for (const fragment of row.fragments ? [row.fragments.start, row.fragments.end] : []) {
            if (fragment)
                maxRowDelta = Math.max(
                    maxRowDelta,
                    Math.abs(fragment.getBoundingClientRect().top - top),
                );
        }
        for (const cell of row.activeCells.values()) {
            const current =
                cell.surface === 'start' ? start : cell.surface === 'end' ? end : center;
            const h = Array.from(current.header.children).find(
                (node) =>
                    node instanceof HTMLElement &&
                    node.dataset.columnId === cell.element.dataset.columnId,
            );
            if (h)
                maxHeaderDelta = Math.max(
                    maxHeaderDelta,
                    Math.abs(
                        h.getBoundingClientRect().left - cell.element.getBoundingClientRect().left,
                    ),
                );
        }
    }
    const layout = columns.getLayoutSnapshot();
    const logicalLeft = coordinator.getViewportSnapshot().scrollLeft;
    const centerRange =
        geometry.centerWidth > 0
            ? columns.getVisibleRange(logicalLeft, geometry.centerWidth, 2)
            : { first: 0, last: -1 };
    return {
        rowCount,
        rowCapacity: pool.getRowCapacity(),
        allocatedCells: pool.getAllocatedCellCount(),
        activeCells: pool.getActiveCellCount(),
        maxRowDelta,
        maxHeaderDelta,
        scrollTop: viewport.scrollTop,
        lastRow: range.last,
        lastCenterId: layout.center.columns[centerRange.last]?.colId ?? '',
        centerWidth: geometry.centerWidth,
        nativeWidth: viewport.clientWidth,
        nativeScrollLeft: coordinator.getNativeOffsets().scrollLeft,
        logicalScrollLeft: direction === 'rtl' ? -logicalLeft : logicalLeft,
        protectedRightLane: geometry.protectedRightLane,
        centerOrigin: geometry.physicalLeftWidth,
        nativeCanvasWidth: geometry.nativeCanvasWidth,
        gutter,
        pinBudgetExceeded: layout.pinBudgetExceeded,
        pendingFrame: raf !== null,
        kineticActive: kinetic.isActive(),
        scheduledFrames,
        renderedFrames,
    };
}
const observer = new ResizeObserver(() => resize());
observer.observe(host);
viewport.addEventListener('scroll', onScroll, { passive: true });
document.addEventListener('touchstart', cancelTouchMotion, { passive: true, capture: true });
document.addEventListener('touchcancel', cancelTouchMotion, { passive: true, capture: true });
document.addEventListener('wheel', cancelTouchMotion, { passive: true, capture: true });
const inputSurfaces = [startBody, endBody, startHeader, endHeader];
for (const node of inputSurfaces) {
    node.addEventListener('wheel', forwardWheel, { passive: false });
    node.addEventListener('touchstart', onTouchStart, { passive: true });
    node.addEventListener('touchmove', onTouchMove, { passive: false });
    node.addEventListener('touchend', onTouchEnd, { passive: true });
}
recover.addEventListener('click', unpinAll);
window.nextGridSurfacesPrototype = {
    snapshot,
    applyColumns,
    setRows(count): void {
        rowCount = count;
        rows.invalidate();
        viewport.scrollTop = 0;
        resize();
    },
    resize(width): void {
        host!.style.width = `${width}px`;
        resize();
    },
    setDirection(value): void {
        direction = value;
        host!.dir = value;
        resize(true);
    },
    setRowHeight(height): void {
        if (!Number.isInteger(height) || height <= 0)
            throw new Error('Row height must be a positive integer');
        rowHeight = height;
        renderer.setRowHeight(height);
        model = new ViewportModel(rowHeight, 2, 2);
        viewport.scrollTop = 0;
        resize();
    },
    scrollToEnd(): void {
        cancelTouchMotion();
        content.style.height = `${model.getPhysicalCanvasHeight(rowCount)}px`;
        viewport.scrollTop = viewport.scrollHeight;
        viewport.scrollLeft = toNativeCenterOffset(
            geometry.maxScrollX,
            geometry.maxScrollX,
            direction,
        );
        onScroll();
    },
    unpinAll,
    destroy(): void {
        if (destroyed) return;
        destroyed = true;
        observer.disconnect();
        if (raf !== null) cancelAnimationFrame(raf);
        raf = null;
        viewport.removeEventListener('scroll', onScroll);
        document.removeEventListener('touchstart', cancelTouchMotion, true);
        document.removeEventListener('touchcancel', cancelTouchMotion, true);
        document.removeEventListener('wheel', cancelTouchMotion, true);
        recover.removeEventListener('click', unpinAll);
        cancelTouchMotion();
        coordinator.destroy();
        for (const node of inputSurfaces) {
            node.removeEventListener('wheel', forwardWheel);
            node.removeEventListener('touchstart', onTouchStart);
            node.removeEventListener('touchmove', onTouchMove);
            node.removeEventListener('touchend', onTouchEnd);
        }
        renderer.destroy();
        pool.destroy();
        headers.destroy();
        root.remove();
    },
};
resize();
