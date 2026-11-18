import type { ScrollAlignment, VerticalScrollState } from '../types.ts';
import type { ColumnLayoutSnapshot } from '../model/ColumnLayout.ts';
import type { PinnedSurfaceGeometry } from '../model/PinnedSurfaceGeometry.ts';
import { UniformRowGeometry, spanRowBounds, type RowGeometry } from './RowGeometry.ts';
import type { ProjectedSpan, SpanProjection } from '../model/SpanIndex';

/** Quantize only the shared scaled-canvas compensation, never row spacing or logical scroll. */
export function resolveRowRenderOffset(
    scroll: Readonly<VerticalScrollState>,
    devicePixelRatio = 1,
): number {
    if (!Number.isFinite(devicePixelRatio) || devicePixelRatio <= 0)
        throw new Error('Device pixel ratio must be positive and finite');
    const offset = scroll.physicalScrollTop - scroll.logicalScrollTop;
    return Math.round(offset * devicePixelRatio) / devicePixelRatio;
}

export interface SelectionPoint {
    readonly x: number;
    readonly y: number;
}
export interface SelectionHit {
    readonly displayIndex: number;
    readonly colId: string;
}
export interface SelectionHitContext<T extends object> {
    readonly spans?: Readonly<SpanProjection>;
    readonly layout: Readonly<ColumnLayoutSnapshot<T>>;
    readonly geometry: Readonly<PinnedSurfaceGeometry>;
    readonly rowCount: number;
    readonly rowHeight: number;
    readonly rowGeometry?: RowGeometry;
    readonly logicalTop: number;
    readonly logicalLeft: number;
    readonly bodyHeight: number;
    readonly bottomLane: number;
}

export function hitTestSelectionCell<T extends object>(
    context: Readonly<SelectionHitContext<T>>,
    point: Readonly<SelectionPoint>,
): Readonly<SelectionHit> | null {
    const { layout, geometry } = context;
    if (
        !layout.context.isMeasurable ||
        context.rowCount === 0 ||
        context.bodyHeight <= 0 ||
        geometry.usableWidth <= 0 ||
        !Number.isFinite(point.x) ||
        !Number.isFinite(point.y)
    )
        return null;
    if (
        (point.x >= geometry.usableWidth &&
            point.x < geometry.usableWidth + geometry.protectedRightLane) ||
        (point.y >= context.bodyHeight && point.y < context.bodyHeight + context.bottomLane)
    )
        return null;
    const x = Math.max(0, Math.min(geometry.usableWidth - 1e-6, point.x));
    const y = Math.max(0, Math.min(context.bodyHeight - 1e-6, point.y));
    const rtl = layout.context.direction === 'rtl';
    const leftPartition = rtl ? layout.end : layout.start;
    const rightPartition = rtl ? layout.start : layout.end;
    const inLeft = x < geometry.physicalLeftWidth;
    const inCenter = !inLeft && x < geometry.physicalLeftWidth + geometry.centerWidth;
    const partition = inLeft ? leftPartition : inCenter ? layout.center : rightPartition;
    const local = inLeft
        ? x
        : inCenter
          ? x - geometry.physicalLeftWidth
          : x - geometry.physicalLeftWidth - geometry.centerWidth;
    const offset = inCenter ? context.logicalLeft : partition.clipOffset;
    const logical = offset + (rtl ? partition.clipWidth - local - 1e-6 : local);
    let first = 0;
    let last = partition.columns.length;
    while (first < last) {
        const middle = (first + last) >>> 1;
        if (partition.offsets[middle] + partition.columns[middle].width <= logical)
            first = middle + 1;
        else last = middle;
    }
    let column = partition.columns[first];
    if (!column || logical < partition.offsets[first]) return null;
    if (column.kind === 'selection') {
        const data = [layout.start, layout.center, layout.end]
            .flatMap((part) => part.columns)
            .filter((leaf) => leaf.kind !== 'selection');
        column = column.pinned === 'start' ? data[0] : data.at(-1)!;
        if (!column) return null;
    }
    const rowOffset = Math.max(0, context.logicalTop + y);
    const displayIndex = context.rowGeometry
        ? context.rowGeometry.dataRankOf(
              context.rowGeometry.slotAt(rowOffset) ?? context.rowGeometry.slotCount - 1,
          )
        : Math.min(context.rowCount - 1, Math.floor(rowOffset / context.rowHeight));
    const span = context.spans?.getSpanForCell(displayIndex, column.colId);
    return {
        displayIndex: span?.displayIndex ?? displayIndex,
        colId: span?.anchor.colId ?? column.colId,
    };
}

export interface SelectionScrollInput {
    readonly point: Readonly<SelectionPoint>;
    readonly centerLeft: number;
    readonly centerWidth: number;
    readonly rightPinnedWidth: number;
    readonly height: number;
    readonly x: number;
    readonly y: number;
    readonly maxX: number;
    readonly maxY: number;
    readonly direction: 'ltr' | 'rtl';
    readonly previousTime: number | null;
    readonly time: number;
}

