import type { ColumnState, IndexRange } from '../types';
import type { NormalizedColumn } from './ColumnModel';

export interface ColumnLayoutContext {
    readonly availableWidth: number;
    readonly minCenterWidth: number;
    readonly isMeasurable: boolean;
    readonly direction: 'ltr' | 'rtl';
}

export interface ColumnPartition<T extends object> {
    readonly columns: readonly Readonly<NormalizedColumn<T>>[];
    readonly offsets: readonly number[];
    readonly totalWidth: number;
    readonly clipWidth: number;
    readonly clipOffset: number;
    readonly renderRange: Readonly<IndexRange>;
}

export interface ColumnLayoutSnapshot<T extends object> {
    readonly layoutVersion: number;
    readonly context: Readonly<ColumnLayoutContext>;
    readonly start: Readonly<ColumnPartition<T>>;
    readonly center: Readonly<ColumnPartition<T>>;
    readonly end: Readonly<ColumnPartition<T>>;
    readonly pinBudgetExceeded: boolean;
}

export const INITIAL_COLUMN_CONTEXT: Readonly<ColumnLayoutContext> = Object.freeze({
    availableWidth: 0,
    minCenterWidth: 80,
    isMeasurable: false,
    direction: 'ltr',
});

export function resolveColumnLayout<T extends object>(
    state: Readonly<ColumnState>,
    columnsById: ReadonlyMap<string, Readonly<NormalizedColumn<T>>>,
    context: Readonly<ColumnLayoutContext>,
    layoutVersion: number,
    external = false,
    previous?: Readonly<ColumnLayoutSnapshot<T>>,
    selectionColumn?: Readonly<NormalizedColumn<T>>,
): Readonly<ColumnLayoutSnapshot<T>> {
    assertContext(context);
    const start: Readonly<NormalizedColumn<T>>[] = [];
    const center: Readonly<NormalizedColumn<T>>[] = [];
    const end: Readonly<NormalizedColumn<T>>[] = [];
    for (const item of state.columns) {
        if (!item.isVisible) continue;
        const definition = columnsById.get(item.colId);
        if (!definition) throw new Error(`Unknown column "${item.colId}"`);
        const column = Object.freeze({ ...definition, ...item });
        (item.pinned === 'start' ? start : item.pinned === 'end' ? end : center).push(column);
    }
    if (selectionColumn) {
        if (selectionColumn.pinned === 'start') start.unshift(selectionColumn);
        else end.push(selectionColumn);
    }
    const startWidth = sumWidths(start);
    const endWidth = sumWidths(end);
    const pinnedWidth = startWidth + endWidth;
    if (!Number.isFinite(pinnedWidth))
        throw new Error('Column aggregate width exceeds finite precision');
    const width = context.isMeasurable ? context.availableWidth : 0;
    const centerWidth = Math.max(0, width - pinnedWidth);
    const exceeded =
        context.isMeasurable && pinnedWidth > 0 && width - pinnedWidth < context.minCenterWidth;
    if (exceeded && !external) {
        const previousPinned = previous ? previous.start.totalWidth + previous.end.totalWidth : 0;
        const previousCenter = Math.max(0, width - previousPinned);
        const previousExceeded =
            previous?.context.isMeasurable &&
            previousPinned > 0 &&
            width - previousPinned < context.minCenterWidth;
        const recovering =
            (previous?.pinBudgetExceeded || previousExceeded) &&
            pinnedWidth <= previousPinned &&
            centerWidth >= previousCenter;
        if (!recovering)
            throw new Error('Column pin budget leaves less than minCenterWidth for center');
    }
    const startClip =
        pinnedWidth > width && pinnedWidth > 0 ? width * (startWidth / pinnedWidth) : startWidth;
    const endClip = pinnedWidth > width && pinnedWidth > 0 ? width - startClip : endWidth;
    if (context.isMeasurable) {
        const flexible = center
            .map((column, index) => ({ column, index }))
            .filter(({ column }) => column.flex !== null);
        const fixedWidth = sumWidths(center.filter((column) => column.flex === null));
        const widths = distributeColumnWidths(
            flexible.map(({ column }) => ({
                weight: column.flex!,
                minWidth: column.minWidth,
                maxWidth: column.maxWidth,
            })),
            Math.max(0, centerWidth - fixedWidth),
            false,
        );
        flexible.forEach(({ column, index }, i) => {
            center[index] = Object.freeze({ ...column, width: widths[i] });
        });
    }
    return Object.freeze({
        layoutVersion,
        context: Object.freeze({ ...context }),
        start: partition(start, context.isMeasurable ? startClip : 0, 0),
        center: partition(center, centerWidth, 0),
        end: partition(end, context.isMeasurable ? endClip : 0, Math.max(0, endWidth - endClip)),
        pinBudgetExceeded: exceeded,
    });
}

