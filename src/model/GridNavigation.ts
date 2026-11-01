import type { ColumnLayoutSnapshot, ColumnPartition } from './ColumnLayout.ts';
import { UniformRowGeometry, type RowGeometry } from '../rendering/RowGeometry.ts';

export type NavigationTarget =
    | { readonly kind: 'cell'; readonly displayIndex: number; readonly colId: string }
    | { readonly kind: 'header'; readonly colId: string }
    | null;

export type NavigationKey =
    | 'ArrowLeft'
    | 'ArrowRight'
    | 'ArrowUp'
    | 'ArrowDown'
    | 'Home'
    | 'End'
    | 'PageUp'
    | 'PageDown';

export interface NavigationContext {
    readonly colIds: readonly string[];
    readonly rowCount: number;
    readonly direction: 'ltr' | 'rtl';
    readonly bodyHeight: number;
    readonly rowHeight: number;
    readonly rowGeometry?: RowGeometry;
}

const KEYS: ReadonlySet<string> = new Set([
    'ArrowLeft',
    'ArrowRight',
    'ArrowUp',
    'ArrowDown',
    'Home',
    'End',
    'PageUp',
    'PageDown',
]);

export function getEntryTarget(context: Readonly<NavigationContext>): Readonly<NavigationTarget> {
    assertContext(context);
    const colId = context.colIds[0];
    if (colId === undefined) return null;
    return context.rowCount === 0
        ? { kind: 'header', colId }
        : { kind: 'cell', displayIndex: 0, colId };
}

export function navigateGrid(
    position: Readonly<NavigationTarget>,
    key: NavigationKey,
    context: Readonly<NavigationContext>,
    toBoundary = false,
): Readonly<NavigationTarget> {
    assertContext(context);
    if (!KEYS.has(key)) throw new Error('Unknown grid navigation key');
    if (position === null || context.colIds.length === 0) return getEntryTarget(context);
    let index = context.colIds.indexOf(position.colId);
    if (index === -1) return getEntryTarget(context);
    const lastRow = context.rowCount - 1;
    if (toBoundary && (key === 'Home' || key === 'End')) {
        const colId = context.colIds[key === 'Home' ? 0 : context.colIds.length - 1];
        return lastRow < 0
            ? { kind: 'header', colId }
            : { kind: 'cell', colId, displayIndex: key === 'Home' ? 0 : lastRow };
    }
    if (key === 'ArrowLeft' || key === 'ArrowRight') {
        const step = (key === 'ArrowRight' ? 1 : -1) * (context.direction === 'rtl' ? -1 : 1);
        index = Math.max(0, Math.min(context.colIds.length - 1, index + step));
    } else if (key === 'Home' || key === 'End') {
        index = key === 'Home' ? 0 : context.colIds.length - 1;
    }
    const colId = context.colIds[index];
    if (position.kind === 'header' || lastRow < 0) {
        return lastRow >= 0 && (key === 'ArrowDown' || key === 'PageDown')
            ? { kind: 'cell', displayIndex: 0, colId }
            : { kind: 'header', colId };
    }
    if (!Number.isSafeInteger(position.displayIndex) || position.displayIndex < 0)
        throw new Error('Grid navigation position requires a safe display index');
    let displayIndex = Math.min(lastRow, position.displayIndex);
    if (key === 'ArrowUp' && displayIndex === 0) return { kind: 'header', colId };
    if (key === 'ArrowUp' || key === 'ArrowDown') displayIndex += key === 'ArrowDown' ? 1 : -1;
    if (key === 'PageUp' || key === 'PageDown') {
        const geometry = context.rowGeometry;
        if (geometry && !(geometry instanceof UniformRowGeometry)) {
            const slot = geometry.slotOfDataRank(displayIndex)!;
            const direction = key === 'PageDown' ? 1 : -1;
            const distance = Math.max(
                geometry.heightOf(slot),
                context.bodyHeight - geometry.heightOf(slot),
            );
            const offset = Math.max(0, geometry.offsetOf(slot) + direction * distance);
            const targetSlot = geometry.slotAt(offset);
            const target = targetSlot === null ? lastRow : geometry.dataRankOf(targetSlot);
            displayIndex =
                direction > 0
                    ? Math.max(displayIndex + 1, target)
                    : Math.min(displayIndex - 1, target);
        } else {
            // Uniform pages retain the legacy whole-row step in both directions.
            const height = geometry?.minHeight ?? context.rowHeight;
            const step = Math.max(1, Math.floor(context.bodyHeight / height) - 1);
            displayIndex += key === 'PageDown' ? step : -step;
        }
    }
    return { kind: 'cell', colId, displayIndex: Math.max(0, Math.min(lastRow, displayIndex)) };
}

/** Pins need an intersecting clip; all center leaves can be reached by center scrolling. */
export function getReachableLeafIds<T extends object>(
    layout: Readonly<ColumnLayoutSnapshot<T>>,
): readonly string[] {
    if (!layout.context.isMeasurable) return [];
    return Object.freeze([
        ...clippedIds(layout.start),
        ...(layout.center.clipWidth > 0 ? layout.center.columns.map((column) => column.colId) : []),
        ...clippedIds(layout.end),
    ]);
}

export function resolveNearestLeaf(
    colId: string,
    colIds: readonly string[],
    previousColIds: readonly string[] = [],
): string | undefined {
    if (colIds.includes(colId)) return colId;
    if (colIds.length === 0) return undefined;
    const oldIndex = previousColIds.indexOf(colId);
    if (oldIndex < 0) return colIds[0];
    let best: string | undefined;
    let distance = Infinity;
    let bestRank = -1;
    for (const id of colIds) {
        const rank = previousColIds.indexOf(id);
        if (rank < 0) continue;
        const delta = Math.abs(rank - oldIndex);
        if (delta < distance || (delta === distance && rank > bestRank)) {
            best = id;
            distance = delta;
            bestRank = rank;
        }
    }
    return best ?? colIds[Math.min(oldIndex, colIds.length - 1)];
}

function clippedIds<T extends object>(partition: Readonly<ColumnPartition<T>>): readonly string[] {
    if (partition.clipWidth <= 0) return [];
    return partition.columns
        .filter((column, index) => {
            const offset = partition.offsets[index];
            return (
                offset < partition.clipOffset + partition.clipWidth &&
                offset + column.width > partition.clipOffset
            );
        })
        .map((column) => column.colId);
}

function assertContext(context: Readonly<NavigationContext>): void {
    if (context.rowGeometry && context.rowGeometry.dataCount !== context.rowCount)
        throw new Error('Grid navigation geometry count mismatch');
    if (
        !Number.isSafeInteger(context.rowCount) ||
        context.rowCount < 0 ||
        !Number.isFinite(context.bodyHeight) ||
        context.bodyHeight < 0 ||
        !Number.isFinite(context.rowHeight) ||
        context.rowHeight <= 0 ||
        (context.direction !== 'ltr' && context.direction !== 'rtl') ||
        !Array.isArray(context.colIds) ||
        context.colIds.some((id) => typeof id !== 'string' || !id) ||
        new Set(context.colIds).size !== context.colIds.length
    )
        throw new Error('Invalid grid navigation context');
}
