import type { ScrollAlignment } from '../types.ts';
import type { ColumnLayoutSnapshot } from '../model/ColumnLayout.ts';

const ALIGNMENTS: ReadonlySet<string> = new Set(['nearest', 'start', 'center', 'end']);

/** Nearest leaves an oversized target containing the viewport stationary. */
export function alignVisibleOffset(
    start: number,
    size: number,
    offset: number,
    viewport: number,
    extent: number,
    alignment: ScrollAlignment = 'nearest',
): number {
    assertAlignment(alignment);
    for (const value of [start, size, offset, viewport, extent]) assertMetric(value);
    if (!Number.isFinite(start + size))
        throw new Error('Visibility target exceeds finite precision');
    const max = Math.max(0, extent - viewport);
    const current = Math.max(0, Math.min(max, offset));
    let target = current;
    if (alignment === 'start') target = start;
    else if (alignment === 'end') target = start + size - viewport;
    else if (alignment === 'center') target = start + (size - viewport) / 2;
    else {
        const end = start + size;
        const fullyInside = start >= current && end <= current + viewport;
        const containsViewport = start <= current && end >= current + viewport;
        if (!fullyInside && !containsViewport) {
            if (size <= viewport) target = start < current ? start : end - viewport;
            else
                target =
                    Math.abs(start - current) <= Math.abs(end - viewport - current)
                        ? start
                        : end - viewport;
        }
    }
    return Math.max(0, Math.min(max, target));
}

export function resolveRowVisibility(
    displayIndex: number,
    rowCount: number,
    rowHeight: number,
    logicalScrollTop: number,
    bodyHeight: number,
    alignment: ScrollAlignment = 'nearest',
): number | null {
    assertAlignment(alignment);
    if (!Number.isSafeInteger(displayIndex) || displayIndex < 0)
        throw new Error('Visibility requires a non-negative safe display index');
    if (!Number.isSafeInteger(rowCount) || rowCount < 0)
        throw new Error('Visibility requires a non-negative safe row count');
    assertMetric(logicalScrollTop);
    assertMetric(bodyHeight);
    if (!Number.isFinite(rowHeight) || rowHeight <= 0)
        throw new Error('Visibility row height must be positive and finite');
    const extent = rowCount * rowHeight;
    if (!Number.isFinite(extent) || extent > Number.MAX_SAFE_INTEGER)
        throw new Error('Visibility logical height exceeds safe precision');
    if (displayIndex >= rowCount || bodyHeight === 0) return null;
    return alignVisibleOffset(
        displayIndex * rowHeight,
        rowHeight,
        logicalScrollTop,
        bodyHeight,
        extent,
        alignment,
    );
}

export function resolveColumnVisibility<T extends object>(
    layout: Readonly<ColumnLayoutSnapshot<T>>,
    colId: string,
    logicalScrollLeft: number,
    alignment: ScrollAlignment = 'nearest',
): number | null {
    assertAlignment(alignment);
    assertMetric(logicalScrollLeft);
    for (const partition of [layout.start, layout.center, layout.end]) {
        const index = partition.columns.findIndex((column) => column.colId === colId);
        if (index < 0) continue;
        if (!layout.context.isMeasurable || partition.clipWidth === 0) return null;
        const start = partition.offsets[index];
        const size = partition.columns[index].width;
        if (partition !== layout.center) {
            return start < partition.clipOffset + partition.clipWidth &&
                start + size > partition.clipOffset
                ? logicalScrollLeft
                : null;
        }
        return alignVisibleOffset(
            start,
            size,
            logicalScrollLeft,
            partition.clipWidth,
            partition.totalWidth,
            alignment,
        );
    }
    throw new Error(`Unknown or hidden visibility column "${colId}"`);
}

export function assertAlignment(alignment: ScrollAlignment): void {
    if (!ALIGNMENTS.has(alignment))
        throw new Error('Visibility alignment must be nearest, start, center or end');
}

function assertMetric(value: number): void {
    if (!Number.isFinite(value) || value < 0)
        throw new Error('Visibility metrics must be nonnegative and finite');
}