export interface WidthAllocation {
    readonly weight: number;
    readonly minWidth: number;
    readonly maxWidth?: number;
}

/** Weighted allocation freezes only the bound driving the current surplus/deficit. */
export function distributeColumnWidths(
    items: readonly WidthAllocation[],
    available: number,
    exact: boolean,
): readonly number[] {
    if (!Number.isFinite(available) || available < 0)
        throw new Error('Column fit requires finite available width');
    if (
        items.some(
            (item) =>
                !Number.isFinite(item.weight) ||
                item.weight <= 0 ||
                !Number.isFinite(item.minWidth) ||
                item.minWidth <= 0 ||
                (item.maxWidth !== undefined &&
                    (!Number.isFinite(item.maxWidth) || item.maxWidth < item.minWidth)),
        )
    ) {
        throw new Error('Column allocation constraints must be finite and positive');
    }
    const minimum = items.reduce((sum, item) => sum + item.minWidth, 0);
    const maximum = items.reduce((sum, item) => sum + (item.maxWidth ?? Infinity), 0);
    if (available < minimum || available > maximum) {
        if (exact) throw new Error('Column fit cannot satisfy minWidth/maxWidth constraints');
        return items.map((item) => (available < minimum ? item.minWidth : item.maxWidth!));
    }
    const result = new Array<number>(items.length).fill(0);
    let active = items.map((item, index) => ({ ...item, index }));
    let remaining = available;
    while (active.length > 0) {
        const largestWeight = active.reduce((largest, item) => Math.max(largest, item.weight), 0);
        const weightSum = active.reduce((sum, item) => sum + item.weight / largestWeight, 0);
        const shares = active.map(
            (item) => (remaining / weightSum) * (item.weight / largestWeight),
        );
        const clamped = active.map((item, index) =>
            Math.max(item.minWidth, Math.min(item.maxWidth ?? Infinity, shares[index])),
        );
        const total = clamped.reduce((sum, value) => sum + value, 0);
        const freezeMinimum = total > remaining;
        const saturated = active.filter((item, index) =>
            freezeMinimum
                ? shares[index] < item.minWidth
                : shares[index] > (item.maxWidth ?? Infinity),
        );
        if (saturated.length === 0) {
            active.forEach((item, index) => {
                result[item.index] = clamped[index];
            });
            break;
        }
        const frozen = new Set(saturated.map((item) => item.index));
        for (const item of saturated) {
            result[item.index] = freezeMinimum ? item.minWidth : item.maxWidth!;
            remaining -= result[item.index];
        }
        active = active.filter((item) => !frozen.has(item.index));
    }
    return Object.freeze(result);
}

export function sameLayoutContext(
    a: Readonly<ColumnLayoutContext>,
    b: Readonly<ColumnLayoutContext>,
): boolean {
    return (
        a.availableWidth === b.availableWidth &&
        a.minCenterWidth === b.minCenterWidth &&
        a.isMeasurable === b.isMeasurable &&
        a.direction === b.direction
    );
}

function partition<T extends object>(
    columns: readonly Readonly<NormalizedColumn<T>>[],
    clipWidth: number,
    clipOffset: number,
): Readonly<ColumnPartition<T>> {
    const offsets: number[] = [];
    let totalWidth = 0;
    let first = -1;
    let last = -1;
    for (const [index, column] of columns.entries()) {
        offsets.push(totalWidth);
        if (
            clipWidth > 0 &&
            totalWidth < clipOffset + clipWidth &&
            totalWidth + column.width > clipOffset
        ) {
            if (first === -1) first = index;
            last = index;
        }
        totalWidth += column.width;
        if (!Number.isFinite(totalWidth))
            throw new Error('Column aggregate width exceeds finite precision');
    }
    return Object.freeze({
        columns: Object.freeze([...columns]),
        offsets: Object.freeze(offsets),
        totalWidth,
        clipWidth,
        clipOffset,
        renderRange: Object.freeze({ first: first === -1 ? 0 : first, last }),
    });
}

function sumWidths<T extends object>(columns: readonly Readonly<NormalizedColumn<T>>[]): number {
    return columns.reduce((sum, column) => sum + column.width, 0);
}

function assertContext(context: Readonly<ColumnLayoutContext>): void {
    if (
        !context ||
        !Number.isFinite(context.availableWidth) ||
        context.availableWidth < 0 ||
        !Number.isFinite(context.minCenterWidth) ||
        context.minCenterWidth < 0 ||
        typeof context.isMeasurable !== 'boolean' ||
        (context.direction !== 'ltr' && context.direction !== 'rtl')
    ) {
        throw new Error(
            'Column layout context requires finite nonnegative dimensions and direction',
        );
    }
}
