import { ColumnModel } from '../../src/model/ColumnModel';
import type { ColumnPartition } from '../../src/model/ColumnLayout';
import { DirectRowModel } from '../../src/model/RowModel';
import { RowPool } from '../../src/rendering/RowPool';
import type { RowSlot } from '../../src/rendering/RowPool';
import { ViewportModel } from '../../src/rendering/ViewportModel';
import type { ColumnStatePatch, IndexRange } from '../../src/types';

interface PrototypeRow {
    index: number;
}
interface Surface {
    readonly body: HTMLElement;
    readonly header: HTMLElement;
    readonly pool: RowPool;
    readonly rows: Map<number, RowSlot>;
    readonly headers: HTMLElement[];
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
const center = surface(content, element('grid-header-row', headerContent));
const end = surface(element('pin-content', endBody), element('grid-header-row', endHeader));
const surfaces = [start, center, end];
let rowCount = 1000;
let rowHeight = 32;
let direction: 'ltr' | 'rtl' = 'ltr';
let destroyed = false;
let raf: number | null = null;
let gutter = 0;
let nativeTop = 0;
let nativeLeft = 0;
let touch: { id: number; x: number; y: number } | null = null;
let range: IndexRange = { first: 0, last: -1 };
const columns = new ColumnModel<PrototypeRow>(
    Array.from({ length: 100 }, (_, index) => ({
        key: 'index',
        colId: `c${index}`,
        name: `Column ${index}`,
        width: 80 + (index % 5) * 20,
        pinned: index === 0 ? 'start' : index === 99 ? 'end' : null,
    })),
);
const rows = new DirectRowModel<PrototypeRow>({
    getRowCount: (): number => rowCount,
    getRow: (index): PrototypeRow => ({ index }),
});
let model = new ViewportModel(rowHeight, 2, 2);

function element(className: string, parent: HTMLElement): HTMLElement {
    const node = document.createElement('div');
    node.className = className;
    parent.appendChild(node);
    return node;
}
function surface(body: HTMLElement, header: HTMLElement): Surface {
    return { body, header, pool: new RowPool(), rows: new Map(), headers: [] };
}
function schedule(): void {
    if (destroyed || raf !== null) return;
    raf = requestAnimationFrame(() => {
        raf = null;
        render();
    });
}
function synchronizeOffsets(): void {
    const layout = columns.getLayoutSnapshot();
    headerContent.style.transform = `translateX(${-nativeLeft}px)`;
    for (const [current, partition] of [
        [start, layout.start],
        [end, layout.end],
    ] as const) {
        const x = (direction === 'rtl' ? 1 : -1) * partition.clipOffset;
        current.body.style.transform = `translate(${x}px,${-nativeTop}px)`;
        current.header.style.transform = `translateX(${x}px)`;
    }
}
function onScroll(): void {
    // Geometry follows native offsets before rAF; pooled binding remains one scheduled pass.
    nativeTop = viewport.scrollTop;
    nativeLeft = viewport.scrollLeft;
    synchronizeOffsets();
    schedule();
}
function resize(): void {
    // Prototype calibration is outside render; WP8 must consolidate this measurement phase.
    gutter = viewport.offsetWidth - viewport.clientWidth;
    const candidate = columns.prepareReflow({
        availableWidth: Math.max(0, host!.clientWidth - gutter),
        minCenterWidth: 80,
        isMeasurable: host!.clientWidth > 0,
        direction,
    });
    if (candidate) columns.commitPrepared(candidate);
    const layout = columns.getLayoutSnapshot();
    const template = `${layout.start.clipWidth}px minmax(0,1fr) ${layout.end.clipWidth}px`;
    header.style.gridTemplateColumns = template;
    body.style.gridTemplateColumns = template;
    footerWrapper.style.display = layout.pinBudgetExceeded ? 'block' : 'none';
    content.style.width = `${layout.center.totalWidth}px`;
    headerContent.style.width = `${layout.center.totalWidth}px`;
    start.body.style.width = `${layout.start.totalWidth}px`;
    end.body.style.width = `${layout.end.totalWidth}px`;
    schedule();
}
function render(): void {
    if (destroyed) return;
    const snapshot = {
        scrollTop: nativeTop,
        scrollLeft: Math.abs(nativeLeft),
        width: viewport.clientWidth,
        height: viewport.clientHeight,
    };
    model.update(host!.clientWidth > 0 ? snapshot : { ...snapshot, height: 0 });
    range = model.getRowRange(rows.getDisplayedRowCount());
    const vertical = model.getVerticalScrollState(rowCount);
    content.style.height = `${model.getPhysicalCanvasHeight(rowCount)}px`;
    const layout = columns.getLayoutSnapshot();
    const centerRange = columns.getVisibleRange(snapshot.scrollLeft, snapshot.width, 2);
    const centerCapacity = columns.getMaxVisibleColumnCount(snapshot.width, 2);
    const partitions = [layout.start, layout.center, layout.end];
    const ranges = [layout.start.renderRange, centerRange, layout.end.renderRange];
    const logicalIndices = new Map(
        [...layout.start.columns, ...layout.center.columns, ...layout.end.columns].map(
            (column, index) => [column.colId, index + 1],
        ),
    );
    const rowData = new Map<number, PrototypeRow | undefined>();
    for (let index = range.first; index <= range.last; index++)
        rowData.set(index, rows.getRow(index));
    root.setAttribute('role', 'grid');
    root.setAttribute('aria-rowcount', String(rowCount + 1));
    root.setAttribute('aria-colcount', String(logicalIndices.size));
    for (let i = 0; i < surfaces.length; i++) {
        const current = surfaces[i];
        const partition = partitions[i];
        const cols = ranges[i];
        const capacity = i === 1 ? centerCapacity : Math.max(0, cols.last - cols.first + 1);
        current.pool.ensureCapacity(current.body, model.getRequiredRowCapacity(), capacity);
        while (current.headers.length < capacity) {
            current.headers.push(element('grid-header-cell', current.header));
        }
        for (const [index, slot] of current.rows) {
            if (index < range.first || index > range.last) {
                current.rows.delete(index);
                current.pool.releaseRow(slot);
            }
        }
        for (let index = range.first; index <= range.last; index++) {
            let slot = current.rows.get(index);
            if (!slot) {
                slot = current.pool.acquireRow();
                current.rows.set(index, slot);
            }
            slot.element.style.display = 'block';
            slot.element.dataset.rowIndex = String(index);
            const top = index * rowHeight - vertical.logicalScrollTop + vertical.physicalScrollTop;
            slot.element.style.height = `${rowHeight}px`;
            slot.element.style.transform = `translateY(${top}px) translateZ(0)`;
            const logicalRowId = `surface-row-${index}`;
            if (i === 1) {
                slot.element.id = logicalRowId;
                slot.element.setAttribute('role', 'row');
            } else {
                slot.element.setAttribute('role', 'presentation');
            }
            for (const key of slot.activeCells.keys()) {
                if (key < cols.first || key > cols.last) current.pool.releaseCell(slot, key);
            }
            const owned: string[] = [];
            for (let c = cols.first; c <= cols.last; c++) {
                const column = partition.columns[c];
                const cell = slot.activeCells.get(c) ?? current.pool.acquireCell(slot, c);
                place(cell.element, partition, c);
                if (cell.displayIndex !== index || cell.element.dataset.columnId !== column.colId) {
                    cell.element.textContent = `${rowData.get(index)?.index}:${column.colId}`;
                    cell.displayIndex = index;
                }
                cell.element.dataset.columnId = column.colId;
                cell.element.id = `surface-cell-${index}-${column.colId}`;
                cell.element.setAttribute('role', 'gridcell');
                cell.element.setAttribute(
                    'aria-colindex',
                    String(logicalIndices.get(column.colId)),
                );
                owned.push(cell.element.id);
            }
            if (i === 1) {
                const ids = (partition: Readonly<ColumnPartition<PrototypeRow>>): string[] =>
                    partition.columns
                        .slice(partition.renderRange.first, partition.renderRange.last + 1)
                        .map((col) => `surface-cell-${index}-${col.colId}`);
                slot.element.setAttribute(
                    'aria-owns',
                    [...ids(layout.start), ...owned, ...ids(layout.end)].join(' '),
                );
                slot.element.setAttribute('aria-rowindex', String(index + 2));
            }
        }
        for (let n = 0; n < current.headers.length; n++) {
            const node = current.headers[n];
            const c = cols.first + n;
            if (c > cols.last) {
                node.style.display = 'none';
                node.removeAttribute('data-column-id');
                node.removeAttribute('id');
                node.removeAttribute('role');
                continue;
            }
            place(node, partition, c);
            node.dataset.columnId = partition.columns[c].colId;
            node.textContent = partition.columns[c].name;
            node.id = `surface-header-${partition.columns[c].colId}`;
            node.setAttribute('role', 'columnheader');
            node.setAttribute(
                'aria-colindex',
                String(logicalIndices.get(partition.columns[c].colId)),
            );
        }
        current.header.style.width = `${partition.totalWidth}px`;
    }
    center.header.setAttribute('role', 'row');
    center.header.setAttribute('aria-rowindex', '1');
    center.header.setAttribute(
        'aria-owns',
        surfaces
            .flatMap((s) =>
                s.headers.filter((node) => node.style.display !== 'none').map((node) => node.id),
            )
            .join(' '),
    );
    start.header.setAttribute('role', 'presentation');
    end.header.setAttribute('role', 'presentation');
    synchronizeOffsets();
    ready!.textContent = 'ready';
}
function place(
    node: HTMLElement,
    partition: Readonly<ColumnPartition<PrototypeRow>>,
    index: number,
): void {
    const column = partition.columns[index];
    const left =
        direction === 'rtl'
            ? partition.totalWidth - partition.offsets[index] - column.width
            : partition.offsets[index];
    node.style.display = 'block';
    node.style.left = `${left}px`;
    node.style.width = `${column.width}px`;
}
function forwardWheel(event: WheelEvent): void {
    if (event.ctrlKey || event.metaKey) return;
    const factor =
        event.deltaMode === 1 ? rowHeight : event.deltaMode === 2 ? viewport.clientHeight : 1;
    const xFactor = event.deltaMode === 2 ? viewport.clientWidth : factor;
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
    const minX = direction === 'rtl' ? -(viewport.scrollWidth - viewport.clientWidth) : 0;
    const maxX = direction === 'rtl' ? 0 : viewport.scrollWidth - viewport.clientWidth;
    const clampedX = Math.max(minX, Math.min(maxX, x));
    if (y === previousTop && clampedX === previousLeft) return false;
    viewport.scrollTop = y;
    viewport.scrollLeft = clampedX;
    onScroll();
    // Native clamping (including gutter geometry) can reject a calculated target entirely.
    return nativeTop !== previousTop || nativeLeft !== previousLeft;
}
function onTouchStart(event: TouchEvent): void {
    if (event.touches.length !== 1) {
        touch = null;
        return;
    }
    const point = event.touches[0];
    touch = { id: point.identifier, x: point.clientX, y: point.clientY };
}
function onTouchMove(event: TouchEvent): void {
    if (event.touches.length !== 1) {
        touch = null;
        return;
    }
    const point = event.touches[0];
    if (!touch || point.identifier !== touch.id) return;
    const consumed = moveNative(touch.x - point.clientX, touch.y - point.clientY);
    touch = { id: point.identifier, x: point.clientX, y: point.clientY };
    if (consumed) event.preventDefault();
}
function onTouchEnd(): void {
    // No kinetic continuation exists here; touchend/cancel only release the tracked contact.
    touch = null;
}
function applyColumns(patch: Readonly<ColumnStatePatch>, count = rowCount): void {
    if (!Number.isSafeInteger(count) || count < 0)
        throw new Error('Prototype row count must be nonnegative');
    const change = columns.prepareColumnState(patch);
    if (change) columns.commitPrepared(change);
    rowCount = count;
    rows.invalidate();
    resize();
}
function unpinAll(): void {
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
    for (const [index, row] of center.rows) {
        const top = row.element.getBoundingClientRect().top;
        for (const pinned of [start, end]) {
            const fragment = pinned.rows.get(index);
            if (fragment)
                maxRowDelta = Math.max(
                    maxRowDelta,
                    Math.abs(fragment.element.getBoundingClientRect().top - top),
                );
        }
        for (const current of surfaces) {
            const fragment = current.rows.get(index);
            for (const cell of fragment?.activeCells.values() ?? []) {
                const h = current.headers.find(
                    (node) => node.dataset.columnId === cell.element.dataset.columnId,
                );
                if (h)
                    maxHeaderDelta = Math.max(
                        maxHeaderDelta,
                        Math.abs(
                            h.getBoundingClientRect().left -
                                cell.element.getBoundingClientRect().left,
                        ),
                    );
            }
        }
    }
    const layout = columns.getLayoutSnapshot();
    const centerRange = columns.getVisibleRange(
        Math.abs(viewport.scrollLeft),
        viewport.clientWidth,
        2,
    );
    return {
        rowCount,
        rowCapacity: center.pool.getRowCapacity(),
        allocatedCells: surfaces.reduce((sum, s) => sum + s.pool.getAllocatedCellCount(), 0),
        activeCells: surfaces.reduce((sum, s) => sum + s.pool.getActiveCellCount(), 0),
        maxRowDelta,
        maxHeaderDelta,
        scrollTop: viewport.scrollTop,
        lastRow: range.last,
        lastCenterId: layout.center.columns[centerRange.last]?.colId ?? '',
        centerWidth: viewport.clientWidth,
        gutter,
        pinBudgetExceeded: layout.pinBudgetExceeded,
        pendingFrame: raf !== null,
    };
}
const observer = new ResizeObserver(resize);
observer.observe(host);
viewport.addEventListener('scroll', onScroll, { passive: true });
const inputSurfaces = [startBody, endBody, startHeader, endHeader];
for (const node of inputSurfaces) {
    node.addEventListener('wheel', forwardWheel, { passive: false });
    node.addEventListener('touchstart', onTouchStart, { passive: true });
    node.addEventListener('touchmove', onTouchMove, { passive: false });
    node.addEventListener('touchend', onTouchEnd, { passive: true });
    node.addEventListener('touchcancel', onTouchEnd, { passive: true });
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
        viewport.scrollLeft = 0;
        resize();
    },
    setRowHeight(height): void {
        if (!Number.isInteger(height) || height <= 0)
            throw new Error('Row height must be a positive integer');
        rowHeight = height;
        model = new ViewportModel(rowHeight, 2, 2);
        viewport.scrollTop = 0;
        resize();
    },
    scrollToEnd(): void {
        content.style.height = `${model.getPhysicalCanvasHeight(rowCount)}px`;
        viewport.scrollTop = viewport.scrollHeight;
        viewport.scrollLeft = direction === 'rtl' ? -viewport.scrollWidth : viewport.scrollWidth;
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
        recover.removeEventListener('click', unpinAll);
        touch = null;
        for (const node of inputSurfaces) {
            node.removeEventListener('wheel', forwardWheel);
            node.removeEventListener('touchstart', onTouchStart);
            node.removeEventListener('touchmove', onTouchMove);
            node.removeEventListener('touchend', onTouchEnd);
            node.removeEventListener('touchcancel', onTouchEnd);
        }
        for (const current of surfaces) {
            for (const slot of current.rows.values()) current.pool.releaseRow(slot);
            current.rows.clear();
            current.pool.destroy();
            current.headers.length = 0;
        }
        root.remove();
    },
};
resize();
