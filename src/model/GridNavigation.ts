import type { ColumnLayoutSnapshot, ColumnPartition } from './ColumnLayout.ts';
import { UniformRowGeometry, type RowGeometry } from '../rendering/RowGeometry.ts';
import type { RegionFocusPosition } from '../types/layout';
import { pinnedRegionAddressKey, type PinnedRegionAddress } from './PinnedRegionAddress.ts';
import type { SpanProjection } from './SpanIndex';

export type NavigationTarget =
    | { readonly kind: 'cell'; readonly displayIndex: number; readonly colId: string }
    | { readonly kind: 'header'; readonly colId: string }
    | RegionFocusPosition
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
    readonly spans?: Readonly<SpanProjection>;
    readonly colIds: readonly string[];
    readonly rowCount: number;
    readonly direction: 'ltr' | 'rtl';
    readonly bodyHeight: number;
    readonly rowHeight: number;
    readonly rowGeometry?: RowGeometry;
    readonly regions?: Readonly<{
        top: readonly PinnedRegionAddress[];
        bottom: readonly PinnedRegionAddress[];
    }>;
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
    if (context.rowCount === 0) {
        const row = context.regions?.top[0] ?? context.regions?.bottom[0];
        if (row) return { kind: 'region', row, colId };
    }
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
    const target = navigate(position, key, context, toBoundary);
    if (target?.kind !== 'cell') return target;
    const span = context.spans?.getSpanForCell(target.displayIndex, target.colId);
    return span ? { ...target, displayIndex: span.displayIndex, colId: span.anchor.colId } : target;
}

function navigate(
    position: Readonly<NavigationTarget>,
    key: NavigationKey,
    context: Readonly<NavigationContext>,
    toBoundary: boolean,
): Readonly<NavigationTarget> {
    assertContext(context);
    if (!KEYS.has(key)) throw new Error('Unknown grid navigation key');
    if (
        position?.kind === 'cell' &&
        (key === 'ArrowDown' || key === 'ArrowUp' || key === 'PageDown' || key === 'PageUp')
    ) {
        const span = context.spans?.getSpanForCell(position.displayIndex, position.colId);
        if (span)
            position = {
                ...position,
                displayIndex:
                    key === 'ArrowDown' || key === 'PageDown'
                        ? span.lastDisplayIndex
                        : span.displayIndex,
            };
    }
    if (context.regions) {
        const region = navigateRegions(position, key, context, toBoundary);
        if (region !== undefined) return region;
    }
    if (position === null || context.colIds.length === 0) return getEntryTarget(context);
    if (position.kind === 'region') return getEntryTarget(context);
    let index = context.colIds.indexOf(position.colId);
    if (index < 0 && position.kind === 'cell' && context.spans)
        index = getSpanBoundaryIndex(
            context.colIds,
            position.colId,
            position.displayIndex,
            -1,
            context.spans,
        );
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
        if (position.kind === 'cell')
            index = getSpanBoundaryIndex(
                context.colIds,
                position.colId,
                position.displayIndex,
                step,
                context.spans,
            );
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

export function getSpanBoundaryIndex(
    columns: readonly string[],
    colId: string,
    row: number,
    step: number,
    spans?: Readonly<SpanProjection>,
): number {
    const members = spans?.getSpanForCell(row, colId)?.colIds;
    if (members) {
        for (let offset = 0; offset < members.length; offset++) {
            const member = members[step < 0 ? offset : members.length - offset - 1];
            const index = columns.indexOf(member);
            if (index >= 0) return index;
        }
    }
    return columns.indexOf(colId);
}

function navigateRegions(
    position: Readonly<NavigationTarget>,
    key: NavigationKey,
    context: Readonly<NavigationContext>,
    boundary: boolean,
): Readonly<NavigationTarget> | undefined {
    const regions = context.regions!;
    const columns = context.colIds;
    if (!columns.length) return null;
    const colId = position?.colId ?? columns[0];
    const body = (last: boolean): Readonly<NavigationTarget> =>
        context.rowCount > 0
            ? { kind: 'cell', displayIndex: last ? context.rowCount - 1 : 0, colId }
            : null;
    const region = (
        name: 'top' | 'bottom',
        last: boolean,
        column = colId,
    ): Readonly<NavigationTarget> => {
        const rows = regions[name];
        const row = rows[last ? rows.length - 1 : 0];
        return row ? { kind: 'region', row, colId: column } : null;
    };
    if (boundary && (key === 'Home' || key === 'End')) {
        const last = key === 'End',
            column = columns[last ? columns.length - 1 : 0];
        const edge = last ? region('bottom', true, column) : region('top', false, column);
        if (edge) return edge;
        if (context.rowCount > 0)
            return { kind: 'cell', displayIndex: last ? context.rowCount - 1 : 0, colId: column };
        return (
            (last ? region('top', true, column) : region('bottom', false, column)) ?? {
                kind: 'header',
                colId: column,
            }
        );
    }
    if (!position) return undefined;
    if (position.kind === 'header' && (key === 'ArrowDown' || key === 'PageDown'))
        return region('top', false) ?? body(false) ?? region('bottom', false) ?? position;
    if (position.kind === 'cell') {
        if (key === 'ArrowUp' && position.displayIndex === 0)
            return region('top', true) ?? undefined;
        if (key === 'ArrowDown' && position.displayIndex === context.rowCount - 1)
            return region('bottom', false) ?? undefined;
        return undefined;
    }
    if (position.kind !== 'region') return undefined;
    const rows = regions[position.row.region];
    const index = rows.findIndex(
        (row) => pinnedRegionAddressKey(row) === pinnedRegionAddressKey(position.row),
    );
    if (index < 0) return getEntryTarget(context);
    const down = key === 'ArrowDown' || key === 'PageDown';
    if (down || key === 'ArrowUp' || key === 'PageUp') {
        const target =
            key === 'PageUp'
                ? index === 0
                    ? -1
                    : 0
                : key === 'PageDown'
                  ? index === rows.length - 1
                      ? rows.length
                      : rows.length - 1
                  : index + (down ? 1 : -1);
        if (target >= 0 && target < rows.length) return { ...position, row: rows[target] };
        if (position.row.region === 'top')
            return down
                ? (body(false) ?? region('bottom', false) ?? position)
                : { kind: 'header', colId };
        return down ? position : (body(true) ?? region('top', true) ?? { kind: 'header', colId });
    }
    let column = Math.max(0, columns.indexOf(colId));
    if (key === 'Home' || key === 'End') column = key === 'Home' ? 0 : columns.length - 1;
    else if (key === 'ArrowLeft' || key === 'ArrowRight')
        column = Math.max(
            0,
            Math.min(
                columns.length - 1,
                column + (key === 'ArrowRight' ? 1 : -1) * (context.direction === 'rtl' ? -1 : 1),
            ),
        );
    return { ...position, colId: columns[column] };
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
