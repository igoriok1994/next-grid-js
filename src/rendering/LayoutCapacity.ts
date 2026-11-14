import type { ColumnLayoutSnapshot } from '../model/ColumnLayout';

export class LayoutCapacityError extends Error {}

export function assertSafeCapacity(value: number): void {
    if (!Number.isSafeInteger(value) || value < 0)
        throw new Error('Pool capacity must be a non-negative safe integer');
}

export function rowPoolCapacity(height: number, minHeight: number, overscan: number): number {
    if (!Number.isFinite(height) || height < 0 || !Number.isFinite(minHeight) || minHeight <= 0)
        throw new Error('Invalid row pool capacity dimensions');
    assertSafeCapacity(overscan);
    const capacity = height === 0 ? 0 : Math.ceil(height / minHeight) + overscan * 2 + 1;
    assertSafeCapacity(capacity);
    return capacity;
}

export function maxCenterCellCapacity(
    offsets: readonly number[],
    count: number,
    width: number,
    overscan: number,
): number {
    if (!Number.isFinite(width) || width < 0) throw new Error('Invalid cell pool capacity width');
    assertSafeCapacity(overscan);
    assertSafeCapacity(overscan * 2 + 1);
    if (count === 0 || width === 0) return 0;
    let right = 0;
    let visible = 0;
    for (let left = 0; left < count; left++) {
        right = Math.max(right, left);
        while (right < count && offsets[right] < offsets[left] + width) right++;
        visible = Math.max(visible, right - left);
    }
    return Math.min(count, visible + overscan * 2 + 1);
}

export function cellPoolCapacity<T extends object>(
    layout: Readonly<ColumnLayoutSnapshot<T>>,
    width: number,
    overscan: number,
): number {
    const center = maxCenterCellCapacity(
        layout.center.offsets,
        layout.center.columns.length,
        width,
        overscan,
    );
    const pinned = [layout.start.renderRange, layout.end.renderRange].reduce(
        (sum, range) => sum + Math.max(0, range.last - range.first + 1),
        0,
    );
    const capacity = center + pinned;
    assertSafeCapacity(capacity);
    return capacity;
}

/** Counts retained logical rows plus content shells, not duplicated row fragments. */
export function assertAdvancedPoolLimits(
    rows: number,
    cells: number,
    content: boolean,
    detail: boolean,
): void {
    assertSafeCapacity(rows);
    assertSafeCapacity(cells);
    const shells = rows * (1 + Number(content) + Number(content && detail));
    const pooledCells = rows * cells;
    assertAdvancedPoolTotals(shells, pooledCells);
}

/** Shared parent budget includes body and optional region pools, not each in isolation. */
export function assertAdvancedPoolTotals(shells: number, pooledCells: number): void {
    assertSafeCapacity(shells);
    assertSafeCapacity(pooledCells);
    if (shells > 4096 || pooledCells > 262144)
        throw new LayoutCapacityError(
            `Advanced layout allocation limit exceeded: ${shells}/4096 row/content shells, ${pooledCells}/262144 cell shells`,
        );
}