export interface SelectionScrollResult {
    readonly x: number;
    readonly y: number;
    readonly continue: boolean;
    readonly cancelled: boolean;
}

export function advanceSelectionAutoscroll(
    input: Readonly<SelectionScrollInput>,
): Readonly<SelectionScrollResult> {
    const { point, time, previousTime } = input;
    if (
        ![
            point.x,
            point.y,
            time,
            input.x,
            input.y,
            input.maxX,
            input.maxY,
            input.centerLeft,
            input.centerWidth,
            input.rightPinnedWidth,
            input.height,
        ].every(Number.isFinite) ||
        [
            input.maxX,
            input.maxY,
            input.centerLeft,
            input.centerWidth,
            input.rightPinnedWidth,
            input.height,
        ].some((value) => value < 0) ||
        (previousTime !== null && (!Number.isFinite(previousTime) || time < previousTime))
    )
        return { x: input.x, y: input.y, continue: false, cancelled: true };
    const velocity = (position: number, length: number): number => {
        if (length <= 0) return 0;
        const band = Math.min(24, length / 2);
        if (position < band) return -Math.min(1, (band - position) / band);
        if (position > length - band) return Math.min(1, (position - length + band) / band);
        return 0;
    };
    const inCenter =
        (point.x >= input.centerLeft || input.centerLeft === 0) &&
        (point.x <= input.centerLeft + input.centerWidth || input.rightPinnedWidth === 0);
    const vx = inCenter
        ? velocity(point.x - input.centerLeft, input.centerWidth) *
          (input.direction === 'rtl' ? -1 : 1)
        : 0;
    const vy = velocity(point.y, input.height);
    const dt = previousTime === null ? 0 : Math.min(32, time - previousTime);
    const x = Math.max(0, Math.min(input.maxX, input.x + vx * dt));
    const y = Math.max(0, Math.min(input.maxY, input.y + vy * dt));
    return {
        x,
        y,
        cancelled: false,
        continue:
            (vx < 0 && x > 0) ||
            (vx > 0 && x < input.maxX) ||
            (vy < 0 && y > 0) ||
            (vy > 0 && y < input.maxY),
    };
}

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
    rowHeight: number | RowGeometry,
    logicalScrollTop: number,
    bodyHeight: number,
    alignment: ScrollAlignment = 'nearest',
    span?: Readonly<ProjectedSpan>,
    preserveVisibleSpan = false,
): number | null {
    assertAlignment(alignment);
    if (!Number.isSafeInteger(displayIndex) || displayIndex < 0)
        throw new Error('Visibility requires a non-negative safe display index');
    if (!Number.isSafeInteger(rowCount) || rowCount < 0)
        throw new Error('Visibility requires a non-negative safe row count');
    assertMetric(logicalScrollTop);
    assertMetric(bodyHeight);
    const geometry =
        typeof rowHeight === 'number' ? new UniformRowGeometry(rowCount, rowHeight) : rowHeight;
    if (geometry.dataCount !== rowCount) throw new Error('Visibility geometry count mismatch');
    if (displayIndex >= rowCount || bodyHeight === 0) return null;
    const slot = geometry.slotOfDataRank(displayIndex)!;
    const bounds = span
        ? spanRowBounds(span, geometry)
        : { start: geometry.offsetOf(slot), size: geometry.heightOf(slot) };
    if (
        span &&
        preserveVisibleSpan &&
        bounds.start < logicalScrollTop + bodyHeight &&
        bounds.start + bounds.size > logicalScrollTop
    )
        return logicalScrollTop;
    return alignVisibleOffset(
        bounds.start,
        bounds.size,
        logicalScrollTop,
        bodyHeight,
        geometry.totalHeight,
        span && bounds.size > bodyHeight ? 'start' : alignment,
    );
}

export function resolveColumnVisibility<T extends object>(
    layout: Readonly<ColumnLayoutSnapshot<T>>,
    colId: string,
    logicalScrollLeft: number,
    alignment: ScrollAlignment = 'nearest',
    span?: Readonly<ProjectedSpan>,
    explicitSpan = false,
): number | null {
    assertAlignment(alignment);
    assertMetric(logicalScrollLeft);
    for (const partition of [layout.start, layout.center, layout.end]) {
        const index = partition.columns.findIndex((column) => column.colId === colId);
        if (index < 0) continue;
        if (!layout.context.isMeasurable || partition.clipWidth === 0) return null;
        const start = span?.logicalStart ?? partition.offsets[index];
        const size = span ? span.logicalEnd - start : partition.columns[index].width;
        if (partition !== layout.center) {
            return start < partition.clipOffset + partition.clipWidth &&
                start + size > partition.clipOffset
                ? logicalScrollLeft
                : null;
        }
        if (
            span &&
            !explicitSpan &&
            alignment === 'nearest' &&
            start < logicalScrollLeft + partition.clipWidth &&
            start + size > logicalScrollLeft
        )
            return logicalScrollLeft;
        return alignVisibleOffset(
            start,
            size,
            logicalScrollLeft,
            partition.clipWidth,
            partition.totalWidth,
            span && explicitSpan && size > partition.clipWidth ? 'start' : alignment,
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
